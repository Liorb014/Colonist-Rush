import { Game } from '../game/game';
import { BOT_LEVELS, TERRAIN_INFO, isBotLevel, type Action, type Board, type BotLevel, type DiceThrow, type Snapshot } from '../game/types';
import { NetClient } from '../net/client';
import { tabId } from '../net/here';
import { MAX_SEATS, cleanColor, tooClose, type ChatEntry, type RoomOptions, type RoomView } from '../net/protocol';
import { art } from './art';
import { sound } from './audio';
import { GameView } from './game-view';
import { esc, showToast } from './html';
import { errHtml, t } from './i18n';
import { openMapEditor } from './map-editor';
import { onPrefs, prefs, savePrefs } from './prefs';
import { readRuleChange, rulesFormHtml, syncSliderLabel } from './rules-form';
import type { OnlineHooks, Session } from './session';
import { colorPickerHtml, openSettings } from './settings';

/**
 * The small page that is always up and opens the game behind it (loading/). Invitations go there, so that a friend who
 * opens one while the server sleeps gets our loading page too. Any other address invites to itself.
 */
const DOORS: Record<string, string> = { 'colonist-rush.onrender.com': 'https://play-colonist-rush.onrender.com/' };

/** A pointy-top hexagon, a little smaller than its spacing so the tiles show a gap. */
const LOADER_HEX = '0,-14.5 12.56,-7.25 12.56,7.25 0,14.5 -12.56,7.25 -12.56,-7.25';

/**
 * While the game connects: an island builds itself, the six lands one by one
 * around a home tile, then clears in the same order and starts again.
 */
function islandLoader(): string {
  const ring = (['timber', 'clay', 'fiber', 'grain', 'iron', 'wasteland'] as const).map((terrain, i) => {
    const a = ((i * 60 - 60) * Math.PI) / 180;
    const x = (27.71 * Math.cos(a)).toFixed(2);
    const y = (27.71 * Math.sin(a)).toFixed(2);
    return `<g transform="translate(${x} ${y})"><polygon class="hl-tile" style="--i:${i};fill:${TERRAIN_INFO[terrain].color}" points="${LOADER_HEX}"/></g>`;
  });
  return `<svg class="island-loader" viewBox="-46 -46 92 92" role="img" aria-label="${t('Loading…')}">${ring.join('')}
    <polygon class="hl-tile hl-home" style="--i:6.5" points="${LOADER_HEX}"/>
    <path class="hl-house" style="--i:7.5" d="M0,-7.5 L7.5,-1.2 L5,-1.2 L5,6 L-5,6 L-5,-1.2 L-7.5,-1.2 Z"/></svg>`;
}

export interface OnlineStart {
  mode: 'create' | 'join';
  code?: string;
  name: string;
  color: string;
  options: RoomOptions;
  /** Offered when the game server cannot be reached: play against bots in this browser instead. */
  offline?: () => void;
  /** A refreshed tab going back to its room (not a code typed in or a link): worth waiting for after an update. */
  resume?: boolean;
}

const TOKEN_KEY = 'colonist-rush.token';
const LEVEL_NAMES: Record<BotLevel, string> = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };

/** A bot's level: three buttons for the host, a tag for everyone else. */
function botLevelHtml(level: BotLevel, seat: number | null): string {
  if (seat === null) return `<span class="tag bot-level ${level}">${t(LEVEL_NAMES[level])}</span>`;
  return `<span class="seg mini bot-level" role="group" aria-label="${t('Bot level')}">${BOT_LEVELS.map(
    (l) => `<button type="button" data-action="bot-level" data-arg="${seat}:${l}" class="${l === level ? 'sel' : ''}" aria-pressed="${l === level}">${t(LEVEL_NAMES[l])}</button>`,
  ).join('')}</span>`;
}

export const JOINED_KEY = 'colonist-rush.joined';
/** A sealed copy of my room, in case a server stops without handing it over (see `KeptRoom`). */
const SAVED_KEY = 'colonist-rush.saved-room';
/** How long to wait for the server before offering to play offline. */
const SLOW_MS = 6000;
/**
 * How long to keep asking for a room the server doesn't have, when I was in
 * it. Right after an update the old server may still be handing it over (it
 * checks every 5 seconds whether the new one is taking players).
 */
const MISSING_MS = 20_000;
const MISSING_RETRY_MS = 2000;
/**
 * A copy the server saved along the way can be some seconds behind the game.
 * Right after an update the old server may still be handing the game over as
 * it really is, so such a copy is only offered once the room has been missing
 * this long.
 */
