import { Game } from '../game/game';
import type { Action, Board, Snapshot } from '../game/types';
import { NetClient } from '../net/client';
import { MAX_SEATS, PALETTE, type ChatEntry, type RoomOptions, type RoomView } from '../net/protocol';
import { GameView } from './game-view';
import { esc, showToast } from './html';
import { openMapEditor } from './map-editor';
import { readRuleChange, rulesFormHtml, syncSliderLabel } from './rules-form';
import type { OnlineHooks, Session } from './session';

export interface OnlineStart {
  mode: 'create' | 'join';
  code?: string;
  name: string;
  color: string;
  options: RoomOptions;
}

const TOKEN_KEY = 'colonist-rush.token';
export const JOINED_KEY = 'colonist-rush.joined';

/** One id per browser tab, so a refreshed tab gets its seat back while a second tab joins as someone new. */
function tabToken(): string {
  let t = sessionStorage.getItem(TOKEN_KEY);
  if (!t) {
    t = crypto.randomUUID();
    sessionStorage.setItem(TOKEN_KEY, t);
  }
  return t;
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
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((fn) => fn());

  const finish = (message?: string) => {
    if (finished) return;
    finished = true;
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

  const showConnecting = () => {
    app.innerHTML = `<div class="start"><div class="start-card"><div class="start-logo">COLONIST <span>RUSH</span></div>
      <p class="tagline">Connecting to the game server…</p><button data-action="cancel">Cancel</button></div></div>`;
    app.querySelector('[data-action=cancel]')!.addEventListener('click', () => finish());
  };

  const showLobby = () => {
    view?.destroy();
    view = null;
    session = null;
    board = null;
    if (!lobby) lobby = new LobbyView(app, net, () => hooks.leave());
    lobby.render(room!);
  };

  net.rejoin = () =>
    room
      ? { t: 'join', code: room.code, name: start.name, color: start.color, token }
      : start.mode === 'join'
        ? { t: 'join', code: start.code ?? '', name: start.name, color: start.color, token }
        : null;

  net.onStatus(() => {
    notify();
    lobby?.setConnection(net.status === 'open');
  });

  net.on((msg) => {
    switch (msg.t) {
      case 'room':
        room = msg.room;
        sessionStorage.setItem(JOINED_KEY, JSON.stringify({ code: room.code, name: start.name, color: start.color }));
        setRoomInUrl(room.code);
        if (!room.inGame) showLobby();
        notify();
        break;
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
  }

  destroy(): void {
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('change', this.onChange);
    this.root.removeEventListener('input', this.onInput);
  }

  private sendOptions(options: RoomOptions | null): void {
    if (options) this.net.send({ t: 'setOptions', options });
  }

  private onChange = (ev: Event): void => {
    if (this.room) this.sendOptions(readRuleChange(ev.target, this.room.options));
  };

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
    showToast(this.toastBox, text, 'bad');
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
    if ((ev.target as Element).closest('button[data-rule]')) {
      const next = readRuleChange(ev.target, this.room.options);
      if (next?.map === 'custom' && !next.customMap) return this.editMap(true);
      return this.sendOptions(next);
    }
    const el = (ev.target as Element).closest<HTMLElement>('[data-action]');
    if (!el) return;
    const arg = el.dataset.arg ?? '';
    switch (el.dataset.action) {
      case 'copy': {
        const input = this.screen.querySelector<HTMLInputElement>(`input[data-link="${arg}"]`);
        const text = input?.value ?? this.link;
        navigator.clipboard?.writeText(text).then(
          () => showToast(this.toastBox, 'Link copied', 'good'),
          () => input?.select(),
        ) ?? input?.select();
        break;
      }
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
      case 'color':
        this.net.send({ t: 'setColor', color: arg });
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
    this.room = room;
    const isHost = room.host === room.you;
    const me = room.seats[room.you];
    const used = new Set(room.seats.filter((_, i) => i !== room.you).map((s) => s.color));
    const seats = room.seats
      .map((s, i) => {
        const tags = [
          i === room.you ? '<em>(you)</em>' : '',
          i === room.host ? '<span class="tag">host</span>' : '',
          s.kind === 'bot' ? '<span class="tag">bot</span>' : '',
          s.kind === 'human' && !s.connected ? '<span class="tag warn">offline</span>' : '',
        ].join(' ');
        const remove = isHost && s.kind === 'bot' ? `<button class="ghost small" data-action="remove" data-arg="${i}" title="Remove bot">✕</button>` : '';
        return `<li style="--pc:${s.color}"><span class="swatch"></span><span class="seat-name">${esc(s.name)}</span> ${tags}${remove}</li>`;
      })
      .join('');
    const empty = Array.from({ length: MAX_SEATS - room.seats.length }, () => '<li class="empty-seat">Open seat</li>').join('');
    const lan = (room.lanHosts ?? [])
      .map((ip) => `${location.protocol}//${ip}${location.port ? `:${location.port}` : ''}${location.pathname}?room=${room.code}`)
      .map((url, i) => `<div class="share"><input readonly data-link="lan${i}" value="${esc(url)}" /><button data-action="copy" data-arg="lan${i}">Copy</button></div>`)
      .join('');

    // Every update redraws the lobby: keep the scroll position.
    const scroll = this.screen.querySelector('.start')?.scrollTop ?? 0;
    this.screen.innerHTML = `
      <div class="start">
        <div class="start-card wide lobby-card">
          <div class="start-logo small">COLONIST <span>RUSH</span></div>
          ${this.connected ? '' : '<div class="net-banner">Connection lost. Reconnecting…</div>'}
          <div class="start-cols"><div class="start-col">
          <div class="room-code">Room <b>${esc(room.code)}</b></div>
          <div class="share"><input readonly data-link="main" value="${esc(this.link)}" /><button data-action="copy" data-arg="main">Copy link</button></div>
          ${lan ? `<p class="muted">Friends on your Wi-Fi can use:</p>${lan}` : ''}
          <h3>Players (${room.seats.length}/${MAX_SEATS})</h3>
          <ul class="seats">${seats}${empty}</ul>
          ${isHost && room.seats.length < MAX_SEATS ? '<button data-action="add-bot">+ Add a bot</button>' : ''}
          <div class="field"><span>Your color</span><div class="swatches">${PALETTE.map(
            (c) => `<button type="button" class="swatch-btn ${c.value === me?.color ? 'sel' : ''}" data-action="color" data-arg="${c.value}" title="${c.name}" style="--pc:${c.value}" ${used.has(c.value) ? 'disabled' : ''}></button>`,
          ).join('')}</div></div>
          </div><div class="start-col">
          <h3>Game options</h3>
          ${rulesFormHtml(room.options, { players: room.seats.length, editable: isHost, timer: true })}
          ${
            isHost
              ? `<button class="primary big" data-action="start" ${room.seats.length >= 2 ? '' : 'disabled'}>Start game</button>`
              : '<p class="waiting">Waiting for the host to start…</p>'
          }
          <button class="ghost" data-action="leave">Leave room</button>
          </div></div>
        </div>
      </div>`;
    const start = this.screen.querySelector('.start');
    if (start) start.scrollTop = scroll;
  }
}
