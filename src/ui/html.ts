/** Escapes text for safe use inside HTML markup and attribute values. */
export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Shows a short message that fades away. */
export function showToast(box: HTMLElement, text: string, kind = 'info'): void {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = text;
  box.append(el);
  while (box.children.length > 4) box.firstElementChild!.remove();
  window.setTimeout(() => el.remove(), 2800);
}
