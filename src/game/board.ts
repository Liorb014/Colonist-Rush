import { TWO_TWELVE, type Board, type Edge, type HarborType, type Hex, type HexKind, type Harbor, type MapId, type MapSize, type NumberToken, type SeaCell, type Terrain, type ThemeId, type Vertex } from './types';
import { type Rng, shuffle } from './rng';

const SQRT3 = Math.sqrt(3);

export const HEX_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];

/** Dots under each number token: how many of the 36 dice outcomes hit it. */
export const PIPS: Record<number, number> = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };

/** Whether a number token pays out on this dice total. */
export const paysOn = (token: NumberToken | null, sum: number): boolean => (token === TWO_TWELVE ? sum === 2 || sum === 12 : token === sum);

/** Dice outcomes (of 36) on which a number token pays out. */
export const tokenPips = (token: NumberToken): number => (token === TWO_TWELVE ? PIPS[2] + PIPS[12] : PIPS[token]);

/** A number token as players read it. */
export const tokenLabel = (token: NumberToken): string => (token === TWO_TWELVE ? '2·12' : String(token));

export function hexToPixel(q: number, r: number): { x: number; y: number } {
  return { x: SQRT3 * (q + r / 2), y: 1.5 * r };
}

/** Corner i of a pointy-top hex of radius 1 centred on (x, y). */
export function hexCorner(x: number, y: number, i: number): { x: number; y: number } {
  const a = (Math.PI / 180) * (60 * i - 30);
  return { x: x + Math.cos(a), y: y + Math.sin(a) };
}

/** The neighbour across each side of a hex: side i is the edge from corner i to corner i + 1, starting east and going clockwise. */
export const SIDE_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1],
];

export const axialDist = (q: number, r: number) => (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2;
export const cellKey = (q: number, r: number) => `${q},${r}`;

/** What a cloud-covered tile really is: land with a terrain and number, or open sea (terrain null). */
export interface FogTile {
  terrain: Terrain | null;
  number: NumberToken | null;
}

export interface CellSpec {
  q: number;
  r: number;
  kind: HexKind;
  /** Land only. */
  terrain: Terrain | null;
  home: boolean;
  /** Fog only: the terrain underneath, or null for open sea. */
  hidden?: Terrain | null;
  /** A number token chosen in advance (land or fog). */
  number?: NumberToken | null;
}

/** A harbor on side `side` of the land tile at (q, r). */
export interface FixedHarbor {
  q: number;
  r: number;
  side: number;
  type: HarborType;
}

export interface BoardSpec {
  map: MapId;
  /** Map of the Week: which theme grew it. */
  theme?: ThemeId;
  size: MapSize;
  seafaring: boolean;
  cells: CellSpec[];
  /** Harbor types to spread along the coast. */
  harbors: HarborType[];
  /** Harbors placed by hand. When given, they replace the spread ones. */
  fixedHarbors?: FixedHarbor[];
}

/** A finished island, plus what lies under its fog (kept by the rules engine, never sent to players). */
export interface MapBuild {
  board: Board;
  fog: Map<number, FogTile>;
}

const BASE_TERRAINS: Terrain[] = [
  ...Array<Terrain>(4).fill('timber'),
  ...Array<Terrain>(3).fill('clay'),
  ...Array<Terrain>(4).fill('fiber'),
  ...Array<Terrain>(4).fill('grain'),
  ...Array<Terrain>(3).fill('iron'),
];
const EXTRA_TERRAINS: Terrain[] = ['timber', 'grain', 'fiber', 'clay', 'iron'];

/** `n` producing terrains in the usual proportions, shuffled. */
export function terrainMix(n: number, rng: Rng): Terrain[] {
  const out: Terrain[] = [];
  while (out.length + BASE_TERRAINS.length <= n) out.push(...BASE_TERRAINS);
  for (let i = 0; out.length < n; i++) out.push(EXTRA_TERRAINS[i % EXTRA_TERRAINS.length]);
  return shuffle(out, rng);
}

const BASE_NUMBERS = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];
/** The same tokens, most useful first: smaller boards drop the long shots. */
const NUMBERS_BY_VALUE = [6, 8, 5, 9, 4, 10, 3, 11, 5, 9, 4, 10, 6, 8, 3, 11, 2, 12];

/** `n` number tokens: whole standard sets, then the most useful of another. */
export function numberTokens(n: number): number[] {
  const out: number[] = [];
  while (out.length + BASE_NUMBERS.length <= n) out.push(...BASE_NUMBERS);
  return [...out, ...NUMBERS_BY_VALUE.slice(0, n - out.length)];
}

