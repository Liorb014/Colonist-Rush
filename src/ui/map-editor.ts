import { PIPS, SIDE_DIRS, hexCorner, hexToPixel, tokenLabel, tokenPips } from '../game/board';
import { customProblems, isLandTile, mapSpec, poolList } from '../game/maps';
import { makeRng } from '../game/rng';
import {
  RESOURCES,
  RESOURCE_INFO,
  TERRAINS,
  TERRAIN_INFO,
  TOKEN_NUMBERS,
  TWO_TWELVE,
  cleanCustomMap,
  type CustomCell,
  type CustomHarbor,
  type CustomMap,
  type CustomTile,
  type HarborType,
  type NumberToken,
  type Terrain,
} from '../game/types';
import { art, type ArtId } from './art';
import { sound } from './audio';
import { BoardCamera } from './camera';
import { esc } from './html';
import { errHtml, t, terrainName, tn } from './i18n';
import { saveMap } from './map-library';
import { UndoHistory } from './undo';

type Tool = CustomTile | 'home' | 'number' | 'harbor' | 'erase';
type HarborPick = HarborType | 'random' | 'remove';

/** The editor's canvas: a rectangle of hex cells, `W` columns by `H` rows. */
const W = 21;
const H = 15;
const at = (col: number, row: number): [number, number] => [col - Math.floor(row / 2), row];
const key = (q: number, r: number) => `${q},${r}`;
const FRAME: Array<[number, number]> = [];
for (let row = 0; row < H; row++) for (let col = 0; col < W; col++) FRAME.push(at(col, row));
const IN_FRAME = new Set(FRAME.map(([q, r]) => key(q, r)));

const SEA = '#1d5582';
const FOG = '#c9d3e6';
const RANDOM = '#8e7cc3';

const LAND_TOOLS = ['timber', 'clay', 'fiber', 'grain', 'iron', 'gold', 'wasteland'] as const;

const tileColor = (t: CustomTile) => (t === 'sea' ? SEA : t === 'fog' ? FOG : t === 'random' ? RANDOM : TERRAIN_INFO[t].color);
/** The drawing for each kind of tile. */
const tileArt = (t: CustomTile): ArtId => (t === 'wasteland' ? 'desert' : t === 'random' ? 'dice' : t);
const tileIcon = (t: CustomTile) => art(tileArt(t));

/** Tiles that can hold a number token. */
const takesNumber = (t: CustomTile) => t !== 'sea' && t !== 'wasteland';

const TEMPLATES = [
  { id: 'sea', label: 'Open sea' },
  { id: 'classic', label: 'Classic' },
  { id: 'heartland', label: 'Island' },
  { id: 'outer-isles', label: 'Isles' },
  { id: 'cloudbank', label: 'Cloudbank' },
  { id: 'clear', label: 'Clear' },
] as const;
type TemplateId = (typeof TEMPLATES)[number]['id'];

const f = (v: number) => +v.toFixed(3);
/** A drawing on the editor's board, centered on (x, y) and `size` across. */
const artAt = (id: ArtId, x: number, y: number, size: number, cls = '') =>
  `<use href="#art-${id}" x="${f(x - size / 2)}" y="${f(y - size / 2)}" width="${f(size)}" height="${f(size)}"${cls ? ` class="${cls}"` : ''} />`;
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

function template(id: TemplateId): CustomCell[] {
  if (id === 'clear') return [];
  if (id === 'sea') return FRAME.map(([q, r]) => ({ q, r, t: 'sea' }));
  const spec = mapSpec(id, 'standard', makeRng(Math.floor(Math.random() * 2 ** 31)));
  const everywhere = id === 'heartland' || id === 'classic';
  const cells: CustomCell[] = spec.cells.map((c) => {
    if (c.kind === 'sea') return { q: c.q, r: c.r, t: 'sea' };
    if (c.kind === 'fog') return c.hidden ? { q: c.q, r: c.r, t: 'fog', under: c.hidden } : { q: c.q, r: c.r, t: 'fog' };
    return c.home && !everywhere ? { q: c.q, r: c.r, t: c.terrain!, home: true } : { q: c.q, r: c.r, t: c.terrain! };
  });
  return centered(cells);
}

