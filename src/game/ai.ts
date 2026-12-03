import { PIPS } from './board';
import { Game, WARDEN_MIN, resCount } from './game';
import { COSTS, RESOURCES, emptyRes, type BuildKind, type Resource, type ResourceMap } from './types';

const RES_WEIGHT: Record<Resource, number> = { timber: 1, clay: 1, fiber: 0.9, grain: 1, iron: 0.95 };
const MAX_ACTIONS_PER_TURN = 40;

const actionBudget = new WeakMap<Game, { turn: number; count: number }>();

function vertexYield(game: Game, v: number, ignoreStorm = false): ResourceMap {
  const out = emptyRes();
  for (const hid of game.board.vertices[v].hexes) {
    const h = game.board.hexes[hid];
    if (h.terrain === 'wasteland' || h.number === null) continue;
    if (!ignoreStorm && hid === game.storm) continue;
    out[h.terrain] += PIPS[h.number];
  }
  return out;
}

export function playerYield(game: Game, pid: number): ResourceMap {
  const out = emptyRes();
  game.buildings.forEach((b, v) => {
    if (!b || b.owner !== pid) return;
    const y = vertexYield(game, v, true);
    for (const r of RESOURCES) out[r] += y[r] * (b.type === 'stronghold' ? 2 : 1);
  });
  return out;
}

/** How attractive a corner is for this player's next outpost. */
export function spotValue(game: Game, pid: number, v: number): number {
  const y = vertexYield(game, v, true);
  const have = playerYield(game, pid);
  let score = 0;
  for (const r of RESOURCES) {
    score += y[r] * RES_WEIGHT[r];
    if (y[r] > 0 && have[r] === 0) score += 2.5;
    else if (y[r] > 0 && have[r] < 3) score += 0.8;
  }
  const harbor = game.board.vertices[v].harbor;
  if (harbor === 'any') score += 1;
  else if (harbor) score += have[harbor] + y[harbor] >= 5 ? 2 : 0.4;
  return score;
}

const deficit = (hand: ResourceMap, cost: Partial<ResourceMap>) =>
  RESOURCES.reduce((s, r) => s + Math.max(0, (cost[r] ?? 0) - hand[r]), 0);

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

