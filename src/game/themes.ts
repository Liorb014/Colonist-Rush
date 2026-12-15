/**
 * Map of the Week: a themed map that changes every Monday. Each theme has its
 * own shape, its own mix of tiles and its own harbors, and is grown afresh
 * (shuffled tiles, numbers and coastline) for every game.
 */
import { HEX_DIRS, SIDE_DIRS, axialDist, cellKey, growBlob, harborTypes, hexToPixel, placeNumbers, type BoardSpec, type CellSpec, type DealOptions, type FixedHarbor } from './board';
import { shuffle, type Rng } from './rng';
import { RESOURCES, THEME_IDS, type HarborType, type MapSize, type Resource, type Terrain, type ThemeId } from './types';

type Cell = [number, number];

export interface ThemeInfo {
  name: string;
  icon: string;
  blurb: string;
  /** Ships sail on this theme's map. */
  seafaring: boolean;
  /** Part of the map starts under cloud. */
  fog: boolean;
}

export const THEME_INFO: Record<ThemeId, ThemeInfo> = {
  forest: {
    name: 'Enchanted Forest',
    icon: '🌲',
    blurb: 'Everyone starts in rings of deep forest. Only timber harbors line the outer coast, and clouds hide the heart of the woods.',
    seafaring: false,
    fog: true,
  },
  volcano: {
    name: 'Fire Mountain',
    icon: '🌋',
    blurb: 'An island around a smoking crater. Iron, clay and gold crowd the slopes, with iron and clay harbors on the shore.',
    seafaring: false,
    fog: false,
  },
  world: {
    name: 'Around the World',
    icon: '🌍',
    blurb: 'The map of the world: settle the big continents, then sail to Australia and Greenland for gold.',
    seafaring: true,
    fog: false,
  },
  twins: {
    name: 'Twin Kingdoms',
    icon: '⚔️',
    blurb: 'Two mirror-image islands with the very same tiles and numbers, and a gold islet in the strait between them.',
    seafaring: true,
    fog: false,
  },
  heart: {
    name: 'Sweetheart Island',
    icon: '💗',
    blurb: 'A heart-shaped island of meadows and fields, with a gold vein at its heart and sheep harbors along its shore.',
    seafaring: false,
    fog: false,
  },
  crescent: {
    name: 'Moonlit Bay',
    icon: '🌙',
    blurb: 'A crescent moon of an island. Clouds lie over its bay: sail in to find the islands hiding there.',
    seafaring: true,
    fog: true,
  },
  boot: {
    name: 'The Boot',
    icon: '🥾',
    blurb: 'An island shaped like Italy, rich in fields and meadows, with Sicily and Sardinia off its coast.',
    seafaring: true,
    fog: false,
  },
  star: {
    name: 'Starfall',
    icon: '⭐',
    blurb: 'A six-pointed star of an island. Where the star fell, in the middle, clouds of stardust hide gold. Every harbor trades 3:1.',
    seafaring: false,
    fog: true,
  },
};

const WEEK = 7 * 24 * 3600 * 1000;
/** The Monday the first theme had its week (Monday 00:00 UTC). */
const FIRST_WEEK = Date.UTC(2026, 11, 14);

/** Which theme is on this week. A new one starts every Monday at 00:00 UTC, in the order of THEME_IDS. */
export function weeklyTheme(now: number = Date.now()): ThemeId {
  const week = Math.floor((now - FIRST_WEEK) / WEEK);
  const n = THEME_IDS.length;
  return THEME_IDS[((week % n) + n) % n];
}

/** When the theme on at `now` gives way to the next one. */
export function nextThemeAt(now: number = Date.now()): number {
  return FIRST_WEEK + (Math.floor((now - FIRST_WEEK) / WEEK) + 1) * WEEK;
}

/** The cells of a theme's map, before numbers and harbors (unless the theme fixes them itself). */
export function themeSpec(theme: ThemeId, size: MapSize, rng: Rng, deal: DealOptions = {}): BoardSpec {
  const make = { forest, volcano, world, twins, heart, crescent, boot, star }[theme];
  return { ...make(size, rng, deal), map: 'weekly', theme };
}

