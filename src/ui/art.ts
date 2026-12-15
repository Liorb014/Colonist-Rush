/**
 * Drawn art for resources, building pieces, development cards, halls, hall
 * cards and goods. The drawings live in one hidden SVG sprite, added to the
 * page once; `art()` places one of them with a tiny `<svg><use></svg>` tag.
 */
import type { BuildKind, CardType, Good, Hall, HallCard, MapId, Resource } from '../game/types';

/** Icons for actions, badges, screens and map tiles. */
const ICONS = [
  'chase', 'trade', 'halls', 'dice', 'anchor', 'hand', 'crown', 'honor', 'lock', 'spark',
  'rush', 'bot', 'pencil', 'island', 'isles', 'fog', 'raiders', 'maelstrom', 'gear', 'gold', 'flag',
  'storm', 'timer', 'bank', 'gift', 'dagger', 'skull', 'crate', 'stats', 'cardplay',
  'hallcard', 'up', 'thief', 'chat', 'book', 'key', 'sea', 'desert', 'hex', 'number',
  'eraser', 'palette', 'sound', 'music', 'copy', 'share', 'undo', 'redo',
] as const;

export type ArtId = Resource | BuildKind | CardType | Hall | HallCard | Good | (typeof ICONS)[number];

/** The drawing that stands for each map. */
export const MAP_ART: Record<MapId, ArtId> = {
  classic: 'hex',
  heartland: 'island',
  'outer-isles': 'ship',
  cloudbank: 'fog',
  weekly: 'spark',
  shattered: 'isles',
  custom: 'pencil',
};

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
  grad('cloak', [[0, '#5d6479'], [0.45, '#2e3240'], [1, '#111217']], 1, 0.25),
  grad('plinth', [[0, '#9a9eaa'], [1, '#4a4e58']], 1, 0),
  grad('brick', [[0, '#ee9467'], [1, '#a9482a']]),
  grad('burlap', [[0, '#ecd09b'], [1, '#a77b41']]),
  grad('night', [[0, '#4a5fa8'], [1, '#1c2556']]),
  grad('face', [[0, '#7d6a5a'], [1, '#2e241b']]),
  grad('grape', [[0, '#c792e0'], [1, '#5a2a7c']]),
  grad('sand', [[0, '#f8e7bd'], [1, '#c29c5f']]),
  grad('storm', [[0, '#aab4ca'], [1, '#434c66']]),
  grad('cloud', [[0, '#ffffff'], [1, '#c6d3e4']]),
  grad('pink', [[0, '#ffc6d2'], [1, '#e0708a']]),
  grad('slate', [[0, '#8d97aa'], [1, '#3f4759']]),
  grad('pine', [[0, '#3f9a55'], [1, '#14492a']]),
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
  `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#000" stroke="none" style="opacity: var(--art-shadow, 0.22)"/>`;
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

/** A brick seen from the front and a little above, its front face's top-left corner at (x, y). */
function brick(x: number, y: number, w = 16, h = 9, d = 4): string {
  return `<path d="M${x} ${y} L${x + d} ${y - d} H${x + w + d} L${x + w} ${y} Z" fill="#f6ad86"/>
    <path d="M${x + w} ${y} L${x + w + d} ${y - d} V${y + h - d} L${x + w} ${y + h} Z" fill="#8a3820"/>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#ag-brick)"/>
    <path d="M${x + 2.6} ${y + 2.6} H${x + w - 6}" stroke="#ffdcc8" stroke-opacity=".85" stroke-width="1.3"/>`;
}

type Pt2 = [number, number];

/** A band along the cubic curve a→d, `w0` wide at its start and `w1` at its end, as a closed path. */
function ribbon([a, b, c, d]: [Pt2, Pt2, Pt2, Pt2], w0: number, w1: number, steps = 16): string {
  const side: string[] = [];
  const other: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const at = (k: 0 | 1) => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k];
    const dt = (k: 0 | 1) => 3 * u * u * (b[k] - a[k]) + 6 * u * t * (c[k] - b[k]) + 3 * t * t * (d[k] - c[k]);
    const len = Math.hypot(dt(0), dt(1)) || 1;
    const w = (w0 + (w1 - w0) * t) / 2;
    const nx = (-dt(1) / len) * w;
    const ny = (dt(0) / len) * w;
    side.push(`${f1(at(0) + nx)} ${f1(at(1) + ny)}`);
    other.unshift(`${f1(at(0) - nx)} ${f1(at(1) - ny)}`);
  }
  return `M${side.join(' L')} L${other.join(' L')} Z`;
}

/** Pips on a die face of side `s` with its top-left corner at (x, y). */
function pips(x: number, y: number, s: number, n: 3 | 5, fill: string): string {
  const spots: [number, number][] =
    n === 3
      ? [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]]
      : [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]];
  return spots.map(([u, v]) => `<circle cx="${f1(x + s * u)}" cy="${f1(y + s * v)}" r="${f1(s * 0.095)}" fill="${fill}" stroke="none"/>`).join('');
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
/** The Sea Robber's ship: dark hull, blood-red sails with a skull, a black pennant (the raiders' ship has one square black sail). */
const SEA_ROBBER = `<path d="M30 43 V6" stroke-width="2.6"/>
    <path d="M30 6 L19 8.5 L30 11.5 Z" fill="url(#ag-ink)" stroke-width="1.3"/>
    <path d="M32 9 C43 14.5 50.5 26 52.5 39 H32 Z" fill="url(#ag-red)"/>
    <path d="M28 15 C21.5 22 16.5 30.5 14 39 H28 Z" fill="url(#ag-red)"/>
    <path d="M35.5 14.5 C41.5 20 45.5 27.5 47 35" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="1.3"/>
    <circle cx="41.5" cy="27" r="4.6" fill="#f3efe4" stroke-width="1.3"/>
    <rect x="38.9" y="30" width="5.2" height="3.6" rx="1" fill="#f3efe4" stroke-width="1.1"/>
    <circle cx="39.9" cy="27" r="1.2" fill="${INK}" stroke="none"/><circle cx="43.1" cy="27" r="1.2" fill="${INK}" stroke="none"/>
    <path d="M5 40 H59 C58 47 52 53 44 54 H20 C12 53 6 47 5 40 Z" fill="url(#ag-dark)"/>
    <path d="M8 45 H56" stroke="${GOLD}" stroke-width="1.8"/>`;
/** The Robber: a hooded figure in a long cloak on a stone plinth, eyes glinting in the dark of the hood. */
const BANDIT = `<path d="M15 56.5 V59 A17 4.5 0 0 0 49 59 V56.5 Z" fill="#3a3d46" stroke-width="1.4"/>
    <ellipse cx="32" cy="56.5" rx="17" ry="4.5" fill="url(#ag-plinth)" stroke-width="1.4"/>
    <path d="M17.5 56 C18 44 21 33 26 26.5 H38 C43 33 46 44 46.5 56 C38 59 26 59 17.5 56 Z" fill="url(#ag-cloak)"/>
    <path d="M32.5 29 C34 38 31.5 47 32.5 56.5" fill="none" stroke-opacity=".5" stroke-width="1.3"/>
    <path d="M20.6 30 C19 39 18.5 46 18.8 53" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="1.3"/>
    <path d="M20.5 28.5 C17 18 22.5 7 32 4 C41.5 7 47 18 43.5 28.5 C38 32 26 32 20.5 28.5 Z" fill="url(#ag-cloak)"/>
    <path d="M22.6 26 C20.6 18 24 10.5 30 7.2" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="1.4"/>
    <path d="M25.6 19.5 C25.6 12.5 38.4 12.5 38.4 19.5 C38.4 25 34.2 28.6 32 29.3 C29.8 28.6 25.6 25 25.6 19.5 Z" fill="#06070a" stroke="none"/>
    <ellipse cx="28.9" cy="19.6" rx="2.1" ry="1.35" fill="#ffd35a" stroke="none"/>
    <ellipse cx="35.1" cy="19.6" rx="2.1" ry="1.35" fill="#ffd35a" stroke="none"/>`;
const WAVES = `<path d="M4 54 C9 51 13 51 18 54 C23 57 27 57 32 54 C37 51 41 51 46 54 C51 57 55 57 60 54 V58.5 C55 61 9 61 4 58.5 Z" fill="url(#ag-sea)"/>`;

/** An arrow curling back to the left: undo (mirrored, redo). */
const UNDO_ARROW = `<path d="M48 51 C53 34 44 22 25 22" fill="none" stroke-width="11"/>
  <path d="M29 7 L8 22 L29 37 Z" fill="${GOLD}"/>
  <path d="M48 51 C53 34 44 22 25 22" fill="none" stroke="${GOLD}" stroke-width="6.6"/>
  ${shine('M25 12.5 L15 20', 1.6)}`;

/** A small sailing ship, 54 wide, for drawings with more than one. */
const BOAT = `<path d="M31 40 V6" stroke-width="2.4"/>
  <path d="M17 12 H45 C47 20 47 28 44 36 H18 C15 28 15 20 17 12 Z" fill="url(#ag-cloth)"/>
  <path d="M27 12 H35 V36 H27 Z" fill="url(#ag-blue)" stroke-width="1.2"/>
  <path d="M31 6 L22 8.5 L31 11 Z" fill="url(#ag-red)" stroke-width="1.3"/>
  <path d="M6 38 H52 L60 32 C59.5 44 53 50 45 51 H19 C11 50 7 45 6 38 Z" fill="url(#ag-wood)"/>`;

/** A number token. */
const token = (x: number, y: number, n: string) =>
  `<circle cx="${x}" cy="${y}" r="12" fill="url(#ag-parch)"/><circle cx="${x}" cy="${y}" r="9.2" fill="none" stroke="#c9a96a" stroke-width="1.2"/>
  <text x="${x}" y="${y + 6}" text-anchor="middle" font-size="17" font-weight="900" font-family="system-ui, sans-serif" fill="${INK}" stroke="none">${n}</text>`;

// ------------------------------------------------------------------ drawings

