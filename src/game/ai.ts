import { tokenPips } from './board';
import { Game, WARDEN_MIN, resCount } from './game';
import { COSTS, GOODS, HALL, HALLS, HALL_CARD_INFO, HALL_INFO, RESOURCES, emptyRes, type BuildKind, type Good, type HallCard, type Resource, type ResourceMap } from './types';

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
  if (strength === 0 || game.raidTrack < 3) return false;
  const total = game.players.reduce((s, p) => s + game.defenseOf(p.id), 0);
  if (total >= strength + 1) return false;
  const owns = game.buildings.some((b) => b?.owner === pid && b.type === 'stronghold');
  return owns || game.raidTrack >= 5;
}

/** A corner for a new guard: next to the bot's own buildings, and better still beside the Storm. */
function guardSpot(game: Game, pid: number): number | null {
  const stormCorners = new Set(game.board.hexes[game.storm].vertices);
  return argmax(game.validGuardSpots(pid), (v) => {
    let s = stormCorners.has(v) ? 2 : 0;
    for (const n of game.board.vertices[v].neighbors) if (game.buildings[n]?.owner === pid) s += 1;
    return s;
  });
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

/** Guards & Raiders: play hall cards that help now; one that cannot help only to make room in a full hand. */
function tryHallCards(game: Game, pid: number): boolean {
  if (!game.mayPlayHallCards(pid)) return false;
  const p = game.players[pid];
  for (const card of [...new Set(p.hallCards)]) {
    if (!game.hallCardUseful(pid, card)) {
      if (p.hallCards.length < HALL.hand) continue;
      game.playHallCard(card);
      return true;
    }
    if (card === 'signal' && game.raidTrack < 3) continue;
    if (card === 'rally' && !raidDanger(game, pid) && game.raidTrack < 4) continue;
    // Surveyors' free roads wait until there is somewhere worth building them.
    if (card === 'scholar' && bestExpansion(game, pid) === null) continue;
    game.playHallCard(card, hallCardTarget(game, pid, card));
    return true;
  }
  return false;
}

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
  const rival = (o: number) => 1 + game.publicVp(o) / 5 + (resCount(game.players[o].hand) > 0 ? 1 : 0);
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
      else score += w * (1 + game.publicVp(b.owner) / 5) + (resCount(game.players[b.owner].hand) > 0 ? 1 : 0);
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

function chooseVictim(game: Game): number {
  return argmax(game.stealTargets(), (t) => game.publicVp(t) * 10 + resCount(game.players[t].hand))!;
}

function chooseDiscard(game: Game, pid: number): ResourceMap {
  const hand = { ...game.players[pid].hand };
  const cost = COSTS[chooseGoal(game, pid)];
  const out = emptyRes();
  for (let i = 0; i < game.pendingDiscard[pid]; i++) {
    const r = argmax(
      RESOURCES.filter((x) => hand[x] > 0),
      (x) => hand[x] - (cost[x] ?? 0) * 1.5,
    )!;
    hand[r]--;
    out[r]++;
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
  for (const r of need) {
    const give = argmax(
      RESOURCES.filter((g) => g !== r && hand[g] - (cost[g] ?? 0) >= game.tradeRatio(pid, g)),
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
  // Spare cards go into a road or ship that leads somewhere good (or into the fog).
  const spareKinds = (['road', 'ship'] as const).filter((k) => game.canAfford(pid, k) && spare(p.hand, COSTS[k], COSTS[goal]));
  const extra = spareKinds.length ? bestExpansion(game, pid, spareKinds) : null;
  if (extra && extra.score >= SPARE_BUILD_MIN) return buildEdge(game, extra);
  if (tryBankTrade(game, pid, goal)) return;

  // Spend down a big hand rather than lose half of it to the Storm.
  if (resCount(p.hand) > game.rules.discardLimit) {
    if (game.canAfford(pid, 'card') && game.deckSize) {
      game.buyCard();
      return;
    }
    const kinds = (['road', 'ship'] as const).filter((k) => game.canAfford(pid, k));
    const next = kinds.length ? bestExpansion(game, pid, kinds) : null;
    if (next) return buildEdge(game, next);
  }
  game.endTurn();
}

function setupStep(game: Game, pid: number): void {
  const ctx = context(game, pid);
  if (game.setupStage === 'outpost') {
    game.placeSetupOutpost(argmax(game.setupSpots(), (v) => spotValue(game, pid, v, ctx))!);
  } else {
    game.placeSetupRoad(argmax(game.validRoadSpots(pid), (e) => prospect(game, pid, e, 'road', ctx))!);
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
  if (pendingTradeResponder(game) !== null || goldBot(game)) return true;
  if (game.phase === 'discard') return game.players.some((p) => p.isBot && game.pendingDiscard[p.id] > 0);
  return game.currentPlayer.isBot || rushBuilder(game) !== null;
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

  if (game.phase === 'discard') {
    const bot = game.players.find((p) => p.isBot && game.pendingDiscard[p.id] > 0);
    if (!bot) return false;
    game.discard(bot.id, chooseDiscard(game, bot.id));
    return true;
  }

  const rush = rushBuilder(game);
  if (rush) {
    rush();
    return true;
  }

  const pid = game.current;
  const p = game.players[pid];
  if (!p.isBot) return false;

  const budget = actionBudget.get(game);
  if (!budget || budget.turn !== game.turn) actionBudget.set(game, { turn: game.turn, count: 0 });
  const spent = actionBudget.get(game)!;
  spent.count++;

  switch (game.phase) {
    case 'setup':
      setupStep(game, pid);
      return true;
    case 'roll':
      if (game.playableCards(pid).includes('scout') && stormHurts(game, pid)) game.playCard('scout');
      else game.roll();
      return true;
    case 'storm':
      game.moveStorm(chooseStormHex(game, pid));
      return true;
    case 'steal':
      game.steal(chooseVictim(game));
      return true;
    case 'trailblazer': {
      const next = bestExpansion(game, pid);
      if (!next || spent.count > MAX_ACTIONS_PER_TURN) game.endTurn();
      else buildEdge(game, next);
      return true;
    }
    case 'main':
      if (spent.count > MAX_ACTIONS_PER_TURN) game.endTurn();
      else mainStep(game, pid);
      return true;
    default:
      return false;
  }
}

/**
 * Makes the moves a player owes when their turn timer runs out: the plainest
 * legal ones (roll, place, discard, move the Storm), never building or trading
 * with their cards, then ends the turn.
 */
export function forceMove(game: Game, pid: number): void {
  // In setup one placement (outpost and road) is all that is owed, even when the snake order gives this player the next one too.
  const setupAt = game.phase === 'setup' ? game.setupIndex : null;
  for (let i = 0; i < 12 && game.phase !== 'over' && game.waitingOn().includes(pid); i++) {
    if (setupAt !== null && (game.phase !== 'setup' || game.setupIndex !== setupAt)) break;
    switch (game.phase) {
      case 'discard':
        game.discard(pid, chooseDiscard(game, pid));
        break;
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
      default:
        if (game.tradeOffer?.from === pid) game.cancelTrade(pid);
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
  botGives: Partial<ResourceMap>,
  botGets: Partial<ResourceMap>,
  from = game.current,
): boolean {
  const hand = game.players[botId].hand;
  if (RESOURCES.some((r) => (botGives[r] ?? 0) > hand[r])) return false;
  if (game.publicVp(from) >= game.targetVp - 2) return false; // don't feed the leader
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
  return gain - loss >= 0.3;
}
