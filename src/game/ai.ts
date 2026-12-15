import { paysOn, tokenPips } from './board';
import { Game, WARDEN_MIN, goodsCount, handSize, isGood, resCount } from './game';
import {
  COSTS,
  GOODS,
  HALL,
  HALLS,
  HALL_CARD_INFO,
  HALL_INFO,
  RESOURCES,
  emptyGoods,
  emptyRes,
  isResource,
  type BotLevel,
  type BuildKind,
  type Good,
  type GoodsMap,
  type HallCard,
  type HallParams,
  type Resource,
  type ResourceMap,
  type TradeCard,
  type TradeMap,
} from './types';

const RES_WEIGHT: Record<Resource, number> = { timber: 1, clay: 1, fiber: 0.9, grain: 1, iron: 0.95 };
const MAX_ACTIONS_PER_TURN = 40;
/** What settling a new island (+1 VP) is worth when scoring a corner. */
const LANDFALL_VALUE = 4;
/** What building toward unexplored fog is worth. */
const FOG_VALUE = 9;
/** A spare-card road or ship must lead somewhere at least this good. */
const SPARE_BUILD_MIN = 3;
/** How far ahead (in edges) bots look past a new road or ship, and how fast the value of distant spots fades. */
const LOOKAHEAD = { road: 3, ship: 5 } as const;
const DECAY = { road: 0.55, ship: 0.8 } as const;

type EdgeKind = 'road' | 'ship';

const actionBudget = new WeakMap<Game, { turn: number; count: number }>();

/** How well a player's bot plays: as set for a bot, normal for everyone else (and players on autopilot). */
const levelOf = (game: Game, pid: number): BotLevel => game.players[pid].level ?? 'normal';
const isEasy = (game: Game, pid: number) => levelOf(game, pid) === 'easy';
const isHard = (game: Game, pid: number) => levelOf(game, pid) === 'hard';
/** Moves an easy bot makes in a turn before it calls it a day. */
const EASY_ACTIONS_PER_TURN = 10;

/**
 * A number from 0 to 1 that changes with the game but repeats for the same
 * position, so easy bots slip up the same way when a game is replayed.
 */
function whim(game: Game, pid: number, salt = 0): number {
  const x = Math.sin((game.turn + 1) * 12.9898 + (pid + 1) * 78.233 + game.log.length * 37.719 + salt * 4.1414) * 43758.5453;
  return x - Math.floor(x);
}

/** Expected production of a corner. Gold counts as a fifth of each resource unless `withGold` is false. */
function vertexYield(game: Game, v: number, ignoreStorm = false, withGold = true): ResourceMap {
  const out = emptyRes();
  for (const hid of game.board.vertices[v].hexes) {
    const h = game.board.hexes[hid];
    if (!h.terrain || h.terrain === 'wasteland' || h.number === null) continue;
    if (!ignoreStorm && hid === game.storm) continue;
    if (h.terrain !== 'gold') out[h.terrain] += tokenPips(h.number);
    else if (withGold) for (const r of RESOURCES) out[r] += tokenPips(h.number) / RESOURCES.length;
  }
  return out;
}

/** Dice outcomes (of 36) on which a corner's gold pays. */
function goldPips(game: Game, v: number): number {
  return game.board.vertices[v].hexes.reduce((s, hid) => {
    const h = game.board.hexes[hid];
    return s + (h.terrain === 'gold' && h.number !== null ? tokenPips(h.number) : 0);
  }, 0);
}

/** Gold pays whatever is needed, so it is worth more than any one resource. */
const GOLD_WEIGHT = 1.4;

export function playerYield(game: Game, pid: number): ResourceMap {
  const out = emptyRes();
  game.buildings.forEach((b, v) => {
    if (!b || b.owner !== pid) return;
    const y = vertexYield(game, v, true);
    for (const r of RESOURCES) out[r] += y[r] * (b.type === 'stronghold' ? 2 : 1);
  });
  return out;
}

/** What a bot needs to score corners, worked out once per decision. */
interface Context {
  have: ResourceMap;
  /** Land tiles on islands where an outpost would be a landfall. */
  newLand: Set<number>;
}

function context(game: Game, pid: number): Context {
  const newLand = new Set<number>();
  if (game.board.seafaring && game.phase !== 'setup') {
    const p = game.players[pid];
    const seen = new Set<number>();
    for (const h of game.board.hexes) {
      if (h.kind !== 'land' || seen.has(h.id)) continue;
      const isle = game.islandOf(h.id);
      for (const x of isle) seen.add(x);
      if (![...p.homeHexes, ...p.landfalls].some((x) => isle.has(x))) for (const x of isle) newLand.add(x);
    }
  }
  return { have: playerYield(game, pid), newLand };
}

/** How attractive a corner is for this player's next outpost. */
export function spotValue(game: Game, pid: number, v: number, ctx: Context = context(game, pid)): number {
  const y = vertexYield(game, v, true, false);
  const have = ctx.have;
  let score = goldPips(game, v) * GOLD_WEIGHT;
  for (const r of RESOURCES) {
    score += y[r] * RES_WEIGHT[r];
    if (y[r] > 0 && have[r] === 0) score += 2.5;
    else if (y[r] > 0 && have[r] < 3) score += 0.8;
  }
  const harbor = game.board.vertices[v].harbor;
  if (harbor === 'any') score += 1;
  else if (harbor) score += have[harbor] + y[harbor] >= 5 ? 2 : 0.4;
  if (game.board.vertices[v].hexes.some((h) => ctx.newLand.has(h))) score += LANDFALL_VALUE;
  return score;
}

