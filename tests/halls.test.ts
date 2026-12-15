import { describe, expect, it } from 'vitest';
import { botNeedsToAct, botStep, forceMove, timeOut } from '../src/game/ai';
import { Game, GameError, goodsCount, hallCardTotal, hallDeck, resCount } from '../src/game/game';
import { LOG_EN } from '../src/game/log-text';
import {
  GOODS,
  GOOD_FROM,
  GOOD_INFO,
  HALL,
  HALLS,
  HALL_CARDS,
  HALL_CARD_INFO,
  RESOURCES,
  emptyGoods,
  emptyRes,
  hallDrawTop,
  isResource,
  type HallCard,
  type HallParams,
  type PlayerSetup,
  type Resource,
} from '../src/game/types';

const people = (n: number): PlayerSetup[] => Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, color: '#fff', isBot: false }));
const bots = (n: number): PlayerSetup[] => Array.from({ length: n }, (_, i) => ({ name: `Bot ${i + 1}`, color: '#fff', isBot: true }));

/** A Guards & Raiders game past setup, with player 0 on the move after the roll. */
function raidGame(seed = 4, raiders = true): Game {
  const game = new Game({ players: people(3), seed, raiders });
  while (game.phase === 'setup') if (!botStep(game)) forceMove(game, game.current);
  game.current = 0;
  game.phase = 'main';
  game.hasRolled = true;
  return game;
}

const produce = (game: Game, sum: number) => (game as unknown as { produce(sum: number, m: number): void }).produce(sum, 1);
const drawHallCards = (game: Game, hall: 'harbor' | 'watch' | 'lore', red: number) =>
  (game as unknown as { drawHallCards(h: string, red: number): void }).drawHallCards(hall, red);
/** Rolls the event die with these two dice; `face` (0-5) picks its face: 0-2 are ships, then the three halls. */
function rollEventDie(game: Game, dice: [number, number], face: number): void {
  const g = game as unknown as { rng: () => number; rollEventDie(d: [number, number]): void };
  const rng = g.rng;
  g.rng = () => (face + 0.5) / 6;
  g.rollEventDie(dice);
  g.rng = rng;
}
const cityOf = (game: Game, pid: number) => game.buildings.findIndex((b) => b?.owner === pid && b.type === 'stronghold');

describe('Knights & Raiders setup', () => {
  it('gives everyone a settlement, then a city that pays out at once', () => {
    const game = new Game({ players: bots(3), seed: 9, raiders: true });
    while (game.phase === 'setup') if (!botStep(game)) forceMove(game, game.current);
    for (const p of game.players) {
      const mine = game.buildings.filter((b) => b?.owner === p.id);
      expect(mine.map((b) => b!.type).sort()).toEqual(['outpost', 'stronghold']);
    }
    const lines = game.log.filter((e) => e.k === 'setupCity');
    expect(lines).toHaveLength(3);
    expect(game.log.some((e) => e.k === 'setupOutpost2')).toBe(false);
  });

  it('keeps the usual setup without the mode', () => {
    const game = new Game({ players: bots(3), seed: 9 });
    while (game.phase === 'setup') if (!botStep(game)) forceMove(game, game.current);
    expect(game.buildings.filter((b) => b?.type === 'stronghold')).toHaveLength(0);
    expect(game.log.filter((e) => e.k === 'setupOutpost2')).toHaveLength(3);
  });
});

describe('goods', () => {
  /** Leaves `hex` the only tile showing its number, with just the given buildings on the board. */
  function lonelyTile(game: Game, terrain: Resource) {
    const hex = game.board.hexes.find((h) => h.terrain === terrain && h.number && h.id !== game.storm)!;
    for (const h of game.board.hexes) if (h.id !== hex.id && h.number === hex.number) h.number = null;
    game.buildings = game.buildings.map(() => null);
    return hex;
  }

  it('lets a city on a sheep, iron or tree tile make a good in place of its second resource', () => {
    for (const [res, good] of Object.entries(GOOD_FROM) as Array<[Resource, (typeof GOODS)[number]]>) {
      const game = raidGame();
      const hex = lonelyTile(game, res);
      game.buildings[hex.vertices[0]] = { owner: 0, type: 'stronghold' };
      game.buildings[hex.vertices[3]] = { owner: 1, type: 'outpost' };
      const hand0 = game.players[0].hand[res];
      const hand1 = game.players[1].hand[res];
      produce(game, hex.number as number);
      expect(game.players[0].hand[res]).toBe(hand0 + 1);
      expect(game.players[0].goods[good]).toBe(1);
      expect(game.stats[0].goods).toBe(1);
      // Settlements make no goods.
      expect(game.players[1].hand[res]).toBe(hand1 + 1);
      expect(game.players[1].goods).toEqual(emptyGoods());
      const line = game.log.findLast((e) => e.k === 'collects' && e.player === 0)!;
      expect(line.text).toContain(GOOD_INFO[good].icon);
    }
  });

  it('pays a city on clay or wheat two resources, as before', () => {
    const game = raidGame();
    const hex = lonelyTile(game, 'clay');
    game.buildings[hex.vertices[0]] = { owner: 0, type: 'stronghold' };
    const before = game.players[0].hand.clay;
    produce(game, hex.number as number);
    expect(game.players[0].hand.clay).toBe(before + 2);
    expect(game.players[0].goods).toEqual(emptyGoods());
  });

  it('makes no goods outside the mode', () => {
    const game = raidGame(4, false);
    const hex = lonelyTile(game, 'iron');
    game.buildings[hex.vertices[0]] = { owner: 0, type: 'stronghold' };
    const before = game.players[0].hand.iron;
    produce(game, hex.number as number);
    expect(game.players[0].hand.iron).toBe(before + 2);
    expect(game.players[0].goods).toEqual(emptyGoods());
  });

  it('trades goods with the bank, and the Harbor Hall improves the rates', () => {
    const game = raidGame();
    const me = game.players[0];
    me.goods.cloth = 6;
    expect(game.tradeRatio(0, 'cloth')).toBe(4);
    game.apply(0, { type: 'bankTrade', give: 'cloth', get: 'grain' });
    expect(me.goods.cloth).toBe(2);
    expect(game.log.at(-1)!.text).toContain('4 🧵 for 1');
    // Resources buy goods too.
    for (const r of RESOURCES) me.hand[r] = 0;
    me.hand.timber = 4;
    game.bank.timber -= 4;
    game.apply(0, { type: 'bankTrade', give: 'timber', get: 'steel' });
    expect(me.goods.steel).toBe(1);
    // Harbor Hall level 3: goods 2:1, resources 3:1 at worst.
    me.halls.harbor = 2;
    expect(game.tradeRatio(0, 'cloth')).toBe(4);
    me.halls.harbor = 3;
    expect(game.tradeRatio(0, 'cloth')).toBe(2);
    for (const r of RESOURCES) expect(game.tradeRatio(0, r)).toBeLessThanOrEqual(3);
    game.apply(0, { type: 'bankTrade', give: 'cloth', get: 'charts' });
    expect(me.goods).toEqual({ cloth: 0, steel: 1, charts: 1 });
    expect(() => game.apply(0, { type: 'bankTrade', give: 'cloth', get: 'clay' })).toThrow('You need 2 Cloth');
  });

  it('refuses goods in games without the mode', () => {
    const game = raidGame(4, false);
    game.players[0].goods.cloth = 4;
    expect(() => game.apply(0, { type: 'bankTrade', give: 'cloth', get: 'grain' })).toThrow(GameError);
  });
});