// ------------------------------------------------------------- helpers

type Weights = Partial<Record<Terrain, number>>;

/**
 * `n` terrains in proportion to `weights`, with at least `min` of every
 * resource first (when there is room), shuffled.
 */
function mix(n: number, weights: Weights, rng: Rng, min = 0): Terrain[] {
  const out: Terrain[] = [];
  if (min > 0 && n >= RESOURCES.length * min) for (const r of RESOURCES) for (let i = 0; i < min; i++) out.push(r);
  const left = n - out.length;
  const kinds = Object.keys(weights) as Terrain[];
  const total = kinds.reduce((s, k) => s + (weights[k] ?? 0), 0);
  const exact = kinds.map((k) => ((weights[k] ?? 0) / total) * left);
  const counts = exact.map(Math.floor);
  // Largest remainders get the tiles still left over.
  const order = kinds.map((_, i) => i).sort((a, b) => exact[b] - counts[b] - (exact[a] - counts[a]));
  for (let i = 0; counts.reduce((s, c) => s + c, 0) < left; i++) counts[order[i % order.length]]++;
  kinds.forEach((k, i) => {
    for (let j = 0; j < counts[i]; j++) out.push(k);
  });
  return shuffle(out, rng);
}

/** The usual proportions of the five resources. */
const USUAL: Weights = { timber: 4, clay: 3, fiber: 4, grain: 4, iron: 3 };

/** Swaps `n` of the terrains for gold. */
function withGold(terrains: Terrain[], n: number, rng: Rng): Terrain[] {
  const out = [...terrains];
  for (const i of shuffle(out.map((_, i) => i), rng).slice(0, n)) out[i] = 'gold';
  return out;
}

/** Turns `n` random tiles of the list into Dunes. */
function withWaste(terrains: Terrain[], n: number, rng: Rng): Terrain[] {
  const out = [...terrains];
  for (const i of shuffle(out.map((_, i) => i), rng).slice(0, n)) out[i] = 'wasteland';
  return out;
}

const ringCells = (k: number): Cell[] => {
  if (k === 0) return [[0, 0]];
  const out: Cell[] = [];
  for (let q = -k; q <= k; q++) for (let r = -k; r <= k; r++) if (axialDist(q, r) === k) out.push([q, r]);
  return out;
};

const neighbours = ([q, r]: Cell): Cell[] => HEX_DIRS.map(([dq, dr]) => [q + dq, r + dr]);

/** Groups cells into pieces that touch. */
function components(cells: Cell[]): Cell[][] {
  const left = new Map(cells.map((c) => [cellKey(...c), c]));
  const out: Cell[][] = [];
  for (const start of cells) {
    if (!left.has(cellKey(...start))) continue;
    left.delete(cellKey(...start));
    const part: Cell[] = [start];
    for (let i = 0; i < part.length; i++) {
      for (const n of neighbours(part[i])) {
        const k = cellKey(...n);
        if (left.has(k)) {
          part.push(left.get(k)!);
          left.delete(k);
        }
      }
    }
    out.push(part);
  }
  return out.sort((a, b) => b.length - a.length);
}

/** Grows land outwards from `start` until it has `count` cells, keeping it compact but uneven. */
function growFrom(start: Cell[], count: number, allowed: (q: number, r: number) => boolean, rng: Rng): Cell[] {
  const blob = new Map(start.map((c) => [cellKey(...c), c]));
  while (blob.size < count) {
    const cand = new Map<string, { c: Cell; w: number }>();
    for (const c of blob.values()) {
      for (const n of neighbours(c)) {
        const k = cellKey(...n);
        if (blob.has(k) || cand.has(k) || !allowed(...n)) continue;
        const touching = neighbours(n).filter((m) => blob.has(cellKey(...m))).length;
        cand.set(k, { c: n, w: touching ** 3 });
      }
    }
    const list = [...cand.values()];
    if (!list.length) break;
    let roll = rng() * list.reduce((s, x) => s + x.w, 0);
    let chosen = list[list.length - 1];
    for (const x of list) {
      roll -= x.w;
      if (roll <= 0) {
        chosen = x;
        break;
      }
    }
    blob.set(cellKey(...chosen.c), chosen.c);
  }
  return [...blob.values()];
}

