/** Escapes text for safe use inside HTML markup and attribute values. */
export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Shows a short message that fades away. `html` must already be escaped. */
export function showToast(box: HTMLElement, html: string, kind = 'info'): void {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = html;
  box.append(el);
  while (box.children.length > 4) box.firstElementChild!.remove();
  window.setTimeout(() => el.classList.add('leaving'), 2600);
  window.setTimeout(() => el.remove(), 3000);
}

/** Replaces an element's markup only when it changed, so animations and focus survive redraws. */
export function setHtml(el: Element, html: string): void {
  const cached = (el as Element & { __html?: string }).__html;
  if (cached === html) return;
  (el as Element & { __html?: string }).__html = html;
  el.innerHTML = html;
}
