import { botAcceptsTrade, botStep } from '../game/ai';
import { Game, GameError, describeRes, resCount } from '../game/game';
import {
  CARD_INFO,
  COSTS,
  RESOURCES,
  RESOURCE_INFO,
  emptyRes,
  type BuildKind,
  type CardType,
  type Resource,
} from '../game/types';
import { renderBoard, type Highlight } from './board-view';

type Mode = null | 'road' | 'outpost' | 'stronghold';
type UserModal = null | 'trade' | 'windfall' | 'embargo' | 'rules';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const PIP_LAYOUT: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

const die = (n: number) =>
  `<div class="die">${Array.from({ length: 9 }, (_, i) => `<span class="${PIP_LAYOUT[n].includes(i) ? 'on' : ''}"></span>`).join('')}</div>`;

const costChips = (kind: BuildKind) =>
  RESOURCES.filter((r) => COSTS[kind][r])
    .map((r) => `<span class="cost">${COSTS[kind][r]}${RESOURCE_INFO[r].icon}</span>`)
    .join('');

const BUILD_LABEL: Record<Exclude<Mode, null>, string> = { road: 'a road', outpost: 'an outpost', stronghold: 'a stronghold' };

export class GameView {
  private mode: Mode = null;
  private modal: UserModal = null;
  private overDismissed = false;
  private discardSel = emptyRes();
  private windfallPicks: Resource[] = [];
  private trade = {
    give: emptyRes(),
    get: emptyRes(),
    bankGive: null as Resource | null,
    bankGet: null as Resource | null,
    responses: {} as Record<number, boolean>,
    message: '',
  };
  private speed = 1;
  private botTimer: number | null = null;
  private seenLog = 0;
  private readonly unsubscribe: () => void;
  private readonly screen: HTMLDivElement;
  private readonly toastBox: HTMLDivElement;

  constructor(
    private readonly root: HTMLElement,
    private readonly game: Game,
    private readonly human: number,
    private readonly onNewGame: () => void,
  ) {
    this.seenLog = game.log.length;
    this.screen = document.createElement('div');
    this.toastBox = document.createElement('div');
    this.toastBox.className = 'toasts';
    root.replaceChildren(this.screen, this.toastBox);
    this.unsubscribe = game.subscribe(() => this.onGameChange());
    root.addEventListener('click', this.onClick);
    window.addEventListener('keydown', this.onKey);
    this.render();
    this.scheduleBots();
  }

  destroy(): void {
    this.unsubscribe();
    if (this.botTimer !== null) clearTimeout(this.botTimer);
    this.root.removeEventListener('click', this.onClick);
    window.removeEventListener('keydown', this.onKey);
  }

  private get me() {
    return this.game.players[this.human];
  }

  private get myTurn(): boolean {
    return this.game.current === this.human;
  }

  // ------------------------------------------------------------ bots

  private botNeedsToAct(): boolean {
    const g = this.game;
    if (g.phase === 'over') return false;
    if (g.phase === 'discard') return g.players.some((p) => p.isBot && g.pendingDiscard[p.id] > 0);
    return g.currentPlayer.isBot;
  }

  private scheduleBots(): void {
    if (this.botTimer !== null || !this.botNeedsToAct()) return;
    const g = this.game;
    const base = g.phase === 'setup' ? 450 : g.phase === 'roll' ? 750 : g.phase === 'discard' ? 300 : 600;
    this.botTimer = window.setTimeout(() => {
      this.botTimer = null;
      try {
        botStep(this.game);
      } catch (err) {
        console.error('Bot error', err);
        if (g.phase === 'main' || g.phase === 'trailblazer') g.endTurn();
      }
      this.scheduleBots();
    }, base / this.speed);
  }

  // ------------------------------------------------------------ events