/** Every cell in the box around some land, `margin` cells wider on each side. */
function seaFrame(land: Cell[], margin = 1): Cell[] {
  const col = ([q, r]: Cell) => q + Math.floor(r / 2);
  const rows = land.map(([, r]) => r);
  const cols = land.map(col);
  const out: Cell[] = [];
  for (let r = Math.min(...rows) - margin; r <= Math.max(...rows) + margin; r++) {
    for (let c = Math.min(...cols) - margin; c <= Math.max(...cols) + margin; c++) out.push([c - Math.floor(r / 2), r]);
  }
  return out;
}

/** A shape drawn in a box `height` tall per unit of width, top left at (0, 0), y going down. */
type Shape = (u: number, v: number) => boolean;

/** A cell of a drawn shape, and where its centre fell in the shape's box. */
interface Drawn {
  c: Cell;
  u: number;
  v: number;
}

/** The cells whose centres fall inside the shape, drawn `scale` hex-widths across and nudged by (dx, dy). */
function rasterize(shape: Shape, height: number, scale: number, dx: number, dy: number): Drawn[] {
  const w = Math.sqrt(3) * scale;
  const out: Drawn[] = [];
  const rows = Math.ceil((height * w) / 1.5) + 2;
  for (let r = -2; r <= rows; r++) {
    for (let q = -Math.ceil(r / 2) - 2; q <= scale + 2 - Math.floor(r / 2); q++) {
      const { x, y } = hexToPixel(q, r);
      const u = (x + dx) / w;
      const v = (y + dy) / w;
      if (u >= 0 && u <= 1 && v >= 0 && v <= height && shape(u, v)) out.push({ c: [q, r], u, v });
    }
  }
  return out;
}

interface Drawing {
  drawn: Drawn[];
  /** Where any cell's centre falls in the shape's box, at this drawing's size. */
  uv: (q: number, r: number) => { u: number; v: number };
}

/** Draws the shape at the size that covers about `target` cells, nudged a little at random so no two games match. */
function fitShape(shape: Shape, height: number, target: number, rng: Rng): Drawing {
  const dx = rng() * 1.5;
  const dy = rng() * 1.5;
  let lo = 1;
  let hi = 60;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (rasterize(shape, height, mid, dx, dy).length < target) lo = mid;
    else hi = mid;
  }
  const w = Math.sqrt(3) * hi;
  return {
    drawn: rasterize(shape, height, hi, dx, dy),
    uv: (q, r) => {
      const { x, y } = hexToPixel(q, r);
      return { u: (x + dx) / w, v: (y + dy) / w };
    },
  };
}

/** The biggest connected piece of a drawn shape (for islands without sea around them). */
function oneIsland(shape: Shape, height: number, target: number, rng: Rng): Drawn[] {
  const { drawn } = fitShape(shape, height, target, rng);
  const keep = new Set(components(drawn.map((d) => d.c))[0].map((c) => cellKey(...c)));
  return drawn.filter((d) => keep.has(cellKey(...d.c)));
}

/** The drawn cell nearest a point of the shape's box. */
function nearest(drawn: Drawn[], u: number, v: number): Cell {
  let best = drawn[0];
  for (const d of drawn) if ((d.u - u) ** 2 + (d.v - v) ** 2 < (best.u - u) ** 2 + (best.v - v) ** 2) best = d;
  return best.c;
}

/** Inside a polygon given as [u, v] corners. */
function inPoly(u: number, v: number, poly: ReadonlyArray<readonly [number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ui, vi] = poly[i];
    const [uj, vj] = poly[j];
    if (vi > v !== vj > v && u < ((uj - ui) * (v - vi)) / (vj - vi) + ui) inside = !inside;
  }
  return inside;
}

interface Land {
  cells: Cell[];
  terrains: Terrain[];
  home: boolean;
}

