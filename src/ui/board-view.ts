import { hexCorner, paysOn, tokenLabel, tokenPips } from '../game/board';
import type { Game } from '../game/game';
import { RESOURCE_INFO, TERRAIN_INFO, TWO_TWELVE, type Harbor, type Hex, type NumberToken, type Resource, type Terrain } from '../game/types';

export type Highlight =
  | { kind: 'none' }
  | { kind: 'outposts'; ids: number[] }
  | { kind: 'strongholds'; ids: number[] }
  | { kind: 'corners'; ids: number[]; sel?: number[] }
  | { kind: 'roads'; ids: number[] }
  | { kind: 'ships'; ids: number[] }
  | { kind: 'hexes'; ids: number[]; sel?: number[] };

/** How the board is drawn: tilted with raised tiles, or flat from straight above. */
export interface BoardLook {
  /** Vertical squash of the ground plane (1 is straight down). */
  tilt: number;
  /** How far tiles rise above the sea. */
  depth: number;
}

export const LOOK_3D: BoardLook = { tilt: 0.74, depth: 0.2 };
export const LOOK_FLAT: BoardLook = { tilt: 1, depth: 0 };

const OUTLINE = '#0b1220';
const f = (v: number) => +v.toFixed(3);

interface Pt {
  x: number;
  y: number;
}

