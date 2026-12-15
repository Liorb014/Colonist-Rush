import { assembleBoard, paysOn, tokenLabel, type FogTile } from './board';
import { describeRes, logTextEn } from './log-text';
import { buildMap, customProblems, customSpec, effectiveSize } from './maps';
import { makeRng, randInt, rngPosition, shuffle, type Rng } from './rng';
import { cleanHand, cleanShake, diceThrown, EVENT_DIE, throwDice } from './dice3d';
import {
  CARD_INFO,
  CARD_TYPES,
  type DiceThrow,
  type HandThrow,
  COSTS,
  DEFAULT_RULES,
  GOODS,
  GOOD_FROM,
  GOOD_INFO,
  GUARD_KINDS,
  HALL,
  HALLS,
  HALL_CARDS,
  HALL_CARD_INFO,
  HALL_INFO,
  RAID,
  RESOURCES,
  RESOURCE_INFO,
  TWO_TWELVE,
  cleanRules,
  emptyGoods,
  emptyHalls,
  emptyRes,
  emptyStats,
  guardLimit,
  hallDrawTop,
  isBotLevel,
  isResource,
  type Action,
  type Board,
  type BuildKind,
  type Building,
  type CardParams,
  type CardType,
  type DevDeck,
  type FogReveal,
  type GameOptions,
  type GameRules,
  type Good,
  type GoodsMap,
  type Guard,
  type Hall,
  type HallCard,
  type HallParams,
  type LogEntry,
  type LogKind,
  type LogParams,
  type NumberToken,
  type Peddler,
  type Phase,
  type PickFrom,
  type Player,
  type PlayerStats,
  type Resource,
  type ResourceMap,
  type Snapshot,
  type TradeCard,
  type TradeMap,
  type TradeOffer,
  TRADE_CARDS,
  emptyDeal,
} from './types';

export { describeRes };

export const LONGEST_ROAD_MIN = 5;
export const WARDEN_MIN = 3;
/** Under the Nice Robber rule, players with this many public VP or fewer are left alone by the Storm. */
export const GENTLE_STORM_VP = 2;
/** How many recent log entries a snapshot carries. */
const LOG_SYNC = 120;
/** Balanced dice reshuffle when this few outcomes are left, so the last rolls of a deck stay unpredictable. */
const DICE_RESHUFFLE_AT = 5;

/** What a Blueprints hall card turns a settlement into a city for. */
export const BLUEPRINT_COST: Partial<ResourceMap> = { iron: 2, grain: 1 };

/** Number tokens a Tinkerer hall card may not move. */
const FIXED_NUMBERS: readonly NumberToken[] = [2, 12, 6, 8, TWO_TWELVE];

/** Cards of each resource in the bank at the start, unless the host sets it. */
export function bankSize(players: number, targetVp: number): number {
  return 19 + (players > 4 ? 5 : 0) + (targetVp > 15 ? 5 : 0);
}

/** The usual development deck for this many players and this target, by card. */
export function deckCounts(players: number, targetVp: number): DevDeck {
  const counts = {} as DevDeck;
  for (const c of CARD_TYPES) counts[c] = 0;
  for (const c of buildDeck(players, targetVp)) counts[c]++;
  return counts;
}

function buildDeck(players: number, targetVp: number): CardType[] {
  const big = players > 4;
  const set: CardType[] = [
    ...Array<CardType>(big ? 20 : 14).fill('scout'),
    ...Array<CardType>(big ? 3 : 2).fill('windfall'),
    ...Array<CardType>(big ? 3 : 2).fill('trailblazer'),
    ...Array<CardType>(big ? 3 : 2).fill('embargo'),
    ...Array<CardType>(5).fill('landmark'),
  ];
  return targetVp > 15 ? [...set, ...set] : set;
}

export class GameError extends Error {}

/** A whole game, hidden parts included, as `Game.save` writes it and `Game.restore` reads it back. */
export interface GameSave {
  /** Every field of the game except the few kept below in another form. */
  state: Record<string, unknown>;
  /** What lies under each unexplored fog tile. */
  fog: Array<[number, FogTile]>;
  /** How far the random numbers have got, so dice and draws carry on as they would have. */
  rng: number | null;
}

/** What anyone may do at any time in Rush mode (each action still checks the details). */
const RUSH_ACTIONS = new Set<Action['type']>([
  'buildRoad',
  'buildShip',
  'buildOutpost',
  'buildStronghold',
  'buyCard',
  'bankTrade',
  'offerTrade',
  'confirmTrade',
  'cancelTrade',
  'playCard',
  'recruitGuard',
  'promoteGuard',
  'activateGuard',
  'buildPalisade',
  'raiseHall',
  'playHallCard',
  'chaseStorm',
]);

/**
 * Hall cards that hand the game a step of its own (the Robber, free roads, a rival's cards to choose from,
 * discards) or set the dice. In Rush mode anyone may play them on anyone's turn, before or after its roll,
 * once any step under way is over; the one who played them takes that step (see stepBy).
 */
const STEP_HALL_CARDS: ReadonlySet<HallCard> = new Set<HallCard>(['stormcaller', 'envoy', 'unrest', 'informer', 'scholar', 'omen']);

/** Development cards a Rush-mode player may play outside their own turn. */
const OFF_TURN_CARDS = new Set<CardType>(['windfall', 'embargo']);

function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new GameError(msg);
}

export const resCount = (m: Partial<ResourceMap>) => RESOURCES.reduce((s, r) => s + (m[r] ?? 0), 0);

/** Cards a player holds, resources and goods together, even when they are hidden from this viewer. */
export const handSize = (p: Player) => p.handCount ?? resCount(p.hand) + goodsCount(p.goods);

/** Development cards a player holds, even when the cards themselves are hidden from this viewer. */
export const cardTotal = (p: Player) => p.cardCount ?? p.cards.length + p.freshCards.length;

/** Landmark cards a player holds (hidden VP), as far as this viewer can see. */
export const landmarks = (p: Player) => [...p.cards, ...p.freshCards].filter((c) => c === 'landmark').length;

export const goodsCount = (m: Partial<GoodsMap>) => GOODS.reduce((s, g) => s + (m[g] ?? 0), 0);

export const isGood = (x: unknown): x is Good => typeof x === 'string' && (GOODS as readonly string[]).includes(x);

/** Hall cards a player holds, even when the cards themselves are hidden from this viewer. */
export const hallCardTotal = (p: Player) => p.hallCardCount ?? p.hallCards.length;

/** A hall deck: each card as many times as its count, in a fixed order (shuffle it before use). */
export function hallDeck(hall: Hall): HallCard[] {
  return HALL_CARDS.filter((c) => HALL_CARD_INFO[c].hall === hall).flatMap((c) => Array<HallCard>(HALL_CARD_INFO[c].count).fill(c));
}

const noCrowns = (): Record<Hall, number | null> => ({ harbor: null, watch: null, lore: null });

/** Turns an explored fog tile into what was under it. */
function revealOnBoard(board: Board, r: FogReveal): void {
  const h = board.hexes[r.hex];
  if (!h || h.kind !== 'fog') return;
  h.kind = r.terrain ? 'land' : 'sea';
  h.terrain = r.terrain;
  h.number = r.number;
}

// ------------------------------------------------- validating untrusted input

const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

function indexArg(n: unknown, length: number, what: string): number {
  check(isInt(n) && n >= 0 && n < length, `Unknown ${what}`);
  return n;
}

function resArg(r: unknown): Resource {
  check(typeof r === 'string' && (RESOURCES as readonly string[]).includes(r), 'Unknown resource');
  return r as Resource;
}

function cardArg(c: unknown): CardType {
  check(typeof c === 'string' && Object.hasOwn(CARD_INFO, c), 'Unknown card');
  return c as CardType;
}

/** A side of a deal sent by a client: whole numbers from 0 to 99 for each resource and good. */
function dealArg(m: unknown): TradeMap {
  const out = emptyDeal();
  if (!m || typeof m !== 'object') return out;
  for (const x of TRADE_CARDS) {
    const v = (m as Record<string, unknown>)[x];
    if (v === undefined) continue;
    check(isInt(v) && v >= 0 && v <= 99, 'Bad resource amount');
    out[x] = v;
  }
  return out;
}

/** How many cards one side of a deal holds, goods included. */
export const dealCount = (m: Partial<TradeMap>) => TRADE_CARDS.reduce((s, x) => s + (m[x] ?? 0), 0);

/** How many of a resource or good a player holds. */
const held = (p: Player, x: TradeCard) => (isGood(x) ? p.goods[x] : p.hand[x]);

function resMapArg(m: unknown): ResourceMap {
  const out = emptyRes();
  if (!m || typeof m !== 'object') return out;
  for (const r of RESOURCES) {
    const v = (m as Record<string, unknown>)[r];
    if (v === undefined) continue;
    check(isInt(v) && v >= 0 && v <= 99, 'Bad resource amount');
    out[r] = v;
  }
  return out;
}

function hallArg(h: unknown): Hall {
  check(typeof h === 'string' && (HALLS as readonly string[]).includes(h), 'Unknown hall');
  return h as Hall;
}

function hallCardArg(c: unknown): HallCard {
  check(typeof c === 'string' && Object.hasOwn(HALL_CARD_INFO, c), 'Unknown card');
  return c as HallCard;
}

function paramsArg(p: unknown): CardParams {
  if (!p || typeof p !== 'object') return {};
  const o = p as { resources?: unknown; resource?: unknown };
  const out: CardParams = {};
  if (o.resources !== undefined) {
    check(Array.isArray(o.resources) && o.resources.length === 2, 'Choose two resources');
    out.resources = [resArg(o.resources[0]), resArg(o.resources[1])];
  }
  if (o.resource !== undefined) out.resource = resArg(o.resource);
  return out;
}

function goodsMapArg(m: unknown): GoodsMap {
  const out = emptyGoods();
  if (!m || typeof m !== 'object') return out;
  for (const g of GOODS) {
    const v = (m as Record<string, unknown>)[g];
    if (v === undefined) continue;
    check(isInt(v) && v >= 0 && v <= 99, 'Bad amount');
    out[g] = v;
  }
  return out;
}

/** The choices sent with a hall card, checked for shape (whether they fit the card is checked when it is played). */
function hallParamsArg(p: unknown, size: { vertices: number; edges: number; hexes: number; players: number }): HallParams {
  if (p === undefined || p === null) return {};
  check(typeof p === 'object', 'Bad card choice');
  const o = p as Record<string, unknown>;
  const out: HallParams = {};
  if (o.vertex2 !== undefined) out.vertex2 = indexArg(o.vertex2, size.vertices, 'corner');
  if (o.edge !== undefined) out.edge = indexArg(o.edge, size.edges, 'edge');
  if (o.hexes !== undefined) {
    check(Array.isArray(o.hexes) && o.hexes.length >= 1 && o.hexes.length <= 2, 'Bad tiles');
    out.hexes = (o.hexes as unknown[]).map((h) => indexArg(h, size.hexes, 'tile'));
  }
  if (o.player !== undefined) out.player = indexArg(o.player, size.players, 'player');
  if (o.res !== undefined) out.res = resArg(o.res);
  if (o.good !== undefined) {
    check(isGood(o.good), 'Unknown good');
    out.good = o.good as Good;
  }
  if (o.trade !== undefined) {
    check(isGood(o.trade) || (RESOURCES as readonly unknown[]).includes(o.trade), 'Unknown card');
    out.trade = o.trade as TradeCard;
  }
  if (o.hall !== undefined) out.hall = hallArg(o.hall);
  if (o.gives !== undefined) {
    const gv = o.gives as unknown[];
    check(Array.isArray(gv) && gv.length === size.players, 'Bad swaps');
    out.gives = gv.map((r) => (r === null ? null : resArg(r)));
  }
  if (o.dice !== undefined) {
    const d = o.dice as unknown[];
    check(Array.isArray(d) && d.length === 2 && d.every((x) => isInt(x) && x >= 1 && x <= 6), 'Bad dice');
    out.dice = [d[0] as number, d[1] as number];
  }
  return out;
}

/** The key whose count is highest (and above 0), or null. */
function mostOf<K extends string>(keys: readonly K[], m: Record<K, number>): K | null {
  return keys.reduce<K | null>((best, k) => (m[k] > 0 && (best === null || m[k] > m[best]) ? k : best), null);
}

export class Game {
  readonly board: Board;
  readonly players: Player[];
  rules: GameRules;
  readonly seed: number;
  /** Cards of each resource the bank started with. */
  readonly bankStart: number;

  buildings: (Building | null)[];
  roads: (number | null)[];
  ships: (number | null)[];
  /** Guards & Raiders: guards on corners, and palisades around strongholds. */
  guards: (Guard | null)[];
  palisades: boolean[];
  /** Guards & Raiders: how close the raider fleet is (it strikes at RAID.track). */
  raidTrack = 0;
  /** Guards & Raiders: how many times the raiders have attacked. Until the first attack the Robber spares everyone. */
  raids = 0;
  /** The last event die: true when it showed a ship. Null before the first roll, or without raiders. */
  eventShip: boolean | null = null;
  /** The hall the last event die showed, when it showed one. */
  eventHall: Hall | null = null;
  /** Guards & Raiders: who holds each hall's crown (the first to reach the top level). */
  crowns: Record<Hall, number | null> = noCrowns();
  /** Guards & Raiders: the hall decks, face down. */
  hallDecks: Record<Hall, HallCard[]> = { harbor: [], watch: [], lore: [] };
  /** Guards & Raiders: the peddler (from a Peddler card): its owner trades the tile's resource 2:1 and scores 1 VP. */
  peddler: Peddler | null = null;
  /** A Convoy card: the bank takes this card 2:1 from this player until their turn ends. */
  convoy: { pid: number; card: TradeCard } | null = null;
  /** A Stormcaller card is moving the Storm: everyone beside its new tile is robbed. */
  sweep = false;
  /** What the discards are for: a 7 (the Storm moves next) or an Unrest card (the turn goes on). */
  discardFor: 'storm' | 'unrest' = 'storm';
  /** Tiles whose numbers a Tinkerer card changed, with their numbers now. */
  numbers: Array<[number, NumberToken]> = [];
  /** The card the free roads being placed come from. */
  freeRoadsBy: string | null = null;
  /** Informer: the player whose hall cards the current player is looking through, to take one. */
  informerFrom: number | null = null;
  revealed: FogReveal[] = [];
  storm: number;
  /** The sea robber: blocks new ships on its tile's edges. Null until first summoned. */
  maelstrom: number | null = null;
  /** Which robber moved last, so steals come from the right neighbours. */
  raider: 'storm' | 'maelstrom' = 'storm';
  /** A guard is chasing the Storm: it must move to another land tile. */
  chasing = false;
  /** Rush mode: the player whose knight chases the Robber on someone else's turn; they move it and rob in that player's place. */
  stormBy: number | null = null;
  /** Rush mode: the player who played a hall card on someone else's turn and now takes the step it handed the game (free roads, the Informer's pick). */
  stepBy: number | null = null;
  phase: Phase = 'setup';
  current: number;
  turn = 0;
  setupOrder: number[];
  setupIndex = 0;
  setupStage: 'outpost' | 'road' = 'outpost';
  setupVertex: number | null = null;
  /** Most recent roll; kept after the turn ends so everyone can see it. */
  dice: [number, number] | null = null;
  /** 3D rolling: the most recent throw, for the boards to play back. Never saved. */
  lastThrow: DiceThrow | null = null;
  /** Who made the most recent roll. */
  lastRoller: number | null = null;
  hasRolled = false;
  cardPlayed = false;
  /** Rush mode: players who have played a development card outside their turn during this one. */
  offTurnPlayed: number[] = [];
  pendingDiscard: number[];
  freeRoads = 0;
  deck: CardType[];
  bank: ResourceMap;
  longestRoadHolder: number | null = null;
  wardenHolder: number | null = null;
  winner: number | null = null;
  log: LogEntry[] = [];
  rollCounts: number[] = Array(13).fill(0);
  /** Resources each player received from the most recent roll. */
  lastGains: ResourceMap[];
  /** An open offer from one player to everyone else. */
  tradeOffer: TradeOffer | null = null;
  stats: PlayerStats[];