/** Puts land on top of a sea frame (or alone, for maps without sea), and fog cells with what hides under them. */
function compose(lands: Land[], opts: { sea: boolean; fog?: Array<{ cell: Cell; under: Terrain }>; harbors: HarborType[]; fixedHarbors?: FixedHarbor[]; size: MapSize }): BoardSpec {
  const cells = new Map<string, CellSpec>();
  const all = [...lands.flatMap((l) => l.cells), ...(opts.fog ?? []).map((f) => f.cell)];
  if (opts.sea) for (const [q, r] of seaFrame(all)) cells.set(cellKey(q, r), { q, r, kind: 'sea', terrain: null, home: false });
  for (const l of lands) l.cells.forEach(([q, r], i) => cells.set(cellKey(q, r), { q, r, kind: 'land', terrain: l.terrains[i], home: l.home }));
  for (const { cell: [q, r], under } of opts.fog ?? []) cells.set(cellKey(q, r), { q, r, kind: 'fog', terrain: null, home: false, hidden: under });
  return {
    map: 'weekly',
    size: opts.size,
    seafaring: opts.sea,
    harbors: opts.harbors,
    fixedHarbors: opts.fixedHarbors,
    cells: [...cells.values()].sort((a, b) => a.r - b.r || a.q - b.q),
  };
}

/** The usual harbors, with some 3:1 ones traded for 2:1 harbors of `favourite`. */
function favouring(size: MapSize, favourite: Resource[], swaps: number): HarborType[] {
  const out = harborTypes(size);
  for (let i = 0; i < swaps; i++) {
    const at = out.indexOf('any');
    if (at >= 0) out[at] = favourite[i % favourite.length];
  }
  return out;
}

// ---------------------------------------------------- Enchanted Forest

/**
 * Rings of land around a cloud-covered middle. The outer ring is ragged, like
 * the edge of a wood. All harbors are timber harbors.
 */
function forest(size: MapSize, rng: Rng): BoardSpec {
  const p = { standard: { inner: 1, outer: 3, bites: 6, gold: 1 }, large: { inner: 2, outer: 4, bites: 8, gold: 2 }, huge: { inner: 3, outer: 5, bites: 10, gold: 3 } }[size];
  const fogCells: Cell[] = [];
  for (let k = 0; k <= p.inner; k++) fogCells.push(...ringCells(k));
  const land: Cell[] = [];
  for (let k = p.inner + 1; k < p.outer; k++) land.push(...ringCells(k));
  // The outer ring loses a few tiles, never two side by side, so the coast stays walkable.
  const rim = ringCells(p.outer);
  const gone = new Set<string>();
  for (const c of shuffle([...rim], rng)) {
    if (gone.size >= p.bites) break;
    if (neighbours(c).some((n) => gone.has(cellKey(...n)))) continue;
    gone.add(cellKey(...c));
  }
  land.push(...rim.filter((c) => !gone.has(cellKey(...c))));

  const terrains = mix(land.length, { timber: 4.5, fiber: 2, grain: 1.6, clay: 1.3, iron: 1.3 }, rng, 2);
  const hidden = withGold(mix(fogCells.length, { iron: 2, clay: 2, grain: 1.5, fiber: 1, timber: 0.5 }, rng), p.gold, rng);
  return compose([{ cells: land, terrains, home: true }], {
    sea: false,
    fog: fogCells.map((cell, i) => ({ cell, under: hidden[i] })),
    harbors: Array<HarborType>(harborTypes(size).length).fill('timber'),
    size,
  });
}

// --------------------------------------------------------- Fire Mountain

/** A crater (Dunes) in the middle, iron, clay and gold on its slopes, and land growing out from there. */
function volcano(size: MapSize, rng: Rng): BoardSpec {
  const p = { standard: { tiles: 20, radius: 3 }, large: { tiles: 30, radius: 4 }, huge: { tiles: 42, radius: 5 } }[size];
  const core: Cell[] = [...ringCells(0), ...ringCells(1)];
  const cells = growFrom(core, p.tiles, (q, r) => axialDist(q, r) <= p.radius, rng);
  const slopes = shuffle<Terrain>(['iron', 'iron', 'clay', 'clay', 'gold', size === 'standard' ? 'grain' : 'iron'], rng);
  const rest = mix(cells.length - core.length, { timber: 3.5, grain: 3.5, fiber: 3.5, clay: 1.5, iron: 1 }, rng, 1);
  return compose([{ cells, terrains: ['wasteland', ...slopes, ...rest], home: true }], { sea: false, harbors: favouring(size, ['iron', 'clay'], 2), size });
}

