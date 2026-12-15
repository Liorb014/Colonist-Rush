export const RESOURCES = ['timber', 'clay', 'fiber', 'grain', 'iron'] as const;
export type Resource = (typeof RESOURCES)[number];
/** Gold pays out any resource its owner chooses. */
export type Terrain = Resource | 'wasteland' | 'gold';
export type ResourceMap = Record<Resource, number>;

export const emptyRes = (): ResourceMap => ({ timber: 0, clay: 0, fiber: 0, grain: 0, iron: 0 });

export const RESOURCE_INFO: Record<Resource, { label: string; icon: string; color: string }> = {
  timber: { label: 'Tree', icon: '🌲', color: '#2f7d4a' },
  clay: { label: 'Clay', icon: '🧱', color: '#c8643b' },
  fiber: { label: 'Sheep', icon: '🐑', color: '#8fc45a' },
  grain: { label: 'Wheat', icon: '🌾', color: '#e3b93f' },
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
  number: NumberToken | null;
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
  /** Map of the Week: the theme this board was grown from. */
  theme?: ThemeId;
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
  number: NumberToken | null;
}

// ------------------------------------------------------------------ rules

export const MAP_IDS = ['classic', 'heartland', 'outer-isles', 'cloudbank', 'shattered', 'weekly', 'custom'] as const;
export type MapId = (typeof MAP_IDS)[number];

/** The themes the Map of the Week takes turns with, one a week, in this order. */
export const THEME_IDS = ['forest', 'volcano', 'world', 'twins', 'heart', 'crescent', 'boot', 'star'] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export const MAP_SIZES = ['standard', 'large', 'huge'] as const;
export type MapSize = (typeof MAP_SIZES)[number];

export type DiceMode = 'random' | 'balanced' | 'physics';

/**
 * 3D rolling: the dice in the hand of the player who throws them, as their own
 * board shook them (see dice3d.ts). The last frame is the moment the hand opens.
 */
export interface HandThrow {
  /** 30 a second, as in DiceThrow.frames. */
  frames: number[];
  /** How each die was moving as the hand opened: velocity x, y, z and spin x, y, z, in hundredths. */
  motion: number[];
  /** How the hand was moving: x, z in hundredths of a die a second. */
  hand: number[];
}

/** 3D rolling: one throw as every board plays it back (see dice3d.ts for the recording). */
export interface DiceThrow {
  /** The id of the roll's line in the log. */
  id: number;
  roller: number;
  /** The dice in the hand before it lets go of them, 30 a second, as in `frames` (the last of these is where the throw starts). */
  held: number[];
  /** From the moment the dice leave the hand, 30 a second: each die's x, y, z in hundredths and its rotation (a quaternion x, y, z, w) in thousandths. */
  frames: number[];
  /** How long the dice take to come to rest, in ms. */
  ms: number;
  /** The knocks after the throw, for their sound: frame and how hard, in pairs. */
  hits: number[];
  /** How many dice: 3 with Guards & Raiders' event die (the third), else 2. */
  n?: number;
}

// ------------------------------------------------------------ custom maps

/**
 * What a cell of a hand-drawn map holds. Fog hides a land tile until someone
 * explores it; a random tile is land drawn from the map's random pool.
 */
export const CUSTOM_TILES = ['timber', 'clay', 'fiber', 'grain', 'iron', 'wasteland', 'gold', 'sea', 'fog', 'random'] as const;
export type CustomTile = (typeof CUSTOM_TILES)[number];

/** Number tokens a tile can carry. */
export const TOKEN_NUMBERS = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12] as const;

/**
 * One token for both the 2 and the 12, paying out on either roll. The 2-and-12
 * rule deals it in place of the two; the map editor can also place it by hand.
 */
export const TWO_TWELVE = '2-12';
/** What a tile's number token says: a dice total, or 2 and 12 together. */
export type NumberToken = number | typeof TWO_TWELVE;

