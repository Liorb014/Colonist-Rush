import { describe, expect, it } from 'vitest';
import { SIDE_DIRS, cellKey, paysOn, tokenLabel, tokenPips, type FogTile } from '../src/game/board';
import { botStep, forceMove } from '../src/game/ai';
import { Game, GameError, bankSize, deckCounts, resCount } from '../src/game/game';
import { LOG_EN } from '../src/game/log-text';
import { customProblems, hexagonCells } from '../src/game/maps';
import { cleanColor, colorDistance, freePaletteColor, tooClose } from '../src/net/protocol';
import {
  BANK_RANGE,
  DECK_MAX,
  DEFAULT_PIECES,
  DEFAULT_RULES,
  MAP_IDS,
  RAID,
  RESOURCES,
  TWO_TWELVE,
  cleanCustomMap,
  cleanRules,
  type CustomCell,
  type CustomMap,
  type GameOptions,
  type NumberToken,
  type PlayerSetup,
  type Resource,
} from '../src/game/types';

const bots = (n: number): PlayerSetup[] => Array.from({ length: n }, (_, i) => ({ name: `Bot ${i + 1}`, color: '#fff', isBot: true }));
const people = (n: number): PlayerSetup[] => Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, color: '#fff', isBot: false }));
const fogOf = (g: Game) => (g as unknown as { fogHidden: Map<number, FogTile> }).fogHidden;
const totalResources = (g: Game) => resCount(g.bank) + g.players.reduce((s, p) => s + resCount(p.hand), 0);

function pastSetup(opts: Partial<GameOptions> & { players?: PlayerSetup[] }): Game {
  const game = new Game({ players: bots(3), ...opts });
  while (game.phase === 'setup') if (!botStep(game)) forceMove(game, game.current);
  game.current = 0;
  game.phase = 'main';
  game.hasRolled = true;
  return game;
}

function give(game: Game, pid: number, res: Partial<Record<Resource, number>>): void {
  for (const r of RESOURCES) {
    const n = res[r] ?? 0;
    game.players[pid].hand[r] += n;
    game.bank[r] -= n;
  }
}

const LAND = ['timber', 'clay', 'fiber', 'grain', 'iron'] as const;

/** A drawn hexagon of land of the given radius, ringed by one band of sea. */
function islandMap(radius: number, pick: (q: number, r: number, i: number) => CustomCell['t'] = (_q, _r, i) => LAND[i % 5]): CustomMap {
  const cells: CustomCell[] = [];
  for (let q = -radius - 1; q <= radius + 1; q++) {
    for (let r = Math.max(-radius - 1, -q - radius - 1); r <= Math.min(radius + 1, -q + radius + 1); r++) {
      const ring = (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2 === radius + 1;
      cells.push({ q: q + 10, r: r + 7, t: ring ? 'sea' : pick(q, r, cells.length) });
    }
  }
  return { name: 'Island', cells };
}

describe('the Classic map', () => {
  it('is a hexagon of 19 tiles with one desert and nine harbors', () => {
    for (const seed of [1, 2, 3]) {
      const game = new Game({ players: bots(4), map: 'classic', seed });
      const land = game.board.hexes.filter((h) => h.kind === 'land');
      expect(land).toHaveLength(19);
      expect(land.filter((h) => h.terrain === 'wasteland')).toHaveLength(1);
      expect(game.board.harbors).toHaveLength(9);
      expect(game.board.seafaring).toBe(false);
      // A hexagon is symmetric about its middle.
      const xs = land.map((h) => h.x);
      const ys = land.map((h) => h.y);
      expect(Math.max(...xs) + Math.min(...xs)).toBeCloseTo(0);
      expect(Math.max(...ys) + Math.min(...ys)).toBeCloseTo(0);
    }
  });

  it('grows to 30 and 37 tiles for bigger games', () => {
    expect(hexagonCells([3, 4, 5, 6, 5, 4, 3])).toHaveLength(30);
    expect(hexagonCells([4, 5, 6, 7, 6, 5, 4])).toHaveLength(37);
    expect(new Game({ players: bots(6), map: 'classic', seed: 2 }).board.hexes).toHaveLength(30);
    expect(new Game({ players: bots(4), map: 'classic', size: 'huge', seed: 2 }).board.hexes).toHaveLength(37);
  });

  it('plays out a full bot game', () => {
    const game = new Game({ players: bots(4), map: 'classic', seed: 12 });
    for (let i = 0; i < 40000 && game.phase !== 'over'; i++) botStep(game);
    expect(game.phase).toBe('over');
  });
});

describe('clouds', () => {
  it('always hide land, never open water', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const game = new Game({ players: bots(4), map: 'cloudbank', seed });
      const hidden = [...fogOf(game).values()];
      expect(hidden.length).toBeGreaterThan(0);
      expect(hidden.every((t) => t.terrain !== null)).toBe(true);
    }
    const map = islandMap(2);
    for (const c of map.cells.filter((c) => c.t === 'sea').slice(0, 6)) c.t = 'fog';
    const game = new Game({ players: bots(2), map: 'custom', customMap: map, seed: 3 });
    expect([...fogOf(game).values()].every((t) => t.terrain !== null)).toBe(true);
  });

  it('hide what the map maker chose', () => {
    const map = islandMap(2);
    const fog = map.cells.filter((c) => c.t === 'sea').slice(0, 4);
    fog.forEach((c, i) => {
      c.t = 'fog';
      if (i < 3) c.under = (['gold', 'iron', 'wasteland'] as const)[i];
    });
    for (const seed of [1, 2]) {
      const game = new Game({ players: bots(2), map: 'custom', customMap: map, seed });
      const at = new Map(game.board.hexes.map((h) => [cellKey(h.q, h.r), h.id]));
      const under = fog.slice(0, 3).map((c) => fogOf(game).get(at.get(cellKey(c.q, c.r))!)!);
      expect(under.map((t) => t.terrain)).toEqual(['gold', 'iron', 'wasteland']);
      expect(under[2].number).toBeNull(); // dunes never produce
    }
  });
});