const deficit = (hand: ResourceMap, cost: Partial<ResourceMap>) =>
  RESOURCES.reduce((s, r) => s + Math.max(0, (cost[r] ?? 0) - hand[r]), 0);

/** Can `spend` be paid without touching cards that `keep` (the next goal) needs? */
const spare = (hand: ResourceMap, spend: Partial<ResourceMap>, keep: Partial<ResourceMap>) =>
  RESOURCES.every((r) => hand[r] - (spend[r] ?? 0) >= Math.min(hand[r], keep[r] ?? 0));

function argmax<T>(items: T[], score: (t: T) => number): T | null {
  let best: T | null = null;
  let bestScore = -Infinity;
  for (const it of items) {
    const s = score(it);
    if (s > bestScore) {
      bestScore = s;
      best = it;
    }
  }
  return best;
}

const usable = (game: Game, e: number, kind: EdgeKind) => !game.edgeTaken(e) && (kind === 'road' ? game.edgeOnLand(e) : game.edgeOnSea(e));

/**
 * What lies beyond a new road or ship on edge `e`: the best open corner (or
 * unexplored fog) the network could reach from its far end, discounted by
 * distance.
 */
function prospect(game: Game, pid: number, e: number, kind: EdgeKind, ctx: Context): number {
  const { vertices, edges, hexes } = game.board;
  const joined = (v: number) =>
    game.buildings[v]?.owner === pid || vertices[v].edges.some((o) => o !== e && (game.roads[o] === pid || game.ships[o] === pid));
  const depth = new Map<number, number>();
  const queue = [edges[e].a, edges[e].b].filter((v) => !joined(v));
  for (const v of queue) depth.set(v, 0);
  let best = 0;
  for (let i = 0; i < queue.length; i++) {
    const v = queue[i];
    const d = depth.get(v)!;
    const fade = DECAY[kind] ** d;
    if (game.isOpenCorner(v)) best = Math.max(best, spotValue(game, pid, v, ctx) * fade);
    if (vertices[v].hexes.some((h) => hexes[h].kind === 'fog')) best = Math.max(best, FOG_VALUE * fade);
    const b = game.buildings[v];
    if (d >= LOOKAHEAD[kind] || (b && b.owner !== pid)) continue;
    for (const o of vertices[v].edges) {
      if (o === e || !usable(game, o, kind)) continue;
      const w = edges[o].a === v ? edges[o].b : edges[o].a;
      if (!depth.has(w)) {
        depth.set(w, d + 1);
        queue.push(w);
      }
    }
  }
  return best;
}

/** The most promising road or ship to build next; null if none leads anywhere useful. */
export function bestExpansion(game: Game, pid: number, kinds: EdgeKind[] = ['road', 'ship']): { kind: EdgeKind; edge: number; score: number } | null {
  const ctx = context(game, pid);
  let best: { kind: EdgeKind; edge: number; score: number } | null = null;
  for (const kind of kinds) {
    const spots = kind === 'road' ? game.validRoadSpots(pid) : game.validShipSpots(pid);
    for (const edge of spots) {
      const score = prospect(game, pid, edge, kind, ctx);
      if (score > (best?.score ?? 0)) best = { kind, edge, score };
    }
  }
  return best;
}

/** Guards & Raiders: will the next raid likely hurt this player, so guards are worth paying for now? */
function raidDanger(game: Game, pid: number): boolean {
  if (!game.rules.raiders) return false;
  const strength = game.raidStrength();
  const from = isEasy(game, pid) ? 5 : isHard(game, pid) ? 2 : 3;
  if (strength === 0 || game.raidTrack < from) return false;
  const total = game.players.reduce((s, p) => s + game.defenseOf(p.id), 0);
  if (total >= strength + 1) return false;
  const owns = game.buildings.some((b) => b?.owner === pid && b.type === 'stronghold');
  return owns || game.raidTrack >= 5;
}

/** A corner for a new guard: next to the bot's own buildings, and better still beside the Storm. */
function guardSpot(game: Game, pid: number, spots = game.validGuardSpots(pid)): number | null {
  const stormCorners = new Set(game.board.hexes[game.storm].vertices);
  return argmax(spots, (v) => {
    let s = stormCorners.has(v) ? 2 : 0;
    for (const n of game.board.vertices[v].neighbors) if (game.buildings[n]?.owner === pid) s += 1;
    return s;
  });
}

/** The goods a bot wants of a kind: enough for the next level of its hall (none once the hall is at the top). */
function goodNeed(game: Game, pid: number, g: Good): number {
  const level = game.players[pid].halls[HALLS.find((h) => HALL_INFO[h].good === g)!];
  return level < HALL.max ? level + 1 : 0;
}

/** A Tinkerer swap that brings a better number to the bot's land: [two tiles], or null when none helps. */
function tinkerSwap(game: Game, pid: number): [number, number] | null {
  const spots = game.tinkerSpots();
  // What a tile's number is worth to the bot: its own buildings around it (cities twice), less a little for rivals'.
  const weight = (h: number) =>
    game.board.hexes[h].vertices.reduce((s, v) => {
      const b = game.buildings[v];
      if (!b) return s;
      const w = b.type === 'stronghold' ? 2 : 1;
      return s + (b.owner === pid ? w : -0.5 * w);
    }, 0);
  let best: [number, number] | null = null;
  let gain = 1;
  for (const a of spots) {
    for (const b of spots) {
      if (a >= b) continue;
      const pa = tokenPips(game.board.hexes[a].number!);
      const pb = tokenPips(game.board.hexes[b].number!);
      const g = (pb - pa) * weight(a) + (pa - pb) * weight(b);
      if (g > gain) {
        gain = g;
        best = [a, b];
      }
    }
  }
  return best;
}