export interface CustomCell {
  q: number;
  r: number;
  t: CustomTile;
  /** Land marked as a starting tile. If no tile is marked, all land counts. */
  home?: boolean;
  /** Fog only: the land under the cloud. Left out, it is picked at random. */
  under?: Terrain;
  /** A fixed number token (2·12 included). Left out, the game places one. */
  num?: NumberToken;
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
    if (((TOKEN_NUMBERS as readonly unknown[]).includes(x.num) || x.num === TWO_TWELVE) && t !== 'sea' && t !== 'wasteland') cell.num = x.num as NumberToken;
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

/** The pieces each player builds with. Guards (Guards & Raiders) count by rank: so many of rank 1, of rank 2 and of rank 3. */
export interface PieceLimits {
  outposts: number;
  strongholds: number;
  roads: number;
  ships: number;
  guards1: number;
  guards2: number;
  guards3: number;
}
export const PIECE_KINDS = ['outposts', 'strongholds', 'roads', 'ships', 'guards1', 'guards2', 'guards3'] as const satisfies readonly (keyof PieceLimits)[];
/** The guards of each rank, rank 1 first. */
export const GUARD_KINDS = ['guards1', 'guards2', 'guards3'] as const satisfies readonly (keyof PieceLimits)[];
export const isGuardKind = (k: string): k is (typeof GUARD_KINDS)[number] => (GUARD_KINDS as readonly string[]).includes(k);
/** The usual set: 5 settlements, 4 cities, 15 roads and 15 ships, and with Guards & Raiders 2 guards of each rank. */
export const DEFAULT_PIECES: PieceLimits = { outposts: 5, strongholds: 4, roads: 15, ships: 15, guards1: 2, guards2: 2, guards3: 2 };
/** How many of each piece a host may hand out. Setup takes 2 settlements (or a settlement and a city) and 2 roads. */
export const PIECE_RANGE: Record<keyof PieceLimits, { min: number; max: number }> = {
  outposts: { min: 2, max: 15 },
  strongholds: { min: 1, max: 12 },
  roads: { min: 2, max: 40 },
  ships: { min: 0, max: 40 },
  guards1: { min: 1, max: 6 },
  guards2: { min: 0, max: 6 },
  guards3: { min: 0, max: 6 },
};
/** How many guards of a rank (1 to 3) each player may have at a time (a game saved before there were limits gets the usual ones). */
export const guardLimit = (pieces: PieceLimits, rank: number): number => pieces[GUARD_KINDS[rank - 1]] ?? DEFAULT_PIECES[GUARD_KINDS[rank - 1]];

/** How well a bot plays. */
export const BOT_LEVELS = ['easy', 'normal', 'hard'] as const;
export type BotLevel = (typeof BOT_LEVELS)[number];
export const isBotLevel = (x: unknown): x is BotLevel => typeof x === 'string' && (BOT_LEVELS as readonly string[]).includes(x);

/** Everything chosen before a game starts. */
export interface GameRules {
  map: MapId;
  size: MapSize;
  targetVp: number;
  /** Holding more cards than this when a 7 is rolled costs you half of them. */
  discardLimit: number;
  /** The Storm cannot be sent next to players with 2 VP or less. */
  gentleStorm: boolean;
  /** Balanced dice draw from a shuffled deck of all 36 outcomes, so numbers land close to their odds; physics dice are thrown in 3D. */
  dice: DiceMode;
  /** Doubles make every producing tile pay out twice. */
  luckyDoubles: boolean;
  /**
   * The 2 and the 12 share one tile, which pays out on either roll; no tile has
   * a 2 or a 12 alone. The tile that frees up gets a random number from 3 to 11.
   */
  twoTwelve: boolean;
  /**
   * Everyone may build, buy, trade and play development cards at any time;
   * the dice roll by themselves, so a turn is just the Storm and the deals.
   */
  rushMode: boolean;
  /**
   * Guards & Raiders: everyone starts with a city, cities make goods, goods raise
   * halls that hand out hall cards, and guards defend the cities from a raider fleet.
   */
  raiders: boolean;
  /** Cards of each resource in the bank at the start; 0 sizes the bank by the players and the target. */
  bankCards: number;
  /** Players don't see how many cards the bank holds (resources and the development deck) until the game ends. */
  hideBank: boolean;
  /** How many settlements, cities, roads and ships each player has. */
  pieces: PieceLimits;
  /** The development deck; null uses the usual deck for the players and the target. */
  devDeck: DevDeck | null;
  /** The hand-drawn map, when `map` is 'custom'. */
  customMap: CustomMap | null;
}

/** Guards & Raiders plays to more points: halls, crowns and hall cards add to the score. */
export const RAIDERS_VP = 13;

export const DEFAULT_RULES: GameRules = {
  map: 'heartland',
  size: 'standard',
  targetVp: 10,
  discardLimit: 7,
  gentleStorm: false,
  dice: 'random',
  luckyDoubles: true,
  twoTwelve: false,
  rushMode: false,
  raiders: false,
  bankCards: 0,
  hideBank: false,
  pieces: DEFAULT_PIECES,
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
    dice: oneOf(o.dice, ['random', 'balanced', 'physics'] as const) ? o.dice : fallback.dice,
    // Saves from before the rename call it rushRolls.
    luckyDoubles: typeof (o.luckyDoubles ?? o.rushRolls) === 'boolean' ? ((o.luckyDoubles ?? o.rushRolls) as boolean) : fallback.luckyDoubles,
    twoTwelve: typeof o.twoTwelve === 'boolean' ? o.twoTwelve : fallback.twoTwelve,
    rushMode: typeof o.rushMode === 'boolean' ? o.rushMode : fallback.rushMode,
    raiders: typeof o.raiders === 'boolean' ? o.raiders : fallback.raiders,
    bankCards: o.bankCards === 0 || intIn(o.bankCards, BANK_RANGE.min, BANK_RANGE.max) ? (o.bankCards as number) : fallback.bankCards,
    hideBank: typeof o.hideBank === 'boolean' ? o.hideBank : fallback.hideBank,
    pieces: cleanPieces(o.pieces, fallback.pieces),
    devDeck: o.devDeck === undefined ? fallback.devDeck : cleanDeck(o.devDeck, fallback.devDeck),
    customMap: o.customMap === undefined ? fallback.customMap : cleanCustomMap(o.customMap),
  };
}

