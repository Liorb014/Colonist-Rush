import { Game } from '../game/game';
import type { Action, Board, Snapshot } from '../game/types';
import { NetClient } from '../net/client';
import { MAX_SEATS, cleanColor, tooClose, type ChatEntry, type RoomOptions, type RoomView } from '../net/protocol';
import { art } from './art';
import { sound } from './audio';
import { GameView } from './game-view';
import { esc, showToast } from './html';
import { errHtml, t } from './i18n';
import { openMapEditor } from './map-editor';
import { savePrefs } from './prefs';
import { readRuleChange, rulesFormHtml, syncSliderLabel } from './rules-form';
import type { OnlineHooks, Session } from './session';
import { colorPickerHtml } from './settings';

export interface OnlineStart {
  mode: 'create' | 'join';
  code?: string;
  name: string;
  color: string;
  options: RoomOptions;
  /** Offered when the game server cannot be reached: play against bots in this browser instead. */
  offline?: () => void;
}

const TOKEN_KEY = 'colonist-rush.token';
export const JOINED_KEY = 'colonist-rush.joined';
/** How long to wait for the server before offering to play offline. */
const SLOW_MS = 6000;

/** One id per browser tab, so a refreshed tab gets its seat back while a second tab joins as someone new. */
function tabToken(): string {
  let tok = sessionStorage.getItem(TOKEN_KEY);
  if (!tok) {
    tok = crypto.randomUUID();
    sessionStorage.setItem(TOKEN_KEY, tok);
  }
  return tok;
}