  private onGameChange(): void {
    const g = this.game;
    const fresh = g.log.slice(this.seenLog);
    this.seenLog = g.log.length;
    for (const entry of fresh) {
      if (entry.kind === 'rush') this.toast(entry.text, 'rush');
      else if (entry.player === this.human && entry.text.startsWith(`${this.me.name} collects `)) {
        this.toast(`You collect ${entry.text.slice(this.me.name.length + ' collects '.length)}`, 'good');
      }
      else if (entry.text.endsWith(`from ${this.me.name}.`)) this.toast(entry.text, 'bad');
      else if (entry.text.includes('Longest Road') || entry.text.includes('Warden')) this.toast(entry.text, 'info');
    }
    if (!this.myTurn || (g.phase !== 'main' && g.phase !== 'trailblazer')) this.mode = null;
    if (g.phase !== 'discard') this.discardSel = emptyRes();
    this.render();
    this.scheduleBots();
  }

  private toast(text: string, kind = 'info'): void {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = text;
    this.toastBox.append(el);
    while (this.toastBox.children.length > 4) this.toastBox.firstElementChild!.remove();
    window.setTimeout(() => el.remove(), 2800);
  }

  private onKey = (e: KeyboardEvent): void => {
    const g = this.game;
    try {
      if (e.key === 'Escape') {
        this.mode = null;
        this.modal = null;
      } else if ((e.key === ' ' || e.key === 'r') && this.myTurn && g.phase === 'roll' && !this.modal) {
        e.preventDefault();
        g.roll();
      } else if (e.key === 'e' && this.myTurn && (g.phase === 'main' || g.phase === 'trailblazer') && !this.modal) {
        g.endTurn();
      } else return;
    } catch (err) {
      this.handleError(err);
    }
    this.render();
  };

  private handleError(err: unknown): void {
    if (err instanceof GameError) this.toast(err.message, 'bad');
    else throw err;
  }

  private onClick = (ev: MouseEvent): void => {
    const target = ev.target as Element;
    const attr = (sel: string, name: string) => target.closest(sel)?.getAttribute(name) ?? null;
    try {
      const v = attr('[data-vertex]', 'data-vertex');
      const e = attr('[data-edge]', 'data-edge');
      const h = attr('[data-hex]', 'data-hex');
      const action = attr('[data-action]', 'data-action');
      if (v !== null) this.clickVertex(+v);
      else if (e !== null) this.clickEdge(+e);
      else if (h !== null) this.clickHex(+h);
      else if (action !== null) this.doAction(action, attr('[data-action]', 'data-arg') ?? '');
      else return;
    } catch (err) {
      this.handleError(err);
    }
    this.render();
  };

  private clickVertex(v: number): void {
    const g = this.game;
    if (!this.myTurn) return;
    if (g.phase === 'setup' && g.setupStage === 'outpost') g.placeSetupOutpost(v);
    else if (this.mode === 'outpost') {
      this.mode = null;
      g.buildOutpost(v);
    } else if (this.mode === 'stronghold') {
      this.mode = null;
      g.buildStronghold(v);
    }
  }

  private clickEdge(e: number): void {
    const g = this.game;
    if (!this.myTurn) return;
    if (g.phase === 'setup' && g.setupStage === 'road') g.placeSetupRoad(e);
    else if (g.phase === 'trailblazer') g.buildRoad(e);
    else if (this.mode === 'road') {
      this.mode = null;
      g.buildRoad(e);
    }
  }

  private clickHex(h: number): void {
    if (this.myTurn && this.game.phase === 'storm') this.game.moveStorm(h);
  }

