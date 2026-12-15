import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FogTile } from '../src/game/board';
import { botStep, forceMove, timeOut } from '../src/game/ai';
import { TurnClock } from '../src/game/clock';
import { Game, GameError, resCount } from '../src/game/game';
import { customProblems } from '../src/game/maps';
import {
  CUSTOM_LIMITS,
  RESOURCES,
  cleanCustomMap,
  cleanRules,
  type CustomCell,
  type CustomMap,
  type GameOptions,
  type PlayerSetup,
  type Resource,
} from '../src/game/types';

const bots = (n: number): PlayerSetup[] =>
  Array.from({ length: n }, (_, i) => ({ name: `Bot ${i + 1}`, color: '#fff', isBot: true }));

const people = (n: number): PlayerSetup[] =>
  Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, color: '#fff', isBot: false }));

const totalResources = (g: Game) => resCount(g.bank) + g.players.reduce((s, p) => s + resCount(p.hand), 0);

const fogOf = (g: Game) => (g as unknown as { fogHidden: Map<number, FogTile> }).fogHidden;

/** Plays bots until setup is over, then hands the turn to player 0 in the main phase. */
function pastSetup(opts: Partial<GameOptions> & { players?: PlayerSetup[] }): Game {
  const game = new Game({ players: bots(3), ...opts });
  while (game.phase === 'setup') if (!botStep(game)) forceMove(game, game.current);
  game.current = 0;
  game.phase = 'main';
  game.hasRolled = true;
  return game;
}

/** Moves cards from the bank into a player's hand. */
function give(game: Game, pid: number, res: Partial<Record<Resource, number>>): void {
  for (const r of RESOURCES) {
    const n = res[r] ?? 0;
    game.players[pid].hand[r] += n;
    game.bank[r] -= n;
  }
}

/** A land map drawn in the editor: a filled hexagon of the given radius. */
function drawnMap(radius: number, pick: (q: number, r: number, i: number) => CustomCell['t']): CustomMap {
  const cells: CustomCell[] = [];
  for (let q = -radius; q <= radius; q++) {
    for (let r = Math.max(-radius, -q - radius); r <= Math.min(radius, -q + radius); r++) {
      cells.push({ q: q + 10, r: r + 7, t: pick(q, r, cells.length) });
    }
  }
  return { name: 'Test map', cells };
}

const LAND = ['timber', 'clay', 'fiber', 'grain', 'iron'] as const;

