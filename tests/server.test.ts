import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { GameServer } from '../server/game-server';
import { Game } from '../src/game/game';
import { RESOURCES, type Action, type Board, type Snapshot } from '../src/game/types';
import { DEFAULT_ROOM_OPTIONS, MAX_SEATS, type ClientMsg, type RoomOptions, type RoomView, type ServerMsg } from '../src/net/protocol';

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

    // Moving out of turn is refused.
    const notMe = s.current === 0 ? di : cy;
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
