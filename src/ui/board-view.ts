import { PIPS, hexCorner } from '../game/board';
import type { Game } from '../game/game';
import { RESOURCE_INFO, TERRAIN_INFO } from '../game/types';

export type Highlight =
  | { kind: 'none' }
  | { kind: 'outposts'; ids: number[] }
  | { kind: 'strongholds'; ids: number[] }
  | { kind: 'roads'; ids: number[] }
  | { kind: 'ships'; ids: number[] }
  | { kind: 'hexes'; ids: number[] };

const OUTLINE = '#0d1426';
const f = (v: number) => +v.toFixed(3);

function hexPoints(x: number, y: number, scale = 1): string {
  return Array.from({ length: 6 }, (_, i) => {
    const c = hexCorner(0, 0, i);
    return `${f(x + c.x * scale)},${f(y + c.y * scale)}`;
  }).join(' ');
}

function outpostPath(x: number, y: number): string {
  const s = 0.25;
  return `M${f(x - s)},${f(y + s * 0.85)} L${f(x - s)},${f(y - s * 0.15)} L${f(x)},${f(y - s * 1.05)} L${f(x + s)},${f(y - s * 0.15)} L${f(x + s)},${f(y + s * 0.85)} Z`;
}

function strongholdPath(x: number, y: number): string {
  const s = 0.32;
  const pts: Array<[number, number]> = [
    [-1, 0.8], [-1, -0.6], [-0.6, -0.6], [-0.6, -0.95], [-0.2, -0.95], [-0.2, -0.6],
    [0.2, -0.6], [0.2, -0.95], [0.6, -0.95], [0.6, -0.6], [1, -0.6], [1, 0.8],
  ];
  return 'M' + pts.map(([px, py]) => `${f(x + px * s)},${f(y + py * s)}`).join(' L') + ' Z';
}

/** A small sailing boat standing on (x, y). */
function shipPath(x: number, y: number): string {
  const s = 0.2;
  const p = (px: number, py: number) => `${f(x + px * s)},${f(y + py * s)}`;
  // Hull, then mast and sail.
  return `M${p(-1.15, 0.25)} L${p(1.15, 0.25)} L${p(0.7, 0.85)} L${p(-0.7, 0.85)} Z M${p(-0.08, 0.2)} L${p(-0.08, -1.15)} L${p(0.85, 0.05)} Z`;
}

const PLANK = '#9a6a3a';
const PLANK_DARK = '#4e3117';

/**
 * A wooden dock off one coast edge: two plank walkways from the shore corners
 * out to a deck on posts, with a sign showing the trade rate.
 */
function dockSvg(game: Game, h: Game['board']['harbors'][number]): string {
  const { vertices, edges } = game.board;
  const e = edges[h.edge];
  const a = vertices[e.a];
  const b = vertices[e.b];
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  // u points out to sea, w runs along the coast.
  let ux = h.x - mx;
  let uy = h.y - my;
  const ul = Math.hypot(ux, uy) || 1;
  ux /= ul;
  uy /= ul;
  let wx = b.x - a.x;
  let wy = b.y - a.y;
  const wl = Math.hypot(wx, wy) || 1;
  wx /= wl;
  wy /= wl;
  const at = (w: number, u: number) => ({ x: mx + wx * w + ux * u, y: my + wy * w + uy * u });
  const pt = (w: number, u: number) => {
    const p = at(w, u);
    return `${f(p.x)},${f(p.y)}`;
  };
  const line = (p: { x: number; y: number }, q: { x: number; y: number }, cls: string) =>
    `<line x1="${f(p.x)}" y1="${f(p.y)}" x2="${f(q.x)}" y2="${f(q.y)}" class="${cls}" />`;
  const out: string[] = ['<g class="harbor-dock">'];
  // Walkways from each shore corner to the deck.
  for (const [p, w] of [[a, -0.24], [b, 0.24]] as const) {
    const q = at(w, 0.38);
    out.push(line(p, q, 'dock-walk'), line(p, q, 'dock-seams'));
  }
  // The deck, its boards and its posts.
  out.push(`<polygon points="${pt(-0.42, 0.34)} ${pt(0.42, 0.34)} ${pt(0.42, 0.9)} ${pt(-0.42, 0.9)}" class="dock-deck" fill="${PLANK}" stroke="${PLANK_DARK}" />`);
  for (const u of [0.48, 0.62, 0.76]) out.push(line(at(-0.42, u), at(0.42, u), 'dock-board'));
  for (const [w, u] of [[-0.42, 0.34], [0.42, 0.34], [-0.42, 0.9], [0.42, 0.9], [0, 0.9]] as const) {
    const p = at(w, u);
    out.push(`<circle cx="${f(p.x)}" cy="${f(p.y)}" r="0.05" class="dock-post" />`);
  }
  // The sign.
  const s = at(0, 0.63);
  const generic = h.type === 'any';
  out.push(`<rect x="${f(s.x - 0.27)}" y="${f(s.y - 0.21)}" width="0.54" height="0.42" rx="0.07" class="dock-sign" />`);
  out.push(`<text x="${f(s.x)}" y="${f(s.y - 0.07)}" class="harbor-icon">${generic ? '⚓' : RESOURCE_INFO[h.type as Exclude<typeof h.type, 'any'>].icon}</text>`);
  out.push(`<text x="${f(s.x)}" y="${f(s.y + 0.12)}" class="harbor-text">${generic ? '3:1' : '2:1'}</text>`);
  out.push('</g>');
  return out.join('');
}

