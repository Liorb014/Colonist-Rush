import { describe, expect, it } from 'vitest';
import { botStep } from '../src/game/ai';
import { BANK_START, Game, resCount } from '../src/game/game';
import { HEX_DIRS } from '../src/game/board';
import { RESOURCES, type PlayerSetup } from '../src/game/types';

const bots = (n: number): PlayerSetup[] =>
  Array.from({ length: n }, (_, i) => ({ name: `Bot ${i + 1}`, color: '#fff', isBot: true }));

function totalResources(game: Game): number {
  return resCount(game.bank) + game.players.reduce((s, p) => s + resCount(p.hand), 0);
}

describe('board', () => {
  it.each([1, 2, 3, 42, 1337])('builds a consistent island (seed %i)', (seed) => {
    const { board } = new Game({ players: bots(4), seed });
    expect(board.hexes).toHaveLength(19);
    expect(board.hexes.filter((h) => h.terrain === 'wasteland')).toHaveLength(1);
    expect(board.hexes.filter((h) => h.number !== null)).toHaveLength(18);

    for (const h of board.hexes) {
      expect(new Set(h.vertices).size).toBe(6);
      expect(new Set(h.edges).size).toBe(6);
    }
    for (const v of board.vertices) {
      expect(v.hexes.length).toBeGreaterThanOrEqual(1);
      expect(v.hexes.length).toBeLessThanOrEqual(3);
      expect(v.neighbors.length).toBe(v.edges.length);
    }
    for (const e of board.edges) expect([1, 2]).toContain(e.hexes.length);

    // Harbors sit on the coast and never share a corner.
    const corners = new Set<number>();
    for (const hb of board.harbors) {
      const e = board.edges[hb.edge];
      expect(e.hexes).toHaveLength(1);
      expect(corners.has(e.a) || corners.has(e.b)).toBe(false);
      corners.add(e.a);
      corners.add(e.b);
    }
    expect(board.harbors.length).toBeGreaterThanOrEqual(7);

    // No two hot numbers (6/8) side by side.
    const at = new Map(board.hexes.map((h) => [`${h.q},${h.r}`, h]));
    for (const h of board.hexes) {
      if (h.number !== 6 && h.number !== 8) continue;
      for (const [dq, dr] of HEX_DIRS) {
        const n = at.get(`${h.q + dq},${h.r + dr}`);
        expect(n?.number === 6 || n?.number === 8).toBe(false);
      }
    }
  });
});

describe('rules', () => {
  it('measures the longest road and lets a building cut it', () => {
    const game = new Game({ players: bots(2), seed: 7 });
    const { vertices, edges } = game.board;
    // Walk a simple path of 6 edges.
    const path: number[] = [];
    const seen = new Set<number>([0]);
    let v = 0;
    while (path.length < 6) {
      const e = vertices[v].edges.find((x) => {
        const other = edges[x].a === v ? edges[x].b : edges[x].a;
        return !seen.has(other);
      });
      if (e === undefined) break;
      path.push(e);
      v = edges[e].a === v ? edges[e].b : edges[e].a;
      seen.add(v);
    }
    expect(path).toHaveLength(6);
    for (const e of path) game.roads[e] = 0;
    expect(game.longestRoadFor(0)).toBe(6);

    // An opponent outpost on the 3rd corner splits it into 2 + 4.
    let corner = 0;
    for (let i = 0; i < 2; i++) corner = edges[path[i]].a === corner ? edges[path[i]].b : edges[path[i]].a;
    game.buildings[corner] = { owner: 1, type: 'outpost' };
    expect(game.longestRoadFor(0)).toBe(4);
  });

  it('enforces setup order and the distance rule', () => {
    const game = new Game({ players: bots(3), seed: 11 });
    const first = game.current;
    game.placeSetupOutpost(0);
    const adjacent = game.board.vertices[0].neighbors[0];
    const road = game.board.vertices[0].edges[0];
    game.placeSetupRoad(road);
    expect(game.current).not.toBe(first);
    expect(() => game.placeSetupOutpost(adjacent)).toThrow();
  });

  it('makes everyone over the hand limit discard half on a 7', () => {
    const game = new Game({ players: bots(2), seed: 5 });
    while (game.phase === 'setup') botStep(game);
    const p = game.players[1];
    p.hand.timber += 9;
    game.bank.timber -= 9;
    game.current = 0;
    game.roll([3, 4]);
    const total = resCount(p.hand);
    expect(game.phase).toBe('discard');
    expect(game.pendingDiscard[1]).toBe(Math.floor(total / 2));
  });

  it('pays double on a Rush roll', () => {
    const game = new Game({ players: bots(2), seed: 9, rushRolls: true });
    while (game.phase === 'setup') botStep(game);
    const hex = game.board.hexes.find(
      (h) => h.number === 4 && h.id !== game.storm && h.vertices.some((v) => game.buildings[v]),
    );
    if (!hex) return; // board without a settled 4: nothing to check
    const before = game.players.map((p) => resCount(p.hand));
    game.roll([2, 2]);
    const expected = game.players.map(() => 0);
    for (const v of hex.vertices) {
      const b = game.buildings[v];
      if (b) expected[b.owner] += 2;
    }
    game.players.forEach((p, i) => expect(resCount(p.hand) - before[i]).toBeGreaterThanOrEqual(expected[i]));
  });
});

describe('full games', () => {
  it.each(Array.from({ length: 40 }, (_, i) => i + 1))('four bots finish a game (seed %i)', (seed) => {
    const players = bots(seed % 3 === 0 ? 3 : 4);
    const game = new Game({ players, seed });
    const total = RESOURCES.length * BANK_START;
    let steps = 0;
    while (game.phase !== 'over' && steps < 20000) {
      expect(botStep(game)).toBe(true);
      steps++;
      if (steps % 50 === 0) expect(totalResources(game)).toBe(total);
      for (const p of game.players) for (const r of RESOURCES) expect(p.hand[r]).toBeGreaterThanOrEqual(0);
    }
    expect(game.phase).toBe('over');
    expect(game.winner).not.toBeNull();
    expect(game.vp(game.winner!)).toBeGreaterThanOrEqual(game.targetVp);
    expect(totalResources(game)).toBe(total);
  });
});