  private rng: Rng;
  private listeners = new Set<() => void>();
  private logSeq = 0;
  private tradeSeq = 0;
  /** On a client copy of an online game the deck is hidden; only its size is known. */
  private hiddenDeckCount: number | null = null;
  /** The same for the hall decks. */
  private hiddenHallCounts: Record<Hall, number> | null = null;
  /** What lies under each unexplored fog tile. Never leaves the rules engine. */
  private fogHidden: Map<number, FogTile>;
  /** Balanced dice: the outcomes (0–35) left in the current deck. */
  private diceDeck: number[] = [];
  /** Land tiles next to each tile. */
  private readonly hexAdj: number[][];

  /** Pass `board` to reuse an existing island instead of growing a new one. */
  constructor(opts: GameOptions, board?: Board) {
    check(opts.players.length >= 2 && opts.players.length <= 6, 'A game needs 2 to 6 players');
    const n = opts.players.length;
    this.rules = cleanRules(opts, DEFAULT_RULES);
    this.seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
    this.rng = makeRng(this.seed);
    if (board) {
      this.board = board;
      this.fogHidden = new Map();
    } else {
      let built;
      if (this.rules.map === 'custom') {
        const problems = customProblems(this.rules.customMap, n);
        check(problems.length === 0, problems[0]);
        built = assembleBoard(customSpec(this.rules.customMap!, this.rng), this.rng, { twoTwelve: this.rules.twoTwelve });
      } else {
        built = buildMap(this.rules.map, effectiveSize(this.rules.size, n), this.rng, { twoTwelve: this.rules.twoTwelve });
      }
      this.board = built.board;
      this.fogHidden = built.fog;
    }
    this.hexAdj = this.board.hexes.map(() => []);
    for (const e of this.board.edges) {
      if (e.hexes.length !== 2) continue;
      const [a, b] = e.hexes;
      this.hexAdj[a].push(b);
      this.hexAdj[b].push(a);
    }

    const pieces = this.rules.pieces;
    const raiders = this.rules.raiders;
    this.players = opts.players.map((p, id) => ({
      id,
      name: p.name,
      color: p.color,
      isBot: p.isBot,
      ...(isBotLevel(p.level) ? { level: p.level } : {}),
      hand: emptyRes(),
      cards: [],
      freshCards: [],
      scoutsPlayed: 0,
      roadsLeft: pieces.roads,
      shipsLeft: this.board.seafaring ? pieces.ships : 0,
      outpostsLeft: pieces.outposts,
      strongholdsLeft: pieces.strongholds,
      guardsLeft: raiders ? GUARD_KINDS.reduce((n, k) => n + pieces[k], 0) : 0,
      palisadesLeft: raiders ? RAID.palisades : 0,
      defender: 0,
      longestRoad: 0,
      homeHexes: [],
      landfalls: [],
      goldOwed: 0,
      pickFrom: null,
      hallDrop: 0,
      goods: emptyGoods(),
      halls: emptyHalls(),
      hallCards: [],
      honors: 0,
    }));
    this.buildings = Array(this.board.vertices.length).fill(null);
    this.guards = Array(this.board.vertices.length).fill(null);
    this.palisades = Array(this.board.vertices.length).fill(false);
    this.roads = Array(this.board.edges.length).fill(null);
    this.ships = Array(this.board.edges.length).fill(null);
    const land = this.board.hexes.filter((h) => h.kind === 'land');
    this.storm = (land.find((h) => h.terrain === 'wasteland') ?? land[0]).id;
    this.pendingDiscard = Array(n).fill(0);
    this.lastGains = this.players.map(() => emptyRes());
    this.stats = this.players.map(() => emptyStats());
    const deck = this.rules.devDeck;
    const devCards = shuffle(deck ? CARD_TYPES.flatMap((c) => Array<CardType>(deck[c]).fill(c)) : buildDeck(n, this.rules.targetVp), this.rng);
    // Guards & Raiders has no development cards: hall cards take their place. The deck is
    // shuffled all the same, so a seed draws the same first player with or without raiders.
    this.deck = raiders ? [] : devCards;
    this.bankStart = this.rules.bankCards || bankSize(n, this.rules.targetVp);
    this.bank = { timber: this.bankStart, clay: this.bankStart, fiber: this.bankStart, grain: this.bankStart, iron: this.bankStart };

    const first = randInt(this.rng, n);
    const order = Array.from({ length: n }, (_, i) => (first + i) % n);
    this.setupOrder = [...order, ...[...order].reverse()];
    this.current = this.setupOrder[0];
    // Shuffled after the first player is drawn, so a seed picks the same first player with or without raiders.
    if (raiders) for (const h of HALLS) this.hallDecks[h] = shuffle(hallDeck(h), this.rng);
    this.addLog('info', 'placesFirst', { name: this.players[first].name });
  }

  get targetVp(): number {
    return this.rules.targetVp;
  }

  get luckyDoubles(): boolean {
    return this.rules.luckyDoubles;
  }

