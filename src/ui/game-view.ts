import { GENTLE_STORM_VP, GameError, cardTotal, describeRes, handSize, resCount } from '../game/game';
import { MAP_INFO, SIZE_INFO } from '../game/maps';
import {
  CARD_INFO,
  COSTS,
  RESOURCES,
  RESOURCE_INFO,
  emptyRes,
  type Action,
  type BuildKind,
  type CardType,
  type Resource,
} from '../game/types';
import { renderBoard, type Highlight } from './board-view';
import { esc, showToast } from './html';
import type { Session } from './session';

type Mode = null | 'road' | 'ship' | 'outpost' | 'stronghold';
type UserModal = null | 'trade' | 'windfall' | 'embargo' | 'rules';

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

const BUILD_LABEL: Record<Exclude<Mode, null>, string> = { road: 'a road', ship: 'a ship', outpost: 'an outpost', stronghold: 'a stronghold' };

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export class GameView {
  private mode: Mode = null;
  private modal: UserModal = null;
  private overDismissed = false;
  private discardSel = emptyRes();
  private goldSel = emptyRes();
  private windfallPicks: Resource[] = [];
  /** Trailblazer on a sea map: lay ships instead of roads. */
  private trailShips = false;
  private timerTick: number | null = null;
  private draft = {
    give: emptyRes(),
    get: emptyRes(),
    bankGive: null as Resource | null,
    bankGet: null as Resource | null,
  };
  private seenLog: number;
  private knownFresh: number;
  private readonly unsubs: Array<() => void> = [];
  private readonly stageEl: HTMLElement;
  private readonly sideEl: HTMLElement;
  private readonly modalEl: HTMLElement;
  private readonly toastBox: HTMLElement;
  private readonly chatList: HTMLElement | null;

  constructor(
    private readonly root: HTMLElement,
    private readonly session: Session,
    private readonly onExit: () => void,
  ) {
    const online = !!session.online;
    root.innerHTML = `
      <div class="game">
        <main class="stage"></main>
        <aside class="sidebar">
          <div class="side-dynamic"></div>
          ${
            online
              ? `<section class="panel chat"><h3>Chat</h3><ul class="chat-list"></ul>
                 <form class="chat-form"><input maxlength="200" placeholder="Say something…" aria-label="Chat message" autocomplete="off" /><button type="submit">Send</button></form></section>`
              : ''
          }
        </aside>
        <div class="modal-root"></div>
      </div>
      <div class="toasts"></div>`;
    this.stageEl = root.querySelector('.stage')!;
    this.sideEl = root.querySelector('.side-dynamic')!;
    this.modalEl = root.querySelector('.modal-root')!;
    this.toastBox = root.querySelector('.toasts')!;
    this.chatList = root.querySelector('.chat-list');

    const g = session.game;
    this.seenLog = g.log.at(-1)?.id ?? 0;
    this.knownFresh = this.me.freshCards.length;

    this.unsubs.push(session.subscribe(() => this.onGameChange()));
    this.unsubs.push(session.onError((m) => this.toast(m, 'bad')));
    if (session.online) {
      this.unsubs.push(
        session.online.subscribe(() => {
          this.render();
          this.renderChat();
        }),
      );
      root.querySelector('.chat-form')!.addEventListener('submit', this.onChatSubmit);
    }
    root.addEventListener('click', this.onClick);
    window.addEventListener('keydown', this.onKey);
    this.timerTick = window.setInterval(() => this.updateTimer(), 250);
    this.render();
    this.renderChat();
  }

  destroy(): void {
    for (const u of this.unsubs) u();
    this.root.removeEventListener('click', this.onClick);
    window.removeEventListener('keydown', this.onKey);
    if (this.timerTick !== null) clearInterval(this.timerTick);
    this.session.destroy();
  }

  private get g() {
    return this.session.game;
  }

  private get meId(): number {
    return this.session.me;
  }

  private get me() {
    return this.g.players[this.meId];
  }

  private get myTurn(): boolean {
    return this.g.current === this.meId;
  }

  /** Can I build, buy or trade with the bank now (my turn after the roll, or any time in Rush mode)? */
  private get canBuild(): boolean {
    return this.g.mayBuild(this.meId);
  }

  // ------------------------------------------------------------ events

  private act(action: Action): boolean {
    try {
      this.session.send(action);
      return true;
    } catch (err) {
      this.handleError(err);
      return false;
    }
  }

  private handleError(err: unknown): void {
    if (err instanceof GameError) this.toast(err.message, 'bad');
    else {
      console.error(err);
      this.toast('Something went wrong. Check the console for details.', 'bad');
    }
  }

  private toast(text: string, kind = 'info'): void {
    showToast(this.toastBox, text, kind);
  }

  private onGameChange(): void {
    const g = this.g;
    const myName = this.me.name;
    for (const entry of g.log) {
      if (entry.id <= this.seenLog) continue;
      const t = entry.text;
      if (entry.kind === 'lucky') this.toast(t, 'lucky');
      else if (entry.kind === 'gold' && entry.player === this.meId && !t.includes(' takes ')) this.toast(t, 'good');
      else if (entry.player === this.meId && t.startsWith(`${myName} collects `)) {
        this.toast(`You collect ${t.slice(myName.length + ' collects '.length)}`, 'good');
      } else if (t.endsWith(`from ${myName}.`)) this.toast(t, 'bad');
      else if (entry.kind === 'trade' && t.includes(' trades ') && t.includes(' with ') && (entry.player === this.meId || t.includes(` with ${myName} for `))) {
        this.toast(t, 'good');
      } else if (entry.kind === 'explore' && (entry.player === this.meId || t.includes('landfall'))) {
        this.toast(t, entry.player === this.meId ? 'good' : 'info');
      } else if (t.includes('Longest Road') || t.includes('Warden') || t.includes(' is away') || t.endsWith(' is back.') || t.startsWith("Time's up")) {
        this.toast(t, 'info');
      }
    }
    this.seenLog = Math.max(this.seenLog, g.log.at(-1)?.id ?? 0);

    const fresh = this.me.freshCards;
    for (const card of fresh.slice(this.knownFresh)) this.toast(`You drew ${CARD_INFO[card].icon} ${CARD_INFO[card].label}`, 'good');
    this.knownFresh = fresh.length;

    if (!this.canBuild) this.mode = null;
    if (g.phase !== 'trailblazer') this.trailShips = false;
    if (g.phase !== 'discard') this.discardSel = emptyRes();
    if (this.me.goldOwed <= 0) this.goldSel = emptyRes();
    if (this.modal === 'trade' && !this.canBuild) this.modal = null;
    this.render();
  }

  private onKey = (e: KeyboardEvent): void => {
    if ((e.target as HTMLElement | null)?.closest?.('input, textarea')) return;
    const g = this.g;
    if (e.key === 'Escape') {
      this.mode = null;
      this.modal = null;
    } else if ((e.key === ' ' || e.key === 'r') && this.myTurn && g.phase === 'roll' && !this.modal) {
      e.preventDefault();
      this.act({ type: 'roll' });
    } else if (e.key === 'e' && this.myTurn && (g.phase === 'main' || g.phase === 'trailblazer') && !this.modal) {
      this.act({ type: 'endTurn' });
    } else return;
    this.render();
  };

  private onChatSubmit = (e: Event): void => {
    e.preventDefault();
    const input = (e.target as HTMLFormElement).querySelector('input')!;
    const text = input.value.trim();
    if (text) this.session.online?.sendChat(text);
    input.value = '';
  };

  private onClick = (ev: MouseEvent): void => {
    const target = ev.target as Element;
    const attr = (sel: string, name: string) => target.closest(sel)?.getAttribute(name) ?? null;
    const v = attr('[data-vertex]', 'data-vertex');
    const e = attr('[data-edge]', 'data-edge');
    const h = attr('[data-hex]', 'data-hex');
    const action = attr('[data-action]', 'data-action');
    if (v !== null) this.clickVertex(+v);
    else if (e !== null) this.clickEdge(+e);
    else if (h !== null) this.clickHex(+h);
    else if (action !== null) this.doAction(action, attr('[data-action]', 'data-arg') ?? '');
    else return;
    this.render();
  };

  private clickVertex(v: number): void {
    const g = this.g;
    if (this.myTurn && g.phase === 'setup' && g.setupStage === 'outpost') this.act({ type: 'placeSetupOutpost', vertex: v });
    else if (this.mode === 'outpost') {
      this.mode = null;
      this.act({ type: 'buildOutpost', vertex: v });
    } else if (this.mode === 'stronghold') {
      this.mode = null;
      this.act({ type: 'buildStronghold', vertex: v });
    }
  }

  private clickEdge(e: number): void {
    const g = this.g;
    if (this.myTurn && g.phase === 'setup' && g.setupStage === 'road') this.act({ type: 'placeSetupRoad', edge: e });
    else if (this.myTurn && g.phase === 'trailblazer') this.act({ type: this.trailKind() === 'ship' ? 'buildShip' : 'buildRoad', edge: e });
    else if (this.mode === 'road' || this.mode === 'ship') {
      const type = this.mode === 'ship' ? 'buildShip' : 'buildRoad';
      this.mode = null;
      this.act({ type, edge: e });
    }
  }

  /** What a Trailblazer card lays next: ships only when chosen, or when no road fits. */
  private trailKind(): 'road' | 'ship' {
    const g = this.g;
    if (!g.board.seafaring || g.validShipSpots(this.meId).length === 0) return 'road';
    if (g.validRoadSpots(this.meId).length === 0) return 'ship';
    return this.trailShips ? 'ship' : 'road';
  }

  private clickHex(h: number): void {
    if (this.myTurn && this.g.phase === 'storm') this.act({ type: 'moveStorm', hex: h });
  }

  private doAction(action: string, arg: string): void {
    const g = this.g;
    const res = arg as Resource;
    const online = this.session.online;
    switch (action) {
      case 'roll':
        this.act({ type: 'roll' });
        break;
      case 'end':
        this.mode = null;
        this.act({ type: 'endTurn' });
        break;
      case 'mode': {
        const m = arg as Exclude<Mode, null>;
        this.mode = this.mode === m ? null : m;
        break;
      }
      case 'buy':
        this.act({ type: 'buyCard' });
        break;
      case 'play': {
        const card = arg as CardType;
        if (card === 'windfall') {
          this.windfallPicks = [];
          this.modal = 'windfall';
        } else if (card === 'embargo') this.modal = 'embargo';
        else this.act({ type: 'playCard', card });
        break;
      }
      case 'close':
        this.modal = null;
        break;
      case 'rules':
        this.modal = 'rules';
        break;
      case 'trail':
        this.trailShips = arg === 'ship';
        break;
      case 'speed':
        this.session.speed?.cycle();
        break;
      case 'new-game':
        if (g.phase === 'over' || confirm('Abandon this game and start a new one?')) this.onExit();
        break;
      case 'leave':
        if (g.phase === 'over' || confirm('Leave this game? A bot will play your seat.')) online?.leave();
        break;
      case 'lobby':
        online?.backToLobby();
        break;
      case 'view-board':
        this.overDismissed = true;
        break;
      case 'show-result':
        this.overDismissed = false;
        break;
      case 'discard-inc':
        if (this.discardSel[res] < this.me.hand[res] && resCount(this.discardSel) < g.pendingDiscard[this.meId]) this.discardSel[res]++;
        break;
      case 'discard-dec':
        if (this.discardSel[res] > 0) this.discardSel[res]--;
        break;
      case 'discard-confirm':
        this.act({ type: 'discard', resources: this.discardSel });
        break;
      case 'gold-inc':
        if (resCount(this.goldSel) < this.goldDue() && this.goldSel[res] < g.bank[res]) this.goldSel[res]++;
        break;
      case 'gold-dec':
        if (this.goldSel[res] > 0) this.goldSel[res]--;
        break;
      case 'gold-confirm':
        if (this.act({ type: 'takeGold', resources: { ...this.goldSel } })) this.goldSel = emptyRes();
        break;
      case 'steal':
        this.act({ type: 'steal', target: +arg });
        break;
      case 'trade-open':
        this.draft.bankGive = null;
        this.draft.bankGet = null;
        this.modal = 'trade';
        break;
      case 'trade-step': {
        const [side, dir, r] = arg.split(':') as ['give' | 'get', '+' | '-', Resource];
        const map = this.draft[side];
        const other = this.draft[side === 'give' ? 'get' : 'give'];
        if (dir === '+') {
          const cap = side === 'give' ? this.me.hand[r] : 9;
          if (map[r] < cap) {
            map[r]++;
            other[r] = 0;
          }
        } else if (map[r] > 0) map[r]--;
        break;
      }
      case 'bank-give':
        this.draft.bankGive = res;
        if (this.draft.bankGet === res) this.draft.bankGet = null;
        break;
      case 'bank-get':
        this.draft.bankGet = res;
        break;
      case 'bank-confirm': {
        const { bankGive, bankGet } = this.draft;
        if (bankGive && bankGet) this.act({ type: 'bankTrade', give: bankGive, get: bankGet });
        break;
      }
      case 'offer':
        if (resCount(this.draft.give) === 0 || resCount(this.draft.get) === 0) this.toast('Pick what you give and what you want.', 'bad');
        else this.act({ type: 'offerTrade', give: { ...this.draft.give }, get: { ...this.draft.get } });
        break;
      case 'confirm-trade':
        if (this.act({ type: 'confirmTrade', with: +arg })) {
          this.draft.give = emptyRes();
          this.draft.get = emptyRes();
        }
        break;
      case 'cancel-offer':
        this.act({ type: 'cancelTrade' });
        break;
      case 'respond':
        this.act({ type: 'respondTrade', accept: arg === 'yes' });
        break;
      case 'windfall-pick':
        if (this.windfallPicks.length < 2) this.windfallPicks.push(res);
        break;
      case 'windfall-reset':
        this.windfallPicks = [];
        break;
      case 'windfall-confirm':
        if (this.act({ type: 'playCard', card: 'windfall', params: { resources: [this.windfallPicks[0], this.windfallPicks[1]] } })) this.modal = null;
        break;
      case 'embargo':
        if (this.act({ type: 'playCard', card: 'embargo', params: { resource: res } })) this.modal = null;
        break;
    }
  }

  // ------------------------------------------------------------ render

  /** How many resources my gold pays right now: all I'm owed, or what the bank still has. */
  private goldDue(): number {
    return Math.min(this.me.goldOwed, resCount(this.g.bank));
  }

  private buildHighlight(): Highlight {
    const g = this.g;
    const me = this.meId;
    if (!this.canBuild) return { kind: 'none' };
    if (this.mode === 'road') return { kind: 'roads', ids: g.validRoadSpots(me) };
    if (this.mode === 'ship') return { kind: 'ships', ids: g.validShipSpots(me) };
    if (this.mode === 'outpost') return { kind: 'outposts', ids: g.validOutpostSpots(me) };
    if (this.mode === 'stronghold') return { kind: 'strongholds', ids: g.validStrongholdSpots(me) };
    return { kind: 'none' };
  }

  private highlight(): Highlight {
    const g = this.g;
    const me = this.meId;
    if (!this.myTurn) return this.buildHighlight();
    switch (g.phase) {
      case 'setup':
        return g.setupStage === 'outpost'
          ? { kind: 'outposts', ids: g.validOutpostSpots(me) }
          : { kind: 'roads', ids: g.validRoadSpots(me) };
      case 'storm':
        return { kind: 'hexes', ids: [...g.stormSpots(), ...g.maelstromSpots()] };
      case 'trailblazer':
        return this.trailKind() === 'ship' ? { kind: 'ships', ids: g.validShipSpots(me) } : { kind: 'roads', ids: g.validRoadSpots(me) };
      case 'main':
        return this.buildHighlight();
      default:
        return { kind: 'none' };
    }
  }

  private prompt(): string {
    const g = this.g;
    const who = esc(g.currentPlayer.name);
    if (g.phase === 'over') return `${esc(g.players[g.winner!].name)} wins the island!`;
    if (g.phase === 'discard') {
      if (g.pendingDiscard[this.meId] > 0) return `The Storm hits! Discard ${g.pendingDiscard[this.meId]} cards.${this.timerHtml()}`;
      const waiting = g.players.filter((p) => g.pendingDiscard[p.id] > 0).map((p) => esc(p.name));
      return `Waiting for ${waiting.join(', ')} to discard…`;
    }
    if (!this.myTurn) {
      if (this.mode) return `⚡ Click a glowing spot to build ${BUILD_LABEL[this.mode]}. <kbd>Esc</kbd> cancels.`;
      const doing: Record<string, string> = {
        setup: 'is choosing a spot…',
        roll: 'is about to roll…',
        storm: g.board.seafaring ? 'is steering the Storm or the Maelstrom…' : 'is steering the Storm…',
        steal: 'is picking a victim…',
        main: 'is taking their turn…',
        trailblazer: 'is blazing trails…',
      };
      const rush = this.canBuild ? ' <small class="rush-note">⚡ Rush mode: build, buy and trade with the bank any time.</small>' : '';
      return `<span class="dot" style="background:${g.currentPlayer.color}"></span>${who} ${doing[g.phase] ?? ''}${rush}`;
    }
    switch (g.phase) {
      case 'setup': {
        const second = g.setupIndex >= g.players.length;
        const home = g.board.map === 'heartland' ? '' : ' on a home island';
        return g.setupStage === 'outpost'
          ? `Place your ${second ? 'second' : 'first'} outpost${home}${second ? ' (it pays out right away)' : ''}.`
          : 'Now place a road touching that outpost.';
      }
      case 'roll':
        return `Your turn: roll the dice <kbd>Space</kbd>${g.rules.rushMode ? ' <small class="rush-note">⚡ Others may build while you roll.</small>' : ''}`;
      case 'storm': {
        const sea = g.maelstromSpots().length > 0 ? ', or a sea tile to stir up the 🌀 Maelstrom and raid ships' : '';
        return `Steer the Storm: click a land tile to block it${sea}.${g.rules.gentleStorm ? ` <small>Gentle Storm: players with ${GENTLE_STORM_VP} VP or less are sheltered.</small>` : ''}`;
      }
      case 'steal':
        return 'Choose who to rob.';
      case 'trailblazer': {
        const n = g.freeRoads;
        if (!g.board.seafaring) return `Trailblazer: place ${n} free road${n === 1 ? '' : 's'}.`;
        const kind = this.trailKind();
        const both = g.validRoadSpots(this.meId).length > 0 && g.validShipSpots(this.meId).length > 0;
        const pick = both
          ? ` <span class="seg inline"><button data-action="trail" data-arg="road" class="${kind === 'road' ? 'sel' : ''}">🛤️ Road</button><button data-action="trail" data-arg="ship" class="${kind === 'ship' ? 'sel' : ''}">⛵ Ship</button></span>`
          : '';
        return `Trailblazer: place ${n} free road${n === 1 ? '' : 's'} or ship${n === 1 ? '' : 's'}.${pick}`;
      }
      case 'main':
        return this.mode
          ? `Click a glowing spot to build ${BUILD_LABEL[this.mode]}. <kbd>Esc</kbd> cancels.`
          : 'Build, trade, or end your turn <kbd>E</kbd>';
      default:
        return '';
    }
  }

  private render(): void {
    const g = this.g;
    this.stageEl.innerHTML = `
      ${this.renderTopBar()}
      ${this.renderIncomingOffer()}
      <div class="board-wrap">${renderBoard(g, this.highlight())}</div>
      <div class="prompt">${this.prompt()}</div>
      ${this.renderDock()}`;
    this.sideEl.innerHTML = `${this.renderPlayers()}${this.renderBank()}${this.renderLog()}`;
    this.modalEl.innerHTML = this.renderModal();
    this.updateTimer();
    const log = this.sideEl.querySelector('.log-list');
    if (log) log.scrollTop = log.scrollHeight;
  }

  private renderChat(): void {
    const online = this.session.online;
    if (!online || !this.chatList) return;
    this.chatList.innerHTML = online
      .chat()
      .map((c) => `<li><span class="dot" style="background:${esc(c.color)}"></span><b>${esc(c.name)}</b> ${esc(c.text)}</li>`)
      .join('');
    this.chatList.scrollTop = this.chatList.scrollHeight;
  }

  private renderTopBar(): string {
    const g = this.g;
    const online = this.session.online;
    let dice = '<div class="dice empty">No roll yet</div>';
    if (g.dice && g.lastRoller !== null) {
      const [a, b] = g.dice;
      const lucky = g.luckyDoubles && a === b;
      const roller = g.players[g.lastRoller];
      dice = `<div class="dice ${g.hasRolled ? '' : 'stale'}" title="${esc(roller.name)} rolled ${a + b}">
        <span class="dot" style="background:${roller.color}"></span>${die(a)}${die(b)}<span class="sum">${a + b}</span>${lucky ? '<span class="lucky-badge" title="Lucky doubles: every tile pays out twice">×2 DOUBLES</span>' : ''}</div>`;
    }
    const actions = online
      ? `${online.connected() ? '' : '<span class="net-pill">Reconnecting…</span>'}
         <span class="room-chip" title="Room code">Room ${esc(online.room().code)}</span>
         <button class="ghost" data-action="rules">Rules</button>
         <button class="ghost" data-action="leave">Leave</button>`
      : `<button class="ghost" data-action="speed" title="Bot speed">Bots ${this.session.speed?.value() ?? 1}×</button>
         <button class="ghost" data-action="rules">Rules</button>
         <button class="ghost" data-action="new-game">New game</button>`;
    return `
      <header class="topbar">
        <div class="logo">COLONIST <span>RUSH</span></div>
        <div class="turn">${g.phase === 'setup' ? 'Settling the island' : `Turn ${g.turn}`} · First to ${g.targetVp} VP
          <span class="map-chip" title="${esc(MAP_INFO[g.board.map].blurb)}">${this.mapLabel()}</span></div>
        ${g.rules.rushMode ? '<span class="map-chip rush" title="Rush mode: everyone builds, buys and trades with the bank any time">⚡ Rush mode</span>' : ''}
        ${g.phase === 'discard' ? '' : this.timerHtml()}
        ${dice}
        <div class="top-actions">${actions}</div>
      </header>`;
  }

  private mapLabel(): string {
    const g = this.g;
    const info = MAP_INFO[g.board.map];
    if (g.board.map === 'custom') {
      // Online games leave the drawing out of the game state; the room still has its name.
      const name = g.rules.customMap?.name ?? this.session.online?.room().options.customMap?.name ?? 'Custom map';
      return `${info.icon} ${esc(name)}`;
    }
    return `${info.icon} ${info.name} · ${SIZE_INFO[g.board.size].name}`;
  }

  /** A countdown for whoever the game is waiting on, kept current by updateTimer. */
  private timerHtml(): string {
    return '<span class="turn-timer" hidden></span>';
  }

  private updateTimer(): void {
    const deadline = this.session.deadline();
    for (const el of this.root.querySelectorAll<HTMLElement>('.turn-timer')) {
      el.hidden = deadline === null || this.g.phase === 'over';
      if (deadline === null) continue;
      const left = deadline - Date.now();
      el.textContent = `⏱ ${clock(left)}`;
      el.classList.toggle('low', left <= 15_000);
    }
  }

  private renderIncomingOffer(): string {
    const g = this.g;
    const o = g.tradeOffer;
    if (!o || g.phase !== 'main' || o.from === this.meId) return '';
    const from = g.players[o.from];
    const reply = o.responses[this.meId];
    if (reply !== null) {
      return `<div class="offer-banner quiet" style="--pc:${from.color}">You ${reply === 'accept' ? 'accepted' : 'declined'} ${esc(from.name)}'s offer.</div>`;
    }
    const canAccept = RESOURCES.every((r) => o.get[r] <= this.me.hand[r]);
    return `
      <div class="offer-banner" style="--pc:${from.color}">
        <div><b>${esc(from.name)}</b> offers you <b>${describeRes(o.give)}</b> for <b>${describeRes(o.get)}</b></div>
        <div class="offer-actions">
          <button class="primary" data-action="respond" data-arg="yes" ${canAccept ? '' : 'disabled title="You do not have the cards they want"'}>Accept</button>
          <button data-action="respond" data-arg="no">Decline</button>
        </div>
      </div>`;
  }

  private renderDock(): string {
    const g = this.g;
    const me = this.me;
    const main = this.canBuild;
    const hand = RESOURCES.map(
      (r) => `
        <div class="res-card ${me.hand[r] ? '' : 'zero'}" style="--c:${RESOURCE_INFO[r].color}" title="${RESOURCE_INFO[r].label}">
          <span class="icon">${RESOURCE_INFO[r].icon}</span>
          <span class="count">${me.hand[r]}</span>
          <span class="label">${RESOURCE_INFO[r].label}</span>
        </div>`,
    ).join('');

    const playable = g.playableCards(this.meId);
    const counts = new Map<CardType, { ready: number; fresh: number }>();
    for (const c of me.cards) counts.set(c, { ready: (counts.get(c)?.ready ?? 0) + 1, fresh: counts.get(c)?.fresh ?? 0 });
    for (const c of me.freshCards) counts.set(c, { ready: counts.get(c)?.ready ?? 0, fresh: (counts.get(c)?.fresh ?? 0) + 1 });
    const cards = [...counts.entries()]
      .map(([c, n]) => {
        const info = CARD_INFO[c];
        const can = playable.includes(c) && n.ready > 0;
        return `<button class="dev-card ${c === 'landmark' ? 'passive' : ''}" ${can ? '' : 'disabled'} data-action="play" data-arg="${c}" title="${esc(info.text)}${n.fresh ? ' (new cards can be played next turn)' : ''}">
          <span class="icon">${info.icon}</span><span>${info.label}</span><span class="n">×${n.ready + n.fresh}</span>${n.fresh ? '<span class="new">new</span>' : ''}
        </button>`;
      })
      .join('');

    const btn = (kind: Exclude<Mode, null>, label: string, spots: number) => {
      const ok = main && g.canAfford(this.meId, kind) && spots > 0;
      return `<button class="build ${this.mode === kind ? 'active' : ''}" data-action="mode" data-arg="${kind}" ${ok ? '' : 'disabled'}>
        <span>${label}</span><span class="costs">${costChips(kind)}</span></button>`;
    };
    const canBuy = main && g.canAfford(this.meId, 'card') && g.deckSize > 0;
    const rollBtn =
      this.myTurn && g.phase === 'roll'
        ? '<button class="primary big" data-action="roll">🎲 Roll</button>'
        : `<button class="primary big" data-action="end" ${this.myTurn && (g.phase === 'main' || g.phase === 'trailblazer') ? '' : 'disabled'}>End turn</button>`;
    const offerOpen = g.tradeOffer && g.tradeOffer.from === this.meId;

    return `
      <section class="dock">
        <div class="hand">${hand}</div>
        <div class="cards">${cards || '<span class="muted">No development cards yet</span>'}</div>
        <div class="actions">
          ${btn('road', 'Road', main ? g.validRoadSpots(this.meId).length : 0)}
          ${g.board.seafaring ? btn('ship', 'Ship', main ? g.validShipSpots(this.meId).length : 0) : ''}
          ${btn('outpost', 'Outpost', main ? g.validOutpostSpots(this.meId).length : 0)}
          ${btn('stronghold', 'Stronghold', main ? g.validStrongholdSpots(this.meId).length : 0)}
          <button class="build" data-action="buy" ${canBuy ? '' : 'disabled'} title="Buy a development card"><span>Dev card</span><span class="costs">${costChips('card')}</span></button>
          <button class="build trade ${offerOpen ? 'active' : ''}" data-action="trade-open" ${main ? '' : 'disabled'}><span>Trade</span><span class="costs">${offerOpen ? 'offer open' : '⇄'}</span></button>
          ${rollBtn}
        </div>
      </section>`;
  }

  private renderPlayers(): string {
    const g = this.g;
    const seats = this.session.online?.room().seats;
    const rows = g.players
      .map((p) => {
        const isMe = p.id === this.meId;
        const vp = isMe ? g.vp(p.id) : g.publicVp(p.id);
        const seat = seats?.[p.id];
        const tags = [
          isMe ? '<em>(you)</em>' : '',
          seat?.kind === 'bot' ? '<span class="tag">bot</span>' : '',
          seat?.kind === 'human' && !seat.connected ? '<span class="tag warn">offline</span>' : '',
          seat?.kind === 'human' && p.isBot ? '<span class="tag">autopilot</span>' : '',
        ].join(' ');
        const badges = [
          g.longestRoadHolder === p.id ? '<span class="badge">🛤️ Longest Road</span>' : '',
          g.wardenHolder === p.id ? '<span class="badge">🧭 Warden</span>' : '',
        ].join('');
        return `
          <div class="player ${g.current === p.id && g.phase !== 'over' ? 'active' : ''}" style="--pc:${p.color}">
            <div class="player-head">
              <span class="swatch"></span>
              <span class="name">${esc(p.name)} ${tags}</span>
              <span class="vp" title="Victory points${isMe ? '' : ' (hidden Landmarks not shown)'}">${vp}<small>VP</small></span>
            </div>
            <div class="stats">
              <span title="Resource cards">🂠 ${handSize(p)}</span>
              <span title="Development cards">🎴 ${cardTotal(p)}</span>
              <span title="${g.board.seafaring ? 'Longest route (roads and ships)' : 'Longest road'}">🛤️ ${p.longestRoad}</span>
              ${g.board.seafaring ? `<span title="Landfalls: new islands settled, +1 VP each">🏝️ ${p.landfalls.length}</span>` : ''}
              <span title="Scouts played">🧭 ${p.scoutsPlayed}</span>
            </div>
            ${badges ? `<div class="badges">${badges}</div>` : ''}
          </div>`;
      })
      .join('');
    return `<section class="panel"><h3>Players</h3>${rows}</section>`;
  }

  private renderBank(): string {
    const g = this.g;
    return `<section class="panel bank"><h3>Bank</h3><div class="bank-row">
      ${RESOURCES.map((r) => `<span title="${RESOURCE_INFO[r].label}">${RESOURCE_INFO[r].icon} ${g.bank[r]}</span>`).join('')}
      <span title="Development cards left">🎴 ${g.deckSize}</span></div></section>`;
  }

  private renderLog(): string {
    const g = this.g;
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
    const g = this.g;
    if (g.phase === 'over') {
      return this.overDismissed ? '<button class="primary floating" data-action="show-result">Show results</button>' : this.modalOver();
    }
    if (g.phase === 'discard' && g.pendingDiscard[this.meId] > 0) return this.modalDiscard();
    if (this.me.goldOwed > 0) return this.modalGold();
    if (g.phase === 'steal' && this.myTurn) return this.modalSteal();
    switch (this.modal) {
      case 'trade':
        return this.canBuild ? this.modalTrade() : '';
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
    const need = this.g.pendingDiscard[this.meId];
    const picked = resCount(this.discardSel);
    const rows = RESOURCES.filter((r) => this.me.hand[r] > 0)
      .map(
        (r) => `<div class="stepper-row"><span>${RESOURCE_INFO[r].icon} ${RESOURCE_INFO[r].label} <small>(have ${this.me.hand[r]})</small></span>
          <span class="stepper"><button data-action="discard-dec" data-arg="${r}">−</button><b>${this.discardSel[r]}</b><button data-action="discard-inc" data-arg="${r}">+</button></span></div>`,
      )
      .join('');
    return this.wrapModal(`
      <h2>⛈️ The Storm hits!</h2>
      <p>You hold more than ${this.g.rules.discardLimit} cards. Discard ${need} (${picked}/${need} chosen).</p>
      ${rows}
      <div class="modal-actions"><button class="primary" data-action="discard-confirm" ${picked === need ? '' : 'disabled'}>Discard</button></div>`);
  }

  private modalGold(): string {
    const g = this.g;
    const due = this.goldDue();
    const picked = resCount(this.goldSel);
    if (due === 0) {
      return this.wrapModal(`
        <h2>🪙 Gold!</h2><p>You struck gold, but the bank has nothing left to pay you with.</p>
        <div class="modal-actions"><button class="primary" data-action="gold-confirm">OK</button></div>`);
    }
    const rows = RESOURCES.map(
      (r) => `<div class="stepper-row"><span>${RESOURCE_INFO[r].icon} ${RESOURCE_INFO[r].label} <small>(bank ${g.bank[r]})</small></span>
        <span class="stepper"><button data-action="gold-dec" data-arg="${r}">−</button><b>${this.goldSel[r]}</b><button data-action="gold-inc" data-arg="${r}" ${g.bank[r] > this.goldSel[r] && picked < due ? '' : 'disabled'}>+</button></span></div>`,
    ).join('');
    return this.wrapModal(
      `
      <h2>🪙 Gold!</h2>
      <p>Your gold vein pays <b>${due}</b> resource${due === 1 ? '' : 's'} of your choice (${picked}/${due} chosen).</p>
      ${rows}
      <div class="modal-actions"><button class="primary" data-action="gold-confirm" ${picked === due ? '' : 'disabled'}>Take them</button></div>`,
      'gold-modal',
    );
  }

  private modalSteal(): string {
    const g = this.g;
    const buttons = g
      .stealTargets()
      .map(
        (pid) => `<button class="choice" data-action="steal" data-arg="${pid}" style="--pc:${g.players[pid].color}">
          <span class="swatch"></span>${esc(g.players[pid].name)} <small>${handSize(g.players[pid])} cards</small></button>`,
      )
      .join('');
    const sea = g.raider === 'maelstrom';
    return this.wrapModal(
      `<h2>${sea ? '🌀 Raid a ship' : 'Rob a neighbor'}</h2><p>Take 1 random card from${sea ? ' a player sailing beside the Maelstrom' : ''}:</p><div class="choices">${buttons}</div>`,
    );
  }

  private modalTrade(): string {
    const g = this.g;
    const d = this.draft;
    const giveChips = RESOURCES.map((r) => {
      const ratio = g.tradeRatio(this.meId, r);
      const ok = this.me.hand[r] >= ratio;
      return `<button class="chip ${d.bankGive === r ? 'sel' : ''}" data-action="bank-give" data-arg="${r}" ${ok ? '' : 'disabled'}>${RESOURCE_INFO[r].icon}<small>${ratio}:1</small></button>`;
    }).join('');
    const getChips = RESOURCES.map((r) => {
      const ok = g.bank[r] > 0 && d.bankGive !== r;
      return `<button class="chip ${d.bankGet === r ? 'sel' : ''}" data-action="bank-get" data-arg="${r}" ${ok ? '' : 'disabled'}>${RESOURCE_INFO[r].icon}</button>`;
    }).join('');
    const bankReady = !!d.bankGive && !!d.bankGet && this.me.hand[d.bankGive] >= g.tradeRatio(this.meId, d.bankGive);

    const o = g.tradeOffer && g.tradeOffer.from === this.meId ? g.tradeOffer : null;
    let players: string;
    if (!(this.myTurn && g.phase === 'main')) {
      players = `
        <h3>Offer to players</h3>
        <p class="muted">Deals with other players happen on your own turn. The bank and your harbors trade any time in Rush mode.</p>`;
    } else if (o) {
      const rows = g.players
        .filter((p) => p.id !== this.meId)
        .map((p) => {
          const r = o.responses[p.id];
          const status =
            r === 'accept'
              ? `<button class="primary small" data-action="confirm-trade" data-arg="${p.id}">Trade</button>`
              : r === 'decline'
                ? '<span class="resp no">✖ declined</span>'
                : '<span class="resp wait">… thinking</span>';
          return `<li style="--pc:${p.color}"><span class="swatch"></span><span class="seat-name">${esc(p.name)}</span>${status}</li>`;
        })
        .join('');
      players = `
        <h3>Your offer</h3>
        <p>You give <b>${describeRes(o.give)}</b> and get <b>${describeRes(o.get)}</b>.</p>
        <ul class="offer-responses">${rows}</ul>
        <button data-action="cancel-offer">Withdraw offer</button>`;
    } else {
      const stepper = (side: 'give' | 'get') =>
        RESOURCES.map(
          (r) => `<div class="mini-stepper"><span>${RESOURCE_INFO[r].icon}</span>
            <button data-action="trade-step" data-arg="${side}:-:${r}">−</button><b>${d[side][r]}</b><button data-action="trade-step" data-arg="${side}:+:${r}">+</button></div>`,
        ).join('');
      players = `
        <h3>Offer to players</h3>
        <p class="muted">You give</p><div class="steppers">${stepper('give')}</div>
        <p class="muted">You want</p><div class="steppers">${stepper('get')}</div>
        <button class="primary" data-action="offer">Send offer to everyone</button>`;
    }

    return this.wrapModal(
      `
      <h2>Trade</h2>
      <div class="trade-grid">
        <section>
          <h3>Bank &amp; harbors</h3>
          <p class="muted">Give</p><div class="chips">${giveChips}</div>
          <p class="muted">Get 1</p><div class="chips">${getChips}</div>
          <button class="primary" data-action="bank-confirm" ${bankReady ? '' : 'disabled'}>Trade with bank</button>
        </section>
        <section>${players}</section>
      </div>
      <div class="modal-actions"><button data-action="close">Done</button></div>`,
      'wide',
    );
  }

  private modalWindfall(): string {
    const picks = this.windfallPicks;
    const chips = RESOURCES.map(
      (r) => `<button class="chip" data-action="windfall-pick" data-arg="${r}" ${picks.length < 2 && this.g.bank[r] > picks.filter((p) => p === r).length ? '' : 'disabled'}>${RESOURCE_INFO[r].icon}<small>${RESOURCE_INFO[r].label}</small></button>`,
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
    const g = this.g;
    const r = g.rules;
    const cards = (Object.keys(CARD_INFO) as CardType[])
      .map((c) => `<li>${CARD_INFO[c].icon} <b>${CARD_INFO[c].label}</b>: ${CARD_INFO[c].text}</li>`)
      .join('');
    const sea = g.board.seafaring;
    const fog = g.board.hexes.some((h) => h.kind === 'fog') || g.board.map === 'cloudbank';
    const gold = fog || g.board.hexes.some((h) => h.terrain === 'gold');
    const timer = (this.session.online?.room().options.turnTimer ?? this.session.turnTimer ?? 0) > 0;
    const chips = [
      this.mapLabel(),
      r.rushMode ? '⚡ Rush mode' : '',
      `${r.targetVp} VP to win`,
      `Discard over ${r.discardLimit} cards`,
      `${r.dice === 'balanced' ? 'Balanced' : 'Random'} dice`,
      r.gentleStorm ? 'Gentle Storm' : '',
      r.luckyDoubles ? 'Lucky doubles' : '',
      timer ? '⏱ Timed turns' : '',
    ].filter(Boolean);
    const gentle = r.gentleStorm ? ` <i>Gentle Storm:</i> players with ${GENTLE_STORM_VP} VP or less can't be targeted or robbed.` : '';
    const maelstrom = sea
      ? ' On a sea map the roller may instead stir up the <b>🌀 Maelstrom</b> on a sea tile: no ship can sail its waters, and the roller robs a player with a ship beside it.'
      : '';
    return this.wrapModal(
      `
      <h2>How to play</h2>
      <p>Every match is a freshly grown island. First to <b>${g.targetVp} victory points</b> ${r.rushMode ? 'wins the moment they reach it' : 'on their own turn wins'}.</p>
      <div class="rules-summary">${chips.map((c) => `<span class="rule-chip">${c}</span>`).join('')}</div>
      <ul>
        ${r.rushMode ? '<li><b>⚡ Rush mode:</b> everyone may build, buy development cards and trade with the bank or their harbors at any time, without waiting for their turn. Your turn is just the roll, the Storm, playing development cards and deals with other players.</li>' : ''}
        <li><b>Setup:</b> each player places an outpost and a road, then again in reverse order. Your second outpost pays out at once.</li>
        <li><b>Rolling:</b> every tile showing the dice total pays its resource to each touching outpost (1) and stronghold (2).</li>
        <li><b>Lucky doubles${r.luckyDoubles ? '' : ' (off this game)'}:</b> roll doubles and every producing tile pays out twice.</li>
        <li><b>A 7 brings the Storm:</b> anyone holding more than ${r.discardLimit} cards discards half; the roller moves the Storm to a land tile (it stops producing) and robs a neighbor.${maelstrom}${gentle}</li>
        ${gold ? '<li><b>🪙 Gold Vein:</b> pays out like any tile, but you pick which resource each card is.</li>' : ''}
        ${r.dice === 'balanced' ? '<li><b>Balanced dice:</b> rolls are drawn from a shuffled deck of all 36 outcomes, so every number shows up close to its odds.</li>' : ''}
        <li><b>Building:</b> outposts need a free corner on your road${sea ? ' or ship' : ''}, at least two steps from any other building.</li>
        <li><b>Trading:</b> 4:1 with the bank, 3:1 or 2:1 at harbors you've settled, or offer a deal to everyone and pick who to trade with.</li>
        <li><b>Bonuses:</b> Longest Road (5+ ${sea ? 'roads and ships' : 'roads'} in a chain) and Warden (3+ Scouts played) are worth 2 VP each.</li>
        ${sea ? '<li><b>Ships</b> sail on open water from your coastal buildings or your other ships. A chain switches between roads and ships only at your own building.</li>' : ''}
        ${sea ? "<li><b>Landfall:</b> your first outpost on each island you didn't start on is worth +1 VP.</li>" : ''}
        ${fog ? '<li><b>Clouds:</b> build a road or ship next to a cloud tile to uncover it. Land you uncover gives you 1 of its resource (gold lets you pick).</li>' : ''}
        ${timer ? '<li><b>Timed turns:</b> when the clock runs out, the game plays your move for you.</li>' : ''}
      </ul>
      <h3>Costs</h3>
      <table class="costs-table">
        <tr><td>Road</td><td>${costChips('road')}</td><td>Connects your network</td></tr>
        ${sea ? `<tr><td>Ship</td><td>${costChips('ship')}</td><td>Carries your network across water</td></tr>` : ''}
        <tr><td>Outpost</td><td>${costChips('outpost')}</td><td>1 VP</td></tr>
        <tr><td>Stronghold</td><td>${costChips('stronghold')}</td><td>Upgrades an outpost: 2 VP, double yield</td></tr>
        <tr><td>Development card</td><td>${costChips('card')}</td><td>Draw from the development deck</td></tr>
      </table>
      <h3>Development cards</h3><ul>${cards}</ul>
      <div class="modal-actions"><button class="primary" data-action="close">Got it</button></div>`,
      'wide',
    );
  }

  private modalOver(): string {
    const g = this.g;
    const winner = g.players[g.winner!];
    const online = this.session.online;
    const standings = [...g.players]
      .sort((a, b) => g.vp(b.id) - g.vp(a.id))
      .map((p) => `<li style="--pc:${p.color}"><span class="swatch"></span>${esc(p.name)}<b>${g.vp(p.id)} VP</b></li>`)
      .join('');
    const max = Math.max(1, ...g.rollCounts);
    const bars = g.rollCounts
      .slice(2)
      .map(
        (n, i) =>
          `<div class="bar"><div class="col"><div class="fill" style="height:${(n / max) * 100}%"></div></div><span>${i + 2}</span><small>${n}</small></div>`,
      )
      .join('');
    const title = winner.id === this.meId ? 'Victory! 🏆' : `${esc(winner.name)} wins`;
    let buttons = '<button data-action="view-board">View board</button>';
    if (!online) buttons += '<button class="primary" data-action="new-game">New game</button>';
    else if (online.room().host === online.room().you) buttons += '<button class="primary" data-action="lobby">Back to lobby</button>';
    else buttons += '<span class="muted">Waiting for the host to start another round…</span><button data-action="leave">Leave</button>';
    return this.wrapModal(`
      <h2>${title}</h2>
      <p>The island is claimed after ${g.turn} turns.</p>
      <ol class="standings">${standings}</ol>
      <h3>Dice rolls</h3>
      <div class="histogram">${bars}</div>
      <div class="modal-actions">${buttons}</div>`);
  }
}
