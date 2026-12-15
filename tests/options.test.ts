import { describe, expect, it } from 'vitest';
import { botStep, forceMove } from '../src/game/ai';
import { Game, bankSize, resCount } from '../src/game/game';
import { MAP_INFO, effectiveSize } from '../src/game/maps';
import { THEME_INFO } from '../src/game/themes';
import { DEFAULT_PIECES, MAP_IDS, MAP_SIZES, RESOURCES, cleanRules, type GameOptions, type MapId, type PlayerSetup } from '../src/game/types';
import { cleanRoomOptions } from '../src/net/protocol';

const bots = (n: number): PlayerSetup[] =>
  Array.from({ length: n }, (_, i) => ({ name: `Bot ${i + 1}`, color: '#fff', isBot: true }));

const totalResources = (g: Game) => resCount(g.bank) + g.players.reduce((s, p) => s + resCount(p.hand), 0);

/** Plays bots until setup is over, then hands the turn to player 0 in the main phase. */
function pastSetup(opts: Partial<GameOptions> & { players?: PlayerSetup[] }): Game {
  const game = new Game({ players: bots(2), ...opts });
  while (game.phase === 'setup') botStep(game);
  game.current = 0;
  game.phase = 'main';
  game.hasRolled = true;
  return game;
}

/** Private engine state, read only by tests. */
const internals = (g: Game) => g as unknown as { fogHidden: Map<number, unknown>; rollDice(): [number, number]; explore(e: number, p: unknown): void };