  private doAction(action: string, arg: string): void {
    const g = this.game;
    const res = arg as Resource;
    switch (action) {
      case 'roll':
        g.roll();
        break;
      case 'end':
        this.mode = null;
        g.endTurn();
        break;
      case 'mode': {
        const m = arg as Exclude<Mode, null>;
        this.mode = this.mode === m ? null : m;
        break;
      }
      case 'buy': {
        const card = g.buyCard();
        this.toast(`You drew ${CARD_INFO[card].icon} ${CARD_INFO[card].label}`, 'good');
        break;
      }
      case 'play': {
        const card = arg as CardType;
        if (card === 'windfall') {
          this.windfallPicks = [];
          this.modal = 'windfall';
        } else if (card === 'embargo') this.modal = 'embargo';
        else g.playCard(card);
        break;
      }
      case 'close':
        this.modal = null;
        break;
      case 'rules':
        this.modal = 'rules';
        break;
      case 'speed':
        this.speed = this.speed >= 4 ? 1 : this.speed * 2;
        break;
      case 'new-game':
        if (g.phase === 'over' || confirm('Abandon this game and start a new one?')) this.onNewGame();
        break;
      case 'view-board':
        this.overDismissed = true;
        break;
      case 'show-result':
        this.overDismissed = false;
        break;
      case 'discard-inc':
        if (this.discardSel[res] < this.me.hand[res] && resCount(this.discardSel) < g.pendingDiscard[this.human]) this.discardSel[res]++;
        break;
      case 'discard-dec':
        if (this.discardSel[res] > 0) this.discardSel[res]--;
        break;
      case 'discard-confirm':
        g.discard(this.human, this.discardSel);
        break;
      case 'steal':
        g.steal(+arg);
        break;
      case 'trade-open':
        this.trade = { give: emptyRes(), get: emptyRes(), bankGive: null, bankGet: null, responses: {}, message: '' };
        this.modal = 'trade';
        break;
      case 'trade-step': {
        const [side, dir, r] = arg.split(':') as ['give' | 'get', '+' | '-', Resource];
        const map = this.trade[side];
        const other = this.trade[side === 'give' ? 'get' : 'give'];
        if (dir === '+') {
          const cap = side === 'give' ? this.me.hand[r] : 9;
          if (map[r] < cap) {
            map[r]++;
            other[r] = 0;
          }
        } else if (map[r] > 0) map[r]--;
        this.trade.responses = {};
        this.trade.message = '';
        break;
      }
      case 'bank-give':
        this.trade.bankGive = res;
        if (this.trade.bankGet === res) this.trade.bankGet = null;
        break;
      case 'bank-get':
        this.trade.bankGet = res;
        break;
      case 'bank-confirm':
        if (this.trade.bankGive && this.trade.bankGet) g.bankTrade(this.trade.bankGive, this.trade.bankGet);
        if (this.trade.bankGive && this.me.hand[this.trade.bankGive] < g.tradeRatio(this.human, this.trade.bankGive)) this.trade.bankGive = null;
        break;
      case 'offer':
        this.offerTrade();
        break;
      case 'windfall-pick':
        if (this.windfallPicks.length < 2) this.windfallPicks.push(res);
        break;
      case 'windfall-reset':
        this.windfallPicks = [];
        break;
      case 'windfall-confirm':
        g.playCard('windfall', { resources: [this.windfallPicks[0], this.windfallPicks[1]] });
        this.modal = null;
        break;
      case 'embargo':
        g.playCard('embargo', { resource: res });
        this.modal = null;
        break;
    }
  }

  private offerTrade(): void {
    const g = this.game;
    const { give, get } = this.trade;
    if (resCount(give) === 0 || resCount(get) === 0) {
      this.trade.message = 'Pick what you give and what you want.';
      return;
    }
    this.trade.responses = {};
    const n = g.players.length;
    for (let i = 1; i < n; i++) {
      const pid = (this.human + i) % n;
      const yes = botAcceptsTrade(g, pid, get, give);
      this.trade.responses[pid] = yes;
      if (yes) {
        g.playerTrade(pid, give, get);
        this.trade.message = `${g.players[pid].name} accepts! You gave ${describeRes(give)} for ${describeRes(get)}.`;
        this.trade.give = emptyRes();
        this.trade.get = emptyRes();
        return;
      }
    }
    this.trade.message = 'Nobody takes that deal. Try offering more.';
  }

  // ------------------------------------------------------------ render

