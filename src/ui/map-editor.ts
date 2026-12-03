import { hexCorner, hexToPixel } from '../game/board';
import { customProblems, isLandTile, mapSpec } from '../game/maps';
import { makeRng } from '../game/rng';
import { TERRAIN_INFO, type CustomCell, type CustomMap, type CustomTile } from '../game/types';
import { esc } from './html';
import { saveMap } from './map-library';

type Brush = CustomTile | 'home' | 'erase';

/** The editor's canvas: a rectangle of hex cells, `W` columns by `H` rows. */
const W = 21;
const H = 15;
const at = (col: number, row: number): [number, number] => [col - Math.floor(row / 2), row];
const key = (q: number, r: number) => `${q},${r}`;
const FRAME: Array<[number, number]> = [];
for (let row = 0; row < H; row++) for (let col = 0; col < W; col++) FRAME.push(at(col, row));
const IN_FRAME = new Set(FRAME.map(([q, r]) => key(q, r)));

const TILE_LOOK: Record<CustomTile, { label: string; icon: string; color: string }> = {
  timber: TERRAIN_INFO.timber,
  clay: TERRAIN_INFO.clay,
  fiber: TERRAIN_INFO.fiber,
  grain: TERRAIN_INFO.grain,
  iron: TERRAIN_INFO.iron,
  wasteland: TERRAIN_INFO.wasteland,
  gold: TERRAIN_INFO.gold,
  sea: { label: 'Sea', icon: '🌊', color: '#1d5582' },
  fog: { label: 'Cloud', icon: '☁️', color: '#c9d3e6' },
};

const BRUSHES: Array<{ brush: Brush; label: string; icon: string; color?: string; note?: string }> = [
  ...(['timber', 'clay', 'fiber', 'grain', 'iron', 'gold', 'wasteland'] as const).map((t) => ({ brush: t, ...TILE_LOOK[t] })),
  { brush: 'sea', ...TILE_LOOK.sea, note: 'Ships sail here' },
  { brush: 'fog', ...TILE_LOOK.fog, note: 'Hides a random tile: land, gold or sea' },
  { brush: 'home', label: 'Starting tile', icon: '🚩', note: 'Mark where players may start. No marks: anywhere on land.' },
  { brush: 'erase', label: 'Erase', icon: '🧽', note: 'Remove a tile from the map' },
];

const TEMPLATES = [
  { id: 'sea', label: 'Open sea' },
  { id: 'heartland', label: 'Island' },
  { id: 'outer-isles', label: 'Isles' },
  { id: 'cloudbank', label: 'Cloudbank' },
  { id: 'clear', label: 'Clear' },
] as const;

const f = (v: number) => +v.toFixed(3);
const hexPoints = (x: number, y: number, scale = 0.96) =>
  Array.from({ length: 6 }, (_, i) => {
    const c = hexCorner(0, 0, i);
    return `${f(x + c.x * scale)},${f(y + c.y * scale)}`;
  }).join(' ');

/** Moves template cells into the middle of the canvas (by whole row pairs, so shapes keep their form). */
function centered(cells: CustomCell[]): CustomCell[] {
  const cols = cells.map((c) => c.q + Math.floor(c.r / 2));
  const rows = cells.map((c) => c.r);
  const dc = Math.floor((W - 1 - Math.max(...cols) - Math.min(...cols)) / 2);
  let dr = Math.floor((H - 1 - Math.max(...rows) - Math.min(...rows)) / 2);
  if (dr % 2) dr--;
  return cells
    .map((c) => {
      const row = c.r + dr;
      const col = c.q + Math.floor(c.r / 2) + dc;
      const [q, r] = at(col, row);
      return { ...c, q, r };
    })
    .filter((c) => IN_FRAME.has(key(c.q, c.r)));
}

function template(id: (typeof TEMPLATES)[number]['id']): CustomCell[] {
  if (id === 'clear') return [];
  if (id === 'sea') return FRAME.map(([q, r]) => ({ q, r, t: 'sea' }));
  const spec = mapSpec(id, 'standard', makeRng(Math.floor(Math.random() * 2 ** 31)));
  const cells: CustomCell[] = spec.cells.map((c) => {
    const t: CustomTile = c.kind === 'land' ? c.terrain! : c.kind;
    return c.kind === 'land' && c.home && id !== 'heartland' ? { q: c.q, r: c.r, t, home: true } : { q: c.q, r: c.r, t };
  });
  return centered(cells);
}

/**
 * Opens the map editor over the page. `onSave` gets the finished map, which is
 * also kept in this browser's map library.
 */