/** Lightens (amt > 0) or darkens (amt < 0) a #rrggbb color. */
export function shade(color: string, amt: number): string {
  const c = /^#[0-9a-f]{6}$/i.test(color) ? color : '#888888';
  const n = parseInt(c.slice(1), 16);
  const target = amt < 0 ? 0 : 255;
  const a = Math.min(1, Math.abs(amt));
  const ch = (v: number) => Math.round(v + (target - v) * a);
  const r = ch(n >> 16);
  const g = ch((n >> 8) & 255);
  const b = ch(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

/** A #rrggbb color with most of its color drained and a little darker, for pieces at rest. Enough stays to tell whose it is. */
function muted(color: string): string {
  const c = /^#[0-9a-f]{6}$/i.test(color) ? color : '#888888';
  const n = parseInt(c.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255];
  const grey = 0.3 * r + 0.59 * g + 0.11 * b;
  const ch = (v: number) => Math.round((v + (grey - v) * 0.6) * 0.85);
  return `#${((ch(r) << 16) | (ch(g) << 8) | ch(b)).toString(16).padStart(6, '0')}`;
}

/** Draws one board. Keeps the look for the duration of a render. */
class Painter {
  constructor(
    readonly game: Game,
    readonly look: BoardLook,
  ) {}

  /** A point on the ground plane, as drawn. */
  p(x: number, y: number): Pt {
    return { x, y: y * this.look.tilt };
  }

  corners(x: number, y: number, scale = 1): Pt[] {
    return Array.from({ length: 6 }, (_, i) => {
      const c = hexCorner(0, 0, i);
      return this.p(x + c.x * scale, y + c.y * scale);
    });
  }

  static poly(pts: Pt[]): string {
    return pts.map((q) => `${f(q.x)},${f(q.y)}`).join(' ');
  }

  // ------------------------------------------------------------ tiles

  /** The cliff under a raised tile: the two faces turned toward the viewer. */
  sides(c: Pt[], base: string): string {
    const d = this.look.depth;
    if (!d) return '';
    const down = (q: Pt) => ({ x: q.x, y: q.y + d });
    const right = [c[1], c[2], down(c[2]), down(c[1])];
    const left = [c[2], c[3], down(c[3]), down(c[2])];
    return `<polygon points="${Painter.poly(right)}" fill="${shade(base, -0.42)}" class="tile-side" />
      <polygon points="${Painter.poly(left)}" fill="${shade(base, -0.25)}" class="tile-side" />`;
  }

  tile(h: Hex, hit: boolean, stormed: boolean): string {
    const t = h.terrain!;
    const info = TERRAIN_INFO[t];
    const c = this.corners(h.x, h.y);
    const centre = this.p(h.x, h.y);
    const out = [`<g class="tile${hit ? ' hit' : ''}${stormed ? ' stormed' : ''}" data-terrain="${t}">`];
    out.push(this.sides(c, info.dark));
    out.push(`<polygon points="${Painter.poly(c)}" fill="${info.color}" class="tile-top" />`);
    out.push(`<polygon points="${Painter.poly(c)}" fill="url(#g-top)" class="tile-light" />`);
    out.push(`<polygon points="${Painter.poly(this.corners(h.x, h.y, 0.9))}" fill="none" stroke="${shade(info.color, 0.35)}" class="tile-rim" />`);
    out.push(terrainArt(t, centre, this.look.tilt));
    if (h.number !== null) out.push(this.token(centre, h.number, hit));
    if (stormed) out.push(`<polygon points="${Painter.poly(c)}" class="storm-shade" />`);
    out.push('</g>');
    return out.join('');
  }

  fog(h: Hex): string {
    const c = this.corners(h.x, h.y);
    const m = this.p(h.x, h.y);
    const puffs = [
      [-0.38, 0.1, 0.26],
      [0, -0.05, 0.34],
      [0.38, 0.1, 0.26],
      [-0.15, 0.25, 0.24],
      [0.2, 0.26, 0.22],
    ]
      .map(([dx, dy, r]) => `<ellipse cx="${f(m.x + dx)}" cy="${f(m.y + dy * this.look.tilt)}" rx="${r}" ry="${f(r * 0.8)}" />`)
      .join('');
    return `<g class="fog-tile">${this.sides(c, '#9aa7c2')}<polygon points="${Painter.poly(c)}" class="fog-base" />
      <g class="fog-puffs">${puffs}</g><text x="${f(m.x)}" y="${f(m.y + 0.02)}" class="fog-mark">?</text></g>`;
  }

  token(m: Pt, n: NumberToken, hit: boolean): string {
    const tilt = this.look.tilt;
    const y = m.y + 0.16 * tilt;
    const r = 0.3;
    const hot = n === 6 || n === 8;
    const pips = tokenPips(n);
    const dots = Array.from({ length: pips }, (_, i) => {
      const px = m.x + (i - (pips - 1) / 2) * 0.07;
      return `<circle cx="${f(px)}" cy="${f(y + 0.17 * tilt)}" r="0.024" class="pip${hot ? ' hot' : ''}" />`;
    }).join('');
    return `<g class="token-g${hit ? ' hit' : ''}">
      <ellipse cx="${f(m.x + 0.03)}" cy="${f(y + 0.06)}" rx="${r + 0.02}" ry="${f((r + 0.02) * tilt)}" class="token-shadow" />
      <ellipse cx="${f(m.x)}" cy="${f(y + 0.035)}" rx="${r}" ry="${f(r * tilt)}" class="token-edge" />
      <ellipse cx="${f(m.x)}" cy="${f(y)}" rx="${r}" ry="${f(r * tilt)}" class="token" />
      <text x="${f(m.x)}" y="${f(y - 0.03 * tilt)}" class="token-num${hot ? ' hot' : ''}${n === TWO_TWELVE ? ' twin' : ''}">${tokenLabel(n)}</text>${dots}</g>`;
  }

  // ----------------------------------------------------------- harbors

  /** A wooden dock off one coast edge: two walkways from the shore corners out to a deck with a rate sign. */
  dock(h: Harbor): string {
    const { vertices, edges } = this.game.board;
    const e = edges[h.edge];
    const a = vertices[e.a];
    const b = vertices[e.b];
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    let ux = h.x - mx;
    let uy = h.y - my;
    const ul = Math.hypot(ux, uy) || 1;
    ux /= ul;
    uy /= ul;
    let wx = b.x - a.x;
    let wy = b.y - a.y;
    const wl = Math.hypot(wx, wy) || 1;
    wx /= wl;
    wy /= wl;
    const at = (w: number, u: number) => this.p(mx + wx * w + ux * u, my + wy * w + uy * u);
    const line = (p: Pt, q: Pt, cls: string) => `<line x1="${f(p.x)}" y1="${f(p.y)}" x2="${f(q.x)}" y2="${f(q.y)}" class="${cls}" />`;
    const out: string[] = ['<g class="harbor-dock">'];
    for (const [v, w] of [[a, -0.24], [b, 0.24]] as const) {
      const p = this.p(v.x, v.y);
      const q = at(w, 0.4);
      out.push(line(p, q, 'dock-walk'), line(p, q, 'dock-seams'));
    }
    const deck = [at(-0.42, 0.36), at(0.42, 0.36), at(0.42, 0.92), at(-0.42, 0.92)];
    const drop = deck.map((q) => ({ x: q.x, y: q.y + 0.06 }));
    out.push(`<polygon points="${Painter.poly(drop)}" class="dock-under" />`);
    out.push(`<polygon points="${Painter.poly(deck)}" class="dock-deck" />`);
    for (const u of [0.5, 0.64, 0.78]) out.push(line(at(-0.42, u), at(0.42, u), 'dock-board'));
    for (const [w, u] of [[-0.42, 0.36], [0.42, 0.36], [-0.42, 0.92], [0.42, 0.92]] as const) {
      const q = at(w, u);
      out.push(`<rect x="${f(q.x - 0.03)}" y="${f(q.y - 0.02)}" width="0.06" height="0.12" rx="0.015" class="dock-post" />`);
    }
    const s = at(0, 0.64);
    const generic = h.type === 'any';
    const icon = generic ? 'anchor' : (h.type as Resource);
    const color = generic ? '#f3e6c4' : RESOURCE_INFO[h.type as Resource].color;
    out.push(`<g class="dock-badge"><circle cx="${f(s.x)}" cy="${f(s.y - 0.12)}" r="0.24" fill="${color}" class="dock-sign" />`);
    out.push(`<use href="#art-${icon}" x="${f(s.x - 0.135)}" y="${f(s.y - 0.335)}" width="0.27" height="0.27" class="harbor-icon" />`);
    out.push(`<text x="${f(s.x)}" y="${f(s.y + 0.02)}" class="harbor-text">${generic ? '3:1' : '2:1'}</text></g>`);
    out.push('</g>');
    return out.join('');
  }

  // ------------------------------------------------------------ robbers

  /** The Robber: a hooded figure in a long cloak on a stone plinth, the face lost in the hood but for two glinting eyes, at the right of the tile he robs. */
  robber(h: Hex): string {
    const base = this.p(h.x + 0.48, h.y + 0.3);
    const x = base.x;
    const y = base.y;
    const s = 1.05;
    const P = (dx: number, dy: number) => `${f(x + dx * s)},${f(y + dy * s)}`;
    const X = (dx: number) => f(x + dx * s);
    const Y = (dy: number) => f(y + dy * s);
    const R = (r: number) => f(r * s);
    return `<g class="bandit" aria-label="The Robber">
      <ellipse cx="${f(x + 0.03)}" cy="${f(y + 0.035)}" rx="0.26" ry="0.08" class="piece-shadow" />
      <path d="M${P(-0.2, -0.02)} V${Y(0.025)} A${R(0.2)} ${R(0.07)} 0 0 0 ${P(0.2, 0.025)} V${Y(-0.02)} Z" class="bandit-plinth-side" />
      <ellipse cx="${X(0)}" cy="${Y(-0.02)}" rx="${R(0.2)}" ry="${R(0.07)}" class="bandit-plinth" />
      <path d="M${P(-0.17, -0.035)} C${P(-0.165, -0.2)} ${P(-0.135, -0.37)} ${P(-0.085, -0.47)} L${P(0.085, -0.47)} C${P(0.135, -0.37)} ${P(0.165, -0.2)} ${P(0.17, -0.035)} Q${P(0, 0.005)} ${P(-0.17, -0.035)} Z" class="bandit-cloak" />
      <path d="M${P(0.012, -0.44)} C${P(0.03, -0.3)} ${P(0, -0.16)} ${P(0.02, -0.03)}" class="bandit-fold" />
      <path d="M${P(-0.1, -0.42)} C${P(-0.13, -0.3)} ${P(-0.145, -0.17)} ${P(-0.148, -0.05)}" class="bandit-rim" />
      <path d="M${P(-0.12, -0.445)} C${P(-0.165, -0.57)} ${P(-0.115, -0.715)} ${P(0, -0.765)} C${P(0.115, -0.715)} ${P(0.165, -0.57)} ${P(0.12, -0.445)} Q${P(0, -0.405)} ${P(-0.12, -0.445)} Z" class="bandit-hood" />
      <path d="M${P(-0.11, -0.47)} C${P(-0.15, -0.57)} ${P(-0.11, -0.69)} ${P(-0.02, -0.74)}" class="bandit-rim" />
      <path d="M${P(-0.064, -0.6)} C${P(-0.064, -0.668)} ${P(0.064, -0.668)} ${P(0.064, -0.6)} C${P(0.064, -0.545)} ${P(0.022, -0.513)} ${P(0, -0.506)} C${P(-0.022, -0.513)} ${P(-0.064, -0.545)} ${P(-0.064, -0.6)} Z" class="bandit-face" />
      <circle cx="${X(0)}" cy="${Y(-0.592)}" r="${R(0.06)}" class="bandit-glow" />
      <ellipse cx="${X(-0.026)}" cy="${Y(-0.592)}" rx="${R(0.015)}" ry="${R(0.0095)}" class="bandit-eye" />
      <ellipse cx="${X(0.026)}" cy="${Y(-0.592)}" rx="${R(0.015)}" ry="${R(0.0095)}" class="bandit-eye" />
    </g>`;
  }

  /** The peddler's cart, at the left of its tile on a disc in its owner's colour. */
  peddler(h: Hex, color: string, res?: Resource): string {
    const m = this.p(h.x - 0.46, h.y + 0.3);
    // On gold, the resource its owner picked to trade 2:1, small beside the cart.
    const pick = res ? `<use href="#art-${res}" x="${f(m.x + 0.12)}" y="${f(m.y - 0.62)}" width="0.3" height="0.3" class="peddler-res" />` : '';
    return `<g class="peddler" aria-label="The peddler">
      <ellipse cx="${f(m.x)}" cy="${f(m.y)}" rx="0.25" ry="${f(0.25 * Math.max(0.6, this.look.tilt))}" fill="${color}" class="peddler-disc" />
      <use href="#art-peddler" x="${f(m.x - 0.27)}" y="${f(m.y - 0.44)}" width="0.54" height="0.54" />${pick}
    </g>`;
  }

  /** The Sea Robber's tile darkens: no ship may sail its waters. (Its ship stands among the pieces, see seaRobber.) */
  maelstrom(h: Hex): string {
    return `<polygon points="${Painter.poly(this.corners(h.x, h.y, 0.96))}" class="maelstrom-shade" />`;
  }

  /** The Sea Robber: a ship with red sails and a skull, rocking on its sea tile. */
  seaRobber(h: Hex): string {
    const m = this.p(h.x, h.y + 0.28);
    const x = m.x;
    const y = m.y;
    const s = 1.3;
    const P = (dx: number, dy: number) => `${f(x + dx * s)},${f(y + dy * s)}`;
    const X = (dx: number) => f(x + dx * s);
    const Y = (dy: number) => f(y + dy * s);
    return `<g class="sea-robber" aria-label="The Sea Robber">
      <ellipse cx="${X(0)}" cy="${Y(0.02)}" rx="${f(0.34 * s)}" ry="${f(0.11 * s)}" class="robber-water" />
      <path d="M${P(-0.29, 0.04)} Q${P(-0.23, 0.01)} ${P(-0.17, 0.04)} M${P(0.17, 0.05)} Q${P(0.23, 0.02)} ${P(0.29, 0.05)}" class="robber-ripple" />
      <g class="robber-ship">
        <path d="M${P(-0.27, -0.09)} L${P(0.29, -0.09)} L${P(0.21, 0.04)} L${P(-0.2, 0.04)} Z" class="robber-hull" />
        <path d="M${P(-0.27, -0.09)} L${P(-0.3, -0.17)} L${P(-0.18, -0.17)} L${P(-0.17, -0.09)} Z" class="robber-hull" />
        <line x1="${X(-0.22)}" y1="${Y(-0.045)}" x2="${X(0.24)}" y2="${Y(-0.045)}" class="robber-trim" />
        <line x1="${X(0.02)}" y1="${Y(-0.09)}" x2="${X(0.02)}" y2="${Y(-0.7)}" class="robber-mast" />
        <path d="M${P(0.02, -0.7)} L${P(-0.1, -0.675)} L${P(0.02, -0.65)} Z" class="robber-flag" />
        <path d="M${P(0.04, -0.64)} C${P(0.15, -0.56)} ${P(0.22, -0.4)} ${P(0.25, -0.14)} L${P(0.04, -0.14)} Z" class="robber-sail" />
        <path d="M${P(0, -0.52)} C${P(-0.07, -0.43)} ${P(-0.13, -0.3)} ${P(-0.16, -0.14)} L${P(0, -0.14)} Z" class="robber-sail" />
        <circle cx="${X(0.12)}" cy="${Y(-0.33)}" r="${f(0.045 * s)}" class="robber-skull" />
        <rect x="${X(0.092)}" y="${Y(-0.305)}" width="${f(0.056 * s)}" height="${f(0.034 * s)}" rx="${f(0.01 * s)}" class="robber-skull" />
        <circle cx="${X(0.105)}" cy="${Y(-0.335)}" r="${f(0.011 * s)}" class="robber-eye" />
        <circle cx="${X(0.135)}" cy="${Y(-0.335)}" r="${f(0.011 * s)}" class="robber-eye" />
      </g>
    </g>`;
  }

  // ------------------------------------------------------------- pieces

  road(e: number, owner: number): string {
    const { vertices, edges } = this.game.board;
    const a = vertices[edges[e].a];
    const b = vertices[edges[e].b];
    const k = 0.15;
    const p1 = this.p(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k);
    const p2 = this.p(b.x - (b.x - a.x) * k, b.y - (b.y - a.y) * k);
    const color = this.game.players[owner].color;
    const seg = (dy: number, stroke: string, cls: string) =>
      `<line x1="${f(p1.x)}" y1="${f(p1.y + dy)}" x2="${f(p2.x)}" y2="${f(p2.y + dy)}" stroke="${stroke}" class="${cls}" />`;
    const lift = this.look.depth ? 0.05 : 0.02;
    return seg(lift, OUTLINE, 'road-outline') + seg(lift * 0.8, shade(color, -0.45), 'road-side') + seg(0, color, 'road') + seg(-0.025, '#ffffff', 'road-shine');
  }

  ship(e: number, owner: number): string {
    const { vertices, edges } = this.game.board;
    const a = this.p(vertices[edges[e].a].x, vertices[edges[e].a].y);
    const b = this.p(vertices[edges[e].b].x, vertices[edges[e].b].y);
    const color = this.game.players[owner].color;
    const x = (a.x + b.x) / 2;
    const y = (a.y + b.y) / 2 + 0.08;
    const P = (dx: number, dy: number) => `${f(x + dx)},${f(y + dy)}`;
    return `<g class="ship-piece">
      <line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" stroke="${color}" class="ship-wake" />
      <ellipse cx="${f(x)}" cy="${f(y + 0.06)}" rx="0.26" ry="0.05" class="piece-shadow" />
      <path d="M${P(-0.26, -0.06)} L${P(0.26, -0.06)} L${P(0.18, 0.06)} L${P(-0.2, 0.06)} Z" fill="${shade(color, -0.35)}" class="ship-hull" />
      <line x1="${f(x)}" y1="${f(y - 0.06)}" x2="${f(x)}" y2="${f(y - 0.46)}" class="ship-mast" />
      <path d="M${P(0.02, -0.44)} Q${P(0.2, -0.3)} ${P(0.2, -0.1)} L${P(0.02, -0.1)} Z" fill="${color}" class="ship-sail" />
      <path d="M${P(-0.02, -0.38)} L${P(-0.02, -0.12)} L${P(-0.17, -0.12)} Z" fill="${shade(color, 0.3)}" class="ship-sail" />
    </g>`;
  }

  outpost(m: Pt, color: string): string {
    const x0 = m.x - 0.14;
    const x1 = m.x + 0.1;
    const yb = m.y + 0.1;
    const yt = yb - 0.17;
    const dx = 0.1;
    const dy = -0.07;
    const mx = (x0 + x1) / 2;
    const peak = yt - 0.15;
    const P = (x: number, y: number) => `${f(x)},${f(y)}`;
    return `<g class="building outpost">
      <ellipse cx="${f(m.x + 0.04)}" cy="${f(yb + 0.02)}" rx="0.22" ry="0.06" class="piece-shadow" />
      <polygon points="${P(x1, yb)} ${P(x1 + dx, yb + dy)} ${P(x1 + dx, yt + dy)} ${P(x1, yt)}" fill="${shade(color, -0.35)}" />
      <polygon points="${P(mx, peak)} ${P(mx + dx, peak + dy)} ${P(x1 + dx, yt + dy)} ${P(x1, yt)}" fill="${shade(color, -0.5)}" />
      <polygon points="${P(x0, yb)} ${P(x1, yb)} ${P(x1, yt)} ${P(mx, peak)} ${P(x0, yt)}" fill="${color}" />
      <polygon points="${P(x0, yt)} ${P(mx, peak)} ${P(x1, yt)}" fill="${shade(color, 0.18)}" />
      <rect x="${f(mx - 0.03)}" y="${f(yb - 0.08)}" width="0.06" height="0.08" class="door" />
    </g>`;
  }

  stronghold(m: Pt, color: string): string {
    const yb = m.y + 0.12;
    const dx = 0.12;
    const dy = -0.08;
    const P = (x: number, y: number) => `${f(x)},${f(y)}`;
    const block = (x0: number, x1: number, h: number, lighten = 0) => {
      const yt = yb - h;
      return `<polygon points="${P(x1, yb)} ${P(x1 + dx, yb + dy)} ${P(x1 + dx, yt + dy)} ${P(x1, yt)}" fill="${shade(color, -0.38 + lighten)}" />
        <polygon points="${P(x0, yt)} ${P(x1, yt)} ${P(x1 + dx, yt + dy)} ${P(x0 + dx, yt + dy)}" fill="${shade(color, 0.22 + lighten)}" />
        <polygon points="${P(x0, yb)} ${P(x1, yb)} ${P(x1, yt)} ${P(x0, yt)}" fill="${shade(color, lighten)}" />`;
    };
    const tx0 = m.x - 0.22;
    const tx1 = m.x - 0.05;
    const ty = yb - 0.4;
    const merlons = [0, 1, 2]
      .map((i) => `<rect x="${f(tx0 + 0.005 + i * 0.06)}" y="${f(ty - 0.05)}" width="0.045" height="0.05" fill="${shade(color, 0.1)}" />`)
      .join('');
    return `<g class="building stronghold">
      <ellipse cx="${f(m.x + 0.04)}" cy="${f(yb + 0.02)}" rx="0.32" ry="0.08" class="piece-shadow" />
      ${block(m.x - 0.12, m.x + 0.16, 0.2)}
      ${block(tx0, tx1, 0.4, 0.06)}
      ${merlons}
      <rect x="${f(m.x + 0.02)}" y="${f(yb - 0.1)}" width="0.06" height="0.1" class="door" />
      <rect x="${f(tx0 + 0.06)}" y="${f(yb - 0.3)}" width="0.04" height="0.06" class="door" />
    </g>`;
  }

  /** Wooden stakes around a stronghold; `front` draws the half nearer the viewer. */
  palisade(m: Pt, front: boolean): string {
    const out: string[] = [];
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const sy = Math.sin(a);
      if (front !== sy > 0) continue;
      const x = m.x + 0.02 + Math.cos(a) * 0.36;
      const y = m.y + 0.08 + sy * 0.16;
      out.push(`<path d="M${f(x - 0.022)},${f(y)} L${f(x - 0.022)},${f(y - 0.12)} L${f(x)},${f(y - 0.15)} L${f(x + 0.022)},${f(y - 0.12)} L${f(x + 0.022)},${f(y)} Z" class="stake" />`);
    }
    return `<g class="palisade">${out.join('')}</g>`;
  }

  /**
   * A guard on its corner. A ready one stands in full color with its spear raised and a
   * gold pennant, on a gold ring that sends out ripples; one that is not ready is greyed,
   * spear down, so the two tell apart at a glance. Gold always means ready.
   */
  guard(m: Pt, color: string, rank: number, active: boolean): string {
    const x = m.x;
    const y = m.y + 0.06;
    const P = (dx: number, dy: number) => `${f(x + dx)},${f(y + dy)}`;
    const c = active ? color : muted(color);
    const stars = Array.from({ length: rank }, (_, i) => `<circle cx="${f(x + (i - (rank - 1) / 2) * 0.07)}" cy="${f(y - 0.42)}" r="0.028" class="rank-dot" />`).join('');
    const ring = (cls: string) => `<ellipse cx="${f(x)}" cy="${f(y)}" rx="0.19" ry="0.075" class="${cls}" />`;
    const spear = active
      ? `<line x1="${f(x + 0.1)}" y1="${f(y - 0.02)}" x2="${f(x + 0.1)}" y2="${f(y - 0.52)}" class="guard-spear" />
      <path d="M${P(0.1, -0.52)} L${P(0.25, -0.475)} L${P(0.1, -0.43)} Z" class="guard-pennant" />`
      : `<line x1="${f(x + 0.1)}" y1="${f(y - 0.02)}" x2="${f(x + 0.1)}" y2="${f(y - 0.3)}" class="guard-spear" />`;
    return `<g class="guard${active ? ' active' : ''}">
      <ellipse cx="${f(x + 0.03)}" cy="${f(y + 0.02)}" rx="0.15" ry="0.05" class="piece-shadow" />
      ${active ? `<ellipse cx="${f(x)}" cy="${f(y)}" rx="0.17" ry="0.06" class="guard-glow" />${ring('guard-ring')}${ring('guard-ripple')}` : ''}
      <ellipse cx="${f(x)}" cy="${f(y)}" rx="0.11" ry="0.04" fill="${shade(c, -0.45)}" />
      <path d="M${P(-0.09, 0)} L${P(-0.05, -0.22)} L${P(0.05, -0.22)} L${P(0.09, 0)} Z" fill="${c}" stroke="${OUTLINE}" stroke-width="0.015" />
      <circle cx="${f(x)}" cy="${f(y - 0.28)}" r="0.065" fill="${shade(c, 0.1)}" stroke="${OUTLINE}" stroke-width="0.015" />
      <path d="M${P(-0.08, -0.16)} L${P(0.06, -0.16)} L${P(0.06, -0.07)} Q${P(-0.01, 0.01)} ${P(-0.08, -0.07)} Z" fill="${shade(c, -0.25)}" stroke="${OUTLINE}" stroke-width="0.015" />
      ${spear}
      ${stars}
    </g>`;
  }
}

// --------------------------------------------------------------- terrain art

/** Small upright drawings on each kind of tile, kept clear of the number token in the middle. */
function terrainArt(t: Terrain, m: Pt, tilt: number): string {
  const at = (dx: number, dy: number) => ({ x: m.x + dx, y: m.y + dy * tilt });
  const P = (q: Pt, dx = 0, dy = 0) => `${f(q.x + dx)},${f(q.y + dy)}`;
  const out: string[] = [];
  switch (t) {
    case 'timber': {
      const spots = [[-0.42, -0.48], [0.05, -0.62], [0.48, -0.42], [-0.66, 0.12], [0.66, 0.16], [-0.42, 0.55], [0.44, 0.58]];
      for (const [dx, dy] of spots) {
        const b = at(dx, dy);
        out.push(`<rect x="${f(b.x - 0.022)}" y="${f(b.y - 0.06)}" width="0.044" height="0.06" fill="#5b3a1e" />`);
        out.push(`<path d="M${P(b, -0.14, -0.04)} L${P(b, 0.14, -0.04)} L${P(b, 0, -0.24)} Z M${P(b, -0.11, -0.15)} L${P(b, 0.11, -0.15)} L${P(b, 0, -0.33)} Z M${P(b, -0.08, -0.25)} L${P(b, 0.08, -0.25)} L${P(b, 0, -0.41)} Z" fill="#1d6b3c" />`);
        out.push(`<path d="M${P(b, 0, -0.04)} L${P(b, 0.14, -0.04)} L${P(b, 0, -0.24)} Z M${P(b, 0, -0.15)} L${P(b, 0.11, -0.15)} L${P(b, 0, -0.33)} Z M${P(b, 0, -0.25)} L${P(b, 0.08, -0.25)} L${P(b, 0, -0.41)} Z" fill="#12502b" />`);
      }
      break;
    }
    case 'clay': {
      for (const [dx, dy, w] of [[-0.42, -0.35, 0.36], [0.4, -0.4, 0.3], [-0.55, 0.45, 0.28]]) {
        const b = at(dx, dy);
        out.push(`<path d="M${P(b, -w, 0)} Q${P(b, 0, -w * 0.9)} ${P(b, w, 0)} Z" fill="#a24a2a" />`);
        out.push(`<path d="M${P(b, 0, -w * 0.45)} Q${P(b, w * 0.6, -w * 0.3)} ${P(b, w, 0)} L${P(b, 0, 0)} Z" fill="#873b20" />`);
      }
      const s = at(0.5, 0.4);
      for (let row = 0; row < 3; row++) {
        for (let i = 0; i < 3 - row; i++) {
          const x = s.x - 0.16 + i * 0.11 + row * 0.055;
          const y = s.y - row * 0.065;
          out.push(`<rect x="${f(x)}" y="${f(y - 0.055)}" width="0.1" height="0.055" rx="0.008" fill="#d0643e" stroke="#6e2c15" stroke-width="0.012" />`);
        }
      }
      break;
    }
    case 'fiber': {
      for (const [dx, dy] of [[-0.6, -0.15], [0.62, -0.1], [-0.2, -0.62], [0.3, 0.62], [-0.55, 0.45], [0.2, -0.5]]) {
        const b = at(dx, dy);
        out.push(`<path d="M${P(b, -0.05, 0)} L${P(b, -0.07, -0.08)} M${P(b, 0, 0)} L${P(b, 0, -0.1)} M${P(b, 0.05, 0)} L${P(b, 0.07, -0.08)}" class="grass" />`);
      }
      for (const [dx, dy, dir] of [[-0.42, -0.42, 1], [0.48, -0.36, -1], [0.55, 0.42, -1]]) {
        const b = at(dx, dy);
        out.push(`<g class="sheep">
          <line x1="${f(b.x - 0.06)}" y1="${f(b.y)}" x2="${f(b.x - 0.06)}" y2="${f(b.y + 0.07)}" /><line x1="${f(b.x + 0.06)}" y1="${f(b.y)}" x2="${f(b.x + 0.06)}" y2="${f(b.y + 0.07)}" />
          <ellipse cx="${f(b.x)}" cy="${f(b.y - 0.02)}" rx="0.13" ry="0.085" fill="#f7f4ea" />
          <ellipse cx="${f(b.x + dir * 0.13)}" cy="${f(b.y - 0.05)}" rx="0.05" ry="0.045" fill="#3b3631" /></g>`);
      }
      break;
    }
    case 'grain': {
      for (let i = -3; i <= 3; i++) {
        const a = at(-0.7, i * 0.2);
        const b = at(0.7, i * 0.2 - 0.3);
        out.push(`<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" class="furrow" />`);
      }
      for (const [dx, dy] of [[-0.45, -0.45], [0.42, -0.5], [-0.62, 0.3], [0.6, 0.28]]) {
        const b = at(dx, dy);
        const stalks = [-0.06, -0.02, 0.02, 0.06]
          .map((o) => `<line x1="${f(b.x + o * 0.4)}" y1="${f(b.y)}" x2="${f(b.x + o)}" y2="${f(b.y - 0.24)}" /><ellipse cx="${f(b.x + o)}" cy="${f(b.y - 0.26)}" rx="0.018" ry="0.045" />`)
          .join('');
        out.push(`<g class="wheat">${stalks}<rect x="${f(b.x - 0.05)}" y="${f(b.y - 0.1)}" width="0.1" height="0.025" fill="#8a5d1d" /></g>`);
      }
      break;
    }
    case 'iron': {
      for (const [dx, dy, w, h] of [[-0.32, -0.25, 0.32, 0.5], [0.3, -0.32, 0.36, 0.6], [-0.62, 0.42, 0.22, 0.3], [0.62, 0.38, 0.24, 0.34]]) {
        const b = at(dx, dy);
        out.push(`<path d="M${P(b, -w, 0)} L${P(b, 0, -h)} L${P(b, w, 0)} Z" fill="#8a94a8" />`);
        out.push(`<path d="M${P(b, 0, -h)} L${P(b, w, 0)} L${P(b, w * 0.15, 0)} Z" fill="#5b6478" />`);
        out.push(`<path d="M${P(b, -w * 0.32, -h * 0.68)} L${P(b, 0, -h)} L${P(b, w * 0.32, -h * 0.68)} L${P(b, w * 0.1, -h * 0.6)} L${P(b, -w * 0.08, -h * 0.7)} Z" fill="#f4f6fb" />`);
      }
      break;
    }
    case 'wasteland': {
      for (const [dx, dy] of [[-0.3, -0.45], [0.35, -0.2], [-0.5, 0.35], [0.4, 0.55]]) {
        const b = at(dx, dy);
        out.push(`<path d="M${P(b, -0.3, 0)} Q${P(b, -0.1, -0.12)} ${P(b, 0.05, -0.03)} T${P(b, 0.3, -0.02)}" class="dune" />`);
      }
      const c = at(0.52, -0.42);
      out.push(`<g class="cactus"><rect x="${f(c.x - 0.03)}" y="${f(c.y - 0.26)}" width="0.06" height="0.26" rx="0.03" /><rect x="${f(c.x - 0.12)}" y="${f(c.y - 0.18)}" width="0.05" height="0.1" rx="0.025" /><rect x="${f(c.x + 0.07)}" y="${f(c.y - 0.22)}" width="0.05" height="0.1" rx="0.025" /><rect x="${f(c.x - 0.12)}" y="${f(c.y - 0.1)}" width="0.11" height="0.04" rx="0.02" /><rect x="${f(c.x + 0.02)}" y="${f(c.y - 0.14)}" width="0.1" height="0.04" rx="0.02" /></g>`);
      const r = at(-0.55, -0.1);
      out.push(`<ellipse cx="${f(r.x)}" cy="${f(r.y)}" rx="0.09" ry="0.05" fill="#a08a63" />`);
      break;
    }
    case 'gold': {
      for (const [dx, dy, w] of [[-0.4, -0.38, 0.3], [0.42, -0.3, 0.28], [-0.5, 0.42, 0.24], [0.5, 0.45, 0.22]]) {
        const b = at(dx, dy);
        out.push(`<path d="M${P(b, -w, 0)} L${P(b, -w * 0.4, -w * 0.8)} L${P(b, w * 0.3, -w * 0.9)} L${P(b, w, 0)} Z" fill="#5e4a2b" />`);
        out.push(`<circle cx="${f(b.x - w * 0.2)}" cy="${f(b.y - w * 0.35)}" r="0.05" class="nugget" /><circle cx="${f(b.x + w * 0.25)}" cy="${f(b.y - w * 0.2)}" r="0.04" class="nugget" />`);
      }
      for (const [dx, dy] of [[0.05, -0.62], [-0.7, -0.05], [0.7, 0]]) {
        const b = at(dx, dy);
        out.push(`<path d="M${P(b, 0, -0.09)} L${P(b, 0.02, -0.02)} L${P(b, 0.09, 0)} L${P(b, 0.02, 0.02)} L${P(b, 0, 0.09)} L${P(b, -0.02, 0.02)} L${P(b, -0.09, 0)} L${P(b, -0.02, -0.02)} Z" class="sparkle" />`);
      }
      break;
    }
  }
  return `<g class="art">${out.join('')}</g>`;
}

// ------------------------------------------------------------------ board

/** The area the board covers, as drawn with this look. */
export function boardBox(game: Game, look: BoardLook): { x: number; y: number; w: number; h: number } {
  const cells = [...game.board.hexes, ...game.board.sea];
  const xs = cells.map((c) => c.x);
  const ys = cells.map((c) => c.y * look.tilt);
  const minX = Math.min(...xs) - 1;
  const maxX = Math.max(...xs) + 1;
  const minY = Math.min(...ys) - look.tilt - 0.15;
  const maxY = Math.max(...ys) + look.tilt + look.depth + 0.1;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

const DEFS = `<defs>
  <linearGradient id="g-bandit-cloak" x1="0" y1="0" x2="1" y2="0.25"><stop offset="0" stop-color="#5d6479" /><stop offset="0.45" stop-color="#2e3240" /><stop offset="1" stop-color="#111217" /></linearGradient>
  <radialGradient id="g-bandit-hood" cx="32%" cy="28%" r="80%"><stop offset="0" stop-color="#6a7289" /><stop offset="0.55" stop-color="#2b2f3c" /><stop offset="1" stop-color="#101116" /></radialGradient>
  <radialGradient id="g-bandit-glow"><stop offset="0" stop-color="#ffc24a" stop-opacity="0.55" /><stop offset="1" stop-color="#ffc24a" stop-opacity="0" /></radialGradient>
  <linearGradient id="g-bandit-plinth" x1="0" x2="1"><stop offset="0" stop-color="#9a9eaa" /><stop offset="1" stop-color="#4a4e58" /></linearGradient>
  <radialGradient id="g-top" cx="38%" cy="22%" r="85%">
    <stop offset="0" stop-color="#ffffff" stop-opacity="0.34" /><stop offset="0.5" stop-color="#ffffff" stop-opacity="0" /><stop offset="1" stop-color="#000000" stop-opacity="0.22" />
  </radialGradient>
  <linearGradient id="g-ocean" x1="0" y1="0" x2="0.3" y2="1"><stop offset="0" stop-color="#1f6fa8" /><stop offset="1" stop-color="#0b3159" /></linearGradient>
  <radialGradient id="g-token" cx="38%" cy="30%" r="75%"><stop offset="0" stop-color="#fffdf5" /><stop offset="1" stop-color="#e4d2a8" /></radialGradient>
  <linearGradient id="g-stone" x1="0" x2="1"><stop offset="0" stop-color="#a9b1c2" /><stop offset="0.55" stop-color="#6c7487" /><stop offset="1" stop-color="#363c4b" /></linearGradient>
  <linearGradient id="g-sail" x1="0" x2="1"><stop offset="0" stop-color="#2c2c34" /><stop offset="1" stop-color="#0d0d12" /></linearGradient>
  <linearGradient id="g-robsail" x1="0" x2="1"><stop offset="0" stop-color="#ff6f5e" /><stop offset="1" stop-color="#a81e14" /></linearGradient>
</defs>`;

/** The board as an SVG string. `viewBox` overrides the full-board view (for zooming and panning). */
export function renderBoard(game: Game, hl: Highlight, look: BoardLook = LOOK_3D, viewBox?: string): string {
  const { hexes, vertices, edges, harbors, sea } = game.board;
  const pt = new Painter(game, look);
  const out: string[] = [];
  const rolled = game.dice && game.hasRolled ? game.dice[0] + game.dice[1] : null;
  const box = boardBox(game, look);
  const vb = viewBox ?? `${f(box.x)} ${f(box.y)} ${f(box.w)} ${f(box.h)}`;

  out.push(`<svg class="board${look.depth ? ' raised' : ''}" viewBox="${vb}" xmlns="http://www.w3.org/2000/svg">${DEFS}`);
  out.push(`<rect x="${f(box.x - 40)}" y="${f(box.y - 40)}" width="${f(box.w + 80)}" height="${f(box.h + 80)}" fill="url(#g-ocean)" class="ocean" />`);

  // Water: the ring around the island and open sea inside it, with a few waves.
  out.push('<g class="sea">');
  const water = [...sea, ...hexes.filter((h) => h.kind === 'sea')];
  for (const s of water) {
    out.push(`<polygon points="${Painter.poly(pt.corners(s.x, s.y, 0.98))}" class="sea-cell" />`);
    const m = pt.p(s.x, s.y);
    out.push(`<path d="M${f(m.x - 0.3)},${f(m.y)} q0.15,-0.08 0.3,0 t0.3,0" class="wave" />`);
  }
  out.push('</g>');

  // Sand around every piece of land.
  out.push('<g class="beach">');
  for (const h of hexes) if (h.kind !== 'sea') out.push(`<polygon points="${Painter.poly(pt.corners(h.x, h.y, 1.07))}" />`);
  out.push('</g>');

  // Land and cloud, back to front so nearer cliffs hide what is behind them.
  out.push('<g class="tiles">');
  for (const h of [...hexes].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (h.kind === 'fog') out.push(pt.fog(h));
    else if (h.kind === 'land' && h.terrain) {
      const hit = rolled !== null && rolled !== 7 && paysOn(h.number, rolled) && h.id !== game.storm;
      out.push(pt.tile(h, hit, h.id === game.storm));
    }
  }
  out.push('</g>');

  // Docks reach out from the shore into the water.
  out.push('<g class="harbors">');
  for (const h of harbors) out.push(pt.dock(h));
  out.push('</g>');

  if (game.maelstrom !== null) out.push(pt.maelstrom(hexes[game.maelstrom]));

  out.push('<g class="roads">');
  game.roads.forEach((owner, id) => owner !== null && out.push(pt.road(id, owner)));
  out.push('</g>');

  // Ships, buildings, guards and the robbers, nearest last.
  const things: Array<{ y: number; svg: string }> = [];
  game.ships.forEach((owner, id) => {
    if (owner === null) return;
    const e = edges[id];
    things.push({ y: (vertices[e.a].y + vertices[e.b].y) / 2, svg: pt.ship(id, owner) });
  });
  game.buildings.forEach((b, v) => {
    if (!b) return;
    const m = pt.p(vertices[v].x, vertices[v].y);
    const color = game.players[b.owner].color;
    const walled = game.palisades[v];
    const body = b.type === 'outpost' ? pt.outpost(m, color) : pt.stronghold(m, color);
    things.push({ y: vertices[v].y, svg: walled ? pt.palisade(m, false) + body + pt.palisade(m, true) : body });
  });
  game.guards.forEach((g, v) => {
    if (!g) return;
    const m = pt.p(vertices[v].x, vertices[v].y);
    things.push({ y: vertices[v].y, svg: pt.guard(m, game.players[g.owner].color, g.rank, g.active) });
  });
  const st = hexes[game.storm];
  things.push({ y: st.y + 0.3, svg: pt.robber(st) });
  if (game.maelstrom !== null) {
    const sr = hexes[game.maelstrom];
    things.push({ y: sr.y + 0.28, svg: pt.seaRobber(sr) });
  }
  if (game.peddler) {
    const ph = hexes[game.peddler.hex];
    things.push({ y: ph.y + 0.3, svg: pt.peddler(ph, game.players[game.peddler.owner].color, game.peddler.res) });
  }
  things.sort((a, b) => a.y - b.y);
  out.push(`<g class="pieces">${things.map((t) => t.svg).join('')}</g>`);

  // Clickable targets for the current action.
  out.push('<g class="targets">');
  if (hl.kind === 'hexes') {
    // A tile already picked (the first of two) stays marked, and a click on it takes it back.
    const sel = hl.sel ?? [];
    for (const id of [...hl.ids.filter((x) => !sel.includes(x)), ...sel]) {
      const sea = hexes[id].kind === 'sea' ? ' sea' : '';
      out.push(`<polygon points="${Painter.poly(pt.corners(hexes[id].x, hexes[id].y, 0.94))}" class="hex-target${sea}${sel.includes(id) ? ' sel' : ''}" data-hex="${id}" />`);
    }
  } else if (hl.kind === 'roads' || hl.kind === 'ships') {
    for (const id of hl.ids) {
      const a = pt.p(vertices[edges[id].a].x, vertices[edges[id].a].y);
      const b = pt.p(vertices[edges[id].b].x, vertices[edges[id].b].y);
      const coords = `x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}"`;
      out.push(`<g class="edge-target ${hl.kind === 'ships' ? 'sea' : ''}" data-edge="${id}"><line ${coords} class="edge-hit" /><line ${coords} class="edge-mark" /></g>`);
    }
  } else if (hl.kind === 'outposts' || hl.kind === 'strongholds' || hl.kind === 'corners') {
    const r = hl.kind === 'strongholds' ? 0.38 : hl.kind === 'corners' ? 0.26 : 0.18;
    const sel = hl.kind === 'corners' ? (hl.sel ?? []) : [];
    for (const id of [...hl.ids, ...sel.filter((x) => !hl.ids.includes(x))]) {
      const p = pt.p(vertices[id].x, vertices[id].y);
      out.push(`<ellipse cx="${f(p.x)}" cy="${f(p.y)}" rx="${r}" ry="${f(r * Math.max(0.8, look.tilt))}" class="vertex-target ${hl.kind}${sel.includes(id) ? ' sel' : ''}" data-vertex="${id}" />`);
    }
  }
  out.push('</g>');

  out.push('</svg>');
  return out.join('');
}
