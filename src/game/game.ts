import { generateBoard } from './board';
import { makeRng, randInt, shuffle, type Rng } from './rng';
import {
  CARD_INFO,
  COSTS,
  RESOURCES,
  RESOURCE_INFO,
  emptyRes,
  type Board,
  type BuildKind,
  type Building,
  type CardType,
  type GameOptions,
  type LogEntry,
  type LogKind,
  type Phase,
  type Player,
  type Resource,
  type ResourceMap,
} from './types';

export const HAND_LIMIT = 7;
export const BANK_START = 19;
export const LONGEST_ROAD_MIN = 5;
export const WARDEN_MIN = 3;
export const PIECES = { roads: 15, outposts: 5, strongholds: 4 };

function buildDeck(): CardType[] {
  return [
    ...Array<CardType>(14).fill('scout'),
    ...Array<CardType>(2).fill('windfall'),
    ...Array<CardType>(2).fill('trailblazer'),
    ...Array<CardType>(2).fill('embargo'),
    ...Array<CardType>(5).fill('landmark'),
  ];
}

export class GameError extends Error {}

function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new GameError(msg);
}

export const resCount = (m: Partial<ResourceMap>) => RESOURCES.reduce((s, r) => s + (m[r] ?? 0), 0);

export function describeRes(m: Partial<ResourceMap>): string {
  const parts = RESOURCES.filter((r) => (m[r] ?? 0) > 0).map((r) => `${m[r]} ${RESOURCE_INFO[r].icon}`);
  return parts.length ? parts.join(' ') : 'nothing';
}

export type CardParams = { resources?: [Resource, Resource]; resource?: Resource };

export class Game {
  readonly board: Board;
  readonly players: Player[];
  readonly targetVp: number;
  readonly rushRolls: boolean;
  readonly seed: number;

  buildings: (Building | null)[];
  roads: (number | null)[];
  storm: number;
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

  private rng: Rng;
  private listeners = new Set<() => void>();

  constructor(opts: GameOptions) {
    check(opts.players.length >= 2 && opts.players.length <= 4, 'A game needs 2 to 4 players');
    this.seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
    this.rng = makeRng(this.seed);
    this.targetVp = opts.targetVp ?? 10;
    this.rushRolls = opts.rushRolls ?? true;
    this.board = generateBoard(this.rng);
    this.players = opts.players.map((p, id) => ({
      id,
      name: p.name,
      color: p.color,
      isBot: p.isBot,
      hand: emptyRes(),
      cards: [],
      freshCards: [],
      scoutsPlayed: 0,
      roadsLeft: PIECES.roads,
      outpostsLeft: PIECES.outposts,
      strongholdsLeft: PIECES.strongholds,
      longestRoad: 0,
    }));
    const n = this.players.length;
    this.buildings = Array(this.board.vertices.length).fill(null);
    this.roads = Array(this.board.edges.length).fill(null);
    this.storm = this.board.hexes.find((h) => h.terrain === 'wasteland')?.id ?? 0;
    this.pendingDiscard = Array(n).fill(0);
    this.lastGains = this.players.map(() => emptyRes());
    this.deck = shuffle(buildDeck(), this.rng);
    this.bank = { timber: BANK_START, clay: BANK_START, fiber: BANK_START, grain: BANK_START, iron: BANK_START };

    const first = randInt(this.rng, n);
    const order = Array.from({ length: n }, (_, i) => (first + i) % n);
    this.setupOrder = [...order, ...[...order].reverse()];
    this.current = this.setupOrder[0];
    this.addLog(`${this.players[first].name} places first.`, 'info');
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
    this.log.push({ text, kind, player });
    if (this.log.length > 300) this.log.shift();
  }

  // --------------------------------------------------------------- queries

  get currentPlayer(): Player {
    return this.players[this.current];
  }

  publicVp(pid: number): number {
    let vp = 0;
    for (const b of this.buildings) if (b && b.owner === pid) vp += b.type === 'stronghold' ? 2 : 1;
    if (this.longestRoadHolder === pid) vp += 2;
    if (this.wardenHolder === pid) vp += 2;
    return vp;
  }

