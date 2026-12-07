import { assembleBoard, paysOn, tokenLabel, type FogTile } from './board';
import { describeRes, logTextEn } from './log-text';
import { buildMap, customProblems, customSpec, effectiveSize } from './maps';
import { makeRng, randInt, rngPosition, shuffle, type Rng } from './rng';
import {
  CARD_INFO,
  CARD_TYPES,
  COSTS,
  DEFAULT_RULES,
  GOODS,
  GOOD_FROM,
  GOOD_INFO,
  HALL,
  HALLS,
  HALL_CARDS,
  HALL_CARD_INFO,
  HALL_INFO,
  RAID,
  RESOURCES,
  RESOURCE_INFO,
  cleanRules,
  emptyGoods,
  emptyHalls,
  emptyRes,
  emptyStats,
  hallDrawTop,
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
  type LogEntry,
  type LogKind,
  type LogParams,
  type Phase,
  type PickFrom,
  type Player,
  type PlayerStats,
  type Resource,
  type ResourceMap,
  type Snapshot,
  type TradeCard,
  type TradeOffer,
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

/** Pieces per player. Targets above 10 VP get more, so the target can still be reached. */
export function pieceCounts(targetVp: number) {
  const extra = Math.max(0, targetVp - 10);
  return {
    roads: 15 + extra * 2,
    ships: 15 + extra * 2,
    outposts: 5 + Math.ceil(extra / 2),
    strongholds: 4 + Math.ceil(extra / 2),
  };
}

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
]);

/** Development cards a Rush-mode player may play outside their own turn. */
const OFF_TURN_CARDS = new Set<CardType>(['windfall', 'embargo']);

function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new GameError(msg);
}

export const resCount = (m: Partial<ResourceMap>) => RESOURCES.reduce((s, r) => s + (m[r] ?? 0), 0);