describe('custom maps', () => {
  it('keeps number tokens, cloud contents, random tiles and harbors through cleaning', () => {
    const map = cleanCustomMap({
      name: 'x',
      cells: [
        { q: 0, r: 0, t: 'timber', num: 6 },
        { q: 1, r: 0, t: 'fog', under: 'gold', num: 7 }, // 7 is not a token
        { q: 2, r: 0, t: 'random', home: true },
        { q: 3, r: 0, t: 'sea', num: 5, under: 'iron', home: true },
        { q: 4, r: 0, t: 'fog', under: 'lava' },
      ],
      harbors: [
        { q: 0, r: 0, side: 3, type: 'clay' },
        { q: 0, r: 0, side: 3, type: 'iron' }, // same side again
        { q: 0, r: 0, side: 9, type: 'any' },
        { q: 2, r: 0, side: 1, type: 'random' },
        { q: 2, r: 0, side: 2, type: 'diamonds' },
      ],
      pool: { gold: 2, timber: 0, iron: 'many', lava: 3 },
    })!;
    expect(map.cells).toEqual([
      { q: 0, r: 0, t: 'timber', num: 6 },
      { q: 1, r: 0, t: 'fog', under: 'gold' },
      { q: 2, r: 0, t: 'random', home: true },
      { q: 3, r: 0, t: 'sea' },
      { q: 4, r: 0, t: 'fog' },
    ]);
    expect(map.harbors).toEqual([
      { q: 0, r: 0, side: 3, type: 'clay' },
      { q: 2, r: 0, side: 1, type: 'random' },
    ]);
    expect(map.pool).toEqual({ gold: 2 });
  });

  it('uses the numbers the map maker set', () => {
    const map = islandMap(2);
    const fixed = map.cells.filter((c) => c.t !== 'sea').slice(0, 5);
    const nums = [2, 2, 12, 12, 6];
    fixed.forEach((c, i) => (c.num = nums[i]));
    for (const seed of [1, 2, 3]) {
      const game = new Game({ players: bots(2), map: 'custom', customMap: map, seed });
      const at = new Map(game.board.hexes.map((h) => [cellKey(h.q, h.r), h]));
      expect(fixed.map((c) => at.get(cellKey(c.q, c.r))!.number)).toEqual(nums);
      // The other tiles still get numbers.
      expect(game.board.hexes.filter((h) => h.kind === 'land').every((h) => h.number !== null || h.terrain === 'wasteland')).toBe(true);
    }
  });

  it('fills the random area with the tiles it must hold', () => {
    const map = islandMap(2, () => 'random');
    map.pool = { gold: 3, wasteland: 2, iron: 5 };
    for (const seed of [1, 2, 3]) {
      const game = new Game({ players: bots(3), map: 'custom', customMap: map, seed });
      const land = game.board.hexes.filter((h) => h.kind === 'land');
      expect(land).toHaveLength(19);
      expect(land.filter((h) => h.terrain === 'gold')).toHaveLength(3);
      expect(land.filter((h) => h.terrain === 'wasteland')).toHaveLength(2);
      expect(land.filter((h) => h.terrain === 'iron').length).toBeGreaterThanOrEqual(5);
    }
    map.pool = { grain: 20 };
    expect(customProblems(map, 3)[0]).toMatch(/random area has 19 tiles/);
    expect(() => new Game({ players: bots(3), map: 'custom', customMap: map })).toThrow(GameError);
  });

  it('puts harbors where they were drawn', () => {
    const map = islandMap(2);
    // A harbor on the east side of each east-most tile of the middle row, facing the sea ring.
    const east = map.cells.filter((c) => c.t !== 'sea' && c.r === 7).sort((a, b) => b.q - a.q)[0];
    const west = map.cells.filter((c) => c.t !== 'sea' && c.r === 7).sort((a, b) => a.q - b.q)[0];
    map.harbors = [
      { q: east.q, r: east.r, side: 0, type: 'iron' },
      { q: west.q, r: west.r, side: 3, type: 'random' },
      { q: east.q - 1, r: east.r, side: 0, type: 'any' }, // faces land: ignored
    ];
    const game = new Game({ players: bots(2), map: 'custom', customMap: map, seed: 4 });
    expect(game.board.harbors).toHaveLength(2);
    const at = new Map(game.board.hexes.map((h) => [cellKey(h.q, h.r), h]));
    const eastHex = at.get(cellKey(east.q, east.r))!;
    expect(game.board.harbors[0]).toMatchObject({ edge: eastHex.edges[0], type: 'iron' });
    // The edge on side 0 is shared with the neighbour that way.
    const [dq, dr] = SIDE_DIRS[0];
    const across = at.get(cellKey(east.q + dq, east.r + dr))!;
    expect(game.board.edges[eastHex.edges[0]].hexes).toContain(across.id);
  });
});

