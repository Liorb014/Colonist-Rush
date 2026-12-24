// Production server: serves the built game from dist/ and hosts online rooms on /ws.
// Run `npm run build` first, then `npm start`.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { attachGameServer } from './game-server';
import { serveLoading } from './loading';

const PORT = Number(process.env.PORT) || 8787;
const ROOT = resolve(import.meta.dirname, '..', 'dist');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

if (!existsSync(join(ROOT, 'index.html'))) {
  console.error('No build found in dist/. Run "npm run build" first.');
  process.exit(1);
}

const server = createServer((req, res) => {
  if (serveLoading(req, res)) return;
  // The game server's own requests: one server handing its rooms to the next.
  if (rooms.handleHttp(req, res)) return;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  let file = resolve(ROOT, `.${pathname}`);
  if (file !== ROOT && !file.startsWith(ROOT + sep)) {
    res.writeHead(403).end();
    return;
  }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(ROOT, 'index.html');
  const hashed = file.includes(`${sep}assets${sep}`);
  res.writeHead(200, {
    'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
    'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(file).pipe(res);
});

const rooms = attachGameServer(server);
/** The address players use. Render sets it; anywhere else, set it yourself to get the same handover. */
const PUBLIC_URL = process.env.PUBLIC_URL?.trim() || process.env.RENDER_EXTERNAL_URL?.trim() || undefined;
// Render starts the new server first and moves players to it, then stops this one a minute later:
// a player who reloads in that minute reaches the new server, so the games go there as soon as it answers.
if (PUBLIC_URL) rooms.watchForReplacement(PUBLIC_URL);

server.listen(PORT, () => {
  console.log(`Colonist Rush is running on http://localhost:${PORT}`);
});

// Hosts stop the server with SIGTERM (Render does on every deploy), and Ctrl+C sends SIGINT.
// Each game goes to the next server and to its players first, so the next server can carry it on;
// then the next server hears what this one did, for its diary (/api/instance?events).
let stopping = false;
const stop = (signal: NodeJS.Signals) => {
  if (stopping) return;
  stopping = true;
  rooms.note(`${signal} received`);
  void rooms
    .shutdown(PUBLIC_URL, `${signal} received`)
    .then(() => (PUBLIC_URL ? rooms.report(PUBLIC_URL) : undefined))
    .catch((err) => console.error('[server] stopping:', err))
    .finally(() => process.exit(0));
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
