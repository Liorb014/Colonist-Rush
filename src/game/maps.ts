import { HEX_DIRS, assembleBoard, axialDist, cellKey, growBlob, harborTypes, terrainMix, type BoardSpec, type CellSpec, type MapBuild } from './board';
import { shuffle, type Rng } from './rng';
import type { MapId, MapSize, Terrain } from './types';

export const MAP_INFO: Record<MapId, { name: string; icon: string; blurb: string; seafaring: boolean }> = {
  heartland: { name: 'Heartland', icon: '🏝️', blurb: 'One big island. The classic race.', seafaring: false },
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

export function buildMap(map: MapId, size: MapSize, rng: Rng): MapBuild {
  const make = { heartland, 'outer-isles': outerIsles, cloudbank, shattered }[map];
  return assembleBoard(make(size, rng), rng);
}

const wastes = (n: number) => Array<Terrain>(n).fill('wasteland');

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
    standard: { w: 13, h: 9, home: 17, waste: 1, isles: [4, 3, 3, 3, 2] },
    large: { w: 15, h: 11, home: 24, waste: 2, isles: [4, 4, 3, 3, 3, 2] },
    huge: { w: 17, h: 12, home: 30, waste: 2, isles: [5, 4, 4, 3, 3, 3, 2] },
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
      ...terrainMix(outer.length, rng),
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

    // The cloud starts one sea tile past the home island's eastern tip, and covers about half land.
    const fogMin = Math.max(...home.map(([q, r]) => f.col(q, r))) + 2;
    const inFog = (q: number, r: number) => f.interior(q, r) && f.col(q, r) >= fogMin;
    const fogCells = f.cells.filter(([q, r]) => inFog(q, r));
    const hidden: Array<[number, number]> = [];
    for (let tries = 0; hidden.length < fogCells.length * 0.45 && tries < 30; tries++) {
      const isle = placeIsland(2 + Math.floor(rng() * 4), inFog, land, f.cells, rng);
      if (isle) hidden.push(...isle);
    }
    const hiddenTerrain = new Map(terrainMix(hidden.length, rng).map((t, i) => [cellKey(...hidden[i]), t]));

    const terrains = shuffle([...terrainMix(home.length - p.waste, rng), ...wastes(p.waste)], rng);
    const spec = seaSpec('cloudbank', size, f, [{ cells: home, home: true }], terrains);
    for (const c of spec.cells) {
      if (!inFog(c.q, c.r)) continue;
      c.kind = 'fog';
      c.hidden = hiddenTerrain.get(cellKey(c.q, c.r)) ?? null;
    }
    return spec;
  }
}

// ------------------------------------------------------- Shattered Isles

function shattered(size: MapSize, rng: Rng): BoardSpec {
  const p = {
    standard: { w: 13, h: 9, isles: [6, 6, 6, 5], small: [2, 2], waste: 1 },
    large: { w: 15, h: 11, isles: [7, 7, 7, 6, 6], small: [3, 2, 2], waste: 2 },
    huge: { w: 17, h: 12, isles: [8, 8, 7, 7, 6, 6], small: [3, 3, 2], waste: 2 },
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
      ...terrainMix(small.length, rng),
    ];
    return seaSpec('shattered', size, f, [{ cells: homeCells, home: true }, { cells: small, home: false }], terrains);
  }
}
