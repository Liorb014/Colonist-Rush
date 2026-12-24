// The page players see while the server wakes up, and the service worker that shows it (see loading/).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

const FOLDER = join(import.meta.dirname, '..', 'loading');
const page = readFileSync(join(FOLDER, 'site', 'index.html'));
// The worker carries the page's fingerprint, so browsers fetch the page again when it changes.
const worker = readFileSync(join(FOLDER, 'sw.js'), 'utf8').replace('__VERSION__', createHash('sha256').update(page).digest('hex').slice(0, 12));

/** Marks every answer as the game's own, and answers what the loading page needs. True when the request is dealt with. */
export function serveLoading(req: IncomingMessage, res: ServerResponse): boolean {
  res.setHeader('X-Game', 'colonist-rush'); // sw.js tells the game from the host's waking page by it
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const send = (type: string, body: string | Buffer, headers: Record<string, string> = {}) => {
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', ...headers });
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  };
  switch (req.url?.split('?')[0]) {
    case '/api/health': // is the game up? The loading page asks from its own address too
      return send('application/json', '{"ok":true}', { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    case '/loading.html':
      return send('text/html; charset=utf-8', page);
    case '/sw.js':
      return send('text/javascript; charset=utf-8', worker);
    default:
      return false;
  }
}
