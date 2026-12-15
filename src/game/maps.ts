import { HEX_DIRS, assembleBoard, axialDist, cellKey, growBlob, harborTypes, terrainMix, type BoardSpec, type CellSpec, type DealOptions, type FixedHarbor, type MapBuild } from './board';
import { shuffle, type Rng } from './rng';
import { THEME_INFO, themeSpec, weeklyTheme } from './themes';
import { TERRAINS, type CustomMap, type CustomTile, type HarborType, type MapId, type MapSize, type Terrain, type ThemeId } from './types';

export const MAP_INFO: Record<MapId, { name: string; icon: string; blurb: string; seafaring: boolean }> = {
  classic: { name: 'Classic', icon: '⬢', blurb: 'A perfect hexagon island with harbors all around. The timeless layout.', seafaring: false },
  heartland: { name: 'Heartland', icon: '🏝️', blurb: 'One big island in a new shape every game.', seafaring: false },
  'outer-isles': {
    name: 'Outer Isles',
    icon: '⛵',
    blurb: 'A home island ringed by small islands. Build ships to reach them.',
    seafaring: true,
  },
  cloudbank: {
    name: 'Cloudbank',
    icon: '☁️',
    blurb: 'Half the sea is under cloud. Sail in to uncover it: every land tile you find pays a resource.',
    seafaring: true,
  },
  shattered: {
    name: 'Shattered Isles',
    icon: '🪨',
    blurb: 'No mainland. Start on any of several islands and link them by sea.',
    seafaring: true,
  },
  weekly: {
    name: 'Map of the Week',
    icon: '📅',
    blurb: 'A themed map that changes every Monday.',
    seafaring: false,
  },
  custom: {
    name: 'Custom',
    icon: '✏️',
    blurb: 'Your own map, drawn tile by tile in the map editor.',
    seafaring: true,
  },
};

export const SIZE_INFO: Record<MapSize, { name: string; note: string }> = {
  standard: { name: 'Standard', note: '2–4 players' },
  large: { name: 'Large', note: 'up to 6 players' },
  huge: { name: 'Huge', note: 'up to 6, long games' },
};

/** Five or six players need at least a large map. */
export function effectiveSize(size: MapSize, players: number): MapSize {
  return players > 4 && size === 'standard' ? 'large' : size;
}

/**
 * The cells of a generated map, before numbers and harbors (the map editor
 * starts from these too). The Map of the Week grows this week's theme unless
 * `theme` says which.
 */
export function mapSpec(map: Exclude<MapId, 'custom'>, size: MapSize, rng: Rng, theme: ThemeId = weeklyTheme(), deal: DealOptions = {}): BoardSpec {
  if (map === 'weekly') return themeSpec(theme, size, rng, deal);
  const make = { classic, heartland, 'outer-isles': outerIsles, cloudbank, shattered }[map];
  return make(size, rng);
}

export function buildMap(map: Exclude<MapId, 'custom'>, size: MapSize, rng: Rng, deal: DealOptions = {}, theme: ThemeId = weeklyTheme()): MapBuild {
  return assembleBoard(mapSpec(map, size, rng, theme, deal), rng, deal);
}

/** Whether ships sail on this map (for the Map of the Week, on this week's theme). */
export const mapHasSea = (map: Exclude<MapId, 'custom'>, theme: ThemeId = weeklyTheme()) => (map === 'weekly' ? THEME_INFO[theme].seafaring : MAP_INFO[map].seafaring);

const wastes = (n: number) => Array<Terrain>(n).fill('wasteland');

/** Swaps `n` of the terrains for gold. */
function withGold(terrains: Terrain[], n: number, rng: Rng): Terrain[] {
  const out = [...terrains];
  for (const i of shuffle(out.map((_, i) => i), rng).slice(0, n)) out[i] = 'gold';
  return out;
}

// ------------------------------------------------------------ custom maps

export const isLandTile = (t: CustomTile) => t !== 'sea' && t !== 'fog';

/** Tiles the random area must hold, as one list. */
export function poolList(map: CustomMap): Terrain[] {
  return TERRAINS.flatMap((t) => Array<Terrain>(map.pool?.[t] ?? 0).fill(t));
}

