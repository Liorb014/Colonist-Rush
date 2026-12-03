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

export interface Hex {
  id: number;
  q: number;
  r: number;
  x: number;
  y: number;
  terrain: Terrain;
  number: number | null;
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
  hexes: Hex[];
  vertices: Vertex[];
  edges: Edge[];
  harbors: Harbor[];
  sea: SeaCell[];
}

export type CardType = 'scout' | 'windfall' | 'trailblazer' | 'embargo' | 'landmark';

export const CARD_INFO: Record<CardType, { label: string; icon: string; text: string }> = {
  scout: {
    label: 'Scout',
    icon: '🧭',
    text: 'Move the Storm and steal 1 resource. Most Scouts played (3+) earns the Warden title (+2 VP).',
  },
  windfall: { label: 'Windfall', icon: '🎁', text: 'Take any 2 resources from the bank.' },
  trailblazer: { label: 'Trailblazer', icon: '🛤️', text: 'Build 2 roads for free.' },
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

export type BuildKind = 'road' | 'outpost' | 'stronghold' | 'card';

export const COSTS: Record<BuildKind, Partial<ResourceMap>> = {
  road: { timber: 1, clay: 1 },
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
  outpostsLeft: number;
  strongholdsLeft: number;
  longestRoad: number;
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

export interface GameOptions {
  players: PlayerSetup[];
  seed?: number;
  targetVp?: number;
  /** Doubles ("Rush rolls") make every producing tile pay out twice. */
  rushRolls?: boolean;
}

export type LogKind = 'roll' | 'build' | 'trade' | 'storm' | 'card' | 'info' | 'win' | 'rush';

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
  targetVp: number;
  rushRolls: boolean;
  players: Player[];
  buildings: (Building | null)[];
  roads: (number | null)[];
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