export function openMapEditor(initial: CustomMap | null, players: number, onSave: (map: CustomMap) => void): void {
  const cells = new Map<string, CustomCell>();
  const load = (list: CustomCell[]) => {
    cells.clear();
    for (const c of list) if (IN_FRAME.has(key(c.q, c.r))) cells.set(key(c.q, c.r), { ...c });
  };
  load(initial?.cells ?? template('sea'));
  let brush: Brush = 'timber';
  let painting = false;
  let homeTo = true;

  const pts = FRAME.map(([q, r]) => hexToPixel(q, r));
  const minX = Math.min(...pts.map((p) => p.x)) - 1;
  const minY = Math.min(...pts.map((p) => p.y)) - 1;
  const maxX = Math.max(...pts.map((p) => p.x)) + 1;
  const maxY = Math.max(...pts.map((p) => p.y)) + 1;

  const cellSvg = (q: number, r: number): string => {
    const { x, y } = hexToPixel(q, r);
    const c = cells.get(key(q, r));
    if (!c) return `<g class="ed-cell empty" data-cell="${q},${r}"><polygon points="${hexPoints(x, y)}" /></g>`;
    const look = TILE_LOOK[c.t];
    return `<g class="ed-cell ${c.t}" data-cell="${q},${r}">
      <polygon points="${hexPoints(x, y)}" fill="${look.color}" />
      ${c.t === 'sea' ? '' : `<text x="${f(x)}" y="${f(y + 0.05)}" font-size="0.62">${look.icon}</text>`}
      ${c.home && isLandTile(c.t) ? `<text x="${f(x + 0.45)}" y="${f(y - 0.5)}" font-size="0.42">🚩</text>` : ''}
    </g>`;
  };

  const overlay = document.createElement('div');
  overlay.className = 'editor-overlay';
  overlay.innerHTML = `
    <div class="editor" role="dialog" aria-label="Map editor">
      <header class="editor-top">
        <h2>Map editor</h2>
        <input class="editor-name" maxlength="24" placeholder="Map name" aria-label="Map name" value="${esc(initial?.name ?? 'My map')}" />
        <div class="editor-templates"><span class="muted">Start from</span>${TEMPLATES.map(
          (t) => `<button type="button" data-tpl="${t.id}">${t.label}</button>`,
        ).join('')}</div>
        <div class="editor-actions"><button type="button" data-ed="cancel">Cancel</button><button type="button" class="primary" data-ed="save">Save map</button></div>
      </header>
      <div class="editor-body">
        <aside class="palette">${BRUSHES.map(
          (b) => `<button type="button" class="brush" data-brush="${b.brush}" title="${esc(b.note ?? b.label)}">
            <span class="brush-icon" ${b.color ? `style="background:${b.color}"` : ''}>${b.icon}</span><span>${b.label}</span></button>`,
        ).join('')}</aside>
        <div class="editor-board">
          <svg class="editor-svg" viewBox="${f(minX)} ${f(minY)} ${f(maxX - minX)} ${f(maxY - minY)}" xmlns="http://www.w3.org/2000/svg">
            ${FRAME.map(([q, r]) => cellSvg(q, r)).join('')}
          </svg>
        </div>
      </div>
      <footer class="editor-foot"><span class="editor-stats"></span><span class="editor-problems"></span>
        <span class="muted">Numbers and harbors are placed when a game starts. Click or drag to paint.</span></footer>
    </div>`;
  document.body.append(overlay);

  const svg = overlay.querySelector<SVGSVGElement>('.editor-svg')!;
  const nameInput = overlay.querySelector<HTMLInputElement>('.editor-name')!;

  const current = (): CustomMap => ({ name: nameInput.value.trim() || 'My map', cells: [...cells.values()] });

  const refresh = () => {
    overlay.querySelectorAll('.brush').forEach((b) => b.classList.toggle('sel', (b as HTMLElement).dataset.brush === brush));
    const list = [...cells.values()];
    const count = (pred: (c: CustomCell) => boolean) => list.filter(pred).length;
    const land = count((c) => isLandTile(c.t));
    overlay.querySelector('.editor-stats')!.textContent =
      `${land} land · ${count((c) => c.t === 'gold')} gold · ${count((c) => c.t === 'sea')} sea · ${count((c) => c.t === 'fog')} cloud · ${count((c) => !!c.home && isLandTile(c.t))} starting`;
    const problems = customProblems(list.length ? current() : null, players);
    overlay.querySelector('.editor-problems')!.textContent = problems[0] ?? '';
  };

  const paint = (target: EventTarget | null) => {
    const g = (target as Element | null)?.closest?.<SVGGElement>('[data-cell]');
    if (!g) return;
    const [q, r] = g.dataset.cell!.split(',').map(Number);
    const k = key(q, r);
    const c = cells.get(k);
    if (brush === 'erase') cells.delete(k);
    else if (brush === 'home') {
      if (!c || !isLandTile(c.t)) return;
      if (homeTo) c.home = true;
      else delete c.home;
    } else cells.set(k, { q, r, t: brush, ...(c?.home && isLandTile(brush) ? { home: true } : {}) });
    g.outerHTML = cellSvg(q, r);
    refresh();
  };

  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    painting = true;
    if (brush === 'home') {
      const g = (e.target as Element).closest<SVGGElement>('[data-cell]');
      homeTo = !(g && cells.get(g.dataset.cell!)?.home);
    }
    paint(e.target);
  });
  svg.addEventListener('pointermove', (e) => painting && paint(document.elementFromPoint(e.clientX, e.clientY)));
  const stop = () => (painting = false);
  window.addEventListener('pointerup', stop);

  const close = () => {
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('keydown', onKey);
    overlay.remove();
  };
  const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
  window.addEventListener('keydown', onKey);

  overlay.addEventListener('click', (e) => {
    const el = e.target as Element;
    const b = el.closest<HTMLElement>('[data-brush]');
    if (b) {
      brush = b.dataset.brush as Brush;
      return refresh();
    }
    const tpl = el.closest<HTMLElement>('[data-tpl]');
    if (tpl) {
      load(template(tpl.dataset.tpl as (typeof TEMPLATES)[number]['id']));
      svg.innerHTML = FRAME.map(([q, r]) => cellSvg(q, r)).join('');
      return refresh();
    }
    const action = el.closest<HTMLElement>('[data-ed]')?.dataset.ed;
    if (action === 'cancel') close();
    else if (action === 'save') {
      if (!cells.size) return void overlay.querySelector('.editor-problems')!.replaceChildren('Paint at least one tile first.');
      const map = current();
      saveMap(map);
      close();
      onSave(map);
    }
  });
  refresh();
}