/** Resource cards a player holds, even when the hand itself is hidden from this viewer. */
export const handSize = (p: Player) => p.handCount ?? resCount(p.hand);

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
  /** The last event die: true when it showed a ship. Null before the first roll, or without raiders. */
  eventShip: boolean | null = null;
  /** The hall the last event die showed, when it showed one. */
  eventHall: Hall | null = null;
  /** Guards & Raiders: who holds each hall's crown (the first to reach the top level). */
  crowns: Record<Hall, number | null> = noCrowns();
  /** Guards & Raiders: the hall decks, face down. */
  hallDecks: Record<Hall, HallCard[]> = { harbor: [], watch: [], lore: [] };
  revealed: FogReveal[] = [];
  storm: number;
  /** The sea robber: blocks new ships on its tile's edges. Null until first summoned. */
  maelstrom: number | null = null;
  /** Which robber moved last, so steals come from the right neighbours. */
  raider: 'storm' | 'maelstrom' = 'storm';
  /** A guard is chasing the Storm: it must move to another land tile. */
  chasing = false;
  phase: Phase = 'setup';
  current: number;
  turn = 0;
  setupOrder: number[];
  setupIndex = 0;
  setupStage: 'outpost' | 'road' = 'outpost';
  setupVertex: number | null = null;
  /** Most recent roll; kept after the turn ends so everyone can see it. */
  dice: [number, number] | null = null;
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

    const pieces = pieceCounts(this.rules.targetVp);
    const raiders = this.rules.raiders;
    this.players = opts.players.map((p, id) => ({
      id,
      name: p.name,
      color: p.color,
      isBot: p.isBot,
      hand: emptyRes(),
      cards: [],
      freshCards: [],
      scoutsPlayed: 0,
      roadsLeft: pieces.roads,
      shipsLeft: this.board.seafaring ? pieces.ships : 0,
      outpostsLeft: pieces.outposts,
      strongholdsLeft: pieces.strongholds,
      guardsLeft: raiders ? RAID.guards : 0,
      palisadesLeft: raiders ? RAID.palisades : 0,
      defender: 0,
      longestRoad: 0,
      homeHexes: [],
      landfalls: [],
      goldOwed: 0,
      pickFrom: null,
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
    for (const fn of this.listeners) fn();
  }

  /** `secret` adds to the line for some players only; the public `text` leaves it out. */
  private addLog(kind: LogKind, k: string, p: LogParams = {}, player?: number, secret?: LogEntry['secret']): void {
    this.log.push({ id: ++this.logSeq, text: logTextEn(k, p), kind, player, k, p, ...(secret ? { secret } : {}) });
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
              cards: [],
              freshCards: [],
              hallCards: [],
              handCount: resCount(p.hand),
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
      eventShip: this.eventShip,
      eventHall: this.eventHall,
      crowns: this.crowns,
      hallDeckCounts: { harbor: this.hallDeckSize('harbor'), watch: this.hallDeckSize('watch'), lore: this.hallDeckSize('lore') },
      revealed: this.revealed,
      storm: this.storm,
      maelstrom: this.maelstrom,
      raider: this.raider,
      chasing: this.chasing,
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
    this.eventShip = s.eventShip ?? null;
    this.eventHall = s.eventHall ?? null;
    this.crowns = s.crowns ?? noCrowns();
    this.hallDecks = { harbor: [], watch: [], lore: [] };
    this.hiddenHallCounts = s.hallDeckCounts ?? { harbor: 0, watch: 0, lore: 0 };
    for (const r of s.revealed) revealOnBoard(this.board, r);
    this.revealed = s.revealed;
    this.storm = s.storm;
    this.maelstrom = s.maelstrom;
    this.raider = s.raider;
    this.chasing = s.chasing ?? false;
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
    const { listeners: _listeners, rng: _rng, fogHidden: _fog, hexAdj: _adj, ...state } = this as unknown as Record<string, unknown>;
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
    const anyTime = a.type === 'discard' || a.type === 'respondTrade' || a.type === 'takeGold';
    const rush = this.rules.rushMode && RUSH_ACTIONS.has(a.type);
    if (!anyTime && !rush) check(pid === this.current, 'Wait for your turn');
    const { vertices, edges, hexes } = this.board;
    const n = this.players.length;
    const corner = (v: unknown) => indexArg(v, vertices.length, 'corner');
    switch (a.type) {
      case 'placeSetupOutpost':
        return this.placeSetupOutpost(corner(a.vertex));
      case 'placeSetupRoad':
        return this.placeSetupRoad(indexArg(a.edge, edges.length, 'edge'));
      case 'roll':
        this.roll();
        return;
      case 'discard':
        return this.discard(pid, resMapArg(a.resources));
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
        return this.offerTrade(resMapArg(a.give), resMapArg(a.get), pid);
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
        return this.chaseStorm(corner(a.vertex));
      case 'buildPalisade':
        return this.buildPalisade(corner(a.vertex), pid);
      case 'raiseHall':
        return this.raiseHall(hallArg(a.hall), pid);
      case 'playHallCard':
        return this.playHallCard(hallCardArg(a.card), a.vertex === undefined ? undefined : corner(a.vertex));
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
    return vp + p.landfalls.length + p.defender + p.honors + this.crownsOf(pid) * HALL.crownVp;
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
      total: this.vp(pid),
    };
  }

  /**
   * May this player build, buy a card or trade with the bank right now? On
   * your own turn that is after rolling; in Rush mode everyone else may too,
   * whenever the game is not waiting on discards or a robber.
   */
  mayBuild(pid: number): boolean {
    if (pid === this.current) return this.phase === 'main';
    return this.rules.rushMode && (this.phase === 'roll' || this.phase === 'main' || this.phase === 'trailblazer');
  }

  /** Can deals between players happen now? On the current player's turn after the roll, or any time in Rush mode. */
  tradeOpen(): boolean {
    return this.phase === 'main' || (this.rules.rushMode && (this.phase === 'roll' || this.phase === 'trailblazer'));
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

  /** Free land corners at the end of this player's roads or ships. */
  validGuardSpots(pid: number): number[] {
    if (!this.rules.raiders || this.players[pid].guardsLeft <= 0) return [];
    return this.board.vertices
      .filter((v) => !this.buildings[v.id] && !this.guards[v.id] && this.vertexOnLand(v.id) && this.reaches(pid, v.id))
      .map((v) => v.id);
  }

  /** The highest rank this player's guards can reach: 3 needs the Watch Hall's ability. */
  maxGuardRank(pid: number): number {
    return this.players[pid].halls.watch >= HALL.ability ? 3 : 2;
  }

  validPromoteSpots(pid: number): number[] {
    const max = this.maxGuardRank(pid);
    return this.guards.flatMap((g, v) => (g && g.owner === pid && g.rank < max ? [v] : []));
  }

  validActivateSpots(pid: number): number[] {
    return this.guards.flatMap((g, v) => (g && g.owner === pid && !g.active ? [v] : []));
  }

  /** Active guards of the current player standing next to the Storm. */
  validChaseSpots(pid: number): number[] {
    if (pid !== this.current || this.phase !== 'main') return [];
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
    if (isGood(card)) return hall ? 2 : 4;
    return Math.min(this.harborRatio(pid, card), hall ? 3 : 4);
  }

  // --------------------------------------------------------- hall queries

  /** How many cities this player has on the board. */
  cityCount(pid: number): number {
    return this.buildings.filter((b) => b?.owner === pid && b.type === 'stronghold').length;
  }

  /** Can this player raise this hall a level right now? It takes a city and as many goods as the new level. */
  canRaiseHall(pid: number, hall: Hall): boolean {
    const p = this.players[pid];
    const level = p.halls[hall];
    return this.rules.raiders && level < HALL.max && this.cityCount(pid) > 0 && p.goods[HALL_INFO[hall].good] >= level + 1;
  }

  /** Hall cards are played on your own turn, after the roll. */
  mayPlayHallCards(pid: number): boolean {
    return this.rules.raiders && pid === this.current && this.phase === 'main';
  }

  /** The corners a hall card can be played on, for cards that need one. */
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
      default:
        return [];
    }
  }

  /** Would this hall card do anything if played now? (It can always be played, if only to make room.) */
  hallCardUseful(pid: number, card: HallCard): boolean {
    const p = this.players[pid];
    if (HALL_CARD_INFO[card].target) return this.hallCardSpots(pid, card).length > 0;
    switch (card) {
      case 'tribute':
        return this.players.some((o) => o.id !== pid && handSize(o) > handSize(p));
      case 'bazaar':
        return this.players.some((o) => o.id !== pid && goodsCount(o.goods) > 0);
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

  /** Under the Nice Robber rule, players with few points are left alone. */
  private sheltered(pid: number): boolean {
    return this.rules.gentleStorm && pid !== this.current && this.publicVp(pid) <= GENTLE_STORM_VP;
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

  /** Players the current player may rob: next to the Storm's buildings, or with ships beside the Maelstrom. */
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
    return [...owners].filter((o) => o !== this.current && handSize(this.players[o]) > 0 && !this.sheltered(o));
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

  /** Players who must act before the game can move on. */
  waitingOn(): number[] {
    if (this.phase === 'over') return [];
    if (this.phase === 'discard') return this.pendingDiscard.flatMap((n, i) => (n > 0 ? [i] : []));
    return [this.current];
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
      if (this.rules.rushMode) this.roll();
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

  roll(forced?: [number, number]): [number, number] {
    check(this.phase === 'roll', 'You cannot roll now');
    const d = forced ?? this.rollDice();
    const sum = d[0] + d[1];
    this.dice = d;
    this.lastRoller = this.current;
    this.hasRolled = true;
    this.rollCounts[sum]++;
    this.lastGains = this.players.map(() => emptyRes());
    const p = this.currentPlayer;
    this.stats[p.id].rolls++;
    if (sum === 7) this.stats[p.id].sevens++;

    if (this.rules.raiders) this.rollEventDie(d);
    if ((this.phase as Phase) === 'over') {
      this.emit();
      return d;
    }

    if (sum === 7) {
      this.addLog('storm', 'roll7', { name: p.name }, p.id);
      this.players.forEach((pl, i) => {
        const total = resCount(pl.hand);
        this.pendingDiscard[i] = total > this.discardLimitFor(i) ? Math.floor(total / 2) : 0;
      });
      this.phase = this.pendingDiscard.some((n) => n > 0) ? 'discard' : 'storm';
    } else {
      const lucky = this.luckyDoubles && d[0] === d[1];
      this.addLog('roll', 'roll', { name: p.name, sum, doubles: lucky ? 1 : 0 }, p.id);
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
      const owners = owed.flatMap((o, i) => (o[r] > 0 ? [i] : []));
      if (total > this.bank[r]) {
        if (owners.length > 1) {
          this.addLog('info', 'bankShort', { res: r });
          continue;
        }
        owed[owners[0]][r] = this.bank[r];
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
   */
  private rollEventDie(d: [number, number]): void {
    const face = randInt(this.rng, 6);
    const ship = face < RAID.shipFaces;
    this.eventShip = ship;
    this.eventHall = ship ? null : HALLS[(face - RAID.shipFaces) % HALLS.length];
    if (!ship) {
      this.drawHallCards(this.eventHall!, d[1]);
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
        // A tie: each top defender draws a card from the hall they have raised highest, if their hand has room.
        for (const p of leaders) {
          this.addLog('raid', 'defenderTie', { name: p.name }, p.id);
          const hall = this.tieHall(p);
          if (hall && p.hallCards.length < HALL.hand) this.giveHallCard(p, hall);
          if ((this.phase as Phase) === 'over') break;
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

  /** Hands out cards from a hall's deck to everyone whose level reaches the red die, starting with the player whose turn it is. */
  private drawHallCards(hall: Hall, red: number): void {
    const n = this.players.length;
    for (let i = 0; i < n; i++) {
      const p = this.players[(this.current + i) % n];
      if (red > hallDrawTop(p.halls[hall]) || p.hallCards.length >= HALL.hand) continue;
      if (!this.giveHallCard(p, hall)) return;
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
    }
    return true;
  }

  /** The hall a tied defender draws from: the one they have raised highest, then the one with the most cards left. */
  private tieHall(p: Player): Hall | null {
    let best: Hall | null = null;
    for (const h of HALLS) {
      const left = this.hallDecks[h].length;
      if (!left) continue;
      if (best === null || p.halls[h] > p.halls[best] || (p.halls[h] === p.halls[best] && left > this.hallDecks[best].length)) best = h;
    }
    return best;
  }

  /** A raid hits this player: a palisade breaks if they have one, otherwise a stronghold falls. */
  private sack(p: Player): void {
    const walled = this.palisades.findIndex((w, v) => w && this.buildings[v]?.owner === p.id);
    if (walled >= 0) {
      this.palisades[walled] = false;
      p.palisadesLeft++;
      this.addLog('raid', 'palisadeLost', { name: p.name }, p.id);
      return;
    }
    const v = this.buildings.findLastIndex((b) => b?.owner === p.id && b.type === 'stronghold');
    if (v < 0) return;
    p.strongholdsLeft++;
    if (p.outpostsLeft > 0) {
      p.outpostsLeft--;
      this.buildings[v] = { owner: p.id, type: 'outpost' };
      this.addLog('raid', 'sacked', { name: p.name }, p.id);
    } else {
      this.buildings[v] = null;
      this.addLog('raid', 'razed', { name: p.name }, p.id);
    }
  }

  // ------------------------------------------------------------------ gold

  private bankTotal(): number {
    return resCount(this.bank);
  }

  /** This player may pick `n` resources from the bank: from gold, the Lore Hall or a hall card. */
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

  /** Gold nobody claimed in time is picked for them. */
  private settleGold(): void {
    for (const p of this.players) {
      if (p.goldOwed <= 0) continue;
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

  discard(pid: number, res: Partial<ResourceMap>): void {
    check(this.phase === 'discard' && this.pendingDiscard[pid] > 0, 'No discard needed');
    const p = this.players[pid];
    check(resCount(res) === this.pendingDiscard[pid], `Discard exactly ${this.pendingDiscard[pid]} cards`);
    check(RESOURCES.every((r) => (res[r] ?? 0) >= 0 && (res[r] ?? 0) <= p.hand[r]), 'You do not have those cards');
    for (const r of RESOURCES) {
      p.hand[r] -= res[r] ?? 0;
      this.bank[r] += res[r] ?? 0;
    }
    this.stats[pid].discarded += resCount(res);
    this.addLog('storm', 'discard', { name: p.name, res: { ...res } }, pid);
    this.pendingDiscard[pid] = 0;
    if (this.pendingDiscard.every((n) => n === 0)) this.phase = 'storm';
    this.emit();
  }

  /** Moves the Storm to a land tile, or (on sea maps) the Maelstrom to an open-sea tile. */
  moveStorm(hex: number): void {
    check(this.phase === 'storm', 'You cannot move the Storm now');
    const h = this.board.hexes[hex];
    if (h.kind === 'sea') {
      check(!this.chasing, 'Your guard chases the Storm: pick a land tile');
      check(this.maelstromSpots().includes(hex), this.board.seafaring ? 'Pick another sea tile for the Maelstrom' : 'There is no Maelstrom on this map');
      this.maelstrom = hex;
      this.raider = 'maelstrom';
      this.addLog('storm', 'maelstrom', { name: this.currentPlayer.name }, this.current);
    } else {
      check(this.stormSpots().includes(hex), this.rules.gentleStorm ? 'Pick another land tile: the Storm spares players with 2 VP or less' : 'The Storm must move to a new land tile');
      this.storm = hex;
      this.raider = 'storm';
      this.addLog('storm', 'stormTo', { name: this.currentPlayer.name, num: h.number === null ? 0 : tokenLabel(h.number), dunes: h.terrain === 'wasteland' ? 1 : 0 }, this.current);
    }
    this.chasing = false;
    const targets = this.stealTargets();
    if (targets.length === 1) {
      this.doSteal(targets[0]);
    } else if (targets.length > 1) {
      this.phase = 'steal';
    } else {
      this.phase = this.hasRolled ? 'main' : 'roll';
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
    const victim = this.players[target];
    const pool = RESOURCES.flatMap((r) => Array<Resource>(victim.hand[r]).fill(r));
    const thief = this.currentPlayer;
    if (pool.length > 0) {
      const r = pool[randInt(this.rng, pool.length)];
      victim.hand[r]--;
      thief.hand[r]++;
      this.stats[thief.id].stolen++;
      this.stats[thief.id].received++;
      this.stats[target].lost++;
      // Everyone sees that a card was taken; only the thief and the victim see which.
      this.addLog('storm', 'steal', { name: thief.name, victim: victim.name, vid: target }, thief.id, { to: [thief.id, target], p: { res: r } });
    }
    this.phase = this.hasRolled ? 'main' : 'roll';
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

  /** Trailblazer roads and ships are the current player's, and free. */
  private freeBuild(pid: number): boolean {
    return this.phase === 'trailblazer' && pid === this.current;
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
    check(this.canPlaceShip(p.id, e), this.maelstrom !== null && this.board.edges[e].hexes.includes(this.maelstrom) ? 'The Maelstrom blocks those waters' : 'A ship must sail from your buildings or ships, on open water');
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
        this.phase = 'main';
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
    check(this.rules.raiders, 'Guards are not in this game');
    check(this.mayBuild(pid), 'You cannot build now');
    check(this.players[pid].guardsLeft > 0, 'No guards left');
    check(this.validGuardSpots(pid).includes(v), 'Guards need a free corner your road or ship reaches');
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
    check(this.rules.raiders, 'Guards are not in this game');
    check(this.mayBuild(pid), 'You cannot build now');
    check(this.validPromoteSpots(pid).includes(v), this.guards[v]?.owner === pid && this.guards[v]!.rank === 2 ? 'Rank 3 guards need Watch Hall level 3' : 'Pick one of your guards below the top rank');
    this.pay(pid, 'promote');
    const g = this.guards[v]!;
    g.rank++;
    this.addLog('build', 'promote', { name: this.players[pid].name, rank: g.rank }, pid);
    this.emit();
  }

  activateGuard(v: number, pid = this.current): void {
    check(this.rules.raiders, 'Guards are not in this game');
    check(this.mayBuild(pid), 'You cannot build now');
    check(this.validActivateSpots(pid).includes(v), 'Pick one of your guards that is not ready yet');
    this.pay(pid, 'activate');
    this.guards[v]!.active = true;
    this.addLog('build', 'activate', { name: this.players[pid].name }, pid);
    this.emit();
  }

  /** An active guard next to the Storm drives it off: the player moves it (and robs as usual); the guard stands down. */
  chaseStorm(v: number): void {
    check(this.rules.raiders, 'Guards are not in this game');
    check(this.validChaseSpots(this.current).includes(v), 'Pick one of your ready guards next to the Storm');
    this.guards[v]!.active = false;
    this.chasing = true;
    this.phase = 'storm';
    this.addLog('storm', 'chase', { name: this.currentPlayer.name }, this.current);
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

  /** Raises one of this player's halls a level: level n costs n goods of the hall's kind, and needs a city. */
  raiseHall(hall: Hall, pid = this.current): void {
    check(this.rules.raiders, 'Halls are not in this game');
    check(this.mayBuild(pid), 'You cannot build now');
    const p = this.players[pid];
    const level = p.halls[hall];
    check(level < HALL.max, 'That hall is at the top level');
    check(this.cityCount(pid) > 0, 'Raising a hall needs a city');
    const good = HALL_INFO[hall].good;
    check(p.goods[good] >= level + 1, `You need ${level + 1} ${GOOD_INFO[good].label}`);
    p.goods[good] -= level + 1;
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
    this.emit();
  }

  /**
   * Plays a hall card on your own turn, after the roll. Cards that need a
   * corner take one of `hallCardSpots`; with no spot left the card can still
   * be played, if only to make room in your hand, and does nothing.
   */
  playHallCard(card: HallCard, vertex?: number): void {
    const pid = this.current;
    const p = this.players[pid];
    check(this.mayPlayHallCards(pid), 'Hall cards are played on your turn, after the roll');
    check(p.hallCards.includes(card), 'You do not have that card');
    const target = HALL_CARD_INFO[card].target;
    const spots = target ? this.hallCardSpots(pid, card) : [];
    if (target && spots.length) check(vertex !== undefined && spots.includes(vertex), 'Pick one of the glowing corners');
    const useful = this.hallCardUseful(pid, card);
    p.hallCards.splice(p.hallCards.indexOf(card), 1);
    this.stats[pid].hallCardsPlayed++;
    if (!useful) {
      this.addLog('card', 'hallWasted', { name: p.name, card }, pid);
      this.emit();
      return;
    }
    const others = this.players.filter((o) => o.id !== pid);
    switch (card) {
      case 'caravan': {
        for (const g of GOODS) p.goods[g]++;
        this.addLog('card', 'hallGain', { name: p.name, card, res: emptyRes(), goods: { cloth: 1, steel: 1, charts: 1 } }, pid);
        break;
      }
      case 'tribute': {
        // Like a steal, only the two players see which card changed hands.
        const mine = resCount(p.hand);
        this.addLog('card', 'hallPlay', { name: p.name, card }, pid);
        for (const o of others) {
          if (resCount(o.hand) <= mine) continue;
          const pool = RESOURCES.flatMap((r) => Array<Resource>(o.hand[r]).fill(r));
          const r = pool[randInt(this.rng, pool.length)];
          o.hand[r]--;
          p.hand[r]++;
          this.stats[o.id].lost++;
          this.stats[pid].received++;
          this.addLog('card', 'tribute', { name: p.name, victim: o.name, vid: o.id }, pid, { to: [pid, o.id], p: { res: r } });
        }
        break;
      }
      case 'bazaar': {
        const got = emptyGoods();
        for (const o of others) {
          const g = GOODS.reduce<Good | null>((best, x) => (o.goods[x] > 0 && (best === null || o.goods[x] > o.goods[best]) ? x : best), null);
          if (!g) continue;
          o.goods[g]--;
          p.goods[g]++;
          got[g]++;
        }
        this.addLog('card', 'hallGain', { name: p.name, card, res: emptyRes(), goods: got }, pid);
        break;
      }
      case 'dues':
      case 'assay': {
        const n = card === 'dues' ? Math.min(3, Math.max(1, this.harborCount(pid))) : this.cityCount(pid);
        this.addLog('card', 'hallPicks', { name: p.name, card, n }, pid);
        this.owesPicks(p, n, 'card');
        break;
      }
      case 'rally': {
        const ready = this.guards
          .flatMap((g, v) => (g && g.owner === pid && !g.active ? [v] : []))
          .sort((a, b) => this.guards[b]!.rank - this.guards[a]!.rank)
          .slice(0, 2);
        for (const v of ready) this.guards[v]!.active = true;
        this.addLog('card', 'hallRally', { name: p.name, card, n: ready.length }, pid);
        break;
      }
      case 'signal': {
        this.raidTrack = Math.max(0, this.raidTrack - 2);
        this.addLog('card', 'hallSignal', { name: p.name, card, track: this.raidTrack, max: RAID.track }, pid);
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
        this.phase = 'trailblazer';
        break;
      }
      default:
        this.addLog('card', 'hallPlay', { name: p.name, card }, pid);
    }
    this.checkWin(pid);
    this.emit();
  }

  // ----------------------------------------------------------------- cards

  buyCard(pid = this.current): CardType {
    check(!this.rules.raiders, 'Guards & Raiders has no development cards');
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

  /** A player offers a deal to everyone; others accept or decline, then the proposer picks a partner. */
  offerTrade(give: Partial<ResourceMap>, get: Partial<ResourceMap>, pid = this.current): void {
    check(this.mayOffer(pid), pid === this.current ? 'You can only trade after rolling' : 'Wait for your turn');
    const open = this.tradeOffer;
    check(!open || open.from === pid, `${open ? this.players[open.from].name : 'Someone'} has an offer open. Wait for it to close.`);
    const p = this.players[pid];
    check(resCount(give) > 0 && resCount(get) > 0, 'Both sides must offer something');
    check(RESOURCES.every((r) => (give[r] ?? 0) <= p.hand[r]), 'You do not have those cards');
    check(RESOURCES.every((r) => !((give[r] ?? 0) > 0 && (get[r] ?? 0) > 0)), 'Do not trade a resource for itself');
    const full = (m: Partial<ResourceMap>) => ({ ...emptyRes(), ...Object.fromEntries(RESOURCES.map((r) => [r, m[r] ?? 0])) });
    this.tradeOffer = {
      id: ++this.tradeSeq,
      from: p.id,
      give: full(give),
      get: full(get),
      responses: this.players.map(() => null),
    };
    this.addLog('trade', 'offer', { name: p.name, give: full(give), get: full(get) }, p.id);
    this.emit();
  }

  respondTrade(pid: number, accept: boolean): void {
    const o = this.tradeOffer;
    check(o && this.tradeOpen(), 'There is no open offer');
    check(pid !== o.from, 'That is your own offer');
    if (accept) {
      check(RESOURCES.every((r) => o.get[r] <= this.players[pid].hand[r]), 'You do not have the cards they want');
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

  private executeTrade(from: number, to: number, give: ResourceMap, get: ResourceMap): void {
    check(to !== from, 'Pick another player');
    const a = this.players[from];
    const b = this.players[to];
    check(RESOURCES.every((r) => give[r] <= a.hand[r]), 'You no longer have those cards');
    check(RESOURCES.every((r) => get[r] <= b.hand[r]), `${b.name} no longer has those cards`);
    for (const r of RESOURCES) {
      a.hand[r] += get[r] - give[r];
      b.hand[r] += give[r] - get[r];
    }
    this.stats[from].playerTrades++;
    this.stats[to].playerTrades++;
    this.stats[from].received += resCount(get);
    this.stats[to].received += resCount(give);
    this.addLog('trade', 'trade', { name: a.name, other: b.name, give: { ...give }, get: { ...get } }, a.id);
  }

  endTurn(): void {
    check(this.phase === 'main' || this.phase === 'trailblazer', 'Finish your current step first');
    // Cards bought this turn become playable.
    for (const p of this.players) {
      p.cards.push(...p.freshCards);
      p.freshCards = [];
    }
    this.settleGold();
    this.freeRoads = 0;
    // The current player's offer ends with their turn; in Rush mode others' offers stay open.
    if (this.tradeOffer && (!this.rules.rushMode || this.tradeOffer.from === this.current)) this.tradeOffer = null;
    this.current = (this.current + 1) % this.players.length;
    this.turn++;
    this.phase = 'roll';
    this.hasRolled = false;
    this.cardPlayed = false;
    this.offTurnPlayed = [];
    this.checkWin();
    // Rush mode: the dice roll by themselves.
    if (this.rules.rushMode && (this.phase as Phase) === 'roll') this.roll();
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