describe('game statistics', () => {
  it('records rolls, production, building and trades for the table at the end', () => {
    const game = new Game({ players: bots(3), seed: 21 });
    for (let i = 0; i < 40000 && game.phase !== 'over'; i++) botStep(game);
    expect(game.phase).toBe('over');
    const rolls = game.stats.reduce((s, x) => s + x.rolls, 0);
    expect(rolls).toBe(game.rollCounts.reduce((s, n) => s + n, 0));
    expect(game.stats.reduce((s, x) => s + x.sevens, 0)).toBe(game.rollCounts[7]);
    expect(game.stats.some((x) => resCount(x.produced) > 0)).toBe(true);
    const outposts = game.stats.reduce((s, x) => s + x.built.outpost, 0);
    expect(outposts).toBeGreaterThan(0);
    // The winner's score adds up from its parts.
    const parts = game.vpBreakdown(game.winner!);
    const { total, ...rest } = parts;
    expect(Object.values(rest).reduce((s, n) => s + n, 0)).toBe(total);
    // Stats reach online clients.
    const snap = JSON.parse(JSON.stringify(game.snapshot(0)));
    expect(snap.stats).toHaveLength(3);
  });

  it('writes every log line from a key the viewer can translate', () => {
    const game = new Game({ players: bots(3), seed: 5, raiders: true });
    for (let i = 0; i < 3000 && game.phase !== 'over'; i++) botStep(game);
    for (const e of game.log) {
      expect(e.k && LOG_EN[e.k]).toBeTruthy();
      expect(LOG_EN[e.k!](e.p ?? {})).toBe(e.text);
    }
  });
});