  private highlight(): Highlight {
    const g = this.game;
    const me = this.human;
    if (!this.myTurn) return { kind: 'none' };
    switch (g.phase) {
      case 'setup':
        return g.setupStage === 'outpost'
          ? { kind: 'outposts', ids: g.board.vertices.filter((v) => g.canPlaceOutpost(me, v.id, true)).map((v) => v.id) }
          : { kind: 'roads', ids: g.validRoadSpots(me) };
      case 'storm':
        return { kind: 'hexes', ids: g.board.hexes.filter((h) => h.id !== g.storm).map((h) => h.id) };
      case 'trailblazer':
        return { kind: 'roads', ids: g.validRoadSpots(me) };
      case 'main':
        if (this.mode === 'road') return { kind: 'roads', ids: g.validRoadSpots(me) };
        if (this.mode === 'outpost') return { kind: 'outposts', ids: g.validOutpostSpots(me) };
        if (this.mode === 'stronghold') return { kind: 'strongholds', ids: g.validStrongholdSpots(me) };
        return { kind: 'none' };
      default:
        return { kind: 'none' };
    }
  }

  private prompt(): string {
    const g = this.game;
    const who = esc(g.currentPlayer.name);
    if (g.phase === 'over') return `${esc(g.players[g.winner!].name)} wins the island!`;
    if (g.phase === 'discard') {
      return g.pendingDiscard[this.human] > 0
        ? `The Storm hits! Discard ${g.pendingDiscard[this.human]} cards.`
        : 'Waiting for others to discard…';
    }
    if (!this.myTurn) {
      const doing: Record<string, string> = {
        setup: 'is choosing a spot…',
        roll: 'is about to roll…',
        storm: 'is steering the Storm…',
        steal: 'is picking a victim…',
        main: 'is taking their turn…',
        trailblazer: 'is blazing trails…',
      };
      return `<span class="dot" style="background:${g.currentPlayer.color}"></span>${who} ${doing[g.phase] ?? ''}`;
    }
    switch (g.phase) {
      case 'setup': {
        const second = g.setupIndex >= g.players.length;
        return g.setupStage === 'outpost'
          ? `Place your ${second ? 'second' : 'first'} outpost${second ? ' (it pays out right away)' : ''}.`
          : 'Now place a road touching that outpost.';
      }
      case 'roll':
        return 'Your turn: roll the dice <kbd>Space</kbd>';
      case 'storm':
        return 'Steer the Storm: click a tile to block it.';
      case 'steal':
        return 'Choose who to rob.';
      case 'trailblazer':
        return `Trailblazer: place ${g.freeRoads} free road${g.freeRoads === 1 ? '' : 's'}.`;
      case 'main':
        return this.mode
          ? `Click a glowing spot to build ${BUILD_LABEL[this.mode]}. <kbd>Esc</kbd> cancels.`
          : 'Build, trade, or end your turn <kbd>E</kbd>';
      default:
        return '';
    }
  }

  private render(): void {
    const g = this.game;
    this.screen.innerHTML = `
      <div class="game">
        <main class="stage">
          ${this.renderTopBar()}
          <div class="board-wrap">${renderBoard(g, this.highlight())}</div>
          <div class="prompt">${this.prompt()}</div>
          ${this.renderDock()}
        </main>
        <aside class="sidebar">
          ${this.renderPlayers()}
          ${this.renderBank()}
          ${this.renderLog()}
        </aside>
        ${this.renderModal()}
      </div>`;
    const log = this.screen.querySelector('.log-list');
    if (log) log.scrollTop = log.scrollHeight;
  }

  private renderTopBar(): string {
    const g = this.game;
    let dice = '<div class="dice empty">No roll yet</div>';
    if (g.dice && g.lastRoller !== null) {
      const [a, b] = g.dice;
      const rush = g.rushRolls && a === b && a + b !== 7;
      const roller = g.players[g.lastRoller];
      dice = `<div class="dice ${g.hasRolled ? '' : 'stale'}" title="${esc(roller.name)} rolled ${a + b}">
        <span class="dot" style="background:${roller.color}"></span>${die(a)}${die(b)}<span class="sum">${a + b}</span>${rush ? '<span class="rush-badge">RUSH ×2</span>' : ''}</div>`;
    }
    return `
      <header class="topbar">
        <div class="logo">COLONIST <span>RUSH</span></div>
        <div class="turn">${g.phase === 'setup' ? 'Settling the island' : `Turn ${g.turn}`} · First to ${g.targetVp} VP</div>
        ${dice}
        <div class="top-actions">
          <button class="ghost" data-action="speed" title="Bot speed">Bots ${this.speed}×</button>
          <button class="ghost" data-action="rules">Rules</button>
          <button class="ghost" data-action="new-game">New game</button>
        </div>
      </header>`;
  }