/** The dice an Omen card sets: the total that pays the bot most (never a 7), with the red die as low as it goes, for hall cards. */
function omenDice(game: Game, pid: number): [number, number] {
  const value = (sum: number) => {
    let s = 0;
    for (const h of game.board.hexes) {
      if (h.id === game.storm || h.number === null || !paysOn(h.number, sum)) continue;
      for (const v of h.vertices) {
        const b = game.buildings[v];
        if (!b) continue;
        const w = b.type === 'stronghold' ? 2 : 1;
        s += b.owner === pid ? w : -0.4 * w;
      }
    }
    return s;
  };
  const sum = argmax([2, 3, 4, 5, 6, 8, 9, 10, 11, 12], value)!;
  const red = Math.max(1, sum - 6);
  return [sum - red, red];
}

/** Guards & Raiders moves: chase the Storm off the bot's land, and ready guards before a raid. */
function tryGuards(game: Game, pid: number): boolean {
  if (!game.rules.raiders) return false;
  if (pid === game.current && stormHurts(game, pid)) {
    const v = game.validChaseSpots(pid)[0];
    if (v !== undefined) {
      game.chaseStorm(v);
      return true;
    }
  }
  if (!raidDanger(game, pid)) return false;
  if (game.canAfford(pid, 'activate')) {
    const v = game.validActivateSpots(pid)[0];
    if (v !== undefined) {
      game.activateGuard(v, pid);
      return true;
    }
  }
  if (game.canAfford(pid, 'guard')) {
    const v = guardSpot(game, pid);
    if (v !== null) {
      game.recruitGuard(v, pid);
      return true;
    }
  }
  if (game.canAfford(pid, 'promote') && resCount(game.players[pid].hand) > 5) {
    const v = game.validPromoteSpots(pid).find((s) => game.guards[s]?.active);
    if (v !== undefined) {
      game.promoteGuard(v, pid);
      return true;
    }
  }
  if (game.canAfford(pid, 'palisade') && game.players[pid].hand.clay >= 3) {
    const v = game.validPalisadeSpots(pid)[0];
    if (v !== undefined) {
      game.buildPalisade(v, pid);
      return true;
    }
  }
  return false;
}

/** Guards & Raiders: the hall to raise now, if any: the one closest to its crown. */
function hallToRaise(game: Game, pid: number) {
  return argmax(
    HALLS.filter((h) => game.canRaiseHall(pid, h)),
    (h) => game.players[pid].halls[h],
  );
}

/** Where a hall card that needs a corner goes. */
function hallCardTarget(game: Game, pid: number, card: HallCard): number | undefined {
  const spots = game.hallCardSpots(pid, card);
  switch (HALL_CARD_INFO[card].target) {
    case 'guardSpot':
      return guardSpot(game, pid) ?? undefined;
    case 'promote':
      return argmax(spots, (v) => game.guards[v]!.rank + (game.guards[v]!.active ? 1 : 0)) ?? undefined;
    case 'city':
      return argmax(spots, (v) => resCount(vertexYield(game, v)) + game.board.vertices[v].hexes.filter((h) => h !== game.storm && game.board.hexes[h].terrain).length) ?? undefined;
    case 'wallSpot':
      return spots[0];
    default:
      return undefined;
  }
}