// ------------------------------------------------------ Around the World

const CONTINENTS: Outline[] = [
  // North America
  { home: true, poly: [[0.03, 0.1], [0.12, 0.05], [0.24, 0.05], [0.33, 0.09], [0.34, 0.14], [0.28, 0.19], [0.24, 0.25], [0.21, 0.3], [0.18, 0.3], [0.14, 0.24], [0.09, 0.2], [0.05, 0.16]] },
  // South America
  { home: true, poly: [[0.22, 0.31], [0.29, 0.32], [0.35, 0.37], [0.33, 0.43], [0.29, 0.5], [0.26, 0.5], [0.24, 0.42], [0.21, 0.35]] },
  // Europe and Asia
  { home: true, poly: [[0.45, 0.09], [0.52, 0.05], [0.66, 0.04], [0.82, 0.04], [0.96, 0.08], [0.94, 0.15], [0.87, 0.2], [0.82, 0.27], [0.76, 0.29], [0.7, 0.24], [0.63, 0.22], [0.58, 0.18], [0.52, 0.19], [0.46, 0.16]] },
  // Africa
  { home: true, poly: [[0.45, 0.22], [0.55, 0.21], [0.6, 0.25], [0.63, 0.3], [0.59, 0.37], [0.56, 0.45], [0.52, 0.45], [0.49, 0.35], [0.44, 0.28]] },
  // Australia
  { home: false, poly: [[0.81, 0.37], [0.9, 0.35], [0.94, 0.41], [0.89, 0.46], [0.82, 0.44]] },
  // Greenland
  { home: false, poly: [[0.34, 0.01], [0.41, 0.01], [0.4, 0.06], [0.36, 0.07]] },
];

type Outline = { home: boolean; poly: Array<[number, number]> };

/**
 * Land drawn from outlines on a sea frame. Pieces that touch an outline marked
 * home, and are big enough to settle, are home land; other pieces of two tiles
 * or more are islands to sail to; single stray tiles are left as sea.
 */
function outlined(outlines: Outline[], height: number, target: number, rng: Rng): { home: Cell[]; away: Cell[] } {
  const shape: Shape = (u, v) => outlines.some((o) => inPoly(u, v, o.poly));
  let best = { home: [] as Cell[], away: [] as Cell[] };
  for (let attempt = 0; attempt < 12; attempt++) {
    const { drawn } = fitShape(shape, height, target, rng);
    const homeKeys = new Set(drawn.filter((d) => outlines.some((o) => o.home && inPoly(d.u, d.v, o.poly))).map((d) => cellKey(...d.c)));
    const home: Cell[] = [];
    const away: Cell[] = [];
    for (const part of components(drawn.map((d) => d.c))) {
      if (part.length < 2) continue;
      if (part.length >= 5 && part.some((c) => homeKeys.has(cellKey(...c)))) home.push(...part);
      else away.push(...part);
    }
    if (home.length > best.home.length) best = { home, away };
    if (home.length >= target * 0.7) break;
  }
  return best;
}

function world(size: MapSize, rng: Rng): BoardSpec {
  const target = { standard: 28, large: 38, huge: 50 }[size];
  const { home, away } = outlined(CONTINENTS, 0.5, target, rng);
  const waste = size === 'standard' ? 1 : 2;
  return compose(
    [
      { cells: home, terrains: withWaste(mix(home.length, USUAL, rng, 2), waste, rng), home: true },
      { cells: away, terrains: withGold(mix(away.length, USUAL, rng), Math.min(away.length, size === 'standard' ? 1 : 2), rng), home: false },
    ],
    { sea: true, harbors: harborTypes(size), size },
  );
}

// --------------------------------------------------------- Twin Kingdoms