/** Why a hand-drawn map cannot host this many players; empty when it can. */
export function customProblems(map: CustomMap | null, players: number): string[] {
  if (!map) return ['Draw a map in the map editor first.'];
  const land = map.cells.filter((c) => isLandTile(c.t));
  const homes = land.filter((c) => c.home);
  const start = homes.length ? homes : land;
  const need = players * 3;
  if (start.length < need) {
    return [`${players} players need at least ${need} ${homes.length ? 'starting' : 'land'} tiles to settle on (this map has ${start.length}).`];
  }
  const random = map.cells.filter((c) => c.t === 'random').length;
  const required = poolList(map).length;
  if (required > random) {
    return [`The random area has ${random} tile${random === 1 ? '' : 's'}, but the tiles it must hold add up to ${required}.`];
  }
  return [];
}

/**
 * Turns a hand-drawn map into cells. Random tiles get the map's required
 * tiles first, then a usual mix. Clouds hide the land picked for them, or a
 * random land tile (one in eight is gold).
 */
export function customSpec(map: CustomMap, rng: Rng): BoardSpec {
  const anyHome = map.cells.some((c) => c.home && isLandTile(c.t));
  const randomCount = map.cells.filter((c) => c.t === 'random').length;
  const required = poolList(map).slice(0, randomCount);
  const randomTerrains = shuffle([...required, ...terrainMix(randomCount - required.length, rng)], rng);
  const fogCount = map.cells.filter((c) => c.t === 'fog' && !c.under).length;
  const fogTerrains = withGold(terrainMix(fogCount, rng), Math.ceil(fogCount / 8), rng);
  let ri = 0;
  let fi = 0;
  const cells: CellSpec[] = map.cells.map(({ q, r, t, home, under, num }) => {
    const number = num ?? null;
    if (t === 'sea') return { q, r, kind: 'sea', terrain: null, home: false };
    if (t === 'fog') return { q, r, kind: 'fog', terrain: null, home: false, hidden: under ?? fogTerrains[fi++], number };
    const terrain = t === 'random' ? randomTerrains[ri++] : t;
    return { q, r, kind: 'land', terrain, home: anyHome ? !!home : true, number: terrain === 'wasteland' ? null : number };
  });
  const land = cells.filter((c) => c.kind === 'land').length;
  const size: MapSize = land <= 22 ? 'standard' : land <= 34 ? 'large' : 'huge';
  // Hand-placed harbors marked "random" share out a usual set of harbor types.
  let fixedHarbors: FixedHarbor[] | undefined;
  if (map.harbors?.length) {
    const randomTypes = shuffle(harborTypes('huge'), rng);
    let hi = 0;
    fixedHarbors = map.harbors.map((h) => ({ q: h.q, r: h.r, side: h.side, type: h.type === 'random' ? (randomTypes[hi++ % randomTypes.length] as HarborType) : h.type }));
  }
  return { map: 'custom', size, seafaring: cells.some((c) => c.kind !== 'land'), harbors: harborTypes(size), fixedHarbors, cells };
}

// --------------------------------------------------------------- Classic

/** Rows of a hexagon-shaped island, top to bottom. */
const CLASSIC_ROWS: Record<MapSize, number[]> = {
  standard: [3, 4, 5, 4, 3],
  large: [3, 4, 5, 6, 5, 4, 3],
  huge: [4, 5, 6, 7, 6, 5, 4],
};

/** The cells of a hexagon with these row lengths, centred on the origin. */
export function hexagonCells(rows: number[]): Array<[number, number]> {
  const mid = Math.floor(rows.length / 2);
  const centre = ((rows[mid] - 1) / 2) % 1; // 0, or 0.5 when the middle row is even
  const out: Array<[number, number]> = [];
  rows.forEach((len, i) => {
    const r = i - mid;
    const q0 = Math.round(centre - (len - 1) / 2 - r / 2);
    for (let k = 0; k < len; k++) out.push([q0 + k, r]);
  });
  return out;
}

function classic(size: MapSize, rng: Rng): BoardSpec {
  const cells = hexagonCells(CLASSIC_ROWS[size]);
  const waste = size === 'standard' ? 1 : 2;
  const terrains = shuffle([...terrainMix(cells.length - waste, rng), ...wastes(waste)], rng);
  return {
    map: 'classic',
    size,
    seafaring: false,
    harbors: harborTypes(size),
    cells: cells.map(([q, r], i) => ({ q, r, kind: 'land', terrain: terrains[i], home: true })),
  };
}

// ------------------------------------------------------------- Heartland

