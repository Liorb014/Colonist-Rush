// Locks a saved room so it can travel through the players' browsers from one server to the next.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';

/**
 * The key every server of one deployment must share. Players can't open a
 * sealed room (it holds everyone's hands, the deck and the dice) or change it.
 */
function secret(): string {
  const set = process.env.ROOM_SECRET?.trim();
  if (set) return set;
  // On Render the service id stays the same from one deploy to the next, and players never see it.
  if (process.env.RENDER_SERVICE_ID) return `render ${process.env.RENDER_SERVICE_ID}`;
  // Anywhere else: a key kept on this computer, so restarting a local server keeps its games too.
  const file = join(tmpdir(), 'colonist-rush-room.key');
  try {
    const kept = readFileSync(file, 'utf8').trim();
    if (kept.length >= 32) return kept;
  } catch {
    // no key yet
  }
  const made = randomBytes(32).toString('hex');
  try {
    writeFileSync(file, made, { mode: 0o600 });
  } catch {
    // nowhere to keep it: this server's games just won't outlive it
  }
  return made;
}

/** Where the key comes from (never the key itself): servers can only pass rooms on if theirs match. */
export function keySource(): 'ROOM_SECRET' | 'Render service' | 'this computer' {
  if (process.env.ROOM_SECRET?.trim()) return 'ROOM_SECRET';
  return process.env.RENDER_SERVICE_ID ? 'Render service' : 'this computer';
}

let key: Buffer | null = null;
const roomKey = () => (key ??= createHash('sha256').update(secret()).digest());

/** Ties a sealed text to its purpose, so nothing sealed for another use can pass for a room. */
const PURPOSE = Buffer.from('colonist-rush saved room 1');
const IV_BYTES = 12;
const TAG_BYTES = 16;
/** The longest sealed text accepted, in characters. A finished game on a 400-tile drawn map seals to about 65 000. */
export const MAX_SEALED = 200_000;

/** Locks `data` (anything JSON can hold) into a text that only a server with the same key can open. */
export function seal(data: unknown): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', roomKey(), iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(PURPOSE);
  const packed = brotliCompressSync(JSON.stringify(data), { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
  const body = Buffer.concat([cipher.update(packed), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

/** Opens a text from `seal`; null when it is damaged, was changed, or was locked with another key. */
export function unseal(text: unknown): unknown {
  if (typeof text !== 'string' || text.length > MAX_SEALED) return null;
  try {
    const raw = Buffer.from(text, 'base64url');
    if (raw.length <= IV_BYTES + TAG_BYTES) return null;
    const decipher = createDecipheriv('aes-256-gcm', roomKey(), raw.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAAD(PURPOSE);
    decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    const packed = Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
    return JSON.parse(brotliDecompressSync(packed, { maxOutputLength: 16 * 1024 * 1024 }).toString('utf8'));
  } catch {
    return null;
  }
}
