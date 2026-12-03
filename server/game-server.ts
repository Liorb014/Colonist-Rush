import { randomInt } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import { WebSocket, WebSocketServer } from 'ws';
import { botNeedsToAct, botStep, forceMove } from '../src/game/ai';
import { Game, GameError } from '../src/game/game';
import type { Action } from '../src/game/types';
import {
  BOT_NAMES,
  DEFAULT_ROOM_OPTIONS,
  MAX_SEATS,
  PALETTE,
  cleanRoomOptions,
  type ChatEntry,
  type ClientMsg,
  type RoomOptions,
  type RoomView,
  type ServerMsg,
} from '../src/net/protocol';

export interface ServerOptions {
  /** How long a disconnected player's seat waits before a bot plays for them. */
  awayMs?: number;
  /** Fixed delay between bot moves. By default it varies by phase, like the local game. */
  botDelayMs?: number;
  /** How long a room with nobody connected is kept before it is deleted. */
  emptyRoomMs?: number;
  /** Length of one turn-timer second in ms (tests shorten it). */
  timerUnitMs?: number;
}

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
}

interface Conn {
  room: Room | null;
  seat: Seat | null;
  lastChat: number;
  local: boolean;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const COLORS: string[] = PALETTE.map((c) => c.value);
const CHAT_LIMIT = 60;

function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new GameError(msg);
}

const cleanName = (v: unknown) =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 16) : '';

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
  private botTimer: Timer | null = null;
  private botErrors = 0;
  // Turn timer: one deadline per turn (or setup placement), with discards timed separately and not counted against the turn.
  private timerHandle: Timer | null = null;
  private timerKey = '';
  private turnDeadline = 0;
  private discardDeadline = 0;
  private discardSince: number | null = null;
  /** When the player(s) the game is waiting on run out of time; null when no timer is running. */
  private deadline: number | null = null;

  constructor(
    readonly code: string,
    private readonly cfg: Required<ServerOptions>,
    private readonly lanHosts: () => string[],
  ) {}

  get humansConnected(): boolean {
    return this.seats.some((s) => s.kind === 'human' && s.socket);
  }

  /** The chosen host while connected, otherwise the first connected player. */
  hostSeat(): Seat | undefined {
    if (this.host && this.host.socket && this.seats.includes(this.host)) return this.host;
    return this.seats.find((s) => s.kind === 'human' && s.socket);
  }

  private freeColor(preferred?: unknown): string {
    const used = new Set(this.seats.map((s) => s.color));
    if (typeof preferred === 'string' && COLORS.includes(preferred) && !used.has(preferred)) return preferred;
    return COLORS.find((c) => !used.has(c)) ?? COLORS[0];
  }

  private uniqueName(name: string): string {
    let out = name;
    for (let n = 2; this.seats.some((s) => s.name === out); n++) out = `${name} ${n}`;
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

  addBot(): void {
    const name = BOT_NAMES.find((n) => !this.seats.some((s) => s.name === n)) ?? this.uniqueName('Bot');
    this.seats.push({ kind: 'bot', name, color: this.freeColor(), token: null, socket: null, awayTimer: null, isLocal: false });
  }

  removeSeat(seat: Seat): void {
    if (seat.awayTimer) clearTimeout(seat.awayTimer);
    this.seats.splice(this.seats.indexOf(seat), 1);
    if (this.host === seat) this.host = this.seats.find((s) => s.kind === 'human') ?? null;
  }

  setColor(seat: Seat, color: unknown): void {
    check(typeof color === 'string' && COLORS.includes(color), 'Unknown color');
    check(!this.seats.some((s) => s !== seat && s.color === color), 'Someone already has that color');
    seat.color = color;
  }

  view(seat: Seat): RoomView {
    const host = this.hostSeat();
    return {
      code: this.code,
      seats: this.seats.map((s) => ({ name: s.name, color: s.color, kind: s.kind, connected: s.kind === 'bot' || !!s.socket })),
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
  }

  sendGame(seat: Seat): void {
    if (!this.game) return;
    const i = this.seats.indexOf(seat);
    this.send(seat, { t: 'game', board: this.game.board, seat: i });
    this.send(seat, { t: 'state', state: this.game.snapshot(i), timerMs: this.timerMs() });
  }

  private timerMs(): number | undefined {
    return this.deadline === null ? undefined : Math.max(0, this.deadline - Date.now());
  }

  broadcastState(): void {
    const g = this.game;
    if (!g) return;
    const timerMs = this.timerMs();
    this.seats.forEach((s, i) => this.send(s, { t: 'state', state: g.snapshot(i), timerMs }));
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

  start(): void {
    this.game = new Game({
      ...this.options,
      players: this.seats.map((s) => ({ name: s.name, color: s.color, isBot: s.kind === 'bot' })),
    });
    this.botErrors = 0;
    this.timerKey = '';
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
    if (this.timerHandle) clearTimeout(this.timerHandle);
    this.timerHandle = null;
    this.deadline = null;
  }

  /** Starts, continues or stops the turn timer to match what the game is waiting for. */
  private updateTimer(): void {
    this.stopTurnTimer();
    const g = this.game;
    const secs = this.options.turnTimer;
    if (!g || !secs || g.phase === 'over') return;
    const now = Date.now();
    const unit = this.cfg.timerUnitMs;
    const key = g.phase === 'setup' ? `setup ${g.setupIndex}` : `turn ${g.turn}`;
    if (key !== this.timerKey) {
      this.timerKey = key;
      this.turnDeadline = now + secs * unit;
      this.discardSince = null;
    }
    if (g.phase === 'discard') {
      if (this.discardSince === null) {
        this.discardSince = now;
        this.discardDeadline = now + Math.max(20, Math.round(secs / 3)) * unit;
      }
    } else if (this.discardSince !== null) {
      this.turnDeadline += now - this.discardSince; // waiting on other players' discards does not use up the turn
      this.discardSince = null;
    }
    if (!g.waitingOn().some((i) => !g.players[i].isBot)) return; // bots need no clock
    const deadline = g.phase === 'discard' ? this.discardDeadline : this.turnDeadline;
    this.deadline = deadline;
    this.timerHandle = setTimeout(() => this.timeUp(), Math.max(0, deadline - now));
  }

  private timeUp(): void {
    this.timerHandle = null;
    const g = this.game;
    if (!g) return;
    const late = g.waitingOn().filter((i) => !g.players[i].isBot);
    if (!late.length) return;
    g.announce(`Time's up for ${late.map((i) => g.players[i].name).join(', ')}.`);
    for (const pid of late) {
      try {
        forceMove(g, pid);
      } catch (err) {
        console.error(`[room ${this.code}] forced move failed`, err);
      }
    }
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
          if (g.phase === 'main' || g.phase === 'trailblazer') g.endTurn();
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
    return byPhase[g.phase] ?? 650;
  }

  private stopBots(): void {
    if (this.botTimer) clearTimeout(this.botTimer);
    this.botTimer = null;
  }

  stopTimers(): void {
    this.stopBots();
    this.stopTurnTimer();
    for (const s of this.seats) if (s.awayTimer) clearTimeout(s.awayTimer);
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
    g.announce(`${seat.name} is away. A bot plays for them until they return.`, p.id);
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
        g.announce(`${seat.name} is back.`, p.id);
      }
    }
    this.broadcastRoom();
    if (g) {
      this.sendGame(seat);
      this.afterChange();
    }
  }
}

