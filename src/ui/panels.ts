import { onPrefs, prefs } from './prefs';

/**
 * Pop-up panels (`.overlay > .modal`). The game behind them dims, and blurs
 * only if the player turned that on in the settings. A panel can be dragged
 * aside to see the board behind it: by its background with a mouse, by its
 * title on a touch screen (so that it still scrolls). The screen behind stays
 * blocked until the panel closes.
 */

/** Where each panel was moved to, by its overlay's key, so that it stays there when drawn again. */
const offsets = new Map<string, [number, number]>();
let dragEndedAt = -Infinity;

/** The inline style that keeps a panel where the player moved it. */
export function panelStyle(key: string): string {
  const o = offsets.get(key);
  return o ? ` style="translate:${o[0]}px ${o[1]}px"` : '';
}

export function initPanels(): void {
  const blur = () => document.documentElement.classList.toggle('blur-panels', prefs().blurPanels);
  blur();
  onPrefs(blur);
  // A new window size could leave a panel out of view: they all go back to the middle.
  window.addEventListener('resize', () => {
    offsets.clear();
    for (const m of document.querySelectorAll<HTMLElement>('.overlay > .modal')) m.style.translate = '';
  });
  // The click that ends a drag is not a click on whatever the pointer was let go over.
  window.addEventListener(
    'click',
    (e) => {
      if (performance.now() - dragEndedAt < 60) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true,
  );
  document.addEventListener('pointerdown', startDrag);
}

function startDrag(e: PointerEvent): void {
  if (e.button !== 0 || !(e.target instanceof Element)) return;
  const target = e.target;
  let el = target.closest<HTMLElement>('.overlay > .modal');
  if (!el) return;
  if (target.closest('button, input, select, textarea, a, label, [data-action], [data-set], [contenteditable]')) return;
  if (e.pointerType !== 'mouse' && !target.closest('h2, .modal-head')) return;
  const overlay = el.parentElement as HTMLElement;
  const key = overlay.dataset.key ?? overlay.className;
  const [ox, oy] = offsets.get(key) ?? [0, 0];
  const box = el.getBoundingClientRect();
  const left = box.left - ox;
  const top = box.top - oy;
  let moved = false;
  // No text selection while dragging.
  if (e.pointerType === 'mouse') e.preventDefault();
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return;
    moved = true;
    document.documentElement.classList.add('panel-dragging');
    // The title stays on screen, and some of the panel on each side.
    const x = Math.round(Math.min(innerWidth - 80 - left, Math.max(80 - box.width - left, ox + ev.clientX - e.clientX)));
    const y = Math.round(Math.min(innerHeight - 48 - top, Math.max(-top, oy + ev.clientY - e.clientY)));
    offsets.set(key, [x, y]);
    // The panel may have been drawn again meanwhile.
    if (!el?.isConnected) el = overlay.dataset.key ? document.querySelector<HTMLElement>(`.overlay[data-key="${CSS.escape(key)}"] > .modal`) : null;
    if (el) el.style.translate = `${x}px ${y}px`;
  };
  const end = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    document.documentElement.classList.remove('panel-dragging');
    if (moved) dragEndedAt = performance.now();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}