/** Hex sides seen in a mirror (east and west swap): side i becomes MIRROR_SIDE[i]. */
const MIRROR_SIDE = [3, 2, 1, 0, 5, 4];

/**
 * Two islands, each the mirror image of the other: the same tiles, the same
 * numbers and the same harbors. A small gold islet sits in the strait.
 */
function twins(size: MapSize, rng: Rng, deal: DealOptions): BoardSpec {
  const p = { standard: { w: 15, h: 9, isle: 12, specific: 3 }, large: { w: 17, h: 11, isle: 16, specific: 4 }, huge: { w: 19, h: 13, isle: 21, specific: 5 } }[size];
  // Columns as in offset layouts: odd rows sit half a tile to the right.
  const C = p.w - 1;
  const toCell = (col: number, row: number): Cell => [col - Math.floor(row / 2), row];
  const colOf = ([q, r]: Cell) => q + Math.floor(r / 2);
  const mirror = ([q, r]: Cell): Cell => toCell(C - colOf([q, r]) - (r & 1), r);
  const halfX = (c: Cell) => colOf(c) + (c[1] & 1) / 2; // x in tile widths
  const allowed = (q: number, r: number) => r >= 1 && r <= p.h - 2 && colOf([q, r]) >= 1 && halfX([q, r]) <= C / 2 - 2.5;

  let left: Cell[] = [];
  for (let attempt = 0; attempt < 30 && left.length < p.isle; attempt++) {
    left = growBlob(toCell(2, Math.floor(p.h / 2)), p.isle, allowed, rng);
  }
  const right = left.map(mirror);
  const terrains = withWaste(mix(left.length, USUAL, rng, 2), 1, rng);

  // Numbers dealt once for the left island, then copied across.
  const leftSpec: CellSpec[] = left.map(([q, r], i) => ({ q, r, kind: 'land', terrain: terrains[i], home: true }));
  const numbers = placeNumbers(leftSpec, rng, deal.twoTwelve ?? false);

  // Harbors: spread around the left island's coast, then mirrored.
  const leftKeys = new Set(left.map((c) => cellKey(...c)));
  const coast = left.flatMap((c) => SIDE_DIRS.flatMap(([dq, dr], side) => (leftKeys.has(cellKey(c[0] + dq, c[1] + dr)) ? [] : [{ c, side }])));
  const cx = left.reduce((s, c) => s + hexToPixel(...c).x, 0) / left.length;
  const cy = left.reduce((s, c) => s + hexToPixel(...c).y, 0) / left.length;
  const angle = ({ c, side }: { c: Cell; side: number }) => {
    const { x, y } = hexToPixel(...c);
    const a = ((60 * side) * Math.PI) / 180; // the side faces this way
    return Math.atan2(y + Math.sin(a) * 0.9 - cy, x + Math.cos(a) * 0.9 - cx);
  };
  coast.sort((a, b) => angle(a) - angle(b));
  const kinds = shuffle<HarborType>(['any', 'any', ...shuffle<HarborType>([...RESOURCES], rng).slice(0, p.specific)], rng);
  const step = coast.length / kinds.length;
  const offset = Math.floor(rng() * step);
  // Corners of a side, as the hex and corner index; two harbors may not share a corner.
  const corner = (c: Cell, i: number) => {
    const { x, y } = hexToPixel(...c);
    const a = ((60 * i - 30) * Math.PI) / 180;
    return `${Math.round((x + Math.cos(a)) * 100)},${Math.round((y + Math.sin(a)) * 100)}`;
  };
  const used = new Set<string>();
  const fixed: FixedHarbor[] = [];
  kinds.forEach((type, k) => {
    for (let j = 0; j < coast.length; j++) {
      const { c, side } = coast[(offset + Math.floor(k * step) + j) % coast.length];
      const ends = [corner(c, side), corner(c, (side + 1) % 6)];
      if (ends.some((e) => used.has(e))) continue;
      ends.forEach((e) => used.add(e));
      const m = mirror(c);
      fixed.push({ q: c[0], r: c[1], side, type }, { q: m[0], r: m[1], side: MIRROR_SIDE[side], type });
      break;
    }
  });

  // The islet: a gold tile on the mirror line, with two tiles of one resource above it.
  const mid = Math.floor(p.h / 2) - (Math.floor(p.h / 2) % 2);
  const islet: Cell[] = [toCell(C / 2, mid), toCell(C / 2 - 1, mid - 1), toCell(C / 2, mid - 1)];
  const isletRes = RESOURCES[Math.floor(rng() * RESOURCES.length)];
  // Modest numbers, so the islet is worth a ship but not worth more than a kingdom.
  const isletNumbers = shuffle([3, 4, 5, 9, 10, 11], rng).slice(0, 3);

  const spec = compose(
    [
      { cells: left, terrains, home: true },
      { cells: right, terrains, home: true },
      { cells: islet, terrains: ['gold', isletRes, isletRes], home: false },
    ],
    { sea: true, harbors: harborTypes(size), fixedHarbors: fixed, size },
  );
  const fixedNumber = new Map<string, CellSpec['number']>();
  left.forEach((c, i) => {
    fixedNumber.set(cellKey(...c), numbers[i]);
    fixedNumber.set(cellKey(...mirror(c)), numbers[i]);
  });
  islet.forEach((c, i) => fixedNumber.set(cellKey(...c), isletNumbers[i]));
  for (const c of spec.cells) if (fixedNumber.has(cellKey(c.q, c.r))) c.number = fixedNumber.get(cellKey(c.q, c.r));
  return spec;
}