/** How a bot plays a hall card now: its spot and choices, or null to keep it for later. `force` plays it anyway (to make room). */
function hallCardPlay(game: Game, pid: number, card: HallCard, force: boolean): { vertex?: number; params?: HallParams } | null {
  const p = game.players[pid];
  const spots = game.hallCardSpots(pid, card);
  const others = game.players.filter((o) => o.id !== pid);
  const goal = COSTS[chooseGoal(game, pid)];
  const guardWorth = (v: number) => game.guards[v]!.rank * 2 + (game.guards[v]!.active ? 1 : 0);
  switch (card) {
    case 'muster':
    case 'drill':
    case 'harvest':
    case 'masonry': {
      const vertex = hallCardTarget(game, pid, card);
      return vertex === undefined ? null : { vertex };
    }
    case 'blueprints': {
      const v = argmax(spots, (s) => resCount(vertexYield(game, s, true)));
      return v === null ? null : { vertex: v };
    }
    case 'turncoat': {
      const v = argmax(spots, guardWorth);
      if (v === null) return null;
      const v2 = guardSpot(game, pid, game.turncoatSpots(pid, v));
      return { vertex: v, params: v2 === null ? {} : { vertex2: v2 } };
    }
    case 'ambush': {
      const v = argmax(spots, guardWorth);
      return v === null ? null : { vertex: v };
    }
    case 'envoy': {
      // A rival's road, the Longest Road holder's first; never its own unless it must.
      const e = argmax(
        spots.filter((x) => game.roads[x] !== pid),
        (x) => (game.roads[x] === game.longestRoadHolder ? 10 : 0) + game.publicVp(game.roads[x]!),
      );
      if (e !== null) return { params: { edge: e } };
      return force && spots.length ? { params: { edge: spots[0] } } : null;
    }
    case 'peddler': {
      if (game.peddler?.owner === pid && !force) return null;
      // A tile of the resource it holds most of (to trade 2:1), then a busy one. On gold it names
      // that resource itself, so gold counts as its biggest pile.
      const most = argmax([...RESOURCES], (r) => p.hand[r] * 10 - game.harborRatio(pid, r))!;
      const h = argmax(spots, (x) => {
        const hex = game.board.hexes[x];
        const t = hex.terrain;
        const r = t === 'gold' ? most : t && isResource(t) ? t : null;
        return (r ? p.hand[r] * 2 : 0) + (hex.number !== null ? tokenPips(hex.number) * 0.3 : 0);
      });
      if (h === null) return null;
      return game.board.hexes[h].terrain === 'gold' ? { params: { hexes: [h], res: most } } : { params: { hexes: [h] } };
    }
    case 'tinkerer': {
      const swap = tinkerSwap(game, pid);
      if (swap) return { params: { hexes: swap } };
      return force && spots.length >= 2 ? { params: { hexes: [spots[0], spots[1]] } } : null;
    }
    case 'broker':
    case 'informer': {
      const o = argmax(game.hallVictims(pid, card), (x) => (card === 'informer' ? game.players[x].hallCards.length : handSize(game.players[x])));
      return o === null ? null : { params: { player: o } };
    }
    case 'levy': {
      const r = argmax([...RESOURCES], (x) => others.reduce((s, o) => s + Math.min(2, o.hand[x]), 0) * (p.hand[x] < (goal[x] ?? 0) ? 2 : 1));
      return { params: { res: r! } };
    }
    case 'wharf': {
      // A resource for each opponent holding goods: the ones it has most to spare of.
      const hand = { ...p.hand };
      const gives = game.players.map((o) => {
        if (o.id === pid || goodsCount(o.goods) === 0) return null;
        const r = argmax(RESOURCES.filter((x) => hand[x] > 0), (x) => hand[x] - (goal[x] ?? 0));
        if (r !== null) hand[r]--;
        return r;
      });
      return { params: { gives } };
    }
    case 'bazaar': {
      const g = argmax([...GOODS], (x) => others.filter((o) => o.goods[x] > 0).length * 2 + goodNeed(game, pid, x) * 0.1);
      return { params: { good: g! } };
    }
    case 'convoy': {
      // The card it has most to spare of, if 2:1 is better than the rate it has.
      const spareOf = (x: TradeCard) => (isGood(x) ? p.goods[x] - goodNeed(game, pid, x) : p.hand[x] - (goal[x] ?? 0));
      const x = argmax<TradeCard>([...RESOURCES, ...GOODS], spareOf);
      if (x === null) return null;
      if (spareOf(x) >= 2 && game.tradeRatio(pid, x) > 2) return { params: { trade: x } };
      return force ? { params: { trade: x } } : null;
    }
    case 'scaffold': {
      const h = argmax(
        HALLS.filter((x) => game.canRaiseHall(pid, x, 1)),
        (x) => p.halls[x],
      );
      return h === null ? null : { params: { hall: h } };
    }
    case 'signal':
      return game.raidTrack >= 3 || force ? {} : null;
    case 'rally':
      return raidDanger(game, pid) || game.raidTrack >= 4 || force ? {} : null;
    case 'forge':
      return raidDanger(game, pid) || game.raidTrack >= 3 || force ? {} : null;
    // Surveyors' free roads wait until there is somewhere worth building them.
    case 'scholar':
      return bestExpansion(game, pid) !== null || force ? {} : null;
    // Played before the roll (see botStep).
    case 'omen':
      return force ? {} : null;
    default:
      return {};
  }
}

/** Guards & Raiders: play hall cards that help now; one that cannot help only to make room in a full hand. */
function tryHallCards(game: Game, pid: number): boolean {
  if (!game.mayPlayHallCards(pid)) return false;
  const p = game.players[pid];
  const full = p.hallCards.length >= HALL.hand;
  for (const card of [...new Set(p.hallCards)]) {
    if (!game.hallCardUseful(pid, card)) {
      if (!full) continue;
      game.playHallCard(card);
      return true;
    }
    // Easy bots forget their cards now and then.
    if (!full && isEasy(game, pid) && whim(game, pid, HALL_CARDS_SALT) < 0.5) continue;
    const play = hallCardPlay(game, pid, card, full);
    if (!play) continue;
    game.playHallCard(card, play.vertex, play.params);
    return true;
  }
  return false;
}
const HALL_CARDS_SALT = 3;

/** Guards & Raiders: goods of a hall already at the top are only good for trading. */
function spareGood(game: Game, pid: number): Good | null {
  const p = game.players[pid];
  return GOODS.find((g) => HALLS.some((h) => HALL_INFO[h].good === g && p.halls[h] >= HALL.max) && p.goods[g] >= game.tradeRatio(pid, g)) ?? null;
}

export function chooseGoal(game: Game, pid: number): BuildKind {
  const p = game.players[pid];
  const hand = p.hand;
  const options: Array<{ kind: BuildKind; cost: number }> = [];
  if (raidDanger(game, pid)) {
    if (game.validActivateSpots(pid).length) options.push({ kind: 'activate', cost: deficit(hand, COSTS.activate) - 1 });
    else if (game.validGuardSpots(pid).length) options.push({ kind: 'guard', cost: deficit(hand, COSTS.guard) - 1 });
  }
  if (game.validStrongholdSpots(pid).length) options.push({ kind: 'stronghold', cost: deficit(hand, COSTS.stronghold) });
  if (p.outpostsLeft > 0 && game.validOutpostSpots(pid).length) {
    options.push({ kind: 'outpost', cost: deficit(hand, COSTS.outpost) });
  } else if (p.outpostsLeft > 0) {
    const next = bestExpansion(game, pid);
    if (next) options.push({ kind: next.kind, cost: deficit(hand, COSTS[next.kind]) + 0.5 });
  }
  if (game.deckSize) options.push({ kind: 'card', cost: deficit(hand, COSTS.card) + 1.5 });
  return argmax(options, (o) => -o.cost)?.kind ?? 'card';
}