/** Numbers a tile freed by the 2-and-12 rule may get, each as likely. */
const FREED_NUMBERS = [3, 4, 5, 6, 8, 9, 10, 11];
const freedNumber = (rng: Rng) => FREED_NUMBERS[Math.floor(rng() * FREED_NUMBERS.length)];

/**
 * `n` tokens to deal. With the 2-and-12 rule each 2 shares one 2·12 token with a
 * 12 (a lone one takes the token alone), and every tile that frees up gets a
 * random number from 3 to 11.
 */
function dealTokens(n: number, twoTwelve: boolean, rng: Rng): NumberToken[] {
  const tokens = numberTokens(n);
  if (!twoTwelve) return tokens;
  const count = (v: number) => tokens.filter((t) => t === v).length;
  const out: NumberToken[] = tokens.filter((t) => t !== 2 && t !== 12);
  for (let k = Math.max(count(2), count(12)); k > 0; k--) out.push(TWO_TWELVE);
  while (out.length < n) out.push(freedNumber(rng));
  return out;
}

export function harborTypes(size: MapSize): HarborType[] {
  const specific: HarborType[] = ['timber', 'clay', 'fiber', 'grain', 'iron'];
  if (size === 'standard') return [...Array<HarborType>(4).fill('any'), ...specific];
  if (size === 'large') return [...Array<HarborType>(5).fill('any'), ...specific, 'fiber'];
  return [...Array<HarborType>(6).fill('any'), ...specific, 'fiber', 'grain'];
}

/**
 * Grows a blob of `count` cells from `start`. Cells touching more of the blob
 * are much more likely to be picked, so shapes come out compact but irregular.
 * Returns fewer cells if `allowed` runs out of room.
 */
export function growBlob(start: readonly [number, number], count: number, allowed: (q: number, r: number) => boolean, rng: Rng): Array<[number, number]> {
  const blob = new Map<string, [number, number]>([[cellKey(start[0], start[1]), [start[0], start[1]]]]);
  while (blob.size < count) {
    const cand = new Map<string, { q: number; r: number; w: number }>();
    for (const [q, r] of blob.values()) {
      for (const [dq, dr] of HEX_DIRS) {
        const nq = q + dq;
        const nr = r + dr;
        const k = cellKey(nq, nr);
        if (blob.has(k) || cand.has(k) || !allowed(nq, nr)) continue;
        let n = 0;
        for (const [eq, er] of HEX_DIRS) if (blob.has(cellKey(nq + eq, nr + er))) n++;
        cand.set(k, { q: nq, r: nr, w: n * n * n });
      }
    }
    const list = [...cand.values()];
    if (!list.length) break;
    const total = list.reduce((s, c) => s + c.w, 0);
    let roll = rng() * total;
    let chosen = list[list.length - 1];
    for (const c of list) {
      roll -= c.w;
      if (roll <= 0) {
        chosen = c;
        break;
      }
    }
    blob.set(cellKey(chosen.q, chosen.r), [chosen.q, chosen.r]);
  }
  return [...blob.values()];
}

/**
 * Puts a number on every producing tile (fog included), keeping 6s and 8s
 * apart, off gold, and avoiding equal numbers side by side.
 */