/** Reads piece limits from untrusted input, keeping `fallback` (or the usual set) for anything missing or out of range. */
function cleanPieces(v: unknown, fallback: PieceLimits | undefined): PieceLimits {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const out: PieceLimits = { ...DEFAULT_PIECES, ...fallback };
  for (const k of PIECE_KINDS) if (intIn(o[k], PIECE_RANGE[k].min, PIECE_RANGE[k].max)) out[k] = o[k] as number;
  return out;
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
    label: 'Knight',
    icon: '🧭',
    text: 'Move the Robber (or, on sea maps, the Sea Robber) and steal 1 resource. Most Knights played (3+) earns the Warden title (+2 VP).',
  },
  windfall: { label: 'Two Resources', icon: '🎁', text: 'Take any 2 resources from the bank.' },
  trailblazer: { label: 'Two Roads', icon: '🛤️', text: 'Build 2 roads (or ships, on sea maps) for free.' },
  embargo: {
    label: 'Monopoly',
    icon: '⚓',
    text: 'Name a resource. Every opponent hands you up to 2 of it.',
  },
  landmark: { label: 'Victory Point', icon: '🗿', text: 'Worth 1 hidden victory point. Counts automatically.' },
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
  palisades: 3,
  /** Extra cards a palisade lets its owner hold before a 7 costs them half. */
  palisadeLimit: 2,
} as const;

// ------------------------------------------- Guards & Raiders: goods and halls