function stormHurts(game: Game, pid: number): boolean {
  const h = game.board.hexes[game.storm];
  return h.number !== null && h.vertices.some((v) => game.buildings[v]?.owner === pid);
}

/** Where to send the Storm (a land tile) or the Maelstrom (a sea tile, to hit rivals' ships). */
function chooseStormHex(game: Game, pid: number): number {
  const hexes = [...game.stormSpots(), ...game.maelstromSpots()].map((id) => game.board.hexes[id]);
  const rival = (o: number) => 1 + game.publicVp(o) / 5 + (handSize(game.players[o]) > 0 ? 1 : 0);
  // Easy bots send it anywhere that spares their own land.
  if (isEasy(game, pid)) {
    const fine = hexes.filter((h) => h.kind === 'land' && !h.vertices.some((v) => game.buildings[v]?.owner === pid));
    if (fine.length) return fine[Math.floor(whim(game, pid, 5) * fine.length)].id;
  }
  // Hard bots go for whoever is closest to winning.
  const leader = isHard(game, pid) ? argmax(game.players.filter((o) => o.id !== pid), (o) => game.publicVp(o.id))?.id : undefined;
  return argmax(hexes, (h) => {
    if (h.kind === 'sea') {
      let score = -0.5;
      for (const e of h.edges) {
        const o = game.ships[e];
        if (o !== null) score += o === pid ? -2 : rival(o);
      }
      return score;
    }
    if (h.number === null) return -0.5;
    let score = 0;
    for (const v of h.vertices) {
      const b = game.buildings[v];
      if (!b) continue;
      const w = tokenPips(h.number) * (b.type === 'stronghold' ? 2 : 1);
      if (b.owner === pid) score -= w * 3;
      else score += w * (1 + game.publicVp(b.owner) / 5 + (b.owner === leader ? 1 : 0)) + (handSize(game.players[b.owner]) > 0 ? 1 : 0);
    }
    return score;
  })!.id;
}

/** What a bot takes from gold: first what its next goal lacks, then what it holds least of. */
function chooseGold(game: Game, pid: number): ResourceMap {
  const p = game.players[pid];
  const hand = { ...p.hand };
  const bank = { ...game.bank };
  const cost = COSTS[chooseGoal(game, pid)];
  const out = emptyRes();
  for (let i = 0; i < p.goldOwed; i++) {
    const r = argmax(
      RESOURCES.filter((x) => bank[x] > 0),
      (x) => (hand[x] < (cost[x] ?? 0) ? 10 : 0) - hand[x],
    );
    if (!r) break;
    out[r]++;
    hand[r]++;
    bank[r]--;
  }
  return out;
}

/**
 * Rush mode: something a bot builds right now outside its own turn. Only what
 * it can pay for outright; trading waits for its turn.
 */
function rushMove(game: Game, pid: number): (() => void) | null {
  if (!game.rules.rushMode || pid === game.current || !game.mayBuild(pid)) return null;
  const hall = game.rules.raiders ? hallToRaise(game, pid) : null;
  if (hall) return () => game.raiseHall(hall, pid);
  if (raidDanger(game, pid) && game.canAfford(pid, 'activate')) {
    const v = game.validActivateSpots(pid)[0];
    if (v !== undefined) return () => game.activateGuard(v, pid);
  }
  if (game.canAfford(pid, 'stronghold')) {
    const v = argmax(game.validStrongholdSpots(pid), (s) => resCount(vertexYield(game, s, true)));
    if (v !== null) return () => game.buildStronghold(v, pid);
  }
  if (game.canAfford(pid, 'outpost')) {
    const ctx = context(game, pid);
    const v = argmax(game.validOutpostSpots(pid), (s) => spotValue(game, pid, s, ctx));
    if (v !== null) return () => game.buildOutpost(v, pid);
  }
  const goal = chooseGoal(game, pid);
  if ((goal === 'road' || goal === 'ship') && game.canAfford(pid, goal)) {
    const next = bestExpansion(game, pid, [goal]);
    if (next) return () => buildEdge(game, next, pid);
  }
  if (goal === 'card' && game.canAfford(pid, 'card') && game.deckSize) return () => game.buyCard(pid);
  return null;
}

function rushBuilder(game: Game): (() => void) | null {
  if (!game.rules.rushMode) return null;
  for (const p of game.players) {
    if (!p.isBot) continue;
    const move = rushMove(game, p.id);
    if (move) return move;
  }
  return null;
}

const goldBot = (game: Game) => game.players.find((p) => p.isBot && p.goldOwed > 0) ?? null;
const dropBot = (game: Game) => game.players.find((p) => p.isBot && p.hallDrop > 0) ?? null;

/** A person is still choosing (resources the turn paid them, a hall card to give up): the bot whose turn it is waits for them, as the turn cannot end before they have. */
const awaitsPick = (game: Game) => (game.phase === 'main' || game.phase === 'trailblazer') && game.players.some((p) => !p.isBot && (p.goldOwed > 0 || p.hallDrop > 0));

function chooseVictim(game: Game): number {
  // Someone with a card to give, when anyone beside the Robber has one.
  const all = game.stealTargets();
  const rich = all.filter((t) => handSize(game.players[t]) > 0);
  const targets = rich.length ? rich : all;
  if (isEasy(game, game.current)) return targets[Math.floor(whim(game, game.current, 7) * targets.length)];
  return argmax(targets, (t) => game.publicVp(t) * 10 + handSize(game.players[t]))!;
}