  private renderDock(): string {
    const g = this.game;
    const me = this.me;
    const main = this.myTurn && g.phase === 'main';
    const hand = RESOURCES.map(
      (r) => `
        <div class="res-card ${me.hand[r] ? '' : 'zero'}" style="--c:${RESOURCE_INFO[r].color}" title="${RESOURCE_INFO[r].label}">
          <span class="icon">${RESOURCE_INFO[r].icon}</span>
          <span class="count">${me.hand[r]}</span>
          <span class="label">${RESOURCE_INFO[r].label}</span>
        </div>`,
    ).join('');

    const playable = g.playableCards(this.human);
    const counts = new Map<CardType, { ready: number; fresh: number }>();
    for (const c of me.cards) counts.set(c, { ready: (counts.get(c)?.ready ?? 0) + 1, fresh: counts.get(c)?.fresh ?? 0 });
    for (const c of me.freshCards) counts.set(c, { ready: counts.get(c)?.ready ?? 0, fresh: (counts.get(c)?.fresh ?? 0) + 1 });
    const cards = [...counts.entries()]
      .map(([c, n]) => {
        const info = CARD_INFO[c];
        const can = playable.includes(c) && n.ready > 0;
        const total = n.ready + n.fresh;
        return `<button class="rush-card ${c === 'landmark' ? 'passive' : ''}" ${can ? '' : 'disabled'} data-action="play" data-arg="${c}" title="${esc(info.text)}${n.fresh ? ' (new cards can be played next turn)' : ''}">
          <span class="icon">${info.icon}</span><span>${info.label}</span><span class="n">×${total}</span>${n.fresh ? '<span class="new">new</span>' : ''}
        </button>`;
      })
      .join('');

    const btn = (kind: Exclude<Mode, null>, label: string, spots: number) => {
      const ok = main && g.canAfford(this.human, kind) && spots > 0;
      return `<button class="build ${this.mode === kind ? 'active' : ''}" data-action="mode" data-arg="${kind}" ${ok ? '' : 'disabled'}>
        <span>${label}</span><span class="costs">${costChips(kind)}</span></button>`;
    };
    const canBuy = main && g.canAfford(this.human, 'card') && g.deck.length > 0;
    const rollBtn =
      this.myTurn && g.phase === 'roll'
        ? '<button class="primary big" data-action="roll">🎲 Roll</button>'
        : `<button class="primary big" data-action="end" ${this.myTurn && (g.phase === 'main' || g.phase === 'trailblazer') ? '' : 'disabled'}>End turn</button>`;

    return `
      <section class="dock">
        <div class="hand">${hand}</div>
        <div class="cards">${cards || '<span class="muted">No Rush cards yet</span>'}</div>
        <div class="actions">
          ${btn('road', 'Road', main ? g.validRoadSpots(this.human).length : 0)}
          ${btn('outpost', 'Outpost', main ? g.validOutpostSpots(this.human).length : 0)}
          ${btn('stronghold', 'Stronghold', main ? g.validStrongholdSpots(this.human).length : 0)}
          <button class="build" data-action="buy" ${canBuy ? '' : 'disabled'}><span>Rush card</span><span class="costs">${costChips('card')}</span></button>
          <button class="build trade" data-action="trade-open" ${main ? '' : 'disabled'}><span>Trade</span><span class="costs">⇄</span></button>
          ${rollBtn}
        </div>
      </section>`;
  }