/** Goods: what cities make on some tiles, spent to raise the halls. */
export const GOODS = ['cloth', 'steel', 'charts'] as const;
export type Good = (typeof GOODS)[number];
export type GoodsMap = Record<Good, number>;

export const emptyGoods = (): GoodsMap => ({ cloth: 0, steel: 0, charts: 0 });

export const GOOD_INFO: Record<Good, { label: string; icon: string; color: string }> = {
  cloth: { label: 'Cloth', icon: '🧵', color: '#d8c39a' },
  steel: { label: 'Steel', icon: '⚙️', color: '#8d9bb0' },
  charts: { label: 'Charts', icon: '📜', color: '#c79a5b' },
};

/** A city on one of these tiles takes 1 resource and 1 good instead of 2 resources. */
export const GOOD_FROM: Partial<Record<Resource, Good>> = { fiber: 'cloth', iron: 'steel', timber: 'charts' };

/** Anything that trades at the bank: a resource, or (with Guards & Raiders) a good. */
export type TradeCard = Resource | Good;
/** Every kind of card that can change hands in a trade: the five resources, then the goods. */
export const TRADE_CARDS: readonly TradeCard[] = [...RESOURCES, ...GOODS];
/** One side of a deal between players: resources, and with Knights & Raiders goods too. */
export type TradeMap = Record<TradeCard, number>;
/** A side of a deal with nothing on it. */
export const emptyDeal = (): TradeMap => Object.fromEntries(TRADE_CARDS.map((x) => [x, 0])) as TradeMap;

export const HALLS = ['harbor', 'watch', 'lore'] as const;
export type Hall = (typeof HALLS)[number];
export type HallLevels = Record<Hall, number>;

export const emptyHalls = (): HallLevels => ({ harbor: 0, watch: 0, lore: 0 });

export const HALL_INFO: Record<Hall, { label: string; icon: string; good: Good; color: string; ability: string }> = {
  harbor: { label: 'Harbor Hall', icon: '⚖️', good: 'cloth', color: '#e3b93f', ability: 'Bank trades cost 3:1 for resources and 2:1 for goods.' },
  watch: { label: 'Watch Hall', icon: '🗼', good: 'steel', color: '#5b8fd6', ability: 'Your knights can reach rank 3.' },
  lore: { label: 'Lore Hall', icon: '📚', good: 'charts', color: '#4fb07a', ability: 'A roll that brings you nothing (not a 7) lets you pick 1 resource.' },
};

/** Hall numbers. Raising a hall to level n costs n goods of its kind. */
export const HALL = {
  /** The top level. */
  max: 5,
  /** The level that unlocks the hall's ability. */
  ability: 3,
  /**
   * The first player to reach this level takes the hall's crown. The first to
   * reach the top level takes it from a holder who is still below the top.
   */
  crownAt: 4,
  crownVp: 2,
  /** Hall cards a player may hold. Victory-point cards are shown at once and don't count. */
  hand: 4,
} as const;

/**
 * The highest red die face that brings a hall's card at this level of the
 * hall: level n draws on a red 1 to n + 1, level 0 never draws.
 */
export const hallDrawTop = (level: number): number => (level > 0 ? Math.min(6, level + 1) : 0);

export const HALL_CARDS = [
  // Harbor Hall
  'peddler',
  'levy',
  'wharf',
  'broker',
  'convoy',
  'bazaar',
  'caravan',
  'tribute',
  'dues',
  'charter',
  // Watch Hall
  'stormcaller',
  'turncoat',
  'envoy',
  'ambush',
  'unrest',
  'informer',
  'rally',
  'feast',
  'muster',
  'drill',
  'signal',
  'banner',
  // Lore Hall
  'omen',
  'scaffold',
  'tinkerer',
  'canals',
  'shafts',
  'blueprints',
  'forge',
  'scholar',
  'masonry',
  'assay',
  'harvest',
  'observatory',
] as const;
export type HallCard = (typeof HALL_CARDS)[number];