export function placeNumbers(cells: CellSpec[], rng: Rng, twoTwelve: boolean): (NumberToken | null)[] {
  const terrainOf = (c: CellSpec) => (c.kind === 'fog' ? c.hidden ?? null : c.terrain);
  const producing = cells.flatMap((c, i) => (terrainOf(c) && terrainOf(c) !== 'wasteland' ? [i] : []));
  const fixed = new Map<number, NumberToken>(producing.flatMap((i) => (cells[i].number ? [[i, cells[i].number!] as const] : [])));
  // Hand-placed numbers follow the 2-and-12 rule too: a 2 and a 12 move onto one
  // tile, and the tile they leave is dealt a random number like any freed tile.
  let freed = 0;
  if (twoTwelve) {
    const twos = [...fixed].flatMap(([i, t]) => (t === 2 ? [i] : []));
    const twelves = [...fixed].flatMap(([i, t]) => (t === 12 ? [i] : []));
    for (let k = 0; k < Math.max(twos.length, twelves.length); k++) {
      fixed.set(twos[k] ?? twelves[k], TWO_TWELVE);
      if (k < twos.length && k < twelves.length) {
        fixed.delete(twelves[k]);
        freed++;
      }
    }
  }
  const at = new Map(cells.map((c, i) => [cellKey(c.q, c.r), i]));
  const near = cells.map((c) => HEX_DIRS.flatMap(([dq, dr]) => at.get(cellKey(c.q + dq, c.r + dr)) ?? []));
  const open = producing.filter((i) => !fixed.has(i));
  const tokens = dealTokens(open.length - freed, twoTwelve, rng);
  for (let k = 0; k < freed; k++) tokens.push(freedNumber(rng));
  const isHot = (n: NumberToken | null) => n === 6 || n === 8;
  const isGold = (i: number) => terrainOf(cells[i]) === 'gold';

  let best: (NumberToken | null)[] = cells.map(() => null);
  let bestBad = Infinity;
  for (let attempt = 0; attempt < 400 && bestBad > 0; attempt++) {
    const nums: (NumberToken | null)[] = cells.map((_, i) => fixed.get(i) ?? null);
    const order = shuffle([...open], rng);
    const free = new Set(order);
    // Hot numbers first, each on a non-gold tile with no hot neighbour if one is left.
    for (const t of tokens.filter(isHot)) {
      const pick =
        order.find((i) => free.has(i) && !isGold(i) && !near[i].some((j) => isHot(nums[j]))) ??
        order.find((i) => free.has(i) && !isGold(i)) ??
        order.find((i) => free.has(i))!;
      nums[pick] = t;
      free.delete(pick);
    }
    const rest = shuffle(tokens.filter((t) => !isHot(t)), rng);
    for (const i of order) if (free.has(i)) nums[i] = rest.pop()!;

    let bad = 0;
    for (const i of producing) {
      for (const j of near[i]) {
        if (j < i || nums[j] === null) continue;
        if (nums[i] === nums[j] || (isHot(nums[i]) && isHot(nums[j]))) bad++;
      }
    }
    if (bad < bestBad) {
      bestBad = bad;
      best = nums;
    }
  }
  return best;
}

/** Rules that change how a board's numbers are dealt. */
export interface DealOptions {
  /** Put the 2 and the 12 together on one tile (see GameRules.twoTwelve). */
  twoTwelve?: boolean;
}

/** Turns a list of cells into a playable board: numbers, corners, edges, harbors. */
export function assembleBoard(spec: BoardSpec, rng: Rng, deal: DealOptions = {}): MapBuild {
  const numbers = placeNumbers(spec.cells, rng, deal.twoTwelve ?? false);
  const hexes: Hex[] = spec.cells.map((c, id) => ({
    id,
    q: c.q,
    r: c.r,
    ...hexToPixel(c.q, c.r),
    kind: c.kind,
    terrain: c.kind === 'land' ? c.terrain : null,
    number: c.kind === 'land' ? numbers[id] : null,
    home: c.home,
    vertices: [],
    edges: [],
  }));
  const fog = new Map<number, FogTile>();
  spec.cells.forEach((c, id) => {
    if (c.kind === 'fog') fog.set(id, { terrain: c.hidden ?? null, number: numbers[id] });
  });

  // Corners shared by neighbouring hexes collapse into one vertex.
  const vertices: Vertex[] = [];
  const vIndex = new Map<string, number>();
  for (const h of hexes) {
    for (let i = 0; i < 6; i++) {
      const p = hexCorner(h.x, h.y, i);
      const k = `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)}`;
      let id = vIndex.get(k);
      if (id === undefined) {
        id = vertices.length;
        vIndex.set(k, id);
        vertices.push({ id, x: p.x, y: p.y, hexes: [], edges: [], neighbors: [], harbor: null });
      }
      vertices[id].hexes.push(h.id);
      h.vertices.push(id);
    }
  }

  const edges: Edge[] = [];
  const eIndex = new Map<string, number>();
  for (const h of hexes) {
    for (let i = 0; i < 6; i++) {
      const a = h.vertices[i];
      const b = h.vertices[(i + 1) % 6];
      const k = a < b ? `${a}-${b}` : `${b}-${a}`;
      let id = eIndex.get(k);
      if (id === undefined) {
        id = edges.length;
        eIndex.set(k, id);
        edges.push({ id, a: Math.min(a, b), b: Math.max(a, b), hexes: [] });
        vertices[a].edges.push(id);
        vertices[b].edges.push(id);
        vertices[a].neighbors.push(b);
        vertices[b].neighbors.push(a);
      }
      edges[id].hexes.push(h.id);
      h.edges.push(id);
    }
  }

  // A ring of decorative water around everything.
  const keys = new Set(hexes.map((h) => cellKey(h.q, h.r)));
  const ring = new Set<string>();
  const sea: SeaCell[] = [];
  for (const h of hexes) {
    for (const [dq, dr] of HEX_DIRS) {
      const q = h.q + dq;
      const r = h.r + dr;
      const k = cellKey(q, r);
      if (keys.has(k) || ring.has(k)) continue;
      ring.add(k);
      sea.push({ q, r, ...hexToPixel(q, r) });
    }
  }

  const harbors = spec.fixedHarbors?.length
    ? fixedHarbors(hexes, vertices, edges, spec.fixedHarbors)
    : placeHarbors(hexes, vertices, edges, spec.harbors, rng);
  const id = Math.random().toString(36).slice(2, 10);
  return { board: { id, map: spec.map, ...(spec.theme ? { theme: spec.theme } : {}), size: spec.size, seafaring: spec.seafaring, hexes, vertices, edges, harbors, sea }, fog };
}