function heartland(size: MapSize, rng: Rng): BoardSpec {
  const p = { standard: { tiles: 19, waste: 1, radius: 3 }, large: { tiles: 30, waste: 2, radius: 4 }, huge: { tiles: 42, waste: 2, radius: 4 } }[size];
  const cells = growBlob([0, 0], p.tiles, (q, r) => axialDist(q, r) <= p.radius, rng);
  const terrains = shuffle([...terrainMix(p.tiles - p.waste, rng), ...wastes(p.waste)], rng);
  return {
    map: 'heartland',
    size,
    seafaring: false,
    harbors: harborTypes(size),
    cells: cells.map(([q, r], i) => ({ q, r, kind: 'land', terrain: terrains[i], home: true })),
  };
}

// ------------------------------------------------------- sea map helpers

/** A rectangle of sea cells, `w` columns by `h` rows. Land is kept off its outer ring. */
class Frame {
  readonly cells: Array<[number, number]> = [];

  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) this.cells.push([c - Math.floor(r / 2), r]);
  }

  col(q: number, r: number): number {
    return q + Math.floor(r / 2);
  }

  interior(q: number, r: number): boolean {
    const c = this.col(q, r);
    return r >= 1 && r < this.h - 1 && c >= 1 && c < this.w - 1;
  }

  at(col: number, row: number): [number, number] {
    return [col - Math.floor(row / 2), row];
  }
}

/** Land cells placed so far. New islands keep at least one sea tile away from all of them. */
class Landmass {
  private readonly cells = new Set<string>();

  has(q: number, r: number): boolean {
    return this.cells.has(cellKey(q, r));
  }

  /** Neither this cell nor any neighbour is land yet. */
  clear(q: number, r: number): boolean {
    return !this.has(q, r) && HEX_DIRS.every(([dq, dr]) => !this.has(q + dq, r + dr));
  }

  add(cells: Array<[number, number]>): void {
    for (const [q, r] of cells) this.cells.add(cellKey(q, r));
  }
}

/** Grows an island of exactly `size` cells somewhere `allowed`, clear of other land. Null if there is no room. */
function placeIsland(size: number, allowed: (q: number, r: number) => boolean, land: Landmass, cells: Array<[number, number]>, rng: Rng): Array<[number, number]> | null {
  const ok = (q: number, r: number) => allowed(q, r) && land.clear(q, r);
  const starts = shuffle(cells.filter(([q, r]) => ok(q, r)), rng);
  for (const s of starts.slice(0, 40)) {
    const blob = growBlob(s, size, ok, rng);
    if (blob.length === size) {
      land.add(blob);
      return blob;
    }
  }
  return null;
}

interface Island {
  cells: Array<[number, number]>;
  home: boolean;
}

/** Fills the frame: island cells become land with the given terrains (in order), everything else sea. */
function seaSpec(map: MapId, size: MapSize, f: Frame, islands: Island[], terrains: Terrain[]): BoardSpec {
  const land = new Map<string, { terrain: Terrain; home: boolean }>();
  let i = 0;
  for (const isle of islands) for (const [q, r] of isle.cells) land.set(cellKey(q, r), { terrain: terrains[i++], home: isle.home });
  const cells: CellSpec[] = f.cells.map(([q, r]) => {
    const l = land.get(cellKey(q, r));
    return l ? { q, r, kind: 'land', terrain: l.terrain, home: l.home } : { q, r, kind: 'sea', terrain: null, home: false };
  });
  return { map, size, seafaring: true, harbors: harborTypes(size), cells };
}

// ----------------------------------------------------------- Outer Isles

function outerIsles(size: MapSize, rng: Rng): BoardSpec {
  const p = {
    standard: { w: 13, h: 9, home: 17, waste: 1, isles: [4, 3, 3, 3, 2], gold: 1 },
    large: { w: 15, h: 11, home: 24, waste: 2, isles: [4, 4, 3, 3, 3, 2], gold: 2 },
    huge: { w: 17, h: 12, home: 30, waste: 2, isles: [5, 4, 4, 3, 3, 3, 2], gold: 2 },
  }[size];
  for (let attempt = 0; ; attempt++) {
    const f = new Frame(p.w, p.h);
    const land = new Landmass();
    const start = f.at(Math.round(p.w * 0.3), Math.floor(p.h / 2));
    const home = growBlob(start, p.home, (q, r) => f.interior(q, r) && f.col(q, r) <= Math.ceil(p.w * 0.5), rng);
    if (home.length < p.home && attempt < 20) continue;
    land.add(home);
    const isles = p.isles.map((s) => placeIsland(s, (q, r) => f.interior(q, r), land, f.cells, rng));
    if (isles.some((x) => !x) && attempt < 20) continue;
    const outer = isles.flatMap((x) => x ?? []);
    const terrains = [
      ...shuffle([...terrainMix(home.length - p.waste, rng), ...wastes(p.waste)], rng),
      ...withGold(terrainMix(outer.length, rng), p.gold, rng),
    ];
    return seaSpec('outer-isles', size, f, [{ cells: home, home: true }, { cells: outer, home: false }], terrains);
  }
}