function setRoomInUrl(code: string | null): void {
  const url = new URL(location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  history.replaceState(null, '', url);
}

class RemoteSession implements Session {
  private readonly errorListeners = new Set<(m: string) => void>();

  constructor(
    private readonly net: NetClient,
    readonly game: Game,
    readonly me: number,
    readonly online: OnlineHooks,
  ) {}

  send(action: Action): void {
    this.net.send({ t: 'action', action });
  }

  deadline(): number | null {
    return this.online.deadline();
  }

  subscribe(fn: () => void): () => void {
    return this.game.subscribe(fn);
  }

  onError(fn: (message: string) => void): () => void {
    this.errorListeners.add(fn);
    return () => this.errorListeners.delete(fn);
  }

  reportError(message: string): void {
    for (const fn of this.errorListeners) fn(message);
  }

  destroy(): void {}
}

/** Runs an online game: connecting, the lobby, then the game. Calls `exit` when the player leaves or joining fails. */
export function runOnline(app: HTMLElement, start: OnlineStart, exit: (message?: string) => void): void {
  const token = tabToken();
  const net = new NetClient();
  let room: RoomView | null = null;
  let chat: ChatEntry[] = [];
  let board: Board | null = null;
  let seat = -1;
  let session: RemoteSession | null = null;
  /** When the player(s) the game waits on run out of time, in this browser's clock. */
  let deadline: number | null = null;
  let view: GameView | null = null;
  let lobby: LobbyView | null = null;
  let finished = false;
  let slowTimer: number | null = null;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((fn) => fn());

  /** The name and color I play under now (they can change in the lobby). */
  const myself = () => {
    const s = room?.seats[room.you];
    return { name: s?.name ?? start.name, color: s?.color ?? start.color };
  };

  const finish = (message?: string) => {
    if (finished) return;
    finished = true;
    if (slowTimer !== null) clearTimeout(slowTimer);
    net.close();
    view?.destroy();
    lobby?.destroy();
    sessionStorage.removeItem(JOINED_KEY);
    setRoomInUrl(null);
    exit(message);
  };

  const hooks: OnlineHooks = {
    room: () => room!,
    chat: () => chat,
    connected: () => net.status === 'open',
    deadline: () => deadline,
    sendChat: (text) => net.send({ t: 'chat', text }),
    backToLobby: () => net.send({ t: 'reset' }),
    leave: () => (net.status === 'open' ? net.send({ t: 'leave' }) : finish()),
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  const showConnecting = (slow = false) => {
    app.innerHTML = `<div class="start"><div class="start-card narrow">
      <div class="start-logo">COLONIST <span>RUSH</span></div>
      <div class="connecting"><span class="spinner big"></span><p>${t('Connecting to the game server…')}</p></div>
      ${
        slow
          ? `<p class="hint">${t('The server is taking a while. It may be waking up, or it may be out of reach.')}</p>
             ${start.offline ? `<button class="primary" data-action="offline">${art('bot')} ${t('Play offline against bots')}</button>` : ''}`
          : ''
      }
      <button class="ghost" data-action="cancel">${t('Cancel')}</button></div></div>`;
    app.querySelector('[data-action=cancel]')!.addEventListener('click', () => finish());
    app.querySelector('[data-action=offline]')?.addEventListener('click', () => {
      const go = start.offline!;
      finish();
      go();
    });
  };

  const showLobby = () => {
    view?.destroy();
    view = null;
    session = null;
    board = null;
    if (!lobby) lobby = new LobbyView(app, net, () => hooks.leave());
    lobby.render(room!);
  };

  net.rejoin = () => {
    const me = myself();
    if (room) return { t: 'join', code: room.code, name: me.name, color: me.color, token };
    return start.mode === 'join' ? { t: 'join', code: start.code ?? '', name: me.name, color: me.color, token } : null;
  };

  net.onStatus(() => {
    if (net.status === 'open' && slowTimer !== null) {
      clearTimeout(slowTimer);
      slowTimer = null;
    }
    notify();
    lobby?.setConnection(net.status === 'open');
  });

  net.on((msg) => {
    switch (msg.t) {
      case 'room': {
        const first = !room;
        room = msg.room;
        if (slowTimer !== null) clearTimeout(slowTimer);
        slowTimer = null;
        sessionStorage.setItem(JOINED_KEY, JSON.stringify({ code: room.code, ...myself() }));
        setRoomInUrl(room.code);
        if (room.host === room.you) savePrefs({ options: room.options });
        if (!room.inGame) showLobby();
        if (first) sound.play('trade');
        notify();
        break;
      }
      case 'game':
        if (!board || board.id !== msg.board.id || seat !== msg.seat) {
          view?.destroy();
          view = null;
          session = null;
        }
        board = msg.board;
        seat = msg.seat;
        break;
      case 'state':
        deadline = msg.timerMs === undefined ? null : Date.now() + msg.timerMs;
        handleState(msg.state);
        break;
      case 'chat':
        chat = msg.replace ? msg.entries : [...chat, ...msg.entries].slice(-60);
        if (!msg.replace && msg.entries.some((c) => c.name !== myself().name)) sound.play('click');
        notify();
        break;
      case 'error':
        if (msg.fatal || !room) finish(msg.message);
        else if (session) session.reportError(msg.message);
        else lobby?.toast(msg.message);
        break;
      case 'left':
        finish();
        break;
    }
  });

  function handleState(state: Snapshot): void {
    if (session) {
      session.game.applySnapshot(state);
      return;
    }
    if (!board || !room) return;
    lobby?.destroy();
    lobby = null;
    session = new RemoteSession(net, Game.fromSnapshot(board, state), seat, hooks);
    view = new GameView(app, session, () => hooks.leave());
  }

  showConnecting();
  slowTimer = window.setTimeout(() => {
    slowTimer = null;
    if (!room && !finished) showConnecting(true);
  }, SLOW_MS);
  net.send(
    start.mode === 'create'
      ? { t: 'create', name: start.name, color: start.color, token, options: start.options }
      : { t: 'join', code: start.code ?? '', name: start.name, color: start.color, token },
  );
}

class LobbyView {
  private room: RoomView | null = null;
  private connected = true;
  private readonly toastBox: HTMLDivElement;
  private readonly screen: HTMLDivElement;
  private seatCount = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly net: NetClient,
    private readonly onLeave: () => void,
  ) {
    this.screen = document.createElement('div');
    this.toastBox = document.createElement('div');
    this.toastBox.className = 'toasts centered';
    root.replaceChildren(this.screen, this.toastBox);
    root.addEventListener('click', this.onClick);
    root.addEventListener('change', this.onChange);
    root.addEventListener('input', this.onInput);
    root.addEventListener('keydown', this.onKeyDown);
  }

  destroy(): void {
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('change', this.onChange);
    this.root.removeEventListener('input', this.onInput);
    this.root.removeEventListener('keydown', this.onKeyDown);
  }

  private sendOptions(options: RoomOptions | null): void {
    if (options) this.net.send({ t: 'setOptions', options });
  }

  private onChange = (ev: Event): void => {
    const el = ev.target as HTMLInputElement;
    if (el.matches('[data-custom-color]')) {
      const c = cleanColor(el.value);
      if (c) this.setColor(c);
      return;
    }
    if (el.matches('[data-name]')) return this.rename(el.value);
    if (this.room) this.sendOptions(readRuleChange(ev.target, this.room.options, this.room.seats.length));
  };

  private onKeyDown = (ev: KeyboardEvent): void => {
    const el = ev.target as HTMLInputElement;
    if (ev.key === 'Enter' && el.matches?.('[data-name], .timer-input, .amount-input')) el.blur();
  };

  private rename(value: string): void {
    const name = value.trim().slice(0, 16);
    if (!name || name === this.room?.seats[this.room.you]?.name) return;
    savePrefs({ name });
    this.net.send({ t: 'setName', name });
  }

  private setColor(color: string): void {
    savePrefs({ color });
    this.net.send({ t: 'setColor', color });
  }

  /** The host draws a map; the room switches to it when saved. */
  private editMap(fresh: boolean): void {
    const room = this.room;
    if (!room) return;
    openMapEditor(fresh ? null : room.options.customMap, room.seats.length, (map) =>
      this.sendOptions({ ...(this.room ?? room).options, map: 'custom', customMap: map }),
    );
  }

  private onInput = (ev: Event): void => syncSliderLabel(ev.target);

  toast(text: string): void {
    showToast(this.toastBox, errHtml(text), 'bad');
    sound.play('bad');
  }

  setConnection(open: boolean): void {
    this.connected = open;
    if (this.room) this.render(this.room);
  }

  private get link(): string {
    return `${location.origin}${location.pathname}?room=${this.room?.code ?? ''}`;
  }

  private onClick = (ev: MouseEvent): void => {
    if (!this.room) return;
    const target = ev.target as Element;
    if (target.closest('button')) sound.play('click');
    if (target.closest('button[data-rule]')) {
      const next = readRuleChange(ev.target, this.room.options, this.room.seats.length);
      if (next?.map === 'custom' && !next.customMap) return this.editMap(true);
      return this.sendOptions(next);
    }
    const color = target.closest<HTMLElement>('[data-color]');
    if (color) return this.setColor(color.dataset.color!);
    const el = target.closest<HTMLElement>('[data-action]');
    if (!el) return;
    const arg = el.dataset.arg ?? '';
    switch (el.dataset.action) {
      case 'copy': {
        const input = this.screen.querySelector<HTMLInputElement>(`input[data-link="${arg}"]`);
        const text = input?.value ?? this.link;
        navigator.clipboard?.writeText(text).then(
          () => showToast(this.toastBox, t('Link copied'), 'good'),
          () => input?.select(),
        ) ?? input?.select();
        break;
      }
      case 'share':
        void navigator.share?.({ title: 'Colonist Rush', text: t('Join my game of Colonist Rush!'), url: this.link }).catch(() => {});
        break;
      case 'edit-map':
      case 'new-map':
        this.editMap(el.dataset.action === 'new-map');
        break;
      case 'add-bot':
        this.net.send({ t: 'addBot' });
        break;
      case 'remove':
        this.net.send({ t: 'removeSeat', seat: +arg });
        break;
      case 'start':
        this.net.send({ t: 'start' });
        break;
      case 'leave':
        this.onLeave();
        break;
    }
  };

  render(room: RoomView): void {
    // Someone new sat down.
    if (this.room && room.seats.length > this.seatCount) sound.play('offer');
    this.seatCount = room.seats.length;
    this.room = room;
    const isHost = room.host === room.you;
    const me = room.seats[room.you];
    const others = room.seats.filter((_, i) => i !== room.you).map((s) => s.color);
    const seats = room.seats
      .map((s, i) => {
        const tags = [
          i === room.you ? `<em>${t('(you)')}</em>` : '',
          i === room.host ? `<span class="tag host">${art('crown')} ${t('host')}</span>` : '',
          s.kind === 'bot' ? `<span class="tag">${art('bot')} ${t('bot')}</span>` : '',
          s.kind === 'human' && !s.connected ? `<span class="tag warn">${t('offline')}</span>` : '',
        ].join(' ');
        const remove = isHost && s.kind === 'bot' ? `<button class="ghost small" data-action="remove" data-arg="${i}" title="${t('Remove bot')}">✕</button>` : '';
        return `<li style="--pc:${s.color}"><span class="avatar">${esc(s.name.slice(0, 1).toUpperCase())}</span><span class="seat-name">${esc(s.name)}</span> ${tags}${remove}</li>`;
      })
      .join('');
    const empty = Array.from({ length: MAX_SEATS - room.seats.length }, () => `<li class="empty-seat">${t('Open seat')}</li>`).join('');
    const lan = (room.lanHosts ?? [])
      .map((ip) => `${location.protocol}//${ip}${location.port ? `:${location.port}` : ''}${location.pathname}?room=${room.code}`)
      .map((url, i) => `<div class="share"><input readonly data-link="lan${i}" value="${esc(url)}" /><button data-action="copy" data-arg="lan${i}">${t('Copy')}</button></div>`)
      .join('');

    // Every update redraws the lobby: keep the scroll position and whatever is being typed.
    const scroll = this.screen.querySelector('.start')?.scrollTop ?? 0;
    const focused = document.activeElement as HTMLInputElement | null;
    const typing = focused && this.screen.contains(focused) && (focused.matches('[data-name]') || focused.matches('.timer-input')) ? { sel: focused.matches('[data-name]') ? '[data-name]' : '.timer-input', value: focused.value } : null;
    this.screen.innerHTML = `
      <div class="start">
        <div class="start-card wide lobby-card">
          <button type="button" class="ghost icon-btn card-close" data-action="leave" title="${t('Leave room')}" aria-label="${t('Leave room')}">✕</button>
          <div class="start-logo small">COLONIST <span>RUSH</span></div>
          ${this.connected ? '' : `<div class="net-banner">${t('Connection lost. Reconnecting…')}</div>`}
          <div class="start-cols"><div class="start-col">
          <div class="room-code"><span class="muted">${t('Room')}</span> <b>${esc(room.code)}</b></div>
          <div class="share"><input readonly data-link="main" value="${esc(this.link)}" /><button data-action="copy" data-arg="main">${art('copy')} ${t('Copy link')}</button>
            ${'share' in navigator ? `<button data-action="share" title="${t('Share')}">${art('share')}</button>` : ''}</div>
          ${lan ? `<p class="muted">${t('Friends on your Wi-Fi can use:')}</p>${lan}` : ''}
          <h3>${t('Players')} (${room.seats.length}/${MAX_SEATS})</h3>
          <ul class="seats">${seats}${empty}</ul>
          ${isHost && room.seats.length < MAX_SEATS ? `<button data-action="add-bot">${art('bot')} ${t('+ Add a bot')}</button>` : ''}
          <div class="you-box">
            <label class="field"><span>${t('Your name')}</span><input data-name maxlength="16" value="${esc(me?.name ?? '')}" /></label>
            <div class="field"><span>${t('Your color')}</span>${colorPickerHtml(me?.color ?? '#ffffff', 'data-color', (c) => c !== me?.color && tooClose(c, others))}</div>
          </div>
          </div><div class="start-col">
          <h3>${t('Game options')}</h3>
          ${rulesFormHtml(room.options, { players: room.seats.length, editable: isHost, timer: true })}
          ${
            isHost
              ? `<button class="primary big" data-action="start" ${room.seats.length >= 2 ? '' : 'disabled'}>▶ ${t('Start game')}</button>
                 ${room.seats.length < 2 ? `<p class="muted">${t('Invite a friend or add a bot to start.')}</p>` : ''}`
              : `<p class="waiting"><span class="spinner"></span> ${t('Waiting for the host to start…')}</p>`
          }
          <button class="ghost" data-action="leave">${t('Leave room')}</button>
          </div></div>
        </div>
      </div>`;
    const start = this.screen.querySelector('.start');
    if (start) start.scrollTop = scroll;
    if (typing) {
      const input = this.screen.querySelector<HTMLInputElement>(typing.sel);
      if (input) {
        input.value = typing.value;
        input.focus();
      }
    }
  }
}