describe('Rush mode', () => {
  it('lets only the current player build when it is off', () => {
    const game = pastSetup({ seed: 3 });
    give(game, 1, { iron: 1, fiber: 1, grain: 1 });
    expect(game.mayBuild(1)).toBe(false);
    expect(() => game.apply(1, { type: 'buyCard' })).toThrow(GameError);
  });

  it('lets everyone build, buy and bank-trade at any time', () => {
    const game = pastSetup({ seed: 3, rushMode: true });
    game.phase = 'roll';
    game.hasRolled = false;
    expect(game.mayBuild(0)).toBe(true); // the current player too, before rolling
    expect(game.mayBuild(1)).toBe(true);

    give(game, 1, { iron: 1, fiber: 1, grain: 1, timber: 4 });
    game.apply(1, { type: 'buyCard' });
    expect(game.players[1].cards).toHaveLength(1); // playable at once
    game.apply(1, { type: 'bankTrade', give: 'timber', get: 'clay' });
    expect(game.players[1].hand.clay).toBeGreaterThanOrEqual(1);

    const roads = game.validRoadSpots(1);
    expect(roads.length).toBeGreaterThan(0);
    give(game, 1, { timber: 1, clay: 1 });
    game.apply(1, { type: 'buildRoad', edge: roads[0] });
    expect(game.roads[roads[0]]).toBe(1);

    // Turn actions stay with the current player.
    expect(() => game.apply(1, { type: 'roll' })).toThrow(GameError);
    expect(() => game.apply(1, { type: 'endTurn' })).toThrow(GameError);
  });

  it('goes on while the Storm is dealt with, except for a player who still owes a discard', () => {
    const game = pastSetup({ seed: 3, rushMode: true });
    for (const phase of ['storm', 'steal', 'discard'] as const) {
      game.phase = phase;
      expect(game.mayBuild(1)).toBe(true);
    }
    (game as unknown as { pendingDiscard: number[] }).pendingDiscard[1] = 2;
    expect(game.mayBuild(1)).toBe(false);
    expect(game.mayBuild(2)).toBe(true);
  });

  it('lets the one who moved the Robber choose among two or more neighbors, even one with no cards', () => {
    const game = pastSetup({ seed: 3 });
    const hex = game.stormSpots()[0];
    const vs = game.board.hexes[hex].vertices;
    for (const v of vs) game.buildings[v] = null;
    game.buildings[vs[0]] = { owner: 1, type: 'outpost' };
    game.buildings[vs[3]] = { owner: 2, type: 'outpost' };
    for (const r of RESOURCES) game.players[2].hand[r] = 0;
    give(game, 1, { timber: 2 });
    game.phase = 'storm';
    const mine = resCount(game.players[0].hand);
    game.apply(0, { type: 'moveStorm', hex });
    expect(game.phase).toBe('steal');
    expect([...game.stealTargets()].sort()).toEqual([1, 2]);
    // Player 2 has nothing to give.
    game.apply(0, { type: 'steal', target: 2 });
    expect(resCount(game.players[0].hand)).toBe(mine);
    expect(game.phase).toBe('main');
  });

  it('spares everyone in Knights & Raiders until the raiders first attack', () => {
    const game = pastSetup({ seed: 3, raiders: true });
    const hex = game.board.hexes.find((h) => h.kind === 'land' && h.id !== game.storm && h.vertices.some((v) => (game.buildings[v]?.owner ?? 0) !== 0))!;
    game.phase = 'storm';
    expect(game.robberSparesAll).toBe(true);
    expect(game.stormSpots()).not.toContain(hex.id);
    expect(() => game.apply(0, { type: 'moveStorm', hex: hex.id })).toThrow('until the raiders first attack');
    // From the first attack on, it works as usual.
    game.raids = 1;
    expect(game.robberSparesAll).toBe(false);
    expect(game.stormSpots()).toContain(hex.id);
  });

  it('lets players trade goods with each other in Knights & Raiders', () => {
    const game = pastSetup({ seed: 3, raiders: true });
    const [a, b] = game.players;
    a.goods.cloth = 2;
    b.goods.cloth = 0;
    give(game, 1, { timber: 1 });
    const timber = a.hand.timber;
    game.apply(0, { type: 'offerTrade', give: { cloth: 2 }, get: { timber: 1 } });
    game.apply(1, { type: 'respondTrade', accept: true });
    game.apply(0, { type: 'confirmTrade', with: 1 });
    expect(a.goods.cloth).toBe(0);
    expect(b.goods.cloth).toBe(2);
    expect(a.hand.timber).toBe(timber + 1);
  });

  it('keeps goods out of trades without Knights & Raiders', () => {
    const game = pastSetup({ seed: 3 });
    give(game, 0, { timber: 1 });
    expect(() => game.apply(0, { type: 'offerTrade', give: { timber: 1 }, get: { cloth: 1 } })).toThrow();
  });

  it('pays the roller first when the bank runs short, then the others in turn order', () => {
    const game = pastSetup({ seed: 3 });
    // Corners that touch no other tile with the same number, so only this tile pays them.
    const lone = (h: (typeof game.board.hexes)[number]) =>
      h.vertices.filter((v) => game.board.vertices[v].hexes.every((x) => x === h.id || game.board.hexes[x].number !== h.number));
    const hex = game.board.hexes.find((h) => h.id !== game.storm && typeof h.number === 'number' && (RESOURCES as readonly string[]).includes(h.terrain ?? '') && lone(h).length >= 3)!;
    const r = hex.terrain as Resource;
    const [v0, v1, v2] = lone(hex);
    game.buildings.fill(null);
    game.buildings[v0] = { owner: 0, type: 'outpost' };
    game.buildings[v1] = { owner: 1, type: 'outpost' };
    game.buildings[v2] = { owner: 2, type: 'outpost' };
    const before = game.players.map((p) => p.hand[r]);
    game.current = 1;
    game.bank[r] = 2;
    (game as unknown as { produce(sum: number, multiplier: number): void }).produce(hex.number as number, 1);
    // Player 1 rolled: they are paid first, then player 2; player 0 comes last and the bank is empty by then.
    expect(game.players.map((p, i) => p.hand[r] - before[i])).toEqual([0, 1, 1]);
    expect(game.bank[r]).toBe(0);
  });

  it('leaves out the Nice Robber’s 2 VP shelter in Knights & Raiders, so after the first attack anyone can be robbed', () => {
    const game = pastSetup({ seed: 3, raiders: true, gentleStorm: true });
    game.raids = 1;
    // Player 1 loses their city and is down to 2 VP, which the Nice Robber would shelter in a normal game.
    game.buildings.forEach((b, v) => {
      if (b?.owner === 1 && b.type === 'stronghold') game.buildings[v] = { owner: 1, type: 'outpost' };
    });
    expect(game.publicVp(1)).toBeLessThanOrEqual(2);
    expect(game.niceRobber).toBe(false);
    const hex = game.board.hexes.find((h) => h.kind === 'land' && h.id !== game.storm && h.vertices.some((v) => game.buildings[v]?.owner === 1))!;
    expect(game.stormSpots()).toContain(hex.id);
  });

  it('moves on from a steal once nobody who could be robbed has a card left', () => {
    const game = pastSetup({ seed: 3, rushMode: true });
    game.phase = 'steal';
    game.hasRolled = true;
    (game as unknown as { stealTargets(): number[] }).stealTargets = () => [];
    give(game, 1, { iron: 1, fiber: 1, grain: 1 });
    game.apply(1, { type: 'buyCard' });
    expect(game.phase).toBe('main');
  });

  it('makes bought cards playable at once, and Two Resources and Monopoly even off-turn', () => {
    const game = pastSetup({ seed: 5, rushMode: true });
    give(game, 2, { iron: 1, fiber: 1, grain: 1 });
    const card = game.buyCard(2);
    expect(game.players[2].freshCards).toEqual([]);
    expect(game.players[2].cards).toEqual([card]);

    game.players[2].cards.push('windfall', 'embargo', 'scout');
    expect(game.playableCards(2).sort()).toEqual(['embargo', 'windfall']);
    const before = resCount(game.players[2].hand);
    game.apply(2, { type: 'playCard', card: 'windfall', params: { resources: ['clay', 'iron'] } });
    expect(resCount(game.players[2].hand)).toBe(before + 2);
    // One card per turn, off-turn too.
    expect(game.playableCards(2)).toEqual([]);
    expect(() => game.apply(2, { type: 'playCard', card: 'embargo', params: { resource: 'clay' } })).toThrow(GameError);

    // The current player can still play a card bought this very turn.
    give(game, 0, { iron: 1, fiber: 1, grain: 1 });
    const mine = game.buyCard(0);
    if (mine !== 'landmark') expect(game.playableCards(0)).toContain(mine);
  });

  it('rolls the dice by itself at the start of every turn', () => {
    const game = new Game({ players: bots(3), seed: 9, rushMode: true });
    while (game.phase === 'setup') botStep(game);
    expect(game.turn).toBe(1);
    expect(game.hasRolled).toBe(true);
    expect(game.phase).not.toBe('roll');
    while (game.phase !== 'main') botStep(game);
    const turn = game.turn;
    game.endTurn();
    expect(game.turn).toBe(turn + 1);
    expect(game.hasRolled).toBe(true);
    expect(game.dice).not.toBeNull();
  });

  it('leaves players to throw their own dice in 3D rolling, while bots still roll by themselves', () => {
    const game = new Game({ players: [...people(1), ...bots(2)], seed: 9, rushMode: true, dice: 'physics' });
    const owed = () => {
      for (let i = 0; i < 60 && game.phase !== 'main' && game.phase !== 'roll' && game.phase !== 'over'; i++) {
        if (!botStep(game)) for (const pid of game.waitingOn()) forceMove(game, pid);
      }
    };
    while (game.phase === 'setup') if (!botStep(game)) forceMove(game, game.current);
    let thrown = 0;
    for (let turn = 0; turn < 6 && game.phase !== 'over'; turn++) {
      owed();
      const bot = game.currentPlayer.isBot;
      expect(game.hasRolled).toBe(bot);
      if (!bot) {
        thrown++;
        expect(game.phase).toBe('roll');
        expect(game.mayBuild((game.current + 1) % 3)).toBe(true);
        game.apply(game.current, { type: 'roll' });
        owed();
      }
      if (game.phase === 'main') game.endTurn();
    }
    expect(thrown).toBeGreaterThan(0);
  });

  it('lets anyone propose a deal at any time', () => {
    const game = pastSetup({ seed: 6, rushMode: true, players: people(3) });
    give(game, 2, { timber: 2 });
    give(game, 1, { iron: 1 });
    game.apply(2, { type: 'offerTrade', give: { timber: 2 }, get: { iron: 1 } });
    expect(game.tradeOffer?.from).toBe(2);
    // Only one offer is open at a time, and only its owner may close it.
    expect(() => game.apply(0, { type: 'offerTrade', give: { clay: 1 }, get: { grain: 1 } })).toThrow(GameError);
    expect(() => game.apply(0, { type: 'cancelTrade' })).toThrow(GameError);
    game.apply(1, { type: 'respondTrade', accept: true });
    const iron = game.players[2].hand.iron;
    game.apply(2, { type: 'confirmTrade', with: 1 });
    expect(game.players[2].hand.iron).toBe(iron + 1);
    expect(game.tradeOffer).toBeNull();
    expect(game.stats[2].playerTrades).toBe(1);

    // Another player's offer outlives the current turn.
    give(game, 1, { clay: 1 });
    game.apply(1, { type: 'offerTrade', give: { clay: 1 }, get: { grain: 1 } });
    game.endTurn();
    expect(game.tradeOffer?.from).toBe(1);
  });

  it('keeps deals with players to the current turn when it is off', () => {
    const game = pastSetup({ seed: 6, players: people(3) });
    give(game, 2, { timber: 2 });
    expect(() => game.apply(2, { type: 'offerTrade', give: { timber: 2 }, get: { iron: 1 } })).toThrow(GameError);
  });

  it('wins the moment a player reaches the target, even off-turn', () => {
    const game = pastSetup({ seed: 7, rushMode: true, targetVp: 8 });
    const p = 1;
    const v = game.validStrongholdSpots(p)[0];
    while (game.vp(p) < 7) game.players[p].cards.push('landmark');
    give(game, p, { grain: 2, iron: 3 });
    game.apply(p, { type: 'buildStronghold', vertex: v });
    expect(game.phase).toBe('over');
    expect(game.winner).toBe(p);
  });

  it.each([2, 4, 6])('runs full bot games with %i players', (n) => {
    for (const map of ['heartland', 'outer-isles', 'cloudbank'] as const) {
      const game = new Game({ players: bots(n), map, size: n > 4 ? 'large' : 'standard', seed: 40 + n, rushMode: true });
      const total = totalResources(game);
      let steps = 0;
      while (game.phase !== 'over' && steps < 40000) {
        expect(botStep(game)).toBe(true);
        steps++;
      }
      expect(game.phase).toBe('over');
      expect(game.vp(game.winner!)).toBeGreaterThanOrEqual(game.targetVp);
      expect(totalResources(game)).toBe(total);
    }
  });
});

