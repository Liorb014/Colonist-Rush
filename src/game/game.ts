import { assembleBoard, type FogTile } from './board';
import { buildMap, customProblems, customSpec, effectiveSize } from './maps';
import { makeRng, randInt, shuffle, type Rng } from './rng';
import {
  CARD_INFO,
  COSTS,
  DEFAULT_RULES,
  RESOURCES,
  RESOURCE_INFO,
  TERRAIN_INFO,
  cleanRules,
  emptyRes,
  isResource,
  type Action,
  type Board,
  type BuildKind,
  type Building,
  type CardParams,
  type CardType,
  type FogReveal,
  type GameOptions,
  type GameRules,
  type LogEntry,
  type LogKind,
  type Phase,
  type Player,
  type Resource,
  type ResourceMap,
  type Snapshot,
  type TradeOffer,
} from './types';

export const LONGEST_ROAD_MIN = 5;
export const WARDEN_MIN = 3;
/** Players with this many public VP or fewer are sheltered from a Gentle Storm. */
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

/** Cards of each resource in the bank at the start. */
export function bankSize(players: number, targetVp: number): number {
  return 19 + (players > 4 ? 5 : 0) + (targetVp > 15 ? 5 : 0);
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

/** What anyone may do at any time in Rush mode. */
const RUSH_ACTIONS = new Set<Action['type']>(['buildRoad', 'buildShip', 'buildOutpost', 'buildStronghold', 'buyCard', 'bankTrade']);

function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new GameError(msg);
}

export const resCount = (m: Partial<ResourceMap>) => RESOURCES.reduce((s, r) => s + (m[r] ?? 0), 0);

/** Resource cards a player holds, even when the hand itself is hidden from this viewer. */
export const handSize = (p: Player) => p.handCount ?? resCount(p.hand);

/** Development cards a player holds, even when the cards themselves are hidden from this viewer. */
export const cardTotal = (p: Player) => p.cardCount ?? p.cards.length + p.freshCards.length;