describe('Knights & Raiders', () => {
  /** A raiders game past setup, with player 0 on the move. */
  const raidGame = (seed = 4) => pastSetup({ seed, raiders: true, players: people(3) });

  it('recruits, promotes and readies knights on corners your roads reach', () => {
    const game = raidGame();
    expect(game.players[0].guardsLeft).toBe(6);
    const spot = game.validGuardSpots(0)[0];
    expect(spot).toBeDefined();
    expect(() => game.apply(0, { type: 'recruitGuard', vertex: spot })).toThrow(GameError); // costs fiber and iron
    give(game, 0, { fiber: 2, iron: 2, grain: 1 });
    game.apply(0, { type: 'recruitGuard', vertex: spot });
    expect(game.guards[spot]).toEqual({ owner: 0, rank: 1, active: false });
    // Nobody can found an outpost on a guard's corner.
    expect(game.isOpenCorner(spot)).toBe(false);
    game.apply(0, { type: 'promoteGuard', vertex: spot });
    expect(game.guards[spot]!.rank).toBe(2);
    // Rank 3 needs the Watch Hall at level 2.
    expect(game.validPromoteSpots(0)).not.toContain(spot);
    expect(() => game.apply(0, { type: 'promoteGuard', vertex: spot })).toThrow('Rank 3 knights need Watch Hall level 3');
    game.apply(0, { type: 'activateGuard', vertex: spot });
    expect(game.guards[spot]!.active).toBe(true);
    expect(game.defenseOf(0)).toBe(2);
  });

  /** Corners with nothing on them (guards are counted wherever they stand). */
  const emptyCorners = (game: Game) => game.board.vertices.filter((v) => !game.buildings[v.id] && !game.guards[v.id]).map((v) => v.id);
  const station = (game: Game, pid: number, rank: number) => {
    game.guards[emptyCorners(game)[0]] = { owner: pid, rank, active: false };
    game.players[pid].guardsLeft--;
  };

  it('holds every player to the knights of each rank the room allows', () => {
    const game = raidGame();
    expect(game.rules.pieces).toMatchObject({ guards1: 2, guards2: 2, guards3: 2 });
    const spot = game.validGuardSpots(0)[0];
    station(game, 0, 1);
    station(game, 0, 1);
    // Rank 1 is full: no third recruit until one of them moves up.
    expect(game.guardRoom(0, 1)).toBe(0);
    expect(game.validGuardSpots(0)).toEqual([]);
    give(game, 0, { fiber: 4, iron: 4, grain: 4 });
    expect(() => game.apply(0, { type: 'recruitGuard', vertex: spot })).toThrow('No rank 1 knights left');
    const first = game.guards.findIndex((g) => g?.owner === 0);
    game.apply(0, { type: 'promoteGuard', vertex: first });
    expect(game.guards[first]!.rank).toBe(2);
    expect(game.validGuardSpots(0).length).toBeGreaterThan(0);
    // Rank 2 full too: the other rank-1 guard has nowhere to go up to.
    station(game, 0, 2);
    expect(game.guardRoom(0, 2)).toBe(0);
    expect(game.validPromoteSpots(0)).toEqual([]);
    const second = game.guards.findIndex((g) => g?.owner === 0 && g.rank === 1);
    expect(() => game.apply(0, { type: 'promoteGuard', vertex: second })).toThrow('No knights of the next rank left');
    // Another player's guards don't count against them.
    expect(game.guardRoom(1, 1)).toBe(2);
  });

  it('lets the host change the knights of each rank, within limits', () => {
    expect(cleanRules({ pieces: { guards1: 4, guards2: 0, guards3: 1 } }).pieces).toMatchObject({ guards1: 4, guards2: 0, guards3: 1 });
    expect(cleanRules({ pieces: { guards1: 0, guards2: 7, guards3: -1 } }).pieces).toMatchObject({ guards1: 2, guards2: 2, guards3: 2 });
    const game = pastSetup({ seed: 4, raiders: true, players: people(3), pieces: { ...DEFAULT_PIECES, guards1: 3, guards2: 0 } });
    expect(game.players[1].guardsLeft).toBe(5);
    station(game, 0, 1);
    // No rank 2 at all: nobody goes up.
    expect(game.validPromoteSpots(0)).toEqual([]);
    // A Turncoat's rank-2 guard joins at the highest rank with room: rank 1, and then not at all.
    expect(game.turncoatRank(0, 2)).toBe(1);
    station(game, 0, 1);
    station(game, 0, 1);
    expect(game.turncoatRank(0, 2)).toBe(0);
    const foe = emptyCorners(game)[0];
    game.guards[foe] = { owner: 1, rank: 2, active: true };
    expect(game.turncoatSpots(0, foe)).toEqual([]);
  });

  it('stays out of games without it', () => {
    const game = pastSetup({ seed: 4, players: people(3) });
    give(game, 0, { fiber: 1, iron: 1 });
    expect(game.validGuardSpots(0)).toEqual([]);
    expect(() => game.apply(0, { type: 'recruitGuard', vertex: 0 })).toThrow(GameError);
  });

  /** Fills the track to one step before a raid. */
  const nearRaid = (game: Game) => (game.raidTrack = RAID.track - 1);
  /** Rolls until the event die brings the raiders. */
  function rollIntoRaid(game: Game): void {
    for (let i = 0; i < 200; i++) {
      nearRaid(game);
      game.phase = 'roll';
      game.hasRolled = false;
      game.roll([2, 3]);
      if (game.raidTrack === 0) return;
    }
    throw new Error('the raiders never came');
  }

  const cities = (game: Game, pid: number) => game.buildings.filter((b) => b?.owner === pid && b.type === 'stronghold').length;

  it('sacks a city of every weakest defender when the knights are too few', () => {
    const game = raidGame(6);
    // Everyone starts with one city; a guard keeps player 2 out of the weakest.
    expect([0, 1, 2].map((p) => cities(game, p))).toEqual([1, 1, 1]);
    const spot = game.validGuardSpots(2)[0];
    game.guards[spot] = { owner: 2, rank: 1, active: true };
    rollIntoRaid(game);
    expect(game.log.some((e) => e.k === 'raidLost')).toBe(true);
    expect(game.log.filter((e) => e.k === 'sacked').map((e) => e.player)).toEqual([0, 1]);
    expect([0, 1, 2].map((p) => cities(game, p))).toEqual([0, 0, 1]);
  });

  it('turns a sacked city into a settlement even with no settlement pieces left', () => {
    const game = raidGame(6);
    const v = game.buildings.findIndex((b) => b?.owner === 0 && b.type === 'stronghold');
    game.players[0].outpostsLeft = 0;
    rollIntoRaid(game);
    expect(game.buildings[v]).toEqual({ owner: 0, type: 'outpost' });
    expect(game.players[0].outpostsLeft).toBe(-1);
  });

  it("raises only its owner's discard limit, and does not hold off the raiders", () => {
    const game = raidGame(6);
    const v = game.validStrongholdSpots(0)[0];
    game.buildings[v] = { owner: 0, type: 'stronghold' };
    give(game, 0, { clay: 2 });
    game.apply(0, { type: 'buildPalisade', vertex: v });
    expect(game.discardLimitFor(0)).toBe(game.rules.discardLimit + RAID.palisadeLimit);
    expect(game.discardLimitFor(1)).toBe(game.rules.discardLimit);
    const walls = game.players[0].palisadesLeft;
    // A raid still takes a city: the one without a wall goes first.
    rollIntoRaid(game);
    expect(game.log.some((e) => e.k === 'sacked' && e.player === 0)).toBe(true);
    expect(cities(game, 0)).toBe(1);
    expect(game.buildings[v]?.type).toBe('stronghold');
    expect(game.palisades[v]).toBe(true);
    // Then the walled city falls, and its wall with it.
    rollIntoRaid(game);
    expect(game.buildings[v]?.type).toBe('outpost');
    expect(game.palisades[v]).toBe(false);
    expect(game.players[0].palisadesLeft).toBe(walls + 1);
    expect(game.discardLimitFor(0)).toBe(game.rules.discardLimit);
    expect(game.log.some((e) => e.k === 'sacked' && e.player === 0 && e.p?.wall === 1)).toBe(true);
  });

  it('rewards the strongest defender with a victory point and stands every knight down', () => {
    const game = raidGame(6);
    // The three cities from setup make the raiders 3 strong.
    expect(game.raidStrength()).toBe(3);
    const city = game.buildings.findIndex((b) => b?.owner === 1 && b.type === 'stronghold');
    const [a, b] = game.validGuardSpots(2);
    game.guards[a] = { owner: 2, rank: 2, active: true };
    game.guards[b] = { owner: 2, rank: 1, active: true };
    const vp = game.publicVp(2);
    rollIntoRaid(game);
    expect(game.log.some((e) => e.k === 'raidWon')).toBe(true);
    expect(game.players[2].defender).toBe(1);
    expect(game.publicVp(2)).toBe(vp + 1);
    expect(game.guards[a]!.active).toBe(false);
    expect(game.guards[b]!.active).toBe(false);
    expect(game.buildings[city]?.type).toBe('stronghold');
  });

  it('lets a ready knight chase the Storm away', () => {
    const game = raidGame(8);
    const v = game.board.hexes[game.storm].vertices.find((c) => !game.buildings[c])!;
    game.guards[v] = { owner: 0, rank: 1, active: true };
    expect(game.validChaseSpots(0)).toContain(v);
    game.apply(0, { type: 'chaseStorm', vertex: v });
    expect(game.phase).toBe('storm');
    expect(game.guards[v]!.active).toBe(false);
    expect(game.maelstromSpots()).toEqual([]);
    const to = game.stormSpots()[0];
    game.apply(0, { type: 'moveStorm', hex: to });
    expect(game.storm).toBe(to);
    expect(['main', 'steal']).toContain(game.phase);
  });

  it('lets a knight chase the Storm on someone else’s turn in Rush mode', () => {
    const game = raidGame(8);
    const v = game.board.hexes[game.storm].vertices.find((c) => !game.buildings[c])!;
    game.guards[v] = { owner: 1, rank: 1, active: true };
    expect(game.validChaseSpots(1)).toEqual([]);
    game.rules.rushMode = true;
    expect(game.current).toBe(0);
    expect(game.validChaseSpots(1)).toContain(v);
    game.apply(1, { type: 'chaseStorm', vertex: v });
    expect(game.phase).toBe('storm');
    expect(game.stormBy).toBe(1);
    expect(game.waitingOn()).toContain(1);
    // The knight's owner moves the Robber, not the player whose turn it is.
    const to = game.stormSpots()[0];
    expect(() => game.apply(0, { type: 'moveStorm', hex: to })).toThrow('Wait for your turn');
    game.apply(1, { type: 'moveStorm', hex: to });
    expect(game.storm).toBe(to);
    if ((game.phase as string) === 'steal') game.apply(1, { type: 'steal', target: game.stealTargets()[0] });
    expect(game.phase).toBe('main');
    expect(game.stormBy).toBe(null);
    expect(game.current).toBe(0);
  });

  it('cuts roads that would run through an opponent’s knight', () => {
    const game = raidGame(5);
    // A corner one of player 1's roads ends at, with no building.
    const v = game.board.vertices.find((c) => !game.buildings[c.id] && c.edges.some((e) => game.roads[e] === 1) && game.validRoadSpots(1).some((e) => c.edges.includes(e)))!;
    const before = game.validRoadSpots(1).filter((e) => game.board.edges[e].a === v.id || game.board.edges[e].b === v.id);
    expect(before.length).toBeGreaterThan(0);
    game.guards[v.id] = { owner: 0, rank: 1, active: false };
    const after = game.validRoadSpots(1).filter((e) => game.board.edges[e].a === v.id || game.board.edges[e].b === v.id);
    expect(after.length).toBeLessThan(before.length);
  });

  it.each([3, 4])('plays out full bot games with %i players', (n) => {
    for (const map of ['heartland', 'outer-isles'] as const) {
      const game = new Game({ players: bots(n), map, seed: 30 + n, raiders: true, rushMode: n === 4 });
      const total = totalResources(game);
      let i = 0;
      while (game.phase !== 'over' && i++ < 40000) expect(botStep(game)).toBe(true);
      expect(game.phase).toBe('over');
      expect(totalResources(game)).toBe(total);
      expect(game.log.some((e) => e.kind === 'raid')).toBe(true);
    }
  });
});