describe('halls', () => {
  it('costs 1 to 5 goods a level and crowns the first to level 4', () => {
    const game = raidGame();
    const me = game.players[0];
    const vp = game.publicVp(0);
    me.goods.cloth = 9;
    for (let level = 1; level <= 3; level++) game.apply(0, { type: 'raiseHall', hall: 'harbor' });
    expect(me.halls.harbor).toBe(3);
    expect(me.goods.cloth).toBe(3);
    expect(game.crowns.harbor).toBe(null);
    expect(() => game.apply(0, { type: 'raiseHall', hall: 'harbor' })).toThrow('You need 4 Cloth');
    me.goods.cloth = 4;
    game.apply(0, { type: 'raiseHall', hall: 'harbor' });
    expect(me.halls.harbor).toBe(HALL.crownAt);
    expect(game.crowns.harbor).toBe(0);
    expect(game.publicVp(0)).toBe(vp + HALL.crownVp);
    expect(game.vpBreakdown(0).crowns).toBe(HALL.crownVp);
    expect(game.log.some((e) => e.k === 'crown')).toBe(true);
    me.goods.cloth = 5;
    game.apply(0, { type: 'raiseHall', hall: 'harbor' });
    expect(me.halls.harbor).toBe(HALL.max);
    expect(game.crowns.harbor).toBe(0);
    expect(game.publicVp(0)).toBe(vp + HALL.crownVp);
    expect(() => game.apply(0, { type: 'raiseHall', hall: 'harbor' })).toThrow('That hall is at the top level');

    // A holder at the top keeps the crown.
    const other = game.players[1];
    other.halls.harbor = 4;
    other.goods.cloth = 5;
    game.current = 1;
    game.apply(1, { type: 'raiseHall', hall: 'harbor' });
    expect(other.halls.harbor).toBe(5);
    expect(game.crowns.harbor).toBe(0);
  });

  it('lets the first to level 5 take the crown from a holder below it', () => {
    const game = raidGame();
    const [me, other] = game.players;
    me.halls.lore = 3;
    me.goods.charts = 4;
    game.apply(0, { type: 'raiseHall', hall: 'lore' });
    expect(game.crowns.lore).toBe(0);
    // Reaching level 4 second takes nothing.
    other.halls.lore = 3;
    other.goods.charts = 9;
    game.current = 1;
    const vp = game.publicVp(1);
    game.apply(1, { type: 'raiseHall', hall: 'lore' });
    expect(game.crowns.lore).toBe(0);
    game.apply(1, { type: 'raiseHall', hall: 'lore' });
    expect(game.crowns.lore).toBe(1);
    expect(game.crownsOf(0)).toBe(0);
    expect(game.publicVp(1)).toBe(vp + HALL.crownVp);
    const line = game.log.find((e) => e.k === 'crownTake')!;
    expect(line.player).toBe(1);
    expect(line.p).toMatchObject({ name: 'P2', from: 'P1', fid: 0, hall: 'lore' });
    expect(line.text).toContain('from P1');
  });

  it('needs no city, only the goods', () => {
    const game = raidGame();
    const v = cityOf(game, 0);
    game.buildings[v] = { owner: 0, type: 'outpost' };
    expect(game.cityCount(0)).toBe(0);
    game.players[0].goods.steel = 5;
    expect(game.canRaiseHall(0, 'watch')).toBe(true);
    game.apply(0, { type: 'raiseHall', hall: 'watch' });
    expect(game.players[0].halls.watch).toBe(1);
  });

  it('is not in games without the mode', () => {
    const game = raidGame(4, false);
    game.players[0].goods.charts = 5;
    expect(() => game.apply(0, { type: 'raiseHall', hall: 'lore' })).toThrow(GameError);
  });

  it('unlocks rank 3 knights with Watch Hall level 3', () => {
    const game = raidGame();
    const spot = game.validGuardSpots(0)[0];
    game.guards[spot] = { owner: 0, rank: 2, active: false };
    game.players[0].halls.watch = 2;
    expect(game.validPromoteSpots(0)).not.toContain(spot);
    game.players[0].halls.watch = 3;
    expect(game.validPromoteSpots(0)).toContain(spot);
    game.players[0].hand.fiber++;
    game.players[0].hand.iron++;
    game.apply(0, { type: 'promoteGuard', vertex: spot });
    expect(game.guards[spot]!.rank).toBe(3);
  });

  it('lets a Lore Hall at level 3 pay a resource when a roll brings nothing', () => {
    const game = raidGame();
    game.buildings = game.buildings.map(() => null);
    game.buildings[0] = { owner: 1, type: 'stronghold' };
    game.players[0].halls.lore = 3;
    game.players[2].halls.lore = 2;
    produce(game, 8);
    expect(game.players[0].goldOwed).toBe(1);
    expect(game.players[0].pickFrom).toBe('lore');
    expect(game.players[2].goldOwed).toBe(0);
    expect(game.log.some((e) => e.k === 'lorePick' && e.player === 0)).toBe(true);
    const take = RESOURCES.find((r) => game.bank[r] > 0)!;
    game.apply(0, { type: 'takeGold', resources: { [take]: 1 } });
    expect(game.players[0].goldOwed).toBe(0);
    expect(game.log.at(-1)!.k).toBe('pickTake');
  });

  it('waits for a person to pick what the Lore Hall pays, even on a bot’s turn', () => {
    const game = raidGame();
    game.buildings = game.buildings.map(() => null);
    game.buildings[0] = { owner: 1, type: 'stronghold' };
    game.players[1].isBot = true;
    game.current = 1;
    game.players[0].halls.lore = 3;
    produce(game, 8);
    expect(game.players[0].goldOwed).toBe(1);
    // The bot whose turn it is neither plays on nor ends its turn, and nothing is picked for the person.
    expect(game.waitingOn()).toEqual([0, 1]);
    expect(botNeedsToAct(game)).toBe(false);
    expect(botStep(game)).toBe(false);
    expect(() => game.endTurn()).toThrow('Wait for everyone to pick their resources');
    expect(game.players[0].goldOwed).toBe(1);
    // Once they have picked, the bot goes on.
    const take = RESOURCES.find((r) => game.bank[r] > 0)!;
    game.apply(0, { type: 'takeGold', resources: { [take]: 1 } });
    expect(botNeedsToAct(game)).toBe(true);
    // Someone whose turn timer runs out has a resource picked for them, and the turn can end.
    produce(game, 8);
    timeOut(game, game.waitingOn().filter((i) => !game.players[i].isBot));
    expect(game.players[0].goldOwed).toBe(0);
    expect(game.log.at(-1)!.k).toBe('pickAuto');
    game.endTurn();
    expect(game.current).toBe(2);
  });
});

