import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { GameServer, logNames } from '../server/game-server';
import { Game } from '../src/game/game';
import { RESOURCES, type Action, type Board, type Snapshot } from '../src/game/types';
import { DEFAULT_ROOM_OPTIONS, MAX_SEATS, type ClientMsg, type RoomOptions, type RoomView, type ServerMsg } from '../src/net/protocol';
import { MAX_SEALED, seal, unseal } from '../server/seal';

// Rooms sealed by one test server must open in the next, as across a deploy.
process.env.ROOM_SECRET ??= 'test room secret';

let http: Server;
let server: GameServer;
let url: string;

beforeAll(async () => {
  http = createServer();
  server = new GameServer({ awayMs: 150, botDelayMs: 0 }).attach(http);
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/ws`;
});

afterAll(async () => {
  server.close();
  await new Promise((resolve) => http.close(resolve));
});

/** A scripted player: records messages and can play simple legal moves from its own (filtered) view. */
class Client {
  readonly msgs: ServerMsg[] = [];
  errors: string[] = [];
  board: Board | null = null;
  seat = -1;
  game: Game | null = null;
  autoplay = false;
  private waiters: Array<{ pred: (m: ServerMsg) => boolean; resolve: (m: ServerMsg) => void }> = [];

  private constructor(readonly ws: WebSocket) {
    ws.on('message', (data) => this.receive(JSON.parse(String(data))));
  }

  static open(at = url): Promise<Client> {
    const ws = new WebSocket(at);
    return new Promise((resolve, reject) => {
      ws.once('open', () => resolve(new Client(ws)));
      ws.once('error', reject);
    });
  }

  send(msg: ClientMsg): void {
    this.ws.send(JSON.stringify(msg));
  }

  waitFor<T extends ServerMsg['t']>(t: T, pred: (m: Extract<ServerMsg, { t: T }>) => boolean = () => true, ms = 5000) {
    const match = (m: ServerMsg) => m.t === t && pred(m as Extract<ServerMsg, { t: T }>);
    const found = this.msgs.find(match);
    if (found) return Promise.resolve(found as Extract<ServerMsg, { t: T }>);
    return new Promise<Extract<ServerMsg, { t: T }>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out waiting for ${t}`)), ms);
      this.waiters.push({
        pred: match,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m as Extract<ServerMsg, { t: T }>);
        },
      });
    });
  }

  /** From now on, answer every state with a move; also act on the state already received. */
  play(): void {
    this.autoplay = true;
    this.act();
  }

  private act(): void {
    const a = this.decide();
    if (a) this.send({ t: 'action', action: a });
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      this.ws.once('close', () => resolve());
      this.ws.close();
    });
  }

  private receive(m: ServerMsg): void {
    this.msgs.push(m);
    if (m.t === 'error') this.errors.push(m.message);
    if (m.t === 'game') {
      this.board = m.board;
      this.seat = m.seat;
      this.game = null;
    }
    if (m.t === 'state' && this.board) {
      if (!this.game) this.game = Game.fromSnapshot(this.board, m.state);
      else this.game.applySnapshot(m.state);
      if (this.autoplay) this.act();
    }
    this.waiters = this.waiters.filter((w) => {
      if (!w.pred(m)) return true;
      w.resolve(m);
      return false;
    });
  }

  /** The simplest legal move, worked out only from what this player can see. */
  private decide(): Action | null {
    const g = this.game!;
    const me = this.seat;
    if (g.phase === 'over') return null;
    // Resources owed (gold, the Lore Hall...) are picked at once, on anyone's turn: the turn waits for them.
    if (g.players[me].goldOwed > 0) return { type: 'takeGold', resources: g.goldPick(me) };
    if (g.players[me].hallDrop > 0) return { type: 'dropHallCard', card: g.players[me].hallCards[g.players[me].hallCards.length - 1] };
    if (g.phase === 'discard') {
      let need = g.pendingDiscard[me];
      if (!need) return null;
      const out: Partial<Record<(typeof RESOURCES)[number], number>> = {};
      for (const r of RESOURCES) {
        const n = Math.min(need, g.players[me].hand[r]);
        if (n) out[r] = n;
        need -= n;
      }
      return { type: 'discard', resources: out };
    }
    const o = g.tradeOffer;
    if (o && g.phase === 'main' && o.from !== me && o.responses[me] === null) return { type: 'respondTrade', accept: false };
    if (g.current !== me) return null;
    switch (g.phase) {
      case 'setup':
        return g.setupStage === 'outpost'
          ? { type: 'placeSetupOutpost', vertex: g.validOutpostSpots(me)[0] }
          : { type: 'placeSetupRoad', edge: g.validRoadSpots(me)[0] };
      case 'roll':
        return { type: 'roll' };
      case 'storm':
        return { type: 'moveStorm', hex: g.stormSpots()[0] };
      case 'steal':
        return { type: 'steal', target: g.stealTargets()[0] };
      default:
        return { type: 'endTurn' };
    }
  }
}