// ------------------------------------------------------------- Cloudbank

function cloudbank(size: MapSize, rng: Rng): BoardSpec {
  const p = {
    standard: { w: 13, h: 9, home: 17, waste: 1 },
    large: { w: 15, h: 11, home: 24, waste: 2 },
    huge: { w: 17, h: 12, home: 30, waste: 2 },
  }[size];
  for (let attempt = 0; ; attempt++) {
    const f = new Frame(p.w, p.h);
    const land = new Landmass();
    const homeMax = Math.floor(p.w * 0.42);
    const start = f.at(Math.round(p.w * 0.22), Math.floor(p.h / 2));
    const home = growBlob(start, p.home, (q, r) => f.interior(q, r) && f.col(q, r) <= homeMax, rng);
    if (home.length < p.home && attempt < 20) continue;
    land.add(home);

    // The cloud bank starts one sea tile past the home island's eastern tip. Clouds hang over land only.
    const fogMin = Math.max(...home.map(([q, r]) => f.col(q, r))) + 2;
    const inFog = (q: number, r: number) => f.interior(q, r) && f.col(q, r) >= fogMin;
    const fogCells = f.cells.filter(([q, r]) => inFog(q, r));
    const hidden: Array<[number, number]> = [];
    for (let tries = 0; hidden.length < fogCells.length * 0.45 && tries < 30; tries++) {
      const isle = placeIsland(2 + Math.floor(rng() * 4), inFog, land, f.cells, rng);
      if (isle) hidden.push(...isle);
    }
    // One hidden tile in eight is gold.
    const hiddenTerrain = new Map(withGold(terrainMix(hidden.length, rng), Math.ceil(hidden.length / 8), rng).map((t, i) => [cellKey(...hidden[i]), t]));

    const terrains = shuffle([...terrainMix(home.length - p.waste, rng), ...wastes(p.waste)], rng);
    const spec = seaSpec('cloudbank', size, f, [{ cells: home, home: true }], terrains);
    for (const c of spec.cells) {
      const under = hiddenTerrain.get(cellKey(c.q, c.r));
      if (!under) continue;
      c.kind = 'fog';
      c.hidden = under;
    }
    return spec;
  }
}

// ------------------------------------------------------- Shattered Isles

function shattered(size: MapSize, rng: Rng): BoardSpec {
  const p = {
    standard: { w: 13, h: 9, isles: [6, 6, 6, 5], small: [2, 2], waste: 1, gold: 1 },
    large: { w: 15, h: 11, isles: [7, 7, 7, 6, 6], small: [3, 2, 2], waste: 2, gold: 2 },
    huge: { w: 17, h: 12, isles: [8, 8, 7, 7, 6, 6], small: [3, 3, 2], waste: 2, gold: 2 },
  }[size];
  for (let attempt = 0; ; attempt++) {
    const f = new Frame(p.w, p.h);
    const land = new Landmass();
    const inside = (q: number, r: number) => f.interior(q, r);
    const homes = p.isles.map((s) => placeIsland(s, inside, land, f.cells, rng));
    if (homes.some((h) => !h) && attempt < 30) continue;
    const homeCells = homes.flatMap((h) => h ?? []);
    const small = p.small.flatMap((s) => placeIsland(s, inside, land, f.cells, rng) ?? []);
    const terrains = [
      ...shuffle([...terrainMix(homeCells.length - p.waste, rng), ...wastes(p.waste)], rng),
      ...withGold(terrainMix(small.length, rng), Math.min(p.gold, small.length), rng),
    ];
    return seaSpec('shattered', size, f, [{ cells: homeCells, home: true }, { cells: small, home: false }], terrains);
  }
}