describe('hall cards', () => {
  it('builds each deck from the card counts', () => {
    for (const h of HALLS) {
      const deck = hallDeck(h);
      const kinds = HALL_CARDS.filter((c) => HALL_CARD_INFO[c].hall === h);
      expect(deck).toHaveLength(kinds.reduce((n, c) => n + HALL_CARD_INFO[c].count, 0));
      expect(kinds.filter((c) => HALL_CARD_INFO[c].vp)).toHaveLength(1);
    }
    const game = raidGame();
    for (const h of HALLS) expect(game.hallDeckSize(h)).toBe(hallDeck(h).length);
  });

  it('draws on a red die of 1 to the level + 1', () => {
    expect([0, 1, 2, 3, 4, 5].map(hallDrawTop)).toEqual([0, 2, 3, 4, 5, 6]);
  });

  it('goes to everyone whose level reaches the red die, up to four in hand', () => {
    const game = raidGame();
    const [a, b, c] = game.players;
    a.halls.lore = 2;
    b.halls.lore = 1;
    c.halls.lore = 3;
    game.hallDecks.lore = ['masonry', 'scholar', 'assay', 'harvest'];
    drawHallCards(game, 'lore', 3);
    expect(a.hallCards).toEqual(['harvest']);
    expect(b.hallCards).toEqual([]);
    expect(c.hallCards).toEqual(['assay']);
    // The deck runs out before the third in turn order.
    c.hallCards = ['caravan', 'rally', 'drill', 'muster'];
    drawHallCards(game, 'lore', 2);
    expect(a.hallCards).toEqual(['harvest', 'scholar']);
    expect(b.hallCards).toEqual(['masonry']);
    expect(c.hallCards).toHaveLength(HALL.hand);
    // Only the top level draws on a 6; level 0 never draws.
    a.hallCards = [];
    b.hallCards = [];
    a.halls.watch = 5;
    b.halls.watch = 4;
    game.hallDecks.watch = ['rally', 'drill'];
    drawHallCards(game, 'watch', 6);
    expect(a.hallCards).toEqual(['drill']);
    expect(b.hallCards).toEqual([]);
    const left = game.hallDeckSize('harbor');
    expect(game.players.every((p) => p.halls.harbor === 0)).toBe(true);
    drawHallCards(game, 'harbor', 1);
    expect(game.hallDeckSize('harbor')).toBe(left);
  });

  it('says in the log who draws, or that nobody has the level yet', () => {
    const game = raidGame();
    const [a, b, c] = game.players;
    for (const p of game.players) p.hallCards = [];
    drawHallCards(game, 'harbor', 1);
    expect(game.log.at(-1)).toMatchObject({ k: 'eventHallNone', p: { hall: 'harbor', red: 1, n: 1 } });
    expect(LOG_EN.eventHallNone(game.log.at(-1)!.p!)).toContain('nobody has this hall at level 1 or higher yet');
    a.halls.harbor = 1;
    c.halls.harbor = 2;
    game.hallDecks.harbor = ['peddler', 'bazaar', 'levy'];
    drawHallCards(game, 'harbor', 2);
    const line = game.log.find((e) => e.k === 'eventHall')!;
    expect(line.p).toMatchObject({ hall: 'harbor', red: 2, n: 1, names: `${a.name}, ${c.name}` });
    expect(LOG_EN.eventHall(line.p!)).toContain(`${a.name}, ${c.name} draw a hall card`);
    expect(a.hallCards).toHaveLength(1);
    expect(b.hallCards).toEqual([]);
    expect(c.hallCards).toHaveLength(1);
  });

  it('reads the red die, not the lower one', () => {
    const game = raidGame();
    const me = game.players[0];
    me.halls.lore = 1;
    game.hallDecks.lore = ['scholar', 'assay'];
    rollEventDie(game, [1, 5], 5);
    expect(game.eventHall).toBe('lore');
    expect(me.hallCards).toEqual([]);
    rollEventDie(game, [6, 2], 5);
    expect(me.hallCards).toEqual(['assay']);
    // Ship faces draw nothing.
    rollEventDie(game, [1, 1], 0);
    expect(game.eventShip).toBe(true);
    expect(me.hallCards).toEqual(['assay']);
  });

  it('shows victory point cards at once', () => {
    const game = raidGame();
    const me = game.players[0];
    me.halls.watch = 1;
    game.hallDecks.watch = ['banner'];
    const vp = game.publicVp(0);
    drawHallCards(game, 'watch', 1);
    expect(me.hallCards).toEqual([]);
    expect(me.honors).toBe(1);
    expect(game.publicVp(0)).toBe(vp + 1);
    expect(game.log.at(-1)!.k).toBe('hallHonor');
  });

  it('tells only the drawer which card it was', () => {
    const game = raidGame();
    game.players[0].halls.harbor = 1;
    game.hallDecks.harbor = ['caravan'];
    drawHallCards(game, 'harbor', 1);
    const line = game.log.at(-1)!;
    expect(line.k).toBe('hallDraw');
    expect(line.text).not.toMatch(/Caravan/);
    expect(line.secret).toEqual({ to: [0], p: { card: 'caravan' } });
    const other = game.snapshot(1);
    expect(other.players[0].hallCards).toEqual([]);
    expect(other.players[0].hallCardCount).toBe(1);
    expect(JSON.stringify(other)).not.toMatch(/caravan/);
    expect(game.snapshot(0).players[0].hallCards).toEqual(['caravan']);
    expect(other.hallDeckCounts?.harbor).toBe(0);
    // A client built from the snapshot knows how many each player holds.
    const client = Game.fromSnapshot(JSON.parse(JSON.stringify(game.board)), JSON.parse(JSON.stringify(other)));
    expect(hallCardTotal(client.players[0])).toBe(1);
    expect(client.hallDeckSize('harbor')).toBe(0);
  });

  /** Gives player 0 a card and plays it. */
  function play(game: Game, card: HallCard, vertex?: number, params?: HallParams): void {
    game.players[0].hallCards.push(card);
    game.apply(0, { type: 'playHallCard', card, vertex, params });
  }

  it('can only be played by its holder, on their turn, after the roll', () => {
    const game = raidGame();
    expect(() => game.apply(0, { type: 'playHallCard', card: 'caravan' })).toThrow('You do not have that card');
    game.players[1].hallCards.push('caravan');
    expect(() => game.apply(1, { type: 'playHallCard', card: 'caravan' })).toThrow(GameError);
    game.phase = 'roll';
    game.hasRolled = false;
    game.players[0].hallCards.push('caravan');
    expect(() => game.apply(0, { type: 'playHallCard', card: 'caravan' })).toThrow('Hall cards are played on your turn, after the roll');
  });

  it('plays the harbor cards', () => {
    const game = raidGame();
    const me = game.players[0];
    play(game, 'caravan');
    expect(me.goods).toEqual({ cloth: 1, steel: 1, charts: 1 });
    expect(me.hallCards).toEqual([]);

    // Bazaar: the good named, from every opponent who has one.
    game.players[1].goods = { cloth: 0, steel: 3, charts: 1 };
    game.players[2].goods = { cloth: 2, steel: 0, charts: 0 };
    expect(() => play(game, 'bazaar')).toThrow('Choose a good');
    game.apply(0, { type: 'playHallCard', card: 'bazaar', params: { good: 'steel' } });
    expect(me.goods).toEqual({ cloth: 1, steel: 2, charts: 1 });
    expect(game.players[1].goods.steel).toBe(2);
    expect(game.players[2].goods.cloth).toBe(2);

    // Tribute: only players with more cards pay, and only they and the receiver see which card.
    for (const p of game.players) {
      for (const r of RESOURCES) p.hand[r] = 0;
      p.goods = emptyGoods();
    }
    me.hand.grain = 2;
    game.players[1].hand.clay = 3;
    game.players[2].hand.iron = 1;
    play(game, 'tribute');
    expect(me.hand.clay).toBe(1);
    expect(game.players[1].hand.clay).toBe(2);
    expect(game.players[2].hand.iron).toBe(1);
    const line = game.log.at(-1)!;
    expect(line.k).toBe('tribute');
    expect(line.secret).toEqual({ to: [0, 1], p: { res: 'clay' } });
    expect(line.text).not.toMatch(/Clay/);
    expect(LOG_EN.tribute({ ...line.p, ...line.secret!.p })).toMatch(/Clay/);

    // Harbor Dues: picks for each harbor, at least 1.
    play(game, 'dues');
    expect(me.goldOwed).toBe(Math.min(3, Math.max(1, game.harborCount(0))));
    expect(me.pickFrom).toBe('card');
  });

  it('plays the watch cards', () => {
    const game = raidGame();
    const me = game.players[0];
    // Muster: a free guard on a glowing corner.
    const spots = game.hallCardSpots(0, 'muster');
    expect(spots.length).toBeGreaterThan(0);
    me.hallCards.push('muster');
    expect(() => game.apply(0, { type: 'playHallCard', card: 'muster' })).toThrow('Pick one of the glowing corners');
    const hand = resCount(me.hand);
    game.apply(0, { type: 'playHallCard', card: 'muster', vertex: spots[0] });
    expect(game.guards[spots[0]]).toEqual({ owner: 0, rank: 1, active: false });
    expect(resCount(me.hand)).toBe(hand);

    // Drill: a free promotion, still capped by the Watch Hall.
    play(game, 'drill', spots[0]);
    expect(game.guards[spots[0]]!.rank).toBe(2);
    expect(game.hallCardSpots(0, 'drill')).toEqual([]);

    // Rally: readies every guard.
    const more = game.validGuardSpots(0).slice(0, 2);
    for (const v of more) game.guards[v] = { owner: 0, rank: 1, active: false };
    play(game, 'rally');
    expect([spots[0], ...more].every((v) => game.guards[v]!.active)).toBe(true);

    // Signal Fire: the fleet falls back 2 steps, not below 0.
    game.raidTrack = 5;
    play(game, 'signal');
    expect(game.raidTrack).toBe(3);
  });

  it('plays the lore cards', () => {
    const game = raidGame();
    const me = game.players[0];
    const city = cityOf(game, 0);

    // Masonry: a free wall.
    play(game, 'masonry', city);
    expect(game.palisades[city]).toBe(true);

    // Harvest: each producing tile around the city pays 1.
    const tiles = game.board.vertices[city].hexes.filter((h) => {
      const t = game.board.hexes[h].terrain;
      return h !== game.storm && t && t !== 'wasteland' && t !== 'gold';
    });
    const hand = resCount(me.hand);
    play(game, 'harvest', city);
    expect(resCount(me.hand)).toBe(hand + tiles.length);

    // Surveyors (keyed 'scholar'): two free roads, then back to the turn.
    const before = resCount(me.hand);
    const roads = me.roadsLeft;
    play(game, 'scholar');
    expect(game.phase).toBe('trailblazer');
    expect(game.freeRoads).toBe(2);
    expect(game.log.at(-1)!.k).toBe('hallPlay');
    game.apply(0, { type: 'buildRoad', edge: game.validRoadSpots(0)[0] });
    game.apply(0, { type: 'buildRoad', edge: game.validRoadSpots(0)[0] });
    expect(me.roadsLeft).toBe(roads - 2);
    expect(resCount(me.hand)).toBe(before);
    expect(game.phase).toBe('main');
    expect([...me.cards, ...me.freshCards]).toEqual([]);

    // Assay: a pick for each city.
    const owed = me.goldOwed;
    play(game, 'assay');
    expect(me.goldOwed).toBe(owed + 1);
    expect(me.pickFrom).toBe('card');
    expect(game.stats[0].hallCardsPlayed).toBe(4);
  });

  it('plays Surveyors for nothing when no road or ship can be built', () => {
    const game = raidGame();
    const me = game.players[0];
    me.roadsLeft = 0;
    me.shipsLeft = 0;
    expect(game.hallCardUseful(0, 'scholar')).toBe(false);
    play(game, 'scholar');
    expect(game.phase).toBe('main');
    expect(game.log.at(-1)!.k).toBe('hallWasted');
  });

  it('can be played for nothing, to make room in a full hand', () => {
    const game = raidGame();
    game.raidTrack = 0;
    play(game, 'signal');
    expect(game.players[0].hallCards).toEqual([]);
    expect(game.log.at(-1)!.k).toBe('hallWasted');
  });
});

