/**
 * Tells the server, every 30 seconds while the page is on screen, that this tab has the game open,
 * so the owner's activity page can count visitors who haven't joined a room yet.
 * Sends only a random id made for this tab (not the seat token, not a name). Failures are ignored,
 * so offline games and older servers are unaffected.
 */
const EVERY_MS = 30_000;

/** crypto.randomUUID exists only on https and localhost; games on a home network run on plain http. */
const makeId = (): string =>
  typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);

let mine: string | null = null;

/** This tab's random id. Joining a room says it too, so that a player isn't also taken for a visitor. */
export const tabId = (): string => (mine ??= makeTabId());

function makeTabId(): string {
  const KEY = 'cr-here-id';
  try {
    const kept = sessionStorage.getItem(KEY);
    if (kept) return kept;
    const made = makeId();
    sessionStorage.setItem(KEY, made);
    return made;
  } catch {
    return makeId();
  }
}

export function startHere(): void {
  if (typeof fetch !== 'function' || !/^https?:$/.test(location.protocol)) return;
  const id = tabId();
  let timer: number | null = null;
  const say = () => {
    fetch(`${location.origin}/api/here`, {
      method: 'POST',
      body: id,
      keepalive: true,
    }).catch(() => {});
  };
  const sync = () => {
    if (timer !== null) window.clearInterval(timer);
    timer = null;
    if (document.visibilityState !== 'visible') return;
    say();
    timer = window.setInterval(say, EVERY_MS);
  };
  document.addEventListener('visibilitychange', sync);
  sync();
}
