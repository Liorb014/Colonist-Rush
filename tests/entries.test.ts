import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { EntryLog, type EntryRow, type KeptEntry } from '../server/entries';
import { GameServer } from '../server/game-server';

process.env.ROOM_SECRET ??= 'test room secret';

/** OilToFly's POST /entries, as far as these tests need it. */
class Keeper {
  readonly rows = new Map<string, EntryRow>();
  readonly bodies: string[] = [];
  status = 204;
  keys = new Set<string | undefined>();
  private http: Server;
  constructor() {
    this.http = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        this.keys.add(req.headers.authorization);
        this.bodies.push(body);
        if (this.status === 204)
          for (const row of (JSON.parse(body) as { entries: EntryRow[] }).entries) row.drop ? this.rows.delete(row.id) : this.rows.set(row.id, row);
        res.writeHead(this.status).end();
      });
    });
  }
  async open(): Promise<string> {
    await new Promise<void>((resolve) => this.http.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.http.address() as AddressInfo).port}/entries`;
  }
  close = () => new Promise((resolve) => (this.http.closeAllConnections(), this.http.close(resolve)));
  of(kind: string) {
    return [...this.rows.values()].filter((r) => r.kind === kind).map((r) => ({ start: r.start! / 1000, long: (r.end! - r.start!) / 1000, inside: r.inside }));
  }
}

const cleanup: Array<() => unknown> = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

async function keeper() {
  const k = new Keeper();
  const url = await k.open();
  cleanup.push(k.close);
  return { k, url };
}

const headers = () => ({ Authorization: 'Bearer test-owner-key' });
const MIN = 60;

describe('the entry history', () => {
  /** A log whose clock is moved by hand: `at(seconds, who, tabs)` says who is here at that second. */
  async function log() {
    const { k, url } = await keeper();
    const entries = new EntryLog({ game: 'colonist', url, headers });
    const seats = new Map<string, { entry?: KeptEntry }>();
    const seat = (name: string) => seats.get(name) ?? seats.set(name, {}).get(name)!;
    const at = (s: number, who: string[] = [], tabs: string[] = [], tabOf: Record<string, string> = {}) =>
      entries.update(who.map((name) => ({ key: name, seat: seat(name), tab: tabOf[name] })), tabs.map((t) => [t, s * 1000] as const), s * 1000);
    const sync = () => (entries as unknown as { send(): Promise<boolean> }).send();
    return { k, entries, seats, at, sync };
  }

  it('gives everyone their own entry, with its start and its length', async () => {
    const { k, at, sync } = await log();
    at(0, ['ann']);
    at(30, ['ann', 'ben']);
    at(90, ['ben']);
    at(100, []);
    await sync();
    expect(k.of('player')).toEqual([
      { start: 0, long: 30, inside: false },
      { start: 30, long: 60, inside: false },
    ]);
    expect([...k.keys]).toEqual(['Bearer test-owner-key']);
  });

  it('is one entry through a short disconnect, and a new one after two minutes', async () => {
    const { k, at, sync } = await log();
    at(0, ['ann']);
    at(10, ['ann']);
    at(11, []);
    at(2 * MIN, ['ann']); // 110 seconds later
    at(3 * MIN, ['ann']);
    at(3 * MIN + 1, []);
    at(6 * MIN, []);
    at(7 * MIN, ['ann']);
    await sync();
    expect(k.of('player')).toEqual([
      { start: 0, long: 3 * MIN, inside: false },
      { start: 7 * MIN, long: 0, inside: true },
    ]);
  });

  it('says every five minutes that someone is still in, so a crash loses little', async () => {
    const { k, at, sync } = await log();
    const said: Array<number | undefined> = [];
    for (let s = 0; s <= 12 * MIN; s += 10) {
      at(s, ['ann']);
      if ((await sync()) && k.rows.size) said.push(k.of('player')[0].long);
    }
    expect([...new Set(said)]).toEqual([0, 5 * MIN, 10 * MIN]);
  });

  it('counts a tab as a visitor only if it never goes into a room', async () => {
    const { k, at, sync } = await log();
    at(0, [], ['tab-looks', 'tab-plays']);
    await sync();
    expect(k.of('visitor')).toHaveLength(2);
    at(40, ['ann'], ['tab-looks', 'tab-plays'], { ann: 'tab-plays' });
    at(90, [], ['tab-looks', 'tab-plays']); // back on the start screen
    at(100, [], ['tab-plays']);
    await sync();
    expect(k.of('visitor')).toEqual([{ start: 0, long: 90, inside: false }]);
    expect(k.of('player')).toEqual([{ start: 40, long: 0, inside: false }]);
  });

  it('goes on in the same entry on the next server, and under another key of the same seat', async () => {
    const { k, at, seats, sync } = await log();
    at(0, ['ann']);
    at(60, ['ann']);
    await sync();
    const next = new EntryLog({ game: 'colonist', url: 'http://127.0.0.1:1', headers });
    const kept = { entry: { ...seats.get('ann')!.entry! } };
    next.update([{ key: 'ann', seat: kept }], [], 100_000);
    expect(kept.entry).toEqual({ id: seats.get('ann')!.entry!.id, start: 0, seen: 100_000 });
    next.update([{ key: 'ann on another tab', seat: kept }], [], 101_000);
    expect(kept.entry).toMatchObject({ start: 0, seen: 101_000 });
    next.update([{ key: 'ann', seat: { entry: { id: 'long-ago', start: 0, seen: 0 } } }], [], 500_000);
    expect(k.rows.size).toBe(1);
  });

  it('sends the name of a player along, for the owner, and none for visitors or for whoever typed none', async () => {
    const { k, entries, sync } = await log();
    const names = ['Ann', 'דנה "x"', 'half \ud83d', '', undefined];
    entries.update(names.map((name, key) => ({ key, seat: {}, name })), [['tab-looks', 0]], 0);
    await sync();
    expect([...k.rows.values()].map((r) => [r.kind, r.name])).toEqual([
      ['player', 'Ann'], ['player', 'דנה "x"'], ['player', 'half \ufffd'], ['player', undefined], ['player', undefined], ['visitor', undefined],
    ]);
    const seat = {};
    entries.update([{ key: 'kept', seat, name: 'Ann' }], [], 1000);
    expect(JSON.stringify(seat)).not.toContain('Ann'); // not saved with the room
  });

  it('keeps what could not be sent and sends it later, and lets go of what is refused', async () => {
    const quiet = [vi.spyOn(console, 'log').mockImplementation(() => {}), vi.spyOn(console, 'error').mockImplementation(() => {})];
    cleanup.push(() => quiet.forEach((s) => s.mockRestore()));
    const { k, at, sync } = await log();
    k.status = 503;
    at(0, ['ann']);
    expect(await sync()).toBe(false);
    at(20, []);
    k.status = 401;
    expect(await sync()).toBe(false);
    k.status = 204;
    expect(await sync()).toBe(true);
    expect(k.of('player')).toEqual([{ start: 0, long: 0, inside: false }]);
    k.status = 422;
    at(30, ['ben']);
    expect(await sync()).toBe(true);
    k.status = 204;
    const before = k.bodies.length;
    await sync();
    expect(JSON.parse(k.bodies[before])).toEqual({ entries: [] });
  });

  it('is off without an address, and never sends without a key', async () => {
    const { k, url } = await keeper();
    const saved = { RENDER: process.env.RENDER, ENTRIES_URL: process.env.ENTRIES_URL, STATS_KEY: process.env.STATS_KEY };
    cleanup.push(() => {
      for (const [name, v] of Object.entries(saved)) v === undefined ? delete process.env[name] : (process.env[name] = v);
    });
    for (const name of Object.keys(saved)) delete process.env[name];
    expect((new EntryLog({ game: 'colonist' }) as unknown as { url: string }).url).toBe('');
    process.env.RENDER = 'true';
    expect((new EntryLog({ game: 'colonist' }) as unknown as { url: string }).url).toBe('https://oiltofly-qgyt.onrender.com/entries');
    const e = new EntryLog({ game: 'colonist', url });
    e.update([{ key: 1, seat: {} }], [], 0);
    await e.stop();
    expect(k.bodies).toEqual([]);
  });
});

describe('entries on the game server', () => {
  async function gameServer(url: string) {
    const http = createServer((req, res) => {
      if (!gs.handleHttp(req, res)) res.writeHead(404).end();
    });
    const gs = new GameServer({ statsEveryMs: 0, entries: { url, headers, sendEveryMs: 50 } }).attach(http);
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    const port = (http.address() as AddressInfo).port;
    cleanup.push(() => (gs.close(), new Promise((resolve) => (http.closeAllConnections(), http.close(resolve)))));
    const join = async (msg: object) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      const msgs: Array<Record<string, any>> = [];
      ws.on('message', (d) => msgs.push(JSON.parse(String(d))));
      await new Promise((resolve) => ws.once('open', resolve));
      ws.send(JSON.stringify(msg));
      await vi.waitFor(() => expect(msgs.some((m) => m.t === 'room')).toBe(true));
      return { ws, msgs, room: () => msgs.find((m) => m.t === 'room')!.room, send: (m: object) => ws.send(JSON.stringify(m)) };
    };
    return { gs, base: `http://127.0.0.1:${port}`, join };
  }

  it('writes one entry for a player whose game moves to the next server, with their name apart and no room code', async () => {
    const quiet = vi.spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => quiet.mockRestore());
    const { k, url } = await keeper();
    const a = await gameServer(url);
    const b = await gameServer(url);
    await fetch(`${a.base}/api/here`, { method: 'POST', body: 'tab-of-ann-1' });
    const me = { name: 'Ann-secret', color: '#e53935', token: 'token-entries-ann', tab: 'tab-of-ann-1' };
    const ann = await a.join({ t: 'create', ...me });
    const code = ann.room().code as string;
    ann.send({ t: 'addBot' });
    ann.send({ t: 'start' });
    await vi.waitFor(() => expect(k.of('player')).toHaveLength(1), 4000);
    await a.gs.shutdown(b.base);
    expect(k.of('player')).toMatchObject([{ inside: true }]);
    const { start } = k.of('player')[0];
    const again = await b.join({ t: 'join', code, ...me });
    // The server looks once a second, so the length can be up to a second short of the time in the game.
    await new Promise((r) => setTimeout(r, 2200));
    again.send({ t: 'leave' });
    await vi.waitFor(() => expect(k.of('player')).toMatchObject([{ start, inside: false }]), 4000);
    expect(k.of('player')[0].long).toBeGreaterThan(1);
    expect(k.of('visitor')).toEqual([]);
    const all = k.bodies.join('\n');
    for (const secret of [code, 'token-entries-ann', 'tab-of-ann-1']) expect(all).not.toContain(secret);
    expect([...k.rows.values()].map((r) => r.name)).toEqual(['Ann-secret']); // for the owner's notification
  }, 15_000);

  it('has no name for whoever typed none', async () => {
    const quiet = vi.spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => quiet.mockRestore());
    const { k, url } = await keeper();
    const { join } = await gameServer(url);
    const code = (await join({ t: 'create', name: '', token: 'token-no-name-1' })).room().code as string;
    await join({ t: 'join', code, name: ' ', token: 'token-no-name-2' });
    await join({ t: 'join', code, name: 'Player One', token: 'token-with-name' });
    await vi.waitFor(() => expect([...k.rows.values()].map((r) => r.name)).toEqual([undefined, undefined, 'Player One']), 4000);
  });
});