describe('rules', () => {
  it('reads options from untrusted input', () => {
    const r = cleanRules({ map: 'atlantis', size: 'huge', targetVp: 26, discardLimit: 12, dice: 'loaded', gentleStorm: 'yes', luckyDoubles: false, rushMode: 1 });
    expect(r).toEqual({
      map: 'heartland',
      size: 'huge',
      targetVp: 10,
      discardLimit: 12,
      gentleStorm: false,
      dice: 'random',
      luckyDoubles: false,
      twoTwelve: false,
      rushMode: false,
      raiders: false,
      bankCards: 0,
      hideBank: false,
      pieces: DEFAULT_PIECES,
      devDeck: null,
      customMap: null,
    });
    // Saves from before the rename.
    expect(cleanRules({ rushRolls: false }).luckyDoubles).toBe(false);
    expect(cleanRules({ rushMode: true }).rushMode).toBe(true);
    expect(cleanRules({ targetVp: 8, discardLimit: 20 })).toMatchObject({ targetVp: 8, discardLimit: 20 });
    expect(cleanRules({ targetVp: 25, discardLimit: 6 })).toMatchObject({ targetVp: 25, discardLimit: 7 });
    expect(cleanRules({ targetVp: 12.5 }).targetVp).toBe(10);
    expect(cleanRoomOptions({ turnTimer: 90 }).turnTimer).toBe(90);
    expect(cleanRoomOptions({ turnTimer: 45 }).turnTimer).toBe(45);
    // Any whole number of seconds from 10 to 600 (or 0 for no limit).
    expect(cleanRoomOptions({ turnTimer: 50 }).turnTimer).toBe(50);
    expect(cleanRoomOptions({ turnTimer: 600 }).turnTimer).toBe(600);
    expect(cleanRoomOptions({ turnTimer: 5 }).turnTimer).toBe(0);
    expect(cleanRoomOptions({ turnTimer: 601 }).turnTimer).toBe(0);
    expect(cleanRoomOptions({ turnTimer: 42.5 }).turnTimer).toBe(0);
    expect(cleanRules({ raiders: true }).raiders).toBe(true);
    expect(cleanRules({ twoTwelve: true }).twoTwelve).toBe(true);
    expect(cleanRules({ twoTwelve: 'yes' }).twoTwelve).toBe(false);
    expect(cleanRules({ hideBank: true }).hideBank).toBe(true);
    expect(cleanRules({ hideBank: 'yes' }).hideBank).toBe(false);
    expect(cleanRoomOptions({ twoTwelve: true }).twoTwelve).toBe(true);
  });

  it('gives everyone 5 settlements, 4 cities, 15 roads and 15 ships, whatever the target', () => {
    for (const targetVp of [10, 20]) {
      const game = new Game({ players: bots(4), targetVp, map: 'outer-isles', seed: 3 });
      expect(game.players[0]).toMatchObject({ outpostsLeft: 5, strongholdsLeft: 4, roadsLeft: 15, shipsLeft: 15 });
    }
    const raid = new Game({ players: bots(4), raiders: true, targetVp: 13, seed: 3 });
    expect(raid.players[0]).toMatchObject({ outpostsLeft: 5, strongholdsLeft: 4, roadsLeft: 15 });
  });

  it('lets the host set the pieces, within limits', () => {
    const game = new Game({ players: bots(3), pieces: { ...DEFAULT_PIECES, outposts: 7, strongholds: 6, roads: 20, ships: 9 }, map: 'outer-isles', seed: 3 });
    expect(game.players[2]).toMatchObject({ outpostsLeft: 7, strongholdsLeft: 6, roadsLeft: 20, shipsLeft: 9 });
    expect(cleanRules({ pieces: { outposts: 1, strongholds: 0, roads: 41, ships: -1 } }).pieces).toEqual(DEFAULT_PIECES);
    expect(cleanRules({ pieces: { roads: 30 } }).pieces).toEqual({ ...DEFAULT_PIECES, roads: 30 });
    expect(cleanRules({}, { ...cleanRules({}), pieces: { ...DEFAULT_PIECES, outposts: 9, strongholds: 2, roads: 12, ships: 3 } }).pieces.outposts).toBe(9);
  });

  it('sizes the bank by the players and the target', () => {
    expect(bankSize(6, 10)).toBeGreaterThan(bankSize(4, 10));
    expect(bankSize(4, 20)).toBeGreaterThan(bankSize(4, 10));
    const game = new Game({ players: bots(6), targetVp: 20, seed: 3 });
    expect(game.bankStart).toBe(bankSize(6, 20));
    expect(game.targetVp).toBe(20);
  });

  it('puts 5–6 players on a large map at least', () => {
    expect(effectiveSize('standard', 4)).toBe('standard');
    expect(effectiveSize('standard', 5)).toBe('large');
    expect(effectiveSize('huge', 6)).toBe('huge');
    expect(new Game({ players: bots(6), size: 'standard', seed: 1 }).board.size).toBe('large');
    expect(() => new Game({ players: bots(7) })).toThrow();
  });

  it('draws balanced dice from a deck of all 36 outcomes', () => {
    const game = new Game({ players: bots(2), dice: 'balanced', seed: 4 });
    const seen = new Set<string>();
    // The deck reshuffles with 5 outcomes left, so the first 31 rolls never repeat.
    for (let i = 0; i < 31; i++) {
      const [a, b] = internals(game).rollDice();
      expect(seen.has(`${a}${b}`)).toBe(false);
      seen.add(`${a}${b}`);
    }
  });

  it('only makes players over the chosen limit discard', () => {
    /** Rolls a 7 while player 1 holds `n` cards; returns what they must discard. */
    const sevenWith = (n: number) => {
      const game = pastSetup({ discardLimit: 12, seed: 5 });
      const p = game.players[1];
      for (const r of RESOURCES) {
        game.bank[r] += p.hand[r];
        p.hand[r] = 0;
      }
      p.hand.timber = n;
      game.bank.timber -= n;
      game.phase = 'roll';
      game.hasRolled = false;
      game.roll([3, 4]);
      return game.pendingDiscard[1];
    };
    expect(sevenWith(12)).toBe(0);
    expect(sevenWith(13)).toBe(6);
  });

  it('keeps the Storm away from players with few points under the Nice Robber rule', () => {
    const gentle = pastSetup({ gentleStorm: true, seed: 8 });
    // Player 1 has 2 outposts (2 VP): sheltered.
    const nearOne = gentle.board.hexes.filter((h) => h.vertices.some((v) => gentle.buildings[v]?.owner === 1)).map((h) => h.id);
    expect(nearOne.length).toBeGreaterThan(0);
    expect(gentle.stormSpots().some((h) => nearOne.includes(h))).toBe(false);
    // Even if the Storm lands there, they cannot be robbed.
    gentle.storm = nearOne.find((h) => gentle.board.hexes[h].kind === 'land')!;
    expect(gentle.stealTargets()).not.toContain(1);

    const rough = pastSetup({ gentleStorm: false, seed: 8 });
    expect(rough.stormSpots().some((h) => nearOne.includes(h))).toBe(true);
  });
});