describe('gold', () => {
  /** Turns a tile next to player 0 into gold showing `n`. */
  function goldTile(game: Game, n: number) {
    const hex = game.board.hexes.find((h) => h.kind === 'land' && h.id !== game.storm && h.vertices.some((v) => game.buildings[v]?.owner === 0))!;
    hex.terrain = 'gold';
    hex.number = n;
    for (const h of game.board.hexes) if (h.id !== hex.id && h.number === n) h.number = 12 === n ? 2 : 12;
    return hex;
  }

  it('pays resources of the player’s choice', () => {
    const game = pastSetup({ seed: 11 });
    const hex = goldTile(game, 5);
    const owed = hex.vertices.reduce((s, v) => {
      const b = game.buildings[v];
      return s + (b?.owner === 0 ? (b.type === 'stronghold' ? 2 : 1) : 0);
    }, 0);
    const before = resCount(game.players[0].hand);
    const total = totalResources(game);
    game.phase = 'roll';
    game.hasRolled = false;
    game.roll([2, 3]);
    expect(game.players[0].goldOwed).toBe(owed);
    expect(resCount(game.players[0].hand)).toBe(before); // nothing yet: they choose

    expect(() => game.apply(0, { type: 'takeGold', resources: { iron: owed + 1 } })).toThrow(GameError);
    game.apply(0, { type: 'takeGold', resources: { iron: owed } });
    expect(game.players[0].goldOwed).toBe(0);
    expect(resCount(game.players[0].hand)).toBe(before + owed);
    expect(totalResources(game)).toBe(total);
    expect(game.log.some((e) => e.kind === 'gold')).toBe(true);
  });

  it('can be claimed off-turn, and the turn waits for it (a timer running out picks it)', () => {
    const game = pastSetup({ seed: 11 });
    game.players[1].goldOwed = 2;
    game.apply(1, { type: 'takeGold', resources: { grain: 1, clay: 1 } });
    expect(game.players[1].goldOwed).toBe(0);

    game.players[2].goldOwed = 2;
    const before = resCount(game.players[2].hand);
    expect(() => game.endTurn()).toThrow('Wait for everyone to pick their resources');
    expect(game.waitingOn()).toEqual([2, game.current]);
    timeOut(game, [2]);
    expect(game.players[2].goldOwed).toBe(0);
    expect(resCount(game.players[2].hand)).toBe(before + 2);
    game.endTurn();
  });

  it('is never given a 6 or an 8', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      for (const map of ['outer-isles', 'shattered'] as const) {
        const game = new Game({ players: bots(4), map, seed });
        const gold = game.board.hexes.filter((h) => h.terrain === 'gold');
        expect(gold.length).toBeGreaterThan(0);
        expect(gold.every((h) => h.number !== 6 && h.number !== 8 && h.number !== null)).toBe(true);
      }
    }
  });

  it('hides in the clouds', () => {
    let found = 0;
    for (const seed of [1, 2, 3, 4]) {
      const game = new Game({ players: bots(4), map: 'cloudbank', seed });
      found += [...fogOf(game).values()].filter((t) => t.terrain === 'gold').length;
      expect(game.board.hexes.some((h) => h.terrain === 'gold')).toBe(false); // none in plain sight
    }
    expect(found).toBeGreaterThan(0);
  });
});

