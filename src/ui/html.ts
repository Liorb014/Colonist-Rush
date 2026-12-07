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

/**
 * Like setHtml, but changes only what differs and keeps every element that stays. An open
 * window is then updated in place on each click instead of being built again (which replays
 * its opening animation and loses its scroll), and CSS transitions run. A node whose
 * `data-key` changes is replaced instead, so a different window still opens afresh.
 */
export function morphHtml(el: Element, html: string): void {
  const cached = (el as Element & { __html?: string }).__html;
  if (cached === html) return;
  (el as Element & { __html?: string }).__html = html;
  const next = document.createElement('template');
  next.innerHTML = html;
  morphChildren(el, next.content);
}

function morphChildren(from: Node, to: Node): void {
  const want = [...to.childNodes];
  want.forEach((b, i) => {
    const a = from.childNodes[i];
    if (!a) from.appendChild(b);
    else if (sameNode(a, b)) morphNode(a, b);
    else from.replaceChild(b, a);
  });
  while (from.childNodes.length > want.length) from.lastChild!.remove();
}

function sameNode(a: Node, b: Node): boolean {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) return false;
  return !(a instanceof Element) || a.getAttribute('data-key') === (b as Element).getAttribute('data-key');
}

function morphNode(a: Node, b: Node): void {
  if (!(a instanceof Element)) {
    if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue;
    return;
  }
  const to = b as Element;
  for (const { name } of [...a.attributes]) if (!to.hasAttribute(name)) a.removeAttribute(name);
  for (const { name, value } of [...to.attributes]) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  morphChildren(a, to);
}

/** Screens that get the phone layout: narrow, or short as a phone on its side. Keep in step with style.css. */
export const PHONE_QUERY = '(max-width: 900px), (max-height: 520px)';
export const isPhone = (): boolean => matchMedia(PHONE_QUERY).matches;

/** Vibrates a phone. Browsers refuse (and log an error) until the page has been tapped, so wait for that. */
export function buzz(pattern: number[]): void {
  if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(pattern);
}
