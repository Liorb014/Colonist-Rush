import type { Board, Edge, HarborType, Hex, Harbor, SeaCell, Terrain, Vertex } from './types';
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

export function hexToPixel(q: number, r: number): { x: number; y: number } {
  return { x: SQRT3 * (q + r / 2), y: 1.5 * r };
}

/** Corner i of a pointy-top hex of radius 1 centred on (x, y). */
export function hexCorner(x: number, y: number, i: number): { x: number; y: number } {
  const a = (Math.PI / 180) * (60 * i - 30);
  return { x: x + Math.cos(a), y: y + Math.sin(a) };
}

const axialDist = (q: number, r: number) => (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2;
const cellKey = (q: number, r: number) => `${q},${r}`;

export interface BoardConfig {
  tiles: Terrain[];
  numbers: number[];
  harbors: HarborType[];
  maxRadius: number;
}

export function standardConfig(): BoardConfig {
  const tiles: Terrain[] = [
    ...Array<Terrain>(4).fill('timber'),
    ...Array<Terrain>(3).fill('clay'),
    ...Array<Terrain>(4).fill('fiber'),
    ...Array<Terrain>(4).fill('grain'),
    ...Array<Terrain>(3).fill('iron'),
    'wasteland',
  ];
  return {
    tiles,
    numbers: [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12],
    harbors: ['any', 'any', 'any', 'any', 'timber', 'clay', 'fiber', 'grain', 'iron'],
    maxRadius: 3,
  };
}

/**
 * Grows an island outward from the centre. Cells touching more land are much
 * more likely to be picked, so islands come out compact but irregular.
 */
function growIsland(count: number, maxRadius: number, rng: Rng): Array<[number, number]> {
  const land = new Map<string, [number, number]>([[cellKey(0, 0), [0, 0]]]);
  while (land.size < count) {
    const cand = new Map<string, { q: number; r: number; w: number }>();
    for (const [q, r] of land.values()) {
      for (const [dq, dr] of HEX_DIRS) {
        const nq = q + dq;
        const nr = r + dr;
        const k = cellKey(nq, nr);
        if (land.has(k) || cand.has(k) || axialDist(nq, nr) > maxRadius) continue;
        let n = 0;
        for (const [eq, er] of HEX_DIRS) if (land.has(cellKey(nq + eq, nr + er))) n++;
        cand.set(k, { q: nq, r: nr, w: n * n * n });
      }
    }
    const list = [...cand.values()];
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
    land.set(cellKey(chosen.q, chosen.r), [chosen.q, chosen.r]);
  }
  return [...land.values()];
}

function assignNumbers(hexes: Hex[], numbers: number[], rng: Rng): void {
  const byCell = new Map(hexes.map((h) => [cellKey(h.q, h.r), h]));
  const neighbors = hexes.map((h) =>
    HEX_DIRS.map(([dq, dr]) => byCell.get(cellKey(h.q + dq, h.r + dr))).filter((n): n is Hex => !!n),
  );
  const producing = hexes.filter((h) => h.terrain !== 'wasteland');
  const hot = (n: number | null) => n === 6 || n === 8;

  for (let attempt = 0; attempt < 2000; attempt++) {
    const nums = shuffle([...numbers], rng);
    producing.forEach((h, i) => (h.number = nums[i]));
    const ok = hexes.every((h, i) =>
      neighbors[i].every((n) => !(h.number !== null && n.number === h.number) && !(hot(h.number) && hot(n.number))),
    );
    if (ok) return;
  }
}

export function generateBoard(rng: Rng, cfg: BoardConfig = standardConfig()): Board {
  if (cfg.numbers.length !== cfg.tiles.filter((t) => t !== 'wasteland').length) {
    throw new Error('Board config: one number token is needed per producing tile');
  }
  const cells = growIsland(cfg.tiles.length, cfg.maxRadius, rng);
  const terrains = shuffle([...cfg.tiles], rng);

  const hexes: Hex[] = cells.map(([q, r], id) => ({
    id,
    q,
    r,
    ...hexToPixel(q, r),
    terrain: terrains[id],
    number: null,
    vertices: [],
    edges: [],
  }));
  assignNumbers(hexes, cfg.numbers, rng);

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

  const landKeys = new Set(hexes.map((h) => cellKey(h.q, h.r)));
  const seaKeys = new Set<string>();
  const sea: SeaCell[] = [];
  for (const h of hexes) {
    for (const [dq, dr] of HEX_DIRS) {
      const q = h.q + dq;
      const r = h.r + dr;
      const k = cellKey(q, r);
      if (landKeys.has(k) || seaKeys.has(k)) continue;
      seaKeys.add(k);
      sea.push({ q, r, ...hexToPixel(q, r) });
    }
  }

  const harbors = placeHarbors(hexes, vertices, edges, cfg.harbors, rng);
  return { hexes, vertices, edges, harbors, sea };
}

function placeHarbors(hexes: Hex[], vertices: Vertex[], edges: Edge[], types: HarborType[], rng: Rng): Harbor[] {
  const cx = hexes.reduce((s, h) => s + h.x, 0) / hexes.length;
  const cy = hexes.reduce((s, h) => s + h.y, 0) / hexes.length;
  const mid = (e: Edge) => ({ x: (vertices[e.a].x + vertices[e.b].x) / 2, y: (vertices[e.a].y + vertices[e.b].y) / 2 });

  const coastal = edges
    .filter((e) => e.hexes.length === 1)
    .map((e) => ({ e, angle: Math.atan2(mid(e).y - cy, mid(e).x - cx) }))
    .sort((a, b) => a.angle - b.angle)
    .map((c) => c.e);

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
  return chosen.map((e, i) => {
    const type = kinds[i];
    vertices[e.a].harbor = type;
    vertices[e.b].harbor = type;
    const m = mid(e);
    const land = hexes[e.hexes[0]];
    const dx = m.x - land.x;
    const dy = m.y - land.y;
    const len = Math.hypot(dx, dy);
    return { edge: e.id, type, x: m.x + (dx / len) * 0.62, y: m.y + (dy / len) * 0.62 };
  });
}