describe('the Maelstrom', () => {
  it('blocks ships on its tile and robs the ships beside it', () => {
    const game = pastSetup({ map: 'outer-isles', seed: 2 });
    // A sea tile with one of player 1's ships next to it.
    const sea = game.board.hexes.find((h) => h.kind === 'sea' && h.edges.some((e) => game.edgeOnSea(e)))!;
    const shipEdge = sea.edges[0];
    game.ships[shipEdge] = 1;
    give(game, 1, { timber: 2 });

    game.phase = 'storm';
    expect(game.maelstromSpots()).toContain(sea.id);
    const before = resCount(game.players[1].hand);
    game.apply(0, { type: 'moveStorm', hex: sea.id });
    expect(game.maelstrom).toBe(sea.id);
    expect(game.raider).toBe('maelstrom');
    expect(game.stealTargets()).toEqual([1]);
    // The only ship owner beside it is robbed at once.
    expect(resCount(game.players[1].hand)).toBe(before - 1);
    expect(game.phase).toBe('main');

    // No ship may be placed on its edges.
    for (const e of sea.edges) expect(game.canPlaceShip(0, e)).toBe(false);
    expect(game.maelstromSpots()).not.toContain(sea.id);

    // Sending the Storm back to land leaves the Maelstrom where it is.
    game.phase = 'storm';
    const land = game.stormSpots()[0];
    game.apply(0, { type: 'moveStorm', hex: land });
    expect(game.raider).toBe('storm');
    expect(game.maelstrom).toBe(sea.id);
  });

  it('stays off maps without sea', () => {
    const game = pastSetup({ map: 'heartland', seed: 2 });
    expect(game.maelstromSpots()).toEqual([]);
  });

  it('reaches online clients', () => {
    const game = pastSetup({ map: 'outer-isles', seed: 2 });
    const sea = game.board.hexes.find((h) => h.kind === 'sea')!;
    game.phase = 'storm';
    game.moveStorm(sea.id);
    const client = Game.fromSnapshot(JSON.parse(JSON.stringify(game.board)), JSON.parse(JSON.stringify(game.snapshot(1))));
    expect(client.maelstrom).toBe(sea.id);
    expect(client.raider).toBe('maelstrom');
  });
});

