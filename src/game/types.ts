export const RESOURCES = ['timber', 'clay', 'fiber', 'grain', 'iron'] as const;
export type Resource = (typeof RESOURCES)[number];
/** Gold pays out any resource its owner chooses. */
export type Terrain = Resource | 'wasteland' | 'gold';
export type ResourceMap = Record<Resource, number>;

export const emptyRes = (): ResourceMap => ({ timber: 0, clay: 0, fiber: 0, grain: 0, iron: 0 });

export const RESOURCE_INFO: Record<Resource, { label: string; icon: string; color: string }> = {
  timber: { label: 'Timber', icon: '🌲', color: '#2f7d4a' },
  clay: { label: 'Clay', icon: '🧱', color: '#c8643b' },
  fiber: { label: 'Fiber', icon: '🐑', color: '#8fc45a' },
  grain: { label: 'Grain', icon: '🌾', color: '#e3b93f' },
  iron: { label: 'Iron', icon: '⛏️', color: '#7b8798' },
};

/** Every kind of land, in the order the map editor lists them. */
export const TERRAINS: readonly Terrain[] = ['timber', 'clay', 'fiber', 'grain', 'iron', 'gold', 'wasteland'];

export const TERRAIN_INFO: Record<Terrain, { label: string; icon: string; color: string; dark: string }> = {
  timber: { label: 'Pinewood', icon: '🌲', color: '#2f7d4a', dark: '#1f5a34' },
  clay: { label: 'Clay Pits', icon: '🧱', color: '#c8643b', dark: '#9a4826' },
  fiber: { label: 'Meadow', icon: '🐑', color: '#8fc45a', dark: '#6b9a3d' },
  grain: { label: 'Fields', icon: '🌾', color: '#e3b93f', dark: '#b8902a' },
  iron: { label: 'Iron Ridge', icon: '⛰️', color: '#7b8798', dark: '#59647a' },
  wasteland: { label: 'Dunes', icon: '🏜️', color: '#dcc9a0', dark: '#b9a57c' },
  gold: { label: 'Gold Vein', icon: '🪙', color: '#b8860b', dark: '#7a5806' },
};

/** Tiles that produce a resource card of their own type. */
export const isResource = (t: Terrain | null): t is Resource => t !== null && t !== 'wasteland' && t !== 'gold';

export type HarborType = 'any' | Resource;

/** Land produces; sea carries ships; fog hides land or sea until someone builds next to it. */
export type HexKind = 'land' | 'sea' | 'fog';

export interface Hex {
  id: number;
  q: number;
  r: number;
  x: number;
  y: number;
  kind: HexKind;
  /** Land only: null for sea, and for fog until it is explored. */
  terrain: Terrain | null;
  number: number | null;
  /** Setup outposts go on home tiles. */
  home: boolean;
  vertices: number[];
  edges: number[];
}

export interface Vertex {
  id: number;
  x: number;
  y: number;
  hexes: number[];
  edges: number[];
  neighbors: number[];
  harbor: HarborType | null;
}

export interface Edge {
  id: number;
  a: number;
  b: number;
  hexes: number[];
}

export interface Harbor {
  edge: number;
  type: HarborType;
  /** Where the harbor marker is drawn (out at sea). */
  x: number;
  y: number;
}

export interface SeaCell {
  q: number;
  r: number;
  x: number;
  y: number;
}

export interface Board {
  /** Tells one island from another, so a reconnecting client knows whether its copy is current. */
  id: string;
  map: MapId;
  size: MapSize;
  /** Ships, open sea and landfall bonuses are in play. */
  seafaring: boolean;
  hexes: Hex[];
  vertices: Vertex[];
  edges: Edge[];
  harbors: Harbor[];
  /** Decorative water drawn around the playing area. */
  sea: SeaCell[];
}

/** A fog tile someone has explored, and what it turned out to be (terrain null means open sea). */
export interface FogReveal {
  hex: number;
  terrain: Terrain | null;
  number: number | null;
}

// ------------------------------------------------------------------ rules

export const MAP_IDS = ['classic', 'heartland', 'outer-isles', 'cloudbank', 'shattered', 'custom'] as const;
export type MapId = (typeof MAP_IDS)[number];

export const MAP_SIZES = ['standard', 'large', 'huge'] as const;
export type MapSize = (typeof MAP_SIZES)[number];

export type DiceMode = 'random' | 'balanced';

// ------------------------------------------------------------ custom maps

/**
 * What a cell of a hand-drawn map holds. Fog hides a land tile until someone
 * explores it; a random tile is land drawn from the map's random pool.
 */