function edgeTarget(game: Game, id: number, cls: string): string {
  const { vertices, edges } = game.board;
  const a = vertices[edges[id].a];
  const b = vertices[edges[id].b];
  return `<g class="edge-target ${cls}" data-edge="${id}"><line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" class="edge-hit" /><line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" class="edge-mark" /></g>`;
}

export function boardViewBox(game: Game): string {
  const cells = [...game.board.hexes, ...game.board.sea];
  const xs = cells.map((c) => c.x);
  const ys = cells.map((c) => c.y);
  const minX = Math.min(...xs) - 1;
  const maxX = Math.max(...xs) + 1;
  const minY = Math.min(...ys) - 1.1;
  const maxY = Math.max(...ys) + 1.1;
  return `${f(minX)} ${f(minY)} ${f(maxX - minX)} ${f(maxY - minY)}`;
}

export function renderBoard(game: Game, hl: Highlight): string {
  const { hexes, vertices, edges, harbors, sea } = game.board;
  const out: string[] = [];
  const rolled = game.dice && game.hasRolled ? game.dice[0] + game.dice[1] : null;

  out.push(`<svg class="board" viewBox="${boardViewBox(game)}" xmlns="http://www.w3.org/2000/svg">`);

  // Water around the island.
  out.push('<g class="sea">');
  for (const s of sea) out.push(`<polygon points="${hexPoints(s.x, s.y, 0.97)}" />`);
  out.push('</g>');


  // Open sea and cloud inside the playing area.
  out.push('<g class="waters">');
  for (const h of hexes) {
    if (h.kind === 'sea') out.push(`<polygon points="${hexPoints(h.x, h.y, 0.97)}" class="sea-tile" />`);
    else if (h.kind === 'fog') {
      out.push(`<g class="fog-tile"><polygon points="${hexPoints(h.x, h.y, 0.97)}" class="fog-base" />`);
      out.push(`<text x="${f(h.x)}" y="${f(h.y + 0.12)}" class="fog-icon">☁️</text></g>`);
    }
  }
  out.push('</g>');

  // Docks reach out from the shore into the water.
  out.push('<g class="harbors">');
  for (const h of harbors) out.push(dockSvg(game, h));
  out.push('</g>');

  // Land tiles.
  out.push('<g class="tiles">');
  for (const h of hexes) {
    if (h.kind !== 'land' || !h.terrain) continue;
    const t = TERRAIN_INFO[h.terrain];
    const hit = rolled !== null && rolled !== 7 && h.number === rolled && h.id !== game.storm;
    out.push(`<g class="tile${hit ? ' hit' : ''}">`);
    out.push(`<polygon points="${hexPoints(h.x, h.y)}" fill="${t.color}" class="tile-base" />`);
    out.push(`<polygon points="${hexPoints(h.x, h.y, 0.86)}" fill="none" stroke="${t.dark}" class="tile-inner" />`);
    const iconY = h.number === null ? h.y + 0.15 : h.y - 0.4;
    out.push(`<text x="${f(h.x)}" y="${f(iconY)}" class="tile-icon" font-size="${h.number === null ? 0.7 : 0.48}">${t.icon}</text>`);
    if (h.number !== null) {
      const ty = h.y + 0.2;
      const hot = h.number === 6 || h.number === 8;
      out.push(`<circle cx="${f(h.x)}" cy="${f(ty)}" r="0.31" class="token" />`);
      out.push(`<text x="${f(h.x)}" y="${f(ty + 0.03)}" class="token-num${hot ? ' hot' : ''}">${h.number}</text>`);
      const pips = PIPS[h.number];
      for (let i = 0; i < pips; i++) {
        const px = h.x + (i - (pips - 1) / 2) * 0.075;
        out.push(`<circle cx="${f(px)}" cy="${f(ty + 0.18)}" r="0.026" class="pip${hot ? ' hot' : ''}" />`);
      }
    }
    out.push('</g>');
  }
  out.push('</g>');

  // The Storm.
  const st = hexes[game.storm];
  out.push(`<g class="storm"><polygon points="${hexPoints(st.x, st.y, 0.98)}" class="storm-shade" />`);
  out.push(`<text x="${f(st.x)}" y="${f(st.y - 0.38)}" class="storm-icon">⛈️</text></g>`);

  // The Maelstrom: a whirlpool that bars ships from its waters.
  if (game.maelstrom !== null) {
    const m = hexes[game.maelstrom];
    out.push(`<g class="maelstrom"><polygon points="${hexPoints(m.x, m.y, 0.96)}" class="maelstrom-shade" />`);
    out.push(`<g class="maelstrom-spin" style="transform-origin:${f(m.x)}px ${f(m.y)}px">`);
    for (const r of [0.62, 0.44, 0.26]) {
      out.push(`<circle cx="${f(m.x)}" cy="${f(m.y)}" r="${r}" class="maelstrom-ring" stroke-dasharray="${f(r * 2.2)} ${f(r * 0.9)}" />`);
    }
    out.push(`</g><text x="${f(m.x)}" y="${f(m.y)}" class="maelstrom-icon">🌀</text></g>`);
  }

  // Roads.
  out.push('<g class="roads">');
  edges.forEach((e, id) => {
    const owner = game.roads[id];
    if (owner === null) return;
    const a = vertices[e.a];
    const b = vertices[e.b];
    const k = 0.16;
    const x1 = a.x + (b.x - a.x) * k;
    const y1 = a.y + (b.y - a.y) * k;
    const x2 = b.x - (b.x - a.x) * k;
    const y2 = b.y - (b.y - a.y) * k;
    const color = game.players[owner].color;
    out.push(`<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke="${OUTLINE}" class="road-outline" />`);
    out.push(`<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke="${color}" class="road" />`);
  });
  out.push('</g>');

  // Ships.
  out.push('<g class="ships">');
  game.ships.forEach((owner, id) => {
    if (owner === null) return;
    const a = vertices[edges[id].a];
    const b = vertices[edges[id].b];
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    out.push(`<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" stroke="${game.players[owner].color}" class="ship-wake" />`);
    out.push(`<path d="${shipPath(mx, my)}" fill="${game.players[owner].color}" stroke="${OUTLINE}" class="ship" />`);
  });
  out.push('</g>');

  // Buildings.
  out.push('<g class="buildings">');
  game.buildings.forEach((b, v) => {
    if (!b) return;
    const p = vertices[v];
    const d = b.type === 'outpost' ? outpostPath(p.x, p.y) : strongholdPath(p.x, p.y);
    out.push(`<path d="${d}" fill="${game.players[b.owner].color}" stroke="${OUTLINE}" class="building" />`);
  });
  out.push('</g>');

  // Clickable targets for the current action.
  out.push('<g class="targets">');
  if (hl.kind === 'hexes') {
    for (const id of hl.ids) {
      const sea = hexes[id].kind === 'sea' ? ' sea' : '';
      out.push(`<polygon points="${hexPoints(hexes[id].x, hexes[id].y, 0.95)}" class="hex-target${sea}" data-hex="${id}" />`);
    }
  } else if (hl.kind === 'roads' || hl.kind === 'ships') {
    for (const id of hl.ids) out.push(edgeTarget(game, id, hl.kind === 'ships' ? 'sea' : ''));
  } else if (hl.kind === 'outposts' || hl.kind === 'strongholds') {
    const r = hl.kind === 'outposts' ? 0.18 : 0.4;
    for (const id of hl.ids) {
      const p = vertices[id];
      out.push(`<circle cx="${f(p.x)}" cy="${f(p.y)}" r="${r}" class="vertex-target ${hl.kind}" data-vertex="${id}" />`);
    }
  }
  out.push('</g>');

  out.push('</svg>');
  return out.join('');
}