describe('Knights & Raiders without development cards', () => {
  const resolveRaid = (game: Game) => (game as unknown as { resolveRaid(): void }).resolveRaid();

  it('has no deck to buy from', () => {
    const game = raidGame();
    expect(game.deckSize).toBe(0);
    Object.assign(game.players[0].hand, { fiber: 1, grain: 1, iron: 1 });
    expect(() => game.apply(0, { type: 'buyCard' })).toThrow('Knights & Raiders has no development cards');
  });

  it('draws the same first player from a seed as the game without raiders', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      expect(new Game({ players: people(4), seed, raiders: true }).current).toBe(new Game({ players: people(4), seed }).current);
    }
  });

  it('gives no point on a tie: each top defender picks a resource of their choice instead', () => {
    const game = raidGame();
    const [a, b, c] = game.players;
    // The three cities from setup make the raiders 3 strong; two rank 2 guards beat them and tie.
    expect(game.raidStrength()).toBe(3);
    game.guards[game.validGuardSpots(0)[0]] = { owner: 0, rank: 2, active: true };
    game.guards[game.validGuardSpots(1)[0]] = { owner: 1, rank: 2, active: true };
    const decks = HALLS.map((h) => game.hallDecks[h].length);
    resolveRaid(game);
    expect(game.log.filter((e) => e.k === 'defenderTie').map((e) => e.player)).toEqual([0, 1]);
    expect([a.defender, b.defender, c.defender]).toEqual([0, 0, 0]);
    expect([a.goldOwed, b.goldOwed, c.goldOwed]).toEqual([1, 1, 0]);
    expect([a.pickFrom, b.pickFrom]).toEqual(['defense', 'defense']);
    // No hall cards change hands.
    expect(HALLS.map((h) => game.hallDecks[h].length)).toEqual(decks);
    expect([a.hallCards, b.hallCards]).toEqual([[], []]);
    // Each takes the resource they want.
    const iron = a.hand.iron;
    expect(() => game.takeGold(0, { iron: 2 })).toThrow('Pick 1 resource');
    game.takeGold(0, { iron: 1 });
    expect(a.hand.iron).toBe(iron + 1);
    expect([a.goldOwed, a.pickFrom]).toEqual([0, null]);
    expect(game.log.at(-1)!.k).toBe('pickTake');
  });
});