/** What a hall card is played on, on the board, if it needs a spot. */
export type HallTarget =
  | 'guardSpot'
  | 'promote'
  | 'city'
  | 'wallSpot'
  /** One of your settlements that can become a city. */
  | 'outpost'
  /** An opponent's guard anywhere. */
  | 'foeGuard'
  /** An opponent's guard on a corner your roads or ships touch. */
  | 'foeGuardNear'
  /** A road with an open end. */
  | 'openRoad'
  /** A land tile beside your buildings. */
  | 'hex'
  /** Two numbered tiles. */
  | 'twoHexes';

/** What a hall card asks you to choose in a window before it is played. */
export type HallPick = 'player' | 'resource' | 'good' | 'trade' | 'hall' | 'dice' | 'swaps';

/** The choices that come with a hall card. */
export interface HallParams {
  /** Turncoat: the corner for your new guard. */
  vertex2?: number;
  edge?: number;
  hexes?: number[];
  player?: number;
  res?: Resource;
  good?: Good;
  trade?: TradeCard;
  hall?: Hall;
  dice?: [number, number];
  /** Busy Wharf: the resource given to each player, by seat (null: none). */
  gives?: Array<Resource | null>;
}

export interface HallCardInfo {
  hall: Hall;
  label: string;
  icon: string;
  text: string;
  count: number;
  vp?: true;
  target?: HallTarget;
  pick?: HallPick;
  /** Played before the roll instead of after it. */
  beforeRoll?: true;
}