/** Which side of a hex a point (relative to its centre) is nearest: side i faces SIDE_DIRS[i]. */
const sideAt = (dx: number, dy: number) => (((Math.round((Math.atan2(dy, dx) * 180) / Math.PI / 60) % 6) + 6) % 6);

/**
 * Opens the map editor over the page. `onSave` gets the finished map, which is
 * also kept in this browser's map library.
 */
export function openMapEditor(initial: CustomMap | null, players: number, onSave: (map: CustomMap) => void): void {
  const cells = new Map<string, CustomCell>();
  let harbors: CustomHarbor[] = [];
  let pool: Partial<Record<Terrain, number>> = {};
  const load = (list: CustomCell[], hs: CustomHarbor[] = [], p: Partial<Record<Terrain, number>> = {}) => {
    cells.clear();
    for (const c of list) if (IN_FRAME.has(key(c.q, c.r))) cells.set(key(c.q, c.r), { ...c });
    harbors = hs.filter((h) => IN_FRAME.has(key(h.q, h.r))).map((h) => ({ ...h }));
    pool = { ...p };
  };
  load(initial?.cells ?? template('sea'), initial?.harbors, initial?.pool);
  let tool: Tool = 'timber';
  let under: Terrain | 'random' = 'random';
  /** The token the Number tool places; 0 takes tokens off. */
  let num: NumberToken | 0 = 8;
  let harborPick: HarborPick = 'any';
  let painting = false;
  let homeTo = true;

  const pts = FRAME.map(([q, r]) => hexToPixel(q, r));
  const minX = Math.min(...pts.map((p) => p.x)) - 1.3;
  const minY = Math.min(...pts.map((p) => p.y)) - 1.3;
  const maxX = Math.max(...pts.map((p) => p.x)) + 1.3;
  const maxY = Math.max(...pts.map((p) => p.y)) + 1.3;

  const cellSvg = (q: number, r: number): string => {
    const { x, y } = hexToPixel(q, r);
    const c = cells.get(key(q, r));
    if (!c) return `<g class="ed-cell empty" data-cell="${q},${r}"><polygon points="${hexPoints(x, y)}" /></g>`;
    const parts = [`<polygon points="${hexPoints(x, y)}" fill="${tileColor(c.t)}" />`];
    const hasNum = c.num !== undefined;
    const iy = hasNum ? y - 0.36 : y + 0.05;
    const size = hasNum ? 0.46 : 0.62;
    if (c.t === 'random') parts.push(`<text x="${f(x)}" y="${f(iy)}" font-size="${size}" class="ed-q">?</text>`);
    else if (c.t === 'fog') {
      parts.push(artAt('fog', x, iy, size * 1.15));
      parts.push(artAt(c.under ? tileArt(c.under) : 'dice', x + 0.5, y + (hasNum ? 0.05 : 0.45), 0.4, 'ed-under'));
    } else if (c.t !== 'sea') parts.push(artAt(tileArt(c.t), x, iy, size * 1.15));
    if (hasNum) {
      const hot = c.num === 6 || c.num === 8;
      parts.push(`<circle cx="${f(x)}" cy="${f(y + 0.22)}" r="0.34" class="ed-token" />`);
      parts.push(`<text x="${f(x)}" y="${f(y + 0.25)}" font-size="${c.num === TWO_TWELVE ? 0.22 : 0.34}" class="ed-num ${hot ? 'hot' : ''}">${tokenLabel(c.num!)}</text>`);
      parts.push(`<text x="${f(x)}" y="${f(y + 0.45)}" font-size="0.14" class="ed-pips ${hot ? 'hot' : ''}">${'•'.repeat(tokenPips(c.num!))}</text>`);
    }
    if (c.home && isLandTile(c.t)) parts.push(artAt('flag', x + 0.45, y - 0.5, 0.48));
    return `<g class="ed-cell ${c.t}" data-cell="${q},${r}">${parts.join('')}</g>`;
  };

  const harborSvg = (h: CustomHarbor): string => {
    const { x, y } = hexToPixel(h.q, h.r);
    const a = hexCorner(x, y, h.side);
    const b = hexCorner(x, y, (h.side + 1) % 6);
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const ox = x + (mx - x) * 1.55;
    const oy = y + (my - y) * 1.55;
    const icon = h.type === 'random' ? 'dice' : h.type === 'any' ? 'anchor' : h.type;
    const rate = h.type === 'random' ? '?' : h.type === 'any' ? '3:1' : '2:1';
    return `<g class="ed-harbor">
      <line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(ox)}" y2="${f(oy)}" /><line x1="${f(b.x)}" y1="${f(b.y)}" x2="${f(ox)}" y2="${f(oy)}" />
      <circle cx="${f(ox)}" cy="${f(oy)}" r="0.3" /><use href="#art-${icon}" x="${f(ox - 0.14)}" y="${f(oy - 0.2)}" width="0.28" height="0.28" />
      <text x="${f(ox)}" y="${f(oy + 0.2)}" font-size="0.13" class="ed-rate">${rate}</text></g>`;
  };

  /** Harbors only stand on land that faces water or the edge of the map. */
  const harborFits = (h: CustomHarbor) => {
    const c = cells.get(key(h.q, h.r));
    if (!c || !isLandTile(c.t)) return false;
    const [dq, dr] = SIDE_DIRS[h.side];
    const n = cells.get(key(h.q + dq, h.r + dr));
    return !n || n.t === 'sea';
  };

  const overlay = document.createElement('div');
  overlay.className = 'editor-overlay';
  overlay.innerHTML = `
    <div class="editor" role="dialog" aria-label="${t('Map editor')}">
      <header class="editor-top">
        <h2>${art('pencil')} ${t('Map editor')}</h2>
        <input class="editor-name" maxlength="24" placeholder="${t('Map name')}" aria-label="${t('Map name')}" value="${esc(initial?.name ?? t('My map'))}" />
        <div class="editor-templates"><span class="muted">${t('Start from')}</span>${TEMPLATES.map(
          (tp) => `<button type="button" data-tpl="${tp.id}">${t(tp.label)}</button>`,
        ).join('')}</div>
        <div class="editor-actions"><button type="button" class="primary" data-ed="save">${art('charts')} ${t('Save map')}</button><button type="button" class="ghost icon-btn ed-close" data-ed="cancel" title="${t('Close')}" aria-label="${t('Close')}">✕</button></div>
      </header>
      <div class="editor-body">
        <aside class="palette"></aside>
        <div class="editor-board">
          <svg class="editor-svg" viewBox="${f(minX)} ${f(minY)} ${f(maxX - minX)} ${f(maxY - minY)}" xmlns="http://www.w3.org/2000/svg">
            <g class="ed-cells">${FRAME.map(([q, r]) => cellSvg(q, r)).join('')}</g>
            <g class="ed-harbors"></g>
          </svg>
          <div class="cam-controls">
            <button type="button" data-cam="in" aria-label="+">+</button>
            <button type="button" data-cam="out" aria-label="−">−</button>
            <button type="button" data-cam="reset" aria-label="⟲">⟲</button>
          </div>
          <div class="cam-controls ed-history">
            <button type="button" data-ed="undo" title="${t('Undo')} (Ctrl+Z)" aria-label="${t('Undo')}" disabled>${art('undo')}</button>
            <button type="button" data-ed="redo" title="${t('Redo')} (Ctrl+Y)" aria-label="${t('Redo')}" disabled>${art('redo')}</button>
          </div>
        </div>
        <aside class="tool-options"></aside>
      </div>
      <footer class="editor-foot"><span class="editor-stats"></span><span class="editor-problems"></span></footer>
    </div>`;
  document.body.append(overlay);

  const svg = overlay.querySelector<SVGSVGElement>('.editor-svg')!;
  const cellLayer = svg.querySelector<SVGGElement>('.ed-cells')!;
  const harborLayer = svg.querySelector<SVGGElement>('.ed-harbors')!;
  const nameInput = overlay.querySelector<HTMLInputElement>('.editor-name')!;
  const palette = overlay.querySelector<HTMLElement>('.palette')!;
  const options = overlay.querySelector<HTMLElement>('.tool-options')!;

  // Undo and redo: snapshots of the whole map, one step per stroke or click.
  const steps = new UndoHistory();
  const snap = () => JSON.stringify({ cells: [...cells.values()], harbors, pool });
  const undoBtn = overlay.querySelector<HTMLButtonElement>('[data-ed="undo"]')!;
  const redoBtn = overlay.querySelector<HTMLButtonElement>('[data-ed="redo"]')!;
  const syncHistory = () => {
    undoBtn.disabled = !steps.canUndo;
    redoBtn.disabled = !steps.canRedo;
  };
  /** Ends a change that started at `before`: it becomes one step to undo. */
  const record = (before: string) => {
    steps.record(before, snap());
    syncHistory();
  };
  /** Where the brush stroke in progress started, if one is. */
  let strokeFrom: string | null = null;
  const endStroke = () => {
    if (strokeFrom === null) return;
    record(strokeFrom);
    strokeFrom = null;
  };
  const restore = (state: string | null) => {
    if (state === null) return;
    const s = JSON.parse(state) as { cells: CustomCell[]; harbors: CustomHarbor[]; pool: Partial<Record<Terrain, number>> };
    load(s.cells, s.harbors, s.pool);
    cellLayer.innerHTML = FRAME.map(([q, r]) => cellSvg(q, r)).join('');
    sound.play('click');
    refresh();
  };
  const undo = () => {
    endStroke();
    restore(steps.undo(snap()));
  };
  const redo = () => {
    endStroke();
    restore(steps.redo(snap()));
  };

  // Closing without saving asks first, if anything changed.
  const startState = snap();
  const startName = nameInput.value;
  const leave = () => {
    if ((snap() !== startState || nameInput.value !== startName) && !confirm(t('Leave the map editor? Your changes will be lost.'))) return;
    close();
  };

  const current = (): CustomMap => {
    const list = [...cells.values()];
    const map: CustomMap = { name: nameInput.value.trim() || t('My map'), cells: list };
    const hs = harbors.filter(harborFits);
    if (hs.length) map.harbors = hs;
    if (Object.values(pool).some((n) => (n ?? 0) > 0)) map.pool = { ...pool };
    return map;
  };

  const renderPalette = () => {
    const brush = (id: Tool, label: string, emoji: string, color?: string, note?: string) =>
      `<button type="button" class="brush ${tool === id ? 'sel' : ''}" data-tool="${id}" title="${note ?? label}">
        <span class="brush-icon" ${color ? `style="background:${color}"` : ''}>${emoji}</span><span>${label}</span></button>`;
    palette.innerHTML = `
      <h4>${t('Tiles')}</h4>
      ${LAND_TOOLS.map((x) => brush(x, terrainName(x), tileIcon(x), TERRAIN_INFO[x].color)).join('')}
      ${brush('sea', t('Sea'), art('sea'), SEA, t('Ships sail here'))}
      ${brush('random', t('Random'), art('dice'), RANDOM, t('A random land tile, picked when the game starts'))}
      ${brush('fog', t('Cloud'), art('fog'), FOG, t('Hides a land tile until someone sails or builds next to it'))}
      <h4>${t('Extras')}</h4>
      ${brush('number', t('Number'), art('number'), '#f3e6c4', t('Put a number token on a tile'))}
      ${brush('harbor', t('Harbor'), art('anchor'), '#c79a5b', t('Put a harbor on a coast'))}
      ${brush('home', t('Starting tile'), art('flag'), undefined, t('Mark where players may start. No marks: anywhere on land.'))}
      ${brush('erase', t('Erase'), art('eraser'), undefined, t('Remove a tile from the map'))}`;
  };

  const renderOptions = () => {
    let html = '';
    if (tool === 'fog') {
      const pick = (v: Terrain | 'random', label: string, emoji: string) =>
        `<button type="button" class="opt ${under === v ? 'sel' : ''}" data-under="${v}">${emoji} ${label}</button>`;
      html = `<h4>${art('fog')} ${t('Under the cloud')}</h4><p class="muted">${t('What players find when they uncover it. Clouds always hide land.')}</p>
        <div class="opt-list">${pick('random', t('Random'), art('dice'))}${TERRAINS.map((x) => pick(x, terrainName(x), tileIcon(x))).join('')}</div>`;
    } else if (tool === 'number') {
      html = `<h4>${art('number')} ${t('Number token')}</h4><p class="muted">${t('Click tiles to give them this number. Tiles without one get a random number.')}</p>
        <div class="opt-grid">${TOKEN_NUMBERS.map((n) => `<button type="button" class="opt num ${num === n ? 'sel' : ''} ${n === 6 || n === 8 ? 'hot' : ''}" data-num="${n}">${n}<small>${'•'.repeat(PIPS[n])}</small></button>`).join('')}
        <button type="button" class="opt num twin ${num === TWO_TWELVE ? 'sel' : ''}" data-num="${TWO_TWELVE}" title="${t('2 and 12 on one tile: it pays out when either is rolled')}">${tokenLabel(TWO_TWELVE)}<small>${'•'.repeat(tokenPips(TWO_TWELVE))}</small></button>
        <button type="button" class="opt num ${num === 0 ? 'sel' : ''}" data-num="0" title="${t('Remove')}">✕</button></div>`;
    } else if (tool === 'harbor') {
      const pick = (v: HarborPick, label: string) => `<button type="button" class="opt ${harborPick === v ? 'sel' : ''}" data-harbor="${v}">${label}</button>`;
      html = `<h4>${art('anchor')} ${t('Harbor')}</h4><p class="muted">${t('Click near the coast side of a land tile that faces the sea. Maps without harbors get them spread at random.')}</p>
        <div class="opt-list">${pick('any', `${art('anchor')} 3:1 ${t('Any')}`)}${RESOURCES.map((r) => pick(r, `${art(r)} 2:1 ${t(RESOURCE_INFO[r].label)}`)).join('')}
        ${pick('random', `${art('dice')} ${t('Random')}`)}${pick('remove', `✕ ${t('Remove')}`)}</div>`;
    } else if (tool === 'random') {
      const randomCount = [...cells.values()].filter((c) => c.t === 'random').length;
      const required = TERRAINS.reduce((s, x) => s + (pool[x] ?? 0), 0);
      html = `<h4>${art('dice')} ${t('Random area')}</h4><p class="muted">${t('Paint an area with random tiles, then say which tiles it must hold. The rest is a usual mix.')}</p>
        <p class="pool-count ${required > randomCount ? 'bad' : ''}">${tn('{n} random tile', '{n} random tiles', randomCount)} · ${t('{n} required', { n: required })}</p>
        <div class="pool">${TERRAINS.map(
          (x) => `<div class="pool-row"><span>${tileIcon(x)} ${terrainName(x)}</span>
          <span class="stepper"><button type="button" data-pool="${x}:-" ${pool[x] ? '' : 'disabled'}>−</button><b>${pool[x] ?? 0}</b><button type="button" data-pool="${x}:+">+</button></span></div>`,
        ).join('')}</div>`;
    } else if (tool === 'home') html = `<h4>${art('flag')} ${t('Starting tile')}</h4><p class="muted">${t('Mark where players may start. No marks: anywhere on land.')}</p>`;
    else if (tool === 'erase') html = `<h4>${art('eraser')} ${t('Erase')}</h4><p class="muted">${t('Remove a tile from the map')}</p>`;
    else html = `<h4>${tileIcon(tool)} ${tool === 'sea' ? t('Sea') : terrainName(tool as Terrain)}</h4><p class="muted">${t('Click or drag to paint.')}</p><p class="muted phone-only">${t('Pinch or use + and − to zoom; move the map with two fingers.')}</p>`;
    options.innerHTML = html;
  };

  const refresh = () => {
    renderPalette();
    renderOptions();
    harborLayer.innerHTML = harbors.filter(harborFits).map(harborSvg).join('');
    const list = [...cells.values()];
    const count = (pred: (c: CustomCell) => boolean) => list.filter(pred).length;
    const land = count((c) => isLandTile(c.t));
    overlay.querySelector('.editor-stats')!.innerHTML = [
      t('{n} land', { n: land }),
      t('{n} random', { n: count((c) => c.t === 'random') }),
      t('{n} gold', { n: count((c) => c.t === 'gold') }),
      t('{n} sea', { n: count((c) => c.t === 'sea') }),
      t('{n} cloud', { n: count((c) => c.t === 'fog') }),
      t('{n} numbers', { n: count((c) => c.num !== undefined) }),
      t('{n} harbors', { n: harbors.filter(harborFits).length }),
      t('{n} starting', { n: count((c) => !!c.home && isLandTile(c.t)) }),
    ].join(' · ');
    const problems = list.length ? customProblems(current(), players) : [];
    overlay.querySelector('.editor-problems')!.innerHTML = problems[0] ? errHtml(problems[0]) : '';
    syncHistory();
  };

  const redrawCell = (q: number, r: number) => {
    const g = cellLayer.querySelector(`[data-cell="${q},${r}"]`);
    if (g) g.outerHTML = cellSvg(q, r);
  };

  const cellAt = (target: EventTarget | null) => {
    const g = (target as Element | null)?.closest?.<SVGGElement>('[data-cell]');
    if (!g) return null;
    const [q, r] = g.dataset.cell!.split(',').map(Number);
    return { q, r, k: key(q, r) };
  };

  const paint = (target: EventTarget | null) => {
    const hit = cellAt(target);
    if (!hit) return;
    const { q, r, k } = hit;
    const c = cells.get(k);
    if (tool === 'erase') {
      cells.delete(k);
    } else if (tool === 'home') {
      if (!c || !isLandTile(c.t)) return;
      if (homeTo) c.home = true;
      else delete c.home;
    } else if (tool === 'number') {
      if (!c || !takesNumber(c.t)) return;
      if (num === 0) delete c.num;
      else c.num = num;
    } else if (tool !== 'harbor') {
      const next: CustomCell = { q, r, t: tool };
      if (c?.home && isLandTile(tool)) next.home = true;
      if (tool === 'fog' && under !== 'random') next.under = under;
      if (c?.num !== undefined && takesNumber(tool)) next.num = c.num;
      cells.set(k, next);
    }
    redrawCell(q, r);
    refresh();
  };

  const placeHarbor = (e: PointerEvent) => {
    const hit = cellAt(e.target);
    const m = svg.getScreenCTM();
    if (!hit || !m) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    const centre = hexToPixel(hit.q, hit.r);
    const side = sideAt(p.x - centre.x, p.y - centre.y);
    harbors = harbors.filter((h) => !(h.q === hit.q && h.r === hit.r && h.side === side));
    if (harborPick !== 'remove') {
      const h: CustomHarbor = { q: hit.q, r: hit.r, side, type: harborPick };
      if (!harborFits(h)) {
        overlay.querySelector('.editor-problems')!.innerHTML = t('Harbors go on a land tile, on a side that faces the sea.');
        sound.play('bad');
        return;
      }
      harbors.push(h);
    }
    sound.play('build');
    refresh();
  };

  // Wheel or two fingers zoom and move the view; one finger keeps painting.
  const camera = new BoardCamera(overlay.querySelector<HTMLElement>('.editor-board')!, { svgSelector: '.editor-svg', dragToPan: false });
  camera.setBox({ x: minX, y: minY, w: maxX - minX, h: maxY - minY });
  const down = new Set<number>();
  const lift = (e: PointerEvent) => down.delete(e.pointerId);
  window.addEventListener('pointerup', lift);
  window.addEventListener('pointercancel', lift);

  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    down.add(e.pointerId);
    // A second finger means a pinch, not more paint.
    if (down.size > 1) {
      painting = false;
      return;
    }
    const before = snap();
    if (tool === 'harbor') {
      placeHarbor(e);
      return record(before);
    }
    painting = tool !== 'number';
    if (tool === 'home') {
      const hit = cellAt(e.target);
      homeTo = !(hit && cells.get(hit.k)?.home);
    }
    paint(e.target);
    // A whole stroke is one step to undo, recorded when the pointer lifts.
    if (painting) strokeFrom = before;
    else record(before);
  });
  svg.addEventListener('pointermove', (e) => painting && down.size < 2 && paint(document.elementFromPoint(e.clientX, e.clientY)));
  const stop = () => {
    painting = false;
    endStroke();
  };
  window.addEventListener('pointerup', stop);
  window.addEventListener('pointercancel', stop);

  const close = () => {
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
    window.removeEventListener('pointerup', lift);
    window.removeEventListener('pointercancel', lift);
    camera.destroy();
    window.removeEventListener('keydown', onKey);
    overlay.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') return leave();
    // Ctrl+Z and Ctrl+Y (or Ctrl+Shift+Z), by key position so every keyboard layout works.
    // The name box keeps its own undo for typing.
    if (!(e.ctrlKey || e.metaKey) || e.altKey || (e.target as Element | null)?.closest?.('input, textarea')) return;
    if (e.code === 'KeyZ' && !e.shiftKey) undo();
    else if (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey)) redo();
    else return;
    e.preventDefault();
  };
  window.addEventListener('keydown', onKey);

  overlay.addEventListener('click', (e) => {
    const el = e.target as Element;
    const cam = el.closest<HTMLElement>('[data-cam]')?.dataset.cam;
    if (cam) {
      if (cam === 'in') camera.zoomBy(1.3);
      else if (cam === 'out') camera.zoomBy(1 / 1.3);
      else camera.reset();
      return;
    }
    const pickTool = el.closest<HTMLElement>('[data-tool]');
    if (pickTool) {
      tool = pickTool.dataset.tool as Tool;
      sound.play('click');
      return refresh();
    }
    const u = el.closest<HTMLElement>('[data-under]');
    if (u) {
      under = u.dataset.under as Terrain | 'random';
      return refresh();
    }
    const n = el.closest<HTMLElement>('[data-num]');
    if (n) {
      num = n.dataset.num === TWO_TWELVE ? TWO_TWELVE : Number(n.dataset.num);
      return refresh();
    }
    const hb = el.closest<HTMLElement>('[data-harbor]');
    if (hb) {
      harborPick = hb.dataset.harbor as HarborPick;
      return refresh();
    }
    const pl = el.closest<HTMLElement>('[data-pool]');
    if (pl) {
      const before = snap();
      const [terrain, dir] = pl.dataset.pool!.split(':') as [Terrain, '+' | '-'];
      const next = Math.max(0, Math.min(99, (pool[terrain] ?? 0) + (dir === '+' ? 1 : -1)));
      if (next) pool[terrain] = next;
      else delete pool[terrain];
      record(before);
      return refresh();
    }
    const tpl = el.closest<HTMLElement>('[data-tpl]');
    if (tpl) {
      const before = snap();
      load(template(tpl.dataset.tpl as TemplateId));
      cellLayer.innerHTML = FRAME.map(([q, r]) => cellSvg(q, r)).join('');
      record(before);
      return refresh();
    }
    const action = el.closest<HTMLElement>('[data-ed]')?.dataset.ed;
    if (action === 'cancel') leave();
    else if (action === 'undo') undo();
    else if (action === 'redo') redo();
    else if (action === 'save') {
      const map = cleanCustomMap(current());
      if (!map) {
        overlay.querySelector('.editor-problems')!.innerHTML = t('Paint at least one tile first.');
        return;
      }
      const missing = poolList(map).length - map.cells.filter((c) => c.t === 'random').length;
      if (missing > 0 && !confirm(t('The random area is smaller than the tiles it must hold. Save anyway?'))) return;
      saveMap(map);
      close();
      onSave(map);
    }
  });
  refresh();
}