describe('the rest of the hall cards', () => {
  function play(game: Game, card: HallCard, vertex?: number, params?: HallParams): void {
    game.players[0].hallCards.push(card);
    game.apply(0, { type: 'playHallCard', card, vertex, params });
  }
  /** Empties every hand, resources and goods. */
  function clearHands(game: Game): void {
    for (const p of game.players) {
      p.hand = emptyRes();
      p.goods = emptyGoods();
    }
  }

  it('Peddler: its tile trades 2:1, and it scores a point while you hold it', () => {
    const game = raidGame();
    const hex = game.hallCardSpots(0, 'peddler').find((h) => isResource(game.board.hexes[h].terrain))!;
    const r = game.board.hexes[hex].terrain as Resource;
    const vp = game.vp(0);
    expect(() => play(game, 'peddler')).toThrow('Pick one of the glowing tiles');
    game.apply(0, { type: 'playHallCard', card: 'peddler', params: { hexes: [hex] } });
    expect(game.peddler).toEqual({ hex, owner: 0 });
    expect(game.vp(0)).toBe(vp + 1);
    expect(game.tradeRatio(0, r)).toBe(2);
    expect(game.vpBreakdown(0).peddler).toBe(1);
    // Another player's Peddler takes it over.
    game.current = 1;
    game.players[1].hallCards.push('peddler');
    game.apply(1, { type: 'playHallCard', card: 'peddler', params: { hexes: [game.hallCardSpots(1, 'peddler')[0]] } });
    expect(game.peddler!.owner).toBe(1);
    expect(game.vp(0)).toBe(vp);
    expect(game.log.at(-1)!.text).toMatch(/leaving P1/);
  });

  it('Peddler on gold: the player picks one resource to trade 2:1', () => {
    const game = raidGame();
    const hex = game.hallCardSpots(0, 'peddler')[0];
    game.board.hexes[hex].terrain = 'gold';
    const before = Object.fromEntries(RESOURCES.map((r) => [r, game.tradeRatio(0, r)]));
    // Gold needs a resource named, and only one.
    expect(() => play(game, 'peddler', undefined, { hexes: [hex] })).toThrow('Choose a resource');
    game.apply(0, { type: 'playHallCard', card: 'peddler', params: { hexes: [hex], res: 'iron' } });
    expect(game.peddler).toEqual({ hex, owner: 0, res: 'iron' });
    expect(game.peddlerRes()).toBe('iron');
    expect(game.tradeRatio(0, 'iron')).toBe(2);
    for (const r of RESOURCES) if (r !== 'iron') expect(game.tradeRatio(0, r)).toBe(before[r]);
    expect(game.vpBreakdown(0).peddler).toBe(1);
    expect(game.log.at(-1)!.p).toMatchObject({ terrain: 'gold', res: 'iron' });
    expect(game.log.at(-1)!.text).toContain('trades Iron 2:1');
    // The choice survives a restore.
    const copy = Game.restore(game.save());
    expect(copy.peddler).toEqual({ hex, owner: 0, res: 'iron' });
    expect(copy.tradeRatio(0, 'iron')).toBe(2);
    // On a resource tile a named resource is ignored: the tile's own resource is the deal.
    const other = game.hallCardSpots(0, 'peddler').find((h) => isResource(game.board.hexes[h].terrain))!;
    const r = game.board.hexes[other].terrain as Resource;
    play(game, 'peddler', undefined, { hexes: [other], res: r === 'iron' ? 'clay' : 'iron' });
    expect(game.peddler).toEqual({ hex: other, owner: 0 });
    expect(game.peddlerRes()).toBe(r);
  });

  it('Peddler on gold: a bot names the resource it holds most of', () => {
    const game = raidGame();
    const me = game.players[0];
    me.isBot = true;
    clearHands(game);
    me.hand.grain = 3;
    for (const h of game.hallCardSpots(0, 'peddler')) game.board.hexes[h].terrain = 'gold';
    me.hallCards = ['peddler'];
    for (let i = 0; i < 20 && !game.peddler && game.current === 0; i++) if (!botStep(game)) break;
    expect(game.peddler).toMatchObject({ owner: 0, res: 'grain' });
  });

  it('Monopoly and Busy Wharf take from every opponent', () => {
    const game = raidGame();
    clearHands(game);
    const [me, a, b] = game.players;
    a.hand.iron = 3;
    b.hand.iron = 1;
    play(game, 'levy', undefined, { res: 'iron' });
    expect(me.hand.iron).toBe(3);
    expect([a.hand.iron, b.hand.iron]).toEqual([1, 0]);

    me.hand = { ...emptyRes(), clay: 2 };
    a.goods.steel = 2;
    b.goods.charts = 1;
    // Busy Wharf: the player chooses what each opponent gets; nothing of theirs goes without a choice.
    expect(() => play(game, 'wharf', undefined, { gives: [null, null, null] })).toThrow('Choose a resource to give');
    expect(() => play(game, 'wharf', undefined, { gives: [null, 'iron', null] })).toThrow('You do not have those cards');
    play(game, 'wharf', undefined, { gives: [null, 'clay', 'clay'] });
    expect(me.goods).toEqual({ cloth: 0, steel: 1, charts: 1 });
    expect([a.hand.clay, b.hand.clay, me.hand.clay]).toEqual([1, 1, 0]);
    const line = game.log.at(-1)!;
    expect(line.k).toBe('wharf');
    expect(line.secret).toEqual({ to: [0, 2], p: { res: 'clay', good: 'charts' } });
    // Only the opponent picked gets a resource; one with no goods swaps nothing.
    me.hand = { ...emptyRes(), timber: 1, fiber: 1 };
    a.goods = { cloth: 1, steel: 0, charts: 0 };
    b.goods = { cloth: 0, steel: 0, charts: 0 };
    play(game, 'wharf', undefined, { gives: [null, 'fiber', 'timber'] });
    expect(me.hand).toEqual({ ...emptyRes(), timber: 1 });
    expect(a.hand.fiber).toBe(1);
    expect(b.hand.timber).toBe(0);
    expect(me.goods.cloth).toBe(1);
  });

  it('Broker and Informer take from the player picked', () => {
    const game = raidGame();
    clearHands(game);
    const [me, a] = game.players;
    a.honors = 5;
    a.hand.timber = 2;
    a.goods.cloth = 1;
    // Only players with more points can be picked.
    expect(game.hallVictims(0, 'broker')).toEqual([1]);
    expect(() => play(game, 'broker', undefined, { player: 2 })).toThrow('Pick one of the players shown');
    game.apply(0, { type: 'playHallCard', card: 'broker', params: { player: 1 } });
    expect(resCount(me.hand) + goodsCount(me.goods)).toBe(2);
    expect(resCount(a.hand) + goodsCount(a.goods)).toBe(1);

    // Informer: the player looks through the cards (only they see them), then takes the one they want.
    a.hallCards = ['levy', 'rally'];
    play(game, 'informer', undefined, { player: 1 });
    expect(game.phase).toBe('informer');
    expect(game.snapshot(0).players[1].hallCards).toEqual(['levy', 'rally']);
    expect(game.snapshot(2).players[1].hallCards).toEqual([]);
    expect(() => game.apply(0, { type: 'endTurn' })).toThrow();
    expect(() => game.apply(0, { type: 'takeInformerCard', card: 'feast' })).toThrow('They do not have that card');
    game.apply(0, { type: 'takeInformerCard', card: 'rally' });
    expect(game.phase).toBe('main');
    expect(me.hallCards).toEqual(['rally']);
    expect(a.hallCards).toEqual(['levy']);
    expect(game.snapshot(0).players[1].hallCards).toEqual([]);
    expect(game.log.at(-1)!.secret).toEqual({ to: [0, 1], p: { took: 'rally' } });
  });

  it('Informer: the clock or a bot takes a card for the player looking', () => {
    const game = raidGame();
    const [me, a] = game.players;
    a.hallCards = ['levy', 'rally'];
    play(game, 'informer', undefined, { player: 1 });
    forceMove(game, 0);
    expect(game.current).not.toBe(0);
    expect(me.hallCards).toHaveLength(1);
    expect(a.hallCards).toHaveLength(1);

    const g2 = raidGame();
    g2.players[1].hallCards = ['levy'];
    play(g2, 'informer', undefined, { player: 1 });
    g2.players[0].isBot = true;
    expect(botStep(g2)).toBe(true);
    expect(g2.phase).toBe('main');
    expect(g2.players[0].hallCards).toEqual(['levy']);
  });

  it('Convoy makes one card 2:1 until the turn ends', () => {
    const game = raidGame();
    play(game, 'convoy', undefined, { trade: 'charts' });
    expect(game.tradeRatio(0, 'charts')).toBe(2);
    expect(game.convoy).toEqual({ pid: 0, card: 'charts' });
    game.apply(0, { type: 'endTurn' });
    expect(game.convoy).toBeNull();
    expect(game.tradeRatio(0, 'charts')).toBe(4);
  });

  it('Stormcaller robs everyone beside the Storm', () => {
    const game = raidGame();
    game.raids = 1; // the Robber spares everyone until the first raid
    clearHands(game);
    const owners = (h: number) => new Set(game.board.hexes[h].vertices.flatMap((v) => (game.buildings[v] ? [game.buildings[v]!.owner] : [])));
    const hex = game.stormSpots().find((h) => [...owners(h)].some((o) => o !== 0))!;
    const victims = [...owners(hex)].filter((o) => o !== 0);
    for (const o of game.players.slice(1)) o.hand.grain = 2;
    play(game, 'stormcaller');
    expect(game.phase).toBe('storm');
    game.apply(0, { type: 'moveStorm', hex });
    expect(game.phase).toBe('main');
    for (const o of game.players.slice(1)) expect(o.hand.grain).toBe(victims.includes(o.id) ? 1 : 2);
    expect(game.players[0].hand.grain).toBe(victims.length);
  });

  it('Turncoat takes a rival knight; Ambush drives one off', () => {
    const game = raidGame();
    const foe = game.validGuardSpots(1)[0];
    game.guards[foe] = { owner: 1, rank: 2, active: true };
    game.players[1].guardsLeft--;
    const mine = game.turncoatSpots(0, foe);
    expect(mine.length).toBeGreaterThan(0);
    expect(() => play(game, 'turncoat', foe)).toThrow('Pick a corner for your new knight');
    game.apply(0, { type: 'playHallCard', card: 'turncoat', vertex: foe, params: { vertex2: mine[0] } });
    expect(game.guards[foe]).toBeNull();
    expect(game.guards[mine[0]]).toEqual({ owner: 0, rank: 2, active: true });
    expect(game.players[1].guardsLeft).toBe(6);

    const near = game.validGuardSpots(0)[0];
    game.guards[near] = { owner: 2, rank: 1, active: false };
    game.players[2].guardsLeft--;
    expect(game.hallCardSpots(0, 'ambush')).toEqual([near]);
    play(game, 'ambush', near);
    expect(game.guards[near]).toBeNull();
    const fled = game.guards.findIndex((g) => g?.owner === 2);
    if (fled >= 0) expect(game.guards[fled]).toEqual({ owner: 2, rank: 1, active: false });
    else expect(game.players[2].guardsLeft).toBe(6);
  });

  it('Envoy removes an open road, and lets you build your own again', () => {
    const game = raidGame();
    const theirs = game.openRoads().find((e) => game.roads[e] === 1)!;
    const left = game.players[1].roadsLeft;
    play(game, 'envoy', undefined, { edge: theirs });
    expect(game.roads[theirs]).toBeNull();
    expect(game.players[1].roadsLeft).toBe(left + 1);
    const mine = game.openRoads().find((e) => game.roads[e] === 0)!;
    play(game, 'envoy', undefined, { edge: mine });
    expect(game.roads[mine]).toBeNull();
    expect(game.phase).toBe('trailblazer');
    expect(game.freeRoads).toBe(1);
    expect(game.freeRoadsBy).toBe('envoy');
  });

  it('Envoy leaves a road whose open end has a knight of its owner', () => {
    const game = raidGame();
    const { edges, vertices } = game.board;
    const e = game.openRoads().find((x) => game.roads[x] === 1)!;
    const end = [edges[e].a, edges[e].b].find(
      (v) => game.buildings[v]?.owner !== 1 && !vertices[v].edges.some((x) => x !== e && (game.roads[x] === 1 || game.ships[x] === 1)),
    )!;
    game.guards[end] = { owner: 1, rank: 1, active: false };
    expect(game.openRoads()).not.toContain(e);
    expect(() => play(game, 'envoy', undefined, { edge: e })).toThrow();
    // Someone else's guard there does not close it.
    game.guards[end] = { owner: 2, rank: 1, active: false };
    expect(game.openRoads()).toContain(e);
  });

  it('Unrest makes players level or ahead discard half their cards, goods too, then the turn goes on', () => {
    const game = raidGame();
    clearHands(game);
    const [, a, b] = game.players;
    a.hand.grain = 5;
    a.goods.cloth = 1;
    b.hand.grain = 1;
    play(game, 'unrest');
    expect(game.phase).toBe('discard');
    expect(game.pendingDiscard).toEqual([0, 3, 0]);
    game.apply(1, { type: 'discard', resources: { grain: 2 }, goods: { cloth: 1 } });
    expect(game.phase).toBe('main');
    expect(a.goods.cloth).toBe(0);
    expect(game.log.at(-1)!.text).toMatch(/unrest/);
  });

  it('Feast brings 2 cards from each player ahead on points', () => {
    const game = raidGame();
    clearHands(game);
    const [me, a, b] = game.players;
    a.honors = 2;
    a.hand.iron = 3;
    a.goods.steel = 1;
    b.hand.iron = 4;
    play(game, 'feast');
    expect(me.hand.iron).toBe(2);
    expect(a.hand.iron).toBe(1);
    expect(b.hand.iron).toBe(4);
  });

  it('Alchemist sets the dice before the roll', () => {
    const game = raidGame();
    game.phase = 'roll';
    game.hasRolled = false;
    expect(game.mayPlayHallCard(0, 'omen')).toBe(true);
    expect(game.mayPlayHallCard(0, 'caravan')).toBe(false);
    play(game, 'omen', undefined, { dice: [4, 5] });
    expect(game.dice).toEqual([4, 5]);
    expect(game.hasRolled).toBe(true);
    expect(game.phase).toBe('main');
  });

  it('Scaffold raises a hall for a good less; Blueprints make a cheap city', () => {
    const game = raidGame();
    const me = game.players[0];
    me.goods = { ...emptyGoods(), cloth: 1 };
    me.halls.harbor = 1;
    expect(game.canRaiseHall(0, 'harbor')).toBe(false);
    play(game, 'scaffold', undefined, { hall: 'harbor' });
    expect(me.halls.harbor).toBe(2);
    expect(me.goods.cloth).toBe(0);

    const outpost = game.buildings.findIndex((b) => b?.owner === 0 && b.type === 'outpost');
    me.hand = { ...emptyRes(), iron: 2, grain: 1 };
    play(game, 'blueprints', outpost);
    expect(game.buildings[outpost]).toEqual({ owner: 0, type: 'stronghold' });
    expect(resCount(me.hand)).toBe(0);
  });

  it('Tinkerer swaps two numbers, and players online see it', () => {
    const game = raidGame();
    const spots = game.tinkerSpots();
    const a = spots[0];
    const b = spots.find((h) => game.board.hexes[h].number !== game.board.hexes[a].number)!;
    const [na, nb] = [game.board.hexes[a].number, game.board.hexes[b].number];
    expect([2, 12, 6, 8]).not.toContain(na);
    const board = structuredClone(game.board);
    play(game, 'tinkerer', undefined, { hexes: [a, b] });
    expect([game.board.hexes[a].number, game.board.hexes[b].number]).toEqual([nb, na]);
    const copy = Game.fromSnapshot(board, game.snapshot(1));
    expect([copy.board.hexes[a].number, copy.board.hexes[b].number]).toEqual([nb, na]);
  });

  it('Canals and Deep Shafts pay 2 for each field or ridge beside your buildings; Forge promotes 2 knights', () => {
    const game = raidGame();
    const me = game.players[0];
    const fields = game.board.hexes.filter((h) => h.terrain === 'grain' && h.vertices.some((v) => game.buildings[v]?.owner === 0)).length;
    const grain = me.hand.grain;
    play(game, 'canals');
    expect(me.hand.grain).toBe(grain + Math.min(2 * fields, 99));

    const [x, y] = game.validGuardSpots(0);
    game.guards[x] = { owner: 0, rank: 1, active: true };
    game.guards[y] = { owner: 0, rank: 1, active: false };
    play(game, 'forge');
    expect([game.guards[x]!.rank, game.guards[y]!.rank]).toEqual([2, 2]);
  });
});