describe('custom maps', () => {
  it('cleans maps from untrusted input', () => {
    expect(cleanCustomMap(null)).toBeNull();
    expect(cleanCustomMap({ name: 'x', cells: 'nope' })).toBeNull();
    const good = [
      { q: 1, r: 1, t: 'timber', home: true },
      { q: 3, r: 1, t: 'gold', home: 'yes' },
      { q: 4, r: 1, t: 'sea' },
    ];
    const map = cleanCustomMap({ name: '  A very long map name that goes on and on\u0007  ', cells: good })!;
    expect(map.name.length).toBeLessThanOrEqual(CUSTOM_LIMITS.name);
    expect(map.name).not.toMatch(/[\u0000-\u001f]/);
    expect(map.cells).toEqual([
      { q: 1, r: 1, t: 'timber', home: true },
      { q: 3, r: 1, t: 'gold' },
      { q: 4, r: 1, t: 'sea' },
    ]);
    expect(cleanCustomMap({ name: '', cells: good })!.name).toBe('My map');
    const bad = [
      { q: 1, r: 1, t: 'clay' }, // a second tile on the same cell
      { q: 2, r: 1, t: 'lava' }, // unknown tile
      { q: 999, r: 1, t: 'grain' }, // out of range
      { q: 1.5, r: 1, t: 'grain' }, // not a whole number
      null,
    ];
    for (const b of bad) expect(cleanCustomMap({ name: 'x', cells: [...good, b] })).toBeNull();
    const huge = { name: 'big', cells: Array.from({ length: CUSTOM_LIMITS.cells + 1 }, (_, i) => ({ q: i % 30, r: Math.floor(i / 30), t: 'grain' })) };
    expect(cleanCustomMap(huge)).toBeNull();
    expect(cleanRules({ map: 'custom', customMap: huge }).customMap).toBeNull();
  });

  it('asks for enough room to settle', () => {
    expect(customProblems(null, 2)).toHaveLength(1);
    const tiny = drawnMap(1, (_q, _r, i) => LAND[i % 5]); // 7 tiles
    expect(customProblems(tiny, 3)).toHaveLength(1);
    expect(customProblems(tiny, 2)).toEqual([]);
    expect(() => new Game({ players: bots(3), map: 'custom', customMap: tiny })).toThrow(GameError);
    expect(() => new Game({ players: bots(2), map: 'custom' })).toThrow(GameError);
  });

  it('builds the island that was drawn, with every kind of tile', () => {
    const kinds = [...LAND, 'gold', 'wasteland', 'sea', 'fog', 'fog'] as const;
    const map = drawnMap(3, (q, r, i) => (Math.abs(q) + Math.abs(r) <= 2 ? LAND[i % 5] : kinds[i % kinds.length]));
    map.cells.find((c) => c.t === 'timber')!.home = true;
    for (const c of map.cells.filter((c) => LAND.includes(c.t as never)).slice(0, 8)) c.home = true;
    for (const seed of [1, 2, 3]) {
      const game = new Game({ players: bots(2), map: 'custom', customMap: map, seed });
      const { board } = game;
      expect(board.map).toBe('custom');
      expect(board.hexes).toHaveLength(map.cells.length);
      for (const t of ['sea', 'fog'] as const) {
        expect(board.hexes.filter((h) => h.kind === t)).toHaveLength(map.cells.filter((c) => c.t === t).length);
      }
      expect(board.hexes.filter((h) => h.terrain === 'gold')).toHaveLength(map.cells.filter((c) => c.t === 'gold').length);
      expect(fogOf(game).size).toBe(map.cells.filter((c) => c.t === 'fog').length);
      // Players start only on the marked tiles.
      const homes = new Set(board.hexes.filter((h) => h.home).map((h) => h.id));
      expect(homes.size).toBe(map.cells.filter((c) => c.home).length);
      expect(game.setupSpots().every((v) => board.vertices[v].hexes.some((h) => homes.has(h)))).toBe(true);
      // The drawing stays on the server.
      expect(JSON.stringify(game.snapshot(0))).not.toContain('Test map');
    }
  });

  it('hides gold in the fog', () => {
    const map = drawnMap(3, (q, r, i) => (Math.abs(q) + Math.abs(r) <= 1 ? LAND[i % 5] : i % 2 ? 'fog' : LAND[i % 5]));
    let gold = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      const game = new Game({ players: bots(2), map: 'custom', customMap: map, seed });
      gold += [...fogOf(game).values()].filter((t) => t.terrain === 'gold').length;
    }
    expect(gold).toBeGreaterThan(0);
  });

  it.each([2, 4])('plays out a full bot game with %i players', (n) => {
    const kinds = [...LAND, ...LAND, 'gold', 'sea', 'fog', 'wasteland'] as const;
    const map = drawnMap(4, (_q, _r, i) => kinds[(i * 7) % kinds.length]);
    const game = new Game({ players: bots(n), map: 'custom', customMap: map, seed: n, rushMode: n === 4 });
    const total = totalResources(game);
    let steps = 0;
    while (game.phase !== 'over' && steps < 40000) {
      expect(botStep(game)).toBe(true);
      steps++;
    }
    expect(game.phase).toBe('over');
    expect(totalResources(game)).toBe(total);
  });
});