describe('player colors', () => {
  it('accepts any #rrggbb color and keeps players apart', () => {
    expect(cleanColor('#ABCDEF')).toBe('#abcdef');
    expect(cleanColor('red')).toBeNull();
    expect(cleanColor('#abc')).toBeNull();
    expect(colorDistance('#ff0000', '#ff0000')).toBe(0);
    expect(tooClose('#e5484d', ['#e6494e'])).toBe(true);
    expect(tooClose('#e5484d', ['#3e7bfa'])).toBe(false);
    const free = freePaletteColor(['#e5484d', '#3e7bfa']);
    expect(tooClose(free, ['#e5484d', '#3e7bfa'])).toBe(false);
  });
});

describe('bank and deck sizes', () => {
  it('uses the usual sizes unless the host sets them', () => {
    const usual = new Game({ players: bots(4), seed: 3 });
    expect(usual.bankStart).toBe(bankSize(4, 10));
    expect(usual.deckSize).toBe(Object.values(deckCounts(4, 10)).reduce((a, b) => a + b, 0));

    const deck = { scout: 3, windfall: 0, trailblazer: 1, embargo: 0, landmark: 2 };
    const set = new Game({ players: bots(4), seed: 3, bankCards: 12, devDeck: deck });
    expect(set.bankStart).toBe(12);
    for (const r of RESOURCES) expect(set.bank[r]).toBe(12);
    expect(set.deckSize).toBe(6);
    const drawn = (set as unknown as { deck: string[] }).deck;
    expect(drawn.filter((c) => c === 'scout')).toHaveLength(3);
    expect(drawn.filter((c) => c === 'landmark')).toHaveLength(2);
    expect(drawn).not.toContain('windfall');
  });

  it('cleans bank and deck sizes from untrusted input', () => {
    expect(cleanRules({ bankCards: 2 }).bankCards).toBe(DEFAULT_RULES.bankCards);
    expect(cleanRules({ bankCards: BANK_RANGE.max + 1 }).bankCards).toBe(DEFAULT_RULES.bankCards);
    expect(cleanRules({ bankCards: 30 }).bankCards).toBe(30);
    expect(cleanRules({ bankCards: 0 }, { ...DEFAULT_RULES, bankCards: 30 }).bankCards).toBe(0);
    expect(cleanRules({ devDeck: null }, { ...DEFAULT_RULES, devDeck: deckCounts(4, 10) }).devDeck).toBeNull();
    const deck = cleanRules({ devDeck: { scout: 5, windfall: -1, trailblazer: 'x', embargo: DECK_MAX + 1, landmark: 2, extra: 9 } }).devDeck;
    expect(deck).toEqual({ scout: 5, windfall: 0, trailblazer: 0, embargo: 0, landmark: 2 });
    expect(cleanRules({ devDeck: 'lots' }).devDeck).toBeNull();
  });

  it('can run out of development cards', () => {
    const game = pastSetup({ devDeck: { scout: 1, windfall: 0, trailblazer: 0, embargo: 0, landmark: 0 } });
    give(game, 0, { fiber: 2, grain: 2, iron: 2 });
    game.apply(0, { type: 'buyCard' });
    expect(game.deckSize).toBe(0);
    expect(() => game.apply(0, { type: 'buyCard' })).toThrow(GameError);
  });
});