describe('goods in hand', () => {
  it('count toward a 7, and can be discarded', () => {
    const game = raidGame();
    game.raids = 1; // before the first raid a 7 is rolled again
    for (const p of game.players) {
      p.hand = emptyRes();
      p.goods = emptyGoods();
    }
    const me = game.players[0];
    me.hand.grain = 5;
    me.goods.cloth = 4;
    game.phase = 'roll';
    game.hasRolled = false;
    game.roll([3, 4]);
    expect(game.phase).toBe('discard');
    expect(game.pendingDiscard[0]).toBe(4);
    expect(() => game.apply(0, { type: 'discard', resources: { grain: 1 }, goods: { cloth: 4 } })).toThrow('Discard exactly 4 cards');
    game.apply(0, { type: 'discard', resources: { grain: 1 }, goods: { cloth: 3 } });
    expect(me.goods.cloth).toBe(1);
    expect(game.phase).toBe('storm');
  });

  it('can be stolen, and stay hidden from the other players', () => {
    const game = raidGame();
    game.raids = 1; // the Robber spares everyone until the first raid
    for (const p of game.players) {
      p.hand = emptyRes();
      p.goods = emptyGoods();
    }
    game.players[1].goods.steel = 1;
    const owners = (h: number) => game.board.hexes[h].vertices.flatMap((v) => (game.buildings[v] ? [game.buildings[v]!.owner] : []));
    const hex = game.stormSpots().find((h) => owners(h).includes(1) && !owners(h).includes(2))!;
    game.phase = 'storm';
    game.apply(0, { type: 'moveStorm', hex });
    expect(game.players[0].goods.steel).toBe(1);
    expect(game.log.at(-1)!.secret).toEqual({ to: [0, 1], p: { good: 'steel' } });
    const seen = game.snapshot(2).players[0];
    expect(seen.goods).toEqual(emptyGoods());
    expect(seen.handCount).toBe(1);
    expect(game.snapshot(0).players[0].goods.steel).toBe(1);
  });
});

describe('Knights & Raiders bot games', () => {
  it('raise halls, draw and play hall cards, and lose no resource or good along the way', () => {
    let raised = 0;
    let played = 0;
    for (const seed of [11, 12, 13]) {
      const game = new Game({ players: bots(4), seed, raiders: true, targetVp: 13 });
      const total = () => resCount(game.bank) + game.players.reduce((s, p) => s + resCount(p.hand), 0);
      const start = total();
      for (let i = 0; i < 40000 && game.phase !== 'over'; i++) expect(botStep(game)).toBe(true);
      expect(game.phase).toBe('over');
      expect(total()).toBe(start);
      raised += game.log.filter((e) => e.k === 'raiseHall').length;
      played += game.log.filter((e) => e.k?.startsWith('hall') && e.k !== 'hallDraw' && e.k !== 'hallHonor').length;
      for (const e of game.log) expect(LOG_EN[e.k!](e.p ?? {})).toBe(e.text);
      for (const p of game.players) expect(p.hallCards.length).toBeLessThanOrEqual(HALL.hand);
      // Hall cards take the place of development cards.
      expect(game.log.some((e) => e.k === 'buyCard')).toBe(false);
      for (const p of game.players) expect([...p.cards, ...p.freshCards]).toEqual([]);
    }
    expect(raised).toBeGreaterThan(0);
    expect(played).toBeGreaterThan(0);
  });
});