/** Spreads harbors evenly around the visible coastline (never next to fog, which would give away what is under it). */
function placeHarbors(hexes: Hex[], vertices: Vertex[], edges: Edge[], types: HarborType[], rng: Rng): Harbor[] {
  const land = hexes.filter((h) => h.kind === 'land');
  const cx = land.reduce((s, h) => s + h.x, 0) / land.length;
  const cy = land.reduce((s, h) => s + h.y, 0) / land.length;
  const mid = (e: Edge) => ({ x: (vertices[e.a].x + vertices[e.b].x) / 2, y: (vertices[e.a].y + vertices[e.b].y) / 2 });
  const nearFog = (e: Edge) => [e.a, e.b].some((v) => vertices[v].hexes.some((h) => hexes[h].kind === 'fog'));
  const isCoast = (e: Edge) => {
    const kinds = e.hexes.map((h) => hexes[h].kind);
    return kinds.filter((k) => k === 'land').length === 1 && kinds.every((k) => k !== 'fog') && !nearFog(e);
  };

  const coastal = edges
    .filter(isCoast)
    .map((e) => ({ e, angle: Math.atan2(mid(e).y - cy, mid(e).x - cx) }))
    .sort((a, b) => a.angle - b.angle)
    .map((c) => c.e);
  if (!coastal.length) return [];

  const n = Math.min(types.length, Math.floor(coastal.length / 3));
  const step = coastal.length / n;
  const offset = rng() * step;
  const blocked = new Set<number>(); // harbor corners and their neighbours
  const used = new Set<number>(); // harbor corners only
  const chosen: Edge[] = [];

  const find = (start: number, strict: boolean) => {
    for (let k = 0; k < coastal.length; k++) {
      const e = coastal[(start + k) % coastal.length];
      const taken = strict ? blocked : used;
      if (!chosen.includes(e) && !taken.has(e.a) && !taken.has(e.b)) return e;
    }
    return undefined;
  };

  for (let i = 0; i < n; i++) {
    const start = Math.floor(offset + i * step);
    // Prefer a free coast edge between harbors; squeeze them closer only if needed.
    const e = find(start, true) ?? find(start, false);
    if (!e) break;
    chosen.push(e);
    for (const v of [e.a, e.b]) {
      used.add(v);
      blocked.add(v);
      for (const nb of vertices[v].neighbors) blocked.add(nb);
    }
  }

  const kinds = shuffle([...types], rng);
  return chosen.map((e, i) => harborOn(hexes, vertices, e, kinds[i]));
}

/** Puts a harbor of `type` on coast edge `e` and works out where its dock is drawn. */
function harborOn(hexes: Hex[], vertices: Vertex[], e: Edge, type: HarborType): Harbor {
  vertices[e.a].harbor = type;
  vertices[e.b].harbor = type;
  const m = { x: (vertices[e.a].x + vertices[e.b].x) / 2, y: (vertices[e.a].y + vertices[e.b].y) / 2 };
  const shore = hexes[e.hexes.find((h) => hexes[h].kind === 'land')!];
  const dx = m.x - shore.x;
  const dy = m.y - shore.y;
  const len = Math.hypot(dx, dy);
  return { edge: e.id, type, x: m.x + (dx / len) * 0.62, y: m.y + (dy / len) * 0.62 };
}

/** Hand-placed harbors: each must face open water from a land tile, away from fog, on corners no other harbor uses. */
function fixedHarbors(hexes: Hex[], vertices: Vertex[], edges: Edge[], list: FixedHarbor[]): Harbor[] {
  const at = new Map(hexes.map((h) => [cellKey(h.q, h.r), h]));
  const out: Harbor[] = [];
  for (const f of list) {
    const h = at.get(cellKey(f.q, f.r));
    if (!h || h.kind !== 'land') continue;
    const e = edges[h.edges[f.side]];
    if (!e || e.hexes.some((x) => x !== h.id && hexes[x].kind !== 'sea')) continue;
    if ([e.a, e.b].some((v) => vertices[v].harbor || vertices[v].hexes.some((x) => hexes[x].kind === 'fog'))) continue;
    out.push(harborOn(hexes, vertices, e, f.type));
  }
  return out;
}