// ----------------------------------------------------- Sweetheart Island

/** (x² + y² − 1)³ − x²y³ ≤ 0, drawn in a box 0.95 tall. */
const HEART: Shape = (u, v) => {
  const x = (u - 0.5) * 2.4;
  const y = 1.24 - v * 2.4;
  return (x * x + y * y - 1) ** 3 - x * x * y ** 3 <= 0;
};

function heart(size: MapSize, rng: Rng): BoardSpec {
  const target = { standard: 20, large: 30, huge: 42 }[size];
  const drawn = oneIsland(HEART, 0.95, target, rng);
  const cells = drawn.map((d) => d.c);
  const centre = cellKey(...nearest(drawn, 0.5, 0.47));
  const terrains = mix(cells.length - 1, { fiber: 4.5, grain: 3.5, timber: 2.5, clay: 2, iron: 2 }, rng, 2);
  let i = 0;
  const all = cells.map((c) => (cellKey(...c) === centre ? 'gold' : terrains[i++]));
  const harbors = harborTypes(size).map((_, k): HarborType => (k % 2 ? 'any' : 'fiber'));
  return compose([{ cells, terrains: all, home: true }], { sea: false, harbors, size });
}

// ------------------------------------------------------------ Moonlit Bay

const inCircle = (u: number, v: number, cu: number, cv: number, rad: number) => (u - cu) ** 2 + (v - cv) ** 2 <= rad * rad;
const CRESCENT: Shape = (u, v) => inCircle(u, v, 0.5, 0.5, 0.48) && !inCircle(u, v, 0.76, 0.5, 0.38);

function crescent(size: MapSize, rng: Rng): BoardSpec {
  const p = { standard: { home: 18, waste: 1 }, large: { home: 26, waste: 2 }, huge: { home: 34, waste: 2 } }[size];
  const drawing = fitShape(CRESCENT, 1, p.home, rng);
  const keep = new Set(components(drawing.drawn.map((d) => d.c))[0].map((c) => cellKey(...c)));
  const home = drawing.drawn.map((d) => d.c).filter((c) => keep.has(cellKey(...c)));
  const land = new Set(home.map((c) => cellKey(...c)));
  const clear = (c: Cell) => !land.has(cellKey(...c)) && neighbours(c).every((n) => !land.has(cellKey(...n)));

  // Islands under the clouds, in the bay: the open side of the moon.
  const bay = seaFrame(home, 2).filter((c) => {
    const { u, v } = drawing.uv(...c);
    return inCircle(u, v, 0.76, 0.5, 0.36) && clear(c);
  });
  const bayKeys = new Set(bay.map((c) => cellKey(...c)));
  const hidden: Cell[] = [];
  for (let tries = 0; hidden.length < bay.length * 0.45 && tries < 40; tries++) {
    const starts = shuffle(bay.filter((c) => clear(c)), rng);
    if (!starts.length) break;
    const want = 2 + Math.floor(rng() * 3);
    const isle = growBlob(starts[0], want, (q, r) => bayKeys.has(cellKey(q, r)) && clear([q, r]), rng);
    if (isle.length < 2) continue;
    for (const c of isle) land.add(cellKey(...c));
    hidden.push(...isle);
  }
  const under = withGold(mix(hidden.length, USUAL, rng), Math.ceil(hidden.length / 6), rng);
  return compose([{ cells: home, terrains: withWaste(mix(home.length, USUAL, rng, 2), p.waste, rng), home: true }], {
    sea: true,
    fog: hidden.map((cell, i) => ({ cell, under: under[i] })),
    harbors: harborTypes(size),
    size,
  });
}