export const CUSTOM_TILES = ['timber', 'clay', 'fiber', 'grain', 'iron', 'wasteland', 'gold', 'sea', 'fog', 'random'] as const;
export type CustomTile = (typeof CUSTOM_TILES)[number];

/** Number tokens a tile can carry. */
export const TOKEN_NUMBERS = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12] as const;

export interface CustomCell {
  q: number;
  r: number;
  t: CustomTile;
  /** Land marked as a starting tile. If no tile is marked, all land counts. */
  home?: boolean;
  /** Fog only: the land under the cloud. Left out, it is picked at random. */
  under?: Terrain;
  /** A fixed number token. Left out, the game places one. */
  num?: number;
}

/** A harbor drawn on one side of a land tile (sides 0–5 run clockwise from the east). */
export interface CustomHarbor {
  q: number;
  r: number;
  side: number;
  type: HarborType | 'random';
}

export interface CustomMap {
  name: string;
  cells: CustomCell[];
  /** Hand-placed harbors. With none, the game places them along the coast. */
  harbors?: CustomHarbor[];
  /** Tiles the random area must contain; any left over are drawn at random. */
  pool?: Partial<Record<Terrain, number>>;
}

export const CUSTOM_LIMITS = { cells: 400, coord: 40, name: 24, harbors: 40, pool: 99 } as const;

const HARBOR_TYPES: readonly string[] = ['any', ...RESOURCES];

/** Reads a hand-drawn map from untrusted input; null if it is not a usable map. */
export function cleanCustomMap(input: unknown): CustomMap | null {
  if (!input || typeof input !== 'object') return null;
  const o = input as { name?: unknown; cells?: unknown; harbors?: unknown; pool?: unknown };
  if (!Array.isArray(o.cells) || o.cells.length === 0 || o.cells.length > CUSTOM_LIMITS.cells) return null;
  const inRange = (v: unknown) => Number.isInteger(v) && Math.abs(v as number) <= CUSTOM_LIMITS.coord;
  const seen = new Set<string>();
  const cells: CustomCell[] = [];
  for (const c of o.cells as unknown[]) {
    const x = (c ?? {}) as Record<string, unknown>;
    if (!inRange(x.q) || !inRange(x.r) || !(CUSTOM_TILES as readonly unknown[]).includes(x.t)) return null;
    const key = `${x.q},${x.r}`;
    if (seen.has(key)) return null;
    seen.add(key);
    const t = x.t as CustomTile;
    const cell: CustomCell = { q: x.q as number, r: x.r as number, t };
    const land = t !== 'sea' && t !== 'fog';
    if (x.home === true && land) cell.home = true;
    if (t === 'fog' && (TERRAINS as readonly unknown[]).includes(x.under)) cell.under = x.under as Terrain;
    if ((TOKEN_NUMBERS as readonly unknown[]).includes(x.num) && t !== 'sea' && t !== 'wasteland') cell.num = x.num as number;
    cells.push(cell);
  }
  const out: CustomMap = { name: '', cells };
  if (Array.isArray(o.harbors)) {
    const sides = new Set<string>();
    const harbors: CustomHarbor[] = [];
    for (const h of o.harbors.slice(0, CUSTOM_LIMITS.harbors) as unknown[]) {
      const x = (h ?? {}) as Record<string, unknown>;
      const side = x.side as number;
      if (!inRange(x.q) || !inRange(x.r) || !Number.isInteger(side) || side < 0 || side > 5) continue;
      if (x.type !== 'random' && !HARBOR_TYPES.includes(x.type as string)) continue;
      const key = `${x.q},${x.r},${side}`;
      if (sides.has(key)) continue;
      sides.add(key);
      harbors.push({ q: x.q as number, r: x.r as number, side, type: x.type as CustomHarbor['type'] });
    }
    if (harbors.length) out.harbors = harbors;
  }
  if (o.pool && typeof o.pool === 'object') {
    const pool: Partial<Record<Terrain, number>> = {};
    for (const t of TERRAINS) {
      const n = (o.pool as Record<string, unknown>)[t];
      if (Number.isInteger(n) && (n as number) > 0 && (n as number) <= CUSTOM_LIMITS.pool) pool[t] = n as number;
    }
    if (Object.keys(pool).length) out.pool = pool;
  }
  const name = typeof o.name === 'string' ? o.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, CUSTOM_LIMITS.name) : '';
  out.name = name || 'My map';
  return out;
}

