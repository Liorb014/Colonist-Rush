export const RESOURCES = ['timber', 'clay', 'fiber', 'grain', 'iron'] as const;
export type Resource = (typeof RESOURCES)[number];
export type Terrain = Resource | 'wasteland';
export type ResourceMap = Record<Resource, number>;

export const emptyRes = (): ResourceMap => ({ timber: 0, clay: 0, fiber: 0, grain: 0, iron: 0 });

export const RESOURCE_INFO: Record<Resource, { label: string; icon: string; color: string }> = {
  timber: { label: 'Timber', icon: '🌲', color: '#2f7d4a' },
  clay: { label: 'Clay', icon: '🧱', color: '#c8643b' },
  fiber: { label: 'Fiber', icon: '🐑', color: '#8fc45a' },
  grain: { label: 'Grain', icon: '🌾', color: '#e3b93f' },
  iron: { label: 'Iron', icon: '⛏️', color: '#7b8798' },
};

export const TERRAIN_INFO: Record<Terrain, { label: string; icon: string; color: string; dark: string }> = {
  timber: { label: 'Pinewood', icon: '🌲', color: '#2f7d4a', dark: '#1f5a34' },
  clay: { label: 'Clay Pits', icon: '🧱', color: '#c8643b', dark: '#9a4826' },
  fiber: { label: 'Meadow', icon: '🐑', color: '#8fc45a', dark: '#6b9a3d' },
  grain: { label: 'Fields', icon: '🌾', color: '#e3b93f', dark: '#b8902a' },
  iron: { label: 'Iron Ridge', icon: '⛰️', color: '#7b8798', dark: '#59647a' },
  wasteland: { label: 'Dunes', icon: '🏜️', color: '#dcc9a0', dark: '#b9a57c' },
};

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

export const MAP_IDS = ['heartland', 'outer-isles', 'cloudbank', 'shattered'] as const;
export type MapId = (typeof MAP_IDS)[number];

export const MAP_SIZES = ['standard', 'large', 'huge'] as const;
export type MapSize = (typeof MAP_SIZES)[number];

export type DiceMode = 'random' | 'balanced';

export const VP_RANGE = { min: 8, max: 25 } as const;
export const DISCARD_RANGE = { min: 7, max: 20 } as const;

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
  /** Doubles ("Rush rolls") make every producing tile pay out twice. */
  rushRolls: boolean;
}

export const DEFAULT_RULES: GameRules = {
  map: 'heartland',
  size: 'standard',
  targetVp: 10,
  discardLimit: 7,
  gentleStorm: false,
  dice: 'random',
  rushRolls: true,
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
    rushRolls: typeof o.rushRolls === 'boolean' ? o.rushRolls : fallback.rushRolls,
  };
}

// ------------------------------------------------------------- cards & costs

export type CardType = 'scout' | 'windfall' | 'trailblazer' | 'embargo' | 'landmark';

export const CARD_INFO: Record<CardType, { label: string; icon: string; text: string }> = {
  scout: {
    label: 'Scout',
    icon: '🧭',
    text: 'Move the Storm and steal 1 resource. Most Scouts played (3+) earns the Warden title (+2 VP).',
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

export type BuildKind = 'road' | 'ship' | 'outpost' | 'stronghold' | 'card';

export const COSTS: Record<BuildKind, Partial<ResourceMap>> = {
  road: { timber: 1, clay: 1 },
  ship: { timber: 1, fiber: 1 },
  outpost: { timber: 1, clay: 1, fiber: 1, grain: 1 },
  stronghold: { grain: 2, iron: 3 },
  card: { fiber: 1, grain: 1, iron: 1 },
};

export interface Player {
  id: number;
  name: string;
  color: string;
  isBot: boolean;
  hand: ResourceMap;
  /** Cards owned since before this turn: playable. */
  cards: CardType[];
  /** Cards bought this turn: not playable until next turn. */
  freshCards: CardType[];
  scoutsPlayed: number;
  roadsLeft: number;
  shipsLeft: number;
  outpostsLeft: number;
  strongholdsLeft: number;
  /** Longest chain of roads and ships. */
  longestRoad: number;
  /** One land tile from each island this player started on. */
  homeHexes: number[];
  /** One land tile from each new island this player has settled: each is worth 1 VP. */
  landfalls: number[];
  /** Set only in online snapshots, where an opponent's hand is hidden: how many resource cards they hold. */
  handCount?: number;
  /** Set only in online snapshots, where an opponent's Rush cards are hidden: how many they hold. */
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

export type LogKind = 'roll' | 'build' | 'trade' | 'storm' | 'card' | 'info' | 'win' | 'rush' | 'explore';

export interface LogEntry {
  /** Increases by one with every entry, so viewers can tell which entries are new. */
  id: number;
  text: string;
  kind: LogKind;
  player?: number;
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
  | { type: 'playCard'; card: CardType; params?: CardParams }
  | { type: 'bankTrade'; give: Resource; get: Resource }
  | { type: 'offerTrade'; give: Partial<ResourceMap>; get: Partial<ResourceMap> }
  | { type: 'respondTrade'; accept: boolean }
  | { type: 'confirmTrade'; with: number }
  | { type: 'cancelTrade' }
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
  /** Fog tiles explored so far, in order. */
  revealed: FogReveal[];
  storm: number;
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
}
