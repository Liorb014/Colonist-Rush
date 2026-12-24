import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serveLoading } from '../server/loading';

let http: Server;
let base: string;

beforeAll(async () => {
  http = createServer((req, res) => {
    if (!serveLoading(req, res)) res.writeHead(200).end('the game');
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => http.close(resolve)));

describe('the loading page', () => {
  it('hears that the game is up, also from another address', async () => {
    const r = await fetch(`${base}/api/health?now=1`);
    expect(await r.json()).toEqual({ ok: true });
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(r.headers.get('cache-control')).toBe('no-store');
  });

  it('can tell the game from the page of a sleeping host: every answer is marked', async () => {
    const game = await fetch(`${base}/?room=ABCD`);
    expect(await game.text()).toBe('the game');
    for (const r of [game, await fetch(`${base}/loading.html`), await fetch(`${base}/`, { method: 'POST' })])
      expect(r.headers.get('x-game')).toBe('colonist-rush');
  });

  it('is served by the game, with a worker that carries its fingerprint', async () => {
    const page = await fetch(`${base}/loading.html`);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(await page.text()).toContain('https://colonist-rush.onrender.com');
    const sw = await fetch(`${base}/sw.js`);
    expect(sw.headers.get('content-type')).toContain('javascript');
    expect(await sw.text()).toMatch(/const CACHE = "loading-[0-9a-f]{12}"/);
  });
});