export const HALL_CARD_INFO: Record<HallCard, HallCardInfo> = {
  // Harbor Hall: trade.
  peddler: {
    hall: 'harbor',
    label: 'Peddler',
    icon: '🛒',
    text: 'Put the peddler on a land tile beside your buildings: you trade its resource 2:1 while it stays (on a gold tile, one resource you pick), and it is worth 1 VP while you hold it.',
    count: 6,
    target: 'hex',
  },
  levy: { hall: 'harbor', label: 'Monopoly', icon: '🧾', text: 'Name a resource: every opponent gives you 2 of it, if they have them.', count: 4, pick: 'resource' },
  wharf: {
    hall: 'harbor',
    label: 'Busy Wharf',
    icon: '📦',
    text: 'Every opponent holding goods swaps with you: you choose 1 of your resources to give each of them, and they give you 1 good (the one they hold most of).',
    count: 2,
    pick: 'swaps',
  },
  broker: { hall: 'harbor', label: 'Broker', icon: '🤝', text: 'Pick an opponent with more points than you: take 2 of their cards (resources or goods) at random.', count: 2, pick: 'player' },
  convoy: { hall: 'harbor', label: 'Convoy', icon: '⛵', text: 'Name a resource or a good: for the rest of your turn the bank takes it 2:1.', count: 2, pick: 'trade' },
  bazaar: { hall: 'harbor', label: 'Bazaar', icon: '🏺', text: 'Name a good: every opponent gives you 1 of it, if they have one.', count: 2, pick: 'good' },
  caravan: { hall: 'harbor', label: 'Caravan', icon: '🐫', text: 'Take 1 of each good.', count: 1 },
  tribute: { hall: 'harbor', label: 'Tribute', icon: '💰', text: 'Every opponent holding more cards than you gives you 1 of them at random.', count: 1 },
  dues: { hall: 'harbor', label: 'Harbor Dues', icon: '🏷️', text: 'Pick 1 resource for each harbor you have settled (at least 1, at most 3).', count: 1 },
  charter: { hall: 'harbor', label: 'Golden Charter', icon: '🏅', text: 'Worth 1 victory point, shown at once.', count: 1, vp: true },
  // Watch Hall: power over others.
  stormcaller: { hall: 'watch', label: 'Plunder', icon: '💰', text: 'Move the Robber, then take 1 card at random from everyone beside it.', count: 2 },
  turncoat: {
    hall: 'watch',
    label: 'Turncoat',
    icon: '🎭',
    text: 'Pick an opponent’s knight: it leaves them, and a knight of yours of the same rank joins you for free on a corner your roads reach.',
    count: 2,
    target: 'foeGuard',
  },
  envoy: {
    hall: 'watch',
    label: 'Envoy',
    icon: '🕊️',
    text: 'Remove a road with an open end (no building, knight, road or ship of its owner’s at one end). If it is yours, build it again for free.',
    count: 2,
    target: 'openRoad',
  },
  ambush: {
    hall: 'watch',
    label: 'Ambush',
    icon: '🗡️',
    text: 'Drive off an opponent’s knight standing on a corner your roads or ships touch: it flees down its owner’s roads, or goes home.',
    count: 2,
    target: 'foeGuardNear',
  },
  unrest: { hall: 'watch', label: 'Unrest', icon: '🔥', text: 'Every opponent with at least as many points as you discards half of their cards.', count: 2 },
  informer: { hall: 'watch', label: 'Informer', icon: '🕵️', text: 'Pick an opponent and look through their hall cards: take the one you want.', count: 3, pick: 'player' },
  rally: { hall: 'watch', label: 'Rally', icon: '📯', text: 'Ready all your knights for free.', count: 2 },
  feast: { hall: 'watch', label: 'Feast', icon: '🍷', text: 'Every opponent with more points than you gives you 2 cards (the ones they hold most of).', count: 2 },
  muster: { hall: 'watch', label: 'Muster', icon: '🪖', text: 'Recruit a knight for free.', count: 1, target: 'guardSpot' },
  drill: { hall: 'watch', label: 'Drill', icon: '🎖️', text: 'Promote one of your knights for free.', count: 1, target: 'promote' },
  signal: { hall: 'watch', label: 'Signal Fire', icon: '🏮', text: 'The raider fleet falls back 2 steps.', count: 1 },
  banner: { hall: 'watch', label: 'Hero’s Banner', icon: '🚩', text: 'Worth 1 victory point, shown at once.', count: 1, vp: true },
  // Lore Hall: know-how.
  omen: { hall: 'lore', label: 'Alchemist', icon: '🔮', text: 'Play before you roll: choose what the two dice show. The event die rolls as usual.', count: 2, pick: 'dice', beforeRoll: true },
  scaffold: { hall: 'lore', label: 'Scaffold', icon: '🏗️', text: 'Raise one of your halls a level for 1 good less.', count: 2, pick: 'hall' },
  tinkerer: { hall: 'lore', label: 'Tinkerer', icon: '🔧', text: 'Swap the numbers of 2 tiles (not a 2, 12, 6 or 8).', count: 2, target: 'twoHexes' },
  canals: { hall: 'lore', label: 'Canals', icon: '💧', text: 'Take 2 wheat for each wheat field beside your settlements and cities.', count: 2 },
  shafts: { hall: 'lore', label: 'Deep Shafts', icon: '🪨', text: 'Take 2 iron for each iron ridge beside your settlements and cities.', count: 2 },
  blueprints: { hall: 'lore', label: 'Blueprints', icon: '📘', text: 'Turn one of your settlements into a city for 2 iron and 1 wheat.', count: 2, target: 'outpost' },
  forge: { hall: 'lore', label: 'Forge', icon: '🔨', text: 'Promote 2 of your knights one rank each, for free.', count: 2 },
  // Still keyed 'scholar', the card it replaced, so games saved with one in hand still load.
  scholar: { hall: 'lore', label: 'Surveyors', icon: '📐', text: 'Build 2 roads (or ships, on sea maps) for free.', count: 2 },
  masonry: { hall: 'lore', label: 'Masonry', icon: '⚒️', text: 'Build a wall around one of your cities for free.', count: 1, target: 'wallSpot' },
  assay: { hall: 'lore', label: 'Assay', icon: '⚗️', text: 'Pick 1 resource for each city you own.', count: 1 },
  harvest: { hall: 'lore', label: 'Harvest', icon: '🌻', text: 'Pick one of your cities: every tile around it pays you 1 of its resource.', count: 1, target: 'city' },
  observatory: { hall: 'lore', label: 'Observatory', icon: '🔭', text: 'Worth 1 victory point, shown at once.', count: 1, vp: true },
};