describe('timeouts', () => {
  it('makes only the placement that is owed in setup', () => {
    const game = new Game({ players: bots(2), seed: 3 });
    const [first, second] = game.setupOrder; // snake order: the second player places twice in a row
    expect(game.setupOrder[2]).toBe(second);
    forceMove(game, first);
    expect(game.current).toBe(second);
    forceMove(game, second);
    expect(game.setupIndex).toBe(2);
    expect(game.current).toBe(second);
    expect(game.buildings.filter((b) => b?.owner === second)).toHaveLength(1);
  });

  it('finishes a turn for a player who ran out of time', () => {
    const game = new Game({ players: bots(3), seed: 4 });
    while (game.phase === 'setup') forceMove(game, game.current);
    const pid = game.current;
    forceMove(game, pid);
    expect(game.current).not.toBe(pid);
    expect(game.phase === 'roll' || game.phase === 'discard').toBe(true);
  });
});

/** The maps the game grows by itself (custom maps are drawn by players). */
const GROWN = MAP_IDS.filter((m): m is Exclude<MapId, 'custom'> => m !== 'custom');

describe('maps', () => {
  const players = [2, 4, 6];
  const cases = GROWN.flatMap((map) => MAP_SIZES.flatMap((size) => players.map((n) => [map, size, n] as const)));

  it.each(cases)('%s / %s / %i players builds a sound board', (map, size, n) => {
    for (const seed of [1, 2, 3]) {
      const game = new Game({ players: bots(n), map, size, seed });
      const { board } = game;
      expect(board.map).toBe(map);
      expect(board.size).toBe(effectiveSize(size, n));
      // The Map of the Week has whatever this week's theme has.
      const theme = board.theme ? THEME_INFO[board.theme] : null;
      expect(board.theme !== undefined).toBe(map === 'weekly');
      expect(board.seafaring).toBe(theme ? theme.seafaring : map !== 'heartland' && map !== 'classic');

      const land = board.hexes.filter((h) => h.kind === 'land');
      expect(land.every((h) => h.terrain !== null)).toBe(true);
      expect(board.hexes.filter((h) => h.kind !== 'land').every((h) => h.terrain === null && h.number === null)).toBe(true);
      expect(land.filter((h) => h.terrain !== 'wasteland').every((h) => h.number !== null)).toBe(true);
      expect(board.hexes.some((h) => h.kind === 'fog')).toBe(theme ? theme.fog : map === 'cloudbank');
      expect(game.board.hexes[game.storm].kind).toBe('land');

      for (const v of board.vertices) {
        expect(v.hexes.length).toBeGreaterThanOrEqual(1);
        expect(v.hexes.length).toBeLessThanOrEqual(3);
      }
      // Harbors sit on a land–sea coast and never next to fog.
      for (const hb of board.harbors) {
        const kinds = board.edges[hb.edge].hexes.map((h) => board.hexes[h].kind);
        expect(kinds).toContain('land');
        expect(kinds).not.toContain('fog');
        expect(kinds.filter((k) => k === 'land')).toHaveLength(1);
      }
      // Room for everyone's two setup outposts.
      expect(game.setupSpots().length).toBeGreaterThanOrEqual(n * 4);
    }
  });

  it('describes every map', () => {
    for (const id of MAP_IDS) expect(MAP_INFO[id as MapId].name.length).toBeGreaterThan(0);
  });
});