  vp(pid: number): number {
    const p = this.players[pid];
    const landmarks = [...p.cards, ...p.freshCards].filter((c) => c === 'landmark').length;
    return this.publicVp(pid) + landmarks;
  }

  canAfford(pid: number, kind: BuildKind): boolean {
    const hand = this.players[pid].hand;
    const cost = COSTS[kind];
    return RESOURCES.every((r) => hand[r] >= (cost[r] ?? 0));
  }

  /** Distance rule: no building on this corner or any corner next to it. */
  private cornerIsFree(v: number): boolean {
    if (this.buildings[v]) return false;
    return this.board.vertices[v].neighbors.every((n) => !this.buildings[n]);
  }

  canPlaceOutpost(pid: number, v: number, setup = this.phase === 'setup'): boolean {
    if (!this.cornerIsFree(v)) return false;
    if (setup) return true;
    return this.board.vertices[v].edges.some((e) => this.roads[e] === pid);
  }

  canPlaceRoad(pid: number, e: number): boolean {
    if (this.roads[e] !== null) return false;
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

  validOutpostSpots(pid: number): number[] {
    if (this.players[pid].outpostsLeft <= 0) return [];
    return this.board.vertices.filter((v) => this.canPlaceOutpost(pid, v.id)).map((v) => v.id);
  }

  validRoadSpots(pid: number): number[] {
    if (this.players[pid].roadsLeft <= 0) return [];
    return this.board.edges.filter((e) => this.canPlaceRoad(pid, e.id)).map((e) => e.id);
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

  stealTargets(): number[] {
    const hex = this.board.hexes[this.storm];
    const owners = new Set<number>();
    for (const v of hex.vertices) {
      const b = this.buildings[v];
      if (b && b.owner !== this.current && resCount(this.players[b.owner].hand) > 0) owners.add(b.owner);
    }
    return [...owners];
  }

  playableCards(pid: number): CardType[] {
    if (pid !== this.current || this.cardPlayed) return [];
    const p = this.players[pid];
    return [...new Set(p.cards)].filter((c) => {
      if (c === 'landmark') return false;
      if (c === 'scout') return this.phase === 'roll' || this.phase === 'main';
      if (c === 'trailblazer') return this.phase === 'main' && this.validRoadSpots(pid).length > 0;
      return this.phase === 'main';
    });
  }

  /** Players who must act before the game can move on. */
  waitingOn(): number[] {
    if (this.phase === 'over') return [];
    if (this.phase === 'discard') return this.pendingDiscard.flatMap((n, i) => (n > 0 ? [i] : []));
    return [this.current];
  }

  // ---------------------------------------------------------------- setup

  placeSetupOutpost(v: number): void {
    check(this.phase === 'setup' && this.setupStage === 'outpost', 'Not time to place an outpost');
    check(this.canPlaceOutpost(this.current, v, true), 'That corner is too close to another building');
    const p = this.currentPlayer;
    this.buildings[v] = { owner: p.id, type: 'outpost' };
    p.outpostsLeft--;
    this.setupVertex = v;
    this.setupStage = 'road';

    const secondRound = this.setupIndex >= this.players.length;
    if (secondRound) {
      const gained = emptyRes();
      for (const h of this.board.vertices[v].hexes) {
        const t = this.board.hexes[h].terrain;
        if (t !== 'wasteland' && this.bank[t] > 0) {
          gained[t]++;
          this.bank[t]--;
          p.hand[t]++;
        }
      }
      this.addLog(`${p.name} founds a second outpost and collects ${describeRes(gained)}.`, 'build', p.id);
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
    this.setupIndex++;
    this.setupStage = 'outpost';
    this.setupVertex = null;
    this.updateLongestRoad();
    if (this.setupIndex >= this.setupOrder.length) {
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

  roll(forced?: [number, number]): [number, number] {
    check(this.phase === 'roll', 'You cannot roll now');
    const d: [number, number] = forced ?? [randInt(this.rng, 6) + 1, randInt(this.rng, 6) + 1];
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
        this.pendingDiscard[i] = total > HAND_LIMIT ? Math.floor(total / 2) : 0;
      });
      this.phase = this.pendingDiscard.some((n) => n > 0) ? 'discard' : 'storm';
    } else {
      const rush = this.rushRolls && d[0] === d[1];
      this.addLog(`${p.name} rolls ${sum}${rush ? ' (doubles)' : ''}.`, 'roll', p.id);
      if (rush) this.addLog(`RUSH! Every tile showing ${sum} pays out double.`, 'rush');
      this.produce(sum, rush ? 2 : 1);
      this.phase = 'main';
    }
    this.emit();
    return d;
  }

  private produce(sum: number, multiplier: number): void {
    const owed = this.players.map(() => emptyRes());
    for (const h of this.board.hexes) {
      if (h.number !== sum || h.id === this.storm || h.terrain === 'wasteland') continue;
      for (const v of h.vertices) {
        const b = this.buildings[v];
        if (b) owed[b.owner][h.terrain] += (b.type === 'stronghold' ? 2 : 1) * multiplier;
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
    });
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

  moveStorm(hex: number): void {
    check(this.phase === 'storm', 'You cannot move the Storm now');
    check(hex !== this.storm && hex >= 0 && hex < this.board.hexes.length, 'The Storm must move to a new tile');
    this.storm = hex;
    const h = this.board.hexes[hex];
    this.addLog(`${this.currentPlayer.name} sends the Storm to ${h.number ?? 'the dunes'}.`, 'storm', this.current);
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

  buildRoad(e: number): void {
    const free = this.phase === 'trailblazer';
    check(this.phase === 'main' || free, 'You cannot build now');
    const p = this.currentPlayer;
    check(p.roadsLeft > 0, 'No roads left');
    check(this.canPlaceRoad(p.id, e), 'A road must connect to your roads or buildings');
    if (!free) this.pay(p.id, 'road');
    this.roads[e] = p.id;
    p.roadsLeft--;
    if (free) {
      this.freeRoads--;
      if (this.freeRoads <= 0 || this.validRoadSpots(p.id).length === 0) {
        this.freeRoads = 0;
        this.phase = 'main';
      }
    }
    this.addLog(`${p.name} builds a road${free ? ' (Trailblazer)' : ''}.`, 'build', p.id);
    this.updateLongestRoad();
    this.checkWin();
    this.emit();
  }

  buildOutpost(v: number): void {
    check(this.phase === 'main', 'You cannot build now');
    const p = this.currentPlayer;
    check(p.outpostsLeft > 0, 'No outposts left');
    check(this.canPlaceOutpost(p.id, v), 'Outposts need a free corner on your road, two steps from any building');
    this.pay(p.id, 'outpost');
    this.buildings[v] = { owner: p.id, type: 'outpost' };
    p.outpostsLeft--;
    this.addLog(`${p.name} founds an outpost.`, 'build', p.id);
    this.updateLongestRoad(); // a new outpost can cut an opponent's road
    this.checkWin();
    this.emit();
  }

  buildStronghold(v: number): void {
    check(this.phase === 'main', 'You cannot build now');
    const p = this.currentPlayer;
    check(this.validStrongholdSpots(p.id).includes(v), 'Strongholds upgrade one of your outposts');
    this.pay(p.id, 'stronghold');
    this.buildings[v] = { owner: p.id, type: 'stronghold' };
    p.strongholdsLeft--;
    p.outpostsLeft++;
    this.addLog(`${p.name} raises a stronghold.`, 'build', p.id);
    this.checkWin();
    this.emit();
  }

  buyCard(): CardType {
    check(this.phase === 'main', 'You cannot buy now');
    check(this.deck.length > 0, 'The Rush deck is empty');
    const p = this.currentPlayer;
    this.pay(p.id, 'card');
    const card = this.deck.pop()!;
    p.freshCards.push(card);
    this.addLog(`${p.name} draws a Rush card.`, 'card', p.id);
    this.checkWin();
    this.emit();
    return card;
  }

  playCard(type: CardType, params: CardParams = {}): void {
    const p = this.currentPlayer;
    check(this.playableCards(p.id).includes(type), `You cannot play ${CARD_INFO[type].label} now`);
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
        const picks = params.resources;
        check(picks && picks.length === 2, 'Choose two resources');
        const want = emptyRes();
        for (const r of picks) want[r]++;
        check(RESOURCES.every((r) => this.bank[r] >= want[r]), 'The bank does not have those');
        for (const r of RESOURCES) {
          this.bank[r] -= want[r];
          p.hand[r] += want[r];
        }
        this.addLog(`${p.name} plays ${name} and takes ${describeRes(want)}.`, 'card', p.id);
        break;
      }
      case 'trailblazer': {
        this.freeRoads = Math.min(2, p.roadsLeft);
        this.phase = 'trailblazer';
        this.addLog(`${p.name} plays ${name}.`, 'card', p.id);
        break;
      }
      case 'embargo': {
        const r = params.resource;
        check(r, 'Choose a resource');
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

  bankTrade(give: Resource, get: Resource): void {
    check(this.phase === 'main', 'You can only trade after rolling');
    check(give !== get, 'Pick two different resources');
    const p = this.currentPlayer;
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

  /** Swap cards between the current player and another player. Agreement is decided by the caller. */
  playerTrade(to: number, give: Partial<ResourceMap>, get: Partial<ResourceMap>): void {
    check(this.phase === 'main', 'You can only trade after rolling');
    check(to !== this.current && to >= 0 && to < this.players.length, 'Pick another player');
    check(resCount(give) > 0 && resCount(get) > 0, 'Both sides must offer something');
    const a = this.currentPlayer;
    const b = this.players[to];
    check(RESOURCES.every((r) => (give[r] ?? 0) <= a.hand[r]), 'You do not have those cards');
    check(RESOURCES.every((r) => (get[r] ?? 0) <= b.hand[r]), `${b.name} does not have those cards`);
    check(RESOURCES.every((r) => !((give[r] ?? 0) > 0 && (get[r] ?? 0) > 0)), 'Do not trade a resource for itself');
    for (const r of RESOURCES) {
      a.hand[r] += (get[r] ?? 0) - (give[r] ?? 0);
      b.hand[r] += (give[r] ?? 0) - (get[r] ?? 0);
    }
    this.addLog(`${a.name} trades ${describeRes(give)} with ${b.name} for ${describeRes(get)}.`, 'trade', a.id);
    this.emit();
  }

  endTurn(): void {
    check(this.phase === 'main' || this.phase === 'trailblazer', 'Finish your current step first');
    const p = this.currentPlayer;
    p.cards.push(...p.freshCards);
    p.freshCards = [];
    this.freeRoads = 0;
    this.current = (this.current + 1) % this.players.length;
    this.turn++;
    this.phase = 'roll';
    this.hasRolled = false;
    this.cardPlayed = false;
    this.checkWin();
    this.emit();
  }

  // ------------------------------------------------------------ bonuses

  longestRoadFor(pid: number): number {
    const { vertices, edges } = this.board;
    let best = 0;
    const used = new Set<number>();
    const walk = (v: number, len: number) => {
      if (len > best) best = len;
      const b = this.buildings[v];
      if (len > 0 && b && b.owner !== pid) return; // cannot pass through an opponent
      for (const e of vertices[v].edges) {
        if (this.roads[e] !== pid || used.has(e)) continue;
        used.add(e);
        walk(edges[e].a === v ? edges[e].b : edges[e].a, len + 1);
        used.delete(e);
      }
    };
    for (const v of vertices) if (v.edges.some((e) => this.roads[e] === pid)) walk(v.id, 0);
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

  private checkWin(): void {
    if (this.phase === 'setup' || this.winner !== null) return;
    if (this.vp(this.current) >= this.targetVp) {
      this.winner = this.current;
      this.phase = 'over';
      this.addLog(`${this.currentPlayer.name} wins with ${this.vp(this.current)} VP!`, 'win', this.current);
    }
  }
}