/** What a bot throws away when it must discard: resources and goods it needs least (easy bots pick at random). */
function chooseDiscard(game: Game, pid: number): { res: ResourceMap; goods: GoodsMap } {
  const p = game.players[pid];
  const hand = { ...p.hand };
  const goods = { ...p.goods };
  const cost = COSTS[chooseGoal(game, pid)];
  const out = { res: emptyRes(), goods: emptyGoods() };
  for (let i = 0; i < game.pendingDiscard[pid]; i++) {
    const held: TradeCard[] = [...RESOURCES.filter((x) => hand[x] > 0), ...GOODS.filter((g) => goods[g] > 0)];
    const x = isEasy(game, pid)
      ? held[Math.floor(whim(game, pid, 11 + i) * held.length)]
      : argmax(held, (c) => (isGood(c) ? goods[c] - goodNeed(game, pid, c) * 1.2 : hand[c] - (cost[c] ?? 0) * 1.5))!;
    if (isGood(x)) {
      goods[x]--;
      out.goods[x]++;
    } else {
      hand[x]--;
      out.res[x]++;
    }
  }
  return out;
}

function tryBankTrade(game: Game, pid: number, goal: BuildKind): boolean {
  const hand = game.players[pid].hand;
  const cost = COSTS[goal];
  const need = RESOURCES.filter((r) => hand[r] < (cost[r] ?? 0) && game.bank[r] > 0);
  const good = game.rules.raiders ? spareGood(game, pid) : null;
  if (good && need.length) {
    game.bankTrade(good, need[0]);
    return true;
  }
  const easy = isEasy(game, pid);
  for (const r of need) {
    const give = argmax(
      RESOURCES.filter((g) => g !== r && hand[g] - (cost[g] ?? 0) >= game.tradeRatio(pid, g) && (!easy || game.tradeRatio(pid, g) < 4)),
      (g) => hand[g] - (cost[g] ?? 0) - game.tradeRatio(pid, g),
    );
    if (give) {
      game.bankTrade(give, r);
      return true;
    }
  }
  return false;
}

function tryPlayCard(game: Game, pid: number): boolean {
  const playable = game.playableCards(pid);
  if (!playable.length) return false;
  const p = game.players[pid];

  if (playable.includes('scout')) {
    const wantsWarden =
      p.scoutsPlayed + 1 >= WARDEN_MIN &&
      game.wardenHolder !== pid &&
      (game.wardenHolder === null || p.scoutsPlayed + 1 > game.players[game.wardenHolder].scoutsPlayed);
    if (stormHurts(game, pid) || wantsWarden) {
      game.playCard('scout');
      return true;
    }
  }
  const goal = chooseGoal(game, pid);
  const cost = COSTS[goal];
  const missing = RESOURCES.flatMap((r) => Array<Resource>(Math.max(0, (cost[r] ?? 0) - p.hand[r])).fill(r));

  if (playable.includes('windfall') && missing.length > 0 && missing.length <= 2) {
    const picks = [...missing];
    while (picks.length < 2) picks.push(argmax([...RESOURCES], (r) => -p.hand[r])!);
    if (picks.every((r) => game.bank[r] >= picks.filter((x) => x === r).length)) {
      game.playCard('windfall', { resources: [picks[0], picks[1]] });
      return true;
    }
  }
  if (playable.includes('trailblazer') && game.validOutpostSpots(pid).length === 0 && bestExpansion(game, pid) !== null) {
    game.playCard('trailblazer');
    return true;
  }
  if (playable.includes('embargo') && missing.length > 0) {
    const target = argmax(missing, (r) => game.players.reduce((s, o) => s + (o.id === pid ? 0 : Math.min(2, o.hand[r])), 0))!;
    game.playCard('embargo', { resource: target });
    return true;
  }
  return false;
}

function buildEdge(game: Game, next: { kind: EdgeKind; edge: number }, pid = game.current): void {
  if (next.kind === 'road') game.buildRoad(next.edge, pid);
  else game.buildShip(next.edge, pid);
}

function mainStep(game: Game, pid: number): void {
  const p = game.players[pid];
  if (tryPlayCard(game, pid)) return;
  if (tryHallCards(game, pid)) return;
  const hall = game.rules.raiders ? hallToRaise(game, pid) : null;
  if (hall) return game.raiseHall(hall);
  if (tryGuards(game, pid)) return;

  if (game.canAfford(pid, 'stronghold')) {
    const v = argmax(game.validStrongholdSpots(pid), (s) => resCount(vertexYield(game, s, true)));
    if (v !== null) return game.buildStronghold(v);
  }
  if (game.canAfford(pid, 'outpost')) {
    const ctx = context(game, pid);
    const v = argmax(game.validOutpostSpots(pid), (s) => spotValue(game, pid, s, ctx));
    if (v !== null) return game.buildOutpost(v);
  }
  const goal = chooseGoal(game, pid);
  if ((goal === 'road' || goal === 'ship') && game.canAfford(pid, goal)) {
    const next = bestExpansion(game, pid, [goal]);
    if (next) return buildEdge(game, next);
  }
  if (goal === 'card' && game.canAfford(pid, 'card') && game.deckSize) {
    game.buyCard();
    return;
  }
  const easy = isEasy(game, pid);
  // Spare cards go into a road or ship that leads somewhere good (or into the fog).
  const spareKinds = easy ? [] : (['road', 'ship'] as const).filter((k) => game.canAfford(pid, k) && spare(p.hand, COSTS[k], COSTS[goal]));
  const extra = spareKinds.length ? bestExpansion(game, pid, spareKinds) : null;
  if (extra && extra.score >= SPARE_BUILD_MIN) return buildEdge(game, extra);
  if (tryBankTrade(game, pid, goal)) return;

  // Spend down a big hand rather than lose half of it to the Storm (easy bots don't think of it).
  if (!easy && handSize(p) > game.discardLimitFor(pid)) {
    if (game.canAfford(pid, 'card') && game.deckSize) {
      game.buyCard();
      return;
    }
    const kinds = (['road', 'ship'] as const).filter((k) => game.canAfford(pid, k));
    const next = kinds.length ? bestExpansion(game, pid, kinds) : null;
    if (next) return buildEdge(game, next);
    // Hard bots also pour spare goods into a hall.
    const hall = isHard(game, pid) && game.rules.raiders ? hallToRaise(game, pid) : null;
    if (hall) return game.raiseHall(hall);
  }
  game.endTurn();
}