describe('turn clock', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('times people but not bots, and reports who ran out', () => {
    vi.useFakeTimers();
    const late: number[][] = [];
    const clock = new TurnClock((l) => late.push(l));
    const game = new Game({ players: [...people(1), ...bots(1)], seed: 4 });
    game.current = 0;
    clock.update(game, 30);
    expect(clock.deadline).not.toBeNull();
    expect(clock.remaining()).toBe(30_000);

    clock.update(game, 0);
    expect(clock.deadline).toBeNull();

    clock.reset();
    clock.update(game, 30);
    vi.advanceTimersByTime(30_001);
    expect(late).toEqual([[0]]);

    game.current = 1;
    clock.reset();
    clock.update(game, 30);
    expect(clock.deadline).toBeNull();
    clock.stop();
  });
});

describe('setup on a sea map', () => {
  it('lets a building on the coast take a ship instead of its road', () => {
    const game = new Game({ players: people(3), map: 'outer-isles', seed: 5 });
    const pid = game.current;
    const sea = (e: number) => game.edgeOnSea(e) && (game.maelstrom === null || !game.board.edges[e].hexes.includes(game.maelstrom));
    const v = game.setupSpots().find((s) => game.board.vertices[s].edges.some(sea))!;
    expect(v).toBeDefined();
    expect(game.validShipSpots(pid)).toEqual([]);
    game.apply(pid, { type: 'placeSetupOutpost', vertex: v });
    const ships = game.validShipSpots(pid);
    expect(ships.length).toBeGreaterThan(0);
    expect(ships.every((e) => game.board.edges[e].a === v || game.board.edges[e].b === v)).toBe(true);
    // Only beside the building just placed.
    const far = game.board.edges.find((e) => e.a !== v && e.b !== v && sea(e.id))!;
    expect(() => game.apply(pid, { type: 'placeSetupShip', edge: far.id })).toThrow('The ship must touch the settlement you just placed');
    const left = game.players[pid].shipsLeft;
    game.apply(pid, { type: 'placeSetupShip', edge: ships[0] });
    expect(game.ships[ships[0]]).toBe(pid);
    expect(game.players[pid].shipsLeft).toBe(left - 1);
    expect(game.setupStage).toBe('outpost');
    expect(game.current).not.toBe(pid);
  });

  it('offers no ships in setup on a land map', () => {
    const game = new Game({ players: people(3), seed: 5 });
    game.apply(game.current, { type: 'placeSetupOutpost', vertex: game.setupSpots()[0] });
    expect(game.validShipSpots(game.current)).toEqual([]);
    expect(() => game.apply(game.current, { type: 'placeSetupShip', edge: 0 })).toThrow('There are no ships on this map');
  });
});

describe('Rush mode deals', () => {
  it('stay open while the Robber moves, but not during discards', () => {
    const game = pastSetup({ seed: 3, rushMode: true });
    game.phase = 'storm';
    expect(game.tradeOpen()).toBe(true);
    game.phase = 'steal';
    expect(game.tradeOpen()).toBe(true);
    game.phase = 'discard';
    expect(game.tradeOpen()).toBe(false);
    const plain = pastSetup({ seed: 3 });
    plain.phase = 'storm';
    expect(plain.tradeOpen()).toBe(false);
  });
});
