import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { basename } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { botNeedsToAct, botStep, timeOut } from '../src/game/ai';
import { TurnClock } from '../src/game/clock';
import { throwShowMs } from '../src/game/dice3d';
import { Game, GameError, type GameSave } from '../src/game/game';
import { isBotLevel, type Action, type BotLevel, type DiceThrow } from '../src/game/types';
import {
  BOT_NAMES,
  DEFAULT_ROOM_OPTIONS,
  MAX_SEATS,
  cleanColor,
  cleanRoomOptions,
  freePaletteColor,
  tooClose,
  REACTIONS,
  type ChatEntry,
  type ClientMsg,
  type RoomOptions,
  type RoomView,
  type ServerMsg,
} from '../src/net/protocol';
import { EntryLog, type EntryLogOptions, type Here, type KeptEntry, type Present } from './entries';
import { MAX_SEALED, keySource, seal, unseal } from './seal';

export interface ServerOptions {
  /** How long a disconnected player's seat waits before a bot plays for them. */
  awayMs?: number;
  /** Fixed delay between bot moves. By default it varies by phase, like the local game. */
  botDelayMs?: number;
  /** How long a room with nobody connected is kept before it is deleted. */
  emptyRoomMs?: number;
  /** Length of one turn-timer second in ms (tests shorten it). */
  timerUnitMs?: number;
  /** How often, at most, a changing room's players get a sealed copy of it (see `Room.keepSafe`). */
  keepSafeMs?: number;
  /** How often to look whether the number of players or rooms changed (see `logStats`); 0 never looks. */
  statsEveryMs?: number;
  /** The entry history (see `EntryLog`); tests send it to a server of their own. */
  entries?: Partial<EntryLogOptions>;
}
type RoomConfig = Required<Omit<ServerOptions, 'entries'>>;

type Timer = ReturnType<typeof setTimeout>;

interface Seat {
  kind: 'human' | 'bot';
  name: string;
  color: string;
  token: string | null;
  socket: WebSocket | null;
  awayTimer: Timer | null;
  /** Connected from the machine running the server. */
  isLocal: boolean;
  /** A bot's level. */
  level?: BotLevel;
  /** The player's tab, by the random id it also says it is open with (see src/net/here.ts). */
  tab?: string | null;
  /** The player's entry in the history: only a random id and times. It goes along to the next server. */
  entry?: KeptEntry;
}

interface Conn {
  room: Room | null;
  seat: Seat | null;
  lastChat: number;
  lastReact: number;
  local: boolean;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const CHAT_LIMIT = 60;
const MAX_ROOMS = 1000;

/** A room as one server hands it to the next through its players (sealed, so they can't read or change it). */
interface RoomSave {
  v: typeof SAVE_VERSION;
  code: string;
  /** When it was saved: an old save is refused, so a long-gone game can't come back. */
  at: number;
  seats: Array<Pick<Seat, 'kind' | 'name' | 'color' | 'token' | 'level' | 'entry'>>;
  host: number;
  options: RoomOptions;
  chat: ChatEntry[];
  game: GameSave | null;
}
const SAVE_VERSION = 1;
const SAVE_MAX_AGE_MS = 15 * 60_000;

function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new GameError(msg);
}

const cleanName = (v: unknown) =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 16) : '';

/** The name someone typed; empty for the one a seat gets when they typed none ("Player", or "Player 2" next to it). */
const givenName = (name: string) => (/^Player( \d+)?$/.test(name) ? '' : name);

/**
 * Names for the log, as a JSON list, 50 at most. Quotes in a name are escaped, and so is everything invisible (line
 * breaks, right-to-left marks), so no name can break the line or look like another part of it.
 */