export function describeRes(m: Partial<ResourceMap>): string {
  const parts = RESOURCES.filter((r) => (m[r] ?? 0) > 0).map((r) => `${m[r]} ${RESOURCE_INFO[r].icon}`);
  return parts.length ? parts.join(' ') : 'nothing';
}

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
  revealed: FogReveal[] = [];
  storm: number;
  /** The sea robber: blocks new ships on its tile's edges. Null until first summoned. */
  maelstrom: number | null = null;
  /** Which robber moved last, so steals come from the right neighbours. */
  raider: 'storm' | 'maelstrom' = 'storm';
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
  /** An open offer from the current player to everyone else. */
  tradeOffer: TradeOffer | null = null;

  private rng: Rng;
  private listeners = new Set<() => void>();
  private logSeq = 0;
  private tradeSeq = 0;
  /** On a client copy of an online game the deck is hidden; only its size is known. */
  private hiddenDeckCount: number | null = null;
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
        built = assembleBoard(customSpec(this.rules.customMap!, this.rng), this.rng);
      } else {
        built = buildMap(this.rules.map, effectiveSize(this.rules.size, n), this.rng);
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
      longestRoad: 0,
      homeHexes: [],
      landfalls: [],
      goldOwed: 0,
    }));
    this.buildings = Array(this.board.vertices.length).fill(null);
    this.roads = Array(this.board.edges.length).fill(null);
    this.ships = Array(this.board.edges.length).fill(null);
    const land = this.board.hexes.filter((h) => h.kind === 'land');
    this.storm = (land.find((h) => h.terrain === 'wasteland') ?? land[0]).id;
    this.pendingDiscard = Array(n).fill(0);
    this.lastGains = this.players.map(() => emptyRes());
    this.deck = shuffle(buildDeck(n, this.rules.targetVp), this.rng);
    this.bankStart = bankSize(n, this.rules.targetVp);
    this.bank = { timber: this.bankStart, clay: this.bankStart, fiber: this.bankStart, grain: this.bankStart, iron: this.bankStart };

    const first = randInt(this.rng, n);
    const order = Array.from({ length: n }, (_, i) => (first + i) % n);
    this.setupOrder = [...order, ...[...order].reverse()];
    this.current = this.setupOrder[0];
    this.addLog(`${this.players[first].name} places first.`, 'info');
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

  private addLog(text: string, kind: LogKind, player?: number): void {
    this.log.push({ id: ++this.logSeq, text, kind, player });
    if (this.log.length > 300) this.log.shift();
  }

  /** Adds a line to the game log from outside the rules (for example, a player disconnecting). */
  announce(text: string, player?: number): void {
    this.addLog(text, 'info', player);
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
          : { ...p, hand: emptyRes(), cards: [], freshCards: [], handCount: resCount(p.hand), cardCount: p.cards.length + p.freshCards.length },
      ),
      buildings: this.buildings,
      roads: this.roads,
      ships: this.ships,
      revealed: this.revealed,
      storm: this.storm,
      maelstrom: this.maelstrom,
      raider: this.raider,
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
      pendingDiscard: this.pendingDiscard,
      freeRoads: this.freeRoads,
      deckCount: this.deckSize,
      bank: this.bank,
      longestRoadHolder: this.longestRoadHolder,
      wardenHolder: this.wardenHolder,
      winner: this.winner,
      log: this.log.slice(-LOG_SYNC),
      rollCounts: this.rollCounts,
      lastGains: this.lastGains,
      tradeOffer: this.tradeOffer,
    };
  }

  /** Overwrites this game's state with a snapshot (used by online clients). */
  applySnapshot(s: Snapshot): void {
    this.rules = s.rules;
    this.players.splice(0, this.players.length, ...s.players);
    this.buildings = s.buildings;
    this.roads = s.roads;
    this.ships = s.ships;
    for (const r of s.revealed) revealOnBoard(this.board, r);
    this.revealed = s.revealed;
    this.storm = s.storm;
    this.maelstrom = s.maelstrom;
    this.raider = s.raider;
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
    switch (a.type) {
      case 'placeSetupOutpost':
        return this.placeSetupOutpost(indexArg(a.vertex, vertices.length, 'corner'));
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
        return this.buildOutpost(indexArg(a.vertex, vertices.length, 'corner'), pid);
      case 'buildStronghold':
        return this.buildStronghold(indexArg(a.vertex, vertices.length, 'corner'), pid);
      case 'buyCard':
        this.buyCard(pid);
        return;
      case 'takeGold':
        return this.takeGold(pid, resMapArg(a.resources));
      case 'playCard':
        return this.playCard(cardArg(a.card), paramsArg(a.params));
      case 'bankTrade':
        return this.bankTrade(resArg(a.give), resArg(a.get), pid);
      case 'offerTrade':
        return this.offerTrade(resMapArg(a.give), resMapArg(a.get));
      case 'respondTrade':
        return this.respondTrade(pid, a.accept === true);
      case 'confirmTrade':
        return this.confirmTrade(indexArg(a.with, n, 'player'));
      case 'cancelTrade':
        return this.cancelTrade();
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

  publicVp(pid: number): number {
    let vp = 0;
    for (const b of this.buildings) if (b && b.owner === pid) vp += b.type === 'stronghold' ? 2 : 1;
    if (this.longestRoadHolder === pid) vp += 2;
    if (this.wardenHolder === pid) vp += 2;
    return vp + this.players[pid].landfalls.length;
  }

  vp(pid: number): number {
    const p = this.players[pid];
    const landmarks = [...p.cards, ...p.freshCards].filter((c) => c === 'landmark').length;
    return this.publicVp(pid) + landmarks;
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

  canAfford(pid: number, kind: BuildKind): boolean {
    const hand = this.players[pid].hand;
    const cost = COSTS[kind];
    return RESOURCES.every((r) => hand[r] >= (cost[r] ?? 0));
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

  /** A land corner with no building on it or next to it. */
  isOpenCorner(v: number): boolean {
    if (this.buildings[v] || !this.vertexOnLand(v)) return false;
    return this.board.vertices[v].neighbors.every((n) => !this.buildings[n]);
  }

  /** Where a setup outpost may go: open corners on home tiles (or any open corner, if home is full). */
  setupSpots(): number[] {
    const open = this.board.vertices.filter((v) => this.isOpenCorner(v.id));
    const home = open.filter((v) => v.hexes.some((h) => this.isLand(h) && this.board.hexes[h].home));
    return (home.length ? home : open).map((v) => v.id);
  }

  canPlaceOutpost(pid: number, v: number, setup = this.phase === 'setup'): boolean {
    if (setup) return this.setupSpots().includes(v);
    if (!this.isOpenCorner(v)) return false;
    return this.board.vertices[v].edges.some((e) => this.roads[e] === pid || this.ships[e] === pid);
  }

  canPlaceRoad(pid: number, e: number): boolean {
    if (this.edgeTaken(e) || !this.edgeOnLand(e)) return false;
    const edge = this.board.edges[e];
    if (this.phase === 'setup') return edge.a === this.setupVertex || edge.b === this.setupVertex;
    for (const v of [edge.a, edge.b]) {
      const b = this.buildings[v];
      if (b && b.owner === pid) return true;
      if (b && b.owner !== pid) continue; // an opponent's building cuts the path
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
      if (b && b.owner !== pid) continue;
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

  tradeRatio(pid: number, res: Resource): number {
    let ratio = 4;
    this.board.vertices.forEach((v, id) => {
      if (!v.harbor || this.buildings[id]?.owner !== pid) return;
      if (v.harbor === res) ratio = Math.min(ratio, 2);
      else if (v.harbor === 'any') ratio = Math.min(ratio, 3);
    });
    return ratio;
  }

  /** Under a Gentle Storm, players with few points are left alone. */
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

  /** Open-sea tiles the Maelstrom may move to (sea maps only). */
  maelstromSpots(): number[] {
    if (!this.board.seafaring) return [];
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
    if (pid !== this.current || this.cardPlayed) return [];
    const p = this.players[pid];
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
    check(this.phase === 'setup' && this.setupStage === 'outpost', 'Not time to place an outpost');
    check(this.canPlaceOutpost(this.current, v, true), 'Pick an open corner on a starting island, two steps from any building');
    const p = this.currentPlayer;
    this.buildings[v] = { owner: p.id, type: 'outpost' };
    p.outpostsLeft--;
    p.homeHexes.push(this.board.vertices[v].hexes.find((h) => this.isLand(h))!);
    this.setupVertex = v;
    this.setupStage = 'road';

    const secondRound = this.setupIndex >= this.players.length;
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
      this.addLog(`${p.name} founds a second outpost and collects ${describeRes(gained)}.`, 'build', p.id);
      if (gold) this.owesGold(p, gold);
    } else {
      this.addLog(`${p.name} founds an outpost.`, 'build', p.id);
    }
    this.emit();
  }

  placeSetupRoad(e: number): void {
    check(this.phase === 'setup' && this.setupStage === 'road', 'Not time to place a road');
    check(this.canPlaceRoad(this.current, e), 'The road must touch the outpost you just placed');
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
      this.addLog(`The island is settled. ${this.currentPlayer.name} rolls first.`, 'info');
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

    if (sum === 7) {
      this.addLog(`${p.name} rolls 7. A Storm rolls in!`, 'storm', p.id);
      this.players.forEach((pl, i) => {
        const total = resCount(pl.hand);
        this.pendingDiscard[i] = total > this.rules.discardLimit ? Math.floor(total / 2) : 0;
      });
      this.phase = this.pendingDiscard.some((n) => n > 0) ? 'discard' : 'storm';
    } else {
      const lucky = this.luckyDoubles && d[0] === d[1];
      this.addLog(`${p.name} rolls ${sum}${lucky ? ' (doubles)' : ''}.`, 'roll', p.id);
      if (lucky) this.addLog(`Lucky doubles! Every tile showing ${sum} pays out twice.`, 'lucky');
      this.produce(sum, lucky ? 2 : 1);
      this.phase = 'main';
    }
    this.emit();
    return d;
  }

  private produce(sum: number, multiplier: number): void {
    const owed = this.players.map(() => emptyRes());
    const gold = this.players.map(() => 0);
    for (const h of this.board.hexes) {
      const t = h.terrain;
      if (h.number !== sum || h.id === this.storm || !t || t === 'wasteland') continue;
      for (const v of h.vertices) {
        const b = this.buildings[v];
        if (!b) continue;
        const n = (b.type === 'stronghold' ? 2 : 1) * multiplier;
        if (t === 'gold') gold[b.owner] += n;
        else owed[b.owner][t] += n;
      }
    }
    for (const r of RESOURCES) {
      const total = owed.reduce((s, o) => s + o[r], 0);
      if (total === 0) continue;
      const owners = owed.flatMap((o, i) => (o[r] > 0 ? [i] : []));
      if (total > this.bank[r]) {
        if (owners.length > 1) {
          this.addLog(`The bank is short of ${RESOURCE_INFO[r].label}, so nobody gets any.`, 'info');
          continue;
        }
        owed[owners[0]][r] = this.bank[r];
      }
      for (const i of owners) {
        this.players[i].hand[r] += owed[i][r];
        this.lastGains[i][r] += owed[i][r];
        this.bank[r] -= owed[i][r];
      }
    }
    this.players.forEach((pl, i) => {
      if (resCount(this.lastGains[i]) > 0) this.addLog(`${pl.name} collects ${describeRes(this.lastGains[i])}.`, 'roll', i);
      if (gold[i]) this.owesGold(pl, gold[i]);
    });
  }

  // ------------------------------------------------------------------ gold

  private bankTotal(): number {
    return resCount(this.bank);
  }

  private owesGold(p: Player, n: number): void {
    p.goldOwed += n;
    this.addLog(`${p.name} strikes gold: ${n} resource${n === 1 ? '' : 's'} of their choice.`, 'gold', p.id);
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
    p.goldOwed = 0;
    if (n) this.addLog(`${p.name} takes ${describeRes(res)} from the gold.`, 'gold', pid);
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
      p.goldOwed = 0;
      if (resCount(pick)) this.addLog(`${p.name}'s gold turns into ${describeRes(pick)}.`, 'gold', p.id);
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
    this.addLog(`${p.name} loses ${describeRes(res)} to the Storm.`, 'storm', pid);
    this.pendingDiscard[pid] = 0;
    if (this.pendingDiscard.every((n) => n === 0)) this.phase = 'storm';
    this.emit();
  }

  /** Moves the Storm to a land tile, or (on sea maps) the Maelstrom to an open-sea tile. */
  moveStorm(hex: number): void {
    check(this.phase === 'storm', 'You cannot move the Storm now');
    const h = this.board.hexes[hex];
    if (h.kind === 'sea') {
      check(this.maelstromSpots().includes(hex), this.board.seafaring ? 'Pick another sea tile for the Maelstrom' : 'There is no Maelstrom on this map');
      this.maelstrom = hex;
      this.raider = 'maelstrom';
      this.addLog(`${this.currentPlayer.name} stirs up the Maelstrom at sea.`, 'storm', this.current);
    } else {
      check(this.stormSpots().includes(hex), this.rules.gentleStorm ? 'Pick another land tile: the Storm spares players with 2 VP or less' : 'The Storm must move to a new land tile');
      this.storm = hex;
      this.raider = 'storm';
      this.addLog(`${this.currentPlayer.name} sends the Storm to ${h.number ?? (h.terrain === 'wasteland' ? 'the dunes' : 'a quiet tile')}.`, 'storm', this.current);
    }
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
      this.addLog(`${thief.name} steals a card from ${victim.name}.`, 'storm', thief.id);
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
    this.addLog(`${p.name} builds a road${free ? ' (Trailblazer)' : ''}.`, 'build', p.id);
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
    this.addLog(`${p.name} builds a ship${free ? ' (Trailblazer)' : ''}.`, 'build', p.id);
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
      this.addLog(`${p.name} sails into the cloud and finds open sea.`, 'explore', p.id);
    } else if (t === 'gold') {
      this.addLog(`${p.name} uncovers a ${TERRAIN_INFO.gold.label}!`, 'explore', p.id);
      if (this.bankTotal() > 0) this.owesGold(p, 1);
    } else if (isResource(t) && this.bank[t] > 0) {
      this.bank[t]--;
      p.hand[t]++;
      this.addLog(`${p.name} uncovers ${TERRAIN_INFO[t].label} and takes 1 ${RESOURCE_INFO[t].icon}.`, 'explore', p.id);
    } else {
      this.addLog(`${p.name} uncovers ${TERRAIN_INFO[t].label}.`, 'explore', p.id);
    }
  }

  buildOutpost(v: number, pid = this.current): void {
    check(this.mayBuild(pid), 'You cannot build now');
    const p = this.players[pid];
    check(p.outpostsLeft > 0, 'No outposts left');
    check(this.canPlaceOutpost(p.id, v), 'Outposts need a free corner your road or ship reaches, two steps from any building');
    this.pay(p.id, 'outpost');
    const landfall = this.isLandfall(p.id, v);
    this.buildings[v] = { owner: p.id, type: 'outpost' };
    p.outpostsLeft--;
    this.addLog(`${p.name} founds an outpost.`, 'build', p.id);
    if (landfall) {
      p.landfalls.push(this.board.vertices[v].hexes.find((h) => this.isLand(h))!);
      this.addLog(`${p.name} makes landfall on a new island (+1 VP).`, 'explore', p.id);
    }
    this.updateLongestRoad(); // a new outpost can cut an opponent's road
    this.checkWin(p.id);
    this.emit();
  }

  buildStronghold(v: number, pid = this.current): void {
    check(this.mayBuild(pid), 'You cannot build now');
    const p = this.players[pid];
    check(this.validStrongholdSpots(p.id).includes(v), 'Strongholds upgrade one of your outposts');
    this.pay(p.id, 'stronghold');
    this.buildings[v] = { owner: p.id, type: 'stronghold' };
    p.strongholdsLeft--;
    p.outpostsLeft++;
    this.addLog(`${p.name} raises a stronghold.`, 'build', p.id);
    this.checkWin(p.id);
    this.emit();
  }

  buyCard(pid = this.current): CardType {
    check(this.mayBuild(pid), 'You cannot buy now');
    check(this.deck.length > 0, 'The development deck is empty');
    const p = this.players[pid];
    this.pay(p.id, 'card');
    const card = this.deck.pop()!;
    p.freshCards.push(card);
    this.addLog(`${p.name} buys a development card.`, 'card', p.id);
    this.checkWin(p.id);
    this.emit();
    return card;
  }

  playCard(type: CardType, params: CardParams = {}): void {
    const p = this.currentPlayer;
    check(this.playableCards(p.id).includes(type), `You cannot play ${CARD_INFO[type].label} now`);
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
    this.cardPlayed = true;
    const name = CARD_INFO[type].label;

    switch (type) {
      case 'scout': {
        p.scoutsPlayed++;
        this.addLog(`${p.name} plays ${name}.`, 'card', p.id);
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
        this.addLog(`${p.name} plays ${name} and takes ${describeRes(want)}.`, 'card', p.id);
        break;
      }
      case 'trailblazer': {
        this.freeRoads = Math.min(2, p.roadsLeft + p.shipsLeft);
        this.phase = 'trailblazer';
        this.addLog(`${p.name} plays ${name}.`, 'card', p.id);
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
        this.addLog(`${p.name} plays ${name} on ${RESOURCE_INFO[r].label} and collects ${taken}.`, 'card', p.id);
        break;
      }
      case 'landmark':
        break;
    }
    this.checkWin();
    this.emit();
  }

  bankTrade(give: Resource, get: Resource, pid = this.current): void {
    check(this.mayBuild(pid), pid === this.current ? 'You can only trade after rolling' : 'Wait for your turn');
    check(give !== get, 'Pick two different resources');
    const p = this.players[pid];
    const ratio = this.tradeRatio(p.id, give);
    check(p.hand[give] >= ratio, `You need ${ratio} ${RESOURCE_INFO[give].label}`);
    check(this.bank[get] > 0, `The bank is out of ${RESOURCE_INFO[get].label}`);
    p.hand[give] -= ratio;
    this.bank[give] += ratio;
    p.hand[get]++;
    this.bank[get]--;
    this.addLog(`${p.name} trades ${ratio} ${RESOURCE_INFO[give].icon} for 1 ${RESOURCE_INFO[get].icon} at the ${ratio < 4 ? 'harbor' : 'bank'}.`, 'trade', p.id);
    this.emit();
  }

  // ---------------------------------------------------- trading with players

  /** The current player offers a deal to everyone; others accept or decline, then the proposer picks a partner. */
  offerTrade(give: Partial<ResourceMap>, get: Partial<ResourceMap>): void {
    check(this.phase === 'main', 'You can only trade after rolling');
    const p = this.currentPlayer;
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
    this.addLog(`${p.name} offers ${describeRes(give)} for ${describeRes(get)}.`, 'trade', p.id);
    this.emit();
  }

  respondTrade(pid: number, accept: boolean): void {
    const o = this.tradeOffer;
    check(o && this.phase === 'main', 'There is no open offer');
    check(pid !== o.from, 'That is your own offer');
    if (accept) {
      check(RESOURCES.every((r) => o.get[r] <= this.players[pid].hand[r]), 'You do not have the cards they want');
    }
    o.responses[pid] = accept ? 'accept' : 'decline';
    this.emit();
  }

  confirmTrade(partner: number): void {
    const o = this.tradeOffer;
    check(o && this.phase === 'main', 'There is no open offer');
    check(o.responses[partner] === 'accept', `${this.players[partner].name} has not accepted`);
    this.executeTrade(partner, o.give, o.get);
    this.tradeOffer = null;
    this.emit();
  }

  cancelTrade(): void {
    check(this.tradeOffer, 'There is no open offer');
    this.tradeOffer = null;
    this.emit();
  }

  private executeTrade(to: number, give: ResourceMap, get: ResourceMap): void {
    check(to !== this.current, 'Pick another player');
    const a = this.currentPlayer;
    const b = this.players[to];
    check(RESOURCES.every((r) => give[r] <= a.hand[r]), 'You no longer have those cards');
    check(RESOURCES.every((r) => get[r] <= b.hand[r]), `${b.name} no longer has those cards`);
    for (const r of RESOURCES) {
      a.hand[r] += get[r] - give[r];
      b.hand[r] += give[r] - get[r];
    }
    this.addLog(`${a.name} trades ${describeRes(give)} with ${b.name} for ${describeRes(get)}.`, 'trade', a.id);
  }

  endTurn(): void {
    check(this.phase === 'main' || this.phase === 'trailblazer', 'Finish your current step first');
    // Cards bought this turn (by anyone, in Rush mode) become playable.
    for (const p of this.players) {
      p.cards.push(...p.freshCards);
      p.freshCards = [];
    }
    this.settleGold();
    this.freeRoads = 0;
    this.tradeOffer = null;
    this.current = (this.current + 1) % this.players.length;
    this.turn++;
    this.phase = 'roll';
    this.hasRolled = false;
    this.cardPlayed = false;
    this.checkWin();
    this.emit();
  }

  // ------------------------------------------------------------ bonuses

  /**
   * The longest chain of this player's roads and ships. A chain cannot pass
   * through an opponent's building, and switches between roads and ships only
   * at one of the player's own buildings.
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
      const b = this.buildings[v];
      if (len > 0 && b && b.owner !== pid) return; // cannot pass through an opponent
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
      if (next !== null) this.addLog(`${this.players[next].name} takes the Longest Road (+2 VP).`, 'build', next);
      else if (prev !== null) this.addLog(`${this.players[prev].name} loses the Longest Road.`, 'info', prev);
    }
  }

  private updateWarden(): void {
    const p = this.currentPlayer;
    if (p.scoutsPlayed < WARDEN_MIN || this.wardenHolder === p.id) return;
    const holder = this.wardenHolder === null ? null : this.players[this.wardenHolder];
    if (!holder || p.scoutsPlayed > holder.scoutsPlayed) {
      this.wardenHolder = p.id;
      this.addLog(`${p.name} becomes Warden of the Isle (+2 VP).`, 'card', p.id);
    }
  }

  /** Ends the game if `pid` has reached the target: on their own turn, or any time in Rush mode. */
  private checkWin(pid = this.current): void {
    if (this.phase === 'setup' || this.winner !== null) return;
    if (this.vp(pid) >= this.targetVp) {
      this.winner = pid;
      this.phase = 'over';
      this.tradeOffer = null;
      this.addLog(`${this.players[pid].name} wins with ${this.vp(pid)} VP!`, 'win', pid);
    }
  }
}