export const VP_RANGE = { min: 8, max: 25 } as const;
export const DISCARD_RANGE = { min: 7, max: 20 } as const;
/** Cards of each resource the bank may start with, when the host sets it. */
export const BANK_RANGE = { min: 5, max: 60 } as const;
/** Cards of one kind the development deck may hold, when the host sets it. */
export const DECK_MAX = 40;

/** How many of each development card the deck holds. */
export type DevDeck = Record<CardType, number>;

/** Everything chosen before a game starts. */
export interface GameRules {
  map: MapId;
  size: MapSize;
  targetVp: number;
  /** Holding more cards than this when a 7 is rolled costs you half of them. */
  discardLimit: number;
  /** The Storm cannot be sent next to players with 2 VP or less. */
  gentleStorm: boolean;
  /** Balanced dice draw from a shuffled deck of all 36 outcomes, so numbers land close to their odds. */
  dice: DiceMode;
  /** Doubles make every producing tile pay out twice. */
  luckyDoubles: boolean;
  /**
   * Everyone may build, buy, trade and play development cards at any time;
   * the dice roll by themselves, so a turn is just the Storm and the deals.
   */
  rushMode: boolean;
  /** Guards & Raiders: guards on the board defend strongholds from a raider fleet. */
  raiders: boolean;
  /** Cards of each resource in the bank at the start; 0 sizes the bank by the players and the target. */
  bankCards: number;
  /** The development deck; null uses the usual deck for the players and the target. */
  devDeck: DevDeck | null;
  /** The hand-drawn map, when `map` is 'custom'. */
  customMap: CustomMap | null;
}

export const DEFAULT_RULES: GameRules = {
  map: 'heartland',
  size: 'standard',
  targetVp: 10,
  discardLimit: 7,
  gentleStorm: false,
  dice: 'random',
  luckyDoubles: true,
  rushMode: false,
  raiders: false,
  bankCards: 0,
  devDeck: null,
  customMap: null,
};

const intIn = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const oneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

/** Reads rules from untrusted input, keeping `fallback` for anything missing or invalid. */
export function cleanRules(input: unknown, fallback: GameRules = DEFAULT_RULES): GameRules {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return {
    map: oneOf(o.map, MAP_IDS) ? o.map : fallback.map,
    size: oneOf(o.size, MAP_SIZES) ? o.size : fallback.size,
    targetVp: intIn(o.targetVp, VP_RANGE.min, VP_RANGE.max) ? o.targetVp : fallback.targetVp,
    discardLimit: intIn(o.discardLimit, DISCARD_RANGE.min, DISCARD_RANGE.max) ? o.discardLimit : fallback.discardLimit,
    gentleStorm: typeof o.gentleStorm === 'boolean' ? o.gentleStorm : fallback.gentleStorm,
    dice: oneOf(o.dice, ['random', 'balanced'] as const) ? o.dice : fallback.dice,
    // Saves from before the rename call it rushRolls.
    luckyDoubles: typeof (o.luckyDoubles ?? o.rushRolls) === 'boolean' ? ((o.luckyDoubles ?? o.rushRolls) as boolean) : fallback.luckyDoubles,
    rushMode: typeof o.rushMode === 'boolean' ? o.rushMode : fallback.rushMode,
    raiders: typeof o.raiders === 'boolean' ? o.raiders : fallback.raiders,
    bankCards: o.bankCards === 0 || intIn(o.bankCards, BANK_RANGE.min, BANK_RANGE.max) ? (o.bankCards as number) : fallback.bankCards,
    devDeck: o.devDeck === undefined ? fallback.devDeck : cleanDeck(o.devDeck, fallback.devDeck),
    customMap: o.customMap === undefined ? fallback.customMap : cleanCustomMap(o.customMap),
  };
}

/** Reads a development deck from untrusted input: null for the usual deck, counts of 0 to DECK_MAX each otherwise. */
function cleanDeck(v: unknown, fallback: DevDeck | null): DevDeck | null {
  if (v === null) return null;
  if (!v || typeof v !== 'object') return fallback;
  const o = v as Record<string, unknown>;
  const out = {} as DevDeck;
  for (const c of CARD_TYPES) out[c] = intIn(o[c], 0, DECK_MAX) ? (o[c] as number) : 0;
  return out;
}

// ------------------------------------------------------------- cards & costs

export const CARD_TYPES = ['scout', 'windfall', 'trailblazer', 'embargo', 'landmark'] as const;
export type CardType = (typeof CARD_TYPES)[number];