describe('a full hand of hall cards', () => {
  it('takes the new card and gives one up of the player’s choice, while the turn waits', () => {
    const game = raidGame();
    const a = game.players[0];
    a.halls.lore = 3;
    a.hallCards = ['caravan', 'rally', 'drill', 'muster'];
    game.hallDecks.lore = ['assay', 'scholar'];
    drawHallCards(game, 'lore', 3);
    expect(a.hallCards).toEqual(['caravan', 'rally', 'drill', 'muster', 'scholar']);
    expect(a.hallDrop).toBe(1);
    expect(game.log.some((e) => e.k === 'hallFull' && e.player === 0)).toBe(true);
    // The turn waits for the choice.
    expect(game.waitingOn()).toContain(0);
    expect(() => game.endTurn()).toThrow('Wait for everyone to give up their extra hall cards');
    expect(() => game.apply(0, { type: 'dropHallCard', card: 'omen' })).toThrow('You do not have that card');
    game.apply(0, { type: 'dropHallCard', card: 'rally' });
    expect(a.hallCards).toEqual(['caravan', 'drill', 'muster', 'scholar']);
    expect(a.hallDrop).toBe(0);
    // It goes back under its deck, and only its owner sees which card it was.
    expect(game.hallDecks[HALL_CARD_INFO.rally.hall][0]).toBe('rally');
    const line = game.log.at(-1)!;
    expect(line.k).toBe('hallDrop');
    expect(game.snapshot(1).log.at(-1)!.p).not.toHaveProperty('card');
    expect(() => game.apply(0, { type: 'dropHallCard', card: 'drill' })).toThrow('Your hand of hall cards is not full');
    game.endTurn();
  });

  it('lets a player give a card up on someone else’s turn', () => {
    const game = raidGame();
    const b = game.players[1];
    expect(game.current).toBe(0);
    b.halls.lore = 3;
    b.hallCards = ['caravan', 'rally', 'drill', 'muster'];
    game.hallDecks.lore = ['assay', 'scholar'];
    drawHallCards(game, 'lore', 3);
    expect(b.hallDrop).toBe(1);
    game.apply(1, { type: 'dropHallCard', card: 'drill' });
    expect(b.hallDrop).toBe(0);
    expect(b.hallCards).toEqual(['caravan', 'rally', 'muster', 'scholar']);
    // One card was owed, so a second one stays.
    expect(() => game.apply(1, { type: 'dropHallCard', card: 'rally' })).toThrow('Your hand of hall cards is not full');
  });

  it('has a bot give a card up at once, and a person out of time give up the new one', () => {
    const game = raidGame();
    const [a, b] = game.players;
    b.isBot = true;
    a.halls.lore = 3;
    b.halls.lore = 3;
    a.hallCards = ['caravan', 'rally', 'drill', 'muster'];
    b.hallCards = ['caravan', 'rally', 'drill', 'muster'];
    game.hallDecks.lore = ['assay', 'scholar'];
    drawHallCards(game, 'lore', 3);
    expect([a.hallDrop, b.hallDrop]).toEqual([1, 1]);
    expect(botNeedsToAct(game)).toBe(true);
    expect(botStep(game)).toBe(true);
    expect(b.hallDrop).toBe(0);
    expect(b.hallCards).toHaveLength(HALL.hand);
    timeOut(game, [0]);
    expect(a.hallDrop).toBe(0);
    expect(a.hallCards).toEqual(['caravan', 'rally', 'drill', 'muster']);
  });
});

describe('a card played before the roll, in Rush mode', () => {
  it('lets any card be played before the roll, then hands the turn back to the roll', () => {
    const game = raidGame();
    game.phase = 'roll';
    game.hasRolled = false;
    game.players[0].hallCards = ['scholar'];
    expect(game.mayPlayHallCard(0, 'scholar')).toBe(false);
    game.rules.rushMode = true;
    expect(game.mayPlayHallCard(0, 'scholar')).toBe(true);
    // Surveyors: two free roads, then back to the roll.
    game.apply(0, { type: 'playHallCard', card: 'scholar' });
    expect(game.phase).toBe('trailblazer');
    while ((game.phase as string) === 'trailblazer') game.apply(0, { type: 'buildRoad', edge: game.validRoadSpots(0)[0] });
    expect(game.phase).toBe('roll');
    expect(game.hasRolled).toBe(false);
  });

  it('lets most cards be played on other players’ turns', () => {
    const game = raidGame();
    const b = game.players[1];
    b.hallCards = ['caravan', 'scholar'];
    expect(game.mayPlayHallCard(1, 'caravan')).toBe(false);
    expect(() => game.apply(1, { type: 'playHallCard', card: 'caravan' })).toThrow('Wait for your turn');
    game.rules.rushMode = true;
    const before = { ...b.goods };
    game.apply(1, { type: 'playHallCard', card: 'caravan' });
    expect(b.goods).toEqual({ cloth: before.cloth + 1, steel: before.steel + 1, charts: before.charts + 1 });
    expect(b.hallCards).toEqual(['scholar']);
    expect(game.current).toBe(0);
    // A card that hands the game a step of its own (here free roads) can be played too.
    expect(game.mayPlayHallCard(1, 'scholar')).toBe(true);
  });

  it('holds back the dice that would roll by themselves, so it can be played first', () => {
    const game = raidGame();
    game.rules.rushMode = true;
    game.players[1].hallCards = ['omen'];
    game.endTurn();
    expect(game.current).toBe(1);
    expect(game.phase).toBe('roll');
    expect(game.mayPlayHallCard(1, 'omen')).toBe(true);
    game.apply(1, { type: 'playHallCard', card: 'omen', params: { dice: [2, 3] } });
    expect(game.dice).toEqual([2, 3]);
    // Without one, the next player's dice roll by themselves.
    while (game.phase !== 'main') forceMove(game, game.current);
    game.endTurn();
    expect(game.current).toBe(2);
    expect(game.hasRolled).toBe(true);
  });
});

