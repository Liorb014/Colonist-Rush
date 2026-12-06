/**
 * Drawn art for development cards, halls, hall cards and goods. The drawings
 * live in one hidden SVG sprite, added to the page once; `art()` places one of
 * them with a tiny `<svg><use></svg>` tag.
 */
import type { CardType, Good, Hall, HallCard } from '../game/types';

export type ArtId = CardType | Hall | HallCard | Good | 'crown' | 'honor' | 'lock' | 'spark';

/** One drawing, 1em square unless a class or the parent's CSS sizes it. */
export const art = (id: ArtId, cls = ''): string =>
  `<svg class="art${cls ? ` ${cls}` : ''}" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><use href="#art-${id}"/></svg>`;

/** Adds the sprite to the page, once. */
export function ensureArt(): void {
  if (typeof document === 'undefined' || document.getElementById('art-sprite')) return;
  document.body.insertAdjacentHTML('afterbegin', sprite());
}

// ------------------------------------------------------------------ drawing kit

/** The outline every drawing shares. */
const INK = '#2a1a0c';
const GOLD = '#f2c33c';

const grad = (id: string, stops: [number, string][], x2 = 0, y2 = 1) =>
  `<linearGradient id="ag-${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`;

const GRADIENTS = [
  grad('gold', [[0, '#fff4b0'], [0.45, '#f4c542'], [1, '#b77417']]),
  grad('steel', [[0, '#f6f9fc'], [0.5, '#bcc8d6'], [1, '#6a7990']]),
  grad('iron', [[0, '#a3afc0'], [1, '#434c5d']]),
  grad('wood', [[0, '#dba46a'], [1, '#8b552a']]),
  grad('dark', [[0, '#a8693a'], [1, '#5a3317']]),
  grad('red', [[0, '#ff8a76'], [1, '#c0281d']]),
  grad('blue', [[0, '#86c6ff'], [1, '#2c5fbf']]),
  grad('green', [[0, '#93e08c'], [1, '#2c8a45']]),
  grad('leaf', [[0, '#5fc46a'], [1, '#1d6b35']]),
  grad('yellow', [[0, '#fff0a0'], [1, '#e2ab2c']]),
  grad('parch', [[0, '#fff8e2'], [1, '#e3c88f']]),
  grad('cloth', [[0, '#ffffff'], [0.6, '#efe4c9'], [1, '#c8b285']]),
  grad('canvas', [[0, '#f3e6c4'], [1, '#b99c64']]),
  grad('stone', [[0, '#e4ddd0'], [1, '#978c7a']]),
  grad('sea', [[0, '#6cc3f0'], [1, '#1f6fae']]),
  grad('fire', [[0, '#fff6a8'], [0.45, '#ffb72e'], [1, '#e2401b']]),
  grad('glass', [[0, '#f0fdff'], [1, '#a9dcec']]),
  grad('potion', [[0, '#b8f58c'], [1, '#3aa63c']]),
  grad('ink', [[0, '#4d5f9a'], [1, '#161c38']]),
  grad('brick', [[0, '#ee9467'], [1, '#a9482a']]),
  grad('burlap', [[0, '#ecd09b'], [1, '#a77b41']]),
  grad('night', [[0, '#4a5fa8'], [1, '#1c2556']]),
  // Cylinders: shaded across their length.
  grad('rollx', [[0, '#c4a46c'], [0.45, '#fff6dc'], [1, '#b8955c']], 1, 0),
  grad('rolly', [[0, '#fff6dc'], [0.55, '#e8d3a0'], [1, '#b8955c']]),
].join('');

const f1 = (n: number) => String(Math.round(n * 10) / 10);

/** A star with `n` points. */
function star(cx: number, cy: number, R: number, r = R * 0.45, n = 5): string {
  const pts: string[] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (Math.PI / n) * i - Math.PI / 2;
    const d = i % 2 ? r : R;
    pts.push(`${f1(cx + d * Math.cos(a))} ${f1(cy + d * Math.sin(a))}`);
  }
  return `M${pts.join(' L')}Z`;
}

const shadow = (cx: number, cy: number, rx: number, ry = 3.2) =>
  `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#000" opacity=".22" stroke="none"/>`;
/** A white shine line. */
const shine = (d: string, w = 2.2) => `<path d="${d}" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="${w}"/>`;
const twinkle = (cx: number, cy: number, r: number) => `<path d="${star(cx, cy, r, r * 0.3, 4)}" fill="#fff3a6" stroke-width="1"/>`;

