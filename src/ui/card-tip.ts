/**
 * Descriptions for the cards in hand, drawn as the card itself in place of the
 * browser's plain tooltip. One opens over an element with `data-tip` that the
 * mouse rests on, that keyboard focus reaches, or that a finger holds down
 * (a long press), and closes when the mouse or focus leaves or the next touch.
 */
export class CardTips {
  private readonly tip: HTMLElement;
  private anchor: HTMLElement | null = null;
  private key: string | null = null;
  /** Opened by a long press, so the next touch closes it. */
  private held = false;

  /** `content` gives the tip's HTML for a `data-tip` value, or null for none. */
  constructor(
    private readonly root: HTMLElement,
    private readonly content: (key: string) => string | null,
  ) {
    this.tip = document.createElement('div');
    this.tip.className = 'card-tip';
    this.tip.setAttribute('role', 'tooltip');
    document.body.append(this.tip);
    root.addEventListener('pointerover', this.onOver);
    root.addEventListener('pointerout', this.onOut);
    root.addEventListener('focusin', this.onFocus);
    root.addEventListener('focusout', this.hide);
    root.addEventListener('contextmenu', this.onHold);
    document.addEventListener('pointerdown', this.onDown, true);
    window.addEventListener('resize', this.hide);
    window.addEventListener('scroll', this.hide, true);
  }

  /** After a redraw: follows the card to its new element, with fresh content, or closes when it is gone. */
  refresh(): void {
    if (!this.key) return;
    const el = this.anchor?.isConnected ? this.anchor : this.root.querySelector<HTMLElement>(`[data-tip="${CSS.escape(this.key)}"]`);
    if (el) this.show(el);
    else this.hide();
  }

  destroy(): void {
    this.root.removeEventListener('pointerover', this.onOver);
    this.root.removeEventListener('pointerout', this.onOut);
    this.root.removeEventListener('focusin', this.onFocus);
    this.root.removeEventListener('focusout', this.hide);
    this.root.removeEventListener('contextmenu', this.onHold);
    document.removeEventListener('pointerdown', this.onDown, true);
    window.removeEventListener('resize', this.hide);
    window.removeEventListener('scroll', this.hide, true);
    this.tip.remove();
  }

  private readonly hide = (): void => {
    this.anchor = null;
    this.key = null;
    this.held = false;
    this.tip.classList.remove('open');
  };

  private show(el: HTMLElement): void {
    const key = el.dataset.tip ?? '';
    const html = this.content(key);
    if (!html) return this.hide();
    this.anchor = el;
    this.key = key;
    if (this.tip.innerHTML !== html) this.tip.innerHTML = html;
    this.place(el);
    this.tip.classList.add('open');
  }

  /** Above the card, centered on it, or below it when there is no room above; always on screen. */
  private place(el: HTMLElement): void {
    const a = el.getBoundingClientRect();
    const { width, height } = this.tip.getBoundingClientRect();
    const m = 8;
    const x = Math.max(m, Math.min(window.innerWidth - width - m, a.left + a.width / 2 - width / 2));
    let y = a.top - height - 10;
    const below = y < m;
    if (below) y = Math.max(m, Math.min(window.innerHeight - height - m, a.bottom + 10));
    this.tip.style.left = `${Math.round(x)}px`;
    this.tip.style.top = `${Math.round(y)}px`;
    this.tip.classList.toggle('below', below);
  }

  private find(e: Event): HTMLElement | null {
    return (e.target as Element | null)?.closest?.<HTMLElement>('[data-tip]') ?? null;
  }

  private readonly onOver = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse') return;
    const el = this.find(e);
    if (el && el !== this.anchor) this.show(el);
  };

  private readonly onOut = (e: PointerEvent): void => {
    if (!this.anchor || e.pointerType !== 'mouse' || this.find(e) !== this.anchor) return;
    const to = e.relatedTarget as Node | null;
    if (!to || !this.anchor.contains(to)) this.hide();
  };

  private readonly onFocus = (e: FocusEvent): void => {
    const el = this.find(e);
    if (el?.matches(':focus-visible')) this.show(el);
  };

  /** A long press on a touch screen (or a right click): the card's description, not the browser's menu. */
  private readonly onHold = (e: MouseEvent): void => {
    const el = this.find(e);
    if (!el) return;
    e.preventDefault();
    this.show(el);
    this.held = true;
  };

  private readonly onDown = (e: PointerEvent): void => {
    if (this.held && e.pointerType !== 'mouse') this.hide();
  };
}