async function makeRoom(names: string[], bots: number): Promise<{ clients: Client[]; code: string }> {
  const host = await Client.open();
  host.send({ t: 'create', name: names[0], color: '#e5484d', token: `token-${names[0]}-${Date.now()}` });
  const { room } = await host.waitFor('room');
  const clients = [host];
  for (const name of names.slice(1)) {
    const c = await Client.open();
    c.send({ t: 'join', code: room.code, name, color: '#e5484d', token: `token-${name}-${Date.now()}` });
    await c.waitFor('room');
    clients.push(c);
  }
  for (let i = 0; i < bots; i++) host.send({ t: 'addBot' });
  await host.waitFor('room', (m) => m.room.seats.length === names.length + bots);
  return { clients, code: room.code };
}

describe('online rooms', () => {
  it('gives each bot a level the host can change, and the game uses it', async () => {
    const { clients } = await makeRoom(['Ivy', 'Jon'], 0);
    const [ivy, jon] = clients;
    ivy.send({ t: 'addBot', level: 'hard' });
    let view = (await ivy.waitFor('room', (m) => m.room.seats.length === 3)).room as RoomView;
    expect(view.seats[2]).toMatchObject({ kind: 'bot', level: 'hard' });
    expect(view.seats[0].level).toBeUndefined();

    jon.send({ t: 'setBotLevel', seat: 2, level: 'easy' });
    expect((await jon.waitFor('error')).message).toMatch(/host/i);
    ivy.send({ t: 'setBotLevel', seat: 0, level: 'easy' });
    expect((await ivy.waitFor('error')).message).toMatch(/only bots/i);
    ivy.send({ t: 'setBotLevel', seat: 2, level: 'genius' as never });
    expect((await ivy.waitFor('error')).message).toMatch(/level/i);
    ivy.send({ t: 'setBotLevel', seat: 2, level: 'easy' });
    view = (await ivy.waitFor('room', (m) => m.room.seats[2]?.level === 'easy')).room as RoomView;
    expect(view.seats[2].level).toBe('easy');

    ivy.send({ t: 'start' });
    const { state } = await ivy.waitFor('state');
    expect(state.players[2]).toMatchObject({ isBot: true, level: 'easy' });
    expect(state.players[0].level).toBeUndefined();
    await Promise.all([ivy.close(), jon.close()]);
  });

  it('lets the host rename and recolor bots, and nobody else', async () => {
    const { clients } = await makeRoom(['Ivy', 'Jon'], 1);
    const [ivy, jon] = clients;
    ivy.send({ t: 'setName', name: 'Captain Sable', seat: 2 });
    await ivy.waitFor('room', (m) => m.room.seats[2]?.name === 'Captain Sable');
    ivy.send({ t: 'setColor', color: '#1fb89a', seat: 2 });
    const view = (await ivy.waitFor('room', (m) => m.room.seats[2]?.color === '#1fb89a')).room as RoomView;
    expect(view.seats[2]).toMatchObject({ kind: 'bot', name: 'Captain Sable', color: '#1fb89a' });

    // Only the host, and only bots: other players keep their own name and color.
    // (A client keeps every message, so each check waits for its own error.)
    const error = (c: Client, re: RegExp) => c.waitFor('error', (m) => re.test(m.message));
    jon.send({ t: 'setName', name: 'Grim', seat: 2 });
    await error(jon, /only the host/i);
    ivy.send({ t: 'setName', name: 'Jonny', seat: 1 });
    await error(ivy, /your own name/i);
    // A bot's color must stand apart from everyone else's too.
    ivy.send({ t: 'setColor', color: view.seats[0].color, seat: 2 });
    await error(ivy, /too close/i);
    expect(view.seats[1].name).toBe('Jon');

    ivy.send({ t: 'start' });
    const { state } = await ivy.waitFor('state');
    expect(state.players[2]).toMatchObject({ name: 'Captain Sable', color: '#1fb89a', isBot: true });
    await Promise.all([ivy.close(), jon.close()]);
  });


  it('creates, joins and enforces the host', async () => {
    const { clients, code } = await makeRoom(['Ann', 'Ben'], 0);
    const [ann, ben] = clients;
    const view = (await ben.waitFor('room', (m) => m.room.seats.length === 2)).room as RoomView;
    expect(view.code).toBe(code);
    expect(view.you).toBe(1);
    expect(view.host).toBe(0);
    expect(view.seats[1].color).not.toBe(view.seats[0].color); // asked for a taken color, got a free one

    ben.send({ t: 'start' });
    expect((await ben.waitFor('error')).message).toMatch(/host/i);

    const stranger = await Client.open();
    stranger.send({ t: 'join', code: 'ZZZZ', name: 'X', color: '#fff', token: 'token-stranger' });
    expect((await stranger.waitFor('error')).message).toMatch(/No room/);

    // Garbage input is ignored or rejected, never fatal.
    stranger.ws.send('not json');
    stranger.send({ t: 'action', action: { type: 'roll' } });
    expect((await stranger.waitFor('error', (m) => /Join a room/.test(m.message))).message).toBeTruthy();

    await Promise.all([ann.close(), ben.close(), stranger.close()]);
  });

  it('writes a [stats] line with the players, their names and the rooms only when they change', async () => {
    const own = new GameServer({ statsEveryMs: 0 });
    const ownHttp = createServer();
    own.attach(ownHttp);
    await new Promise<void>((resolve) => ownHttp.listen(0, '127.0.0.1', resolve));
    const at = `ws://127.0.0.1:${(ownHttp.address() as AddressInfo).port}/ws`;
    const lines: string[] = [];
    const log = console.log;
    console.log = (...args: unknown[]) => void lines.push(args.join(' '));
    try {
      expect(own.logStats()).toBe(false); // nobody yet: same as the start
      const ann = await Client.open(at);
      ann.send({ t: 'create', name: 'Ann', color: '#e53935', token: 'token-stats-ann' });
      const code = (await ann.waitFor('room')).room.code;
      ann.send({ t: 'addBot' });
      await ann.waitFor('room', (m) => m.room.seats.length === 2);
      const ben = await Client.open(at);
      ben.send({ t: 'join', code, name: 'Ben', color: '#1e88e5', token: 'token-stats-ben' });
      await ben.waitFor('room', (m) => m.room.seats.length === 3);
      expect(own.stats()).toEqual({ rooms: 1, players: 2, bots: 1, visitors: 0 }); // the bot isn't a player
      expect(own.logStats()).toBe(true);
      expect(own.logStats()).toBe(false);
      await ben.close();
      await vi.waitFor(() => expect(own.stats()).toMatchObject({ rooms: 1, players: 1, visitors: 0 }));
      expect(own.logStats()).toBe(true);
      // Someone else in place of Ann, who typed no name: the numbers are the same, the line isn't.
      await ann.close();
      const nobody = await Client.open(at);
      nobody.send({ t: 'create', name: '', color: '#e53935', token: 'token-stats-none' });
      await nobody.waitFor('room');
      await vi.waitFor(() => expect(own.stats()).toMatchObject({ rooms: 1, players: 1 }));
      expect(own.logStats()).toBe(true);
      await nobody.close();
      await vi.waitFor(() => expect(own.stats()).toMatchObject({ rooms: 0, players: 0 }));
      expect(own.logStats()).toBe(true);
      expect(lines.filter((l) => l.startsWith('[stats]'))).toEqual([
        '[stats] rooms=1 players=2 names=["Ann","Ben"]',
        '[stats] rooms=1 players=1 names=["Ann"]',
        '[stats] rooms=1 players=1 names=["Player"]',
        '[stats] rooms=0 players=0',
      ]);
      expect(lines.join('\n')).not.toContain(code);
    } finally {
      console.log = log;
      own.close();
      await new Promise((resolve) => ownHttp.close(resolve));
    }
  });

  it('keeps every name inside its own quotes in the log, on one line', () => {
    const names = ['a\n[stats] rooms=9 players=9', 'x","y', 'back\\slash', '\u202eright to left', 'a\u2028b', '\u001b[31m', '\ud83c half', 'דנה 🎲'];
    const text = logNames(names);
    expect(JSON.parse(text)).toEqual(names);
    expect(text).not.toMatch(/(?! )[\p{C}\p{Z}]/u);
    expect(text).toContain('"דנה 🎲"');
    expect(JSON.parse(logNames(Array.from({ length: 60 }, (_, i) => `p${i}`)))).toHaveLength(50);
  });

  it('passes reactions to everyone in the room, only from the set list', async () => {
    const { clients } = await makeRoom(['Ann', 'Ben'], 0);
    const [ann, ben] = clients;
    ben.send({ t: 'react', emoji: 'not an emoji' });
    ben.send({ t: 'react', emoji: '🎉' });
    for (const c of [ann, ben]) expect(await c.waitFor('react')).toEqual({ t: 'react', seat: 1, emoji: '🎉' });
    expect(ann.msgs.filter((m) => m.t === 'react')).toHaveLength(1);
    await Promise.all([ann.close(), ben.close()]);
  });

  it('says on connecting that it answers pings, and answers them, in a room or not', async () => {
    const c = await Client.open();
    await c.waitFor('pong');
    c.send({ t: 'ping' });
    await c.waitFor('pong', () => c.msgs.filter((m) => m.t === 'pong').length === 2);
    expect(c.errors).toEqual([]);
    await c.close();
  });

  it('plays a full game with two people and two bots, keeping hands private', async () => {
    const { clients } = await makeRoom(['Cy', 'Di'], 2);
    const [cy, di] = clients;
    cy.send({ t: 'start' });
    const first = await cy.waitFor('state');
    await di.waitFor('state');
    expect(cy.seat).toBe(0);
    expect(di.seat).toBe(1);

    // Opponents' hands are counts only.
    const s = first.state as Snapshot;
    expect(s.players[1].handCount).toBe(0);
    expect(s.players[0].handCount).toBeUndefined();

    // Moving out of turn is refused. (Checked once a person is on the move: bots could otherwise pass the turn to the player sending.)
    const waiting = await cy.waitFor('state', (m) => m.state.current === 0 || m.state.current === 1);
    const notMe = waiting.state.current === 0 ? di : cy;
    notMe.send({ t: 'action', action: { type: 'placeSetupOutpost', vertex: 0 } });
    expect((await notMe.waitFor('error')).message).toMatch(/turn/i);

    // Let both play simple moves until someone wins.
    cy.play();
    di.play();
    const end = await cy.waitFor('state', (m) => m.state.phase === 'over', 60_000);
    const final = end.state as Snapshot;
    expect(final.winner).not.toBeNull();
    // At the end everything is revealed.
    expect(final.players.every((p) => p.handCount === undefined)).toBe(true);

    // Mid-game, Di never saw Cy's real hand.
    for (const m of di.msgs) {
      if (m.t !== 'state' || m.state.phase === 'over') continue;
      expect(RESOURCES.every((r) => m.state.players[0].hand[r] === 0)).toBe(true);
    }

    // Only the host can take everyone back to the lobby, and the seats stay.
    di.send({ t: 'reset' });
    expect((await di.waitFor('error', (m) => /host/i.test(m.message))).message).toBeTruthy();
    cy.send({ t: 'reset' });
    const lobby = await di.waitFor('room', (m) => !m.room.inGame && m.room.seats.length === 4);
    expect(lobby.room.you).toBe(1);
    await Promise.all([cy.close(), di.close()]);
  }, 70_000);

  it('hands a disconnected seat to a bot and gives it back on return', async () => {
    const host = await Client.open();
    host.send({ t: 'create', name: 'Eve', color: '#e5484d', token: 'token-eve-1234' });
    const { room } = await host.waitFor('room');
    const guest = await Client.open();
    guest.send({ t: 'join', code: room.code, name: 'Fay', color: '#3e7bfa', token: 'token-fay-1234' });
    await host.waitFor('room', (m) => m.room.seats.length === 2);
    host.send({ t: 'start' });
    await guest.waitFor('state');

    await guest.close();
    await host.waitFor('room', (m) => m.room.seats[1]?.connected === false);
    await host.waitFor('state', (m) => m.state.players[1].isBot && m.state.log.some((l) => l.text.includes('Fay is away')));

    const back = await Client.open();
    back.send({ t: 'join', code: room.code, name: 'Fay', color: '#3e7bfa', token: 'token-fay-1234' });
    const game = await back.waitFor('game');
    expect(game.seat).toBe(1);
    await host.waitFor('state', (m) => !m.state.players[1].isBot && m.state.log.some((l) => l.text.includes('Fay is back')));
    await Promise.all([host.close(), back.close()]);
  });

  it('seats up to six and keeps options within bounds', async () => {
    const { clients } = await makeRoom(['Gil'], MAX_SEATS - 1);
    const [gil] = clients;
    gil.send({ t: 'addBot' });
    expect((await gil.waitFor('error', (m) => /full/i.test(m.message))).message).toBeTruthy();

    const bad = { map: 'atlantis', size: 'huge', targetVp: 40, discardLimit: 15, dice: 'balanced', gentleStorm: true, luckyDoubles: false, rushMode: true, turnTimer: 7 };
    gil.send({ t: 'setOptions', options: bad as unknown as RoomOptions });
    const { room } = await gil.waitFor('room', (m) => m.room.options.size === 'huge');
    expect(room.options).toMatchObject({ map: 'heartland', size: 'huge', targetVp: 10, discardLimit: 15, dice: 'balanced', gentleStorm: true, luckyDoubles: false, rushMode: true, turnTimer: 0 });

    // A cloud map: hidden tiles stay hidden in what the server sends.
    gil.send({ t: 'setOptions', options: { ...room.options, map: 'cloudbank', size: 'large' } });
    await gil.waitFor('room', (m) => m.room.options.map === 'cloudbank');
    gil.send({ t: 'start' });
    const game = await gil.waitFor('game');
    const fog = game.board.hexes.filter((h) => h.kind === 'fog');
    expect(fog.length).toBeGreaterThan(0);
    expect(fog.every((h) => h.terrain === null && h.number === null)).toBe(true);
    const state = await gil.waitFor('state');
    expect(state.state.players).toHaveLength(MAX_SEATS);
    expect(JSON.stringify(state)).not.toMatch(/fogHidden|diceDeck/);
    expect(state.timerMs).toBeUndefined();
    await gil.close();
  });

  it('runs a turn timer that plays for a player who runs out of time', async () => {
    // Timer units of 1 ms: a "60 second" turn lasts 60 ms.
    const http2 = createServer();
    const fast = new GameServer({ awayMs: 10_000, botDelayMs: 0, timerUnitMs: 1 }).attach(http2);
    await new Promise<void>((resolve) => http2.listen(0, '127.0.0.1', resolve));
    const at = `ws://127.0.0.1:${(http2.address() as AddressInfo).port}/ws`;
    try {
      const idle = await Client.open(at);
      idle.send({ t: 'create', name: 'Hal', color: '#e5484d', token: 'token-hal-1234', options: { ...DEFAULT_ROOM_OPTIONS, turnTimer: 60 } });
      await idle.waitFor('room');
      idle.send({ t: 'addBot' });
      await idle.waitFor('room', (m) => m.room.seats.length === 2);
      idle.send({ t: 'start' });
      // The bot may place first; Hal's clock starts on Hal's first placement.
      const first = await idle.waitFor('state', (m) => m.timerMs !== undefined);
      expect(first.timerMs).toBeGreaterThan(0);
      expect(first.timerMs).toBeLessThanOrEqual(60);
      // Hal never moves, yet setup ends and turns go by.
      const later = await idle.waitFor('state', (m) => m.state.turn >= 4, 10_000);
      expect(later.state.log.some((l) => l.text.startsWith("Time's up for Hal"))).toBe(true);
      expect(later.state.players[0].isBot).toBe(false);
      await idle.close();
    } finally {
      fast.close();
      await new Promise((resolve) => http2.close(resolve));
    }
  });
});