describe('every hall card on other players’ turns, in Rush mode', () => {
  /** A Rush game on player 0's turn, before (`rolled` false) or after the roll. */
  function rushGame(rolled: boolean): Game {
    const game = raidGame();
    game.rules.rushMode = true;
    game.phase = rolled ? 'main' : 'roll';
    game.hasRolled = rolled;
    return game;
  }
  const give = (game: Game, pid: number, card: HallCard) => game.players[pid].hallCards.push(card);

  it('lets any card be played during another player’s roll, and all but the Omen after it', () => {
    for (const rolled of [false, true]) {
      const game = rushGame(rolled);
      for (const card of HALL_CARDS) expect([card, game.mayPlayHallCard(1, card)]).toEqual([card, rolled ? !HALL_CARD_INFO[card].beforeRoll : true]);
    }
    // Without Rush mode, nothing changes: only on your own turn.
    const plain = raidGame();
    plain.phase = 'roll';
    plain.hasRolled = false;
    for (const card of HALL_CARDS) expect(plain.mayPlayHallCard(1, card)).toBe(false);
  });

  it('Surveyors: the player who played it places the free roads, then the roll goes on', () => {
    const game = rushGame(false);
    give(game, 1, 'scholar');
    const left = game.players[1].roadsLeft;
    const hand = { ...game.players[1].hand };
    game.apply(1, { type: 'playHallCard', card: 'scholar' });
    expect(game.phase).toBe('trailblazer');
    expect(game.mover).toBe(1);
    expect(game.waitingOn()).toEqual([1]);
    // Only they take the free roads; the turn's player cannot end it meanwhile.
    expect(game.snapshot(0).stepBy).toBe(1);
    expect(() => game.apply(0, { type: 'endTurn' })).toThrow('Wait for the free roads to be placed');
    expect(() => game.apply(0, { type: 'endFreeRoads' })).toThrow('Wait for your turn');
    while ((game.phase as string) === 'trailblazer') game.apply(1, { type: 'buildRoad', edge: game.validRoadSpots(1)[0] });
    expect(game.players[1].roadsLeft).toBe(left - 2);
    expect(game.players[1].hand).toEqual(hand);
    expect(game.phase).toBe('roll');
    expect(game.mover).toBe(0);
    expect(game.current).toBe(0);
    game.apply(0, { type: 'roll' });
    expect(game.hasRolled).toBe(true);
  });

  it('free roads can be stopped early, by hand, by the clock or by a bot, without ending the turn', () => {
    const game = rushGame(true);
    give(game, 1, 'scholar');
    game.apply(1, { type: 'playHallCard', card: 'scholar' });
    game.apply(1, { type: 'endFreeRoads' });
    expect(game.phase).toBe('main');
    expect(game.current).toBe(0);

    const timed = rushGame(true);
    give(timed, 2, 'scholar');
    timed.apply(2, { type: 'playHallCard', card: 'scholar' });
    timeOut(timed, timed.waitingOn());
    expect(timed.phase).toBe('main');
    expect(timed.current).toBe(0);
    expect(timed.turn).toBe(game.turn);

    // A player taken over by a bot: the bot finishes their roads, and the turn's player waits for it.
    const away = rushGame(true);
    away.players[0].isBot = true;
    give(away, 1, 'scholar');
    away.apply(1, { type: 'playHallCard', card: 'scholar' });
    away.players[1].isBot = true;
    expect(botNeedsToAct(away)).toBe(true);
    for (let i = 0; i < 5 && away.phase === 'trailblazer'; i++) botStep(away);
    expect(away.phase).toBe('main');
    expect(away.current).toBe(0);
  });

  it('Envoy taking back your own road: you rebuild it on their turn', () => {
    const game = rushGame(true);
    const mine = game.openRoads().find((e) => game.roads[e] === 1)!;
    give(game, 1, 'envoy');
    game.apply(1, { type: 'playHallCard', card: 'envoy', params: { edge: mine } });
    expect(game.phase).toBe('trailblazer');
    expect(game.mover).toBe(1);
    game.apply(1, { type: 'buildRoad', edge: game.validRoadSpots(1)[0] });
    expect(game.phase).toBe('main');
    expect(game.current).toBe(0);
  });

  it('Stormcaller: the player who played it moves the Robber and robs, then the roll goes on', () => {
    const game = rushGame(false);
    game.raids = 1; // the Robber spares everyone until the first raid
    for (const p of game.players) {
      p.hand = emptyRes();
      p.goods = emptyGoods();
    }
    const owners = (h: number) => new Set(game.board.hexes[h].vertices.flatMap((v) => (game.buildings[v] ? [game.buildings[v]!.owner] : [])));
    const hex = game.stormSpots().find((h) => owners(h).has(0) && !owners(h).has(1))!;
    game.players[0].hand.grain = 2;
    give(game, 1, 'stormcaller');
    game.apply(1, { type: 'playHallCard', card: 'stormcaller' });
    expect(game.phase).toBe('storm');
    expect(game.mover).toBe(1);
    expect(() => game.apply(0, { type: 'moveStorm', hex })).toThrow('Wait for your turn');
    game.apply(1, { type: 'moveStorm', hex });
    expect(game.players[0].hand.grain).toBe(1);
    expect(game.players[1].hand.grain).toBe(1);
    expect(game.phase).toBe('roll');
    expect(game.mover).toBe(0);
  });

  it('Informer: the player who played it looks and takes the card', () => {
    const game = rushGame(true);
    game.players[2].hallCards = ['levy', 'rally'];
    give(game, 1, 'informer');
    game.apply(1, { type: 'playHallCard', card: 'informer', params: { player: 2 } });
    expect(game.phase).toBe('informer');
    expect(game.snapshot(1).players[2].hallCards).toEqual(['levy', 'rally']);
    expect(game.snapshot(0).players[2].hallCards).toEqual([]);
    expect(() => game.apply(0, { type: 'takeInformerCard', card: 'levy' })).toThrow('Wait for your turn');
    game.apply(1, { type: 'takeInformerCard', card: 'rally' });
    expect(game.players[1].hallCards).toEqual(['rally']);
    expect(game.players[2].hallCards).toEqual(['levy']);
    expect(game.phase).toBe('main');
    expect(game.mover).toBe(0);
  });

  it('Unrest: the others discard, then the roll goes on', () => {
    const game = rushGame(false);
    for (const p of game.players) {
      p.hand = emptyRes();
      p.goods = emptyGoods();
      p.hand.grain = 4;
    }
    give(game, 1, 'unrest');
    game.apply(1, { type: 'playHallCard', card: 'unrest' });
    const hit = game.pendingDiscard.flatMap((n, i) => (n > 0 ? [i] : []));
    expect(hit).not.toContain(1);
    expect(hit.length).toBeGreaterThan(0);
    for (const i of hit) game.apply(i, { type: 'discard', resources: { grain: game.pendingDiscard[i] } });
    expect(game.phase).toBe('roll');
  });

  it('Omen: sets the dice of another player’s roll', () => {
    const game = rushGame(false);
    give(game, 1, 'omen');
    game.apply(1, { type: 'playHallCard', card: 'omen', params: { dice: [4, 5] } });
    expect(game.dice).toEqual([4, 5]);
    expect(game.hasRolled).toBe(true);
    expect(game.current).toBe(0);
    give(game, 2, 'omen');
    expect(() => game.apply(2, { type: 'playHallCard', card: 'omen', params: { dice: [1, 1] } })).toThrow('This card is played before a roll');
  });

  it('a card with a step of its own waits while another step is under way, and the step survives a save', () => {
    const game = rushGame(true);
    give(game, 1, 'scholar');
    give(game, 2, 'scholar');
    give(game, 2, 'caravan');
    game.apply(1, { type: 'playHallCard', card: 'scholar' });
    expect(game.mayPlayHallCard(2, 'scholar')).toBe(false);
    expect(() => game.apply(2, { type: 'playHallCard', card: 'scholar' })).toThrow('Wait for the step under way to finish');
    // Cards without a step of their own still go at once.
    expect(game.mayPlayHallCard(2, 'caravan')).toBe(true);
    const back = Game.restore(game.save());
    expect(back.stepBy).toBe(1);
    expect(back.mover).toBe(1);
  });
});

describe('sevens before the first raid', () => {
  it('are rolled again: no Robber, no discards', () => {
    const game = raidGame();
    expect(game.raids).toBe(0);
    for (const p of game.players) p.hand.grain = 12;
    game.phase = 'roll';
    game.hasRolled = false;
    const d = game.roll([3, 4]);
    expect(d[0] + d[1]).not.toBe(7);
    expect(game.pendingDiscard.every((n) => n === 0)).toBe(true);
    expect(['main', 'over']).toContain(game.phase);
    expect(game.log.some((l) => l.k === 'reroll7')).toBe(true);
  });

  it('never come up in many rolls, and the Alchemist cannot set one', () => {
    const game = raidGame();
    for (let i = 0; i < 300 && game.raids === 0; i++) {
      game.phase = 'roll';
      game.hasRolled = false;
      const before = game.raids;
      const d = game.roll();
      if (before === 0) expect(d[0] + d[1]).not.toBe(7);
    }
    const g2 = raidGame();
    g2.phase = 'roll';
    g2.hasRolled = false;
    g2.players[g2.current].hallCards.push('omen');
    expect(() => g2.apply(g2.current, { type: 'playHallCard', card: 'omen', params: { dice: [3, 4] } })).toThrow('No 7 until the raiders first attack');
  });

  it('bring the Robber once the raiders have attacked', () => {
    const game = raidGame();
    game.raids = 1;
    game.phase = 'roll';
    game.hasRolled = false;
    game.roll([3, 4]);
    expect(['storm', 'discard']).toContain(game.phase);
  });
});
