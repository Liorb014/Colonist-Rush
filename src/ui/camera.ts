/** A rectangle in board units. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4.5;
/** Pointer travel (px) before a press becomes a drag instead of a click. */
const DRAG_PX = 6;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Zoom and pan for the board. Wheel or pinch to zoom at the pointer, drag
 * to move around. The board's SVG is redrawn often; the camera only sets its
 * viewBox, so the view stays put between redraws.
 */
export class BoardCamera {
  private zoom = 1;
  /** The point at the middle of the view, in board units (null: the middle of the board). */
  private cx: number | null = null;
  private cy: number | null = null;
  private box: Box = { x: 0, y: 0, w: 1, h: 1 };
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private dragFrom: { x: number; y: number; cx: number; cy: number } | null = null;
  private dragging = false;
  private pinch: { dist: number; zoom: number } | null = null;
  /** Set after a drag so the click that ends it does not build anything. */
  private swallowClick = false;
  private readonly cleanups: Array<() => void> = [];

  constructor(private readonly wrap: HTMLElement) {
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      wrap.addEventListener(type, fn as EventListener, opts);
      this.cleanups.push(() => wrap.removeEventListener(type, fn as EventListener, opts));
    };
    on('wheel', (e) => this.onWheel(e), { passive: false });
    on('pointerdown', (e) => this.onDown(e));
    on('pointermove', (e) => this.onMove(e));
    on('pointerup', (e) => this.onUp(e));
    on('pointercancel', (e) => this.onUp(e));
    on('click', (e) => {
      if (!this.swallowClick) return;
      this.swallowClick = false;
      e.stopPropagation();
      e.preventDefault();
    }, { capture: true });
  }

  destroy(): void {
    for (const c of this.cleanups) c();
  }

  get zoomed(): boolean {
    return this.zoom > 1.001;
  }

  /** Tells the camera how big the board is (it changes with the 3D setting and the map). */
  setBox(box: Box): void {
    const changed = box.w !== this.box.w || box.h !== this.box.h || box.x !== this.box.x || box.y !== this.box.y;
    this.box = box;
    if (changed && this.cx !== null) this.clampCentre();
  }

  /** The viewBox for the current zoom and position. */
  viewBox(): string {
    const { x, y, w, h } = this.box;
    const vw = w / this.zoom;
    const vh = h / this.zoom;
    const cx = this.cx ?? x + w / 2;
    const cy = this.cy ?? y + h / 2;
    return `${(cx - vw / 2).toFixed(3)} ${(cy - vh / 2).toFixed(3)} ${vw.toFixed(3)} ${vh.toFixed(3)}`;
  }

  zoomBy(factor: number, at?: { x: number; y: number }): void {
    const next = clamp(this.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    if (next === this.zoom) return;
    const { x, y, w, h } = this.box;
    const cx = this.cx ?? x + w / 2;
    const cy = this.cy ?? y + h / 2;
    // Keep the board point under the pointer where it is.
    const p = at ?? { x: cx, y: cy };
    const k = this.zoom / next;
    this.cx = p.x - (p.x - cx) * k;
    this.cy = p.y - (p.y - cy) * k;
    this.zoom = next;
    if (this.zoom <= MIN_ZOOM + 0.001) this.reset();
    else this.clampCentre();
    this.apply();
  }

  reset(): void {
    this.zoom = 1;
    this.cx = null;
    this.cy = null;
    this.apply();
  }

  /** Sets the viewBox on the SVG currently in the wrap. */
  apply(): void {
    this.svg()?.setAttribute('viewBox', this.viewBox());
    this.wrap.classList.toggle('zoomed', this.zoomed);
  }

  private svg(): SVGSVGElement | null {
    return this.wrap.querySelector<SVGSVGElement>('svg.board');
  }

  private clampCentre(): void {
    const { x, y, w, h } = this.box;
    const vw = w / this.zoom;
    const vh = h / this.zoom;
    // Let the board slide until its edge reaches the middle of the view.
    this.cx = clamp(this.cx ?? x + w / 2, x + Math.min(vw / 2, w / 2) - w * 0.25, x + w - Math.min(vw / 2, w / 2) + w * 0.25);
    this.cy = clamp(this.cy ?? y + h / 2, y + Math.min(vh / 2, h / 2) - h * 0.25, y + h - Math.min(vh / 2, h / 2) + h * 0.25);
  }

  /** Converts a screen point to board units. */
  private toBoard(clientX: number, clientY: number): { x: number; y: number } | null {
    const svg = this.svg();
    const m = svg?.getScreenCTM();
    if (!svg || !m) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  }

  /** Screen pixels per board unit. */
  private scale(): number {
    return this.svg()?.getScreenCTM()?.a ?? 1;
  }

  private onWheel(e: WheelEvent): void {
    if (!this.svg()) return;
    e.preventDefault();
    const at = this.toBoard(e.clientX, e.clientY) ?? undefined;
    const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    this.zoomBy(Math.exp(-clamp(step, -120, 120) * 0.0022), at);
  }

  private onDown(e: PointerEvent): void {
    if ((e.target as Element).closest('.cam-controls')) return;
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.swallowClick = false;
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: this.zoom };
      this.dragFrom = null;
      this.dragging = true;
      return;
    }
    const { x, y, w, h } = this.box;
    this.dragFrom = { x: e.clientX, y: e.clientY, cx: this.cx ?? x + w / 2, cy: this.cy ?? y + h / 2 };
    this.dragging = false;
  }

  private onMove(e: PointerEvent): void {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const at = this.toBoard((a.x + b.x) / 2, (a.y + b.y) / 2) ?? undefined;
      this.zoomBy((this.pinch.zoom * (dist / this.pinch.dist)) / this.zoom, at);
      return;
    }
    const from = this.dragFrom;
    if (!from) return;
    const dx = e.clientX - from.x;
    const dy = e.clientY - from.y;
    if (!this.dragging) {
      if (Math.hypot(dx, dy) < DRAG_PX) return;
      this.dragging = true;
      this.wrap.classList.add('dragging');
      try {
        this.wrap.setPointerCapture(e.pointerId);
      } catch {
        // the pointer may already be gone
      }
    }
    const s = this.scale();
    this.cx = from.cx - dx / s;
    this.cy = from.cy - dy / s;
    this.clampCentre();
    this.apply();
  }

  private onUp(e: PointerEvent): void {
    if (!this.pointers.delete(e.pointerId)) return;
    if (this.dragging) this.swallowClick = e.type === 'pointerup';
    if (this.pointers.size < 2) this.pinch = null;
    if (this.pointers.size === 0) {
      this.dragFrom = null;
      this.dragging = false;
      this.wrap.classList.remove('dragging');
    }
  }
}