/** Another server on its own port, like the one a deploy starts. */
async function startServer(opts: ConstructorParameters<typeof GameServer>[0] = {}) {
  const gs = new GameServer({ awayMs: 10_000, botDelayMs: 0, ...opts });
  const h = createServer((req, res) => {
    if (!gs.handleHttp(req, res)) res.writeHead(404).end();
  });
  gs.attach(h);
  await new Promise<void>((resolve) => h.listen(0, '127.0.0.1', resolve));
  const port = (h.address() as AddressInfo).port;
  return {
    gs,
    at: `ws://127.0.0.1:${port}/ws`,
    /** Where other servers reach it, like the address players use. */
    base: `http://127.0.0.1:${port}`,
    stop: async () => {
      gs.close();
      await new Promise((resolve) => h.close(resolve));
    },
  };
}

describe('server restarts', () => {
  it('hands a game to its players on shutdown and carries it on in the next server', async () => {
    const a = await startServer();
    const b = await startServer();
    try {
      const hal = await Client.open(a.at);
      hal.send({ t: 'create', name: 'Hal', color: '#e5484d', token: 'token-hal-restart' });
      const { room } = await hal.waitFor('room');
      const ivy = await Client.open(a.at);
      ivy.send({ t: 'join', code: room.code, name: 'Ivy', color: '#3e7bfa', token: 'token-ivy-restart' });
      await hal.waitFor('room', (m) => m.room.seats.length === 2);
      hal.send({ t: 'addBot' });
      await hal.waitFor('room', (m) => m.room.seats.length === 3);
      hal.send({ t: 'start' });
      await hal.waitFor('state');
      await ivy.waitFor('state');
      hal.play();
      ivy.play();
      await hal.waitFor('state', (m) => m.state.turn >= 3, 10_000);

      await a.gs.shutdown();
      const moving = await hal.waitFor('moving');
      expect((await ivy.waitFor('moving')).sealed).toBe(moving.sealed);
      // Locked: nothing of the game shows through. (Quoted, as the save writes them: a sealed room is
      // base64url, which has no quotes, while bare letters like "Hal" turn up in it by chance.)
      expect(moving.sealed).not.toMatch(/"Hal"|"Ivy"|"timber"/);
      // A stopped server takes no one new.
      await expect(Client.open(a.at)).rejects.toThrow();
      const states = hal.msgs.filter((m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state');
      const last = states[states.length - 1].state;

      // The next server has never heard of the room until a player brings it back.
      const hal2 = await Client.open(b.at);
      hal2.send({ t: 'join', code: room.code, name: 'Hal', color: '#e5484d', token: 'token-hal-restart', sealed: moving.sealed });
      expect((await hal2.waitFor('game')).seat).toBe(0);
      const resumed = (await hal2.waitFor('state')).state;
      expect(resumed.turn).toBe(last.turn);
      expect(resumed.phase).toBe(last.phase);
      expect(resumed.current).toBe(last.current);
      expect(resumed.buildings).toEqual(last.buildings);
      expect(resumed.roads).toEqual(last.roads);
      expect(resumed.players[0].hand).toEqual(last.players[0].hand);
      const { room: back } = await hal2.waitFor('room');
      expect(back.seats.map((s) => s.kind)).toEqual(['human', 'human', 'bot']);
      expect(back.seats.slice(0, 2).map((s) => s.name)).toEqual(['Hal', 'Ivy']);

      // Ivy brings the same sealed room, but the server has it now: she just gets her seat back.
      const ivy2 = await Client.open(b.at);
      ivy2.send({ t: 'join', code: room.code, name: 'Ivy', color: '#3e7bfa', token: 'token-ivy-restart', sealed: moving.sealed });
      expect((await ivy2.waitFor('game')).seat).toBe(1);
      await ivy2.waitFor('state');
      hal2.play();
      ivy2.play();
      const end = await hal2.waitFor('state', (m) => m.state.phase === 'over', 60_000);
      expect(end.state.winner).not.toBeNull();
      await Promise.all([hal2.close(), ivy2.close()]);
    } finally {
      await a.stop();
      await b.stop();
    }
  }, 70_000);

  it("refuses a sealed room that was changed, is too old, or isn't the player's", async () => {
    const a = await startServer();
    const b = await startServer();
    try {
      const jo = await Client.open(a.at);
      jo.send({ t: 'create', name: 'Jo', color: '#e5484d', token: 'token-jo-restart' });
      const { room } = await jo.waitFor('room');
      jo.send({ t: 'addBot' });
      await jo.waitFor('room', (m) => m.room.seats.length === 2);
      jo.send({ t: 'start' });
      await jo.waitFor('state');
      await a.gs.shutdown();
      const { sealed } = await jo.waitFor('moving');

      const opened: Client[] = [];
      const join = async (code: string, token: string, s: string) => {
        const c = await Client.open(b.at);
        opened.push(c);
        c.send({ t: 'join', code, name: 'Jo', color: '#e5484d', token, sealed: s });
        return c;
      };
      const refused = async (code: string, token: string, s: string) => {
        const error = await (await join(code, token, s)).waitFor('error');
        expect(error.message).toMatch(/No room/);
        // So a player who was in it keeps asking for a while: it may still be on its way.
        expect(error.missing).toBe(true);
      };

      const i = Math.floor(sealed.length / 2);
      await refused(room.code, 'token-jo-restart', sealed.slice(0, i) + (sealed[i] === 'A' ? 'B' : 'A') + sealed.slice(i + 1));
      await refused(room.code, 'token-someone-else', sealed);
      await refused(room.code === 'ZZZZ' ? 'YYYY' : 'ZZZZ', 'token-jo-restart', sealed);
      const old = unseal(sealed) as { at: number };
      old.at -= 16 * 60_000;
      await refused(room.code, 'token-jo-restart', seal(old));
      // The real thing still works.
      expect((await (await join(room.code, 'token-jo-restart', sealed)).waitFor('game')).seat).toBe(0);
      await Promise.all(opened.map((c) => c.close()));
    } finally {
      await a.stop();
      await b.stop();
    }
  });

  it('brings a lobby back too, freeing the seat of a player who never returns', async () => {
    const a = await startServer();
    const b = await startServer({ awayMs: 100 });
    try {
      const kim = await Client.open(a.at);
      kim.send({ t: 'create', name: 'Kim', color: '#e5484d', token: 'token-kim-restart' });
      const { room } = await kim.waitFor('room');
      const lee = await Client.open(a.at);
      lee.send({ t: 'join', code: room.code, name: 'Lee', color: '#3e7bfa', token: 'token-lee-restart' });
      await kim.waitFor('room', (m) => m.room.seats.length === 2);
      await a.gs.shutdown();
      const { sealed } = await kim.waitFor('moving');

      const kim2 = await Client.open(b.at);
      kim2.send({ t: 'join', code: room.code, name: 'Kim', color: '#e5484d', token: 'token-kim-restart', sealed });
      const { room: back } = await kim2.waitFor('room');
      expect(back.inGame).toBe(false);
      expect(back.seats.map((s) => s.name)).toEqual(['Kim', 'Lee']);
      expect(back.host).toBe(0);
      const later = await kim2.waitFor('room', (m) => m.room.seats.length === 1, 3000);
      expect(later.room.seats[0].name).toBe('Kim');
      await kim2.close();
    } finally {
      await a.stop();
      await b.stop();
    }
  });

  it('asks nothing of the public address when it stops without rooms, or a free host would start it again at once', async () => {
    const asked: string[] = [];
    const next = createServer((req, res) => {
      asked.push(req.url ?? '');
      res.end();
    });
    await new Promise<void>((resolve) => next.listen(0, resolve));
    const base = `http://127.0.0.1:${(next.address() as AddressInfo).port}`;
    const a = await startServer();
    try {
      await a.gs.shutdown(base, 'SIGTERM received');
      await a.gs.report(base);
      expect(asked).toEqual([]);
    } finally {
      await a.stop();
      next.close();
    }
  });

  it('sends its rooms straight to a newer server once that one answers at the public address', async () => {
    const a = await startServer();
    await new Promise((resolve) => setTimeout(resolve, 5));
    const b = await startServer();
    try {
      expect(b.gs.startedAt).toBeGreaterThan(a.gs.startedAt);
      const mia = await Client.open(a.at);
      mia.send({ t: 'create', name: 'Mia', color: '#e5484d', token: 'token-mia-handoff' });
      const { room } = await mia.waitFor('room');
      mia.send({ t: 'addBot' });
      await mia.waitFor('room', (m) => m.room.seats.length === 2);
      mia.send({ t: 'start' });
      await mia.waitFor('state');
      mia.play();
      await mia.waitFor('state', (m) => m.state.turn >= 3, 10_000);
      // Mia stops playing, so the game soon waits on her: left to run through the wait below,
      // a fast machine can play it to the end, and then it has no turns left to carry on.
      mia.autoplay = false;

      // Players still reach this server: nothing happens.
      a.gs.watchForReplacement(a.base, 20);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(mia.msgs.some((m) => m.t === 'moving')).toBe(false);

      // Now the new server answers there: the room goes to it, and then its player is moved.
      a.gs.watchForReplacement(b.base, 20);
      const moving = await mia.waitFor('moving');
      expect(b.gs.rooms.has(room.code)).toBe(true);
      const states = mia.msgs.filter((m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state');
      const last = states[states.length - 1].state;
      expect(moving.sealed).toBeTruthy();
      // Stopping again (as the host does a minute later) is the same handover, already done.
      await a.gs.shutdown();
      // The new server's diary shows how the room got there, from both sides.
      const diary = (await (await fetch(`${b.base}/api/instance?events`)).json()) as {
        events: Array<{ text: string }>;
        previous: { id: string; events: Array<{ text: string }> } | null;
      };
      expect(diary.events.map((e) => e.text).join('\n')).toMatch(/took in a game sent by another server/);
      expect(diary.previous?.id).toBe(a.gs.instanceId);
      const told = diary.previous!.events.map((e) => e.text).join('\n');
      expect(told).toMatch(/stopping \(a server started \d+s after this one answers/);
      expect(told).toMatch(/sent 1 of 1 room\(s\) to the new server/);
      expect(told).toMatch(/gave 1 room\(s\) to their players/);
      expect(JSON.stringify(diary)).not.toContain(room.code);

      // A reload in that minute carries no sealed room, and still finds the game.
      const mia2 = await Client.open(b.at);
      mia2.send({ t: 'join', code: room.code, name: 'Mia', color: '#e5484d', token: 'token-mia-handoff' });
      expect((await mia2.waitFor('game')).seat).toBe(0);
      const resumed = (await mia2.waitFor('state')).state;
      expect(resumed.turn).toBe(last.turn);
      expect(resumed.buildings).toEqual(last.buildings);
      expect(resumed.players[0].hand).toEqual(last.players[0].hand);
      mia2.play();
      await mia2.waitFor('state', (m) => m.state.turn >= last.turn + 2, 10_000);
      await mia2.close();
    } finally {
      await a.stop();
      await b.stop();
    }
  });

  it('never hands its rooms to an older server', async () => {
    const old = await startServer();
    await new Promise((resolve) => setTimeout(resolve, 5));
    const a = await startServer();
    try {
      const ned = await Client.open(a.at);
      ned.send({ t: 'create', name: 'Ned', color: '#e5484d', token: 'token-ned-handoff' });
      const { room } = await ned.waitFor('room');
      a.gs.watchForReplacement(old.base, 20);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(ned.msgs.some((m) => m.t === 'moving')).toBe(false);
      expect(old.gs.rooms.has(room.code)).toBe(false);
      await ned.close();
    } finally {
      await a.stop();
      await old.stop();
    }
  });

  it('tells only the owner how many are playing at /api/stats, with no names or room codes', async () => {
    const a = await startServer();
    const saved = process.env.STATS_KEY;
    const owner = { Authorization: 'Bearer test-owner-key' };
    const get = (headers: Record<string, string> = owner) => fetch(`${a.base}/api/stats`, { headers });
    try {
      delete process.env.STATS_KEY;
      expect((await get()).status).toBe(404); // no key on the server: the numbers are off
      process.env.STATS_KEY = 'test-owner-key';
      const asked: Record<string, string>[] = [{}, { Authorization: 'Bearer wrong' }, { Authorization: 'test-owner-key' }];
      for (const headers of asked) {
        const r = await get(headers);
        expect(r.status).toBe(401);
        expect(r.headers.get('access-control-allow-origin')).toBe('*'); // so the page can tell a wrong key apart
        expect(await r.text()).not.toContain('players');
      }
      const pre = await fetch(`${a.base}/api/stats`, { method: 'OPTIONS' });
      expect(pre.status).toBe(204);
      expect(pre.headers.get('access-control-allow-headers')).toBe('Authorization');
      expect(await pre.text()).toBe('');

      const first = await get();
      expect(first.status).toBe(200);
      expect(first.headers.get('access-control-allow-origin')).toBe('*');
      expect(first.headers.get('cache-control')).toBe('no-store');
      const empty = await first.json();
      expect(empty.memoryMb).toBeGreaterThan(0);
      expect(empty).toEqual({
        game: 'Colonist Rush',
        rooms: 0,
        players: 0,
        bots: 0,
        visitors: 0,
        memoryMb: empty.memoryMb,
        memoryLimitMb: empty.memoryLimitMb,
        lastPlayerAt: null,
        startedAt: new Date(a.gs.startedAt).toISOString(),
      });
      // Two tabs with the game open on the start screen: visitors, not players.
      const here = (body: string) =>
        fetch(`${a.base}/api/here`, { method: 'POST', body }).then((r) => r.status, () => 413);
      expect(await here('tab-one-11111111')).toBe(204);
      expect(await here('tab-two-22222222')).toBe(204);
      expect(await here('tab-two-22222222')).toBe(204); // the same tab again counts once
      expect(await here('no')).toBe(400);
      expect(await here('x'.repeat(200))).toBe(413);
      expect(await (await get()).json()).toMatchObject({ players: 0, rooms: 0, bots: 0, visitors: 2 });
      const ann = await Client.open(a.at);
      ann.send({ t: 'create', name: 'Ann-stats', color: '#e53935', token: 'token-api-stats-ann' });
      const { room } = await ann.waitFor('room');
      const res = await get({ Authorization: 'bearer test-owner-key' });
      const text = await res.text();
      const now = JSON.parse(text) as { rooms: number; players: number; lastPlayerAt: string };
      expect(now).toMatchObject({ rooms: 1, players: 1, bots: 0, visitors: 1 }); // one of the two tabs went into the room
      expect(Date.now() - Date.parse(now.lastPlayerAt)).toBeLessThan(5000);
      expect(text).not.toContain(room.code);
      expect(text).not.toContain('Ann-stats');
      await ann.close();
      expect((await fetch(`${a.base}/api/stats`, { method: 'POST', headers: owner })).status).toBe(404);
    } finally {
      if (saved === undefined) delete process.env.STATS_KEY;
      else process.env.STATS_KEY = saved;
      await a.stop();
    }
  });

  it('takes in only genuine, recent rooms it does not have, by HTTP too', async () => {
    const a = await startServer();
    const b = await startServer();
    try {
      const who = (await (await fetch(`${b.base}/api/instance`)).json()) as { id: string; startedAt: number };
      expect(who).toEqual({ id: b.gs.instanceId, startedAt: b.gs.startedAt });

      const oz = await Client.open(a.at);
      oz.send({ t: 'create', name: 'Oz', color: '#e5484d', token: 'token-oz-handoff' });
      const { room } = await oz.waitFor('room');
      await a.gs.shutdown();
      const { sealed } = await oz.waitFor('moving');

      const post = (body: string) => fetch(`${b.base}/api/handoff`, { method: 'POST', body }).then((r) => r.status, () => 413);
      expect(await post('not a room')).toBe(400);
      const i = Math.floor(sealed.length / 2);
      expect(await post(sealed.slice(0, i) + (sealed[i] === 'A' ? 'B' : 'A') + sealed.slice(i + 1))).toBe(400);
      const old = unseal(sealed) as { at: number };
      old.at -= 16 * 60_000;
      expect(await post(seal(old))).toBe(400);
      expect(await post('x'.repeat(MAX_SEALED + 10))).toBe(413);
      expect(b.gs.rooms.has(room.code)).toBe(false);

      expect(await post(sealed)).toBe(204);
      expect(b.gs.rooms.has(room.code)).toBe(true);
      // Already here: the copy this server has wins.
      expect(b.gs.adopt(sealed)).toBe(409);
      // A stopping server takes nothing in, and says so in a way that makes the sender try again.
      expect(a.gs.adopt(sealed)).toBe(503);
      const oz2 = await Client.open(b.at);
      oz2.send({ t: 'join', code: room.code, name: 'Oz', color: '#e5484d', token: 'token-oz-handoff' });
      expect((await oz2.waitFor('room')).room.seats[0].name).toBe('Oz');
      await oz2.close();
    } finally {
      await a.stop();
      await b.stop();
    }
  });

  it('tries again when its handover comes back to itself, and its players still get the room', async () => {
    const a = await startServer();
    try {
      const kit = await Client.open(a.at);
      kit.send({ t: 'create', name: 'Kit', color: '#e5484d', token: 'token-kit-self' });
      await kit.waitFor('room');
      // Just after a switch, the public address can still lead to the old server.
      await a.gs.shutdown(a.base);
      expect((await kit.waitFor('moving')).sealed).toBeTruthy();
      const diary = (await (await fetch(`${a.base}/api/instance?events`)).json()) as { events: Array<{ text: string }> };
      expect(diary.events.map((e) => e.text).join('\n')).toMatch(/sent 0 of 1 room\(s\) to the new server \(other answers: 1× 503 from this server\)/);
    } finally {
      await a.stop();
    }
  });

  it('keeps a fresh copy with its players, so a game outlives a server that dies without handing it over', async () => {
    const a = await startServer({ keepSafeMs: 100 });
    const b = await startServer();
    try {
      const pia = await Client.open(a.at);
      pia.send({ t: 'create', name: 'Pia', color: '#e5484d', token: 'token-pia-saved' });
      const { room } = await pia.waitFor('room');
      pia.send({ t: 'addBot' });
      await pia.waitFor('room', (m) => m.room.seats.length === 2);
      const began = Date.now();
      pia.send({ t: 'start' });
      await pia.waitFor('state');
      pia.play();
      await pia.waitFor('state', (m) => m.state.turn >= 3, 10_000);
      // Pia stops playing, so the game soon waits on her; the last copy catches up within keepSafeMs.
      pia.autoplay = false;
      await new Promise((resolve) => setTimeout(resolve, 600));
      const copies = pia.msgs.filter((m): m is Extract<ServerMsg, { t: 'saved' }> => m.t === 'saved');
      expect(copies.length).toBeGreaterThan(1);
      // At most one copy per keepSafeMs, however busy the game.
      expect(copies.length).toBeLessThanOrEqual((Date.now() - began) / 100 + 2);
      const states = pia.msgs.filter((m): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state');
      const last = states[states.length - 1].state;

      // The server dies without a word.
      await a.stop();
      const pia2 = await Client.open(b.at);
      pia2.send({ t: 'join', code: room.code, name: 'Pia', color: '#e5484d', token: 'token-pia-saved', sealed: copies[copies.length - 1].sealed });
      expect((await pia2.waitFor('game')).seat).toBe(0);
      const back = (await pia2.waitFor('state')).state;
      expect(back.turn).toBe(last.turn);
      expect(back.phase).toBe(last.phase);
      expect(back.current).toBe(last.current);
      expect(back.buildings).toEqual(last.buildings);
      expect(back.players[0].hand).toEqual(last.players[0].hand);
      // The restored room sends a copy of its own straight away.
      await pia2.waitFor('saved');
      await pia2.close();
    } finally {
      await a.stop();
      await b.stop();
    }
  });
});