  // ---------------------------------------------------------------- events

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    // Rush mode: the players who could be robbed may spend their last cards first. With nobody left to rob, the turn moves on.
    if (this.phase === 'steal' && !this.stealTargets().some((o) => handSize(this.players[o]) > 0)) this.robberDone();
    for (const fn of this.listeners) fn();
  }

  /** `secret` adds to the line for some players only; the public `text` leaves it out. */
  private addLog(kind: LogKind, k: string, p: LogParams = {}, player?: number, secret?: LogEntry['secret']): void {
    const turn = this.phase === 'setup' ? 0 : this.turn;
    this.log.push({ id: ++this.logSeq, text: logTextEn(k, p), kind, player, k, p, ...(secret ? { secret } : {}), turn, turnOf: this.current });
    if (this.log.length > 300) this.log.shift();
  }

  /** Adds a line to the game log from outside the rules (for example, a player disconnecting). */
  announce(k: string, p: LogParams = {}, player?: number): void {
    this.addLog('info', k, p, player);
    this.emit();
  }

  // --------------------------------------------------------- sync & replay

  /**
   * The state as `viewer` may see it: other players' hands and development cards are
   * replaced by counts, and the deck by its size. What lies under the fog and
   * the order of balanced dice are never included. `null` reveals hands and
   * cards, as does a finished game.
   */
  snapshot(viewer: number | null): Snapshot {
    const reveal = viewer === null || this.phase === 'over';
    return {
      // Clients get the board itself, so the drawing it came from stays behind.
      rules: { ...this.rules, customMap: null },
      players: this.players.map((p) =>
        reveal || p.id === viewer
          ? p
          : {
              ...p,
              hand: emptyRes(),
              goods: emptyGoods(),
              cards: [],
              freshCards: [],
              // An Informer card shows the player looked at's hall cards to the current player alone.
              hallCards: this.phase === 'informer' && p.id === this.informerFrom && viewer === this.mover ? p.hallCards : [],
              handCount: resCount(p.hand) + goodsCount(p.goods),
              cardCount: p.cards.length + p.freshCards.length,
              hallCardCount: p.hallCards.length,
            },
      ),
      buildings: this.buildings,
      roads: this.roads,
      ships: this.ships,
      guards: this.guards,
      palisades: this.palisades,
      raidTrack: this.raidTrack,
      raids: this.raids,
      eventShip: this.eventShip,
      eventHall: this.eventHall,
      crowns: this.crowns,
      hallDeckCounts: { harbor: this.hallDeckSize('harbor'), watch: this.hallDeckSize('watch'), lore: this.hallDeckSize('lore') },
      peddler: this.peddler,
      convoy: this.convoy,
      sweep: this.sweep,
      discardFor: this.discardFor,
      numbers: this.numbers,
      freeRoadsBy: this.freeRoadsBy,
      informerFrom: this.informerFrom,
      revealed: this.revealed,
      storm: this.storm,
      maelstrom: this.maelstrom,
      raider: this.raider,
      chasing: this.chasing,
      stormBy: this.stormBy,
      stepBy: this.stepBy,
      phase: this.phase,
      current: this.current,
      turn: this.turn,
      setupOrder: this.setupOrder,
      setupIndex: this.setupIndex,
      setupStage: this.setupStage,
      setupVertex: this.setupVertex,
      dice: this.dice,
      lastRoller: this.lastRoller,
      hasRolled: this.hasRolled,
      cardPlayed: this.cardPlayed,
      offTurnPlayed: this.offTurnPlayed,
      pendingDiscard: this.pendingDiscard,
      freeRoads: this.freeRoads,
      deckCount: this.deckSize,
      bank: this.bank,
      longestRoadHolder: this.longestRoadHolder,
      wardenHolder: this.wardenHolder,
      winner: this.winner,
      // A secret part of a line goes only to the players it is meant for.
      log: this.log.slice(-LOG_SYNC).map((e) => {
        if (!e.secret || viewer === null || e.secret.to.includes(viewer)) return e;
        const { secret: _hidden, ...rest } = e;
        return rest;
      }),
      rollCounts: this.rollCounts,
      lastGains: this.lastGains,
      tradeOffer: this.tradeOffer,
      stats: this.stats,
    };
  }

  /** Overwrites this game's state with a snapshot (used by online clients). */
  applySnapshot(s: Snapshot): void {
    this.rules = s.rules;
    this.players.splice(0, this.players.length, ...s.players);
    this.buildings = s.buildings;
    this.roads = s.roads;
    this.ships = s.ships;
    this.guards = s.guards ?? this.guards;
    this.palisades = s.palisades ?? this.palisades;
    this.raidTrack = s.raidTrack ?? 0;
    this.raids = s.raids ?? 0;
    this.eventShip = s.eventShip ?? null;
    this.eventHall = s.eventHall ?? null;
    this.crowns = s.crowns ?? noCrowns();
    this.hallDecks = { harbor: [], watch: [], lore: [] };
    this.hiddenHallCounts = s.hallDeckCounts ?? { harbor: 0, watch: 0, lore: 0 };
    this.peddler = s.peddler ?? null;
    this.convoy = s.convoy ?? null;
    this.sweep = s.sweep ?? false;
    this.discardFor = s.discardFor ?? 'storm';
    this.freeRoadsBy = s.freeRoadsBy ?? null;
    this.informerFrom = s.informerFrom ?? null;
    this.numbers = s.numbers ?? [];
    for (const [h, n] of this.numbers) this.board.hexes[h].number = n;
    for (const r of s.revealed) revealOnBoard(this.board, r);
    this.revealed = s.revealed;
    this.storm = s.storm;
    this.maelstrom = s.maelstrom;
    this.raider = s.raider;
    this.chasing = s.chasing ?? false;
    this.stormBy = s.stormBy ?? null;
    this.stepBy = s.stepBy ?? null;
    this.phase = s.phase;
    this.current = s.current;
    this.turn = s.turn;
    this.setupOrder = s.setupOrder;
    this.setupIndex = s.setupIndex;
    this.setupStage = s.setupStage;
    this.setupVertex = s.setupVertex;
    this.dice = s.dice;
    this.lastRoller = s.lastRoller;
    this.hasRolled = s.hasRolled;
    this.cardPlayed = s.cardPlayed;
    this.offTurnPlayed = s.offTurnPlayed ?? [];
    this.pendingDiscard = s.pendingDiscard;
    this.freeRoads = s.freeRoads;
    this.deck = [];
    this.hiddenDeckCount = s.deckCount;
    this.bank = s.bank;
    this.longestRoadHolder = s.longestRoadHolder;
    this.wardenHolder = s.wardenHolder;
    this.winner = s.winner;
    this.log = s.log;
    this.rollCounts = s.rollCounts;
    this.lastGains = s.lastGains;
    this.tradeOffer = s.tradeOffer;
    this.stats = s.stats ?? this.stats;
    this.emit();
  }

  /** Builds a read-only copy of a game from its island and a snapshot. */
  static fromSnapshot(board: Board, s: Snapshot): Game {
    const players = s.players.map((p) => ({ name: p.name, color: p.color, isBot: p.isBot }));
    const g = new Game({ ...s.rules, players, seed: 1 }, board);
    g.applySnapshot(s);
    return g;
  }

  /**
   * Everything a restarted server needs to carry this game on, hidden parts
   * included: hands, the deck, the fog and where the dice have got to. Never
   * send it to players as it is (the server locks it first).
   */
  save(): GameSave {
    const { listeners: _listeners, rng: _rng, fogHidden: _fog, hexAdj: _adj, lastThrow: _throw, ...state } = this as unknown as Record<string, unknown>;
    return { state, fog: [...this.fogHidden], rng: rngPosition(this.rng) };
  }

  /** Rebuilds a game written by `save`. Anything a save from an older version lacks keeps its starting value. */
  static restore(save: GameSave): Game {
    const s = save.state as unknown as Pick<Game, 'board' | 'rules' | 'seed' | 'players' | 'stats'>;
    const players = s.players.map((p) => ({ name: p.name, color: p.color, isBot: p.isBot }));
    const g = new Game({ ...s.rules, players, seed: s.seed }, s.board);
    const fresh = { players: g.players, stats: g.stats };
    Object.assign(g, save.state, {
      players: s.players.map((p, i) => ({ ...fresh.players[i], ...p })),
      stats: s.stats ? s.stats.map((st, i) => ({ ...fresh.stats[i], ...st })) : fresh.stats,
    });
    g.fogHidden = new Map(save.fog);
    g.rng = makeRng(save.rng ?? Math.floor(Math.random() * 2 ** 31));
    return g;
  }

  /**
   * Runs one action for player `pid`, checking it is theirs to make. All
   * input is validated, so this is safe to call with data from the network.
   */
  apply(pid: number, a: Action): void {
    indexArg(pid, this.players.length, 'player');
    check(a && typeof a === 'object' && typeof a.type === 'string', 'Bad action');
    // Choices a roll can hand to anyone (cards to discard or give up, resources to pick) are made whoever's turn it is.
    const anyTime = a.type === 'discard' || a.type === 'respondTrade' || a.type === 'takeGold' || a.type === 'dropHallCard';
    const rush = this.rules.rushMode && RUSH_ACTIONS.has(a.type);
    // The Robber is moved, and the robbing done, by whoever sent it off: in Rush mode a knight may chase it on someone else's turn.
    // So are the free roads and the Informer's pick of a hall card played on someone else's turn.
    if (a.type === 'moveStorm' || a.type === 'steal' || a.type === 'takeInformerCard' || a.type === 'endFreeRoads') check(pid === this.mover, 'Wait for your turn');
    else if (!anyTime && !rush) check(pid === this.current, 'Wait for your turn');
    const { vertices, edges, hexes } = this.board;
    const n = this.players.length;
    const corner = (v: unknown) => indexArg(v, vertices.length, 'corner');
    switch (a.type) {
      case 'placeSetupOutpost':
        return this.placeSetupOutpost(corner(a.vertex));
      case 'placeSetupRoad':
        return this.placeSetupRoad(indexArg(a.edge, edges.length, 'edge'));
      case 'placeSetupShip':
        return this.placeSetupShip(indexArg(a.edge, edges.length, 'edge'));
      case 'roll':
        this.roll(undefined, cleanShake(a.shake), cleanHand(a.hand, diceThrown(this.rules.raiders)));
        return;
      case 'discard':
        return this.discard(pid, resMapArg(a.resources), goodsMapArg(a.goods));
      case 'moveStorm':
        return this.moveStorm(indexArg(a.hex, hexes.length, 'tile'));
      case 'steal':
        return this.steal(indexArg(a.target, n, 'player'));
      case 'buildRoad':
        return this.buildRoad(indexArg(a.edge, edges.length, 'edge'), pid);
      case 'buildShip':
        return this.buildShip(indexArg(a.edge, edges.length, 'edge'), pid);
      case 'buildOutpost':
        return this.buildOutpost(corner(a.vertex), pid);
      case 'buildStronghold':
        return this.buildStronghold(corner(a.vertex), pid);
      case 'buyCard':
        this.buyCard(pid);
        return;
      case 'takeGold':
        return this.takeGold(pid, resMapArg(a.resources));
      case 'playCard':
        return this.playCard(cardArg(a.card), paramsArg(a.params), pid);
      case 'bankTrade':
        return this.bankTrade(this.tradeArg(a.give), this.tradeArg(a.get), pid);
      case 'offerTrade':
        return this.offerTrade(dealArg(a.give), dealArg(a.get), pid);
      case 'respondTrade':
        return this.respondTrade(pid, a.accept === true);
      case 'confirmTrade':
        return this.confirmTrade(indexArg(a.with, n, 'player'), pid);
      case 'cancelTrade':
        return this.cancelTrade(pid);
      case 'recruitGuard':
        return this.recruitGuard(corner(a.vertex), pid);
      case 'promoteGuard':
        return this.promoteGuard(corner(a.vertex), pid);
      case 'activateGuard':
        return this.activateGuard(corner(a.vertex), pid);
      case 'chaseStorm':
        return this.chaseStorm(corner(a.vertex), pid);
      case 'buildPalisade':
        return this.buildPalisade(corner(a.vertex), pid);
      case 'raiseHall':
        return this.raiseHall(hallArg(a.hall), pid);
      case 'playHallCard':
        return this.playHallCard(
          hallCardArg(a.card),
          a.vertex === undefined ? undefined : corner(a.vertex),
          hallParamsArg(a.params, { vertices: vertices.length, edges: edges.length, hexes: hexes.length, players: n }),
          pid,
        );
      case 'takeInformerCard':
        return this.takeInformerCard(hallCardArg(a.card));
      case 'dropHallCard':
        return this.dropHallCard(pid, hallCardArg(a.card));
      case 'endFreeRoads':
        return this.endFreeRoads();
      case 'endTurn':
        return this.endTurn();
      default:
        throw new GameError('Unknown action');
    }
  }

  // --------------------------------------------------------------- queries

  get currentPlayer(): Player {
    return this.players[this.current];
  }

  get deckSize(): number {
    return this.hiddenDeckCount ?? this.deck.length;
  }

  hallDeckSize(hall: Hall): number {
    return this.hiddenHallCounts?.[hall] ?? this.hallDecks[hall].length;
  }

  /** A resource always trades at the bank; a good only in a Guards & Raiders game. */
  private tradeArg(x: unknown): TradeCard {
    if (this.rules.raiders && isGood(x)) return x;
    return resArg(x);
  }

  /** How many hall crowns this player holds. */
  crownsOf(pid: number): number {
    return HALLS.filter((h) => this.crowns[h] === pid).length;
  }

  publicVp(pid: number): number {
    let vp = 0;
    for (const b of this.buildings) if (b && b.owner === pid) vp += b.type === 'stronghold' ? 2 : 1;
    if (this.longestRoadHolder === pid) vp += 2;
    if (this.wardenHolder === pid) vp += 2;
    const p = this.players[pid];
    return vp + p.landfalls.length + p.defender + p.honors + this.crownsOf(pid) * HALL.crownVp + (this.peddler?.owner === pid ? 1 : 0);
  }

  vp(pid: number): number {
    return this.publicVp(pid) + landmarks(this.players[pid]);
  }

  /** The parts of a player's score, for the table at the end. */
  vpBreakdown(pid: number) {
    let outposts = 0;
    let strongholds = 0;
    for (const b of this.buildings) {
      if (!b || b.owner !== pid) continue;
      if (b.type === 'stronghold') strongholds += 2;
      else outposts += 1;
    }
    const p = this.players[pid];
    return {
      outposts,
      strongholds,
      landmarks: landmarks(p),
      longestRoad: this.longestRoadHolder === pid ? 2 : 0,
      warden: this.wardenHolder === pid ? 2 : 0,
      landfalls: p.landfalls.length,
      defender: p.defender,
      crowns: this.crownsOf(pid) * HALL.crownVp,
      honors: p.honors,
      peddler: this.peddler?.owner === pid ? 1 : 0,
      total: this.vp(pid),
    };
  }

  /**
   * May this player build, buy a card or trade with the bank right now? On
   * your own turn that is after rolling. In Rush mode everyone may, at any
   * moment of the game: on anyone's turn, before or after the roll, while the
   * dice fly or the Robber moves. Only a discard they owe comes first.
   */
  mayBuild(pid: number): boolean {
    if (this.rules.rushMode) return this.phase !== 'setup' && this.phase !== 'over' && !(this.phase === 'discard' && this.pendingDiscard[pid] > 0);
    return pid === this.current && this.phase === 'main';
  }

  /**
   * Rush mode: the dice roll by themselves, except that in 3D rolling players
   * throw their own (bots still roll by themselves), and that a player holding
   * a card played before the roll (an Omen) gets the chance to play it.
   */
  private rollsAlone(): boolean {
    const p = this.currentPlayer;
    if (this.rules.raiders && p.hallCards.some((c) => HALL_CARD_INFO[c].beforeRoll)) return false;
    return this.rules.rushMode && (this.rules.dice !== 'physics' || p.isBot);
  }

  /**
   * Can deals between players happen now? On the current player's turn after the roll, or in Rush mode
   * at any moment (the Robber's move included) except while cards are being discarded.
   */
  tradeOpen(): boolean {
    if (this.phase === 'main') return true;
    return this.rules.rushMode && this.phase !== 'setup' && this.phase !== 'over' && this.phase !== 'discard';
  }

  /** May this player propose a deal to the others right now? */
  mayOffer(pid: number): boolean {
    return this.mayBuild(pid);
  }

  canAfford(pid: number, kind: BuildKind): boolean {
    const hand = this.players[pid].hand;
    const cost = COSTS[kind];
    return RESOURCES.every((r) => hand[r] >= (cost[r] ?? 0));
  }

  /** How many cards this player may hold when a 7 is rolled without losing half. */
  discardLimitFor(pid: number): number {
    let walls = 0;
    this.palisades.forEach((w, v) => {
      if (w && this.buildings[v]?.owner === pid) walls++;
    });
    return this.rules.discardLimit + walls * RAID.palisadeLimit;
  }

  private isLand(h: number): boolean {
    return this.board.hexes[h].kind === 'land';
  }

  vertexOnLand(v: number): boolean {
    return this.board.vertices[v].hexes.some((h) => this.isLand(h));
  }

  /** Roads run along edges that touch land. */
  edgeOnLand(e: number): boolean {
    return this.board.edges[e].hexes.some((h) => this.isLand(h));
  }

  /** Ships sail along edges that touch open sea. */
  edgeOnSea(e: number): boolean {
    return this.board.edges[e].hexes.some((h) => this.board.hexes[h].kind === 'sea');
  }

  edgeTaken(e: number): boolean {
    return this.roads[e] !== null || this.ships[e] !== null;
  }

  /** Does something of another player's (a building or a guard) stand on this corner? */
  private blockedFor(pid: number, v: number): boolean {
    const b = this.buildings[v];
    const g = this.guards[v];
    return (!!b && b.owner !== pid) || (!!g && g.owner !== pid);
  }

  /** A land corner with no building or guard on it, and no building next to it. */
  isOpenCorner(v: number): boolean {
    if (this.buildings[v] || this.guards[v] || !this.vertexOnLand(v)) return false;
    return this.board.vertices[v].neighbors.every((n) => !this.buildings[n]);
  }

  /** Where a setup outpost may go: open corners on home tiles (or any open corner, if home is full). */
  setupSpots(): number[] {
    const open = this.board.vertices.filter((v) => this.isOpenCorner(v.id));
    const home = open.filter((v) => v.hexes.some((h) => this.isLand(h) && this.board.hexes[h].home));
    return (home.length ? home : open).map((v) => v.id);
  }

  /** Does one of this player's roads or ships end at this corner? */
  private reaches(pid: number, v: number): boolean {
    return this.board.vertices[v].edges.some((e) => this.roads[e] === pid || this.ships[e] === pid);
  }

  canPlaceOutpost(pid: number, v: number, setup = this.phase === 'setup'): boolean {
    if (setup) return this.setupSpots().includes(v);
    if (!this.isOpenCorner(v)) return false;
    return this.reaches(pid, v);
  }

  canPlaceRoad(pid: number, e: number): boolean {
    if (this.edgeTaken(e) || !this.edgeOnLand(e)) return false;
    const edge = this.board.edges[e];
    if (this.phase === 'setup') return edge.a === this.setupVertex || edge.b === this.setupVertex;
    for (const v of [edge.a, edge.b]) {
      const b = this.buildings[v];
      if (b && b.owner === pid) return true;
      if (this.blockedFor(pid, v)) continue; // an opponent's building or guard cuts the path
      if (this.board.vertices[v].edges.some((o) => o !== e && this.roads[o] === pid)) return true;
    }
    return false;
  }

  /** Ships link to your buildings or other ships, never straight onto a road. */
  canPlaceShip(pid: number, e: number): boolean {
    if (!this.board.seafaring || this.edgeTaken(e) || !this.edgeOnSea(e)) return false;
    const edge = this.board.edges[e];
    if (this.maelstrom !== null && edge.hexes.includes(this.maelstrom)) return false; // the Maelstrom blocks its waters
    if (this.phase === 'setup') return edge.a === this.setupVertex || edge.b === this.setupVertex; // beside the building just placed
    for (const v of [edge.a, edge.b]) {
      const b = this.buildings[v];
      if (b && b.owner === pid) return true;
      if (this.blockedFor(pid, v)) continue;
      if (this.board.vertices[v].edges.some((o) => o !== e && this.ships[o] === pid)) return true;
    }
    return false;
  }

  validOutpostSpots(pid: number): number[] {
    if (this.players[pid].outpostsLeft <= 0) return [];
    if (this.phase === 'setup') return this.setupSpots();
    return this.board.vertices.filter((v) => this.canPlaceOutpost(pid, v.id)).map((v) => v.id);
  }

  validRoadSpots(pid: number): number[] {
    if (this.players[pid].roadsLeft <= 0) return [];
    return this.board.edges.filter((e) => this.canPlaceRoad(pid, e.id)).map((e) => e.id);
  }

  validShipSpots(pid: number): number[] {
    if (this.players[pid].shipsLeft <= 0 || !this.board.seafaring) return [];
    return this.board.edges.filter((e) => this.canPlaceShip(pid, e.id)).map((e) => e.id);
  }

  validStrongholdSpots(pid: number): number[] {
    if (this.players[pid].strongholdsLeft <= 0) return [];
    return this.buildings.flatMap((b, v) => (b && b.owner === pid && b.type === 'outpost' ? [v] : []));
  }

  // ------------------------------------------------- Guards & Raiders queries

  /** Free land corners at the end of this player's roads or ships, where a new guard of theirs may go. */
  validGuardSpots(pid: number): number[] {
    if (!this.rules.raiders || this.players[pid].guardsLeft <= 0 || this.guardRoom(pid, 1) <= 0) return [];
    return this.guardCorners(pid);
  }

  /** How many more guards of this rank the player may have (the room's Pieces per player). */
  guardRoom(pid: number, rank: number): number {
    let have = 0;
    for (const g of this.guards) if (g && g.owner === pid && g.rank === rank) have++;
    return guardLimit(this.rules.pieces, rank) - have;
  }

  /** Free land corners at the end of this player's roads or ships. */
  private guardCorners(pid: number): number[] {
    return this.board.vertices
      .filter((v) => !this.buildings[v.id] && !this.guards[v.id] && this.vertexOnLand(v.id) && this.reaches(pid, v.id))
      .map((v) => v.id);
  }

  /** The highest rank this player's guards can reach: 3 needs the Watch Hall's ability. */
  maxGuardRank(pid: number): number {
    return this.players[pid].halls.watch >= HALL.ability ? 3 : 2;
  }

  /** This player's guards that can go up a rank: below the top they can reach, with room in the rank above. */
  validPromoteSpots(pid: number): number[] {
    const max = this.maxGuardRank(pid);
    return this.guards.flatMap((g, v) => (g && g.owner === pid && g.rank < max && this.guardRoom(pid, g.rank + 1) > 0 ? [v] : []));
  }

  validActivateSpots(pid: number): number[] {
    return this.guards.flatMap((g, v) => (g && g.owner === pid && !g.active ? [v] : []));
  }

  /** Active guards of the current player standing next to the Storm. */
  validChaseSpots(pid: number): number[] {
    // On your own turn after the roll; in Rush mode at any moment of anyone's turn (before or after its roll).
    const turn = pid === this.current && this.phase === 'main';
    const rush = this.rules.rushMode && (this.phase === 'roll' || this.phase === 'main') && this.mayBuild(pid);
    if (!this.rules.raiders || (!turn && !rush)) return [];
    const near = new Set(this.board.hexes[this.storm].vertices);
    return this.guards.flatMap((g, v) => (g && g.owner === pid && g.active && near.has(v) ? [v] : []));
  }

  validPalisadeSpots(pid: number): number[] {
    if (!this.rules.raiders || this.players[pid].palisadesLeft <= 0) return [];
    return this.buildings.flatMap((b, v) => (b && b.owner === pid && b.type === 'stronghold' && !this.palisades[v] ? [v] : []));
  }

  /** The raiders' strength: one for every stronghold on the board. */
  raidStrength(): number {
    return this.buildings.filter((b) => b?.type === 'stronghold').length;
  }

  /** A player's defence: the ranks of their active guards. */
  defenseOf(pid: number): number {
    return this.guards.reduce((s, g) => s + (g && g.owner === pid && g.active ? g.rank : 0), 0);
  }

  /** The best rate this player's harbors give for a resource (4 without one). */
  harborRatio(pid: number, res: Resource): number {
    let ratio = 4;
    this.board.vertices.forEach((v, id) => {
      if (!v.harbor || this.buildings[id]?.owner !== pid) return;
      if (v.harbor === res) ratio = Math.min(ratio, 2);
      else if (v.harbor === 'any') ratio = Math.min(ratio, 3);
    });
    return ratio;
  }

  /** How many of a card the bank wants for one card back: harbors and the Harbor Hall improve the rate. */
  tradeRatio(pid: number, card: TradeCard): number {
    const hall = this.rules.raiders && this.players[pid].halls.harbor >= HALL.ability;
    // A Convoy card, and the peddler on a tile of this resource, make it 2:1.
    const deal = (this.convoy?.pid === pid && this.convoy.card === card) || (this.peddler?.owner === pid && this.peddlerRes() === card);
    if (deal) return 2;
    if (isGood(card)) return hall ? 2 : 4;
    return Math.min(this.harborRatio(pid, card), hall ? 3 : 4);
  }

  // --------------------------------------------------------- hall queries

  /** How many cities this player has on the board. */
  cityCount(pid: number): number {
    return this.buildings.filter((b) => b?.owner === pid && b.type === 'stronghold').length;
  }

  /** Can this player raise this hall a level, paying `discount` goods less? It takes a city and as many goods as the new level. */
  canRaiseHall(pid: number, hall: Hall, discount = 0): boolean {
    const p = this.players[pid];
    const level = p.halls[hall];
    return this.rules.raiders && level < HALL.max && p.goods[HALL_INFO[hall].good] >= level + 1 - discount;
  }

  /** May this player play hall cards now? On their own turn after the roll; in Rush mode at any moment. */
  mayPlayHallCards(pid: number): boolean {
    return this.rules.raiders && ((pid === this.current && this.phase === 'main') || (this.rules.rushMode && this.mayBuild(pid)));
  }

  /**
   * May this player play this hall card now? On their own turn after the roll (an Alchemist before it).
   * Rush mode: at any moment of anyone's turn, before or after its roll. The cards of STEP_HALL_CARDS wait
   * until any step under way (the Robber, free roads, discards, an Informer's pick) is over, and the
   * Omen, which sets the dice, is played before a roll.
   */
  mayPlayHallCard(pid: number, card: HallCard): boolean {
    if (!this.rules.raiders) return false;
    const mine = pid === this.current;
    if (mine && (this.phase === 'main' || (this.phase === 'roll' && HALL_CARD_INFO[card].beforeRoll))) return true;
    if (!this.rules.rushMode || !this.mayBuild(pid)) return false;
    if (HALL_CARD_INFO[card].beforeRoll) return this.phase === 'roll';
    return STEP_HALL_CARDS.has(card) ? this.phase === 'roll' || this.phase === 'main' : true;
  }

  /** Why this player cannot play this hall card now. */
  private hallCardWait(pid: number, card: HallCard): string {
    if (!this.rules.rushMode || !this.mayBuild(pid)) return 'Hall cards are played on your turn, after the roll';
    return HALL_CARD_INFO[card].beforeRoll ? 'This card is played before a roll' : 'Wait for the step under way to finish';
  }

  /** All the cards a player holds, resources and goods (on the server, where nothing is hidden). */
  private cardsHeld(p: Player): number {
    return resCount(p.hand) + goodsCount(p.goods);
  }

  /** Roads with an open end: no building, guard, road or ship of their owner at one of their corners. */
  openRoads(): number[] {
    const { edges, vertices } = this.board;
    const open = (e: number, v: number, owner: number) =>
      this.buildings[v]?.owner !== owner &&
      this.guards[v]?.owner !== owner &&
      !vertices[v].edges.some((x) => x !== e && (this.roads[x] === owner || this.ships[x] === owner));
    return this.roads.flatMap((owner, e) => (owner !== null && (open(e, edges[e].a, owner) || open(e, edges[e].b, owner)) ? [e] : []));
  }

  /** The resource the peddler's owner trades 2:1: its tile's, or on a gold tile the one they chose (none on a desert). */
  peddlerRes(): Resource | null {
    if (!this.peddler) return null;
    const t = this.board.hexes[this.peddler.hex].terrain;
    if (isResource(t)) return t;
    return t === 'gold' ? (this.peddler.res ?? null) : null;
  }

  /** Land tiles beside this player's buildings where a Peddler card can put the peddler. */
  peddlerSpots(pid: number): number[] {
    const here = this.peddler?.owner === pid ? this.peddler.hex : null;
    return this.board.hexes
      .filter((h) => h.kind === 'land' && h.terrain && h.id !== here && h.vertices.some((v) => this.buildings[v]?.owner === pid))
      .map((h) => h.id);
  }

  /** Numbered tiles a Tinkerer card may swap: any but a 2, 12, 6 or 8. */
  tinkerSpots(): number[] {
    return this.board.hexes.filter((h) => h.kind === 'land' && h.number !== null && !FIXED_NUMBERS.includes(h.number)).map((h) => h.id);
  }

  /** Corners where a Turncoat's new guard may go once the guard on `foe` has left. */
  turncoatSpots(pid: number, foe: number): number[] {
    const g = this.guards[foe];
    if (!this.rules.raiders || !g || this.players[pid].guardsLeft <= 0 || !this.turncoatRank(pid, g.rank)) return [];
    this.guards[foe] = null;
    const spots = this.guardCorners(pid);
    this.guards[foe] = g;
    return spots;
  }

  /** The rank a guard turning to this player's side joins at: its own, or the highest below it the player has room for (0 when none). */
  turncoatRank(pid: number, rank: number): number {
    for (let r = Math.min(rank, this.maxGuardRank(pid)); r >= 1; r--) if (this.guardRoom(pid, r) > 0) return r;
    return 0;
  }

  /** The players a Broker or an Informer card can be played on. */
  hallVictims(pid: number, card: HallCard): number[] {
    const mine = this.publicVp(pid);
    return this.players
      .filter((o) => o.id !== pid && (card === 'informer' ? hallCardTotal(o) > 0 : this.publicVp(o.id) > mine && handSize(o) > 0))
      .map((o) => o.id);
  }

  /** Informer: whoever played it (see mover) takes the hall card they chose from the player they looked through. */
  takeInformerCard(card: HallCard): void {
    check(this.phase === 'informer' && this.informerFrom !== null, 'There is no Informer card in play');
    const p = this.players[this.mover];
    const o = this.players[this.informerFrom!];
    check(o.hallCards.includes(card), 'They do not have that card');
    o.hallCards.splice(o.hallCards.indexOf(card), 1);
    p.hallCards.push(card);
    this.fixHallDrop(o);
    this.fixHallDrop(p);
    // Everyone sees that a card was taken; only the two players see which.
    this.addLog('card', 'informer', { name: p.name, card: 'informer', victim: o.name, vid: o.id }, p.id, { to: [p.id, o.id], p: { took: card } });
    this.informerFrom = null;
    this.stepDone();
    this.emit();
  }

  /** Can this player pay a Blueprints card's price? */
  private canPayBlueprints(pid: number): boolean {
    const hand = this.players[pid].hand;
    return RESOURCES.every((r) => hand[r] >= (BLUEPRINT_COST[r] ?? 0));
  }

  /** Where a hall card can be played, for cards that need a spot: corners, roads (edges) or tiles, by its target. */
  hallCardSpots(pid: number, card: HallCard): number[] {
    switch (HALL_CARD_INFO[card].target) {
      case 'guardSpot':
        return this.validGuardSpots(pid);
      case 'promote':
        return this.validPromoteSpots(pid);
      case 'city':
        return this.buildings.flatMap((b, v) => (b && b.owner === pid && b.type === 'stronghold' ? [v] : []));
      case 'wallSpot':
        return this.validPalisadeSpots(pid);
      case 'outpost':
        return this.canPayBlueprints(pid) ? this.validStrongholdSpots(pid) : [];
      case 'foeGuard':
        return this.guards.flatMap((g, v) => (g && g.owner !== pid ? [v] : []));
      case 'foeGuardNear':
        return this.guards.flatMap((g, v) => (g && g.owner !== pid && this.reaches(pid, v) ? [v] : []));
      case 'openRoad':
        return this.openRoads();
      case 'hex':
        return this.peddlerSpots(pid);
      case 'twoHexes': {
        const spots = this.tinkerSpots();
        return spots.length >= 2 ? spots : [];
      }
      default:
        return [];
    }
  }

  /** Would this hall card do anything if played now? (It can always be played, if only to make room.) */
  hallCardUseful(pid: number, card: HallCard): boolean {
    const p = this.players[pid];
    if (HALL_CARD_INFO[card].target) return this.hallCardSpots(pid, card).length > 0;
    const others = this.players.filter((o) => o.id !== pid);
    // An opponent's goods are hidden from other players: any card they hold might be one.
    const mayHoldGoods = (o: Player) => (o.handCount !== undefined ? o.handCount > 0 : goodsCount(o.goods) > 0);
    const mine = this.publicVp(pid);
    switch (card) {
      case 'tribute':
        return others.some((o) => handSize(o) > handSize(p));
      case 'bazaar':
        return others.some(mayHoldGoods);
      case 'levy':
        return others.some((o) => handSize(o) > 0);
      case 'wharf':
        return resCount(p.hand) > 0 && others.some(mayHoldGoods);
      case 'broker':
      case 'informer':
        return this.hallVictims(pid, card).length > 0;
      case 'convoy':
        return RESOURCES.some((r) => p.hand[r] >= 2) || GOODS.some((g) => p.goods[g] >= 2);
      case 'stormcaller':
        // Before the first raid it would take nothing.
        return !this.robberSparesAll && this.stormSpots().length > 0;
      case 'unrest':
        return others.some((o) => this.publicVp(o.id) >= mine && handSize(o) >= 2);
      case 'feast':
        return others.some((o) => this.publicVp(o.id) > mine && handSize(o) > 0);
      case 'omen':
        return this.phase === 'roll';
      case 'scaffold':
        return HALLS.some((h) => this.canRaiseHall(pid, h, 1));
      case 'canals':
      case 'shafts': {
        const r: Resource = card === 'canals' ? 'grain' : 'iron';
        return this.bank[r] > 0 && this.board.hexes.some((h) => h.terrain === r && h.vertices.some((v) => this.buildings[v]?.owner === pid));
      }
      case 'forge':
        return this.validPromoteSpots(pid).length > 0;
      case 'caravan':
        return true;
      case 'dues':
        return this.bankTotal() > 0;
      case 'assay':
        return this.cityCount(pid) > 0 && this.bankTotal() > 0;
      case 'rally':
        return this.validActivateSpots(pid).length > 0;
      case 'signal':
        return this.raidTrack > 0;
      case 'scholar':
        return this.validRoadSpots(pid).length > 0 || this.validShipSpots(pid).length > 0;
      default:
        return true;
    }
  }

  /** Harbors this player has settled. */
  harborCount(pid: number): number {
    return this.board.vertices.filter((v, id) => v.harbor && this.buildings[id]?.owner === pid).length;
  }

  /** Knights & Raiders: until the raiders first attack, the Robber spares everyone (but whoever moves it). */
  get robberSparesAll(): boolean {
    return this.rules.raiders && this.raids === 0;
  }

  /** Knights & Raiders: until the raiders first attack, nobody rolls a 7 (it is rolled again). */
  get sevensRerolled(): boolean {
    return this.rules.raiders && this.raids === 0;
  }

  /** The Nice Robber's shelter for players with 2 VP or less. Never in Knights & Raiders, whose Robber has its own rule (robberSparesAll). */
  get niceRobber(): boolean {
    return this.rules.gentleStorm && !this.rules.raiders;
  }

  /** Players the Robber leaves alone: everyone before the first raid (see robberSparesAll), and under the Nice Robber rule players with few points. */
  private sheltered(pid: number): boolean {
    if (pid === this.mover) return false;
    return this.robberSparesAll || (this.niceRobber && this.publicVp(pid) <= GENTLE_STORM_VP);
  }

  /** Land tiles the Storm may move to. */
  stormSpots(): number[] {
    const land = this.board.hexes.filter((h) => h.kind === 'land' && h.id !== this.storm);
    const allowed = land.filter((h) => !h.vertices.some((v) => {
      const b = this.buildings[v];
      return b && this.sheltered(b.owner);
    }));
    return (allowed.length ? allowed : land).map((h) => h.id);
  }

  /** Open-sea tiles the Maelstrom may move to (sea maps only, and not while a guard chases the Storm). */
  maelstromSpots(): number[] {
    if (!this.board.seafaring || this.chasing) return [];
    const sea = this.board.hexes.filter((h) => h.kind === 'sea' && h.id !== this.maelstrom);
    const allowed = sea.filter((h) => !h.edges.some((e) => this.ships[e] !== null && this.sheltered(this.ships[e]!)));
    return (allowed.length ? allowed : sea).map((h) => h.id);
  }

  /**
   * Players whoever moved the Robber may rob: those with a building beside it (a ship beside the Sea Robber),
   * not counting the mover or a sheltered player. With two or more the mover chooses, even one with no cards
   * (who has nothing to give).
   */
  stealTargets(): number[] {
    const owners = new Set<number>();
    if (this.raider === 'maelstrom' && this.maelstrom !== null) {
      for (const e of this.board.hexes[this.maelstrom].edges) {
        const o = this.ships[e];
        if (o !== null) owners.add(o);
      }
    } else {
      for (const v of this.board.hexes[this.storm].vertices) {
        const b = this.buildings[v];
        if (b) owners.add(b.owner);
      }
    }
    return [...owners].filter((o) => o !== this.mover && !this.sheltered(o));
  }

  playableCards(pid: number): CardType[] {
    const p = this.players[pid];
    if (pid !== this.current) {
      // Rush mode: Windfall and Embargo can be played at once, even off-turn (one card per turn).
      if (!this.rules.rushMode || this.offTurnPlayed.includes(pid) || !this.mayBuild(pid)) return [];
      return [...new Set(p.cards)].filter((c) => OFF_TURN_CARDS.has(c));
    }
    if (this.cardPlayed) return [];
    return [...new Set(p.cards)].filter((c) => {
      if (c === 'landmark') return false;
      if (c === 'scout') return this.phase === 'roll' || this.phase === 'main';
      if (c === 'trailblazer') return this.phase === 'main' && (this.validRoadSpots(pid).length > 0 || this.validShipSpots(pid).length > 0);
      return this.phase === 'main';
    });
  }

  /**
   * Who takes the step the game waits on now (moving the Robber and robbing, free roads, an Informer's pick):
   * the current player, or in Rush mode a player whose knight chases the Robber, or who played the hall card
   * that started the step, on someone else's turn.
   */
  get mover(): number {
    return this.stormBy ?? this.stepBy ?? this.current;
  }

  /** Players who must act before the game can move on: anyone still choosing (resources the turn paid them, a hall card to give up) comes first. */
  waitingOn(): number[] {
    if (this.phase === 'over') return [];
    const choosing = this.players.filter((p) => p.goldOwed > 0 || p.hallDrop > 0).map((p) => p.id);
    if (this.phase === 'discard') return [...new Set([...this.pendingDiscard.flatMap((n, i) => (n > 0 ? [i] : [])), ...choosing])];
    return [...new Set([...choosing, this.mover])];
  }

  /** Land tiles joined to `hex`, which together make one island. */
  islandOf(hex: number): Set<number> {
    const seen = new Set<number>([hex]);
    const queue = [hex];
    while (queue.length) {
      for (const n of this.hexAdj[queue.pop()!]) {
        if (!seen.has(n) && this.isLand(n)) {
          seen.add(n);
          queue.push(n);
        }
      }
    }
    return seen;
  }

  /** Would an outpost on `v` be this player's first on an island they did not start on? */
  isLandfall(pid: number, v: number): boolean {
    if (!this.board.seafaring) return false;
    const shore = this.board.vertices[v].hexes.find((h) => this.isLand(h));
    if (shore === undefined) return false;
    const isle = this.islandOf(shore);
    const p = this.players[pid];
    return ![...p.homeHexes, ...p.landfalls].some((h) => isle.has(h));
  }

  // ---------------------------------------------------------------- setup

  placeSetupOutpost(v: number): void {
    check(this.phase === 'setup' && this.setupStage === 'outpost', 'Not time to place a settlement');
    check(this.canPlaceOutpost(this.current, v, true), 'Pick an open corner on a starting island, two steps from any building');
    const p = this.currentPlayer;
    const secondRound = this.setupIndex >= this.players.length;
    // Guards & Raiders: the second placement is a city.
    const city = secondRound && this.isCitySetup();
    this.buildings[v] = { owner: p.id, type: city ? 'stronghold' : 'outpost' };
    if (city) p.strongholdsLeft--;
    else p.outpostsLeft--;
    p.homeHexes.push(this.board.vertices[v].hexes.find((h) => this.isLand(h))!);
    this.setupVertex = v;
    this.setupStage = 'road';

    if (secondRound) {
      const gained = emptyRes();
      let gold = 0;
      for (const h of this.board.vertices[v].hexes) {
        const t = this.board.hexes[h].terrain;
        if (t === 'gold') gold++;
        else if (isResource(t) && this.bank[t] > 0) {
          gained[t]++;
          this.bank[t]--;
          p.hand[t]++;
        }
      }
      this.stats[p.id].received += resCount(gained);
      this.addLog('build', city ? 'setupCity' : 'setupOutpost2', { name: p.name, res: gained }, p.id);
      if (gold) this.owesPicks(p, gold, 'gold');
    } else {
      this.addLog('build', 'outpost', { name: p.name }, p.id);
    }
    this.emit();
  }

  /** In a Guards & Raiders game the second setup placement is a city. */
  isCitySetup(): boolean {
    return this.rules.raiders;
  }

  placeSetupRoad(e: number): void {
    check(this.phase === 'setup' && this.setupStage === 'road', 'Not time to place a road');
    check(this.canPlaceRoad(this.current, e), 'The road must touch the settlement you just placed');
    const p = this.currentPlayer;
    this.roads[e] = p.id;
    p.roadsLeft--;
    this.endSetupPlacement(e, p);
  }

  /** Sea maps: a building on the coast may take a ship instead of its road, on the water beside it. */
  placeSetupShip(e: number): void {
    check(this.phase === 'setup' && this.setupStage === 'road', 'Not time to place a ship');
    check(this.board.seafaring, 'There are no ships on this map');
    const p = this.currentPlayer;
    check(p.shipsLeft > 0, 'No ships left');
    check(this.canPlaceShip(p.id, e), this.maelstrom !== null && this.board.edges[e].hexes.includes(this.maelstrom) ? 'The Sea Robber blocks those waters' : 'The ship must touch the settlement you just placed, on the water');
    this.ships[e] = p.id;
    p.shipsLeft--;
    this.endSetupPlacement(e, p);
  }

  /** The road or ship of a setup placement is down: on to the next placement, or to the first roll. */
  private endSetupPlacement(e: number, p: Player): void {
    this.explore(e, p);
    this.setupIndex++;
    this.setupStage = 'outpost';
    this.setupVertex = null;
    this.updateLongestRoad();
    if (this.setupIndex >= this.setupOrder.length) {
      this.settleGold();
      this.phase = 'roll';
      this.current = this.setupOrder[0];
      this.turn = 1;
      this.addLog('info', 'settled', { name: this.currentPlayer.name });
      if (this.rollsAlone()) this.roll();
    } else {
      this.current = this.setupOrder[this.setupIndex];
    }
    this.emit();
  }

  // ----------------------------------------------------------------- turn

  private rollDice(): [number, number] {
    if (this.rules.dice === 'balanced') {
      if (this.diceDeck.length <= DICE_RESHUFFLE_AT) this.diceDeck = shuffle(Array.from({ length: 36 }, (_, i) => i), this.rng);
      const c = this.diceDeck.pop()!;
      return [Math.floor(c / 6) + 1, (c % 6) + 1];
    }
    return [randInt(this.rng, 6) + 1, randInt(this.rng, 6) + 1];
  }

  /** 3D rolling: `hand` is the dice as the player's board shook them, `shake` the path of a hand to shake them along (see dice3d.ts); without either the dice are shaken for them. */
  roll(forced?: [number, number], shake?: number[] | null, hand?: HandThrow | null): [number, number] {
    check(this.phase === 'roll', 'You cannot roll now');
    const n = diceThrown(this.rules.raiders);
    const physics = this.rules.dice === 'physics';
    let thrown = !forced && physics ? throwDice(this.rng, shake ?? null, hand ?? null, n) : null;
    let d: [number, number] = forced ?? (thrown ? [thrown.dice[0], thrown.dice[1]] : this.rollDice());
    // Knights & Raiders: until the raiders first attack, a 7 is rolled again (no Robber, no discards).
    if (this.sevensRerolled && d[0] + d[1] === 7) {
      this.addLog('roll', 'reroll7', { name: this.currentPlayer.name }, this.current);
      for (let tries = 0; d[0] + d[1] === 7; tries++) {
        // A few unlucky throws in a row: fall back to plain dice (never a 7), so the roll always ends.
        if (tries >= 20) {
          thrown = null;
          const a = 1 + randInt(this.rng, 6);
          const b = 1 + randInt(this.rng, 5);
          d = [a, b >= 7 - a ? b + 1 : b];
        } else if (physics) {
          thrown = throwDice(this.rng, null, null, n);
          d = [thrown.dice[0], thrown.dice[1]];
        } else {
          thrown = null;
          d = this.rollDice();
        }
      }
    }
    const sum = d[0] + d[1];
    this.dice = d;
    this.lastRoller = this.current;
    this.hasRolled = true;
    this.rollCounts[sum]++;
    this.lastGains = this.players.map(() => emptyRes());
    const p = this.currentPlayer;
    this.stats[p.id].rolls++;
    if (sum === 7) this.stats[p.id].sevens++;

    const lucky = sum !== 7 && this.luckyDoubles && d[0] === d[1];
    if (sum === 7) this.addLog('storm', 'roll7', { name: p.name }, p.id);
    else this.addLog('roll', 'roll', { name: p.name, sum, doubles: lucky ? 1 : 0 }, p.id);
    if (thrown) this.lastThrow = { id: this.logSeq, roller: this.current, held: thrown.held, frames: thrown.frames, ms: thrown.ms, hits: thrown.hits, n };
    if (this.rules.raiders) this.rollEventDie(d, thrown?.dice[EVENT_DIE]);
    if ((this.phase as Phase) === 'over') {
      this.emit();
      return d;
    }

    if (sum === 7) {
      // Goods are cards in hand too.
      this.players.forEach((pl, i) => {
        const total = this.cardsHeld(pl);
        this.pendingDiscard[i] = total > this.discardLimitFor(i) ? Math.floor(total / 2) : 0;
      });
      this.discardFor = 'storm';
      this.phase = this.pendingDiscard.some((n) => n > 0) ? 'discard' : 'storm';
    } else {
      if (lucky) this.addLog('lucky', 'lucky', { sum });
      this.produce(sum, lucky ? 2 : 1);
      this.phase = 'main';
    }
    this.emit();
    return d;
  }

  private produce(sum: number, multiplier: number): void {
    const owed = this.players.map(() => emptyRes());
    const goods = this.players.map(() => emptyGoods());
    const gold = this.players.map(() => 0);
    for (const h of this.board.hexes) {
      const t = h.terrain;
      if (!paysOn(h.number, sum) || h.id === this.storm || !t || t === 'wasteland') continue;
      for (const v of h.vertices) {
        const b = this.buildings[v];
        if (!b) continue;
        const city = b.type === 'stronghold';
        if (t === 'gold') {
          gold[b.owner] += (city ? 2 : 1) * multiplier;
          continue;
        }
        // Guards & Raiders: a city on some tiles makes a good in place of its second resource.
        const good = city && this.rules.raiders ? GOOD_FROM[t] : undefined;
        owed[b.owner][t] += (city && !good ? 2 : 1) * multiplier;
        if (good) goods[b.owner][good] += multiplier;
      }
    }
    for (const r of RESOURCES) {
      const total = owed.reduce((s, o) => s + o[r], 0);
      if (total === 0) continue;
      // Paid in turn order from the roller on: when the bank runs short, the roller is paid first and the rest get what is left.
      const n = this.players.length;
      const owners = this.players.map((_, k) => (this.current + k) % n).filter((i) => owed[i][r] > 0);
      if (total > this.bank[r]) {
        if (owners.length > 1) this.addLog('info', 'bankShortRoller', { res: r, name: this.players[this.current].name });
        let left = this.bank[r];
        for (const i of owners) {
          owed[i][r] = Math.min(owed[i][r], left);
          left -= owed[i][r];
        }
      }
      for (const i of owners) {
        this.players[i].hand[r] += owed[i][r];
        this.lastGains[i][r] += owed[i][r];
        this.stats[i].produced[r] += owed[i][r];
        this.bank[r] -= owed[i][r];
      }
    }
    this.players.forEach((pl, i) => {
      const made = goodsCount(goods[i]);
      for (const g of GOODS) pl.goods[g] += goods[i][g];
      this.stats[i].goods += made;
      const got = resCount(this.lastGains[i]);
      if (got > 0 || made > 0) this.addLog('roll', 'collects', { name: pl.name, res: { ...this.lastGains[i] }, ...(made ? { goods: { ...goods[i] } } : {}) }, i);
      if (gold[i]) this.owesPicks(pl, gold[i], 'gold');
      else if (this.rules.raiders && got === 0 && made === 0 && pl.halls.lore >= HALL.ability && this.bankTotal() > 0) {
        // The Lore Hall's ability: a roll that brings you nothing still pays one resource of your choice.
        this.addLog('gold', 'lorePick', { name: pl.name }, i);
        this.owesPicks(pl, 1, 'lore');
      }
    });
  }

  // --------------------------------------------------------------- raiders

  /**
   * Guards & Raiders: the event die rolls with the dice. Ship faces bring the
   * fleet closer; each other face is a hall, whose cards go to everyone whose
   * level in it reaches the red die (the second one): level n draws on 1 to n + 1.
   * With 3D rolling it is thrown with them and `top` is the face it shows (1 to 6).
   */
  private rollEventDie(d: [number, number], top?: number): void {
    const face = top !== undefined ? top - 1 : randInt(this.rng, 6);
    const ship = face < RAID.shipFaces;
    this.eventShip = ship;
    this.eventHall = ship ? null : HALLS[(face - RAID.shipFaces) % HALLS.length];
    if (!ship) {
      const red = d[1];
      this.drawHallCards(this.eventHall!, red);
      return;
    }
    this.raidTrack++;
    if (this.raidTrack < RAID.track) {
      this.addLog('raid', 'raidNear', { track: this.raidTrack, max: RAID.track });
      return;
    }
    this.resolveRaid();
    this.raidTrack = 0;
  }

  private resolveRaid(): void {
    this.raids++;
    const strength = this.raidStrength();
    const defense = this.players.map((p) => this.defenseOf(p.id));
    const total = defense.reduce((s, d) => s + d, 0);
    if (strength === 0) {
      this.addLog('raid', 'raidNothing');
    } else if (total >= strength) {
      this.addLog('raid', 'raidWon', { defense: total, strength });
      const top = Math.max(...defense);
      const leaders = this.players.filter((p) => defense[p.id] === top);
      if (leaders.length === 1) {
        const p = leaders[0];
        p.defender++;
        this.addLog('raid', 'defender', { name: p.name }, p.id);
        if (this.rules.rushMode || p.id === this.current) this.checkWin(p.id);
      } else {
        // A tie: nobody gets the point; each top defender picks a resource of their choice instead.
        for (const p of leaders) {
          this.addLog('raid', 'defenderTie', { name: p.name }, p.id);
          this.owesPicks(p, 1, 'defense');
        }
      }
    } else {
      this.addLog('raid', 'raidLost', { defense: total, strength });
      const owners = this.players.filter((p) => this.buildings.some((b) => b?.owner === p.id && b.type === 'stronghold'));
      const weakest = Math.min(...owners.map((p) => defense[p.id]));
      for (const p of owners.filter((o) => defense[o.id] === weakest)) this.sack(p);
      this.updateLongestRoad();
    }
    for (const g of this.guards) if (g) g.active = false;
  }

  /**
   * Hands out cards from a hall's deck to everyone whose level reaches the red die, starting with the player whose turn it is.
   * The log names who draws, or says that nobody has the level yet.
   */
  private drawHallCards(hall: Hall, red: number): void {
    const n = this.players.length;
    const level = Math.max(1, red - 1);
    const reach = Array.from({ length: n }, (_, i) => this.players[(this.current + i) % n]).filter((p) => red <= hallDrawTop(p.halls[hall]));
    if (!reach.length) {
      this.addLog('card', 'eventHallNone', { hall, red, n: level });
      return;
    }
    // The deck may run out. A full hand draws too, then gives a card up (see dropHallCard).
    const drawers = reach.slice(0, this.hallDecks[hall].length);
    this.addLog('card', 'eventHall', { hall, red, n: level, names: drawers.map((p) => p.name).join(', ') });
    for (const p of drawers) {
      this.giveHallCard(p, hall);
      if ((this.phase as Phase) === 'over') return;
    }
  }

  /** Gives a player the top card of a hall's deck. Returns false if that deck is empty. */
  private giveHallCard(p: Player, hall: Hall): boolean {
    const card = this.hallDecks[hall].pop();
    if (!card) return false;
    if (HALL_CARD_INFO[card].vp) {
      // Victory-point cards are shown at once.
      p.honors++;
      this.addLog('card', 'hallHonor', { name: p.name, card }, p.id);
      if (this.rules.rushMode || p.id === this.current) this.checkWin(p.id);
    } else {
      p.hallCards.push(card);
      // Everyone sees that a card was drawn; only its owner sees which.
      this.addLog('card', 'hallDraw', { name: p.name, hall }, p.id, { to: [p.id], p: { card } });
      if (this.fixHallDrop(p)) this.addLog('card', 'hallFull', { name: p.name }, p.id);
    }
    return true;
  }

  /** Keeps a player's count of hall cards to give up in step with their hand. True when they hold more than they may. */
  private fixHallDrop(p: Player): boolean {
    p.hallDrop = Math.max(0, p.hallCards.length - HALL.hand);
    return p.hallDrop > 0;
  }

  /** A hand over the limit: the player gives up a hall card of their choice (the new one too). It goes back under its hall's deck. */
  dropHallCard(pid: number, card: HallCard): void {
    const p = this.players[pid];
    check(this.phase !== 'over', 'The game is over');
    check(p.hallDrop > 0, 'Your hand of hall cards is not full');
    check(p.hallCards.includes(card), 'You do not have that card');
    p.hallCards.splice(p.hallCards.lastIndexOf(card), 1);
    this.hallDecks[HALL_CARD_INFO[card].hall].unshift(card);
    this.fixHallDrop(p);
    // Everyone sees that a card went back; only its owner sees which.
    this.addLog('card', 'hallDrop', { name: p.name }, pid, { to: [pid], p: { card } });
    this.emit();
  }

  /**
   * A raid hits this player: one of their strongholds falls back to an outpost,
   * even with no outposts left in the supply (the next one freed pays that back). Palisades don't hold off the raiders,
   * they only raise their owner's discard limit: a stronghold without one goes
   * first, and a palisade falls with its stronghold, back to the supply.
   */
  private sack(p: Player): void {
    const city = (v: number) => this.buildings[v]?.owner === p.id && this.buildings[v]?.type === 'stronghold';
    let v = this.buildings.findLastIndex((_, i) => city(i) && !this.palisades[i]);
    if (v < 0) v = this.buildings.findLastIndex((_, i) => city(i));
    if (v < 0) return;
    const wall = this.palisades[v];
    if (wall) {
      this.palisades[v] = false;
      p.palisadesLeft++;
    }
    const lost = { name: p.name, ...(wall ? { wall: 1 } : {}) };
    p.strongholdsLeft++;
    p.outpostsLeft--;
    this.buildings[v] = { owner: p.id, type: 'outpost' };
    this.addLog('raid', 'sacked', lost, p.id);
  }

  // ------------------------------------------------------------------ gold

  private bankTotal(): number {
    return resCount(this.bank);
  }

  /** This player may pick `n` resources from the bank: from gold, the Lore Hall, a hall card or a tied defense. */
  private owesPicks(p: Player, n: number, from: PickFrom): void {
    if (n <= 0) return;
    p.goldOwed += n;
    p.pickFrom = from;
    if (from === 'gold') this.addLog('gold', 'gold', { name: p.name, n }, p.id);
  }

  /** A player picks the resources their gold pays: all they are owed, or as many as the bank still has. */
  takeGold(pid: number, res: Partial<ResourceMap>): void {
    const p = this.players[pid];
    check(this.phase !== 'over', 'The game is over');
    check(p.goldOwed > 0, 'You have no gold to spend');
    const n = Math.min(p.goldOwed, this.bankTotal());
    check(resCount(res) === n, `Pick ${n} resource${n === 1 ? '' : 's'}`);
    check(RESOURCES.every((r) => (res[r] ?? 0) <= this.bank[r]), 'The bank does not have those');
    for (const r of RESOURCES) {
      p.hand[r] += res[r] ?? 0;
      this.bank[r] -= res[r] ?? 0;
    }
    const fromGold = (p.pickFrom ?? 'gold') === 'gold';
    p.goldOwed = 0;
    p.pickFrom = null;
    this.stats[pid].received += n;
    if (n) this.addLog('gold', fromGold ? 'goldTake' : 'pickTake', { name: p.name, res: { ...res } }, pid);
    this.emit();
  }

  /** The plainest pick for gold: whatever the player holds least of. */
  goldPick(pid: number): ResourceMap {
    const p = this.players[pid];
    const hand = { ...p.hand };
    const bank = { ...this.bank };
    const out = emptyRes();
    for (let i = 0; i < p.goldOwed; i++) {
      const r = RESOURCES.filter((x) => bank[x] > 0).sort((a, b) => hand[a] - hand[b])[0];
      if (!r) break;
      out[r]++;
      hand[r]++;
      bank[r]--;
    }
    return out;
  }

  /** Picks nobody made in time are made for them: everyone's, or just one player's. */
  private settleGold(only?: number): void {
    for (const p of this.players) {
      if (p.goldOwed <= 0 || (only !== undefined && p.id !== only)) continue;
      const pick = this.goldPick(p.id);
      for (const r of RESOURCES) {
        p.hand[r] += pick[r];
        this.bank[r] -= pick[r];
      }
      const fromGold = (p.pickFrom ?? 'gold') === 'gold';
      p.goldOwed = 0;
      p.pickFrom = null;
      this.stats[p.id].received += resCount(pick);
      if (resCount(pick)) this.addLog('gold', fromGold ? 'goldAuto' : 'pickAuto', { name: p.name, res: pick }, p.id);
    }
  }

  /** A turn timer ran out on a player who still had resources to pick: the plainest ones are picked for them. */
  autoPick(pid: number): void {
    check(this.players[pid].goldOwed > 0, 'You have no gold to spend');
    this.settleGold(pid);
    this.emit();
  }

  /** Discards half a hand (resources and goods) after a 7 or an Unrest card. Discarded goods leave the game. */
  discard(pid: number, res: Partial<ResourceMap>, goods: Partial<GoodsMap> = {}): void {
    check(this.phase === 'discard' && this.pendingDiscard[pid] > 0, 'No discard needed');
    const p = this.players[pid];
    const n = resCount(res) + goodsCount(goods);
    check(n === this.pendingDiscard[pid], `Discard exactly ${this.pendingDiscard[pid]} cards`);
    check(RESOURCES.every((r) => (res[r] ?? 0) >= 0 && (res[r] ?? 0) <= p.hand[r]), 'You do not have those cards');
    check(GOODS.every((g) => (goods[g] ?? 0) >= 0 && (goods[g] ?? 0) <= p.goods[g]), 'You do not have those cards');
    for (const r of RESOURCES) {
      p.hand[r] -= res[r] ?? 0;
      this.bank[r] += res[r] ?? 0;
    }
    for (const g of GOODS) p.goods[g] -= goods[g] ?? 0;
    this.stats[pid].discarded += n;
    const unrest = this.discardFor === 'unrest';
    this.addLog('storm', 'discard', { name: p.name, res: { ...res }, goods: { ...goods }, ...(unrest ? { unrest: 1 } : {}) }, pid);
    this.pendingDiscard[pid] = 0;
    if (this.pendingDiscard.every((x) => x === 0)) {
      this.phase = !unrest ? 'storm' : this.hasRolled ? 'main' : 'roll';
      this.discardFor = 'storm';
    }
    this.emit();
  }

  /** Moves the Storm to a land tile, or (on sea maps) the Maelstrom to an open-sea tile. */
  moveStorm(hex: number): void {
    check(this.phase === 'storm', 'You cannot move the Robber now');
    const h = this.board.hexes[hex];
    if (h.kind === 'sea') {
      check(!this.chasing, 'Your knight chases the Robber: pick a land tile');
      check(this.maelstromSpots().includes(hex), this.board.seafaring ? 'Pick another sea tile for the Sea Robber' : 'There is no Sea Robber on this map');
      this.maelstrom = hex;
      this.raider = 'maelstrom';
      this.addLog('storm', 'maelstrom', { name: this.players[this.mover].name }, this.mover);
    } else {
      check(this.stormSpots().includes(hex), this.robberSparesAll
          ? 'Pick another land tile: until the raiders first attack, the Robber spares everyone'
          : this.niceRobber
            ? 'Pick another land tile: the Robber spares players with 2 VP or less' : 'The Robber must move to a new land tile');
      this.storm = hex;
      this.raider = 'storm';
      this.addLog('storm', 'stormTo', { name: this.players[this.mover].name, num: h.number === null ? 0 : tokenLabel(h.number), dunes: h.terrain === 'wasteland' ? 1 : 0 }, this.mover);
    }
    this.chasing = false;
    const targets = this.stealTargets();
    const withCards = targets.filter((o) => handSize(this.players[o]) > 0);
    if (this.sweep) {
      this.sweep = false;
      for (const t of withCards) this.stealFrom(t);
      this.robberDone();
    } else if (withCards.length === 0) {
      // Nobody beside it has a card to give.
      this.robberDone();
    } else if (targets.length === 1) {
      this.doSteal(targets[0]);
    } else {
      // Two or more beside it: the mover picks who to rob.
      this.phase = 'steal';
    }
    this.emit();
  }

  steal(target: number): void {
    check(this.phase === 'steal', 'Nothing to steal now');
    check(this.stealTargets().includes(target), 'You cannot steal from that player');
    this.doSteal(target);
    this.emit();
  }

  private doSteal(target: number): void {
    this.stealFrom(target);
    this.robberDone();
  }

  /** The Robber has moved (and robbed): the turn goes on where it was, before or after its roll. */
  private robberDone(): void {
    this.stormBy = null;
    this.stepDone();
  }

  /** A step a card handed the game is over: the turn goes on where it was, before or after its roll. */
  private stepDone(): void {
    this.stepBy = null;
    this.phase = this.hasRolled ? 'main' : 'roll';
  }

  /** Rush mode: stops placing the free roads of a hall card played on someone else's turn before they are all down (on your own turn, you end it instead). */
  endFreeRoads(): void {
    check(this.phase === 'trailblazer' && this.stepBy !== null, 'There are no free roads to place');
    this.freeRoads = 0;
    this.stepDone();
    this.emit();
  }

  /** Whoever moved the Robber takes 1 random card (a resource or a good) from `target`. */
  private stealFrom(target: number): void {
    const victim = this.players[target];
    const thief = this.players[this.mover];
    const got = this.takeRandom(victim, thief);
    if (!got) return;
    this.stats[thief.id].stolen++;
    this.stats[target].lost++;
    // Everyone sees that a card was taken; only the thief and the victim see which.
    this.addLog('storm', 'steal', { name: thief.name, victim: victim.name, vid: target }, thief.id, { to: [thief.id, target], p: got });
  }

  /** Moves 1 random card, a resource or a good, from one player to another. Null when `from` holds nothing. */
  private takeRandom(from: Player, to: Player): { res: Resource } | { good: Good } | null {
    const pool: TradeCard[] = [...RESOURCES.flatMap((r) => Array<TradeCard>(from.hand[r]).fill(r)), ...GOODS.flatMap((g) => Array<TradeCard>(from.goods[g]).fill(g))];
    if (!pool.length) return null;
    const x = pool[randInt(this.rng, pool.length)];
    if (isGood(x)) {
      from.goods[x]--;
      to.goods[x]++;
      return { good: x };
    }
    from.hand[x]--;
    to.hand[x]++;
    this.stats[to.id].received++;
    return { res: x };
  }

  /** Moves the card `from` holds most of (a resource or a good) to another player. */
  private giveMost(from: Player, to: Player, res: ResourceMap, goods: GoodsMap): boolean {
    const r = mostOf(RESOURCES, from.hand);
    const g = mostOf(GOODS, from.goods);
    if (r && (!g || from.hand[r] >= from.goods[g])) {
      from.hand[r]--;
      to.hand[r]++;
      res[r]++;
      this.stats[to.id].received++;
      return true;
    }
    if (!g) return false;
    from.goods[g]--;
    to.goods[g]++;
    goods[g]++;
    return true;
  }

  private pay(pid: number, kind: BuildKind): void {
    check(this.canAfford(pid, kind), 'Not enough resources');
    const p = this.players[pid];
    const cost = COSTS[kind];
    for (const r of RESOURCES) {
      p.hand[r] -= cost[r] ?? 0;
      this.bank[r] += cost[r] ?? 0;
    }
  }

  /** Free roads and ships are the current player's, or (Rush mode) those of whoever played the card that gave them. */
  private freeBuild(pid: number): boolean {
    return this.phase === 'trailblazer' && pid === this.mover;
  }

  buildRoad(e: number, pid = this.current): void {
    const free = this.freeBuild(pid);
    check(free || this.mayBuild(pid), 'You cannot build now');
    const p = this.players[pid];
    check(p.roadsLeft > 0, 'No roads left');
    check(this.canPlaceRoad(p.id, e), 'A road must connect to your roads or buildings, on land');
    if (!free) this.pay(p.id, 'road');
    this.roads[e] = p.id;
    p.roadsLeft--;
    this.stats[pid].built.road++;
    this.addLog('build', 'road', { name: p.name, free: free ? 1 : 0 }, p.id);
    this.afterEdgeBuilt(e, free, p);
  }

  buildShip(e: number, pid = this.current): void {
    const free = this.freeBuild(pid);
    check(free || this.mayBuild(pid), 'You cannot build now');
    check(this.board.seafaring, 'There are no ships on this map');
    const p = this.players[pid];
    check(p.shipsLeft > 0, 'No ships left');
    check(this.canPlaceShip(p.id, e), this.maelstrom !== null && this.board.edges[e].hexes.includes(this.maelstrom) ? 'The Sea Robber blocks those waters' : 'A ship must sail from your buildings or ships, on open water');
    if (!free) this.pay(p.id, 'ship');
    this.ships[e] = p.id;
    p.shipsLeft--;
    this.stats[pid].built.ship++;
    this.addLog('build', 'ship', { name: p.name, free: free ? 1 : 0 }, p.id);
    this.afterEdgeBuilt(e, free, p);
  }

  private afterEdgeBuilt(e: number, free: boolean, p: Player): void {
    this.explore(e, p);
    if (free) {
      this.freeRoads--;
      if (this.freeRoads <= 0 || (this.validRoadSpots(p.id).length === 0 && this.validShipSpots(p.id).length === 0)) {
        this.freeRoads = 0;
        this.stepDone();
      }
    }
    this.updateLongestRoad();
    this.checkWin(p.id);
    this.emit();
  }

  /** Building next to fog uncovers it; land found that way pays its finder one resource. */
  private explore(e: number, p: Player): void {
    const { edges, vertices } = this.board;
    for (const v of [edges[e].a, edges[e].b]) for (const h of vertices[v].hexes) this.reveal(h, p);
  }

  private reveal(hex: number, p: Player): void {
    const tile = this.fogHidden.get(hex);
    if (!tile) return;
    this.fogHidden.delete(hex);
    const r: FogReveal = { hex, terrain: tile.terrain, number: tile.number };
    this.revealed.push(r);
    revealOnBoard(this.board, r);
    const t = tile.terrain;
    if (!t) {
      this.addLog('explore', 'exploreSea', { name: p.name }, p.id);
    } else if (t === 'gold') {
      this.addLog('explore', 'exploreGold', { name: p.name }, p.id);
      if (this.bankTotal() > 0) this.owesPicks(p, 1, 'gold');
    } else if (isResource(t) && this.bank[t] > 0) {
      this.bank[t]--;
      p.hand[t]++;
      this.stats[p.id].received++;
      this.addLog('explore', 'exploreTake', { name: p.name, terrain: t }, p.id);
    } else {
      this.addLog('explore', 'explore', { name: p.name, terrain: t }, p.id);
    }
  }

  buildOutpost(v: number, pid = this.current): void {
    check(this.mayBuild(pid), 'You cannot build now');
    const p = this.players[pid];
    check(p.outpostsLeft > 0, 'No settlements left');
    check(this.canPlaceOutpost(p.id, v), 'Settlements need a free corner your road or ship reaches, two steps from any building');
    this.pay(p.id, 'outpost');
    const landfall = this.isLandfall(p.id, v);
    this.buildings[v] = { owner: p.id, type: 'outpost' };
    p.outpostsLeft--;
    this.stats[pid].built.outpost++;
    this.addLog('build', 'outpost', { name: p.name }, p.id);
    if (landfall) {
      p.landfalls.push(this.board.vertices[v].hexes.find((h) => this.isLand(h))!);
      this.addLog('explore', 'landfall', { name: p.name }, p.id);
    }
    this.updateLongestRoad(); // a new outpost can cut an opponent's road
    this.checkWin(p.id);
    this.emit();
  }

  buildStronghold(v: number, pid = this.current): void {
    check(this.mayBuild(pid), 'You cannot build now');
    const p = this.players[pid];
    check(this.validStrongholdSpots(p.id).includes(v), 'Cities upgrade one of your settlements');
    this.pay(p.id, 'stronghold');
    this.buildings[v] = { owner: p.id, type: 'stronghold' };
    p.strongholdsLeft--;
    p.outpostsLeft++;
    this.stats[pid].built.stronghold++;
    this.addLog('build', 'stronghold', { name: p.name }, p.id);
    this.checkWin(p.id);
    this.emit();
  }

  // ---------------------------------------------------------------- guards

  recruitGuard(v: number, pid = this.current): void {
    check(this.rules.raiders, 'Knights are not in this game');
    check(this.mayBuild(pid), 'You cannot build now');
    check(this.players[pid].guardsLeft > 0, 'No knights left');
    check(this.guardRoom(pid, 1) > 0, 'No rank 1 knights left');
    check(this.validGuardSpots(pid).includes(v), 'Knights need a free corner your road or ship reaches');
    this.pay(pid, 'guard');
    const p = this.players[pid];
    this.guards[v] = { owner: pid, rank: 1, active: false };
    p.guardsLeft--;
    this.stats[pid].built.guard++;
    this.addLog('build', 'guard', { name: p.name }, pid);
    this.updateLongestRoad(); // a guard can cut an opponent's road
    this.emit();
  }

  promoteGuard(v: number, pid = this.current): void {
    check(this.rules.raiders, 'Knights are not in this game');
    check(this.mayBuild(pid), 'You cannot build now');
    const mine = this.guards[v]?.owner === pid ? this.guards[v] : null;
    check(
      this.validPromoteSpots(pid).includes(v),
      mine && mine.rank < this.maxGuardRank(pid) ? 'No knights of the next rank left' : mine?.rank === 2 ? 'Rank 3 knights need Watch Hall level 3' : 'Pick one of your knights below the top rank',
    );
    this.pay(pid, 'promote');
    const g = this.guards[v]!;
    g.rank++;
    this.addLog('build', 'promote', { name: this.players[pid].name, rank: g.rank }, pid);
    this.emit();
  }

  activateGuard(v: number, pid = this.current): void {
    check(this.rules.raiders, 'Knights are not in this game');
    check(this.mayBuild(pid), 'You cannot build now');
    check(this.validActivateSpots(pid).includes(v), 'Pick one of your knights that is not ready yet');
    this.pay(pid, 'activate');
    this.guards[v]!.active = true;
    this.addLog('build', 'activate', { name: this.players[pid].name }, pid);
    this.emit();
  }

  /** An active guard next to the Storm drives it off: the player moves it (and robs as usual); the guard stands down. */
  chaseStorm(v: number, pid = this.current): void {
    check(this.rules.raiders, 'Knights are not in this game');
    check(this.validChaseSpots(pid).includes(v), 'Pick one of your ready knights next to the Robber');
    this.guards[v]!.active = false;
    this.chasing = true;
    this.stormBy = pid === this.current ? null : pid;
    this.phase = 'storm';
    this.addLog('storm', 'chase', { name: this.players[pid].name }, pid);
    this.emit();
  }

  buildPalisade(v: number, pid = this.current): void {
    check(this.rules.raiders, 'Walls are not in this game');
    check(this.mayBuild(pid), 'You cannot build now');
    check(this.validPalisadeSpots(pid).includes(v), 'Walls go around one of your cities');
    this.pay(pid, 'palisade');
    this.palisades[v] = true;
    this.players[pid].palisadesLeft--;
    this.addLog('build', 'palisade', { name: this.players[pid].name }, pid);
    this.emit();
  }

  // ----------------------------------------------------------------- halls

  /** Raises one of this player's halls a level: level n costs n goods of the hall's kind (no city needed: goods can be traded for). */
  raiseHall(hall: Hall, pid = this.current): void {
    check(this.rules.raiders, 'Halls are not in this game');
    check(this.mayBuild(pid), 'You cannot build now');
    const p = this.players[pid];
    const level = p.halls[hall];
    check(level < HALL.max, 'That hall is at the top level');
    const good = HALL_INFO[hall].good;
    check(p.goods[good] >= level + 1, `You need ${level + 1} ${GOOD_INFO[good].label}`);
    this.raise(pid, hall, level + 1);
    this.emit();
  }

  /** Raises a hall a level for `cost` goods of its kind; the crown follows the levels. */
  private raise(pid: number, hall: Hall, cost: number): void {
    const p = this.players[pid];
    const level = p.halls[hall];
    p.goods[HALL_INFO[hall].good] -= cost;
    p.halls[hall] = level + 1;
    this.addLog('build', 'raiseHall', { name: p.name, hall, n: level + 1 }, pid);
    const holder = this.crowns[hall];
    if (level + 1 >= HALL.crownAt && holder === null) {
      this.crowns[hall] = pid;
      this.addLog('build', 'crown', { name: p.name, hall }, pid);
    } else if (level + 1 === HALL.max && holder !== null && holder !== pid && this.players[holder].halls[hall] < HALL.max) {
      // The top level takes the crown from a holder who stopped below it.
      this.crowns[hall] = pid;
      this.addLog('build', 'crownTake', { name: p.name, hall, from: this.players[holder].name, fid: holder }, pid);
    }
    this.checkWin(pid);
  }

  /**
   * Plays a hall card for `pid`: on their own turn, after the roll (an Alchemist before it; in Rush mode
   * most cards at any moment, see mayPlayHallCard).
   * Cards that need a spot or a choice take it in `vertex` and `params`; a
   * card that would do nothing can still be played, if only to make room in
   * your hand, and does nothing.
   */
  playHallCard(card: HallCard, vertex?: number, params: HallParams = {}, pid = this.current): void {
    const p = this.players[pid];
    check(this.mayPlayHallCard(pid, card), this.hallCardWait(pid, card));
    check(p.hallCards.includes(card), 'You do not have that card');
    const useful = this.hallCardUseful(pid, card);
    // Check the card's choices before spending it.
    if (useful) this.checkHallChoice(pid, card, vertex, params);
    p.hallCards.splice(p.hallCards.indexOf(card), 1);
    this.fixHallDrop(p);
    this.stats[pid].hallCardsPlayed++;
    if (!useful) {
      this.addLog('card', 'hallWasted', { name: p.name, card }, pid);
      this.emit();
      return;
    }
    const others = this.players.filter((o) => o.id !== pid);
    const mine = this.publicVp(pid);
    switch (card) {
      // ------------------------------------------------ Harbor Hall
      case 'peddler': {
        const hex = params.hexes![0];
        const before = this.peddler && this.peddler.owner !== pid ? this.players[this.peddler.owner] : null;
        const terrain = this.board.hexes[hex].terrain ?? 'wasteland';
        // On gold the player names the one resource it trades 2:1.
        const res = terrain === 'gold' ? params.res : undefined;
        this.peddler = res ? { hex, owner: pid, res } : { hex, owner: pid };
        this.addLog('card', 'peddler', { name: p.name, card, terrain, ...(res ? { res } : {}), ...(before ? { from: before.name, fid: before.id } : {}) }, pid);
        break;
      }
      case 'levy': {
        const r = params.res!;
        let n = 0;
        for (const o of others) {
          const k = Math.min(2, o.hand[r]);
          o.hand[r] -= k;
          p.hand[r] += k;
          this.stats[o.id].lost += k;
          n += k;
        }
        this.stats[pid].received += n;
        this.addLog('card', 'levy', { name: p.name, card, res: r, n }, pid);
        break;
      }
      case 'wharf': {
        // The player chose which resource goes to each opponent; each gives back the good they hold most of (none: no swap).
        this.addLog('card', 'hallPlay', { name: p.name, card }, pid);
        for (const o of others) {
          const r = params.gives?.[o.id] ?? null;
          const g = mostOf(GOODS, o.goods);
          if (!r || !g || p.hand[r] <= 0) continue;
          p.hand[r]--;
          o.hand[r]++;
          o.goods[g]--;
          p.goods[g]++;
          // Only the two players see which cards changed hands.
          this.addLog('card', 'wharf', { name: p.name, other: o.name, oid: o.id }, pid, { to: [pid, o.id], p: { res: r, good: g } });
        }
        break;
      }
      case 'broker': {
        const o = this.players[params.player!];
        const res = emptyRes();
        const goods = emptyGoods();
        let n = 0;
        for (let i = 0; i < 2; i++) {
          const got = this.takeRandom(o, p);
          if (!got) break;
          if ('good' in got) goods[got.good]++;
          else res[got.res]++;
          n++;
        }
        this.stats[pid].stolen += n;
        this.stats[o.id].lost += n;
        this.addLog('card', 'broker', { name: p.name, card, victim: o.name, vid: o.id, n }, pid, { to: [pid, o.id], p: { res, goods } });
        break;
      }
      case 'convoy': {
        this.convoy = { pid, card: params.trade! };
        this.addLog('card', 'convoy', { name: p.name, card, x: params.trade! }, pid);
        break;
      }
      case 'bazaar': {
        const g = params.good!;
        const got = emptyGoods();
        for (const o of others) {
          if (o.goods[g] <= 0) continue;
          o.goods[g]--;
          p.goods[g]++;
          got[g]++;
        }
        this.addLog('card', 'hallGain', { name: p.name, card, res: emptyRes(), goods: got }, pid);
        break;
      }
      case 'caravan': {
        for (const g of GOODS) p.goods[g]++;
        this.addLog('card', 'hallGain', { name: p.name, card, res: emptyRes(), goods: { cloth: 1, steel: 1, charts: 1 } }, pid);
        break;
      }
      case 'tribute': {
        // Like a steal, only the two players see which card changed hands.
        const held = this.cardsHeld(p);
        this.addLog('card', 'hallPlay', { name: p.name, card }, pid);
        for (const o of others) {
          if (this.cardsHeld(o) <= held) continue;
          const got = this.takeRandom(o, p);
          if (!got) continue;
          this.stats[o.id].lost++;
          this.addLog('card', 'tribute', { name: p.name, victim: o.name, vid: o.id }, pid, { to: [pid, o.id], p: got });
        }
        break;
      }
      case 'dues':
      case 'assay': {
        const n = card === 'dues' ? Math.min(3, Math.max(1, this.harborCount(pid))) : this.cityCount(pid);
        this.addLog('card', 'hallPicks', { name: p.name, card, n }, pid);
        this.owesPicks(p, n, 'card');
        break;
      }
      // ------------------------------------------------ Watch Hall
      case 'stormcaller': {
        this.addLog('card', 'hallPlay', { name: p.name, card }, pid);
        this.sweep = true;
        this.stormBy = pid === this.current ? null : pid;
        this.phase = 'storm';
        break;
      }
      case 'turncoat': {
        const g = this.guards[vertex!]!;
        const foe = this.players[g.owner];
        this.guards[vertex!] = null;
        foe.guardsLeft++;
        const joins = params.vertex2 !== undefined;
        if (joins) {
          this.guards[params.vertex2!] = { owner: pid, rank: this.turncoatRank(pid, g.rank), active: g.active };
          p.guardsLeft--;
          this.stats[pid].built.guard++;
        }
        this.addLog('card', 'turncoat', { name: p.name, card, other: foe.name, oid: foe.id, joins: joins ? 1 : 0 }, pid);
        this.updateLongestRoad();
        break;
      }
      case 'envoy': {
        const e = params.edge!;
        const owner = this.players[this.roads[e]!];
        this.roads[e] = null;
        owner.roadsLeft++;
        this.addLog('card', 'envoy', { name: p.name, card, other: owner.name, oid: owner.id }, pid);
        this.updateLongestRoad();
        // Your own road can be built again elsewhere, for free.
        if (owner.id === pid && (this.validRoadSpots(pid).length > 0 || this.validShipSpots(pid).length > 0)) {
          this.freeRoads = 1;
          this.freeRoadsBy = 'envoy';
          this.stepBy = pid === this.current ? null : pid;
          this.phase = 'trailblazer';
        }
        break;
      }
      case 'ambush': {
        const g = this.guards[vertex!]!;
        const owner = this.players[g.owner];
        this.guards[vertex!] = null;
        // The guard flees to the free corner on its owner's roads nearest their buildings, or goes home.
        const to = this.guardCorners(owner.id)
          .filter((v) => v !== vertex)
          .reduce<{ v: number; s: number } | null>((best, v) => {
            const score = this.board.vertices[v].neighbors.filter((x) => this.buildings[x]?.owner === owner.id).length;
            return best === null || score > best.s ? { v, s: score } : best;
          }, null);
        if (to) this.guards[to.v] = g;
        else owner.guardsLeft++;
        this.addLog('card', 'ambush', { name: p.name, card, other: owner.name, oid: owner.id, fled: to ? 1 : 0 }, pid);
        this.updateLongestRoad();
        break;
      }
      case 'unrest': {
        const hit = others.filter((o) => this.publicVp(o.id) >= mine && this.cardsHeld(o) >= 2);
        for (const o of hit) this.pendingDiscard[o.id] = Math.floor(this.cardsHeld(o) / 2);
        this.addLog('card', 'unrest', { name: p.name, card, names: hit.map((o) => o.name).join(', ') }, pid);
        if (hit.length) {
          this.discardFor = 'unrest';
          this.phase = 'discard';
        }
        break;
      }
      case 'informer': {
        // The player looks through the other's hall cards, then takes the one they choose.
        const o = this.players[params.player!];
        this.addLog('card', 'informerLook', { name: p.name, card, victim: o.name, vid: o.id }, pid);
        this.informerFrom = o.id;
        this.stepBy = pid === this.current ? null : pid;
        this.phase = 'informer';
        break;
      }
      case 'rally': {
        const ready = this.validActivateSpots(pid);
        for (const v of ready) this.guards[v]!.active = true;
        this.addLog('card', 'hallRally', { name: p.name, card, n: ready.length }, pid);
        break;
      }
      case 'feast': {
        this.addLog('card', 'hallPlay', { name: p.name, card }, pid);
        for (const o of others) {
          if (this.publicVp(o.id) <= mine) continue;
          const res = emptyRes();
          const goods = emptyGoods();
          let n = 0;
          while (n < 2 && this.giveMost(o, p, res, goods)) n++;
          if (n) this.addLog('card', 'feast', { name: p.name, other: o.name, oid: o.id, n }, pid, { to: [pid, o.id], p: { res, goods } });
        }
        break;
      }
      case 'muster': {
        this.addLog('card', 'hallPlay', { name: p.name, card }, pid);
        this.guards[vertex!] = { owner: pid, rank: 1, active: false };
        p.guardsLeft--;
        this.stats[pid].built.guard++;
        this.addLog('build', 'guard', { name: p.name, free: 1 }, pid);
        this.updateLongestRoad();
        break;
      }
      case 'drill': {
        this.addLog('card', 'hallPlay', { name: p.name, card }, pid);
        const g = this.guards[vertex!]!;
        g.rank++;
        this.addLog('build', 'promote', { name: p.name, rank: g.rank, free: 1 }, pid);
        break;
      }
      case 'signal': {
        this.raidTrack = Math.max(0, this.raidTrack - 2);
        this.addLog('card', 'hallSignal', { name: p.name, card, track: this.raidTrack, max: RAID.track }, pid);
        break;
      }
      // ------------------------------------------------ Lore Hall
      case 'omen': {
        this.addLog('card', 'hallPlay', { name: p.name, card }, pid);
        this.roll(params.dice!);
        break;
      }
      case 'scaffold': {
        this.addLog('card', 'hallPlay', { name: p.name, card }, pid);
        const hall = params.hall!;
        this.raise(pid, hall, p.halls[hall]);
        break;
      }
      case 'tinkerer': {
        const [a, b] = params.hexes!;
        const ha = this.board.hexes[a];
        const hb = this.board.hexes[b];
        const na = ha.number!;
        const nb = hb.number!;
        ha.number = nb;
        hb.number = na;
        this.numbers = [...this.numbers.filter(([h]) => h !== a && h !== b), [a, nb], [b, na]];
        this.addLog('card', 'tinker', { name: p.name, card, a: tokenLabel(na), b: tokenLabel(nb) }, pid);
        break;
      }
      case 'canals':
      case 'shafts': {
        const r: Resource = card === 'canals' ? 'grain' : 'iron';
        const tiles = this.board.hexes.filter((h) => h.terrain === r && h.vertices.some((v) => this.buildings[v]?.owner === pid)).length;
        const n = Math.min(2 * tiles, this.bank[r]);
        this.bank[r] -= n;
        p.hand[r] += n;
        this.stats[pid].received += n;
        const got = emptyRes();
        got[r] = n;
        this.addLog('card', 'hallGain', { name: p.name, card, res: got }, pid);
        break;
      }
      case 'blueprints': {
        this.addLog('card', 'hallPlay', { name: p.name, card }, pid);
        for (const r of RESOURCES) {
          const c = BLUEPRINT_COST[r] ?? 0;
          p.hand[r] -= c;
          this.bank[r] += c;
        }
        this.buildings[vertex!] = { owner: pid, type: 'stronghold' };
        p.strongholdsLeft--;
        p.outpostsLeft++;
        this.stats[pid].built.stronghold++;
        this.addLog('build', 'stronghold', { name: p.name }, pid);
        break;
      }
      case 'forge': {
        // Ready guards first (they count against a raid now), then the highest ranks; one at a time, as each fills a rank.
        const picks: number[] = [];
        for (let i = 0; i < 2; i++) {
          const v = this.validPromoteSpots(pid)
            .filter((x) => !picks.includes(x))
            .sort((x, y) => Number(this.guards[y]!.active) - Number(this.guards[x]!.active) || this.guards[y]!.rank - this.guards[x]!.rank)[0];
          if (v === undefined) break;
          this.guards[v]!.rank++;
          picks.push(v);
        }
        this.addLog('card', 'hallForge', { name: p.name, card, n: picks.length }, pid);
        break;
      }
      case 'masonry': {
        this.addLog('card', 'hallPlay', { name: p.name, card }, pid);
        this.palisades[vertex!] = true;
        p.palisadesLeft--;
        this.addLog('build', 'palisade', { name: p.name, free: 1 }, pid);
        break;
      }
      case 'harvest': {
        // Every tile around the city pays 1 of its resource (the Storm's tile and the dunes pay nothing; gold lets you pick).
        const got = emptyRes();
        let gold = 0;
        for (const h of this.board.vertices[vertex!].hexes) {
          const t = this.board.hexes[h].terrain;
          if (h === this.storm || !t) continue;
          if (t === 'gold') gold++;
          else if (isResource(t) && this.bank[t] > 0) {
            this.bank[t]--;
            p.hand[t]++;
            got[t]++;
          }
        }
        this.stats[pid].received += resCount(got);
        this.addLog('card', 'hallGain', { name: p.name, card, res: got }, pid);
        if (gold) this.owesPicks(p, gold, 'gold');
        break;
      }
      case 'scholar': {
        // Surveyors: two free roads (or ships), placed like those of the Two Roads card.
        this.addLog('card', 'hallPlay', { name: p.name, card }, pid);
        this.freeRoads = Math.min(2, p.roadsLeft + p.shipsLeft);
        this.freeRoadsBy = 'scholar';
        this.stepBy = pid === this.current ? null : pid;
        this.phase = 'trailblazer';
        break;
      }
      default:
        this.addLog('card', 'hallPlay', { name: p.name, card }, pid);
    }
    this.checkWin(pid);
    this.emit();
  }

  /** Checks the spot and the choices a hall card is played with. */
  private checkHallChoice(pid: number, card: HallCard, vertex: number | undefined, params: HallParams): void {
    const info = HALL_CARD_INFO[card];
    const spots = info.target ? this.hallCardSpots(pid, card) : [];
    switch (info.target) {
      case undefined:
        break;
      case 'openRoad':
        check(params.edge !== undefined && spots.includes(params.edge), 'Pick one of the glowing roads');
        break;
      case 'hex':
        check(params.hexes?.length === 1 && spots.includes(params.hexes[0]), 'Pick one of the glowing tiles');
        // The peddler on gold trades one resource of the player's choice.
        if (card === 'peddler' && this.board.hexes[params.hexes[0]].terrain === 'gold') {
          check(params.res !== undefined && (RESOURCES as readonly string[]).includes(params.res), 'Choose a resource');
        }
        break;
      case 'twoHexes': {
        const h = params.hexes;
        check(h?.length === 2 && h[0] !== h[1] && h.every((x) => spots.includes(x)), 'Pick two of the glowing tiles');
        break;
      }
      default:
        check(vertex !== undefined && spots.includes(vertex), 'Pick one of the glowing corners');
    }
    switch (info.pick) {
      case 'player':
        check(params.player !== undefined && this.hallVictims(pid, card).includes(params.player), 'Pick one of the players shown');
        break;
      case 'resource':
        check(params.res !== undefined, 'Choose a resource');
        break;
      case 'good':
        check(params.good !== undefined, 'Choose a good');
        break;
      case 'trade':
        check(params.trade !== undefined, 'Choose a resource or a good');
        break;
      case 'hall':
        check(params.hall !== undefined && this.canRaiseHall(pid, params.hall, 1), 'Pick a hall you can raise');
        break;
      case 'dice':
        check(params.dice !== undefined, 'Choose the dice');
        check(!this.sevensRerolled || params.dice[0] + params.dice[1] !== 7, 'No 7 until the raiders first attack');
        break;
      case 'swaps': {
        const gives = params.gives ?? [];
        check(gives.length === this.players.length && !gives[pid] && gives.some((r) => r), 'Choose a resource to give');
        const hand = this.players[pid].hand;
        check(RESOURCES.every((r) => gives.filter((x) => x === r).length <= hand[r]), 'You do not have those cards');
        break;
      }
    }
    if (card === 'turncoat') {
      const free = this.turncoatSpots(pid, vertex!);
      if (free.length) check(params.vertex2 !== undefined && free.includes(params.vertex2), 'Pick a corner for your new knight');
      else check(params.vertex2 === undefined, 'You have no corner for a new knight');
    }
  }

  // ----------------------------------------------------------------- cards

  buyCard(pid = this.current): CardType {
    check(!this.rules.raiders, 'Knights & Raiders has no development cards');
    check(this.mayBuild(pid), 'You cannot buy now');
    check(this.deck.length > 0, 'The development deck is empty');
    const p = this.players[pid];
    this.pay(p.id, 'card');
    const card = this.deck.pop()!;
    // In Rush mode a card can be played as soon as it is bought.
    (this.rules.rushMode ? p.cards : p.freshCards).push(card);
    this.stats[pid].cardsBought++;
    this.addLog('card', 'buyCard', { name: p.name }, p.id);
    this.checkWin(p.id);
    this.emit();
    return card;
  }

  playCard(type: CardType, params: CardParams = {}, pid = this.current): void {
    const p = this.players[pid];
    check(this.playableCards(pid).includes(type), `You cannot play ${CARD_INFO[type].label} now`);
    // Check the card's choices before spending it.
    if (type === 'windfall') {
      const picks = params.resources;
      check(picks && picks.length === 2, 'Choose two resources');
      const want = emptyRes();
      for (const r of picks) want[r]++;
      check(RESOURCES.every((r) => this.bank[r] >= want[r]), 'The bank does not have those');
    }
    if (type === 'embargo') check(params.resource, 'Choose a resource');

    p.cards.splice(p.cards.indexOf(type), 1);
    if (pid === this.current) this.cardPlayed = true;
    else this.offTurnPlayed.push(pid);
    this.stats[pid].cardsPlayed++;

    switch (type) {
      case 'scout': {
        p.scoutsPlayed++;
        this.addLog('card', 'play', { name: p.name, card: type }, p.id);
        this.updateWarden();
        this.phase = 'storm';
        break;
      }
      case 'windfall': {
        const want = emptyRes();
        for (const r of params.resources!) want[r]++;
        for (const r of RESOURCES) {
          this.bank[r] -= want[r];
          p.hand[r] += want[r];
        }
        this.stats[pid].received += 2;
        this.addLog('card', 'windfall', { name: p.name, res: want }, p.id);
        break;
      }
      case 'trailblazer': {
        this.freeRoads = Math.min(2, p.roadsLeft + p.shipsLeft);
        this.freeRoadsBy = 'trailblazer';
        this.phase = 'trailblazer';
        this.addLog('card', 'play', { name: p.name, card: type }, p.id);
        break;
      }
      case 'embargo': {
        const r = params.resource!;
        let taken = 0;
        for (const o of this.players) {
          if (o.id === p.id) continue;
          const n = Math.min(2, o.hand[r]);
          o.hand[r] -= n;
          p.hand[r] += n;
          taken += n;
        }
        this.stats[pid].received += taken;
        this.addLog('card', 'embargo', { name: p.name, res: r, n: taken }, p.id);
        break;
      }
      case 'landmark':
        break;
    }
    this.checkWin(pid);
    this.emit();
  }

  /** Trades with the bank: resources (and, with Guards & Raiders, goods) at the player's best rate. Goods never run out. */
  bankTrade(give: TradeCard, get: TradeCard, pid = this.current): void {
    check(this.mayBuild(pid), pid === this.current ? 'You can only trade after rolling' : 'Wait for your turn');
    check(give !== get, 'Pick two different resources');
    const p = this.players[pid];
    const ratio = this.tradeRatio(p.id, give);
    const label = (x: TradeCard) => (isGood(x) ? GOOD_INFO[x].label : RESOURCE_INFO[x].label);
    check((isGood(give) ? p.goods[give] : p.hand[give]) >= ratio, `You need ${ratio} ${label(give)}`);
    if (!isGood(get)) check(this.bank[get] > 0, `The bank is out of ${label(get)}`);
    if (isGood(give)) p.goods[give] -= ratio;
    else {
      p.hand[give] -= ratio;
      this.bank[give] += ratio;
    }
    if (isGood(get)) p.goods[get]++;
    else {
      p.hand[get]++;
      this.bank[get]--;
      this.stats[pid].received++;
    }
    this.stats[pid].bankTrades++;
    const at = ratio === 4 ? 'bank' : !isGood(give) && this.harborRatio(pid, give) === ratio ? 'harbor' : 'hall';
    this.addLog('trade', 'bankTrade', { name: p.name, ratio, give, get, at }, p.id);
    this.emit();
  }

  // ---------------------------------------------------- trading with players

  /** A player offers a deal to everyone; others accept or decline, then the proposer picks a partner. With Knights & Raiders goods can be part of it. */
  offerTrade(give: Partial<TradeMap>, get: Partial<TradeMap>, pid = this.current): void {
    check(this.mayOffer(pid), pid === this.current ? 'You can only trade after rolling' : 'Wait for your turn');
    const open = this.tradeOffer;
    check(!open || open.from === pid, `${open ? this.players[open.from].name : 'Someone'} has an offer open. Wait for it to close.`);
    const p = this.players[pid];
    const full = (m: Partial<TradeMap>): TradeMap => ({ ...emptyDeal(), ...Object.fromEntries(TRADE_CARDS.map((x) => [x, m[x] ?? 0])) });
    const gives = full(give);
    const gets = full(get);
    // Goods change hands only in a Knights & Raiders game.
    check(this.rules.raiders || GOODS.every((x) => gives[x] === 0 && gets[x] === 0), 'Pick what you give and what you want.');
    check(dealCount(gives) > 0 && dealCount(gets) > 0, 'Both sides must offer something');
    check(TRADE_CARDS.every((x) => gives[x] <= held(p, x)), 'You do not have those cards');
    check(TRADE_CARDS.every((x) => !(gives[x] > 0 && gets[x] > 0)), 'Do not trade a resource for itself');
    this.tradeOffer = {
      id: ++this.tradeSeq,
      from: p.id,
      give: gives,
      get: gets,
      responses: this.players.map(() => null),
    };
    this.addLog('trade', 'offer', { name: p.name, give: { ...gives }, get: { ...gets } }, p.id);
    this.emit();
  }

  respondTrade(pid: number, accept: boolean): void {
    const o = this.tradeOffer;
    check(o && this.tradeOpen(), 'There is no open offer');
    check(pid !== o.from, 'That is your own offer');
    if (accept) {
      const me = this.players[pid];
      check(TRADE_CARDS.every((x) => (o.get[x] ?? 0) <= held(me, x)), 'You do not have the cards they want');
    }
    o.responses[pid] = accept ? 'accept' : 'decline';
    this.emit();
  }

  confirmTrade(partner: number, pid = this.current): void {
    const o = this.tradeOffer;
    check(o && this.tradeOpen(), 'There is no open offer');
    check(o.from === pid, 'That is not your offer');
    check(o.responses[partner] === 'accept', `${this.players[partner].name} has not accepted`);
    this.executeTrade(o.from, partner, o.give, o.get);
    this.tradeOffer = null;
    this.emit();
  }

  cancelTrade(pid = this.current): void {
    check(this.tradeOffer, 'There is no open offer');
    check(this.tradeOffer.from === pid, 'That is not your offer');
    this.tradeOffer = null;
    this.emit();
  }

  private executeTrade(from: number, to: number, give: Partial<TradeMap>, get: Partial<TradeMap>): void {
    check(to !== from, 'Pick another player');
    const a = this.players[from];
    const b = this.players[to];
    check(TRADE_CARDS.every((x) => (give[x] ?? 0) <= held(a, x)), 'You no longer have those cards');
    check(TRADE_CARDS.every((x) => (get[x] ?? 0) <= held(b, x)), `${b.name} no longer has those cards`);
    for (const r of RESOURCES) {
      a.hand[r] += (get[r] ?? 0) - (give[r] ?? 0);
      b.hand[r] += (give[r] ?? 0) - (get[r] ?? 0);
    }
    for (const g of GOODS) {
      a.goods[g] += (get[g] ?? 0) - (give[g] ?? 0);
      b.goods[g] += (give[g] ?? 0) - (get[g] ?? 0);
    }
    this.stats[from].playerTrades++;
    this.stats[to].playerTrades++;
    this.stats[from].received += dealCount(get);
    this.stats[to].received += dealCount(give);
    this.addLog('trade', 'trade', { name: a.name, other: b.name, give: { ...give }, get: { ...get } }, a.id);
  }

  endTurn(): void {
    check(this.phase === 'main' || this.phase === 'trailblazer', 'Finish your current step first');
    // Rush mode: free roads from a card someone else played this turn are theirs to finish.
    check(this.mover === this.current, 'Wait for the free roads to be placed');
    // Everyone picks what the turn paid them before it ends (when a turn timer runs out, autoPick picks for them).
    check(this.players.every((p) => p.goldOwed <= 0), 'Wait for everyone to pick their resources');
    check(this.players.every((p) => p.hallDrop <= 0), 'Wait for everyone to give up their extra hall cards');
    // Cards bought this turn become playable.
    for (const p of this.players) {
      p.cards.push(...p.freshCards);
      p.freshCards = [];
    }
    this.freeRoads = 0;
    this.freeRoadsBy = null;
    this.stepBy = null;
    if (this.convoy?.pid === this.current) this.convoy = null;
    // The current player's offer ends with their turn; in Rush mode others' offers stay open.
    if (this.tradeOffer && (!this.rules.rushMode || this.tradeOffer.from === this.current)) this.tradeOffer = null;
    this.current = (this.current + 1) % this.players.length;
    this.turn++;
    this.phase = 'roll';
    this.hasRolled = false;
    this.cardPlayed = false;
    this.offTurnPlayed = [];
    this.checkWin();
    if ((this.phase as Phase) === 'roll' && this.rollsAlone()) this.roll();
    this.emit();
  }

  // ------------------------------------------------------------ bonuses

  /**
   * The longest chain of this player's roads and ships. A chain cannot pass
   * through an opponent's building or guard, and switches between roads and
   * ships only at one of the player's own buildings.
   */
  longestRoadFor(pid: number): number {
    const { vertices, edges } = this.board;
    const kindOf = (e: number) => (this.roads[e] === pid ? 'road' : this.ships[e] === pid ? 'ship' : null);
    let best = 0;
    let budget = 200_000; // caps the search on huge tangled networks
    const used = new Set<number>();
    const walk = (v: number, len: number, last: 'road' | 'ship' | null) => {
      if (len > best) best = len;
      if (--budget <= 0) return;
      if (len > 0 && this.blockedFor(pid, v)) return; // cannot pass through an opponent
      const b = this.buildings[v];
      const mine = !!b && b.owner === pid;
      for (const e of vertices[v].edges) {
        const k = kindOf(e);
        if (!k || used.has(e) || (last && k !== last && !mine)) continue;
        used.add(e);
        walk(edges[e].a === v ? edges[e].b : edges[e].a, len + 1, k);
        used.delete(e);
      }
    };
    for (const v of vertices) if (v.edges.some((e) => kindOf(e))) walk(v.id, 0, null);
    return best;
  }

  private updateLongestRoad(): void {
    for (const p of this.players) p.longestRoad = this.longestRoadFor(p.id);
    const max = Math.max(...this.players.map((p) => p.longestRoad));
    const prev = this.longestRoadHolder;
    let next: number | null;
    if (max < LONGEST_ROAD_MIN) next = null;
    else {
      const leaders = this.players.filter((p) => p.longestRoad === max).map((p) => p.id);
      if (prev !== null && leaders.includes(prev)) next = prev;
      else next = leaders.length === 1 ? leaders[0] : null;
    }
    if (next !== prev) {
      this.longestRoadHolder = next;
      if (next !== null) this.addLog('build', 'roadTake', { name: this.players[next].name }, next);
      else if (prev !== null) this.addLog('info', 'roadLose', { name: this.players[prev].name }, prev);
    }
  }

  private updateWarden(): void {
    const p = this.currentPlayer;
    if (p.scoutsPlayed < WARDEN_MIN || this.wardenHolder === p.id) return;
    const holder = this.wardenHolder === null ? null : this.players[this.wardenHolder];
    if (!holder || p.scoutsPlayed > holder.scoutsPlayed) {
      this.wardenHolder = p.id;
      this.addLog('card', 'warden', { name: p.name }, p.id);
    }
  }

  /** Ends the game if `pid` has reached the target: on their own turn, or any time in Rush mode. */
  private checkWin(pid = this.current): void {
    if (this.phase === 'setup' || this.winner !== null) return;
    if (this.vp(pid) >= this.targetVp) {
      this.winner = pid;
      this.phase = 'over';
      this.tradeOffer = null;
      this.addLog('win', 'win', { name: this.players[pid].name, vp: this.vp(pid) }, pid);
    }
  }
}