function wheel(cx: number, cy: number, r: number): string {
  const spokes = [0, 45, 90, 135]
    .map((a) => {
      const x = Math.cos((a * Math.PI) / 180) * (r - 1.5);
      const y = Math.sin((a * Math.PI) / 180) * (r - 1.5);
      return `M${f1(cx - x)} ${f1(cy - y)} L${f1(cx + x)} ${f1(cy + y)}`;
    })
    .join(' ');
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#ag-dark)"/><circle cx="${cx}" cy="${cy}" r="${r - 2.4}" fill="#c98f55"/>
    <path d="${spokes}" stroke-width="1.4"/><circle cx="${cx}" cy="${cy}" r="2.3" fill="url(#ag-gold)" stroke-width="1.2"/>`;
}

/** A steel ingot seen from the front and a little above. */
function ingot(x: number, y: number): string {
  return `<path d="M${x} ${y + 13} L${x + 4} ${y + 4} H${x + 22} L${x + 26} ${y + 13} Z" fill="url(#ag-steel)"/>
    <path d="M${x + 4} ${y + 4} L${x + 8} ${y} H${x + 26} L${x + 22} ${y + 4} Z" fill="#eef3f8"/>
    <path d="M${x + 22} ${y + 4} L${x + 26} ${y} L${x + 30} ${y + 9} L${x + 26} ${y + 13} Z" fill="#7d8aa0"/>
    <path d="M${x + 6} ${y + 7} H${x + 17}" stroke="#fff" stroke-opacity=".8" stroke-width="1.4"/>`;
}

/** A stalk of wheat from its foot to the tip of its ear. */
function wheat(bx: number, by: number, tx: number, ty: number): string {
  const len = Math.hypot(tx - bx, ty - by);
  const ux = (tx - bx) / len;
  const uy = (ty - by) / len;
  const turn = (Math.atan2(uy, ux) * 180) / Math.PI - 90;
  let s = `<path d="M${f1(bx)} ${f1(by)} L${f1(tx - ux * 4)} ${f1(ty - uy * 4)}" stroke-width="3.4"/>
    <path d="M${f1(bx)} ${f1(by)} L${f1(tx - ux * 4)} ${f1(ty - uy * 4)}" stroke="#e6b93c" stroke-width="1.5"/>`;
  for (let i = 0; i < 4; i++) {
    const d = 3.4 + i * 3.3;
    const cx = tx - ux * d;
    const cy = ty - uy * d;
    for (const side of [-1, 1]) {
      const gx = cx - uy * 2 * side;
      const gy = cy + ux * 2 * side;
      s += `<ellipse cx="${f1(gx)}" cy="${f1(gy)}" rx="1.7" ry="3" transform="rotate(${f1(turn + 22 * side)} ${f1(gx)} ${f1(gy)})" fill="url(#ag-yellow)" stroke-width="1"/>`;
    }
  }
  return `${s}<ellipse cx="${f1(tx)}" cy="${f1(ty)}" rx="1.7" ry="3.2" transform="rotate(${f1(turn)} ${f1(tx)} ${f1(ty)})" fill="url(#ag-yellow)" stroke-width="1"/>`;
}

/** A sword pointing down from its crossguard at the origin. */
const SWORD = `<path d="M-3 2 V38 L0 45 L3 38 V2 Z" fill="url(#ag-steel)"/>
  <path d="M0 5 V37" stroke="#fff" stroke-opacity=".75" stroke-width="1.2"/>
  <rect x="-10" y="-2.5" width="20" height="5" rx="2.5" fill="url(#ag-gold)"/>
  <rect x="-2.5" y="-11" width="5" height="9" rx="1" fill="url(#ag-dark)"/>
  <circle cx="0" cy="-13" r="3.2" fill="url(#ag-gold)"/>`;

// ------------------------------------------------------------------ drawings

const DRAWINGS: Record<ArtId, string> = {
  // Development cards
  scout: `${shadow(32, 58, 18)}
    <g transform="translate(14 16) rotate(-42)">${SWORD}</g>
    <g transform="translate(50 16) rotate(42)">${SWORD}</g>
    <path d="M32 20 C38.5 20 43.5 21.2 46 22.5 V33 C46 43.5 40 50.5 32 54.5 C24 50.5 18 43.5 18 33 V22.5 C20.5 21.2 25.5 20 32 20 Z" fill="url(#ag-gold)"/>
    <path d="M32 23.5 C37 23.5 40.8 24.4 42.6 25.2 V33 C42.6 41.6 37.8 47.3 32 50.6 C26.2 47.3 21.4 41.6 21.4 33 V25.2 C23.2 24.4 27 23.5 32 23.5 Z" fill="url(#ag-blue)" stroke-width="1.3"/>
    <path d="${star(32, 35.5, 7.5)}" fill="url(#ag-gold)" stroke-width="1.3"/>
    ${shine('M24.5 28 C24.5 35 25.5 40 28.5 44', 1.8)}`,

  windfall: `${shadow(32, 58, 20)}
    <g transform="rotate(-13 22 52)">
      <rect x="9" y="14" width="26" height="36" rx="4" fill="url(#ag-parch)"/>
      <rect x="12.5" y="17.5" width="19" height="29" rx="2.5" fill="url(#ag-green)" stroke-width="1.2"/>
      <path d="M22 21 L28.5 31 H25.5 L30 39 H14 L18.5 31 H15.5 Z" fill="url(#ag-leaf)" stroke-width="1.3"/>
      <rect x="20.6" y="39" width="2.8" height="4.5" fill="#6b3f1d" stroke-width="1.1"/>
    </g>
    <g transform="rotate(13 42 52)">
      <rect x="29" y="12" width="26" height="36" rx="4" fill="url(#ag-parch)"/>
      <rect x="32.5" y="15.5" width="19" height="29" rx="2.5" fill="url(#ag-yellow)" stroke-width="1.2"/>
      ${wheat(42, 42, 42, 19)}
    </g>
    ${twinkle(53, 9, 4.5)}${twinkle(9, 11, 3.2)}`,

  trailblazer: `${shadow(32, 58, 22)}
    <path d="M7 57 C12 46 52 46 57 57 Z" fill="url(#ag-green)"/>
    <path d="M31 57 C31 53 27 51.5 21 50.5 M33 57 C33 53 37 51.5 43 50.5" fill="none" stroke="#f0dba6" stroke-width="2.6"/>
    <rect x="29" y="12" width="6" height="43" rx="1.5" fill="url(#ag-dark)"/>
    <path d="M20 15 H45 L51 21 L45 27 H20 Z" fill="url(#ag-wood)"/>
    <path d="M44 31 H19 L13 37 L19 43 H44 Z" fill="url(#ag-wood)"/>
    <path d="M23 19 H41 M23 23 H37 M41 35 H23 M41 39 H27" stroke="#7a4a22" stroke-opacity=".55" stroke-width="1.1"/>
    <circle cx="32" cy="21" r="1.3" fill="${INK}" stroke="none"/><circle cx="32" cy="37" r="1.3" fill="${INK}" stroke="none"/>
    <path d="M26.5 12.5 L32 6.5 L37.5 12.5 Z" fill="url(#ag-red)"/>`,

  embargo: `${shadow(32, 57, 24)}
    <path d="M10 30 H54 V52 Q54 54 52 54 H12 Q10 54 10 52 Z" fill="url(#ag-wood)"/>
    <path d="M10 30 V25 C10 14 54 14 54 25 V30 Z" fill="url(#ag-dark)"/>
    <path d="M10 42 H54" stroke-opacity=".4" stroke-width="1.1"/>
    <path d="M17 19 L22 17.8 V54 H17 Z M42 17.8 L47 19 V54 H42 Z" fill="url(#ag-gold)" stroke-width="1.6"/>
    <path d="M10 30 H54" stroke-width="2"/>
    <path d="M27 26 H37 V36 C37 38 35 39.2 32 40 C29 39.2 27 38 27 36 Z" fill="url(#ag-gold)" stroke-width="1.6"/>
    <circle cx="32" cy="31" r="1.8" fill="${INK}" stroke="none"/><path d="M32 32 V35.5" stroke-width="1.8"/>
    <ellipse cx="13" cy="55" rx="7" ry="3" fill="url(#ag-gold)" stroke-width="1.4"/>
    <ellipse cx="52" cy="55.5" rx="6" ry="2.6" fill="url(#ag-gold)" stroke-width="1.4"/>
    <circle cx="51" cy="47" r="5" fill="url(#ag-gold)" stroke-width="1.4"/>
    ${twinkle(55, 11, 4.5)}${twinkle(9, 13, 3)}`,

  landmark: `${shadow(32, 58, 16)}
    <path d="M19 17 H11 C9 17 8 20 9 23 C10.5 27.5 15 30 20 30 M45 17 H53 C55 17 56 20 55 23 C53.5 27.5 49 30 44 30" fill="none" stroke-width="6"/>
    <path d="M19 17 H11 C9 17 8 20 9 23 C10.5 27.5 15 30 20 30 M45 17 H53 C55 17 56 20 55 23 C53.5 27.5 49 30 44 30" fill="none" stroke="${GOLD}" stroke-width="2.8"/>
    <path d="M17 11 H47 V22 C47 32 40.5 39 32 39 C23.5 39 17 32 17 22 Z" fill="url(#ag-gold)"/>
    <rect x="15" y="8.5" width="34" height="5" rx="2.5" fill="url(#ag-gold)"/>
    <path d="M28.5 38.5 H35.5 L34 45 H30 Z" fill="url(#ag-gold)"/>
    <rect x="26.5" y="44" width="11" height="4" rx="2" fill="url(#ag-gold)"/>
    <path d="M21 48 H43 L46 56 H18 Z" fill="url(#ag-dark)"/>
    <rect x="27" y="50.3" width="10" height="3.6" rx="1" fill="url(#ag-gold)" stroke-width="1"/>
    <path d="${star(32, 24.5, 7)}" fill="#fff3b8" stroke-width="1.3"/>
    ${shine('M21 15 C20.5 23 22 29 25.5 33.5')}`,

  // Halls
  harbor: `${shadow(32, 58, 24)}
    <path d="M32 44 V4" stroke-width="2.6"/>
    <path d="M32 4 L42.5 6.5 L32 9 Z" fill="url(#ag-red)" stroke-width="1.4"/>
    <path d="M33.5 11 C42 13 47 22 45 37 H33.5 Z" fill="url(#ag-cloth)"/>
    <path d="M30.5 15 C23 18 18 28 20 37 H30.5 Z" fill="url(#ag-cloth)"/>
    <path d="M39 13 C42 20 42.5 28 40.5 37 M25 18.5 C23 24 23 31 24.5 37" fill="none" stroke-opacity=".35" stroke-width="1.1"/>
    <path d="M8 38 H56 C54 46 50 51 44 52 H20 C14 51 10 46 8 38 Z" fill="url(#ag-wood)"/>
    <path d="M10.2 42.5 H53.8" stroke="${GOLD}" stroke-width="2.4"/>
    <circle cx="20" cy="47" r="1.6" fill="${INK}" stroke="none"/><circle cx="32" cy="47.5" r="1.6" fill="${INK}" stroke="none"/><circle cx="44" cy="47" r="1.6" fill="${INK}" stroke="none"/>
    <path d="M4 53 C9 49.5 13 49.5 18 53 C23 56.5 27 56.5 32 53 C37 49.5 41 49.5 46 53 C51 56.5 55 56.5 60 53 V58 C55 60.5 9 60.5 4 58 Z" fill="url(#ag-sea)"/>
    ${shine('M7 52.5 C11 50.5 14 50.5 17 52.5 M37 52.5 C40 50.5 43 50.5 46 52.5', 1.4)}`,

  watch: `${shadow(32, 58, 16)}
    <path d="M32 11 V2" stroke-width="2"/>
    <path d="M32 2.5 L44 5.5 L32 8.5 Z" fill="url(#ag-blue)" stroke-width="1.4"/>
    <path d="M20 23 H44 L42.5 55 H21.5 Z" fill="url(#ag-stone)"/>
    <path d="M15 11 H21 V15 H27 V11 H37 V15 H43 V11 H49 V22 C49 24 47 25 45 25 H19 C17 25 15 24 15 22 Z" fill="url(#ag-stone)"/>
    <path d="M21.3 34 H42.7 M21.6 44.5 H42.4 M28 25 V34 M37 34 V44.5 M25 44.5 V55 M39 44.5 V55" stroke="#6d6354" stroke-opacity=".6" stroke-width="1"/>
    <path d="M29 40 V32 C29 29.5 35 29.5 35 32 V40 Z" fill="#ffd45e"/>
    <path d="M27 55 V49 C27 45 37 45 37 49 V55 Z" fill="url(#ag-dark)"/>
    ${shine('M23 27 L22.5 52', 1.8)}`,

  lore: `${shadow(32, 57, 25)}
    <path d="M5 21 C14 17 24 17 32 21 C40 17 50 17 59 21 V51 C50 47 40 47 32 51 C24 47 14 47 5 51 Z" fill="url(#ag-green)"/>
    <path d="M8.5 19 C16 15 25 15 31 19 V47 C25 43 16 43 8.5 47 Z" fill="url(#ag-parch)"/>
    <path d="M33 19 C39 15 48 15 55.5 19 V47 C48 43 39 43 33 47 Z" fill="url(#ag-parch)"/>
    <path d="M12.5 24 C17 22 23 22 27.5 24 M12.5 29 C17 27 23 27 27.5 29 M12.5 34 C17 32 23 32 27.5 34 M12.5 39 C16 37.5 20 37.5 23 38.5 M36.5 24 C41 22 47 22 51.5 24 M36.5 29 C41 27 47 27 51.5 29 M36.5 34 C40 32.5 44 32.5 47 33.5" fill="none" stroke="#9d8450" stroke-width="1.2"/>
    <path d="M44 44.2 V58 L46.5 55.5 L49 58 V43.6" fill="url(#ag-red)" stroke-width="1.4"/>
    <path d="${star(32, 9, 5.5)}" fill="url(#ag-gold)" stroke-width="1.2"/>
    ${twinkle(19, 8, 2.6)}${twinkle(45, 7, 2.6)}`,

  // Goods
  cloth: `${shadow(32, 57, 26)}
    <rect x="7" y="42" width="50" height="13" rx="6.5" fill="url(#ag-cloth)"/>
    <rect x="9.5" y="30.5" width="45" height="13" rx="6.5" fill="url(#ag-canvas)"/>
    <rect x="12" y="19" width="40" height="13" rx="6.5" fill="url(#ag-cloth)"/>
    <path d="M13 51.5 H51 M15.5 40 H48.5 M18 28.5 H46" fill="none" stroke-opacity=".35" stroke-width="1.1"/>
    <path d="M14 46 H23 M41 46 H50 M17 23.5 H24 M40 23.5 H47" fill="none" stroke="#b49a66" stroke-dasharray="2 2" stroke-width="1"/>
    <rect x="29.5" y="18.5" width="5" height="37" rx="1" fill="url(#ag-red)" stroke-width="1.4"/>
    <path d="M32 19 C27 10 19 12 22.5 18.5 C24.5 21.5 29 20.5 32 19 C35 20.5 39.5 21.5 41.5 18.5 C45 12 37 10 32 19 Z" fill="url(#ag-red)" stroke-width="1.5"/>
    <circle cx="32" cy="19" r="2.2" fill="#a51f16" stroke-width="1.2"/>
    ${shine('M10.5 46 C10 48.5 10.5 51 12 52.5 M13 34.5 C12.6 37 13 39.5 14.5 41', 1.5)}`,

  steel: `${shadow(32, 55, 26)}${ingot(3, 37)}${ingot(29, 37)}${ingot(16, 25)}`,

  charts: `${shadow(32, 57, 24)}
    <path d="M14 15 H50 V49 H14 Z" fill="url(#ag-parch)"/>
    <path d="M18 24 C21 19 28 20 29 25 C30.5 29 26.5 33 22 31.5 C18 30.5 16 27.5 18 24 Z" fill="#8fd07a" stroke-width="1.3"/>
    <path d="M35 38 C37 34.5 44 34.5 45.5 38 C46.5 41.5 42.5 44.5 38.5 43.5 C36 42.8 34 40.5 35 38 Z" fill="#8fd07a" stroke-width="1.3"/>
    <path d="M26 28.5 C31 31 33 35 38.5 38" fill="none" stroke="#8a5a2b" stroke-width="1.6" stroke-dasharray="2.2 2.4"/>
    <path d="M37.5 36 L42.5 41 M42.5 36 L37.5 41" stroke="#c3261c" stroke-width="2.4"/>
    <path d="${star(42, 22, 5, 1.5, 4)}" fill="#c3261c" stroke-width="1"/>
    <rect x="7" y="12" width="9" height="40" rx="4.5" fill="url(#ag-rollx)"/>
    <rect x="48" y="12" width="9" height="40" rx="4.5" fill="url(#ag-rollx)"/>`,

  // Harbor Hall cards
  caravan: `${shadow(32, 57, 25)}
    <path d="M9 40 L2.5 44" stroke-width="2.6"/>
    <path d="M13 34 V25 C13 12 51 12 51 25 V34 Z" fill="url(#ag-cloth)"/>
    <path d="M22.5 33.5 C21.5 26 21.5 20 22.5 16.6 M32 33.5 V14.6 M41.5 33.5 C42.5 26 42.5 20 41.5 16.6" fill="none" stroke-opacity=".45" stroke-width="1.2"/>
    <path d="M9 33 H55 V42 H9 Z" fill="url(#ag-wood)"/>
    <path d="M9 37.5 H55" stroke-opacity=".4" stroke-width="1"/>
    ${wheel(19, 46, 7.5)}${wheel(45, 46, 7.5)}
    ${shine('M17 30 C16.5 24 18 19 21 16.5', 1.8)}`,

  tribute: `${shadow(31, 57, 24)}
    <path d="M23 24 C13 31 10 41 13.5 48.5 C17 55.5 41 55.5 44.5 48.5 C48 41 45 31 35 24 Z" fill="url(#ag-burlap)"/>
    <path d="M24 23.5 L19 13 L26 16.5 L29 10 L32 16 L37 11 L36 17.5 L41 15 L34.5 23.5 Z" fill="url(#ag-burlap)"/>
    <path d="M22.5 23.5 C26 25.8 32 25.8 35.8 23.5" fill="none" stroke="#c0281d" stroke-width="3.2"/>
    <circle cx="29" cy="40" r="7.5" fill="url(#ag-gold)"/><circle cx="29" cy="40" r="4.5" fill="none" stroke-width="1.1"/>
    <ellipse cx="51" cy="54" rx="8" ry="3.2" fill="url(#ag-gold)" stroke-width="1.4"/>
    <ellipse cx="51" cy="50.5" rx="8" ry="3.2" fill="url(#ag-gold)" stroke-width="1.4"/>
    <ellipse cx="51" cy="47" rx="8" ry="3.2" fill="url(#ag-gold)" stroke-width="1.4"/>
    <ellipse cx="52" cy="35" rx="4" ry="5.2" transform="rotate(20 52 35)" fill="url(#ag-gold)" stroke-width="1.4"/>
    ${shine('M17 37 C16 42 17 46 19.5 49', 1.8)}`,

  dues: `${shadow(31, 57, 20)}
    <path d="M10 19 H40 L52 32 L40 45 H10 C8.5 45 7.5 44 7.5 42.5 V21.5 C7.5 20 8.5 19 10 19 Z" fill="url(#ag-parch)"/>
    <circle cx="44.5" cy="32" r="2.6" fill="#fff" stroke-width="1.4"/>
    <path d="M44.5 32 C52 26 58 22 57 12" fill="none" stroke="#c0281d" stroke-width="2"/>
    <circle cx="25" cy="23.5" r="2.4" fill="none" stroke-width="1.9"/>
    <path d="M25 26 V42 M20 29.5 H30 M16.5 35 C17 41 22 42.5 25 42.5 C28 42.5 33 41 33.5 35 M14.5 37.5 L16.5 34 L19.5 36.5 M35.5 37.5 L33.5 34 L30.5 36.5" fill="none" stroke-width="2.4"/>
    <circle cx="50" cy="50" r="6.5" fill="url(#ag-gold)" stroke-width="1.5"/><circle cx="50" cy="50" r="3.8" fill="none" stroke-width="1"/>`,

  bazaar: `${shadow(32, 58, 26)}
    <rect x="10" y="22" width="3.5" height="34" fill="url(#ag-dark)"/>
    <rect x="50.5" y="22" width="3.5" height="34" fill="url(#ag-dark)"/>
    <path d="M5 21 L13 8 H51 L59 21 Z" fill="#fff4dc"/>
    <path d="M13 8 H19.3 L14 21 H5 Z M25.7 8 H32 V21 H23 Z M38.3 8 H44.7 L50 21 H41 Z" fill="url(#ag-red)" stroke-width="1.2"/>
    <path d="M5 21 L13 8 H51 L59 21 Z" fill="none"/>
    <path d="M5 21 H59 V23.5 C59 27.5 50 27.5 50 23.5 C50 27.5 41 27.5 41 23.5 C41 27.5 32 27.5 32 23.5 C32 27.5 23 27.5 23 23.5 C23 27.5 14 27.5 14 23.5 C14 27.5 5 27.5 5 23.5 Z" fill="url(#ag-red)"/>
    <path d="M20 41 C16 37 16.5 31 20 29.5 V27 H25 V29.5 C28.5 31 29 37 25 41 Z" fill="url(#ag-brick)"/>
    <path d="M33 41 C29.5 41 28 38 28.5 35.5 C29 33 31 32 33 32 H40 C42 32 44 33 44.5 35.5 C45 38 43.5 41 40 41 Z" fill="url(#ag-blue)"/>
    <path d="M30 36 H43" stroke="${GOLD}" stroke-width="1.6"/>
    <rect x="8" y="41" width="48" height="14" rx="1.5" fill="url(#ag-wood)"/>
    <path d="M8 46.5 H56" stroke-opacity=".4" stroke-width="1"/>`,

  charter: `${shadow(32, 59, 18)}
    <path d="M16 12 H48 V50 H16 Z" fill="url(#ag-parch)"/>
    <path d="M21 20 H43 M21 25 H43 M21 30 H43 M21 35 H33" stroke="#9d8450" stroke-width="1.3"/>
    <rect x="12" y="7" width="40" height="8" rx="4" fill="url(#ag-rolly)"/>
    <rect x="12" y="47" width="40" height="8" rx="4" fill="url(#ag-rolly)"/>
    <path d="M37.5 44 L34 61 L37.6 58.4 L40.6 61 L42.5 45 Z M44 44 L46.5 60.5 L49 57.8 L52.3 59.8 L48 43 Z" fill="url(#ag-red)" stroke-width="1.4"/>
    <circle cx="42" cy="41" r="8" fill="url(#ag-gold)"/>
    <path d="${star(42, 41, 4.6)}" fill="#fff3b8" stroke-width="1"/>`,

  // Watch Hall cards
  rally: `${shadow(30, 57, 22)}
    <path d="M14 26 C15 44 32 50 41 42" fill="none" stroke-width="4.4"/>
    <path d="M14 26 C15 44 32 50 41 42" fill="none" stroke="#3d7ad6" stroke-width="2.2"/>
    <path d="M6 18.5 C20 17 36 22 46 33 L40.5 40 C32 30 19 25 6 24.5 Z" fill="url(#ag-gold)"/>
    <ellipse cx="45" cy="38" rx="5.5" ry="11" transform="rotate(38 45 38)" fill="url(#ag-gold)"/>
    <ellipse cx="46" cy="38.6" rx="3.2" ry="7.5" transform="rotate(38 46 38.6)" fill="#8f5510" stroke-width="1.2"/>
    <path d="M17 18.3 V24.8 M28.5 20.6 L26.6 27.4" stroke-width="2.2"/>
    <rect x="2.5" y="18" width="5" height="7" rx="1.5" fill="url(#ag-steel)" stroke-width="1.5"/>
    <path d="M12 26 L9 34 H15 Z" fill="#3d7ad6" stroke-width="1.3"/>
    ${shine('M10 20 C20 19.5 30 22.5 38 28', 1.6)}`,

  muster: `${shadow(32, 57, 24)}
    <path d="M31 15 C27 6 33 1 42 3 C47 4 50 8 50 12.5 C46 9 41 9 37 12 C35 13.5 34 14.5 33.5 16 Z" fill="url(#ag-red)"/>
    <path d="M14 39 C14 24 22 15 32 15 C42 15 50 24 50 39 Z" fill="url(#ag-steel)"/>
    <path d="M14.3 35 C24 32.5 40 32.5 49.7 35 V39.5 H14.3 Z" fill="url(#ag-gold)" stroke-width="1.6"/>
    <path d="M5 41 C14 36 50 36 59 41 C51 46.5 13 46.5 5 41 Z" fill="url(#ag-steel)"/>
    <circle cx="21" cy="37" r="1.2" fill="${INK}" stroke="none"/><circle cx="32" cy="35.8" r="1.2" fill="${INK}" stroke="none"/><circle cx="43" cy="37" r="1.2" fill="${INK}" stroke="none"/>
    ${shine('M20 31 C20 25 24 20 29 18.5')}`,

  drill: `${shadow(32, 58, 16)}
    <path d="M32 6 L50 12 V30 C50 43 42 51 32 57 C22 51 14 43 14 30 V12 Z" fill="url(#ag-blue)"/>
    <path d="M32 9.6 L46.6 14.6 V30 C46.6 41 40 47.8 32 52.8 C24 47.8 17.4 41 17.4 30 V14.6 Z" fill="none" stroke="${GOLD}" stroke-width="1.6"/>
    ${[15, 24, 33].map((y) => `<path d="M21 ${y + 8} L32 ${y} L43 ${y + 8} V${y + 13} L32 ${y + 5} L21 ${y + 13} Z" fill="url(#ag-gold)" stroke-width="1.6"/>`).join('')}`,

  signal: `${shadow(32, 59, 17)}
    <path d="M24 46 L17 58 M40 46 L47 58 M32 48 V58" stroke-width="3.4"/>
    <path d="M24 46 L17 58 M40 46 L47 58 M32 48 V58" stroke="#7a5432" stroke-width="1.5"/>
    <path d="M32 4 C35 12 45 15 44.5 27 C44 35 38.5 40 32 40 C25.5 40 20 35 19.5 28 C19 21 24.5 18 25 12 C29 16 29.5 20 31.5 21 C34 16 30 10 32 4 Z" fill="url(#ag-fire)"/>
    <path d="M32 18 C34 24 39 26 38.5 32 C38 36 35 38.5 32 38.5 C29 38.5 26 36 25.8 32.5 C25.6 29 28.5 27.5 29 24.5 C31 27 31.5 28 32.5 28.5 C33.5 25 31.5 21.5 32 18 Z" fill="#fff3a0" stroke="none"/>
    <path d="M13 35 H51 C51 43.5 43 48.5 32 48.5 C21 48.5 13 43.5 13 35 Z" fill="url(#ag-iron)"/>
    <rect x="11" y="33" width="42" height="4" rx="2" fill="url(#ag-iron)"/>
    <circle cx="16" cy="15" r="1.7" fill="#ffc94a" stroke="none"/><circle cx="48" cy="10" r="1.4" fill="#ffc94a" stroke="none"/><circle cx="51" cy="21" r="1.1" fill="#ffc94a" stroke="none"/>`,

  banner: `${shadow(32, 59, 12)}
    <rect x="30" y="4" width="4" height="54" rx="1.5" fill="url(#ag-dark)"/>
    <rect x="12" y="10" width="40" height="4" rx="2" fill="url(#ag-dark)"/>
    <circle cx="12" cy="12" r="2.4" fill="url(#ag-gold)" stroke-width="1.3"/><circle cx="52" cy="12" r="2.4" fill="url(#ag-gold)" stroke-width="1.3"/>
    <path d="M15 13.5 H49 V48 L32 40 L15 48 Z" fill="url(#ag-red)"/>
    <path d="M18.5 17 H45.5 V42.5 L32 36 L18.5 42.5 Z" fill="none" stroke="${GOLD}" stroke-width="1.4"/>
    <path d="${star(32, 26, 7.5)}" fill="url(#ag-gold)" stroke-width="1.3"/>
    <circle cx="32" cy="5" r="3.4" fill="url(#ag-gold)"/>`,

  // Lore Hall cards
  assay: `${shadow(32, 58, 18)}
    <path d="M27 9 H37 V22 L50 46 C52 50 50 54.5 46 54.5 H18 C14 54.5 12 50 14 46 L27 22 Z" fill="url(#ag-glass)"/>
    <path d="M19.4 36 H44.6 L50 46 C52 50 50 54.5 46 54.5 H18 C14 54.5 12 50 14 46 Z" fill="url(#ag-potion)"/>
    <path d="M27 9 H37 V22 L50 46 C52 50 50 54.5 46 54.5 H18 C14 54.5 12 50 14 46 L27 22 Z" fill="none"/>
    <rect x="25" y="6" width="14" height="4.5" rx="2" fill="url(#ag-glass)"/>
    <circle cx="27" cy="45" r="2.4" fill="#e9ffd6" stroke="none"/><circle cx="36" cy="48.5" r="1.6" fill="#e9ffd6" stroke="none"/><circle cx="33" cy="41" r="1.2" fill="#e9ffd6" stroke="none"/>
    <circle cx="38" cy="2.6" r="1.7" fill="#c6f7a6" stroke-width="1"/><circle cx="43" cy="7" r="1.2" fill="#c6f7a6" stroke-width="1"/>
    ${shine('M30 12.5 V22.5 L22 38', 2)}`,

  harvest: `${shadow(32, 58, 16)}
    ${[
      [12, 16],
      [20.5, 9.5],
      [32, 6.5],
      [43.5, 9.5],
      [52, 16],
    ]
      .map(([x, y]) => wheat(32 + (32 - x) * 0.42, 40 + (40 - y) * 0.42, x, y))
      .join('')}
    <path d="M23.5 37.5 C28 40 36 40 40.5 37.5 V42.5 C36 45 28 45 23.5 42.5 Z" fill="url(#ag-red)" stroke-width="1.6"/>`,

  scholar: `${shadow(31, 57, 16)}
    <path d="M30 34 C35 22 44 11 56 4 C54 15 46 26 35.5 33 Z" fill="url(#ag-cloth)"/>
    <path d="M31.5 34.5 L53 7.5" fill="none" stroke-width="1.2"/>
    <path d="M38.5 25 L44 26 M42 20.5 L47.5 21.5 M45.5 16 L50.5 17" fill="none" stroke-opacity=".5" stroke-width="1"/>
    <rect x="25" y="29" width="12" height="6.5" rx="1.5" fill="url(#ag-ink)"/>
    <path d="M18 40 C18 36 23 34.5 31 34.5 C39 34.5 44 36 44 40 V50 C44 54 39 56 31 56 C23 56 18 54 18 50 Z" fill="url(#ag-ink)"/>
    <rect x="23" y="42" width="16" height="8" rx="1" fill="url(#ag-parch)" stroke-width="1.2"/>
    ${shine('M21.5 41 V50', 1.8)}`,

  masonry: `${shadow(32, 58, 26)}
    ${[
      [8, 32, 16],
      [24, 32, 16],
      [40, 32, 16],
      [8, 40, 8],
      [16, 40, 16],
      [32, 40, 16],
      [48, 40, 8],
      [8, 48, 16],
      [24, 48, 16],
      [40, 48, 16],
    ]
      .map(([x, y, w]) => `<rect x="${x}" y="${y}" width="${w}" height="8" rx="1" fill="url(#ag-brick)" stroke-width="1.5"/>`)
      .join('')}
    <g transform="rotate(-35 33 18)">
      <rect x="30.5" y="12" width="5" height="22" rx="1.5" fill="url(#ag-wood)"/>
      <path d="M21 5 H45 C46.5 5 47 6 47 7.5 V11.5 C47 13 46.5 14 45 14 H21 L18 9.5 Z" fill="url(#ag-steel)"/>
    </g>`,

  observatory: `${shadow(32, 58, 22)}
    <path d="M14 36 H50 V55 H14 Z" fill="url(#ag-stone)"/>
    <path d="M12 37 C12 15 52 15 52 37 Z" fill="url(#ag-steel)"/>
    <path d="M30 20.7 H34.5 L35.6 37 H28.8 Z" fill="url(#ag-night)"/>
    <path d="M30.5 30 L42.5 12 L46.5 14.6 L34.5 32.6 Z" fill="url(#ag-gold)"/>
    <path d="M42.5 12 L46.5 14.6" stroke-width="3.4"/>
    <path d="M27.5 55 V47 C27.5 43 36.5 43 36.5 47 V55 Z" fill="url(#ag-dark)"/>
    ${shine('M17 34 C17 27 20 23 24 21.5', 1.8)}
    <path d="${star(53, 9, 4.5)}" fill="url(#ag-gold)" stroke-width="1.1"/>
    ${twinkle(11, 12, 3)}${twinkle(22, 6, 2.2)}`,

  // Badges
  crown: `${shadow(32, 57, 22)}
    <path d="M9 21 L20 33 L32 13 L44 33 L55 21 L51 47 H13 Z" fill="url(#ag-gold)"/>
    <rect x="11" y="44" width="42" height="9" rx="2.5" fill="url(#ag-gold)"/>
    <circle cx="21" cy="48.5" r="2.4" fill="url(#ag-red)" stroke-width="1.2"/>
    <rect x="29.2" y="45.7" width="5.6" height="5.6" rx="1" transform="rotate(45 32 48.5)" fill="url(#ag-blue)" stroke-width="1.2"/>
    <circle cx="43" cy="48.5" r="2.4" fill="url(#ag-green)" stroke-width="1.2"/>
    <path d="M32 26 L36 32 L32 38 L28 32 Z" fill="url(#ag-red)" stroke-width="1.2"/>
    <circle cx="9" cy="20" r="3" fill="url(#ag-gold)"/><circle cx="32" cy="12" r="3.2" fill="url(#ag-gold)"/><circle cx="55" cy="20" r="3" fill="url(#ag-gold)"/>
    ${shine('M15 41 L13.5 28', 2)}`,

  honor: `<path d="M22 4 H30 L36 30 H28 Z" fill="url(#ag-blue)"/><path d="M42 4 H34 L28 30 H36 Z" fill="url(#ag-red)"/>
    <circle cx="32" cy="41" r="16" fill="url(#ag-gold)"/><circle cx="32" cy="41" r="11.5" fill="none" stroke-width="1.2"/>
    <path d="${star(32, 41, 8)}" fill="#fff3b8" stroke-width="1.2"/>`,

  lock: `<path d="M21 30 V22 C21 9 43 9 43 22 V30" fill="none" stroke-width="8"/>
    <path d="M21 30 V22 C21 9 43 9 43 22 V30" fill="none" stroke="#c4ceda" stroke-width="4.4"/>
    <rect x="13" y="28" width="38" height="28" rx="5" fill="url(#ag-gold)"/>
    <circle cx="32" cy="39" r="3.6" fill="${INK}" stroke="none"/><path d="M30.4 40.5 H33.6 L34.8 48.5 H29.2 Z" fill="${INK}" stroke="none"/>`,

  spark: `<path d="${star(32, 32, 28, 12)}" fill="url(#ag-gold)" stroke-width="2.6"/>
    <path d="${star(32, 32, 14, 6)}" fill="#fff6c4" stroke="none"/>`,
};

function sprite(): string {
  const symbols = (Object.keys(DRAWINGS) as ArtId[])
    .map(
      (id) =>
        `<symbol id="art-${id}" viewBox="0 0 64 64"><g stroke="${INK}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">${DRAWINGS[id]}</g></symbol>`,
    )
    .join('');
  // Hidden by size, not by display: none, which would switch off the gradients.
  return `<svg id="art-sprite" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden"><defs>${GRADIENTS}</defs>${symbols}</svg>`;
}

/** Every drawing, for checks. */
export const ART_IDS = Object.keys(DRAWINGS) as ArtId[];