export class GameServer {
  readonly rooms = new Map<string, Room>();
  readonly wss: WebSocketServer;
  private readonly cfg: Required<ServerOptions>;
  private readonly sweeper: Timer;
  private http: Server | null = null;

  constructor(opts: ServerOptions = {}) {
    this.cfg = {
      awayMs: opts.awayMs ?? 20_000,
      botDelayMs: opts.botDelayMs ?? -1,
      emptyRoomMs: opts.emptyRoomMs ?? 10 * 60_000,
      timerUnitMs: opts.timerUnitMs ?? 1000,
    };
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
    this.wss.on('connection', (ws, req) => this.onConnection(ws, req));
    this.sweeper = setInterval(() => this.sweep(), 30_000);
    this.sweeper.unref();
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
    for (const room of this.rooms.values()) room.stopTimers();
    this.rooms.clear();
    for (const ws of this.wss.clients) ws.terminate();
    this.wss.close();
  }

  private newCode(): string {
    for (;;) {
      const code = Array.from({ length: 4 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
      if (!this.rooms.has(code)) return code;
    }
  }

  private onConnection(ws: WebSocket, req: IncomingMessage): void {
    const conn: Conn = { room: null, seat: null, lastChat: 0, local: isLocalRequest(req) };
    const reply = (msg: ServerMsg) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(msg));
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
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
    ws.on('close', () => this.leave(ws, conn, false));
    ws.on('error', () => {});
  }

  private handle(ws: WebSocket, conn: Conn, msg: ClientMsg, reply: (m: ServerMsg) => void): void {
    switch (msg.t) {
      case 'create': {
        this.leave(ws, conn, true);
        check(this.rooms.size < 1000, 'The server is full. Try again later.');
        const room = new Room(this.newCode(), this.cfg, () => this.lanHosts());
        room.options = cleanRoomOptions(msg.options, room.options);
        this.rooms.set(room.code, room);
        const seat = room.addHuman(cleanName(msg.name) || 'Player', msg.color, cleanToken(msg.token), ws, conn.local);
        room.host = seat;
        Object.assign(conn, { room, seat });
        room.broadcastRoom();
        return;
      }
      case 'join': {
        const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
        const room = this.rooms.get(code);
        check(room, `No room with code "${code.slice(0, 8)}". Check it and try again.`);
        const token = cleanToken(msg.token);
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
        room.sendChat(conn.seat!);
        return;
      }
      case 'leave':
        this.leave(ws, conn, true);
        reply({ t: 'left' });
        return;
    }

    const { room, seat } = conn;
    check(room && seat, 'Join a room first');
    const isHost = room.hostSeat() === seat;
    const lobbyOnly = () => check(!room.game, 'The game has already started');
    const hostOnly = () => check(isHost, 'Only the host can do that');

    switch (msg.t) {
      case 'addBot':
        hostOnly();
        lobbyOnly();
        check(room.seats.length < MAX_SEATS, 'The room is full');
        room.addBot();
        room.broadcastRoom();
        return;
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
        room.setColor(seat, msg.color);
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