/** Who holds the peddler, and on which tile. */
export interface Peddler {
  hex: number;
  owner: number;
  /** On a gold tile: the one resource its owner chose to trade 2:1 (gold is not a resource itself). */
  res?: Resource;
}

/** Why a player is owed resources of their choice: gold, the Lore Hall, a hall card, or a tie for the strongest defense. */
export type PickFrom = 'gold' | 'lore' | 'card' | 'defense';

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
  /** Guards & Raiders: hall cards played, including those played for nothing. */
  hallCardsPlayed: number;
  rolls: number;
  sevens: number;
  built: { road: number; ship: number; outpost: number; stronghold: number; guard: number };
  /** Guards & Raiders: goods made by cities. */
  goods: number;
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
  hallCardsPlayed: 0,
  rolls: 0,
  sevens: 0,
  built: { road: 0, ship: 0, outpost: 0, stronghold: 0, guard: 0 },
  goods: 0,
});

export interface Player {
  id: number;
  name: string;
  color: string;
  isBot: boolean;
  /** How well this player's bot plays (bots, and players on autopilot). */
  level?: BotLevel;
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
  /** Resources of their choice this player is owed (from gold, the Lore Hall or a card). The turn waits for them to pick (a turn timer running out picks for them). */
  goldOwed: number;
  /** What the resources in `goldOwed` come from. */
  pickFrom?: PickFrom | null;
  /** Guards & Raiders: goods from cities, the level of each hall, hall cards in hand, and victory-point hall cards shown. */
  goods: GoodsMap;
  halls: HallLevels;
  hallCards: HallCard[];
  /** Hall cards this player must give up: a card came when their hand was full (HALL.hand). The turn waits for them. */
  hallDrop: number;
  honors: number;
  /** Set only in online snapshots, where an opponent's hand and goods are hidden: how many cards they hold, resources and goods together. */
  handCount?: number;
  /** Set only in online snapshots, where an opponent's development cards are hidden: how many they hold. */
  cardCount?: number;
  /** Set only in online snapshots, where an opponent's hall cards are hidden: how many they hold. */
  hallCardCount?: number;
}

export type Phase =
  | 'setup'
  | 'roll'
  | 'discard'
  | 'storm'
  | 'steal'
  /** Informer: the current player looks through another player's hall cards and takes one. */
  | 'informer'
  | 'main'
  | 'trailblazer'
  | 'over';

export interface PlayerSetup {
  name: string;
  color: string;
  isBot: boolean;
  level?: BotLevel;
}

export interface GameOptions extends Partial<GameRules> {
  players: PlayerSetup[];
  seed?: number;
}

export type LogKind = 'roll' | 'build' | 'trade' | 'storm' | 'card' | 'info' | 'win' | 'lucky' | 'explore' | 'gold' | 'raid';

/** Values filled into a log line. Resource bundles are shown as icons; keys (card, terrain, res) are translated by the viewer. */
export type LogParams = Record<string, string | number | Partial<ResourceMap> | Partial<GoodsMap>>;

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
  /** The turn it happened in (0 while the island is being settled), so viewers can group the log by turn. */
  turn?: number;
  /** Whose turn that was. */
  turnOf?: number;
}

export type CardParams = { resources?: [Resource, Resource]; resource?: Resource };