export const CARD_INFO: Record<CardType, { label: string; icon: string; text: string }> = {
  scout: {
    label: 'Scout',
    icon: '🧭',
    text: 'Move the Storm (or, on sea maps, the Maelstrom) and steal 1 resource. Most Scouts played (3+) earns the Warden title (+2 VP).',
  },
  windfall: { label: 'Windfall', icon: '🎁', text: 'Take any 2 resources from the bank.' },
  trailblazer: { label: 'Trailblazer', icon: '🛤️', text: 'Build 2 roads (or ships, on sea maps) for free.' },
  embargo: {
    label: 'Embargo',
    icon: '⚓',
    text: 'Name a resource. Every opponent hands you up to 2 of it.',
  },
  landmark: { label: 'Landmark', icon: '🗿', text: 'Worth 1 hidden victory point. Counts automatically.' },
};

export type BuildingType = 'outpost' | 'stronghold';

export interface Building {
  owner: number;
  type: BuildingType;
}

/** Guards & Raiders: a guard on a corner. Active guards defend against the raiders. */
export interface Guard {
  owner: number;
  /** 1 to 3. */
  rank: number;
  active: boolean;
}

export type BuildKind = 'road' | 'ship' | 'outpost' | 'stronghold' | 'card' | 'guard' | 'promote' | 'activate' | 'palisade';

export const COSTS: Record<BuildKind, Partial<ResourceMap>> = {
  road: { timber: 1, clay: 1 },
  ship: { timber: 1, fiber: 1 },
  outpost: { timber: 1, clay: 1, fiber: 1, grain: 1 },
  stronghold: { grain: 2, iron: 3 },
  card: { fiber: 1, grain: 1, iron: 1 },
  guard: { fiber: 1, iron: 1 },
  promote: { fiber: 1, iron: 1 },
  activate: { grain: 1 },
  palisade: { clay: 2 },
};

/** Guards & Raiders numbers. */
export const RAID = {
  /** The fleet strikes when its track reaches this. */
  track: 7,
  /** Event-die faces (of 6) that move the fleet one step closer. */
  shipFaces: 3,
  guards: 6,
  palisades: 3,
  /** Extra cards a palisade lets its owner hold before a 7 costs them half. */
  palisadeLimit: 2,
} as const;

/** What happened in a game, for the table at the end. */
export interface PlayerStats {
  /** Resource cards paid out by the dice. */
  produced: ResourceMap;
  /** Resource cards from everything else: setup, gold, clouds, cards, steals, trades. */
  received: number;
  stolen: number;
  lost: number;
  discarded: number;
  bankTrades: number;
  playerTrades: number;
  cardsBought: number;
  cardsPlayed: number;
  rolls: number;
  sevens: number;
  built: { road: number; ship: number; outpost: number; stronghold: number; guard: number };
}

export const emptyStats = (): PlayerStats => ({
  produced: emptyRes(),
  received: 0,
  stolen: 0,
  lost: 0,
  discarded: 0,
  bankTrades: 0,
  playerTrades: 0,
  cardsBought: 0,
  cardsPlayed: 0,
  rolls: 0,
  sevens: 0,
  built: { road: 0, ship: 0, outpost: 0, stronghold: 0, guard: 0 },
});

export interface Player {
  id: number;
  name: string;
  color: string;
  isBot: boolean;
  hand: ResourceMap;
  /** Cards that can be played. */
  cards: CardType[];
  /** Cards bought this turn: not playable until next turn (outside Rush mode). */
  freshCards: CardType[];
  scoutsPlayed: number;
  roadsLeft: number;
  shipsLeft: number;
  outpostsLeft: number;
  strongholdsLeft: number;
  /** Guards & Raiders: guards and palisades still in the supply. */
  guardsLeft: number;
  palisadesLeft: number;
  /** Guards & Raiders: times this player led the defence against the raiders (+1 VP each). */
  defender: number;
  /** Longest chain of roads and ships. */
  longestRoad: number;
  /** One land tile from each island this player started on. */
  homeHexes: number[];
  /** One land tile from each new island this player has settled: each is worth 1 VP. */
  landfalls: number[];
  /** Resources of their choice this player is owed from gold. Unclaimed ones are picked for them when the turn ends. */
  goldOwed: number;
  /** Set only in online snapshots, where an opponent's hand is hidden: how many resource cards they hold. */
  handCount?: number;
  /** Set only in online snapshots, where an opponent's development cards are hidden: how many they hold. */
  cardCount?: number;
}

export type Phase =
  | 'setup'
  | 'roll'
  | 'discard'
  | 'storm'
  | 'steal'
  | 'main'
  | 'trailblazer'
  | 'over';