// --------------------------------------------------------------- The Boot

const ITALY: Outline[] = [
  {
    home: true,
    poly: [
      [0.08, 0.02], [0.3, 0.0], [0.45, 0.03], [0.5, 0.1], [0.44, 0.16], [0.48, 0.26], [0.58, 0.38], [0.72, 0.48], [0.88, 0.56], [0.97, 0.62],
      [0.9, 0.69], [0.8, 0.65], [0.76, 0.71], [0.81, 0.8], [0.75, 0.91], [0.67, 0.85], [0.65, 0.73], [0.55, 0.63], [0.43, 0.53], [0.33, 0.41],
      [0.25, 0.27], [0.15, 0.17], [0.05, 0.11],
    ],
  },
  // Sicily
  { home: false, poly: [[0.55, 0.94], [0.73, 0.91], [0.68, 1.03], [0.57, 1.0]] },
  // Sardinia
  { home: false, poly: [[0.19, 0.52], [0.29, 0.51], [0.3, 0.69], [0.2, 0.69]] },
];

function boot(size: MapSize, rng: Rng): BoardSpec {
  const target = { standard: 26, large: 36, huge: 46 }[size];
  const { home, away } = outlined(ITALY, 1.05, target, rng);
  return compose(
    [
      { cells: home, terrains: withWaste(mix(home.length, { grain: 4.5, fiber: 4, timber: 2.5, clay: 2.5, iron: 2 }, rng, 2), 1, rng), home: true },
      { cells: away, terrains: withGold(mix(away.length, USUAL, rng), Math.min(away.length, size === 'standard' ? 1 : 2), rng), home: false },
    ],
    { sea: true, harbors: favouring(size, ['grain', 'fiber'], 2), size },
  );
}

// --------------------------------------------------------------- Starfall

/** A six-pointed star: the cells inside either of two big triangles, `a` tiles from the centre. */
function starCells(a: number): Cell[] {
  const out: Cell[] = [];
  for (let q = -3 * a; q <= 3 * a; q++) {
    for (let r = -3 * a; r <= 3 * a; r++) {
      const s = -q - r;
      if ((q >= -a && r >= -a && s >= -a) || (q <= a && r <= a && s <= a)) out.push([q, r]);
    }
  }
  return out;
}

/** A star-shaped island; where the star fell, in the middle, clouds of stardust hide gold. */
function star(size: MapSize, rng: Rng): BoardSpec {
  const p = { standard: { a: 2, core: 1, gold: 1 }, large: { a: 2, core: 0, gold: 1 }, huge: { a: 3, core: 2, gold: 2 } }[size];
  const all = starCells(p.a);
  const fogCells = all.filter(([q, r]) => axialDist(q, r) <= p.core);
  const land = all.filter(([q, r]) => axialDist(q, r) > p.core);
  const under = withGold(mix(fogCells.length, USUAL, rng), p.gold, rng);
  return compose([{ cells: land, terrains: withWaste(mix(land.length, USUAL, rng, 2), size === 'huge' ? 2 : 1, rng), home: true }], {
    sea: false,
    fog: fogCells.map((cell, i) => ({ cell, under: under[i] })),
    harbors: Array<HarborType>(harborTypes(size).length).fill('any'),
    size,
  });
}