describe('robbery', () => {
  it('tells only the thief and the victim which card was taken', () => {
    const game = pastSetup({ players: bots(3), seed: 5 });
    for (const p of game.players) for (const r of RESOURCES) p.hand[r] = 0;
    game.players[1].hand.clay = 1;
    (game as unknown as { doSteal(target: number): void }).doSteal(1);
    expect(game.players[0].hand.clay).toBe(1);

    const line = game.log.at(-1)!;
    expect(line.k).toBe('steal');
    expect(line.text).not.toMatch(/Clay/);
    expect(line.p?.vid).toBe(1);
    expect(line.secret).toEqual({ to: [0, 1], p: { res: 'clay' } });

    const seen = (viewer: number) => game.snapshot(viewer).log.at(-1)!;
    expect(seen(0).secret?.p.res).toBe('clay');
    expect(seen(1).secret?.p.res).toBe('clay');
    expect(seen(2).secret).toBeUndefined();
    expect(JSON.stringify(game.snapshot(2))).not.toMatch(/"res":"clay"/);
    expect(LOG_EN.steal({ ...line.p, ...line.secret!.p })).toMatch(/Clay/);
  });
});

describe('2 and 12 together', () => {
  const produce = (game: Game, sum: number) => (game as unknown as { produce(sum: number, m: number): void }).produce(sum, 1);
  /** Every number token dealt, the ones under fog included. */
  const tokensOf = (g: Game) => [...g.board.hexes.map((h) => h.number), ...[...fogOf(g).values()].map((f) => f.number)].filter((n) => n !== null);
  /** What a tile freed by the rule may get: 3 to 11, never 7. */
  const FREED: unknown[] = [3, 4, 5, 6, 8, 9, 10, 11];

  it('is off unless a room turns it on', () => {
    expect(DEFAULT_RULES.twoTwelve).toBe(false);
    expect(cleanRules({}).twoTwelve).toBe(false);
    expect(cleanRules({ twoTwelve: true }).twoTwelve).toBe(true);
    expect(tokensOf(new Game({ players: bots(4), map: 'classic', seed: 1 }))).not.toContain(TWO_TWELVE);
  });

  it('pays out on a 2 or a 12 only', () => {
    expect([2, 3, 6, 7, 11, 12].map((sum) => paysOn(TWO_TWELVE, sum))).toEqual([true, false, false, false, false, true]);
    expect(paysOn(6, 6)).toBe(true);
    expect(paysOn(6, 8)).toBe(false);
    expect(paysOn(null, 6)).toBe(false);
    expect(tokenPips(TWO_TWELVE)).toBe(2);
    expect(tokenLabel(TWO_TWELVE)).toBe('2·12');
  });

  it('deals one 2·12 token in place of each 2 and 12, on every map', () => {
    for (const map of MAP_IDS.filter((m) => m !== 'custom')) {
      for (const seed of [1, 2, 3]) {
        const off = tokensOf(new Game({ players: bots(4), map, seed }));
        const on = tokensOf(new Game({ players: bots(4), map, seed, twoTwelve: true }));
        const twins = Math.max(off.filter((n) => n === 2).length, off.filter((n) => n === 12).length);
        if (map === 'classic') expect(twins).toBe(1);
        // As many tiles numbered as without the rule, none of them a 2 or a 12.
        expect(on).toHaveLength(off.length);
        expect(on).not.toContain(2);
        expect(on).not.toContain(12);
        expect(on.filter((n) => n === TWO_TWELVE)).toHaveLength(twins);
        expect(on.filter((n) => n !== TWO_TWELVE).every((n) => FREED.includes(n))).toBe(true);
      }
    }
  });

  it('gives cards on both rolls, unless the Storm sits on it', () => {
    const game = new Game({ players: people(2), map: 'classic', seed: 5, twoTwelve: true });
    const hex = game.board.hexes.find((h) => h.number === TWO_TWELVE)!;
    // Leave it the only numbered tile, with one settlement on it.
    for (const h of game.board.hexes) if (h.id !== hex.id) h.number = null;
    game.buildings = game.buildings.map(() => null);
    game.buildings[hex.vertices[0]] = { owner: 0, type: 'outpost' };
    expect(game.storm).not.toBe(hex.id);
    expect(RESOURCES).toContain(hex.terrain);
    const res = hex.terrain as Resource;
    const start = game.players[0].hand[res];
    for (const sum of [3, 4, 5, 6, 8, 9, 10, 11]) produce(game, sum);
    expect(game.players[0].hand[res]).toBe(start);
    produce(game, 2);
    expect(game.players[0].hand[res]).toBe(start + 1);
    produce(game, 12);
    expect(game.players[0].hand[res]).toBe(start + 2);
    game.storm = hex.id;
    produce(game, 12);
    expect(game.players[0].hand[res]).toBe(start + 2);
  });

  it('puts a hand-placed 2 and 12 on one tile and deals the other a new number', () => {
    const map = islandMap(2);
    const land = map.cells.filter((c) => c.t !== 'sea');
    const hand: NumberToken[] = [2, 12, 6, 12];
    hand.forEach((n, i) => (land[i].num = n));
    for (const seed of [1, 2, 3]) {
      const game = new Game({ players: bots(2), map: 'custom', customMap: map, seed, twoTwelve: true });
      const at = new Map(game.board.hexes.map((h) => [cellKey(h.q, h.r), h]));
      const [two, twelve, six, lone] = land.slice(0, 4).map((c) => at.get(cellKey(c.q, c.r))!.number);
      expect(two).toBe(TWO_TWELVE);
      expect(FREED).toContain(twelve);
      expect(six).toBe(6);
      // A 12 with no 2 to pair with takes the 2·12 token alone.
      expect(lone).toBe(TWO_TWELVE);
      expect(tokensOf(game)).not.toContain(2);
      expect(tokensOf(game)).not.toContain(12);
      expect(game.board.hexes.filter((h) => h.kind === 'land').every((h) => h.number !== null || h.terrain === 'wasteland')).toBe(true);
    }
  });

  it('keeps a 2·12 token placed in the map editor, with the rule off too', () => {
    const map = islandMap(2);
    const land = map.cells.filter((c) => c.t !== 'sea');
    land[0].num = TWO_TWELVE;
    const clean = cleanCustomMap({ ...map, cells: [...map.cells, { q: 30, r: 30, t: 'timber', num: '2-13' }] })!;
    expect(clean.cells.find((c) => c.q === land[0].q && c.r === land[0].r)!.num).toBe(TWO_TWELVE);
    expect(clean.cells.find((c) => c.q === 30)?.num).toBeUndefined();
    for (const seed of [1, 2]) {
      const game = new Game({ players: bots(2), map: 'custom', customMap: clean, seed });
      const hex = game.board.hexes.find((h) => h.q === land[0].q && h.r === land[0].r)!;
      expect(hex.number).toBe(TWO_TWELVE);
    }
  });

  it('plays a whole game with bots', () => {
    const game = new Game({ players: bots(3), map: 'classic', seed: 11, twoTwelve: true });
    for (let steps = 0; game.phase !== 'over' && steps < 40000; steps++) if (!botStep(game)) forceMove(game, game.current);
    expect(game.phase).toBe('over');
  });
});