const DRAWINGS: Record<ArtId, string> = {
  // Resources
  timber: `${shadow(31, 58, 23)}
    <rect x="26.5" y="40" width="7" height="16" rx="1.5" fill="url(#ag-dark)"/>
    <path d="M30 21 L51 45 Q30 51 9 45 Z" fill="url(#ag-leaf)"/>
    <path d="M30 11.5 L45.5 32 Q30 37 14.5 32 Z" fill="url(#ag-leaf)"/>
    <path d="M30 3 L40.5 19 Q30 23 19.5 19 Z" fill="url(#ag-leaf)"/>
    <path d="M25.6 10.4 L22.3 16 M23.6 19.8 L18.6 27.8 M21.6 31 L14.6 40.6" fill="none" stroke="#b6f0a4" stroke-opacity=".8" stroke-width="1.8"/>
    <rect x="33" y="47" width="25" height="9" rx="4.5" fill="url(#ag-wood)"/>
    <ellipse cx="56" cy="51.5" rx="3.4" ry="4.5" fill="#f3d39b"/>
    <ellipse cx="56" cy="51.5" rx="1.5" ry="2.1" fill="none" stroke="#a8743f" stroke-width="1"/>
    <path d="M37 50 H50" stroke="#fff" stroke-opacity=".5" stroke-width="1.3"/>`,

  clay: `${shadow(32, 57, 27)}
    ${brick(5, 46)}${brick(21, 46)}${brick(37, 46)}
    ${brick(13, 37)}${brick(29, 37)}
    ${brick(21, 28)}`,

  fiber: `${shadow(31, 57, 22)}
    <path d="M17 43 V55 M24 44 V56 M36 44 V56 M43 43 V55" stroke-width="5.6"/>
    <path d="M17 43 V55 M24 44 V56 M36 44 V56 M43 43 V55" stroke="#4a3b30" stroke-width="2.6"/>
    <path d="M13 36 C7 35 7 27 13 26 C13 19 21 16 25.5 20 C28.5 14 37 14 40 19.5 C45 17 51 22 49 28 C53 31 51.5 38.5 46 39 C44.5 44.5 37 46 33.5 42.5 C30 47 21.5 46.5 20 42 C15 44 10.5 40 13 36 Z" fill="url(#ag-cloth)"/>
    <path d="M16.5 31 C18 29 20.5 29 21.5 31 M27 25 C28.5 23 31 23 32 25 M33 34 C34.5 32 37 32 38 34 M22 39 C23.5 37 26 37 27 39" fill="none" stroke="#b9a273" stroke-width="1.2"/>
    <ellipse cx="44" cy="25.5" rx="5.5" ry="2.6" transform="rotate(-25 44 25.5)" fill="url(#ag-face)"/>
    <ellipse cx="50.5" cy="31" rx="7" ry="9" transform="rotate(-30 50.5 31)" fill="url(#ag-face)"/>
    <circle cx="47" cy="23.5" r="3.6" fill="url(#ag-cloth)"/><circle cx="51" cy="22.3" r="3.2" fill="url(#ag-cloth)"/>
    <circle cx="53" cy="30" r="1.8" fill="#fff" stroke="none"/><circle cx="53.4" cy="30.3" r="1" fill="${INK}" stroke="none"/>`,

  grain: `${shadow(32, 58, 16)}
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

  iron: `${shadow(32, 58, 27)}
    <g transform="translate(44 9) rotate(30)">
      <rect x="-2.6" y="0" width="5.2" height="46" rx="2" fill="url(#ag-wood)"/>
      <path d="M-21 10 C-15 -3 15 -3 21 10 C14 4 -14 4 -21 10 Z" fill="url(#ag-steel)"/>
      <rect x="-4.4" y="-1" width="8.8" height="8.5" rx="1.6" fill="url(#ag-iron)"/>
    </g>
    <path d="M36 55 L38.5 45 L46 38 L55 39.5 L60 47 L59 55 Z" fill="url(#ag-iron)"/>
    <path d="M38.5 45 L46 38 L55 39.5 L49 45.5 Z" fill="#c9d3e0"/>
    <path d="M49 45.5 L48 55 M49 45.5 L60 47" fill="none" stroke-opacity=".5" stroke-width="1.2"/>
    <path d="M5 55 L4 46 L10 36 L22 30 L34 32.5 L41 41 L42 55 Z" fill="url(#ag-iron)"/>
    <path d="M10 36 L22 30 L34 32.5 L24.5 39.5 Z" fill="#c9d3e0"/>
    <path d="M24.5 39.5 L22.5 55 M24.5 39.5 L41 41 M24.5 39.5 L4 46" fill="none" stroke-opacity=".5" stroke-width="1.2"/>
    <path d="M12 46 L15.5 43.5 L18.5 46.5 L15 49 Z M29 47.5 L32 45.5 L34.5 48 L31.5 50.5 Z M50 49 L52.5 47.5 L54.5 50 L52 51.5 Z" fill="url(#ag-steel)" stroke-width="1.1"/>
    ${twinkle(17, 37.5, 3.4)}${twinkle(56, 42.5, 2.4)}`,

  // Building pieces
  road: `${shadow(32, 57, 29, 4)}
    <ellipse cx="32" cy="45" rx="28" ry="13" fill="url(#ag-dark)"/>
    <ellipse cx="32" cy="41" rx="28" ry="13" fill="url(#ag-green)"/>
    <path d="${ribbon(
      [
        [24, 55],
        [29, 46],
        [24, 38],
        [38, 30.5],
      ],
      14,
      6,
    )}" fill="url(#ag-sand)"/>
    <path d="M24 55 C29 46 24 38 38 30.5" fill="none" stroke="#a9834a" stroke-width="1.8" stroke-dasharray="3.2 3.4"/>
    <path d="M4 41 A28 13 0 0 0 60 41 V45 A28 13 0 0 1 4 45 Z" fill="url(#ag-dark)"/>
    <path d="M9.5 41 L11 36 L12.8 40 L14.6 35.5 L16 41 M45 34 L46.4 29.6 L48 33.4 L49.6 29.4 L51 34.5" fill="none" stroke="#1d6b35" stroke-width="1.5"/>
    <ellipse cx="49" cy="44" rx="3.2" ry="2.2" fill="url(#ag-stone)" stroke-width="1.3"/>
    ${shine('M10 37 C14 32 21 29.5 27 28.5', 1.6)}`,

  ship: `${shadow(32, 58, 24)}
    <path d="M31 42 V5" stroke-width="2.6"/>
    <path d="M31 5 L21.5 7.5 L31 10 Z" fill="url(#ag-blue)" stroke-width="1.3"/>
    <path d="M15 13 H47 C49 21 49 30 46 38 H16 C13 30 13 21 15 13 Z" fill="url(#ag-cloth)"/>
    <path d="M26.5 13 H35.5 V38 H26.5 Z" fill="url(#ag-red)" stroke-width="1.2"/>
    <path d="M19.5 15 C18 21 18 30 20 36" fill="none" stroke-opacity=".35" stroke-width="1.1"/>
    <rect x="12" y="10.5" width="38" height="4" rx="2" fill="url(#ag-dark)"/>
    <rect x="14" y="36.5" width="34" height="3.2" rx="1.6" fill="url(#ag-dark)"/>
    <path d="M5 39 H52 L60 33 C59.5 45 53 53 45 54 H19 C11 53 6 47 5 39 Z" fill="url(#ag-wood)"/>
    ${[16, 26, 36, 46].map((x, i) => `<circle cx="${x}" cy="45.5" r="3.6" fill="url(#ag-${i % 2 ? 'blue' : 'red'})" stroke-width="1.4"/><circle cx="${x}" cy="45.5" r="1.1" fill="${GOLD}" stroke="none"/>`).join('')}
    <path d="M4 54 C9 51 13 51 18 54 C23 57 27 57 32 54 C37 51 41 51 46 54 C51 57 55 57 60 54 V58.5 C55 61 9 61 4 58.5 Z" fill="url(#ag-sea)"/>`,

  outpost: `${shadow(32, 58, 22)}
    <rect x="40" y="11" width="7" height="14" fill="url(#ag-brick)"/>
    <rect x="38.8" y="8.5" width="9.4" height="4" rx="1" fill="url(#ag-brick)"/>
    <path d="M14 31 H50 V55 H14 Z" fill="url(#ag-parch)"/>
    <path d="M7 33.5 L32 9.5 L57 33.5 Z" fill="url(#ag-red)"/>
    <path d="M15 26.5 H49 M22 19.8 H42" stroke="#7d1a12" stroke-opacity=".5" stroke-width="1.2"/>
    ${shine('M12.5 30.5 L28 15.5', 1.8)}
    <circle cx="32" cy="24.5" r="3.4" fill="#ffd45e" stroke-width="1.5"/>
    <rect x="17.5" y="39" width="7" height="7" fill="#ffd45e" stroke-width="1.5"/><path d="M21 39 V46 M17.5 42.5 H24.5" stroke-width="1.1"/>
    <rect x="39.5" y="39" width="7" height="7" fill="#ffd45e" stroke-width="1.5"/><path d="M43 39 V46 M39.5 42.5 H46.5" stroke-width="1.1"/>
    <path d="M27 55 V45.5 C27 40.5 37 40.5 37 45.5 V55 Z" fill="url(#ag-dark)"/>
    <circle cx="34.6" cy="49.5" r="1" fill="${GOLD}" stroke="none"/>`,

  stronghold: `${shadow(32, 58, 28)}
    <rect x="23" y="16" width="18" height="24" fill="url(#ag-stone)"/>
    <path d="M20 17.5 L32 3.5 L44 17.5 Z" fill="url(#ag-red)"/>
    <path d="M30 30 V24.5 C30 22 34 22 34 24.5 V30 Z" fill="#ffd45e" stroke-width="1.4"/>
    <path d="M12 56 V38 H16 V35 H20 V38 H24.5 V35 H28.5 V38 H35.5 V35 H39.5 V38 H44 V35 H48 V38 H52 V56 Z" fill="url(#ag-stone)"/>
    <path d="M12 47 H25.5 M38.5 47 H52" stroke="#6d6354" stroke-opacity=".55" stroke-width="1"/>
    <path d="M25.5 56 V48 C25.5 41.5 38.5 41.5 38.5 48 V56 Z" fill="url(#ag-dark)"/>
    <path d="M29 44.2 V56 M32 43.3 V56 M35 44.2 V56 M25.5 50 H38.5" stroke-opacity=".7" stroke-width="1.1"/>
    <rect x="4" y="30" width="13" height="26" fill="url(#ag-stone)"/>
    <path d="M2 31.5 L10.5 15 L19 31.5 Z" fill="url(#ag-red)"/>
    <rect x="47" y="30" width="13" height="26" fill="url(#ag-stone)"/>
    <path d="M45 31.5 L53.5 15 L62 31.5 Z" fill="url(#ag-red)"/>
    <path d="M10.5 38 V43.5 M53.5 38 V43.5" stroke-width="2.4"/>
    <path d="M4 47 H17 M47 47 H60" stroke="#6d6354" stroke-opacity=".55" stroke-width="1"/>
    ${shine('M6.5 34 V53', 1.6)}${shine('M25.5 19 V34', 1.6)}`,

  card: `${shadow(32, 58, 19)}
    <g transform="rotate(-12 32 50)">
      <rect x="17" y="10" width="30" height="42" rx="4" fill="url(#ag-parch)"/>
      <rect x="20.5" y="13.5" width="23" height="35" rx="2.5" fill="url(#ag-night)" stroke-width="1.2"/>
    </g>
    <g transform="rotate(9 32 50)">
      <rect x="17" y="8" width="30" height="44" rx="4" fill="url(#ag-parch)"/>
      <rect x="20.5" y="11.5" width="23" height="37" rx="2.5" fill="url(#ag-night)" stroke-width="1.2"/>
      <path d="M32 17 L39.5 30 L32 43 L24.5 30 Z" fill="url(#ag-gold)" stroke-width="1.4"/>
      <path d="M32 24 L35.5 30 L32 36 L28.5 30 Z" fill="url(#ag-red)" stroke-width="1"/>
      <circle cx="24" cy="15" r="1.2" fill="${GOLD}" stroke="none"/><circle cx="40" cy="15" r="1.2" fill="${GOLD}" stroke="none"/>
      <circle cx="24" cy="45" r="1.2" fill="${GOLD}" stroke="none"/><circle cx="40" cy="45" r="1.2" fill="${GOLD}" stroke="none"/>
    </g>
    ${twinkle(52, 10, 4)}`,

  guard: `${shadow(30, 58, 20)}
    <g transform="translate(46 14) rotate(38)">
      <rect x="-2" y="-1" width="4" height="56" rx="1.6" fill="url(#ag-wood)"/>
      <path d="M0 -15 L5 -4 L2.2 -1 H-2.2 L-5 -4 Z" fill="url(#ag-steel)"/>
      <rect x="-3" y="2" width="6" height="4" rx="1" fill="url(#ag-red)" stroke-width="1.3"/>
    </g>
    <circle cx="28" cy="36" r="19" fill="url(#ag-steel)"/>
    <circle cx="28" cy="36" r="15" fill="url(#ag-red)"/>
    <path d="M28 21 V51 M13 36 H43" stroke="${GOLD}" stroke-width="3"/>
    <circle cx="28" cy="36" r="15" fill="none"/>
    <circle cx="28" cy="36" r="5.5" fill="url(#ag-steel)"/>
    ${[0, 60, 120, 180, 240, 300].map((a) => `<circle cx="${f1(28 + 17 * Math.cos((a * Math.PI) / 180 + 0.52))}" cy="${f1(36 + 17 * Math.sin((a * Math.PI) / 180 + 0.52))}" r="1.1" fill="${INK}" stroke="none"/>`).join('')}
    ${shine('M15.5 31 C16.5 26 19.5 22.5 23.5 21', 1.8)}`,

  promote: `${shadow(32, 59, 17)}
    <path d="M12 49 L32 37 L52 49 V57 L32 45 L12 57 Z" fill="url(#ag-green)"/>
    <path d="M12 38 L32 26 L52 38 V46 L32 34 L12 46 Z" fill="url(#ag-green)"/>
    ${shine('M15 38.5 L31 29', 1.5)}${shine('M15 49.5 L31 40', 1.5)}
    <path d="${star(32, 14.5, 12.5)}" fill="url(#ag-gold)"/>
    <path d="${star(32, 15.2, 6.4)}" fill="#fff3b8" stroke="none"/>
    ${twinkle(51, 10, 4)}${twinkle(13, 15, 3)}`,

  activate: `${shadow(33, 59, 12)}
    <g transform="rotate(12 32 44)">
      <path d="M28.5 31 H35.5 L33.8 58 H30.2 Z" fill="url(#ag-wood)"/>
      <rect x="26" y="27" width="12" height="8" rx="2" fill="url(#ag-burlap)"/>
      <path d="M26.5 31 H37.5 M29 27.5 L35 34.5" stroke-opacity=".5" stroke-width="1.1"/>
      <path d="M32 3 C35.5 9 43.5 12 43 21 C42.5 26.5 38 29.5 32 29.5 C26 29.5 21.5 26.5 21 21 C20.5 14.5 25.5 12 26.5 7.5 C29 11 29.5 13.5 30.8 14.5 C33 10.5 30.5 6.5 32 3 Z" fill="url(#ag-fire)"/>
      <path d="M32 13.5 C33.5 18 37.5 19.5 37 24 C36.7 26.6 34.6 28 32 28 C29.4 28 27.2 26.6 27 24 C26.8 21.5 29 20.5 29.5 18.5 C31 20.2 31.2 21 32 21.5 C32.8 19 31.6 16 32 13.5 Z" fill="#fff3a0" stroke="none"/>
    </g>
    <circle cx="17" cy="13" r="1.6" fill="#ffc94a" stroke="none"/><circle cx="50" cy="9" r="1.4" fill="#ffc94a" stroke="none"/><circle cx="52" cy="21" r="1.1" fill="#ffc94a" stroke="none"/>`,

  palisade: `${shadow(32, 58, 28)}
    ${[
      [6, 14],
      [16, 9],
      [26, 12],
      [36, 8],
      [46, 13],
    ]
      .map(
        ([x, top]) =>
          `<path d="M${x} 56 V${top + 8} L${x + 6} ${top} L${x + 12} ${top + 8} V56 Z" fill="url(#ag-wood)"/><path d="M${x + 4} ${top + 10} V53" stroke="#fff" stroke-opacity=".4" stroke-width="1.3"/>`,
      )
      .join('')}
    <rect x="3" y="24" width="58" height="5.5" rx="2.5" fill="url(#ag-dark)"/>
    <rect x="3" y="43" width="58" height="5.5" rx="2.5" fill="url(#ag-dark)"/>
    ${[12, 22, 32, 42, 52].map((x) => `<circle cx="${x}" cy="26.7" r="1.1" fill="${GOLD}" stroke="none"/><circle cx="${x}" cy="45.7" r="1.1" fill="${GOLD}" stroke="none"/>`).join('')}`,

  // Actions
  chase: `${shadow(30, 51, 19)}
    <g transform="translate(-1 3) scale(.8)">${BANDIT}</g>
    <g transform="translate(55 44) rotate(143) scale(.8)">${SWORD}</g>
    <path d="M27 14 L31 8.5 M24 19 L17.5 17 M31.5 19.5 L37 17" stroke="#fff3a6" stroke-width="2.2"/>`,

  trade: `${shadow(32, 59, 24)}
    <path d="M8 15 H38 V7 L57 21 L38 35 V27 H8 Z" fill="url(#ag-gold)"/>
    <path d="M56 37 H26 V29 L7 43 L26 57 V49 H56 Z" fill="url(#ag-green)"/>
    ${shine('M11 18.5 H35', 1.8)}${shine('M53 40.5 H29', 1.8)}`,

  halls: `${shadow(32, 59, 27)}
    <rect x="11" y="26" width="42" height="21" fill="#4a2e16"/>
    <rect x="5" y="51" width="54" height="5" rx="1" fill="url(#ag-stone)"/>
    <rect x="8" y="46.5" width="48" height="5" rx="1" fill="url(#ag-stone)"/>
    ${[12, 22.5, 33, 43.5].map((x) => `<rect x="${x}" y="27" width="8.5" height="20" fill="url(#ag-stone)"/><path d="M${x + 4.25} 29.5 V44.5" stroke="#6d6354" stroke-opacity=".55" stroke-width="1.1"/><rect x="${x - 1}" y="25.5" width="10.5" height="3" rx="1" fill="url(#ag-stone)" stroke-width="1.4"/>`).join('')}
    <rect x="8" y="20.5" width="48" height="6" rx="1" fill="url(#ag-stone)"/>
    <path d="M11 23.5 H53" stroke="${GOLD}" stroke-width="1.6"/>
    <path d="M6 21.5 L32 6.5 L58 21.5 Z" fill="url(#ag-stone)"/>
    <path d="M15 19 L32 9.5 L49 19 Z" fill="url(#ag-blue)" stroke-width="1.2"/>
    <circle cx="32" cy="15" r="3" fill="url(#ag-gold)" stroke-width="1.1"/>`,

  dice: `${shadow(32, 58, 25)}
    <g transform="rotate(-14 20 38)">
      <rect x="7" y="27" width="26" height="26" rx="6" fill="#b3a385"/>
      <rect x="6" y="24" width="26" height="26" rx="6" fill="url(#ag-cloth)"/>
      ${pips(6, 24, 26, 5, INK)}
    </g>
    <g transform="rotate(12 44 28)">
      <rect x="32" y="17" width="25" height="25" rx="6" fill="#7e1810"/>
      <rect x="31" y="14" width="25" height="25" rx="6" fill="url(#ag-red)"/>
      ${pips(31, 14, 25, 3, '#fff')}
    </g>`,

  anchor: `${shadow(32, 59, 15)}
    <circle cx="32" cy="9.5" r="5" fill="none" stroke-width="5.4"/>
    <circle cx="32" cy="9.5" r="5" fill="none" stroke="#c4ceda" stroke-width="2.4"/>
    <path d="M11 37 C12 48 22 54 32 54 C42 54 52 48 53 37" fill="none" stroke-width="8"/>
    <path d="M11 37 C12 48 22 54 32 54 C42 54 52 48 53 37" fill="none" stroke="#c4ceda" stroke-width="4.4"/>
    <rect x="29" y="14" width="6" height="39" rx="2" fill="url(#ag-steel)"/>
    <rect x="19" y="20" width="26" height="5.5" rx="2.75" fill="url(#ag-steel)"/>
    <path d="M5 40 L11 31 L16.5 40 Z M59 40 L53 31 L47.5 40 Z" fill="url(#ag-steel)"/>`,

  hand: `${shadow(32, 58, 21)}
    ${(
      [
        [-17, 'green'],
        [0, 'brick'],
        [17, 'yellow'],
      ] as const
    )
      .map(
        ([a, c]) =>
          `<g transform="rotate(${a} 32 54)"><rect x="20" y="10" width="24" height="36" rx="4" fill="url(#ag-${c})"/><rect x="23.5" y="13.5" width="17" height="29" rx="2.5" fill="none" stroke="#fff" stroke-opacity=".65" stroke-width="1.3"/></g>`,
      )
      .join('')}`,

  // The table: modes, dangers, places and counters
  rush: `${shadow(32, 59, 13)}
    <path d="M38 3 L13 36 H28.5 L22 60 L51 24 H35 Z" fill="url(#ag-yellow)"/>
    ${shine('M35.5 8.5 L19 31', 1.8)}
    ${twinkle(52, 9, 4)}${twinkle(11, 50, 3)}`,

  bot: `${shadow(32, 59, 20)}
    <path d="M32 13 V6.5" stroke-width="2.4"/>
    <circle cx="32" cy="5.5" r="3.4" fill="url(#ag-red)" stroke-width="1.6"/>
    <rect x="7" y="27" width="7" height="15" rx="2.5" fill="url(#ag-slate)"/>
    <rect x="50" y="27" width="7" height="15" rx="2.5" fill="url(#ag-slate)"/>
    <rect x="12" y="13" width="40" height="41" rx="10" fill="url(#ag-steel)"/>
    <rect x="17.5" y="21" width="29" height="16" rx="6" fill="url(#ag-night)" stroke-width="1.6"/>
    <circle cx="26" cy="29" r="3.8" fill="#8ff3ff" stroke="none"/><circle cx="38" cy="29" r="3.8" fill="#8ff3ff" stroke="none"/>
    <circle cx="27" cy="28" r="1.3" fill="#fff" stroke="none"/><circle cx="39" cy="28" r="1.3" fill="#fff" stroke="none"/>
    <rect x="22" y="42" width="20" height="6.5" rx="2" fill="#4a5568" stroke-width="1.4"/>
    <path d="M27 42 V48.5 M32 42 V48.5 M37 42 V48.5" stroke-width="1.1"/>
    ${shine('M16.5 22 C16.5 18.5 18.5 16.5 22 16.5', 1.8)}`,

  pencil: `${shadow(32, 59, 18)}
    <g transform="rotate(40 32 30)">
      <rect x="26" y="0" width="12" height="9" rx="3.5" fill="url(#ag-pink)"/>
      <rect x="26" y="12" width="12" height="31" fill="url(#ag-yellow)"/>
      <path d="M30 12 V43 M34 12 V43" stroke="#c98a1c" stroke-width="1.1"/>
      <path d="M26 43 L32 57 L38 43 Z" fill="#f3d39b"/>
      <path d="M29.9 52 L32 57 L34.1 52 Z" fill="${INK}"/>
      <rect x="25.5" y="7" width="13" height="6" rx="1" fill="url(#ag-steel)"/>
    </g>`,

  island: `<ellipse cx="32" cy="51" rx="29" ry="9" fill="url(#ag-sea)"/>
    ${shine('M8 50 C11 48.5 14 48.5 17 50 M47 52.5 C50 51 53 51 56 52.5', 1.4)}
    <path d="M11 51 C15 43 24 40 32 40 C42 40 51 44 54 51 C47 54.5 18 54.5 11 51 Z" fill="url(#ag-sand)"/>
    <path d="M30 47 C30 37 32 28 38 20" fill="none" stroke-width="6"/>
    <path d="M30 47 C30 37 32 28 38 20" fill="none" stroke="#b07a44" stroke-width="3.2"/>
    ${[-160, -110, -55, -10, 35, 150]
      .map((a) => {
        const r = (a * Math.PI) / 180;
        const cx = f1(38 + 8.5 * Math.cos(r));
        const cy = f1(20 + 8.5 * Math.sin(r));
        return `<ellipse cx="${cx}" cy="${cy}" rx="9.5" ry="3.6" transform="rotate(${a} ${cx} ${cy})" fill="url(#ag-leaf)" stroke-width="1.6"/>`;
      })
      .join('')}
    <circle cx="36" cy="22.5" r="2.4" fill="url(#ag-dark)" stroke-width="1.3"/><circle cx="40.5" cy="23" r="2.4" fill="url(#ag-dark)" stroke-width="1.3"/>`,

  isles: `<ellipse cx="32" cy="45" rx="30" ry="14" fill="url(#ag-sea)"/>
    ${shine('M6 45 C9 43.5 12 43.5 15 45 M50 54 C53 52.5 56 52.5 59 54 M27 37 C29.5 35.8 32 35.8 34.5 37', 1.4)}
    ${(
      [
        [16, 39, 10, 6],
        [45, 34, 12, 7],
        [30, 53, 15, 8],
      ] as const
    )
      .map(([x, y, w, h]) => {
        const p = (dx: number, dy: number) => `${f1(x + dx * w)} ${f1(y + dy * h)}`;
        return `<path d="M${p(-1, 0)} C${p(-0.7, -1)} ${p(0.7, -1)} ${p(1, 0)} C${p(0.5, 0.35)} ${p(-0.5, 0.35)} ${p(-1, 0)} Z" fill="url(#ag-sand)"/>
          <path d="M${p(-0.6, -0.56)} C${p(-0.3, -0.81)} ${p(0.3, -0.81)} ${p(0.6, -0.56)} C${p(0.3, -0.4)} ${p(-0.3, -0.4)} ${p(-0.6, -0.56)} Z" fill="url(#ag-leaf)" stroke-width="1.3"/>`;
      })
      .join('')}
    <path d="M13 36.5 C12.5 33.5 15 31.5 17.5 32.5 C19.5 33.3 20.5 35 20 36.5 Z" fill="url(#ag-stone)" stroke-width="1.2"/>
    ${(
      [
        [47, 29, 11],
        [25, 47, 13],
      ] as const
    )
      .map(([x, y, s]) => `<path d="M${x} ${y - 1} V${y + 2}" stroke-width="1.8"/><path d="M${x} ${y - s} L${f1(x + s * 0.5)} ${y} H${f1(x - s * 0.5)} Z" fill="url(#ag-pine)" stroke-width="1.4"/>`)
      .join('')}`,

  fog: `${shadow(32, 55, 25)}
    <path d="M14 47 C6 47 5 36 13 34.5 C12 25 23 20 30 25.5 C33 16 48 16 50 27 C58 26.5 61 36 55 40 C59 45 54 48.5 50 47 Z" fill="url(#ag-cloud)"/>
    <path d="M15.5 41 C17.5 38 21.5 37 24.5 38.5 M34 33 C37 30 42 30 44 32.5" fill="none" stroke="#9fb0c8" stroke-width="1.4"/>
    ${shine('M14.5 38 C14 33 17.5 30 21.5 30', 1.8)}`,

  raiders: `${shadow(32, 58, 24)}
    <path d="M32 42 V5" stroke-width="2.6"/>
    <path d="M32 5 L43 7.5 L32 10 Z" fill="url(#ag-red)" stroke-width="1.3"/>
    <path d="M16 12 H48 C50 20 50 29 47 37 H17 C14 29 14 20 16 12 Z" fill="url(#ag-ink)"/>
    <path d="M24.5 16 L39.5 32 M39.5 16 L24.5 32" stroke-width="4.6"/>
    <path d="M24.5 16 L39.5 32 M39.5 16 L24.5 32" stroke="#f3efe4" stroke-width="2.2"/>
    <circle cx="32" cy="21.5" r="6" fill="#f3efe4" stroke-width="1.4"/>
    <rect x="28.2" y="25" width="7.6" height="4.6" rx="1.2" fill="#f3efe4" stroke-width="1.3"/>
    <circle cx="29.6" cy="21.5" r="1.6" fill="${INK}" stroke="none"/><circle cx="34.4" cy="21.5" r="1.6" fill="${INK}" stroke="none"/>
    <rect x="13" y="10" width="38" height="4" rx="2" fill="url(#ag-dark)"/>
    <path d="M5 39 H59 C58 47 52 53 44 54 H20 C12 53 6 47 5 39 Z" fill="url(#ag-dark)"/>
    <path d="M7.5 44.5 H56.5" stroke="#c0281d" stroke-width="2.6"/>
    <path d="M4 54 C9 51 13 51 18 54 C23 57 27 57 32 54 C37 51 41 51 46 54 C51 57 55 57 60 54 V58.5 C55 61 9 61 4 58.5 Z" fill="url(#ag-sea)"/>`,

  gear: `${shadow(32, 60, 21)}
    ${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<rect x="26.5" y="3" width="11" height="13" rx="2.5" transform="rotate(${a} 32 32)" fill="url(#ag-steel)"/>`).join('')}
    <circle cx="32" cy="32" r="21" fill="url(#ag-steel)"/>
    <circle cx="32" cy="32" r="14" fill="none" stroke-opacity=".35" stroke-width="1.4"/>
    <circle cx="32" cy="32" r="8" fill="url(#ag-slate)"/>
    ${shine('M15.5 27 C17.5 20.5 22 16.5 27 15', 2)}`,

  maelstrom: `${shadow(32, 58, 24)}
    ${SEA_ROBBER}
    ${WAVES}`,

  storm: `${shadow(32, 58, 20)}
    ${BANDIT}`,

  gold: `${shadow(32, 58, 26)}
    <path d="M6 55 L8.5 45.5 L17 40 L26 43.5 L28.5 55 Z" fill="url(#ag-gold)"/>
    <path d="M8.5 45.5 L17 40 L26 43.5 L16 47 Z" fill="#fff4b0" stroke-width="1.4"/>
    <path d="M35.5 55 L36.5 44.5 L45 38.5 L55 41.5 L58.5 55 Z" fill="url(#ag-gold)"/>
    <path d="M36.5 44.5 L45 38.5 L55 41.5 L46 46 Z" fill="#fff4b0" stroke-width="1.4"/>
    <path d="M17.5 55 L20 38 L31 29.5 L43 33.5 L46.5 55 Z" fill="url(#ag-gold)"/>
    <path d="M20 38 L31 29.5 L43 33.5 L31.5 40 Z" fill="#fff4b0" stroke-width="1.6"/>
    <path d="M31.5 40 L31 55 M31.5 40 L46.5 55" fill="none" stroke="#9a6a14" stroke-opacity=".6" stroke-width="1.2"/>
    ${twinkle(12, 31, 4.2)}${twinkle(52, 27, 5)}${twinkle(33, 18, 3.6)}`,

  flag: `${shadow(20, 58, 13)}
    <ellipse cx="20" cy="56" rx="9" ry="3.2" fill="url(#ag-stone)"/>
    <rect x="17.5" y="7" width="4.5" height="49" rx="2" fill="url(#ag-dark)"/>
    <circle cx="19.75" cy="6.5" r="3.4" fill="url(#ag-gold)"/>
    <path d="M22 11 C31 6 38 15 50 10 V34 C38 39 31 30 22 35 Z" fill="url(#ag-red)"/>
    ${shine('M25 14.5 C31 12 35 16.5 42 15', 1.6)}`,

  timer: `${shadow(32, 60, 17)}
    <path d="M18 10 H46 C46 22 36 27 36 31 C36 35 46 40 46 52 H18 C18 40 28 35 28 31 C28 27 18 22 18 10 Z" fill="url(#ag-glass)"/>
    <path d="M22.5 17 H41.5 C40 22 34 25 32 29 C30 25 24 22 22.5 17 Z" fill="url(#ag-yellow)" stroke-width="1.2"/>
    <path d="M21.5 49.5 C23 43 29 40.5 32 39.5 C35 40.5 41 43 42.5 49.5 Z" fill="url(#ag-yellow)" stroke-width="1.2"/>
    <path d="M32 29 V39.5" stroke="#d69a1e" stroke-width="1.6"/>
    <path d="M18 10 H46 C46 22 36 27 36 31 C36 35 46 40 46 52 H18 C18 40 28 35 28 31 C28 27 18 22 18 10 Z" fill="none"/>
    ${shine('M21.5 12.5 C21.5 17.5 24 21 27.5 24.5', 1.6)}
    <rect x="14.5" y="10" width="4" height="42" rx="1.5" fill="url(#ag-dark)"/>
    <rect x="45.5" y="10" width="4" height="42" rx="1.5" fill="url(#ag-dark)"/>
    <rect x="11" y="4.5" width="42" height="6.5" rx="3" fill="url(#ag-wood)"/>
    <rect x="11" y="51" width="42" height="6.5" rx="3" fill="url(#ag-wood)"/>`,

  bank: `${shadow(31, 59, 26)}
    <path d="M8 20 L17 12 H56 L47 20 Z" fill="#cfd8e4"/>
    <path d="M47 20 L56 12 V49 L47 57 Z" fill="#59647a"/>
    <rect x="8" y="20" width="39" height="37" rx="2.5" fill="url(#ag-slate)"/>
    <rect x="12" y="24" width="31" height="29" rx="2" fill="none" stroke="#c9d3e0" stroke-opacity=".55" stroke-width="1.3"/>
    <circle cx="23.5" cy="38.5" r="8" fill="url(#ag-steel)"/>
    <path d="M23.5 31.5 V33.5 M23.5 43.5 V45.5 M16.5 38.5 H18.5 M28.5 38.5 H30.5" stroke-width="1.3"/>
    <circle cx="23.5" cy="38.5" r="2.6" fill="url(#ag-gold)" stroke-width="1.2"/>
    <path d="M36 32 V45" stroke-width="5"/><path d="M36 32 V45" stroke="${GOLD}" stroke-width="2.4"/>
    <path d="M8 27 H5.5 M8 49 H5.5" stroke-width="3"/>
    ${shine('M11 23.5 V44', 1.6)}
    ${twinkle(53, 6, 3.6)}`,

  gift: `${shadow(32, 59, 23)}
    <rect x="11" y="28" width="42" height="28" rx="2" fill="url(#ag-blue)"/>
    <rect x="8" y="20" width="48" height="10" rx="2" fill="url(#ag-blue)"/>
    <rect x="28" y="20" width="8" height="36" fill="url(#ag-gold)" stroke-width="1.4"/>
    <path d="M32 20 C24 9 13 12 18 19 C21 22.5 28 21 32 20 C36 21 43 22.5 46 19 C51 12 40 9 32 20 Z" fill="url(#ag-gold)" stroke-width="1.6"/>
    <circle cx="32" cy="20" r="3.2" fill="url(#ag-gold)" stroke-width="1.4"/>
    ${shine('M14.5 32 V52', 1.6)}`,

  dagger: `${shadow(32, 59, 18)}
    <g transform="translate(25 39) rotate(-135) scale(1.15)">
      <path d="M-3.6 2 V24 L0 32 L3.6 24 V2 Z" fill="url(#ag-steel)"/>
      <path d="M0 5 V25" stroke="#fff" stroke-opacity=".75" stroke-width="1.2"/>
      <rect x="-9.5" y="-2.5" width="19" height="5" rx="2.5" fill="url(#ag-gold)"/>
      <rect x="-2.8" y="-12" width="5.6" height="10" rx="1.2" fill="url(#ag-red)"/>
      <circle cx="0" cy="-14" r="3.4" fill="url(#ag-gold)"/>
    </g>`,

  skull: `${shadow(32, 59, 17)}
    <path d="M32 6 C18 6 11 16 11 27 C11 34 14 38 19 40.5 V48 C19 50 20.5 51.5 22.5 51.5 H41.5 C43.5 51.5 45 50 45 48 V40.5 C50 38 53 34 53 27 C53 16 46 6 32 6 Z" fill="url(#ag-cloth)"/>
    <ellipse cx="23.5" cy="28" rx="5.8" ry="6.2" fill="${INK}" stroke="none"/><ellipse cx="40.5" cy="28" rx="5.8" ry="6.2" fill="${INK}" stroke="none"/>
    <path d="M32 34.5 L28.8 40.5 H35.2 Z" fill="${INK}" stroke="none"/>
    <path d="M26 45 V51.5 M32 45 V51.5 M38 45 V51.5" stroke-width="1.6"/>
    ${shine('M16 22 C17 15 22 11 27 10', 2)}`,

  crate: `${shadow(31, 59, 25)}
    <path d="M9 22 L19 14 H55 L45 22 Z" fill="#ecc285"/>
    <path d="M14 18 H50" stroke="#b9874b" stroke-opacity=".7" stroke-width="1.1"/>
    <path d="M45 22 L55 14 V49 L45 57 Z" fill="url(#ag-dark)"/>
    <path d="M49 19.5 V50 M52 17 V47.5" stroke="#2c1a0a" stroke-opacity=".45" stroke-width="1.1"/>
    <rect x="9" y="22" width="36" height="35" rx="1.5" fill="url(#ag-wood)"/>
    <path d="M9 33.5 H45 M9 45.5 H45" stroke="#7a4a22" stroke-opacity=".55" stroke-width="1.2"/>
    <path d="M12.5 53.5 L41.5 25.5" stroke-width="6"/><path d="M12.5 53.5 L41.5 25.5" stroke="#d9a66a" stroke-width="3.2"/>
    <path d="M12 25 H42 V54 H12 Z" fill="none" stroke="#7a4a22" stroke-opacity=".7" stroke-width="1.3"/>
    <rect x="9" y="22" width="36" height="35" rx="1.5" fill="none"/>`,

  stats: `${shadow(32, 59, 25)}
    <rect x="7" y="8" width="50" height="48" rx="6" fill="url(#ag-parch)"/>
    <path d="M13 17 H51 M13 28 H51 M13 39 H51" stroke="#c9b07a" stroke-width="1"/>
    <rect x="15" y="33" width="9" height="17" rx="1.5" fill="url(#ag-blue)" stroke-width="1.5"/>
    <rect x="27.5" y="20" width="9" height="30" rx="1.5" fill="url(#ag-green)" stroke-width="1.5"/>
    <rect x="40" y="27" width="9" height="23" rx="1.5" fill="url(#ag-red)" stroke-width="1.5"/>
    <path d="M11.5 50.5 H52.5" stroke-width="2.2"/>`,

  cardplay: `${shadow(30, 59, 17)}
    <path d="${star(38, 25, 24, 13, 8)}" fill="url(#ag-yellow)" stroke-width="1.4"/>
    <g transform="rotate(-14 30 36)">
      <rect x="16" y="14" width="28" height="40" rx="4" fill="url(#ag-parch)"/>
      <rect x="19.5" y="17.5" width="21" height="33" rx="2.5" fill="url(#ag-night)" stroke-width="1.2"/>
      <path d="M30 23 L36.5 34 L30 45 L23.5 34 Z" fill="url(#ag-gold)" stroke-width="1.4"/>
      <path d="M30 29.5 L33 34 L30 38.5 L27 34 Z" fill="url(#ag-red)" stroke-width="1"/>
    </g>
    <path d="M4 22 H11 M2.5 29 H10 M4 36 H10" stroke="#fff3a6" stroke-width="2.2"/>`,

  hallcard: `${shadow(32, 59, 17)}
    <g transform="rotate(-9 32 50)"><rect x="16" y="11" width="30" height="42" rx="4" fill="url(#ag-parch)"/></g>
    <g transform="rotate(7 32 50)">
      <rect x="18" y="8" width="30" height="44" rx="4" fill="url(#ag-parch)"/>
      <rect x="21.5" y="11.5" width="23" height="37" rx="2.5" fill="url(#ag-red)" stroke-width="1.2"/>
      <path d="M25.5 26 L33 20.5 L40.5 26 Z" fill="url(#ag-gold)" stroke-width="1.2"/>
      <path d="M27 27.5 V36 M31 27.5 V36 M35 27.5 V36 M39 27.5 V36" stroke="${GOLD}" stroke-width="1.8"/>
      <path d="M25 37.5 H41" stroke="${GOLD}" stroke-width="2"/>
    </g>`,

  up: `${shadow(32, 59, 13)}
    <path d="M32 4 L55 29 H41.5 V56 H22.5 V29 H9 Z" fill="url(#ag-green)"/>
    ${shine('M14.5 27 L31 9.5', 1.8)}`,

  thief: `${shadow(32, 52, 22)}
    <path d="M5.5 27 C1.5 23 3 17 7 15 M6 33 C2 36 2.5 42 6.5 44" fill="none" stroke-width="3.4"/>
    <path d="M5.5 27 C1.5 23 3 17 7 15 M6 33 C2 36 2.5 42 6.5 44" fill="none" stroke="#3a4a80" stroke-width="1.6"/>
    <path d="M5 30 C5 22 14 20 22 22 C26 23 29 25 32 25 C35 25 38 23 42 22 C50 20 59 22 59 30 C59 39 51 43 43 41 C38 40 35 36 32 36 C29 36 26 40 21 41 C13 43 5 39 5 30 Z" fill="url(#ag-ink)"/>
    <ellipse cx="20.5" cy="31" rx="7" ry="4.6" fill="#fff"/><ellipse cx="43.5" cy="31" rx="7" ry="4.6" fill="#fff"/>
    <circle cx="22" cy="31.5" r="2.4" fill="${INK}" stroke="none"/><circle cx="45" cy="31.5" r="2.4" fill="${INK}" stroke="none"/>
    ${shine('M12 25.5 C15.5 23.5 19 23.5 22.5 24.5', 1.6)}`,

  chat: `${shadow(32, 59, 20)}
    <path d="M14 9 H50 C55 9 58 12 58 17 V35 C58 40 55 43 50 43 H29 L16 55 L18.5 43 H14 C9 43 6 40 6 35 V17 C6 12 9 9 14 9 Z" fill="url(#ag-parch)"/>
    <circle cx="20" cy="26" r="3.6" fill="${INK}" stroke="none"/><circle cx="32" cy="26" r="3.6" fill="${INK}" stroke="none"/><circle cx="44" cy="26" r="3.6" fill="${INK}" stroke="none"/>`,

  book: `${shadow(33, 59, 21)}
    <rect x="14" y="9" width="38" height="46" rx="2" fill="url(#ag-parch)"/>
    <rect x="10" y="5" width="39" height="46" rx="3" fill="url(#ag-red)"/>
    <rect x="10" y="5" width="7" height="46" rx="2.5" fill="#8e1c14"/>
    <path d="${star(33, 24, 9)}" fill="url(#ag-gold)" stroke-width="1.3"/>
    <path d="M24 39 H42 M26.5 44 H39.5" stroke="${GOLD}" stroke-width="1.8"/>
    ${shine('M20.5 9 V46', 1.6)}`,

  key: `${shadow(32, 59, 19)}
    <g transform="rotate(-38 32 32)">
      <rect x="26" y="29" width="31" height="6.5" rx="2.5" fill="url(#ag-gold)"/>
      <path d="M46 35 V43 H51 V35 Z M53 35 V40.5 H57 V35 Z" fill="url(#ag-gold)" stroke-width="1.6"/>
      <path d="M5 32.2 A11.5 11.5 0 1 0 28 32.2 A11.5 11.5 0 1 0 5 32.2 Z M11.8 32.2 A4.7 4.7 0 1 0 21.2 32.2 A4.7 4.7 0 1 0 11.8 32.2 Z" fill="url(#ag-gold)" fill-rule="evenodd"/>
      ${shine('M9 27 C10.5 23.5 13.5 21.5 17 21', 1.6)}
    </g>`,

  // Map tiles and editor tools
  sea: `<rect x="5" y="9" width="54" height="46" rx="12" fill="url(#ag-sea)"/>
    ${[20, 31.5, 43]
      .map(
        (y) =>
          `<path d="M11 ${y} C14.5 ${y - 4} 18.5 ${y - 4} 22 ${y} C25.5 ${y + 4} 29.5 ${y + 4} 33 ${y} C36.5 ${y - 4} 40.5 ${y - 4} 44 ${y} C47.5 ${y + 4} 51 ${y + 4} 53 ${y + 1}" fill="none" stroke="#e8f7ff" stroke-width="2.6"/>`,
      )
      .join('')}`,

  desert: `<circle cx="45" cy="17" r="8.5" fill="url(#ag-yellow)"/>
    <path d="M4 46 C13 33 25 31 35 39 C43 31 54 31 60 39 V52 H4 Z" fill="#e7cb92"/>
    <path d="M27 49 V33.5 C27 30.5 32 30.5 32 33.5 V49 Z" fill="url(#ag-green)" stroke-width="1.6"/>
    <path d="M27 41 H23.5 C22 41 21.5 40 21.5 38.5 V35 M32 38.5 H35.5 C37 38.5 37.5 37.5 37.5 36 V32.5" fill="none" stroke-width="4.4"/>
    <path d="M27 41 H23.5 C22 41 21.5 40 21.5 38.5 V35 M32 38.5 H35.5 C37 38.5 37.5 37.5 37.5 36 V32.5" fill="none" stroke="#3f9a4e" stroke-width="2"/>
    <path d="M4 57 C12 45 28 43 40 51 C48 47 56 48 60 53 V57 C40 60 24 60 4 57 Z" fill="url(#ag-sand)"/>`,

  hex: `${shadow(32, 55, 25, 4)}
    <path d="M53.6 36 L32 44 V52 L53.6 44 Z" fill="url(#ag-dark)"/>
    <path d="M32 44 L10.4 36 V44 L32 52 Z" fill="#8b552a"/>
    <path d="M32 12 L53.6 20 V36 L32 44 L10.4 36 V20 Z" fill="url(#ag-green)"/>
    ${[
      [24, 31],
      [36, 25],
      [42, 34],
    ]
      .map(([x, y]) => `<path d="M${x} ${y} V${y + 3}" stroke-width="1.8"/><path d="M${x} ${y - 10} L${x + 5} ${y} H${x - 5} Z" fill="url(#ag-pine)" stroke-width="1.4"/>`)
      .join('')}
    ${shine('M13 21.5 L30.5 15', 1.6)}`,

  number: `${shadow(32, 57, 18)}
    <circle cx="32" cy="30" r="22" fill="url(#ag-parch)"/>
    <circle cx="32" cy="30" r="17.5" fill="none" stroke="#c9a96a" stroke-width="1.4"/>
    <text x="32" y="38" text-anchor="middle" font-size="25" font-weight="900" font-family="system-ui, sans-serif" fill="#c0281d" stroke="none">8</text>
    ${[24, 28, 32, 36, 40].map((x) => `<circle cx="${x}" cy="44" r="1.7" fill="#c0281d" stroke="none"/>`).join('')}`,

  eraser: `${shadow(32, 58, 23)}
    <g transform="rotate(-24 32 36)">
      <path d="M10 27 H38 V45 H10 C8.5 45 7 43.5 7 42 V30 C7 28.5 8.5 27 10 27 Z" fill="url(#ag-pink)"/>
      <path d="M38 27 H54 C55.5 27 57 28.5 57 30 V42 C57 43.5 55.5 45 54 45 H38 Z" fill="url(#ag-blue)"/>
      ${shine('M11 31 H35', 1.6)}
    </g>
    <circle cx="12" cy="55" r="1.8" fill="#f39bb0" stroke-width="1"/><circle cx="18" cy="57" r="1.4" fill="#f39bb0" stroke-width="1"/>`,

  // Screens and settings
  palette: `${shadow(32, 59, 24)}
    <path d="M32 7 C16 7 6 18 6 31 C6 44 16 54 30 54 C35 54 36.5 50 34.5 47 C32.5 44 33.5 40 38.5 40 H45 C53 40 58 35 58 28 C58 16 46 7 32 7 Z M49 29 A4.2 3.6 0 1 0 40.6 29 A4.2 3.6 0 1 0 49 29 Z" fill="url(#ag-wood)" fill-rule="evenodd"/>
    ${(
      [
        [19, 21, 'red'],
        [31.5, 15, 'yellow'],
        [44, 18.5, 'blue'],
        [15.5, 34, 'green'],
        [22, 44.5, 'grape'],
      ] as const
    )
      .map(([x, y, c]) => `<circle cx="${x}" cy="${y}" r="4.6" fill="url(#ag-${c})" stroke-width="1.5"/>`)
      .join('')}`,

  sound: `${shadow(27, 59, 18)}
    <path d="M8 24 H18 L32 12 V52 L18 40 H8 C6.5 40 6 39 6 37.5 V26.5 C6 25 6.5 24 8 24 Z" fill="url(#ag-gold)"/>
    <path d="M40 23 C44 27 44 37 40 41 M46.5 16 C53.5 23 53.5 41 46.5 48" fill="none" stroke-width="5.4"/>
    <path d="M40 23 C44 27 44 37 40 41 M46.5 16 C53.5 23 53.5 41 46.5 48" fill="none" stroke="${GOLD}" stroke-width="2.6"/>
    ${shine('M10 27.5 H17', 1.6)}`,

  music: `${shadow(32, 59, 20)}
    <path d="M24 16 L52 9 V17 L24 24 Z" fill="url(#ag-gold)"/>
    <path d="M25 18 V45 M51 11 V39" stroke-width="4.4"/>
    <path d="M25 18 V45 M51 11 V39" stroke="${GOLD}" stroke-width="2"/>
    <ellipse cx="18.5" cy="46" rx="7.5" ry="5.6" transform="rotate(-20 18.5 46)" fill="url(#ag-gold)"/>
    <ellipse cx="44.5" cy="40" rx="7.5" ry="5.6" transform="rotate(-20 44.5 40)" fill="url(#ag-gold)"/>
    ${shine('M13.5 44.5 C14.5 42 16.5 40.8 19 40.6', 1.4)}${shine('M39.5 38.5 C40.5 36 42.5 34.8 45 34.6', 1.4)}`,

  copy: `${shadow(34, 59, 18)}
    <rect x="9" y="6" width="31" height="39" rx="4" fill="url(#ag-parch)"/>
    <path d="M15 15 H33 M15 21 H33 M15 27 H28" stroke="#9d8450" stroke-width="1.4"/>
    <rect x="24" y="18" width="31" height="39" rx="4" fill="url(#ag-parch)"/>
    <path d="M30 27 H48 M30 33 H48 M30 39 H48 M30 45 H42" stroke="#9d8450" stroke-width="1.4"/>`,

  share: `${shadow(32, 59, 22)}
    <path d="M10 30 V49 C10 52 12 54 15 54 H49 C52 54 54 52 54 49 V30" fill="none" stroke-width="7"/>
    <path d="M10 30 V49 C10 52 12 54 15 54 H49 C52 54 54 52 54 49 V30" fill="none" stroke="#c4ceda" stroke-width="3.4"/>
    <path d="M32 5 L47 20 H37.5 V40 H26.5 V20 H17 Z" fill="url(#ag-green)"/>
    ${shine('M29.5 22 V37', 1.6)}`,

  undo: `${shadow(32, 58, 18)}${UNDO_ARROW}`,
  redo: `${shadow(32, 58, 18)}<g transform="matrix(-1 0 0 1 64 0)">${UNDO_ARROW}</g>`,

  // Development cards
  scout:`${shadow(32, 58, 18)}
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

  peddler: `${shadow(30, 58, 25)}
    <path d="M44 34 L61 25" stroke-width="4.6"/>
    <path d="M44 34 L61 25" stroke="#dba46a" stroke-width="2.2"/>
    <path d="M13 44 L10 56" stroke-width="3.4"/>
    <path d="M12 23 C10 16 13.5 11 18 10 L17 7 H23 L22 10 C26.5 11 29.5 16 28 23 Z" fill="url(#ag-burlap)"/>
    <path d="M17.5 10.5 C19.5 11.6 21.5 11.6 23 10.5" fill="none" stroke="#c0281d" stroke-width="2"/>
    <path d="M30 23 C27.5 20 28 15 31.5 13.5 V11 H36.5 V13.5 C40 15 40.5 20 38 23 Z" fill="url(#ag-brick)"/>
    <ellipse cx="45" cy="19.5" rx="6.5" ry="4" fill="url(#ag-blue)"/>
    <path d="M40 19.5 H50" stroke="${GOLD}" stroke-width="1.4"/>
    <path d="M6 23 H48 L44 44 H10 Z" fill="url(#ag-wood)"/>
    <path d="M7.8 30 H46.6 M9.2 37 H45.2" stroke="#7a4a22" stroke-opacity=".55" stroke-width="1.2"/>
    ${wheel(27, 45, 10)}
    ${shine('M10 26 H24', 1.6)}`,

  levy: `${shadow(32, 58, 26)}
    <path d="M9 33 V27 C9 18 55 18 55 27 V33 Z" fill="url(#ag-dark)"/>
    <rect x="9" y="32" width="46" height="23" rx="2" fill="url(#ag-wood)"/>
    <path d="M9 41 H55" stroke="#7a4a22" stroke-opacity=".5" stroke-width="1.2"/>
    <path d="M15 22.6 V55 M49 22.6 V55" stroke-width="6.4"/>
    <path d="M15 22.6 V55 M49 22.6 V55" stroke="#8d97aa" stroke-width="3.6"/>
    <rect x="26" y="35" width="12" height="13" rx="2" fill="url(#ag-gold)"/>
    <circle cx="32" cy="40" r="2" fill="${INK}" stroke="none"/><path d="M31 41 H33 L33.8 45 H30.2 Z" fill="${INK}" stroke="none"/>
    <path d="M25 22.2 H39" stroke-width="3.4"/>
    <circle cx="32" cy="10" r="7" fill="url(#ag-gold)"/><circle cx="32" cy="10" r="4" fill="none" stroke-width="1.1"/>
    <path d="M21 6 L24 9 M43 6 L40 9 M19 13 H23 M45 13 H41" stroke-width="1.6"/>
    ${shine('M13 29 C14 25.5 18 23.5 22 22.6', 1.6)}`,

  wharf: `${shadow(32, 59, 27)}
    <rect x="9" y="44" width="4" height="12" fill="url(#ag-dark)"/>
    <rect x="30" y="44" width="4" height="12" fill="url(#ag-dark)"/>
    <rect x="51" y="44" width="4" height="12" fill="url(#ag-dark)"/>
    <path d="M3 51 C9 48 13 48 18 51 C23 54 27 54 32 51 C37 48 41 48 46 51 C51 54 55 54 61 51 V58 C55 61 9 61 3 58 Z" fill="url(#ag-sea)"/>
    <rect x="4" y="40" width="56" height="5" rx="1" fill="url(#ag-wood)"/>
    <path d="M12 40 V10 M12 12 L50 8 M12 24 L26 10.5" fill="none" stroke-width="5.4"/>
    <path d="M12 40 V10 M12 12 L50 8 M12 24 L26 10.5" fill="none" stroke="#dba46a" stroke-width="2.8"/>
    <path d="M46 9 V18 M42 22 L46 18 L50 22" fill="none" stroke-width="1.4"/>
    <rect x="38" y="22" width="16" height="14" rx="1" fill="url(#ag-wood)"/>
    <path d="M38 22 L54 36 M54 22 L38 36" stroke="#7a4a22" stroke-opacity=".6" stroke-width="1.4"/>
    <rect x="38" y="22" width="16" height="14" rx="1" fill="none"/>
    <path d="M19 40 C17.5 35 17.5 30 19 25 H29 C30.5 30 30.5 35 29 40 Z" fill="url(#ag-wood)"/>
    <path d="M18.3 29 H29.7 M18.3 36 H29.7" stroke-width="1.6"/>`,

  broker: `${shadow(32, 58, 26)}
    <path d="M2 44 L14 34 L22 44 L10 54 Z" fill="url(#ag-blue)"/>
    <path d="M62 44 L50 34 L42 44 L54 54 Z" fill="url(#ag-red)"/>
    <path d="M12.6 35.6 L20.4 45.4 M51.4 35.6 L43.6 45.4" stroke="${GOLD}" stroke-width="2.2"/>
    <path d="M17 38 C22 31 30 28 38 29 L47 36 C46 43 40 47 32 47 C26 47 21 44 19 41 Z" fill="#f2c79b"/>
    <path d="M28 31 C32 29.5 36 30 38 32.5 C36.5 34.5 33 34.5 30 33.5" fill="#f2c79b" stroke-width="1.6"/>
    <path d="M30 38 C33 37 37 37.5 40 39.5 M28.5 42 C31.5 41 35 41.5 38 43.5" fill="none" stroke-width="1.4"/>
    <circle cx="32" cy="15" r="8" fill="url(#ag-gold)"/><circle cx="32" cy="15" r="4.8" fill="none" stroke-width="1.1"/>
    ${twinkle(46, 10, 3.2)}${twinkle(18, 12, 2.4)}`,

  convoy: `${shadow(30, 59, 26)}
    <g transform="translate(24 2) scale(.62)">${BOAT}</g>
    <path d="M30 33.5 C34 31.5 37 31.5 41 33.5 C45 35.5 48 35.5 52 33.5 C55 31.5 58 31.5 61 33.5" fill="none" stroke="#1f6fae" stroke-width="1.6"/>
    <g transform="translate(0 13) scale(.8)">${BOAT}</g>
    <path d="M3 52 C8 49 12 49 17 52 C22 55 26 55 31 52 C36 49 40 49 45 52 C50 55 54 55 61 52 V58 C55 61 9 61 3 58 Z" fill="url(#ag-sea)"/>`,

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

  stormcaller: `${shadow(32, 59, 25)}
    <g transform="translate(-3 -1) scale(.82)">${BANDIT}</g>
    <path d="M45 38.5 C39 42 38 52.5 41.5 56.5 C45.5 59.5 54.5 59.5 58.5 56.5 C62 52.5 61 42 55 38.5 Z" fill="url(#ag-cloth)"/>
    <path d="M44.5 38.5 C47 36 53 36 55.5 38.5" fill="none" stroke-width="1.6"/>
    <path d="M45.5 39.6 H54.5" stroke="#c0281d" stroke-width="2.2"/>
    <circle cx="47.5" cy="33.5" r="3.6" fill="url(#ag-gold)" stroke-width="1.3"/>
    <circle cx="54.5" cy="31.5" r="3.2" fill="url(#ag-gold)" stroke-width="1.3"/>
    ${twinkle(59, 26, 2.4)}`,

  turncoat: `${shadow(32, 59, 23)}
    <path d="M19 11 H45 L56 54 C49 57 41 57 35 55 C29 57 17 57 8 54 Z" fill="url(#ag-red)"/>
    <path d="M24 16 L19 52 M31 17 L29 55 M37 17 L38 54" stroke="#7d1a12" stroke-opacity=".5" stroke-width="1.3"/>
    <path d="M40 11 H45 L56 54 C52 55.6 47 56.2 42 55.7 C46 41 44 25 40 11 Z" fill="url(#ag-blue)"/>
    <path d="M43 15 C46.5 28 48 41 45.5 53" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="1.4"/>
    <path d="M16 11 C22 16.5 42 16.5 48 11 L46 6 C39 10 25 10 18 6 Z" fill="url(#ag-gold)"/>
    <circle cx="32" cy="14" r="3.6" fill="url(#ag-blue)" stroke-width="1.5"/>
    <path d="M6 34 C4 27 7 21 13 19" fill="none" stroke-width="4.4"/>
    <path d="M6 34 C4 27 7 21 13 19" fill="none" stroke="${GOLD}" stroke-width="2.2"/>
    <path d="M11 14.5 L17.5 19 L10.5 22.5 Z" fill="${GOLD}" stroke-width="1.3"/>`,

  envoy: `${shadow(32, 59, 22)}
    <path d="M15 41 L3 37 L5 46 L16 45 Z" fill="url(#ag-cloud)"/>
    <path d="M13 42 C19 34 29 31 38 32 C42 32.5 45 29.5 46.5 25.5 C48 21 54 20 57 23.5 L62 25.5 L57.2 27.5 C56.5 35 50 42 40 44.5 C31 46.5 21 46 13 42 Z" fill="url(#ag-cloud)"/>
    <path d="M22 37 C19 26 23 14 34 6 C34.5 14 37.5 21 41 31 C35 34.5 28 36.5 22 37 Z" fill="url(#ag-cloud)"/>
    <path d="M27 32 C26 25 28 18 32 13 M32 33 C31.5 27 33 22 35.5 18" fill="none" stroke-opacity=".45" stroke-width="1.2"/>
    <circle cx="53" cy="24.5" r="1.4" fill="${INK}" stroke="none"/>
    <path d="M57 23.5 L62 25.5 L57.2 27.5 Z" fill="url(#ag-gold)" stroke-width="1.2"/>
    <path d="M59 27 C57.5 33 54 37.5 49.5 40" fill="none" stroke="#2c8a45" stroke-width="1.8"/>
    ${[[57.5, 31.5, 30], [54.5, 36, 50], [51, 39, 70]].map(([x, y, a]) => `<ellipse cx="${x}" cy="${y}" rx="3.6" ry="1.7" transform="rotate(${a} ${x} ${y})" fill="url(#ag-leaf)" stroke-width="1.1"/>`).join('')}`,

  ambush: `${shadow(32, 59, 27)}
    <g transform="translate(40 40) rotate(-140) scale(.75)">${SWORD}</g>
    <path d="M6 56 C2 49 6 42 13 43 C12 35 20 30 27 34 C30 27 40 27 42 34 C48 30 57 35 55 42 C61 44 62 53 57 56 Z" fill="url(#ag-leaf)"/>
    <path d="M12 50 C14 47 17 46.5 19 47.5 M44 46 C47 44 50 44.5 52 46 M27 53 C30 51 33 51 35 52" fill="none" stroke="#14492a" stroke-width="1.4"/>
    <ellipse cx="25" cy="43" rx="3.6" ry="2.6" fill="#fff3a0" stroke-width="1.3"/><ellipse cx="35" cy="43" rx="3.6" ry="2.6" fill="#fff3a0" stroke-width="1.3"/>
    <circle cx="26" cy="43.3" r="1.3" fill="${INK}" stroke="none"/><circle cx="36" cy="43.3" r="1.3" fill="${INK}" stroke="none"/>
    <path d="M21 39.5 L28 41 M39 39.5 L32 41" stroke-width="1.8"/>`,

  unrest: `${shadow(32, 59, 24)}
    <g transform="rotate(28 32 40)">
      <rect x="30" y="20" width="4.4" height="40" rx="1.6" fill="url(#ag-wood)"/>
      <path d="M22 21 H42.4" stroke-width="4.4"/>
      <path d="M22 21 H42.4" stroke="#bcc8d6" stroke-width="2.2"/>
      <path d="M23 21 V7 L21.5 4 M32.2 21 V4 M41.4 21 V7 L43 4" fill="none" stroke-width="3.8"/>
      <path d="M23 21 V7 L21.5 4 M32.2 21 V4 M41.4 21 V7 L43 4" fill="none" stroke="#bcc8d6" stroke-width="1.8"/>
    </g>
    <g transform="rotate(-24 32 44)">
      <path d="M29 31 H35 L33.6 60 H30.4 Z" fill="url(#ag-wood)"/>
      <path d="M25 26 H39 L36 33 H28 Z" fill="url(#ag-iron)"/>
      <path d="M32 2 C35.5 8 43.5 11 43 20 C42.5 25.5 38 28.5 32 28.5 C26 28.5 21.5 25.5 21 20 C20.5 13.5 25.5 11 26.5 6.5 C29 10 29.5 12.5 30.8 13.5 C33 9.5 30.5 5.5 32 2 Z" fill="url(#ag-fire)"/>
      <path d="M32 12.5 C33.5 17 37.5 18.5 37 23 C36.7 25.6 34.6 27 32 27 C29.4 27 27.2 25.6 27 23 C26.8 20.5 29 19.5 29.5 17.5 C31 19.2 31.2 20 32 20.5 C32.8 18 31.6 15 32 12.5 Z" fill="#fff3a0" stroke="none"/>
    </g>`,

  informer: `${shadow(32, 59, 23)}
    <path d="M9 59 C10 47 17 40 24 38 L32 47 L40 38 C47 40 54 47 55 59 Z" fill="url(#ag-storm)"/>
    <path d="M20 27 C20 38 25.5 44 32 44 C38.5 44 44 38 44 27 Z" fill="url(#ag-face)"/>
    <path d="M24 38 L19 52 L32 47 Z M40 38 L45 52 L32 47 Z" fill="url(#ag-slate)"/>
    <ellipse cx="26.5" cy="33" rx="3.2" ry="1.9" fill="#fff3a0" stroke="none"/><ellipse cx="37.5" cy="33" rx="3.2" ry="1.9" fill="#fff3a0" stroke="none"/>
    <circle cx="27.5" cy="33" r="1" fill="${INK}" stroke="none"/><circle cx="38.5" cy="33" r="1" fill="${INK}" stroke="none"/>
    <ellipse cx="32" cy="25" rx="25" ry="5.5" fill="url(#ag-dark)"/>
    <path d="M18 25 C17 14 22 7 32 7 C42 7 47 14 46 25 C40 27 24 27 18 25 Z" fill="url(#ag-dark)"/>
    <path d="M32 8 C30 12 30 15 32 17" fill="none" stroke-opacity=".5" stroke-width="1.3"/>
    <path d="M18.4 20 C25 22.4 39 22.4 45.6 20 L46 24.5 C40 26.6 24 26.6 18 24.5 Z" fill="url(#ag-red)" stroke-width="1.5"/>
    ${shine('M22 17.5 C22 13 25 10 28.5 9', 1.6)}`,

  feast: `${shadow(31, 59, 28)}
    <ellipse cx="28" cy="50" rx="24" ry="6.5" fill="url(#ag-steel)"/>
    <ellipse cx="28" cy="49" rx="18" ry="4" fill="none" stroke-opacity=".35" stroke-width="1.2"/>
    ${[[40, 40], [45, 41.5], [37.5, 45], [42.5, 46], [47.5, 46.5]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.5" fill="url(#ag-grape)" stroke-width="1.3"/>`).join('')}
    <path d="M42 36.5 C42 34.5 43 33 45 32.5" fill="none" stroke-width="1.7"/>
    <path d="M19 37 L10 30" stroke-width="5"/><path d="M19 37 L10 30" stroke="#fff6e6" stroke-width="2.6"/>
    <circle cx="10.5" cy="26.8" r="2.7" fill="#fff6e6" stroke-width="1.4"/><circle cx="7" cy="30.2" r="2.7" fill="#fff6e6" stroke-width="1.4"/>
    <path d="M30 49.5 C37 47 39.5 37.5 32 33 C25 29 16.5 33.5 17.5 41 C18 46.5 24 51.5 30 49.5 Z" fill="url(#ag-brick)"/>
    <path d="M23 37 C25 35.4 28 35 30.5 35.8" fill="none" stroke="#ffdcc8" stroke-opacity=".8" stroke-width="1.6"/>
    <path d="M44 4 H62 C62 15 58 21 53 21 C48 21 44 15 44 4 Z" fill="url(#ag-gold)"/>
    <path d="M45.4 8 H60.6 C60.1 14.5 57.5 18.5 53 18.5 C48.5 18.5 45.9 14.5 45.4 8 Z" fill="url(#ag-grape)" stroke-width="1.2"/>
    <rect x="51.5" y="21" width="3" height="18" fill="url(#ag-gold)" stroke-width="1.4"/>
    <ellipse cx="53" cy="40" rx="7" ry="2.6" fill="url(#ag-gold)"/>
    ${shine('M47 6.5 C47 10.5 48 13.5 49.5 15.5', 1.4)}`,

  // Lore Hall cards
  assay: `${shadow(32, 58, 18)}
    <path d="M27 9 H37 V22 L50 46 C52 50 50 54.5 46 54.5 H18 C14 54.5 12 50 14 46 L27 22 Z" fill="url(#ag-glass)"/>
    <path d="M19.4 36 H44.6 L50 46 C52 50 50 54.5 46 54.5 H18 C14 54.5 12 50 14 46 Z" fill="url(#ag-potion)"/>
    <path d="M27 9 H37 V22 L50 46 C52 50 50 54.5 46 54.5 H18 C14 54.5 12 50 14 46 L27 22 Z" fill="none"/>
    <rect x="25" y="6" width="14" height="4.5" rx="2" fill="url(#ag-glass)"/>
    <circle cx="27" cy="45" r="2.4" fill="#e9ffd6" stroke="none"/><circle cx="36" cy="48.5" r="1.6" fill="#e9ffd6" stroke="none"/><circle cx="33" cy="41" r="1.2" fill="#e9ffd6" stroke="none"/>
    <circle cx="38" cy="2.6" r="1.7" fill="#c6f7a6" stroke-width="1"/><circle cx="43" cy="7" r="1.2" fill="#c6f7a6" stroke-width="1"/>
    ${shine('M30 12.5 V22.5 L22 38', 2)}`,

  harvest: `${shadow(32, 59, 25)}
    <path d="M13 34 C13 2 51 2 51 34" fill="none" stroke-width="6.4"/>
    <path d="M13 34 C13 2 51 2 51 34" fill="none" stroke="#c98f55" stroke-width="3"/>
    ${[
      [16, 24],
      [21, 22.5],
      [13.5, 28.5],
      [18.5, 28],
      [23.5, 27],
    ]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.8" fill="url(#ag-grape)" stroke-width="1.3"/>`)
      .join('')}
    <path d="M45.5 12 C48.5 12 49.5 15.5 49 17.5 C52.5 20 54 26 50.5 30 C47.5 33 41.5 32.5 40 28.5 C38.5 24.5 41 20 43.5 17.5 C42.5 15 43 12 45.5 12 Z" fill="url(#ag-yellow)"/>
    <circle cx="32" cy="23" r="9.5" fill="url(#ag-red)"/>
    <path d="M32 14.5 C32 11.5 33 9.5 35.5 8" fill="none" stroke-width="2"/>
    <ellipse cx="38.5" cy="10.5" rx="4" ry="2" transform="rotate(-25 38.5 10.5)" fill="url(#ag-leaf)" stroke-width="1.3"/>
    ${shine('M26 21 C26 18.5 27.5 16.5 30 16', 1.8)}
    <path d="M9.5 37 H54.5 L50 55.5 Q49.5 57 47.5 57 H16.5 Q14.5 57 14 55.5 Z" fill="url(#ag-burlap)"/>
    <path d="M11 43.5 H53 M12.5 50 H51.5" fill="none" stroke="#8a5d2c" stroke-opacity=".6" stroke-width="1.3"/>
    <path d="M20 37 L21 57 M28 37 L28.4 57 M36 37 L35.6 57 M44 37 L43 57" fill="none" stroke="#8a5d2c" stroke-opacity=".45" stroke-width="1.2"/>
    <rect x="6" y="31" width="52" height="7" rx="3.5" fill="url(#ag-wood)"/>`,

  // Surveyors (keyed 'scholar', the card it replaced): a sighting scope on a tripod, and a ranging pole down the new road.
  scholar: `${shadow(31, 58, 26)}
    <path d="M5 57 C11 47 53 47 59 57 Z" fill="url(#ag-green)"/>
    <path d="M24 56.5 C28 52.5 40 51.5 51 51" fill="none" stroke="#f0dba6" stroke-width="3" stroke-dasharray="4 3"/>
    <path d="M24 27 L28.5 50" fill="none" stroke-width="5"/>
    <path d="M24 27 L28.5 50" fill="none" stroke="#a8693a" stroke-width="2.4"/>
    <path d="M22.5 27 L12 55 M25.5 27 L36 55" fill="none" stroke-width="5.4"/>
    <path d="M22.5 27 L12 55 M25.5 27 L36 55" fill="none" stroke="#dba46a" stroke-width="2.8"/>
    <path d="M18 22.5 H30 L28 28.5 H20 Z" fill="url(#ag-dark)"/>
    <rect x="18" y="8.5" width="12" height="4.5" rx="2.2" fill="url(#ag-blue)" stroke-width="1.2"/>
    <circle cx="24.5" cy="10.7" r="1.1" fill="#fff" stroke="none"/>
    <rect x="10" y="12.5" width="28" height="10" rx="2.5" fill="url(#ag-gold)"/>
    <rect x="5" y="14" width="6" height="7" rx="1.5" fill="url(#ag-dark)"/>
    <rect x="37" y="10.5" width="7" height="14" rx="2" fill="url(#ag-gold)"/>
    ${shine('M13 15 H34', 1.6)}
    <rect x="50" y="22" width="4.5" height="31" rx="1.5" fill="#fff6e6"/>
    <path d="M50 29 H54.5 V36 H50 Z M50 43 H54.5 V50 H50 Z" fill="url(#ag-red)" stroke="none"/>
    <rect x="50" y="22" width="4.5" height="31" rx="1.5" fill="none"/>
    <path d="M54.5 22.5 L61 25.5 L54.5 28.5 Z" fill="url(#ag-yellow)" stroke-width="1.4"/>`,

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

  omen: `${shadow(32, 59, 18)}
    <path d="M17 57 L21 46 H43 L47 57 Z" fill="url(#ag-gold)"/>
    <path d="M19 51.5 H45" stroke-opacity=".4" stroke-width="1.2"/>
    <circle cx="32" cy="28" r="19" fill="url(#ag-glass)"/>
    <circle cx="32" cy="28" r="19" fill="url(#ag-grape)" fill-opacity=".3" stroke="none"/>
    <g transform="rotate(14 32 30)">
      <rect x="24" y="22" width="16" height="16" rx="3.5" fill="url(#ag-cloth)" stroke-width="1.6"/>
      ${pips(24, 22, 16, 5, INK)}
    </g>
    ${shine('M19 22 C20 16 24 12 29 11', 2)}
    ${twinkle(53, 9, 3.6)}${twinkle(11, 12, 2.6)}${twinkle(50, 44, 2.2)}`,

  scaffold: `${shadow(32, 59, 28)}
    <path d="M15 56 V30 L19 27 V24 H26 V30 H33 V22 H40 V27 L44 30 H49 V56 Z" fill="url(#ag-stone)"/>
    <path d="M15 38 H49 M15 47 H49 M24 30 V38 M37 30 V38 M20 38 V47 M31 38 V47 M42 38 V47 M26 47 V56 M37 47 V56" stroke="#7d7262" stroke-opacity=".7" stroke-width="1.2"/>
    <path d="M9 57 V9 M55 57 V9 M6 20 H58 M9 57 L24 40 M55 40 L40 20" fill="none" stroke-width="5"/>
    <path d="M9 57 V9 M55 57 V9 M6 20 H58 M9 57 L24 40 M55 40 L40 20" fill="none" stroke="#dba46a" stroke-width="2.6"/>
    <rect x="4" y="37" width="56" height="4.5" rx="1" fill="url(#ag-wood)" stroke-width="1.5"/>
    <path d="M26 20 V27" stroke-width="1.4"/>
    <path d="M22 27 H30 L29 33 H23 Z" fill="url(#ag-iron)" stroke-width="1.4"/>`,

  tinkerer: `${shadow(32, 58, 26)}
    ${token(16, 33, '5')}${token(48, 33, '9')}
    <path d="M18 18 C24 7 40 7 46 18" fill="none" stroke-width="5"/>
    <path d="M18 18 C24 7 40 7 46 18" fill="none" stroke="${GOLD}" stroke-width="2.6"/>
    <path d="M41 16 L47.5 23 L51 13.5 Z" fill="${GOLD}" stroke-width="1.4"/>
    <path d="M46 48 C40 59 24 59 18 48" fill="none" stroke-width="5"/>
    <path d="M46 48 C40 59 24 59 18 48" fill="none" stroke="${GOLD}" stroke-width="2.6"/>
    <path d="M23 50 L16.5 43 L13 52.5 Z" fill="${GOLD}" stroke-width="1.4"/>`,

  canals: `${shadow(32, 59, 27)}
    ${wheat(13, 44, 16, 15)}${wheat(24, 44, 24, 10)}${wheat(35, 44, 32, 15)}
    <path d="M3 44 C15 41 25 47 37 44 C47 41.5 54 45 61 43 V52 C54 54 47 50.5 37 53 C25 56 15 50 3 53 Z" fill="url(#ag-sea)"/>
    <path d="M3 44 C15 41 25 47 37 44 C47 41.5 54 45 61 43 M3 53 C15 50 25 56 37 53 C47 50.5 54 54 61 52" fill="none" stroke-width="4.6"/>
    <path d="M3 44 C15 41 25 47 37 44 C47 41.5 54 45 61 43 M3 53 C15 50 25 56 37 53 C47 50.5 54 54 61 52" fill="none" stroke="#c8bfae" stroke-width="2.4"/>
    <path d="M10 48.5 C13 47 16 47.5 19 48.6 M40 47.6 C43 46.6 46 46.8 49 47.8" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="1.4"/>
    <path d="M50 6 C54 12 57.5 16.5 57.5 21 C57.5 25.5 54 28.5 50 28.5 C46 28.5 42.5 25.5 42.5 21 C42.5 16.5 46 12 50 6 Z" fill="url(#ag-sea)"/>
    ${shine('M46.5 20 C46.5 17.5 47.5 15.5 49 13.5', 1.6)}`,

  shafts: `${shadow(32, 59, 28)}
    <path d="M3 44 H61 V57 H3 Z" fill="url(#ag-sand)"/>
    <path d="M23 44 H41 V57 H23 Z" fill="url(#ag-face)"/>
    <path d="M17 45 L28 9 M47 45 L36 9 M22 30 H42" fill="none" stroke-width="5"/>
    <path d="M17 45 L28 9 M47 45 L36 9 M22 30 H42" fill="none" stroke="#dba46a" stroke-width="2.6"/>
    <rect x="24" y="5" width="16" height="5" rx="1.5" fill="url(#ag-wood)"/>
    <circle cx="32" cy="12" r="5.2" fill="url(#ag-iron)"/><circle cx="32" cy="12" r="1.8" fill="url(#ag-gold)" stroke-width="1.2"/>
    <path d="M32 17 V35" stroke-width="1.4"/>
    <path d="M26 35 L28.5 31 L32 33 L35 30 L38 35 Z" fill="url(#ag-slate)" stroke-width="1.3"/>
    <path d="M25 35 H39 L37 44 H27 Z" fill="url(#ag-iron)"/>
    <path d="M47 57 L49 49 L55 45 L60 48 L61 57 Z" fill="url(#ag-iron)"/>
    <path d="M49 49 L55 45 L60 48 L54 51 Z" fill="#c9d3e0" stroke-width="1.3"/>
    <path d="M4 57 L5 51 L10 48 L15 51 L16 57 Z" fill="url(#ag-iron)"/>
    ${twinkle(54, 53, 2.4)}`,

  blueprints: `${shadow(32, 59, 26)}
    <path d="M8 13 H56 V56 H8 Z" fill="url(#ag-blue)"/>
    <path d="M8 21 H56 M8 29 H56 M8 37 H56 M8 45 H56 M16 13 V56 M24 13 V56 M32 13 V56 M40 13 V56 M48 13 V56" stroke="#fff" stroke-opacity=".2" stroke-width="1"/>
    <path d="M13 47 V31 L22 23 L31 31 V47 Z M31 47 V20 H35 V23 H39 V20 H43 V23 H47 V20 H51 V47 Z M37.5 47 V42 C37.5 38.5 44.5 38.5 44.5 42 V47" fill="none" stroke="#fff" stroke-width="1.6"/>
    <rect x="19" y="35" width="6" height="6" fill="none" stroke="#fff" stroke-width="1.4"/>
    <path d="M13 51.5 H51 M13 49.5 V53.5 M51 49.5 V53.5" stroke="#fff" stroke-width="1.2"/>
    <rect x="4" y="8" width="56" height="8" rx="4" fill="url(#ag-blue)"/>
    ${shine('M8 10.5 H56', 1.4)}`,

  forge: `${shadow(32, 59, 26)}
    <rect x="23" y="45" width="18" height="12" rx="1.5" fill="url(#ag-wood)"/>
    <path d="M23 50.5 H41" stroke="#7a4a22" stroke-opacity=".55" stroke-width="1.2"/>
    <path d="M6 29 H46 L60 25 C59 31 54 35 46 36 L41 38 V41 L45 45 H19 L23 41 V38 L16 35.5 C10 34.5 6 32.5 6 29 Z" fill="url(#ag-iron)"/>
    ${shine('M9 31.5 H44', 1.6)}
    <g transform="translate(22 17) rotate(-35)">
      <rect x="4" y="-2.2" width="28" height="4.4" rx="1.6" fill="url(#ag-wood)"/>
      <rect x="-5" y="-10" width="10" height="20" rx="2" fill="url(#ag-steel)"/>
    </g>
    ${twinkle(11, 23, 3.2)}${twinkle(35, 24, 2.6)}${twinkle(7, 15, 2.2)}`,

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

/** One drawing as an SVG document of its own, to draw on a canvas. */
export const artSvg = (id: ArtId): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="128" height="128"><defs>${GRADIENTS}</defs><g stroke="${INK}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">${DRAWINGS[id]}</g></svg>`;

/** Every drawing, for checks. */
export const ART_IDS = Object.keys(DRAWINGS) as ArtId[];