  private renderPlayers(): string {
    const g = this.game;
    const rows = g.players
      .map((p) => {
        const isMe = p.id === this.human;
        const vp = isMe ? g.vp(p.id) : g.publicVp(p.id);
        const badges = [
          g.longestRoadHolder === p.id ? '<span class="badge">🛤️ Longest Road</span>' : '',
          g.wardenHolder === p.id ? '<span class="badge">🧭 Warden</span>' : '',
        ].join('');
        return `
          <div class="player ${g.current === p.id && g.phase !== 'over' ? 'active' : ''}" style="--pc:${p.color}">
            <div class="player-head">
              <span class="swatch"></span>
              <span class="name">${esc(p.name)}${isMe ? ' <em>(you)</em>' : ''}</span>
              <span class="vp" title="Victory points${isMe ? '' : ' (hidden Landmarks not shown)'}">${vp}<small>VP</small></span>
            </div>
            <div class="stats">
              <span title="Resource cards">🂠 ${resCount(p.hand)}</span>
              <span title="Rush cards">🎴 ${p.cards.length + p.freshCards.length}</span>
              <span title="Longest road">🛤️ ${p.longestRoad}</span>
              <span title="Scouts played">🧭 ${p.scoutsPlayed}</span>
            </div>
            ${badges ? `<div class="badges">${badges}</div>` : ''}
          </div>`;
      })
      .join('');
    return `<section class="panel"><h3>Players</h3>${rows}</section>`;
  }

  private renderBank(): string {
    const g = this.game;
    return `<section class="panel bank"><h3>Bank</h3><div class="bank-row">
      ${RESOURCES.map((r) => `<span title="${RESOURCE_INFO[r].label}">${RESOURCE_INFO[r].icon} ${g.bank[r]}</span>`).join('')}
      <span title="Rush cards left">🎴 ${g.deck.length}</span></div></section>`;
  }

  private renderLog(): string {
    const g = this.game;
    const items = g.log
      .slice(-80)
      .map((e) => {
        const color = e.player !== undefined ? g.players[e.player].color : 'transparent';
        return `<li class="log-${e.kind}"><span class="dot" style="background:${color}"></span>${esc(e.text)}</li>`;
      })
      .join('');
    return `<section class="panel log"><h3>Log</h3><ul class="log-list">${items}</ul></section>`;
  }

  // ------------------------------------------------------------ modals

  private renderModal(): string {
    const g = this.game;
    if (g.phase === 'over') {
      return this.overDismissed
        ? '<button class="primary floating" data-action="show-result">Show results</button>'
        : this.modalOver();
    }
    if (g.phase === 'discard' && g.pendingDiscard[this.human] > 0) return this.modalDiscard();
    if (g.phase === 'steal' && this.myTurn) return this.modalSteal();
    switch (this.modal) {
      case 'trade':
        return this.myTurn && g.phase === 'main' ? this.modalTrade() : '';
      case 'windfall':
        return this.modalWindfall();
      case 'embargo':
        return this.modalEmbargo();
      case 'rules':
        return this.modalRules();
      default:
        return '';
    }
  }

  private wrapModal(body: string, cls = ''): string {
    return `<div class="overlay"><div class="modal ${cls}">${body}</div></div>`;
  }

  private modalDiscard(): string {
    const need = this.game.pendingDiscard[this.human];
    const picked = resCount(this.discardSel);
    const rows = RESOURCES.filter((r) => this.me.hand[r] > 0)
      .map(
        (r) => `<div class="stepper-row"><span>${RESOURCE_INFO[r].icon} ${RESOURCE_INFO[r].label} <small>(have ${this.me.hand[r]})</small></span>
          <span class="stepper"><button data-action="discard-dec" data-arg="${r}">−</button><b>${this.discardSel[r]}</b><button data-action="discard-inc" data-arg="${r}">+</button></span></div>`,
      )
      .join('');
    return this.wrapModal(`
      <h2>⛈️ The Storm hits!</h2>
      <p>You hold too many cards. Discard ${need} (${picked}/${need} chosen).</p>
      ${rows}
      <div class="modal-actions"><button class="primary" data-action="discard-confirm" ${picked === need ? '' : 'disabled'}>Discard</button></div>`);
  }