function setupStep(game: Game, pid: number): void {
  const ctx = context(game, pid);
  if (game.setupStage === 'outpost') {
    const spots = game.setupSpots();
    if (isEasy(game, pid) && spots.length > 1) {
      const ranked = [...spots].sort((a, b) => spotValue(game, pid, b, ctx) - spotValue(game, pid, a, ctx)).slice(0, 6);
      game.placeSetupOutpost(ranked[Math.floor(whim(game, pid, 13) * ranked.length)]);
    } else game.placeSetupOutpost(argmax(spots, (v) => spotValue(game, pid, v, ctx))!);
  } else {
    const roads = game.validRoadSpots(pid);
    const ships = roads.length ? [] : game.validShipSpots(pid);
    // On a sea map a building may stand where no road fits: then it takes a ship.
    if (ships.length) game.placeSetupShip(argmax(ships, (e) => prospect(game, pid, e, 'ship', ctx))!);
    else game.placeSetupRoad(argmax(roads, (e) => prospect(game, pid, e, 'road', ctx))!);
  }
}

/** A bot that still owes an answer to the open trade offer, if any. */
function pendingTradeResponder(game: Game): number | null {
  const o = game.tradeOffer;
  if (!o || !game.tradeOpen()) return null;
  const bot = game.players.find((p) => p.isBot && p.id !== o.from && o.responses[p.id] === null);
  return bot ? bot.id : null;
}

/** True when some bot has a move to make right now. */
export function botNeedsToAct(game: Game): boolean {
  if (game.phase === 'over') return false;
  if (pendingTradeResponder(game) !== null || goldBot(game) || dropBot(game)) return true;
  if (game.phase === 'discard') return game.players.some((p) => p.isBot && game.pendingDiscard[p.id] > 0);
  // Rush mode: a step someone took on another's turn (a knight chasing the Robber, a hall card's free roads or pick) is theirs to finish.
  const turnBot = game.mover === game.current ? game.currentPlayer.isBot && !awaitsPick(game) : game.players[game.mover].isBot;
  return turnBot || rushBuilder(game) !== null;
}

/**
 * Performs one action for a bot whose move it is. Returns false when no bot
 * needs to act (a human must move, or the game is over).
 */
export function botStep(game: Game): boolean {
  if (game.phase === 'over') return false;

  const responder = pendingTradeResponder(game);
  if (responder !== null) {
    const o = game.tradeOffer!;
    game.respondTrade(responder, botAcceptsTrade(game, responder, o.get, o.give, o.from));
    return true;
  }

  const miner = goldBot(game);
  if (miner) {
    game.takeGold(miner.id, chooseGold(game, miner.id));
    return true;
  }

  const dropper = dropBot(game);
  if (dropper) {
    game.dropHallCard(dropper.id, chooseHallDrop(game, dropper.id));
    return true;
  }

  if (game.phase === 'discard') {
    const bot = game.players.find((p) => p.isBot && game.pendingDiscard[p.id] > 0);
    if (!bot) return false;
    const d = chooseDiscard(game, bot.id);
    game.discard(bot.id, d.res, d.goods);
    return true;
  }

  const rush = rushBuilder(game);
  if (rush) {
    rush();
    return true;
  }

  // Rush mode: a step someone took on another's turn is theirs to finish (a bot's when a player was taken over).
  if (game.mover !== game.current) {
    if (!game.players[game.mover].isBot) return false;
    offTurnStep(game, game.mover);
    return true;
  }

  const pid = game.current;
  const p = game.players[pid];
  if (!p.isBot) return false;
  if (awaitsPick(game)) return false;

  const budget = actionBudget.get(game);
  if (!budget || budget.turn !== game.turn) actionBudget.set(game, { turn: game.turn, count: 0 });
  const spent = actionBudget.get(game)!;
  spent.count++;

  const maxActions = isEasy(game, pid) ? EASY_ACTIONS_PER_TURN : MAX_ACTIONS_PER_TURN;
  switch (game.phase) {
    case 'setup':
      setupStep(game, pid);
      return true;
    case 'roll':
      if (game.playableCards(pid).includes('scout') && stormHurts(game, pid)) game.playCard('scout');
      else if (!isEasy(game, pid) && p.hallCards.includes('omen') && game.mayPlayHallCard(pid, 'omen')) game.playHallCard('omen', undefined, { dice: omenDice(game, pid) });
      else game.roll();
      return true;
    case 'storm':
      game.moveStorm(chooseStormHex(game, pid));
      return true;
    case 'steal':
      game.steal(chooseVictim(game));
      return true;
    case 'informer':
      game.takeInformerCard(chooseInformerCard(game, pid));
      return true;
    case 'trailblazer': {
      const next = bestExpansion(game, pid);
      if (!next || spent.count > MAX_ACTIONS_PER_TURN) game.endTurn();
      else buildEdge(game, next);
      return true;
    }
    case 'main':
      if (spent.count > maxActions) game.endTurn();
      else mainStep(game, pid);
      return true;
    default:
      return false;
  }
}