describe('the sea', () => {
  /** A coastal corner on a home island, with a shore edge (ships may use it) and an inland edge (they may not). */
  function coast(game: Game) {
    const { board } = game;
    for (const v of board.vertices) {
      if (!v.hexes.some((h) => board.hexes[h].kind === 'land' && board.hexes[h].home)) continue;
      const seaEdge = v.edges.find((e) => game.edgeOnSea(e));
      const landEdge = v.edges.find((e) => game.edgeOnLand(e) && !game.edgeOnSea(e));
      if (seaEdge !== undefined && landEdge !== undefined) return { v: v.id, seaEdge, landEdge };
    }
    throw new Error('no coast found');
  }

  it('sails ships from your buildings across open water only', () => {
    const game = new Game({ players: bots(2), map: 'outer-isles', seed: 2 });
    game.phase = 'main';
    game.current = 0;
    const { v, seaEdge, landEdge } = coast(game);
    expect(game.canPlaceShip(0, seaEdge)).toBe(false); // nothing of yours there yet
    game.buildings[v] = { owner: 0, type: 'outpost' };
    expect(game.canPlaceShip(0, seaEdge)).toBe(true);
    expect(game.canPlaceShip(0, landEdge)).toBe(false);
    expect(game.canPlaceShip(1, seaEdge)).toBe(false);

    // Ships do not hang off a bare road.
    game.buildings[v] = null;
    game.roads[landEdge] = 0;
    expect(game.canPlaceShip(0, seaEdge)).toBe(false);

    // Paying for and building one.
    game.buildings[v] = { owner: 0, type: 'outpost' };
    game.players[0].hand.timber++;
    game.players[0].hand.fiber++;
    game.bank.timber--;
    game.bank.fiber--;
    const before = game.players[0].shipsLeft;
    game.buildShip(seaEdge);
    expect(game.ships[seaEdge]).toBe(0);
    expect(game.players[0].shipsLeft).toBe(before - 1);
    expect(game.validShipSpots(0).length).toBeGreaterThan(0);
  });

  it('has no ships on the Heartland map', () => {
    const game = new Game({ players: bots(2), map: 'heartland', seed: 2 });
    expect(game.board.seafaring).toBe(false);
    expect(game.board.edges.some((e) => game.canPlaceShip(0, e.id))).toBe(false);
  });

  it('counts roads and ships as one route only where you have a building', () => {
    const game = new Game({ players: bots(2), map: 'outer-isles', seed: 2 });
    const { v, seaEdge, landEdge } = coast(game);
    game.roads[landEdge] = 0;
    game.ships[seaEdge] = 0;
    expect(game.longestRoadFor(0)).toBe(1);
    game.buildings[v] = { owner: 0, type: 'outpost' };
    expect(game.longestRoadFor(0)).toBe(2);
    game.buildings[v] = { owner: 1, type: 'outpost' };
    expect(game.longestRoadFor(0)).toBe(1);
  });

  it('awards +1 VP for the first settlement on each new island', () => {
    const game = pastSetup({ map: 'outer-isles', seed: 6 });
    const p = game.players[0];
    const { board } = game;
    const home = new Set(p.homeHexes.flatMap((h) => [...game.islandOf(h)]));
    // An open corner touching only land of one island that is not a home island.
    const target = board.vertices.find((v) => {
      const land = v.hexes.filter((h) => board.hexes[h].kind === 'land');
      return land.length > 0 && land.every((h) => !home.has(h) && !board.hexes[h].home) && game.isOpenCorner(v.id);
    })!;
    expect(target).toBeDefined();
    expect(game.isLandfall(0, target.id)).toBe(true);

    game.ships[target.edges[0]] = 0; // pretend a ship has sailed in
    for (const r of ['timber', 'clay', 'fiber', 'grain'] as const) {
      p.hand[r]++;
      game.bank[r]--;
    }
    const vp = game.publicVp(0);
    game.buildOutpost(target.id);
    expect(p.landfalls).toHaveLength(1);
    expect(game.publicVp(0)).toBe(vp + 2);

    // A second outpost on the same island is not a landfall.
    const isle = game.islandOf(p.landfalls[0]);
    const second = board.vertices.find((v) => v.hexes.some((h) => isle.has(h)) && game.isOpenCorner(v.id));
    if (second) expect(game.isLandfall(0, second.id)).toBe(false);
  });
});