const USE_COPY_AFTER_MS = 8000;

/** One id per browser tab, so a refreshed tab gets its seat back while a second tab joins as someone new. */
function tabToken(): string {
  let tok = sessionStorage.getItem(TOKEN_KEY);
  if (!tok) {
    tok = crypto.randomUUID();
    sessionStorage.setItem(TOKEN_KEY, tok);
  }
  return tok;
}

/**
 * A sealed copy of my room. The server sends one every so often (in case it
 * dies), and an `exact` one when it stops for an update: the room as it stopped.
 */
interface KeptRoom {
  code: string;
  sealed: string;
  exact: boolean;
}

/** The copy kept for `code`, if any. It survives a page refresh. */
function keptRoom(code: string): KeptRoom | undefined {
  try {
    const kept = JSON.parse(sessionStorage.getItem(SAVED_KEY) ?? 'null') as KeptRoom | null;
    return kept?.code === code && typeof kept.sealed === 'string' ? kept : undefined;
  } catch {
    return undefined;
  }
}

function keepRoom(kept: KeptRoom): void {
  try {
    sessionStorage.setItem(SAVED_KEY, JSON.stringify(kept));
  } catch {
    // storage full or blocked: the other players can still bring the room back
  }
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
  /** From the server saying it is stopping for an update until the next server gives the room back. */
  let updating = false;
  /** Since when the server has said it doesn't have my room (see `MISSING_MS`). */
  let missingSince: number | null = null;
  let missingTimer: number | null = null;
  let slowTimer: number | null = null;
  const listeners = new Set<() => void>();
  const reactionListeners = new Set<(seat: number, emoji: string) => void>();
  const notify = () => listeners.forEach((fn) => fn());

  /** The name and color I play under now (they can change in the lobby). */
  const myself = () => {
    const s = room?.seats[room.you];
    return { name: s?.name ?? start.name, color: s?.color ?? start.color };
  };

  /** Connected, and to a server that has my room. */
  const inRoom = () => net.status === 'open' && missingSince === null;

  const finish = (message?: string) => {
    if (finished) return;
    finished = true;
    if (slowTimer !== null) clearTimeout(slowTimer);
    if (missingTimer !== null) clearTimeout(missingTimer);
    net.close();
    view?.destroy();
    lobby?.destroy();
    sessionStorage.removeItem(JOINED_KEY);
    sessionStorage.removeItem(SAVED_KEY);
    setRoomInUrl(null);
    exit(message);
  };

  const hooks: OnlineHooks = {
    room: () => room!,
    chat: () => chat,
    connected: inRoom,
    updating: () => updating,
    deadline: () => deadline,
    sendChat: (text) => net.send({ t: 'chat', text }),
    sendReaction: (emoji) => net.send({ t: 'react', emoji }),
    onReaction: (fn) => {
      reactionListeners.add(fn);
      return () => reactionListeners.delete(fn);
    },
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
      <div class="connecting">${islandLoader()}<p>${t('Connecting to the game server…')}</p></div>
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
    if (!lobby) lobby = new LobbyView(app, net, () => hooks.leave(), () => updating);
    lobby.render(room!);
  };

  /** The sealed room to offer when joining `code`, in case the server no longer has it (see `USE_COPY_AFTER_MS`). */
  const copyOf = (code: string): string | undefined => {
    const kept = keptRoom(code);
    if (!kept) return undefined;
    const waited = missingSince !== null && Date.now() - missingSince >= USE_COPY_AFTER_MS;
    return kept.exact || waited ? kept.sealed : undefined;
  };

  // A rejoin carries the sealed room, in case the server was restarted and no longer has it.
  net.rejoin = () => {
    const me = myself();
    const code = room?.code ?? (start.mode === 'join' ? (start.code ?? '') : null);
    return code === null ? null : { t: 'join', code, name: me.name, color: me.color, token, tab: tabId(), sealed: copyOf(code) };
  };

  net.onStatus(() => {
    if (net.status === 'open' && slowTimer !== null) {
      clearTimeout(slowTimer);
      slowTimer = null;
    }
    notify();
    lobby?.setConnection(inRoom());
  });

  /**
   * The server doesn't have my room. If I was in it (or this tab is coming back
   * to it after a refresh), an update may still be bringing it over from the
   * last server: ask again every few seconds, for a while. False once that
   * while is over.
   */
  const keepLooking = (): boolean => {
    const now = Date.now();
    missingSince ??= now;
    if (now - missingSince >= MISSING_MS) return false;
    missingTimer ??= window.setTimeout(() => {
      missingTimer = null;
      const again = net.rejoin?.();
      if (again && !finished) net.send(again);
    }, MISSING_RETRY_MS);
    notify();
    lobby?.setConnection(false);
    return true;
  };

  net.on((msg) => {
    switch (msg.t) {
      case 'room': {
        const first = !room;
        room = msg.room;
        if (slowTimer !== null) clearTimeout(slowTimer);
        slowTimer = null;
        updating = false;
        missingSince = null;
        if (missingTimer !== null) clearTimeout(missingTimer);
        missingTimer = null;
        lobby?.setConnection(inRoom());
        // This server has the room, and the game goes on from here: a copy from an update is no longer the latest.
        {
          const kept = keptRoom(room.code);
          if (kept?.exact) keepRoom({ ...kept, exact: false });
        }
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
        handleState(msg.state, msg.throw);
        break;
      case 'chat':
        chat = msg.replace ? msg.entries : [...chat, ...msg.entries].slice(-60);
        if (!msg.replace && msg.entries.some((c) => c.name !== myself().name)) sound.play('click');
        notify();
        break;
      case 'react':
        reactionListeners.forEach((fn) => fn(msg.seat, msg.emoji));
        break;
      case 'error':
        if (msg.missing && (room || start.resume)) {
          if (!keepLooking()) finish(updating ? t('The server was updated, but this game could not be brought back.') : msg.message);
        } else if (missingSince !== null) {
          // About something sent before the room was back (a click, a chat line): nothing to show.
        } else if (updating) finish(t('The server was updated, but this game could not be brought back.'));
        else if (msg.fatal || !room) finish(msg.message);
        else if (session) session.reportError(msg.message);
        else lobby?.toast(msg.message);
        break;
      case 'left':
        finish();
        break;
      case 'moving':
        // The server is stopping for an update. Keep the room it sealed; reconnecting hands it to the next server.
        if (!room) break;
        keepRoom({ code: room.code, sealed: msg.sealed, exact: true });
        updating = true;
        notify();
        lobby?.setConnection(inRoom());
        break;
      case 'saved':
        // Sent every so often: if this server dies without handing the room over, the next one brings it back from this.
        if (room) keepRoom({ code: room.code, sealed: msg.sealed, exact: false });
        break;
    }
  });

  function handleState(state: Snapshot, th?: DiceThrow): void {
    if (session) {
      if (th) session.game.lastThrow = th;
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
      ? { t: 'create', name: start.name, color: start.color, token, tab: tabId(), options: start.options }
      : { t: 'join', code: start.code ?? '', name: start.name, color: start.color, token, tab: tabId(), sealed: copyOf(start.code ?? '') },
  );
}

class LobbyView {
  private room: RoomView | null = null;
  private connected = true;
  private readonly toastBox: HTMLDivElement;
  private readonly screen: HTMLDivElement;
  private seatCount = 0;
  /** The bot whose name and color the host has open for editing, by seat. */
  private editingBot: number | null = null;
  private lang = prefs().lang;
  private readonly offPrefs: () => void;

  constructor(
    private readonly root: HTMLElement,
    private readonly net: NetClient,
    private readonly onLeave: () => void,
    /** True while the server is stopping for an update and the room is on its way to the next one. */
    private readonly updating: () => boolean,
  ) {
    this.screen = document.createElement('div');
    this.toastBox = document.createElement('div');
    this.toastBox.className = 'toasts centered';
    root.replaceChildren(this.screen, this.toastBox);
    root.addEventListener('click', this.onClick);
    root.addEventListener('change', this.onChange);
    root.addEventListener('input', this.onInput);
    root.addEventListener('keydown', this.onKeyDown);
    // The settings window can switch the language.
    this.offPrefs = onPrefs((p) => {
      if (p.lang === this.lang) return;
      this.lang = p.lang;
      if (this.room) this.render(this.room);
    });
  }

  destroy(): void {
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('change', this.onChange);
    this.root.removeEventListener('input', this.onInput);
    this.root.removeEventListener('keydown', this.onKeyDown);
    this.offPrefs();
  }

  private sendOptions(options: RoomOptions | null): void {
    if (options) this.net.send({ t: 'setOptions', options });
  }

  private onChange = (ev: Event): void => {
    const el = ev.target as HTMLInputElement;
    // A bot's name or color, which the host is editing.
    const botSeat = el.closest<HTMLElement>('[data-bot-seat]')?.dataset.botSeat;
    if (botSeat !== undefined) {
      if (el.matches('[data-custom-color]')) this.setBotColor(+botSeat, cleanColor(el.value));
      if (el.matches('[data-bot-name]')) this.renameBot(+botSeat, el.value);
      return;
    }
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
    if (ev.key === 'Enter' && el.matches?.('[data-name], [data-bot-name], .timer-input, .amount-input')) el.blur();
  };

  /** The host renames a bot. */
  private renameBot(seat: number, value: string): void {
    const name = value.trim().slice(0, 16);
    if (!name || name === this.room?.seats[seat]?.name) return;
    this.net.send({ t: 'setName', name, seat });
  }

  /** The host gives a bot another color. */
  private setBotColor(seat: number, color: string | null): void {
    if (!color || !Number.isInteger(seat) || color === this.room?.seats[seat]?.color) return;
    this.net.send({ t: 'setColor', color, seat });
  }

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
    return `${DOORS[location.host] ?? location.origin + location.pathname}?room=${this.room?.code ?? ''}`;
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
    const botColor = target.closest<HTMLElement>('[data-bot-color]');
    if (botColor) return this.setBotColor(Number(botColor.closest<HTMLElement>('[data-bot-seat]')?.dataset.botSeat), botColor.dataset.botColor!);
    const color = target.closest<HTMLElement>('[data-color]');
    if (color) return this.setColor(color.dataset.color!);
    const el = target.closest<HTMLElement>('[data-action]');
    if (!el) return;
    const arg = el.dataset.arg ?? '';
    switch (el.dataset.action) {
      case 'copy': {
        const link = this.screen.querySelector<HTMLElement>(`[data-link="${arg}"]`);
        const text = link?.textContent?.trim() || this.link;
        // Where copying isn't allowed, select the whole link so it can be copied by hand.
        const select = (): void => {
          if (link) getSelection()?.selectAllChildren(link);
        };
        navigator.clipboard?.writeText(text).then(() => showToast(this.toastBox, t('Link copied'), 'good'), select) ?? select();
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
        this.net.send({ t: 'addBot', level: prefs().botLevel });
        break;
      case 'bot-level': {
        const [seat, level] = arg.split(':');
        if (isBotLevel(level)) {
          this.net.send({ t: 'setBotLevel', seat: +seat, level });
          // New bots start at the level last chosen.
          savePrefs({ botLevel: level });
        }
        break;
      }
      case 'remove':
        this.editingBot = null;
        this.net.send({ t: 'removeSeat', seat: +arg });
        break;
      case 'edit-bot':
        this.editingBot = this.editingBot === +arg ? null : +arg;
        this.render(this.room);
        break;
      case 'start':
        this.net.send({ t: 'start' });
        break;
      case 'leave':
        this.onLeave();
        break;
      case 'settings':
        openSettings({ profile: false });
        break;
    }
  };

  render(room: RoomView): void {
    // Someone new sat down.
    if (this.room && room.seats.length > this.seatCount) sound.play('offer');
    // Someone left and the seats moved up: the open bot editor may now point at another seat.
    if (room.seats.length < this.seatCount) this.editingBot = null;
    this.seatCount = room.seats.length;
    this.room = room;
    const isHost = room.host === room.you;
    const me = room.seats[room.you];
    const others = room.seats.filter((_, i) => i !== room.you).map((s) => s.color);
    // Only the host edits bots, and only a seat that still holds a bot.
    if (!isHost || (this.editingBot !== null && room.seats[this.editingBot]?.kind !== 'bot')) this.editingBot = null;
    const seats = room.seats
      .map((s, i) => {
        const tags = [
          i === room.you ? `<em>${t('(you)')}</em>` : '',
          i === room.host ? `<span class="tag host">${art('crown')} ${t('host')}</span>` : '',
          s.kind === 'bot' ? `<span class="tag bot-tag" title="${t('bot')}">${art('bot')}<span class="tag-word"> ${t('bot')}</span></span>` : '',
          s.kind === 'human' && !s.connected ? `<span class="tag warn">${t('offline')}</span>` : '',
        ].join(' ');
        const hostsBot = isHost && s.kind === 'bot';
        const open = hostsBot && this.editingBot === i;
        const remove = hostsBot ? `<button class="ghost small" data-action="remove" data-arg="${i}" title="${t('Remove bot')}">✕</button>` : '';
        const edit = hostsBot
          ? `<button class="ghost small edit-bot ${open ? 'sel' : ''}" data-action="edit-bot" data-arg="${i}" title="${t('Edit bot')}" aria-label="${t('Edit bot')}" aria-expanded="${open}">${art('pencil')}</button>`
          : '';
        const botLevel = s.level ?? 'normal';
        // The host's three level buttons; when the list is narrow they move into the bot's editor
        // and the row shows the level as a tag, as everyone else sees it.
        const level =
          s.kind !== 'bot' ? '' : hostsBot ? `${botLevelHtml(botLevel, i)}<span class="narrow-level">${botLevelHtml(botLevel, null)}</span>` : botLevelHtml(botLevel, null);
        // The host's editor for this bot: its name and its color, away from everyone else's.
        const taken = room.seats.filter((_, j) => j !== i).map((o) => o.color);
        const editor = open
          ? `<div class="bot-edit" data-bot-seat="${i}">
              <label class="field"><span>${t('Bot name')}</span><input data-bot-name maxlength="16" value="${esc(s.name)}" /></label>
              <div class="field"><span>${t('Bot color')}</span>${colorPickerHtml(s.color, 'data-bot-color', (c) => c !== s.color && tooClose(c, taken))}</div>
              <div class="field level-field"><span>${t('Bot level')}</span>${botLevelHtml(botLevel, i)}</div>
            </div>`
          : '';
        // The level sits right after the bot tag; the host's pencil and ✕ go to the end of the row.
        const tools = edit || remove ? `<span class="seat-tools">${edit}${remove}</span>` : '';
        return `<li style="--pc:${s.color}"><div class="seat-row"><span class="avatar">${esc(s.name.slice(0, 1).toUpperCase())}</span><span class="seat-name" title="${esc(s.name)}">${esc(s.name)}</span> ${tags}${level}${tools}</div>${editor}</li>`;
      })
      .join('');
    const empty = Array.from({ length: MAX_SEATS - room.seats.length }, () => `<li class="empty-seat">${t('Open seat')}</li>`).join('');
    const lan = (room.lanHosts ?? [])
      .map((ip) => `${location.protocol}//${ip}${location.port ? `:${location.port}` : ''}${location.pathname}?room=${room.code}`)
      .map(
        (url, i) =>
          `<div class="room-share"><div class="room-link"><bdi data-link="lan${i}">${esc(url)}</bdi></div><div class="share-actions"><button data-action="copy" data-arg="lan${i}">${art('copy')} ${t('Copy')}</button></div></div>`,
      )
      .join('');

    // Every update redraws the lobby: keep the scroll position and whatever is being typed.
    const scroll = this.screen.querySelector('.start')?.scrollTop ?? 0;
    const focused = document.activeElement as HTMLInputElement | null;
    const typedIn = (el: HTMLInputElement): string | null => {
      if (el.matches('[data-name]')) return '[data-name]';
      if (el.matches('.timer-input')) return '.timer-input';
      const bot = el.matches('[data-bot-name]') ? el.closest<HTMLElement>('[data-bot-seat]')?.dataset.botSeat : undefined;
      return bot !== undefined ? `[data-bot-seat="${bot}"] [data-bot-name]` : null;
    };
    const sel = focused && this.screen.contains(focused) ? typedIn(focused) : null;
    const typing = focused && sel ? { sel, value: focused.value } : null;
    this.screen.innerHTML = `
      <div class="start">
        <div class="start-card wide lobby-card">
          <button type="button" class="ghost icon-btn card-settings" data-action="settings" title="${t('Settings')}" aria-label="${t('Settings')}">${art('gear')}</button>
          <button type="button" class="ghost icon-btn card-close" data-action="leave" title="${t('Leave room')}" aria-label="${t('Leave room')}">✕</button>
          <div class="start-logo small">COLONIST <span>RUSH</span></div>
          ${
            this.updating()
              ? `<div class="net-banner">${t('The server is updating. Back in a moment…')}</div>`
              : this.connected
                ? ''
                : `<div class="net-banner">${t('Connection lost. Reconnecting…')}</div>`
          }
          <div class="start-cols"><div class="start-col">
          <div class="room-code"><span class="muted">${t('Room')}</span> <b>${esc(room.code)}</b></div>
          <div class="room-share">
            <div class="room-link"><bdi data-link="main">${esc(this.link)}</bdi></div>
            <div class="share-actions"><button data-action="copy" data-arg="main">${art('copy')} ${t('Copy link')}</button>
              ${'share' in navigator ? `<button data-action="share" title="${t('Share')}" aria-label="${t('Share')}">${art('share')}</button>` : ''}</div>
          </div>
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