/** Everything a player can do, as plain data so it can travel over the network. */
export type Action =
  | { type: 'placeSetupOutpost'; vertex: number }
  | { type: 'placeSetupRoad'; edge: number }
  | { type: 'placeSetupShip'; edge: number }
  | { type: 'roll'; shake?: number[]; hand?: HandThrow }
  | { type: 'discard'; resources: Partial<ResourceMap>; goods?: Partial<GoodsMap> }
  | { type: 'moveStorm'; hex: number }
  | { type: 'steal'; target: number }
  | { type: 'takeInformerCard'; card: HallCard }
  | { type: 'dropHallCard'; card: HallCard }
  | { type: 'buildRoad'; edge: number }
  | { type: 'buildShip'; edge: number }
  | { type: 'buildOutpost'; vertex: number }
  | { type: 'buildStronghold'; vertex: number }
  | { type: 'buyCard' }
  | { type: 'takeGold'; resources: Partial<ResourceMap> }
  | { type: 'playCard'; card: CardType; params?: CardParams }
  | { type: 'bankTrade'; give: TradeCard; get: TradeCard }
  | { type: 'offerTrade'; give: Partial<TradeMap>; get: Partial<TradeMap> }
  | { type: 'respondTrade'; accept: boolean }
  | { type: 'confirmTrade'; with: number }
  | { type: 'cancelTrade' }
  | { type: 'recruitGuard'; vertex: number }
  | { type: 'promoteGuard'; vertex: number }
  | { type: 'activateGuard'; vertex: number }
  | { type: 'chaseStorm'; vertex: number }
  | { type: 'buildPalisade'; vertex: number }
  | { type: 'raiseHall'; hall: Hall }
  | { type: 'playHallCard'; card: HallCard; vertex?: number; params?: HallParams }
  | { type: 'endFreeRoads' }
  | { type: 'endTurn' };

export type TradeResponse = 'accept' | 'decline' | null;

export interface TradeOffer {
  id: number;
  from: number;
  /** What the proposer hands over: resources, and goods with Knights & Raiders (missing from older offers: none). */
  give: ResourceMap & Partial<GoodsMap>;
  /** What the proposer asks for. */
  get: ResourceMap & Partial<GoodsMap>;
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
  /** How many times the raiders have attacked (missing from games saved before it was kept). */
  raids?: number;
  eventShip: boolean | null;
  /** The hall the last event die showed, when it showed one. */
  eventHall?: Hall | null;
  /** Who holds each hall's crown. */
  crowns?: Record<Hall, number | null>;
  /** Cards left in each hall deck (the decks themselves stay hidden). */
  hallDeckCounts?: Record<Hall, number>;
  /** The peddler, once a Peddler card has been played. */
  peddler?: Peddler | null;
  /** A Convoy card's 2:1 rate, until its player's turn ends. */
  convoy?: { pid: number; card: TradeCard } | null;
  /** A Stormcaller card moves the Storm: everyone beside it is robbed. */
  sweep?: boolean;
  /** What the discards are for: a 7 (then the Storm moves) or an Unrest card (then the turn goes on). */
  discardFor?: 'storm' | 'unrest';
  /** Tiles whose numbers a Tinkerer card changed, with their numbers now. */
  numbers?: Array<[number, NumberToken]>;
  /** The card the free roads being placed come from. */
  freeRoadsBy?: string | null;
  /** Informer: the player whose hall cards the current player is looking through. */
  informerFrom?: number | null;
  /** Fog tiles explored so far, in order. */
  revealed: FogReveal[];
  storm: number;
  /** The sea robber's tile, once it has been summoned (sea maps only). */
  maelstrom: number | null;
  /** Which robber moved last, so steals come from the right neighbours. */
  raider: 'storm' | 'maelstrom';
  /** A guard is chasing the Storm: it must go to another land tile. */
  chasing: boolean;
  /** Rush mode: who chases the Robber on someone else's turn (moving it and robbing in their place). */
  stormBy?: number | null;
  /** Rush mode: who places the free roads or takes the Informer's pick of a hall card they played on someone else's turn. */
  stepBy?: number | null;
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