describe('the cloud', () => {
  it('keeps hidden tiles off the wire', () => {
    const game = new Game({ players: bots(3), map: 'cloudbank', seed: 12 });
    const fog = game.board.hexes.filter((h) => h.kind === 'fog');
    expect(fog.length).toBeGreaterThan(0);
    expect(internals(game).fogHidden.size).toBe(fog.length);
    const boardJson = JSON.stringify(game.board);
    const snapJson = JSON.stringify(game.snapshot(0));
    expect(snapJson).not.toMatch(/fogHidden|diceDeck/);
    const sent = JSON.parse(boardJson) as typeof game.board;
    expect(sent.hexes.filter((h) => h.kind === 'fog').every((h) => h.terrain === null && h.number === null)).toBe(true);
  });

  it('uncovers fog next to a new road or ship, pays the finder, and tells every client', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const game = new Game({ players: bots(2), map: 'cloudbank', seed });
      const client = Game.fromSnapshot(JSON.parse(JSON.stringify(game.board)), game.snapshot(1));
      const total = totalResources(game);
      const edge = game.board.edges.find((e) => e.hexes.some((h) => game.board.hexes[h].kind === 'fog'))!;
      const hex = edge.hexes.find((h) => game.board.hexes[h].kind === 'fog')!;
      const before = resCount(game.players[0].hand);
      internals(game).explore(edge.id, game.players[0]);

      const tile = game.board.hexes[hex];
      expect(tile.kind).not.toBe('fog');
      expect(game.revealed.some((r) => r.hex === hex)).toBe(true);
      const paid = tile.kind === 'land' && tile.terrain !== 'wasteland' ? 1 : 0;
      expect(resCount(game.players[0].hand)).toBe(before + paid);
      expect(totalResources(game)).toBe(total);

      client.applySnapshot(game.snapshot(1));
      expect(client.board.hexes[hex]).toMatchObject({ kind: tile.kind, terrain: tile.terrain, number: tile.number });
    }
  });
});

describe('full games on every map', () => {
  const cases = GROWN.flatMap((map) => [2, 3, 4, 5, 6].map((n) => [map, n] as const));

  it.each(cases)('%s with %i bots finishes', (map, n) => {
    const opts: GameOptions = {
      players: bots(n),
      map,
      size: n > 4 ? 'large' : 'standard',
      seed: n * 31 + map.length,
      targetVp: 8 + n,
      discardLimit: 7 + n,
      dice: n % 2 ? 'balanced' : 'random',
      gentleStorm: n % 2 === 0,
      // 5 settlements and 4 cities make at most 13 points: longer games need more pieces.
      ...(8 + n > 12 ? { pieces: { ...DEFAULT_PIECES, outposts: 7, strongholds: 6, roads: 23, ships: 23 } } : {}),
    };
    const game = new Game(opts);
    const total = totalResources(game);
    let steps = 0;
    while (game.phase !== 'over' && steps < 40000) {
      expect(botStep(game)).toBe(true);
      steps++;
      if (steps % 100 === 0) expect(totalResources(game)).toBe(total);
    }
    expect(game.phase).toBe('over');
    expect(game.vp(game.winner!)).toBeGreaterThanOrEqual(game.targetVp);
    expect(totalResources(game)).toBe(total);
    for (const p of game.players) for (const r of RESOURCES) expect(p.hand[r]).toBeGreaterThanOrEqual(0);
  });
});