  private modalSteal(): string {
    const g = this.game;
    const buttons = g
      .stealTargets()
      .map(
        (pid) => `<button class="choice" data-action="steal" data-arg="${pid}" style="--pc:${g.players[pid].color}">
          <span class="swatch"></span>${esc(g.players[pid].name)} <small>${resCount(g.players[pid].hand)} cards</small></button>`,
      )
      .join('');
    return this.wrapModal(`<h2>Rob a neighbor</h2><p>Take 1 random card from:</p><div class="choices">${buttons}</div>`);
  }

  private modalTrade(): string {
    const g = this.game;
    const t = this.trade;
    const giveChips = RESOURCES.map((r) => {
      const ratio = g.tradeRatio(this.human, r);
      const ok = this.me.hand[r] >= ratio;
      return `<button class="chip ${t.bankGive === r ? 'sel' : ''}" data-action="bank-give" data-arg="${r}" ${ok ? '' : 'disabled'}>${RESOURCE_INFO[r].icon}<small>${ratio}:1</small></button>`;
    }).join('');
    const getChips = RESOURCES.map((r) => {
      const ok = g.bank[r] > 0 && t.bankGive !== r;
      return `<button class="chip ${t.bankGet === r ? 'sel' : ''}" data-action="bank-get" data-arg="${r}" ${ok ? '' : 'disabled'}>${RESOURCE_INFO[r].icon}</button>`;
    }).join('');

    const stepper = (side: 'give' | 'get') =>
      RESOURCES.map(
        (r) => `<div class="mini-stepper"><span>${RESOURCE_INFO[r].icon}</span>
          <button data-action="trade-step" data-arg="${side}:-:${r}">−</button><b>${t[side][r]}</b><button data-action="trade-step" data-arg="${side}:+:${r}">+</button></div>`,
      ).join('');

    const responses = Object.entries(t.responses)
      .map(([pid, yes]) => `<span class="resp ${yes ? 'yes' : 'no'}">${yes ? '✔' : '✖'} ${esc(g.players[+pid].name)}</span>`)
      .join('');

    return this.wrapModal(
      `
      <h2>Trade</h2>
      <div class="trade-grid">
        <section>
          <h3>Bank &amp; harbors</h3>
          <p class="muted">Give</p><div class="chips">${giveChips}</div>
          <p class="muted">Get 1</p><div class="chips">${getChips}</div>
          <button class="primary" data-action="bank-confirm" ${t.bankGive && t.bankGet ? '' : 'disabled'}>Trade with bank</button>
        </section>
        <section>
          <h3>Offer to players</h3>
          <p class="muted">You give</p><div class="steppers">${stepper('give')}</div>
          <p class="muted">You want</p><div class="steppers">${stepper('get')}</div>
          <button class="primary" data-action="offer">Send offer</button>
          <div class="responses">${responses}</div>
          ${t.message ? `<p class="trade-msg">${esc(t.message)}</p>` : ''}
        </section>
      </div>
      <div class="modal-actions"><button data-action="close">Done</button></div>`,
      'wide',
    );
  }

  private modalWindfall(): string {
    const picks = this.windfallPicks;
    const chips = RESOURCES.map(
      (r) => `<button class="chip" data-action="windfall-pick" data-arg="${r}" ${picks.length < 2 && this.game.bank[r] > picks.filter((p) => p === r).length ? '' : 'disabled'}>${RESOURCE_INFO[r].icon}<small>${RESOURCE_INFO[r].label}</small></button>`,
    ).join('');
    return this.wrapModal(`
      <h2>🎁 Windfall</h2><p>Pick any 2 resources from the bank.</p>
      <div class="chips">${chips}</div>
      <p class="picks">${picks.map((r) => RESOURCE_INFO[r].icon).join(' ') || '&nbsp;'}</p>
      <div class="modal-actions">
        <button data-action="close">Cancel</button>
        <button data-action="windfall-reset" ${picks.length ? '' : 'disabled'}>Clear</button>
        <button class="primary" data-action="windfall-confirm" ${picks.length === 2 ? '' : 'disabled'}>Take them</button>
      </div>`);
  }