/** Rush mode: a bot finishes a step it took on someone else's turn (the Robber, free roads, an Informer's pick). */
function offTurnStep(game: Game, pid: number): void {
  switch (game.phase) {
    case 'storm':
      game.moveStorm(chooseStormHex(game, pid));
      return;
    case 'steal':
      game.steal(chooseVictim(game));
      return;
    case 'informer':
      game.takeInformerCard(chooseInformerCard(game, pid));
      return;
    case 'trailblazer': {
      const next = bestExpansion(game, pid);
      if (next) buildEdge(game, next, pid);
      else game.endFreeRoads();
      return;
    }
  }
}

/**
 * Makes the moves a player owes when their turn timer runs out: the plainest
 * legal ones (roll, place, discard, move the Storm), never building or trading
 * with their cards, then ends the turn.
 */
/** Informer: the hall card to take from the player looked through, one this player could play now if there is one. */
/** Which hall card a bot over the hand limit gives up: the newest one it has no use for, or else the newest. */
export function chooseHallDrop(game: Game, pid: number): HallCard {
  const cards = game.players[pid].hallCards;
  return [...cards].reverse().find((c) => !game.hallCardUseful(pid, c)) ?? cards[cards.length - 1];
}

export function chooseInformerCard(game: Game, pid: number): HallCard {
  const cards = game.players[game.informerFrom!].hallCards;
  return cards.find((c) => game.hallCardUseful(pid, c)) ?? cards[0];
}

export function forceMove(game: Game, pid: number): void {
  // In setup one placement (outpost and road) is all that is owed, even when the snake order gives this player the next one too.
  const setupAt = game.phase === 'setup' ? game.setupIndex : null;
  for (let i = 0; i < 12 && game.phase !== 'over' && game.waitingOn().includes(pid); i++) {
    if (setupAt !== null && (game.phase !== 'setup' || game.setupIndex !== setupAt)) break;
    if (game.players[pid].goldOwed > 0) {
      game.autoPick(pid);
      continue;
    }
    // Out of time with a hand over the limit: the new card goes back, and the hand stays as it was.
    if (game.players[pid].hallDrop > 0) {
      const cards = game.players[pid].hallCards;
      game.dropHallCard(pid, cards[cards.length - 1]);
      continue;
    }
    switch (game.phase) {
      case 'discard': {
        const d = chooseDiscard(game, pid);
        game.discard(pid, d.res, d.goods);
        break;
      }
      case 'setup':
        setupStep(game, pid);
        break;
      case 'roll':
        game.roll();
        break;
      case 'storm':
        game.moveStorm(chooseStormHex(game, pid));
        break;
      case 'steal':
        game.steal(chooseVictim(game));
        break;
      case 'informer':
        game.takeInformerCard(chooseInformerCard(game, pid));
        break;
      default:
        // Rush mode: free roads from a hall card played on someone else's turn are given up; the turn is not theirs to end.
        if (game.phase === 'trailblazer' && game.mover !== game.current) {
          game.endFreeRoads();
          break;
        }
        if (game.tradeOffer?.from === pid) game.cancelTrade(pid);
        // The turn is up: whatever is still unpicked is picked for its owner.
        for (const o of game.players) if (o.goldOwed > 0) game.autoPick(o.id);
        for (const o of game.players) while (o.hallDrop > 0) game.dropHallCard(o.id, o.hallCards[o.hallCards.length - 1]);
        game.endTurn();
    }
  }
}

/** A turn timer ran out: says so in the log and makes the owed moves for everyone who was late. */
export function timeOut(game: Game, late: number[]): void {
  if (!late.length) return;
  game.announce('timeUp', { names: late.map((i) => game.players[i].name).join(', ') });
  for (const pid of late) {
    try {
      forceMove(game, pid);
    } catch (err) {
      console.error('Forced move failed', err);
    }
  }
}

/** Would this bot accept: it gives `botGives` and receives `botGets` from the player `from`? */
export function botAcceptsTrade(
  game: Game,
  botId: number,
  botGives: Partial<TradeMap>,
  botGets: Partial<TradeMap>,
  from = game.current,
): boolean {
  const p = game.players[botId];
  const hand = p.hand;
  if (RESOURCES.some((r) => (botGives[r] ?? 0) > hand[r])) return false;
  if (GOODS.some((g) => (botGives[g] ?? 0) > p.goods[g])) return false;
  const level = levelOf(game, botId);
  // Don't feed the leader (easy bots don't watch the score).
  if (level !== 'easy' && game.publicVp(from) >= game.targetVp - (level === 'hard' ? 3 : 2)) return false;
  const cost = COSTS[chooseGoal(game, botId)];
  let gain = 0;
  let loss = 0;
  for (const r of RESOURCES) {
    const need = cost[r] ?? 0;
    for (let i = 0; i < (botGets[r] ?? 0); i++) gain += hand[r] + i < need ? 2 : 0.8;
    for (let i = 0; i < (botGives[r] ?? 0); i++) {
      const left = hand[r] - i - 1;
      loss += left < need ? 2.2 : left >= 2 ? 0.6 : 1;
    }
  }
  // Goods raise the halls: one still needed for the next level counts like a needed resource.
  for (const g of GOODS) {
    const need = goodNeed(game, botId, g);
    for (let i = 0; i < (botGets[g] ?? 0); i++) gain += p.goods[g] + i < need ? 2 : 0.6;
    for (let i = 0; i < (botGives[g] ?? 0); i++) loss += p.goods[g] - i - 1 < need ? 2.2 : 0.8;
  }
  return gain - loss >= (level === 'easy' ? -0.6 : level === 'hard' ? 0.8 : 0.3);
}
