import { hexCorner, hexToPixel } from '../game/board';
import { mapSpec } from '../game/maps';
import { weeklyTheme } from '../game/themes';
import { makeRng } from '../game/rng';
import { TERRAIN_INFO, type CustomMap, type MapId, type MapSize, type Terrain } from '../game/types';

const SEA = '#1f5f95';
const FOG = '#c9d3e6';
const RANDOM = '#8e7cc3';
const TILT = 0.8;

interface Cell {
  q: number;
  r: number;
  fill: string;
  mark?: string;
}

const f = (v: number) => +v.toFixed(2);
const cache = new Map<string, string>();

function draw(cells: Cell[]): string {
  if (!cells.length) return '<svg class="map-thumb empty" viewBox="0 0 10 6"></svg>';
  const pts = cells.map((c) => ({ c, ...hexToPixel(c.q, c.r) }));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y * TILT);
  const minX = Math.min(...xs) - 1.05;
  const minY = Math.min(...ys) - 1;
  const w = Math.max(...xs) + 1.05 - minX;
  const h = Math.max(...ys) + 1.15 - minY;
  const hexes = pts
    .sort((a, b) => a.y - b.y)
    .map(({ c, x, y }) => {
      const corners = Array.from({ length: 6 }, (_, i) => {
        const k = hexCorner(0, 0, i);
        return `${f(x + k.x * 0.97)},${f((y + k.y * 0.97) * TILT)}`;
      }).join(' ');
      const raised = c.fill !== SEA;
      const side = raised
        ? `<polygon points="${Array.from({ length: 6 }, (_, i) => {
            const k = hexCorner(0, 0, i);
            return `${f(x + k.x * 0.97)},${f((y + k.y * 0.97) * TILT + 0.22)}`;
          }).join(' ')}" fill="#00000055" />`
        : '';
      const mark = c.mark ? `<text x="${f(x)}" y="${f(y * TILT + 0.32)}" font-size="0.9" text-anchor="middle" fill="#fff" font-weight="800">${c.mark}</text>` : '';
      return `${side}<polygon points="${corners}" fill="${c.fill}" />${mark}`;
    })
    .join('');
  return `<svg class="map-thumb" viewBox="${f(minX)} ${f(minY)} ${f(w)} ${f(h)}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${hexes}</svg>`;
}

/** A small picture of a ready-made map (the same layout every time, so players can compare). The Map of the Week shows this week's theme. */
export function presetPreview(map: Exclude<MapId, 'custom'>, size: MapSize): string {
  const theme = weeklyTheme();
  const key = map === 'weekly' ? `${map}:${theme}:${size}` : `${map}:${size}`;
  let svg = cache.get(key);
  if (!svg) {
    const spec = mapSpec(map, size, makeRng(20261204), theme);
    svg = draw(
      spec.cells.map((c) => ({
        q: c.q,
        r: c.r,
        fill: c.kind === 'sea' ? SEA : c.kind === 'fog' ? FOG : TERRAIN_INFO[c.terrain as Terrain].color,
      })),
    );
    cache.set(key, svg);
  }
  return svg;
}

/** A small picture of a hand-drawn map. Random tiles show a "?". */
export function customPreview(map: CustomMap | null): string {
  if (!map) return draw([]);
  return draw(
    map.cells.map((c) => ({
      q: c.q,
      r: c.r,
      fill: c.t === 'sea' ? SEA : c.t === 'fog' ? FOG : c.t === 'random' ? RANDOM : TERRAIN_INFO[c.t].color,
      mark: c.t === 'random' ? '?' : undefined,
    })),
  );
}

export function mapPreview(map: MapId, size: MapSize, custom: CustomMap | null): string {
  return map === 'custom' ? customPreview(custom) : presetPreview(map, size);
}