export interface PlayerSetup {
  name: string;
  color: string;
  isBot: boolean;
}

export interface GameOptions extends Partial<GameRules> {
  players: PlayerSetup[];
  seed?: number;
}

export type LogKind = 'roll' | 'build' | 'trade' | 'storm' | 'card' | 'info' | 'win' | 'lucky' | 'explore' | 'gold' | 'raid';

/** Values filled into a log line. Resource bundles are shown as icons; keys (card, terrain, res) are translated by the viewer. */
export type LogParams = Record<string, string | number | Partial<ResourceMap>>;

export interface LogEntry {
  /** Increases by one with every entry, so viewers can tell which entries are new. */
  id: number;
  /** The line in English. */
  text: string;
  kind: LogKind;
  player?: number;
  /** Which line this is and what fills it, so viewers can show it in their own language. */
  k?: string;
  p?: LogParams;
  /** More of the line that only these players may see, such as which card was stolen. Left out of snapshots for everyone else. */
  secret?: { to: number[]; p: LogParams };
}

export type CardParams = { resources?: [Resource, Resource]; resource?: Resource };

/** Everything a player can do, as plain data so it can travel over the network. */
export type Action =
  | { type: 'placeSetupOutpost'; vertex: number }
  | { type: 'placeSetupRoad'; edge: number }
  | { type: 'roll' }
  | { type: 'discard'; resources: Partial<ResourceMap> }
  | { type: 'moveStorm'; hex: number }
  | { type: 'steal'; target: number }
  | { type: 'buildRoad'; edge: number }
  | { type: 'buildShip'; edge: number }
  | { type: 'buildOutpost'; vertex: number }
  | { type: 'buildStronghold'; vertex: number }
  | { type: 'buyCard' }
  | { type: 'takeGold'; resources: Partial<ResourceMap> }
  | { type: 'playCard'; card: CardType; params?: CardParams }
  | { type: 'bankTrade'; give: Resource; get: Resource }
  | { type: 'offerTrade'; give: Partial<ResourceMap>; get: Partial<ResourceMap> }
  | { type: 'respondTrade'; accept: boolean }
  | { type: 'confirmTrade'; with: number }
  | { type: 'cancelTrade' }
  | { type: 'recruitGuard'; vertex: number }
  | { type: 'promoteGuard'; vertex: number }
  | { type: 'activateGuard'; vertex: number }
  | { type: 'chaseStorm'; vertex: number }
  | { type: 'buildPalisade'; vertex: number }
  | { type: 'endTurn' };

export type TradeResponse = 'accept' | 'decline' | null;

export interface TradeOffer {
  id: number;
  from: number;
  /** What the proposer hands over. */
  give: ResourceMap;
  /** What the proposer asks for. */
  get: ResourceMap;
  /** One entry per player; the proposer's own entry stays null. */
  responses: TradeResponse[];
}

/** The game's changing state as one player is allowed to see it. */
export interface Snapshot {
  rules: GameRules;
  players: Player[];
  buildings: (Building | null)[];
  roads: (number | null)[];
  ships: (number | null)[];
  guards: (Guard | null)[];
  palisades: boolean[];
  /** Guards & Raiders: how close the raider fleet is, and the last event die (true: a ship). */
  raidTrack: number;
  eventShip: boolean | null;
  /** Fog tiles explored so far, in order. */
  revealed: FogReveal[];
  storm: number;
  /** The sea robber's tile, once it has been summoned (sea maps only). */
  maelstrom: number | null;
  /** Which robber moved last, so steals come from the right neighbours. */
  raider: 'storm' | 'maelstrom';
  /** A guard is chasing the Storm: it must go to another land tile. */
  chasing: boolean;
  phase: Phase;
  current: number;
  turn: number;
  setupOrder: number[];
  setupIndex: number;
  setupStage: 'outpost' | 'road';
  setupVertex: number | null;
  dice: [number, number] | null;
  lastRoller: number | null;
  hasRolled: boolean;
  cardPlayed: boolean;
  /** Rush mode: players who played a development card outside their turn during this one. */
  offTurnPlayed: number[];
  pendingDiscard: number[];
  freeRoads: number;
  deckCount: number;
  bank: ResourceMap;
  longestRoadHolder: number | null;
  wardenHolder: number | null;
  winner: number | null;
  log: LogEntry[];
  rollCounts: number[];
  lastGains: ResourceMap[];
  tradeOffer: TradeOffer | null;
  stats: PlayerStats[];
}