/** Best road to extend toward a future outpost site; null if no road leads anywhere useful. */
export function bestRoad(game: Game, pid: number): number | null {
  let best: number | null = null;
  let bestScore = 0;
  for (const e of game.validRoadSpots(pid)) {
    const edge = game.board.edges[e];
    let score = 0;
    for (const v of [edge.a, edge.b]) {
      if (game.canPlaceOutpost(pid, v, true)) score = Math.max(score, spotValue(game, pid, v));
      for (const n of game.board.vertices[v].neighbors) {
        if (game.canPlaceOutpost(pid, n, true)) score = Math.max(score, spotValue(game, pid, n) * 0.55);
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = e;
    }
  }
  return best;
}

export function chooseGoal(game: Game, pid: number): BuildKind {
  const p = game.players[pid];
  const hand = p.hand;
  const options: Array<{ kind: BuildKind; cost: number }> = [];
  if (game.validStrongholdSpots(pid).length) options.push({ kind: 'stronghold', cost: deficit(hand, COSTS.stronghold) });
  if (p.outpostsLeft > 0 && game.validOutpostSpots(pid).length) {
    options.push({ kind: 'outpost', cost: deficit(hand, COSTS.outpost) });
  } else if (p.outpostsLeft > 0 && p.roadsLeft > 0 && bestRoad(game, pid) !== null) {
    options.push({ kind: 'road', cost: deficit(hand, COSTS.road) + 0.5 });
  }
  if (game.deck.length) options.push({ kind: 'card', cost: deficit(hand, COSTS.card) + 1.5 });
  return argmax(options, (o) => -o.cost)?.kind ?? 'card';
}

function stormHurts(game: Game, pid: number): boolean {
  const h = game.board.hexes[game.storm];
  return h.number !== null && h.vertices.some((v) => game.buildings[v]?.owner === pid);
}

function chooseStormHex(game: Game, pid: number): number {
  const hexes = game.board.hexes.filter((h) => h.id !== game.storm);
  return argmax(hexes, (h) => {
    if (h.number === null) return -0.5;
    let score = 0;
    for (const v of h.vertices) {
      const b = game.buildings[v];
      if (!b) continue;
      const w = PIPS[h.number] * (b.type === 'stronghold' ? 2 : 1);
      if (b.owner === pid) score -= w * 3;
      else score += w * (1 + game.publicVp(b.owner) / 5) + (resCount(game.players[b.owner].hand) > 0 ? 1 : 0);
    }
    return score;
  })!.id;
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
  if (playable.includes('trailblazer') && game.validOutpostSpots(pid).length === 0 && bestRoad(game, pid) !== null) {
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

function mainStep(game: Game, pid: number): void {
  const p = game.players[pid];
  if (tryPlayCard(game, pid)) return;

  if (game.canAfford(pid, 'stronghold')) {
    const v = argmax(game.validStrongholdSpots(pid), (s) => resCount(vertexYield(game, s, true)));
    if (v !== null) return game.buildStronghold(v);
  }
  if (game.canAfford(pid, 'outpost')) {
    const v = argmax(game.validOutpostSpots(pid), (s) => spotValue(game, pid, s));
    if (v !== null) return game.buildOutpost(v);
  }
  const goal = chooseGoal(game, pid);
  if (goal === 'road' && game.canAfford(pid, 'road')) {
    const e = bestRoad(game, pid);
    if (e !== null) return game.buildRoad(e);
  }
  if (goal === 'card' && game.canAfford(pid, 'card') && game.deck.length) {
    game.buyCard();
    return;
  }
  if (tryBankTrade(game, pid, goal)) return;

  // Spend down a big hand rather than lose half of it to the Storm.
  if (resCount(p.hand) > 7) {
    if (game.canAfford(pid, 'card') && game.deck.length) {
      game.buyCard();
      return;
    }
    const e = game.canAfford(pid, 'road') ? bestRoad(game, pid) : null;
    if (e !== null) return game.buildRoad(e);
  }
  game.endTurn();
}

/** A bot that still owes an answer to the open trade offer, if any. */
function pendingTradeResponder(game: Game): number | null {
  const o = game.tradeOffer;
  if (!o || game.phase !== 'main') return null;
  const bot = game.players.find((p) => p.isBot && p.id !== o.from && o.responses[p.id] === null);
  return bot ? bot.id : null;
}

/** True when some bot has a move to make right now. */
export function botNeedsToAct(game: Game): boolean {
  if (game.phase === 'over') return false;
  if (pendingTradeResponder(game) !== null) return true;
  if (game.phase === 'discard') return game.players.some((p) => p.isBot && game.pendingDiscard[p.id] > 0);
  return game.currentPlayer.isBot;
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
    game.respondTrade(responder, botAcceptsTrade(game, responder, o.get, o.give));
    return true;
  }

  if (game.phase === 'discard') {
    const bot = game.players.find((p) => p.isBot && game.pendingDiscard[p.id] > 0);
    if (!bot) return false;
    game.discard(bot.id, chooseDiscard(game, bot.id));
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
    case 'setup': {
      if (game.setupStage === 'outpost') {
        const spots = game.board.vertices.filter((v) => game.canPlaceOutpost(pid, v.id, true)).map((v) => v.id);
        game.placeSetupOutpost(argmax(spots, (v) => spotValue(game, pid, v))!);
      } else {
        const from = game.setupVertex!;
        const edges = game.board.vertices[from].edges.filter((e) => game.canPlaceRoad(pid, e));
        game.placeSetupRoad(
          argmax(edges, (e) => {
            const edge = game.board.edges[e];
            const far = edge.a === from ? edge.b : edge.a;
            const near = [far, ...game.board.vertices[far].neighbors].filter((v) => game.canPlaceOutpost(pid, v, true));
            return Math.max(0, ...near.map((v) => spotValue(game, pid, v)));
          })!,
        );
      }
      return true;
    }
    case 'roll':
      if (game.playableCards(pid).includes('scout') && stormHurts(game, pid)) game.playCard('scout');
      else game.roll();
      return true;
    case 'storm':
      game.moveStorm(chooseStormHex(game, pid));
      return true;
    case 'steal': {
      const target = argmax(game.stealTargets(), (t) => game.publicVp(t) * 10 + resCount(game.players[t].hand))!;
      game.steal(target);
      return true;
    }
    case 'trailblazer': {
      const e = bestRoad(game, pid) ?? game.validRoadSpots(pid)[0];
      if (e === undefined || spent.count > MAX_ACTIONS_PER_TURN) game.endTurn();
      else game.buildRoad(e);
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

/** Would this bot accept: it gives `botGives` and receives `botGets` from the current player? */
export function botAcceptsTrade(
  game: Game,
  botId: number,
  botGives: Partial<ResourceMap>,
  botGets: Partial<ResourceMap>,
): boolean {
  const hand = game.players[botId].hand;
  if (RESOURCES.some((r) => (botGives[r] ?? 0) > hand[r])) return false;
  if (game.publicVp(game.current) >= game.targetVp - 2) return false; // don't feed the leader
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