export const logNames = (names: string[]) =>
  JSON.stringify(names.slice(0, 50)).replace(/(?! )[\p{C}\p{Z}]/gu, (c) =>
    [...Array(c.length).keys()].map((i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, '0')}`).join(''),
  );

const cleanToken = (v: unknown) => (typeof v === 'string' && /^[\w-]{8,64}$/.test(v) ? v : null);

const VIRTUAL_ADAPTER = /vethernet|virtualbox|vmware|docker|wsl|hyper-v|loopback|bluetooth/i;

/** Addresses friends on the same network could reach: IPv4, not loopback, link-local or a virtual adapter. */
function lanAddresses(): string[] {
  return Object.entries(networkInterfaces())
    .filter(([name]) => !VIRTUAL_ADAPTER.test(name))
    .flatMap(([, list]) => list ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    .map((a) => a.address);
}

const isLoopback = (ip: string) => ip === '::1' || ip.startsWith('127.') || ip === '::ffff:127.0.0.1';

function isLocalRequest(req: IncomingMessage): boolean {
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  const remote = req.socket.remoteAddress ?? '';
  const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  return loopback && (host === 'localhost' || host === '127.0.0.1' || host === '[::1]');
}

class Room {
  seats: Seat[] = [];
  host: Seat | null = null;
  options: RoomOptions = { ...DEFAULT_ROOM_OPTIONS };
  game: Game | null = null;
  chat: ChatEntry[] = [];
  emptySince: number | null = null;
  /** When the players last got a sealed copy of the room, and the next one if it is waiting its turn. */
  private savedAt = 0;
  private saveTimer: Timer | null = null;
  private botTimer: Timer | null = null;
  private botErrors = 0;
  /** 3D rolling: the last throw sent to the players, and when they will have seen it. */
  private throwSent: DiceThrow | null = null;
  private throwUntil = 0;
  private readonly clock: TurnClock;

  constructor(
    readonly code: string,
    private readonly cfg: RoomConfig,
    private readonly lanHosts: () => string[],
  ) {
    this.clock = new TurnClock((late) => this.timeUp(late), cfg.timerUnitMs);
  }

  get humansConnected(): boolean {
    return this.seats.some((s) => s.kind === 'human' && s.socket);
  }

  /** The chosen host while connected, otherwise the first connected player. */
  hostSeat(): Seat | undefined {
    if (this.host && this.host.socket && this.seats.includes(this.host)) return this.host;
    return this.seats.find((s) => s.kind === 'human' && s.socket);
  }

  /** The color a new seat asked for, if it stands apart from everyone else's; otherwise a free one. */
  private freeColor(preferred?: unknown): string {
    const used = this.seats.map((s) => s.color);
    const wanted = cleanColor(preferred);
    if (wanted && !tooClose(wanted, used)) return wanted;
    return freePaletteColor(used);
  }

  private uniqueName(name: string, except?: Seat): string {
    let out = name;
    for (let n = 2; this.seats.some((s) => s !== except && s.name === out); n++) out = `${name} ${n}`;
    return out;
  }

  addHuman(name: string, color: unknown, token: string | null, ws: WebSocket, local: boolean): Seat {
    const seat: Seat = {
      kind: 'human',
      name: this.uniqueName(name),
      color: this.freeColor(color),
      token,
      socket: ws,
      awayTimer: null,
      isLocal: local,
    };
    this.seats.push(seat);
    this.emptySince = null;
    return seat;
  }

  addBot(level: BotLevel = 'normal'): void {
    const name = BOT_NAMES.find((n) => !this.seats.some((s) => s.name === n)) ?? this.uniqueName('Bot');
    this.seats.push({ kind: 'bot', name, color: this.freeColor(), token: null, socket: null, awayTimer: null, isLocal: false, level });
  }

  removeSeat(seat: Seat): void {
    if (seat.awayTimer) clearTimeout(seat.awayTimer);
    this.seats.splice(this.seats.indexOf(seat), 1);
    if (this.host === seat) this.host = this.seats.find((s) => s.kind === 'human') ?? null;
  }

  setColor(seat: Seat, color: unknown): void {
    const c = cleanColor(color);
    check(c, 'Unknown color');
    check(!tooClose(c, this.seats.filter((s) => s !== seat).map((s) => s.color)), 'That color is too close to another player’s');
    seat.color = c;
  }

  setName(seat: Seat, name: unknown): void {
    const clean = cleanName(name);
    check(clean, 'Type a name first');
    seat.name = this.uniqueName(clean, seat);
  }

  view(seat: Seat): RoomView {
    const host = this.hostSeat();
    return {
      code: this.code,
      seats: this.seats.map((s) => ({
        name: s.name,
        color: s.color,
        kind: s.kind,
        connected: s.kind === 'bot' || !!s.socket,
        ...(s.kind === 'bot' ? { level: s.level ?? 'normal' } : {}),
      })),
      host: host ? this.seats.indexOf(host) : -1,
      you: this.seats.indexOf(seat),
      options: this.options,
      inGame: !!this.game,
      lanHosts: seat.isLocal ? this.lanHosts() : undefined,
    };
  }

  send(seat: Seat, msg: ServerMsg): void {
    const ws = seat.socket;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  broadcastRoom(): void {
    for (const s of this.seats) this.send(s, { t: 'room', room: this.view(s) });
    this.keepSafe();
  }

  /**
   * After a change, makes sure the players get a sealed copy of the room within
   * `keepSafeMs`. A server is meant to hand its rooms over before it stops, but
   * if it dies first (a crash, a forced stop), each player still has the room
   * as it was moments before, and the next server brings it back from that.
   */
  private keepSafe(): void {
    if (this.saveTimer) return;
    const wait = this.savedAt + this.cfg.keepSafeMs - Date.now();
    if (wait <= 0) return this.sendSaved();
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.sendSaved();
    }, wait);
  }

  private sendSaved(): void {
    const here = this.seats.filter((s) => s.kind === 'human' && s.socket?.readyState === WebSocket.OPEN);
    if (!here.length) return;
    this.savedAt = Date.now();
    try {
      const msg: ServerMsg = { t: 'saved', sealed: seal(this.save()) };
      for (const s of here) this.send(s, msg);
    } catch (err) {
      console.error(`[room ${this.code}] could not be saved`, err);
    }
  }

  sendGame(seat: Seat): void {
    if (!this.game) return;
    const i = this.seats.indexOf(seat);
    this.send(seat, { t: 'game', board: this.game.board, seat: i });
    this.send(seat, { t: 'state', state: this.game.snapshot(i), timerMs: this.timerMs() });
  }

  private timerMs(): number | undefined {
    return this.clock.remaining();
  }

  broadcastState(): void {
    const g = this.game;
    if (!g) return;
    const timerMs = this.timerMs();
    // A new 3D throw goes out once, with the state it led to; bots wait for the dice to settle.
    const th = g.lastThrow && g.lastThrow !== this.throwSent ? g.lastThrow : undefined;
    if (th) {
      this.throwSent = th;
      this.throwUntil = Date.now() + throwShowMs(th);
    }
    this.seats.forEach((s, i) => this.send(s, { t: 'state', state: g.snapshot(i), timerMs, ...(th ? { throw: th } : {}) }));
    this.keepSafe();
  }

  sendChat(seat: Seat): void {
    this.send(seat, { t: 'chat', entries: this.chat, replace: true });
  }

  addChat(seat: Seat, text: string): void {
    const entry: ChatEntry = { name: seat.name, color: seat.color, text, at: Date.now() };
    this.chat.push(entry);
    if (this.chat.length > CHAT_LIMIT) this.chat.shift();
    for (const s of this.seats) this.send(s, { t: 'chat', entries: [entry] });
  }

  react(seat: Seat, emoji: string): void {
    const i = this.seats.indexOf(seat);
    for (const s of this.seats) this.send(s, { t: 'react', seat: i, emoji });
  }

  start(): void {
    this.game = new Game({
      ...this.options,
      players: this.seats.map((s) => ({ name: s.name, color: s.color, isBot: s.kind === 'bot', ...(s.kind === 'bot' && s.level ? { level: s.level } : {}) })),
    });
    this.botErrors = 0;
    this.clock.reset();
    this.updateTimer();
    this.broadcastRoom();
    for (const s of this.seats) this.sendGame(s);
    this.scheduleBots();
  }

  /** Back to the lobby after a finished game; players who left are dropped. */
  reset(): void {
    this.stopBots();
    this.stopTurnTimer();
    this.game = null;
    for (const s of [...this.seats]) if (s.kind === 'human' && !s.socket) this.removeSeat(s);
    this.broadcastRoom();
  }

  act(seat: Seat, action: Action): void {
    check(this.game, 'The game has not started');
    this.game.apply(this.seats.indexOf(seat), action);
    this.afterChange();
  }

  private afterChange(): void {
    this.updateTimer();
    this.broadcastState();
    this.scheduleBots();
  }

  private stopTurnTimer(): void {
    this.clock.stop();
  }

  /** Starts, continues or stops the turn timer to match what the game is waiting for. */
  private updateTimer(): void {
    if (this.game) this.clock.update(this.game, this.options.turnTimer);
    else this.clock.stop();
  }

  private timeUp(late: number[]): void {
    if (!this.game) return;
    timeOut(this.game, late);
    this.afterChange();
  }

  scheduleBots(): void {
    const g = this.game;
    // Bots pause while nobody is connected to watch.
    if (!g || this.botTimer || !botNeedsToAct(g) || !this.humansConnected) return;
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      if (this.game !== g) return;
      try {
        botStep(g);
        this.botErrors = 0;
      } catch (err) {
        console.error(`[room ${this.code}] bot error`, err);
        if (++this.botErrors > 5) return; // stop retrying a stuck bot
        try {
          if ((g.phase === 'main' || g.phase === 'trailblazer') && g.currentPlayer.isBot) g.endTurn();
        } catch {
          // nothing more to do
        }
      }
      this.afterChange();
    }, this.botDelay(g));
  }

  private botDelay(g: Game): number {
    if (this.cfg.botDelayMs >= 0) return this.cfg.botDelayMs;
    if (g.tradeOffer && !g.currentPlayer.isBot) return 500;
    const byPhase: Partial<Record<string, number>> = { setup: 500, roll: 800, discard: 350 };
    return (byPhase[g.phase] ?? 650) + Math.max(0, this.throwUntil - Date.now());
  }

  private stopBots(): void {
    if (this.botTimer) clearTimeout(this.botTimer);
    this.botTimer = null;
  }

  stopTimers(): void {
    this.stopBots();
    this.stopTurnTimer();
    for (const s of this.seats) if (s.awayTimer) clearTimeout(s.awayTimer);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
  }

  /** A player's connection dropped. In the lobby they leave; mid-game a bot covers for them after a grace period. */
  disconnect(seat: Seat): void {
    seat.socket = null;
    if (!this.game) {
      this.removeSeat(seat);
    } else if (!seat.awayTimer) {
      seat.awayTimer = setTimeout(() => {
        seat.awayTimer = null;
        this.autopilot(seat);
      }, this.cfg.awayMs);
    }
    if (!this.humansConnected) this.emptySince = Date.now();
    this.broadcastRoom();
  }

  autopilot(seat: Seat): void {
    const g = this.game;
    if (!g || seat.socket || seat.kind !== 'human') return;
    const p = g.players[this.seats.indexOf(seat)];
    if (p.isBot) return;
    p.isBot = true;
    g.announce('away', { name: seat.name }, p.id);
    this.afterChange();
  }

  reconnect(seat: Seat, ws: WebSocket, local: boolean): void {
    seat.socket = ws;
    seat.isLocal = local;
    this.emptySince = null;
    if (seat.awayTimer) clearTimeout(seat.awayTimer);
    seat.awayTimer = null;
    const g = this.game;
    if (g) {
      const p = g.players[this.seats.indexOf(seat)];
      if (p.isBot) {
        p.isBot = false;
        g.announce('back', { name: seat.name }, p.id);
      }
    }
    this.broadcastRoom();
    if (g) {
      this.sendGame(seat);
      this.afterChange();
    }
  }

  /** Everything the next server needs to carry this room on. */
  save(): RoomSave {
    return {
      v: SAVE_VERSION,
      code: this.code,
      at: Date.now(),
      seats: this.seats.map((s) => ({ kind: s.kind, name: s.name, color: s.color, token: s.token, ...(s.level ? { level: s.level } : {}), ...(s.entry ? { entry: s.entry } : {}) })),
      host: this.host ? this.seats.indexOf(this.host) : -1,
      options: this.options,
      chat: this.chat,
      game: this.game?.save() ?? null,
    };
  }

  /** Brings back a room that a server saved before stopping. Nobody is connected yet. */
  static restore(save: RoomSave, cfg: RoomConfig, lanHosts: () => string[]): Room {
    const room = new Room(save.code, cfg, lanHosts);
    room.seats = save.seats.map((s) => ({
      kind: s.kind === 'bot' ? 'bot' : 'human',
      name: s.name,
      color: s.color,
      token: s.token,
      socket: null,
      awayTimer: null,
      isLocal: false,
      ...(isBotLevel(s.level) ? { level: s.level } : {}),
      ...(s.entry ? { entry: s.entry } : {}),
    }));
    room.host = room.seats[save.host] ?? null;
    room.options = cleanRoomOptions(save.options, room.options);
    room.chat = Array.isArray(save.chat) ? save.chat.slice(-CHAT_LIMIT) : [];
    room.game = save.game ? Game.restore(save.game) : null;
    check(!room.game || room.game.players.length === room.seats.length, 'The saved game does not match its room');
    room.emptySince = Date.now();
    for (const s of room.seats) if (s.kind === 'human') room.expectBack(s);
    return room;
  }

  /** A player of a restored room gets the usual grace period to reconnect, as if they had just dropped. */
  private expectBack(seat: Seat): void {
    seat.awayTimer = setTimeout(() => {
      seat.awayTimer = null;
      if (seat.socket) return;
      if (this.game) this.autopilot(seat);
      else {
        this.removeSeat(seat);
        this.broadcastRoom();
      }
    }, this.cfg.awayMs);
  }
}

/** A line in a server's diary of rooms moving between servers (see `GameServer.note`). */
interface ServerEvent {
  at: number;
  text: string;
}

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

const readText = (file: string): string | null => {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return null;
  }
};

/**
 * The memory the server uses now and its limit, in MB: the container's own numbers where the host runs
 * one (what Render's Metrics shows), else this process's, with no limit known.
 */
export function memoryNow(): { memoryMb: number; memoryLimitMb: number | null } {
  const bytes = (v: string | null) => (v && /^\d+$/.test(v) && Number(v) < 2 ** 50 ? Number(v) : null);
  const used = bytes(readText('/sys/fs/cgroup/memory.current') ?? readText('/sys/fs/cgroup/memory/memory.usage_in_bytes'));
  const limit = bytes(readText('/sys/fs/cgroup/memory.max') ?? readText('/sys/fs/cgroup/memory/memory.limit_in_bytes'));
  const mb = (b: number) => Math.round(b / 1048576);
  return { memoryMb: mb(used ?? process.memoryUsage().rss), memoryLimitMb: limit === null ? null : mb(limit) };
}

/** Headers that let the owner's activity page, served from another address, ask with its key. */
const STATS_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET',
  'Access-Control-Allow-Headers': 'Authorization',
  'Access-Control-Max-Age': '600',
};

/**
 * The activity numbers are for the owner alone: `Authorization: Bearer <STATS_KEY>`.
 * 'off' when STATS_KEY isn't set (the address then answers 404), 'wrong' for any other key.
 */
export function statsKeyCheck(authorization: string | undefined, key = process.env.STATS_KEY?.trim()): 'off' | 'wrong' | 'ok' {
  if (!key) return 'off';
  const given = /^bearer /i.test(authorization ?? '') ? authorization!.slice(7).trim() : '';
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(given), digest(key)) ? 'ok' : 'wrong';
}

/** What a stopping server tells the one replacing it about its last moments (see `/api/instance?events`). */
interface ServerReport {
  id: string;
  startedAt: number;
  events: ServerEvent[];
}

const EVENTS_KEPT = 60;
/** A tab that said "I'm here" this recently still has the game open (it says so every 30 seconds while on screen). */
const HERE_MS = 75_000;
/** At most this many open tabs are remembered, so the list can't be grown without end. */
const HERE_MAX = 20_000;

/** Reads a request body of at most `limit` bytes; `done` gets null when it is longer. */
function readBody(req: IncomingMessage, limit: number, done: (body: string | null) => void): void {
  const chunks: Buffer[] = [];
  let size = 0;
  let over = false;
  req.on('data', (chunk: Buffer) => {
    if (over) return;
    size += chunk.length;
    if (size <= limit) return void chunks.push(chunk);
    over = true;
    done(null);
    req.destroy();
  });
  req.on('end', () => {
    if (!over) done(Buffer.concat(chunks).toString('utf8').trim());
  });
}

function errorText(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = err.cause instanceof Error ? `: ${err.cause.message}` : '';
  return `${err.message}${cause}`.slice(0, 160);
}

/** On Linux, the program that started this server: whether a stop signal reaches the server depends on it. */
function parentProgram(): string | null {
  try {
    const args = readFileSync(`/proc/${process.ppid}/cmdline`, 'utf8').split('\0').filter(Boolean);
    return args.slice(0, 2).map((a) => basename(a).slice(0, 24)).join(' ') || null;
  } catch {
    return null;
  }
}

export class GameServer {
  readonly rooms = new Map<string, Room>();
  readonly wss: WebSocketServer;
  private readonly cfg: RoomConfig;
  private readonly sweeper: Timer;
  private readonly statsTimer: Timer | null;
  /** The numbers and names in the last `[stats]` line, so a line is written only when they change. */
  private lastStats = 'rooms=0 players=0';
  /** Tabs with the game open (a random id each, see src/net/here.ts) and when each last said so. */
  private readonly here = new Map<string, number>();
  private readonly entries: EntryLog;
  /** When someone was last seen connected (looked at with each `[stats]` check and each `/api/stats`); null since the start. */
  private lastPlayerAt: number | null = null;
  private http: Server | null = null;
  /** Set by `shutdown`: rooms have been handed over and nothing may change any more. */
  private closing = false;
  /** Rooms were handed over while stopping, so there is a next server that should hear about it (see `report`). */
  private handedOver = false;
  private stopping: Promise<void> | null = null;
  /** Asks every few seconds whether a newer server answers at the public address (see `watchForReplacement`). */
  private watcher: Timer | null = null;
  private watching = false;
  /** Tells this server apart from the one that replaces it. */
  readonly instanceId = randomUUID();
  readonly startedAt = Date.now();
  /** What happened to rooms moving between servers, newest last (see `note`). */
  private readonly events: ServerEvent[] = [];
  /** The last moments of the server this one replaced, as it reported them. */
  private previous: ServerReport | null = null;

  constructor(opts: ServerOptions = {}) {
    this.cfg = {
      awayMs: opts.awayMs ?? 20_000,
      botDelayMs: opts.botDelayMs ?? -1,
      emptyRoomMs: opts.emptyRoomMs ?? 10 * 60_000,
      timerUnitMs: opts.timerUnitMs ?? 1000,
      keepSafeMs: opts.keepSafeMs ?? 20_000,
      statsEveryMs: opts.statsEveryMs ?? 10_000,
    };
    // Room options can carry a hand-drawn map of up to 400 tiles, and a rejoin a whole sealed room.
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_SEALED + 64 * 1024 });
    this.wss.on('connection', (ws, req) => this.onConnection(ws, req));
    this.sweeper = setInterval(() => this.sweep(), 30_000);
    this.sweeper.unref();
    this.statsTimer = this.cfg.statsEveryMs > 0 ? setInterval(() => this.logStats(), this.cfg.statsEveryMs) : null;
    this.statsTimer?.unref();
    this.entries = new EntryLog({ game: 'colonist', ...opts.entries });
    this.entries.start(() => this.whoIsHere());
  }

  /** For the entry history: the players connected to a room, and the tabs that say they have the game open. */
  private whoIsHere(): Here {
    const players: Present[] = [];
    for (const room of this.rooms.values())
      for (const seat of room.seats) if (seat.kind === 'human' && seat.socket) players.push({ key: seat.token ?? seat, seat, tab: seat.tab, name: givenName(seat.name) });
    this.openTabs();
    return { players, tabs: this.here };
  }

  /** Handles WebSocket upgrades on `/ws`; other upgrades (such as Vite's hot reload) are left alone. */
  attach(http: Server): this {
    this.http = http;
    http.on('upgrade', (req, socket, head) => {
      let path = '';
      try {
        path = new URL(req.url ?? '', 'http://localhost').pathname;
      } catch {
        return;
      }
      if (path !== '/ws') return;
      // A stopping server takes no one new: they try again and reach the next one.
      if (this.closing) return void socket.destroy();
      this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit('connection', ws, req));
    });
    return this;
  }

  /** LAN links are only worth showing when the server listens beyond this machine. */
  private lanHosts(): string[] {
    const addr = this.http?.address();
    if (!addr || typeof addr === 'string') return [];
    if (addr.address === '0.0.0.0' || addr.address === '::') return lanAddresses();
    return isLoopback(addr.address) ? [] : [addr.address];
  }

  close(): void {
    clearInterval(this.sweeper);
    if (this.statsTimer) clearInterval(this.statsTimer);
    if (this.watcher) clearInterval(this.watcher);
    void this.entries.stop({ carriedOn: false });
    for (const room of this.rooms.values()) room.stopTimers();
    this.rooms.clear();
    for (const ws of this.wss.clients) ws.terminate();
    this.wss.close();
  }

  /**
   * Notes what happened to rooms moving between servers, in the log and in the
   * diary `/api/instance?events` shows: after a deploy, that is where to find
   * out what went wrong. Anyone can read it, so never a room code or a name.
   */
  note(text: string): void {
    console.log(`[server] ${text}`);
    this.events.push({ at: Date.now(), text });
    if (this.events.length > EVENTS_KEPT) this.events.shift();
  }

  /**
   * People connected right now, the rooms with at least one of them in it, the bots playing in those rooms,
   * and visitors: open tabs of the game beyond those players (on the start screen, or playing offline).
   */
  stats(): { rooms: number; players: number; bots: number; visitors: number } {
    let rooms = 0;
    let players = 0;
    let bots = 0;
    for (const room of this.rooms.values()) {
      const here = room.seats.filter((s) => s.kind === 'human' && s.socket).length;
      if (!here) continue;
      rooms++;
      players += here;
      bots += room.seats.filter((s) => s.kind === 'bot').length;
    }
    return { rooms, players, bots, visitors: Math.max(0, this.openTabs() - players) };
  }

  /** Tabs that said they have the game open in the last HERE_MS; forgets older ones. */
  private openTabs(): number {
    const since = Date.now() - HERE_MS;
    for (const [id, at] of this.here) if (at < since) this.here.delete(id);
    return this.here.size;
  }

  /**
   * Writes `[stats] rooms=N players=M names=["Ann","Ben"]` to the log when a number or a name changed since the last
   * line, so the host's log (Render's Logs), which only the owner can read, shows who is playing without anyone asking
   * the server. Never a room code, and the names are for the log alone: `/api/stats` has only the numbers.
   * Returns whether it wrote a line.
   */
  logStats(): boolean {
    const { rooms, players } = this.stats();
    if (players) this.lastPlayerAt = Date.now();
    const names = [...this.rooms.values()].flatMap((r) => r.seats.filter((s) => s.kind === 'human' && s.socket).map((s) => s.name)).sort();
    const now = `rooms=${rooms} players=${players}${players ? ` names=${logNames(names)}` : ''}`;
    if (now === this.lastStats) return false;
    this.lastStats = now;
    console.log(`[stats] ${now}`);
    return true;
  }

  /**
   * Answers the requests servers send each other: who answers at this address
   * (`/api/instance`, with `?events` the diary too), a room handed over by the
   * server this one replaced (`/api/handoff`) and that server's last words
   * (`/api/report`), plus how many are playing now for the owner's activity
   * page (`/api/stats`, only with the key in STATS_KEY) and the open tabs it counts (`/api/here`). Returns false for any other request.
   */
  handleHttp(req: IncomingMessage, res: ServerResponse): boolean {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      return false;
    }
    if (url.pathname === '/api/stats' && (req.method === 'GET' || req.method === 'OPTIONS')) {
      // For the owner's activity page, served from another address: counts only, never a room code or a name,
      // and only with the owner's key.
      const check = statsKeyCheck(req.headers.authorization);
      if (check === 'off') {
        res.writeHead(404, { ...STATS_CORS, 'Cache-Control': 'no-store' });
        res.end();
        return true;
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, STATS_CORS);
        res.end();
        return true;
      }
      if (check === 'wrong') {
        res.writeHead(401, { ...STATS_CORS, 'WWW-Authenticate': 'Bearer', 'Cache-Control': 'no-store', 'Content-Type': 'text/plain' });
        res.end('Wrong key');
        return true;
      }
      const now = this.stats();
      if (now.players) this.lastPlayerAt = Date.now();
      const body = { game: 'Colonist Rush', ...now, ...memoryNow(), lastPlayerAt: iso(this.lastPlayerAt), startedAt: iso(this.startedAt) };
      res.writeHead(200, { ...STATS_CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
      return true;
    }
    if (url.pathname === '/api/here' && req.method === 'POST') {
      // A tab saying it has the game open: a random id only. Counted in /api/stats as a visitor.
      readBody(req, 64, (body) => {
        if (res.headersSent) return;
        if (body === null) return void res.writeHead(413, { Connection: 'close' }).end();
        if (!/^[\w-]{8,64}$/.test(body)) return void res.writeHead(400).end();
        if (this.here.size >= HERE_MAX && !this.here.has(body)) this.openTabs();
        if (this.here.size < HERE_MAX || this.here.has(body)) this.here.set(body, Date.now());
        res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      });
      return true;
    }
    if (url.pathname === '/api/instance' && req.method === 'GET') {
      const me = { id: this.instanceId, startedAt: this.startedAt };
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(url.searchParams.has('events') ? { ...me, ...this.status() } : me));
      return true;
    }
    const take =
      url.pathname === '/api/handoff' ? (body: string) => this.adopt(body) : url.pathname === '/api/report' ? (body: string) => this.takeReport(body) : null;
    if (!take || req.method !== 'POST') return false;
    readBody(req, MAX_SEALED, (body) => {
      if (res.headersSent) return;
      // Says who answered: a server whose request came back to itself (the address still led there) tries again.
      if (body === null) res.writeHead(413, { 'X-Instance-Id': this.instanceId, Connection: 'close' }).end();
      else res.writeHead(take(body), { 'X-Instance-Id': this.instanceId }).end();
    });
    return true;
  }

  /** For `/api/instance?events`: enough to see whether rooms got from one server to the next, and if not, why. */
  private status() {
    let players = 0;
    for (const room of this.rooms.values()) players += room.seats.filter((s) => s.kind === 'human' && s.socket).length;
    return {
      rooms: this.rooms.size,
      players,
      watching: this.watching,
      key: keySource(),
      pid: process.pid,
      parent: parentProgram(),
      node: process.version,
      events: this.events,
      previous: this.previous,
    };
  }

  /**
   * On a host that starts the new server before stopping the old one (Render
   * keeps the old one running for a minute after players start reaching the new
   * one), asks the public address every few seconds who answers there. Once a
   * newer server does, this one hands its rooms over at once instead of waiting
   * to be stopped, so a player who reloads in that minute finds their game.
   */
  watchForReplacement(publicUrl: string, everyMs = 5000): void {
    const base = publicUrl.replace(/\/+$/, '');
    if (this.watcher) clearInterval(this.watcher);
    this.watching = true;
    this.note(`watching ${base} for a newer server every ${Math.round(everyMs / 1000)}s while there are rooms`);
    let asking = false;
    let failing = false;
    let sawOlder = false;
    this.watcher = setInterval(async () => {
      if (asking || this.closing || this.rooms.size === 0) return;
      asking = true;
      let who: { id?: unknown; startedAt?: unknown } = {};
      try {
        const res = await fetch(`${base}/api/instance`, { signal: AbortSignal.timeout(4000) });
        who = (await res.json()) as typeof who;
        if (failing) this.note('the public address answers again');
        failing = false;
      } catch (err) {
        if (!failing) this.note(`no answer from the public address (${errorText(err)}); asking again`);
        failing = true;
        return;
      } finally {
        asking = false;
      }
      if (who.id === this.instanceId || typeof who.startedAt !== 'number') return;
      if (who.startedAt <= this.startedAt) {
        if (!sawOlder) this.note('an older server answers at the public address: keeping the rooms here');
        sawOlder = true;
        return;
      }
      const later = Math.round((who.startedAt - this.startedAt) / 1000);
      void this.shutdown(base, `a server started ${later}s after this one answers at the public address`);
    }, everyMs);
    this.watcher.unref();
  }

  /**
   * Call before this server stops (a deploy or restart), or once it has been
   * replaced; `why` goes in the diary. Seals every room and, given the new
   * server's address, sends the rooms straight to it. Then each room's
   * connected players get it too, and their connections close: their browsers
   * reconnect to the new server and bring the room along in case it doesn't
   * have it (see `restoreRoom`). Calling it again gives the same handover.
   */
  shutdown(handOverTo?: string, why = 'told to stop', waitMs = 3000): Promise<void> {
    return (this.stopping ??= this.handOver(handOverTo?.replace(/\/+$/, ''), why, waitMs));
  }

  private async handOver(base: string | undefined, why: string, waitMs: number): Promise<void> {
    this.closing = true;
    clearInterval(this.sweeper);
    if (this.statsTimer) clearInterval(this.statsTimer);
    if (this.watcher) clearInterval(this.watcher);
    const connected = (room: Room) => room.seats.filter((s) => s.kind === 'human' && s.socket?.readyState === WebSocket.OPEN);
    const saved: Array<{ room: Room; sealed: string }> = [];
    for (const room of this.rooms.values()) {
      room.stopTimers();
      try {
        saved.push({ room, sealed: seal(room.save()) });
      } catch (err) {
        console.error(`[room ${room.code}] could not be saved`, err);
      }
    }
    const players = saved.reduce((n, { room }) => n + connected(room).length, 0);
    this.note(`stopping (${why}): ${saved.length} of ${this.rooms.size} room(s) saved, ${players} player(s) connected`);
    // Straight to the new server first, so each room is there when its players arrive.
    if (base && saved.length) await this.sendRooms(base, saved.map((s) => s.sealed));
    let handed = 0;
    for (const { room, sealed } of saved) {
      const to = connected(room);
      for (const s of to) room.send(s, { t: 'moving', sealed });
      if (to.length) handed++;
    }
    if (handed) this.note(`gave ${handed} room(s) to their players and closed their connections`);
    // The history last: the players are already on their way to the next server.
    await Promise.all([this.closeConnections(waitMs), this.entries.stop({ carriedOn: saved.length > 0 })]);
    if (saved.length) this.handedOver = true;
    if (base) await this.report(base);
  }

  private async sendRooms(base: string, rooms: string[]): Promise<void> {
    const answers = await Promise.all(rooms.map((sealed) => this.post(`${base}/api/handoff`, sealed)));
    const tally = new Map<string, number>();
    for (const a of answers) tally.set(a, (tally.get(a) ?? 0) + 1);
    const sent = tally.get('204') ?? 0;
    const others = [...tally].filter(([a]) => a !== '204').map(([a, n]) => `${n}× ${a}`);
    this.note(`sent ${sent} of ${rooms.length} room(s) to the new server${others.length ? ` (other answers: ${others.join(', ')})` : ''}`);
  }

  /**
   * POSTs `body` to another server. Tries again, for a few seconds, while
   * nothing answers or the request came back to this server itself (just after
   * a switch the address can still lead here). Returns the final answer.
   */
  private async post(url: string, body: string, tries = 3): Promise<string> {
    let answer = '';
    for (let i = 0; i < tries; i++) {
      if (i) await new Promise((resolve) => setTimeout(resolve, 1000));
      try {
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body, signal: AbortSignal.timeout(4000) });
        const self = res.headers.get('x-instance-id') === this.instanceId;
        answer = `${res.status}${self ? ' from this server' : ''}`;
        if (!self && res.status !== 503) return answer;
      } catch (err) {
        answer = errorText(err);
      }
    }
    return answer;
  }

  /**
   * Tells the server at `base` what this one did in its last moments (shown there by `/api/instance?events`).
   * Only when there were rooms to hand over: a free host also stops a server nobody uses, and then a request to its own
   * public address would start it again at once, so that it never sleeps and uses up the hours all the games share.
   */
  async report(base: string): Promise<void> {
    if (!this.handedOver) return;
    const report: ServerReport = { id: this.instanceId, startedAt: this.startedAt, events: this.events };
    await this.post(`${base.replace(/\/+$/, '')}/api/report`, seal(report), 2);
  }

  private takeReport(sealed: string): number {
    const r = unseal(sealed) as Partial<ServerReport> | null;
    if (!r || typeof r.id !== 'string' || !Array.isArray(r.events)) return 400;
    // Its own words came back to it: the sender tries again, to reach the new server.
    if (r.id === this.instanceId) return 503;
    this.previous = {
      id: r.id,
      startedAt: Number(r.startedAt),
      events: r.events.slice(-EVENTS_KEPT).map((e: Partial<ServerEvent>) => ({ at: Number(e?.at), text: String(e?.text).slice(0, 300) })),
    };
    return 204;
  }

  /** Closes every connection (anything sent before still arrives first), waiting up to `waitMs` for them to go. */
  private closeConnections(waitMs: number): Promise<void> {
    const open = [...this.wss.clients];
    if (!open.length) return Promise.resolve();
    return new Promise((resolve) => {
      let left = open.length;
      const timer = setTimeout(resolve, waitMs);
      for (const ws of open) {
        ws.once('close', () => {
          if (--left > 0) return;
          clearTimeout(timer);
          resolve();
        });
        ws.close(1012, 'Server restarting');
      }
    });
  }

  /**
   * Takes in a room another server handed over. Answers 204 when it did, 409
   * when the room is here already, 503 when this server is stopping or full
   * (the sender tries again: the address may still lead back to it), and 400
   * when it is not a genuine, recent room.
   */
  adopt(sealed: unknown): number {
    if (this.closing || this.rooms.size >= MAX_ROOMS) return 503;
    const save = this.openSave(sealed);
    if (!save) {
      this.note('refused a room sent by another server: it does not open with this key, or is too old');
      return 400;
    }
    if (this.rooms.has(save.code)) {
      this.note('a room sent by another server was here already (a player brought it first)');
      return 409;
    }
    if (!this.install(save)) return 400;
    this.note(`took in a ${save.game ? 'game' : 'lobby'} sent by another server`);
    return 204;
  }

  /** A room the last server handed to its players before stopping: `sealed` must be a recent save of it, and this player in it. */
  private restoreRoom(code: string, sealed: unknown, token: string | null): Room | undefined {
    if (sealed === undefined || !token || this.rooms.size >= MAX_ROOMS) return undefined;
    const save = this.openSave(sealed);
    if (!save || save.code !== code || !save.seats.some((s) => s.kind === 'human' && s.token === token)) {
      this.note("refused a room a player brought: it does not open with this key, is too old, or isn't theirs");
      return undefined;
    }
    const room = this.install(save);
    if (room) this.note(`brought back a ${save.game ? 'game' : 'lobby'} from a player's copy saved ${Math.round((Date.now() - save.at) / 1000)}s earlier`);
    return room;
  }

  /** A saved room, if `sealed` is genuine (locked with this deployment's key), of this version and recent. */
  private openSave(sealed: unknown): RoomSave | null {
    const save = unseal(sealed) as RoomSave | null;
    if (!save || save.v !== SAVE_VERSION || typeof save.code !== 'string' || !Array.isArray(save.seats)) return null;
    return Date.now() - save.at < SAVE_MAX_AGE_MS ? save : null;
  }

  private install(save: RoomSave): Room | undefined {
    try {
      const room = Room.restore(save, this.cfg, () => this.lanHosts());
      this.rooms.set(save.code, room);
      return room;
    } catch (err) {
      console.error(`[room ${save.code}] could not be restored`, err);
      this.note(`a saved room could not be rebuilt (${errorText(err)})`);
      return undefined;
    }
  }

  private newCode(): string {
    for (;;) {
      const code = Array.from({ length: 4 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
      if (!this.rooms.has(code)) return code;
    }
  }

  private onConnection(ws: WebSocket, req: IncomingMessage): void {
    const conn: Conn = { room: null, seat: null, lastChat: 0, lastReact: 0, local: isLocalRequest(req) };
    const reply = (msg: ServerMsg) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(msg));
    ws.on('message', (data, isBinary) => {
      if (isBinary || this.closing) return;
      let msg: ClientMsg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
      try {
        this.handle(ws, conn, msg, reply);
      } catch (err) {
        if (err instanceof GameError) reply({ t: 'error', message: err.message });
        else {
          console.error('[server]', err);
          reply({ t: 'error', message: 'Something went wrong on the server.' });
        }
      }
    });
    ws.on('close', () => {
      if (!this.closing) this.leave(ws, conn, false);
    });
    ws.on('error', () => {});
    // Tells the browser this server answers pings, so it may use them to notice a dead connection.
    reply({ t: 'pong' });
  }

  private handle(ws: WebSocket, conn: Conn, msg: ClientMsg, reply: (m: ServerMsg) => void): void {
    switch (msg.t) {
      case 'create': {
        this.leave(ws, conn, true);
        check(this.rooms.size < MAX_ROOMS, 'The server is full. Try again later.');
        const room = new Room(this.newCode(), this.cfg, () => this.lanHosts());
        room.options = cleanRoomOptions(msg.options, room.options);
        this.rooms.set(room.code, room);
        const seat = room.addHuman(cleanName(msg.name) || 'Player', msg.color, cleanToken(msg.token), ws, conn.local);
        seat.tab = cleanToken(msg.tab);
        room.host = seat;
        Object.assign(conn, { room, seat });
        room.broadcastRoom();
        return;
      }
      case 'join': {
        const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
        const token = cleanToken(msg.token);
        const room = this.rooms.get(code) ?? this.restoreRoom(code, msg.sealed, token);
        if (!room) return reply({ t: 'error', message: `No room with code "${code.slice(0, 8)}". Check it and try again.`, missing: true });
        const existing = token ? room.seats.find((s) => s.kind === 'human' && s.token === token) : undefined;
        if (existing && existing === conn.seat && existing.socket === ws) {
          room.broadcastRoom();
          room.sendGame(existing);
          return;
        }
        if (!existing) {
          check(!room.game, 'That game has already started.');
          check(room.seats.length < MAX_SEATS, 'That room is full.');
        }
        this.leave(ws, conn, true);
        if (existing) {
          const old = existing.socket;
          if (old && old !== ws) {
            room.send(existing, { t: 'error', message: 'You opened this game in another tab.', fatal: true });
            old.close();
          }
          Object.assign(conn, { room, seat: existing });
          room.reconnect(existing, ws, conn.local);
        } else {
          const seat = room.addHuman(cleanName(msg.name) || 'Player', msg.color, token, ws, conn.local);
          Object.assign(conn, { room, seat });
          room.broadcastRoom();
        }
        conn.seat!.tab = cleanToken(msg.tab);
        room.sendChat(conn.seat!);
        return;
      }
      case 'leave':
        this.leave(ws, conn, true);
        reply({ t: 'left' });
        return;
      case 'ping':
        reply({ t: 'pong' });
        return;
    }

    const { room, seat } = conn;
    check(room && seat, 'Join a room first');
    const isHost = room.hostSeat() === seat;
    const lobbyOnly = () => check(!room.game, 'The game has already started');
    const hostOnly = () => check(isHost, 'Only the host can do that');
    /** Whose name or color a message changes: your own, or, for the host, one of the bots. */
    const ownOrBot = (target: unknown): Seat => {
      if (target === undefined || target === null) return seat;
      const s = Number.isInteger(target) ? room.seats[target as number] : undefined;
      if (s === seat) return seat;
      check(s && s.kind === 'bot', 'You can only change your own name and color, or a bot’s');
      hostOnly();
      return s;
    };

    switch (msg.t) {
      case 'addBot':
        hostOnly();
        lobbyOnly();
        check(room.seats.length < MAX_SEATS, 'The room is full');
        room.addBot(isBotLevel(msg.level) ? msg.level : 'normal');
        room.broadcastRoom();
        return;
      case 'setBotLevel': {
        hostOnly();
        lobbyOnly();
        const target = Number.isInteger(msg.seat) ? room.seats[msg.seat] : undefined;
        check(target && target.kind === 'bot', 'Only bots have a level');
        check(isBotLevel(msg.level), 'Unknown bot level');
        target.level = msg.level;
        room.broadcastRoom();
        return;
      }
      case 'removeSeat': {
        hostOnly();
        lobbyOnly();
        const target = Number.isInteger(msg.seat) ? room.seats[msg.seat] : undefined;
        check(target && target.kind === 'bot', 'Only bots can be removed');
        room.removeSeat(target);
        room.broadcastRoom();
        return;
      }
      case 'setOptions':
        hostOnly();
        lobbyOnly();
        room.options = cleanRoomOptions(msg.options, room.options);
        room.broadcastRoom();
        return;
      case 'setColor':
        lobbyOnly();
        room.setColor(ownOrBot(msg.seat), msg.color);
        room.broadcastRoom();
        return;
      case 'setName':
        lobbyOnly();
        room.setName(ownOrBot(msg.seat), msg.name);
        room.broadcastRoom();
        return;
      case 'start':
        hostOnly();
        lobbyOnly();
        check(room.seats.length >= 2, 'Add another player or a bot first');
        room.start();
        return;
      case 'reset':
        hostOnly();
        check(room.game && room.game.phase === 'over', 'The game is still going');
        room.reset();
        return;
      case 'action':
        room.act(seat, msg.action);
        return;
      case 'chat': {
        const text = typeof msg.text === 'string' ? msg.text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200) : '';
        if (!text) return;
        const now = Date.now();
        check(now - conn.lastChat > 400, 'Slow down a little');
        conn.lastChat = now;
        room.addChat(seat, text);
        return;
      }
      case 'react': {
        if (!(REACTIONS as readonly string[]).includes(msg.emoji)) return;
        const now = Date.now();
        // Too fast is dropped without a word: a reaction is not worth an error.
        if (now - conn.lastReact < 300) return;
        conn.lastReact = now;
        room.react(seat, msg.emoji);
        return;
      }
      default:
        throw new GameError('Unknown message');
    }
  }

  /**
   * Detaches a connection from its room. `explicit` means the player chose to
   * leave: mid-game a bot takes over at once instead of after the grace period.
   */
  private leave(ws: WebSocket, conn: Conn, explicit: boolean): void {
    const { room, seat } = conn;
    conn.room = null;
    conn.seat = null;
    if (!room || !seat || seat.socket !== ws) return;
    room.disconnect(seat);
    if (explicit) room.autopilot(seat);
    if (!room.game && !room.seats.some((s) => s.kind === 'human')) this.deleteRoom(room);
  }

  private deleteRoom(room: Room): void {
    room.stopTimers();
    this.rooms.delete(room.code);
  }

  private sweep(): void {
    const now = Date.now();
    for (const room of this.rooms.values()) {
      if (room.humansConnected) continue;
      if (!room.game || (room.emptySince !== null && now - room.emptySince > this.cfg.emptyRoomMs)) this.deleteRoom(room);
    }
  }
}

export function attachGameServer(http: Server, opts?: ServerOptions): GameServer {
  return new GameServer(opts).attach(http);
}