  private modalEmbargo(): string {
    const chips = RESOURCES.map(
      (r) => `<button class="chip" data-action="embargo" data-arg="${r}">${RESOURCE_INFO[r].icon}<small>${RESOURCE_INFO[r].label}</small></button>`,
    ).join('');
    return this.wrapModal(`
      <h2>⚓ Embargo</h2><p>Name a resource. Every opponent hands you up to 2 of it.</p>
      <div class="chips">${chips}</div>
      <div class="modal-actions"><button data-action="close">Cancel</button></div>`);
  }

  private modalRules(): string {
    const g = this.game;
    const cards = (Object.keys(CARD_INFO) as CardType[])
      .map((c) => `<li>${CARD_INFO[c].icon} <b>${CARD_INFO[c].label}</b>: ${CARD_INFO[c].text}</li>`)
      .join('');
    return this.wrapModal(
      `
      <h2>How to play</h2>
      <p>Every match is a freshly grown island. First to <b>${g.targetVp} victory points</b> on their own turn wins.</p>
      <ul>
        <li><b>Setup:</b> each player places an outpost and a road, then again in reverse order. Your second outpost pays out at once.</li>
        <li><b>Rolling:</b> every tile showing the dice total pays its resource to each touching outpost (1) and stronghold (2).</li>
        <li><b>Rush rolls${g.rushRolls ? '' : ' (off this game)'}:</b> roll doubles and every producing tile pays out twice.</li>
        <li><b>A 7 brings the Storm:</b> anyone holding more than 7 cards discards half; the roller moves the Storm (that tile stops producing) and robs a neighbor.</li>
        <li><b>Building:</b> outposts need a free corner on your road, at least two steps from any other building.</li>
        <li><b>Trading:</b> 4:1 with the bank, 3:1 or 2:1 at harbors you've settled, or make offers to other players.</li>
        <li><b>Bonuses:</b> Longest Road (5+ roads in a chain) and Warden (3+ Scouts played) are worth 2 VP each.</li>
      </ul>
      <h3>Costs</h3>
      <table class="costs-table">
        <tr><td>Road</td><td>${costChips('road')}</td><td>Connects your network</td></tr>
        <tr><td>Outpost</td><td>${costChips('outpost')}</td><td>1 VP</td></tr>
        <tr><td>Stronghold</td><td>${costChips('stronghold')}</td><td>Upgrades an outpost: 2 VP, double yield</td></tr>
        <tr><td>Rush card</td><td>${costChips('card')}</td><td>Draw from the Rush deck</td></tr>
      </table>
      <h3>Rush cards</h3><ul>${cards}</ul>
      <div class="modal-actions"><button class="primary" data-action="close">Got it</button></div>`,
      'wide',
    );
  }

  private modalOver(): string {
    const g = this.game;
    const winner = g.players[g.winner!];
    const standings = [...g.players]
      .sort((a, b) => g.vp(b.id) - g.vp(a.id))
      .map(
        (p) => `<li style="--pc:${p.color}"><span class="swatch"></span>${esc(p.name)}<b>${g.vp(p.id)} VP</b></li>`,
      )
      .join('');
    const max = Math.max(1, ...g.rollCounts);
    const bars = g.rollCounts
      .slice(2)
      .map(
        (n, i) => `<div class="bar"><div class="col"><div class="fill" style="height:${(n / max) * 100}%"></div></div><span>${i + 2}</span><small>${n}</small></div>`,
      )
      .join('');
    const title = winner.id === this.human ? 'Victory! 🏆' : `${esc(winner.name)} wins`;
    return this.wrapModal(`
      <h2>${title}</h2>
      <p>The island is claimed after ${g.turn} turns.</p>
      <ol class="standings">${standings}</ol>
      <h3>Dice rolls</h3>
      <div class="histogram">${bars}</div>
      <div class="modal-actions">
        <button data-action="view-board">View board</button>
        <button class="primary" data-action="new-game">New game</button>
      </div>`);
  }
}
