import { GENTLE_STORM_VP, GameError, cardTotal, dealCount, goodsCount, handSize, hallCardTotal, isGood, resCount } from '../game/game';
import { THEME_INFO } from '../game/themes';
import {
  CARD_INFO,
  CARD_TYPES,
  COSTS,
  GOODS,
  GOOD_FROM,
  GOOD_INFO,
  HALL,
  HALLS,
  HALL_CARDS,
  HALL_CARD_INFO,
  HALL_INFO,
  RAID,
  RESOURCES,
  RESOURCE_INFO,
  emptyGoods,
  emptyRes,
  hallDrawTop,
  type Action,
  type BuildKind,
  type CardType,
  type Good,
  type Hall,
  type HallCard,
  type HallParams,
  type LogEntry,
  type Player,
  type Resource,
  type ResourceMap,
  type TradeCard,
  type TradeMap,
  TRADE_CARDS,
  emptyDeal,
 guardLimit } from '../game/types';
import { art } from './art';
import { CardTips } from './card-tip';
import { sound, type Sfx } from './audio';
import { LOOK_3D, LOOK_FLAT, boardBox, renderBoard, type Highlight } from './board-view';
import { BoardCamera } from './camera';
import type { DiceStage } from './dice3d-view';
import { fitFleet } from './fleet';
import { buzz, esc, isPhone, morphHtml, setHtml, showToast } from './html';
import { applyLang, bundle, cardName, cardText, errHtml, goodName, hallAbility, hallCardName, hallCardText, hallName, logHtml, logParams, markNames, mapName, resName, sizeName, t, tHtml, themeTitle, tn } from './i18n';
import { onPrefs, prefs } from './prefs';
import { panelStyle } from './panels';
import type { Session } from './session';
import { REACTIONS, type ChatEntry } from '../net/protocol';
import { openSettings } from './settings';

/** Hall cards that are played on the board: on a corner, a road or a tile. */
type CardMode = 'muster' | 'drill' | 'harvest' | 'masonry' | 'blueprints' | 'turncoat' | 'ambush' | 'envoy' | 'peddler' | 'tinkerer';
const CARD_MODES: readonly string[] = ['muster', 'drill', 'harvest', 'masonry', 'blueprints', 'turncoat', 'ambush', 'envoy', 'peddler', 'tinkerer'] satisfies CardMode[];
const isCardMode = (m: unknown): m is CardMode => CARD_MODES.includes(m as string);

type Mode = null | 'road' | 'ship' | 'outpost' | 'stronghold' | 'guard' | 'promote' | 'activate' | 'palisade' | 'chase' | CardMode;
type BuildMode = Exclude<Mode, null | 'chase' | CardMode>;
type UserModal = null | 'trade' | 'windfall' | 'embargo' | 'rules' | 'halls' | 'hallPick';
type TradeTab = 'players' | 'bank';
type OverTab = 'score' | 'stats' | 'dice';

const PIP_LAYOUT: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

/** Ways to roll each total with two dice. */
const WAYS = [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1];

/** A die face; `cls` adds classes such as "red" or "mini". A span, so it may sit in a button. */
const die = (n: number, cls = '') =>
  `<span class="die${cls ? ` ${cls}` : ''}">${Array.from({ length: 9 }, (_, i) => `<span class="${PIP_LAYOUT[n].includes(i) ? 'on' : ''}"></span>`).join('')}</span>`;

/**
 * The C-shaped hall board: its size, the centre and radius of its arc, and the
 * box of each level on the arc, level 1 at the top right round to the top
 * level at the bottom right.
 */
const C_W = 196;
const C_H = 206;
const C_CX = 114;
const C_CY = 103;
const C_R = 80;
const C_SPOTS = Array.from({ length: HALL.max }, (_, i) => {
  const a = ((60 + i * 60) * Math.PI) / 180;
  return { x: Math.round(C_CX + C_R * Math.cos(a)), y: Math.round(C_CY - C_R * Math.sin(a)) };
});
/** The C's arc from the level 1 box round to this level's box. */
const cArc = (level: number) => {
  const a = C_SPOTS[0];
  const b = C_SPOTS[level - 1];
  return `M${a.x} ${a.y} A${C_R} ${C_R} 0 ${level > 4 ? 1 : 0} 0 ${b.x} ${b.y}`;
};

const icon = (r: Resource) => art(r);

/** A resource or a good, as the bank trades them. */
const tradeInfo = (x: TradeCard) => (isGood(x) ? GOOD_INFO[x] : RESOURCE_INFO[x]);
const tradeIcon = (x: TradeCard) => art(x);
const tradeName = (x: TradeCard) => (isGood(x) ? goodName(x) : resName(x));

const costChips = (kind: BuildKind) =>
  RESOURCES.filter((r) => COSTS[kind][r])
    .map((r) => `<span class="cost" style="--c:${RESOURCE_INFO[r].color}">${COSTS[kind][r]}${icon(r)}</span>`)
    .join('');

/** One side of a deal, resources then goods, as a row of little cards. */
const dealCards = (m: Partial<TradeMap>) =>
  TRADE_CARDS.filter((x) => (m[x] ?? 0) > 0)
    .map((x) => tradeCards(x, m[x]!))
    .join('');

/** One kind of card, resource or good, as a little card with a count. */
const tradeCards = (x: TradeCard, n: number) =>
  `<span class="mini-card" style="--c:${tradeInfo(x).color}" title="${tradeName(x)}">${tradeIcon(x)}<b>${n}</b></span>`;

/**
 * Seven-segment LED digits in a 12 by 20 box: each segment's outline, and where it sits across its digit
 * (0 at the left, 1 at the right), so a light can run along a number from its first digit to its last.
 */
const ledH = (y: number) => `1.4,${y} 2.4,${y - 1} 9.6,${y - 1} 10.6,${y} 9.6,${y + 1} 2.4,${y + 1}`;
const ledV = (x: number, y1: number, y2: number) => `${x},${y1} ${x + 1},${y1 + 1} ${x + 1},${y2 - 1} ${x},${y2} ${x - 1},${y2 - 1} ${x - 1},${y1 + 1}`;
const LED_SEGS: Array<[string, string, number]> = [
  ['a', ledH(1.5), 0.5],
  ['b', ledV(11, 2.1, 9.7), 0.95],
  ['c', ledV(11, 10.3, 17.9), 0.95],
  ['d', ledH(18.5), 0.5],
  ['e', ledV(1, 10.3, 17.9), 0.05],
  ['f', ledV(1, 2.1, 9.7), 0.05],
  ['g', ledH(10), 0.5],
];
const LED_DIGITS = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];

/** A number in LED digits. `over`: lit red, with a light running along it from its first digit to its last, over and over. */
function led(n: number, over: boolean, title: string): string {
  const digits = String(Math.max(0, Math.floor(n))).split('');
  const svgs = digits
    .map((ch, i) => {
      const on = LED_DIGITS[Number(ch)];
      const segs = LED_SEGS.map(([s, points, x]) => `<polygon points="${points}" class="seg${on.includes(s) ? ' on' : ''}" style="--x:${((i + x) / digits.length).toFixed(2)}"/>`).join('');
      return `<svg viewBox="0 0 12 20" aria-hidden="true">${segs}</svg>`;
    })
    .join('');
  return `<span class="led${over ? ' over' : ''}" role="img" aria-label="${n}" title="${title}">${svgs}</span>`;
}

/** Which resource tile makes which good, such as "🐑 Sheep → Cloth". */
const goodsSources = () =>
  (Object.entries(GOOD_FROM) as Array<[Resource, Good]>)
    .map(([r, g]) => `<span class="nowrap">${icon(r)} ${resName(r)} <span class="flip-rtl">→</span> ${art(g)} ${goodName(g)}</span>`)
    .join(' · ');

/** What a click on a corner does in each corner mode. */
const VERTEX_ACTIONS: Partial<Record<Exclude<Mode, null>, (vertex: number) => Action>> = {
  outpost: (vertex) => ({ type: 'buildOutpost', vertex }),
  stronghold: (vertex) => ({ type: 'buildStronghold', vertex }),
  guard: (vertex) => ({ type: 'recruitGuard', vertex }),
  promote: (vertex) => ({ type: 'promoteGuard', vertex }),
  activate: (vertex) => ({ type: 'activateGuard', vertex }),
  palisade: (vertex) => ({ type: 'buildPalisade', vertex }),
  chase: (vertex) => ({ type: 'chaseStorm', vertex }),
  muster: (vertex) => ({ type: 'playHallCard', card: 'muster', vertex }),
  drill: (vertex) => ({ type: 'playHallCard', card: 'drill', vertex }),
  harvest: (vertex) => ({ type: 'playHallCard', card: 'harvest', vertex }),
  masonry: (vertex) => ({ type: 'playHallCard', card: 'masonry', vertex }),
  blueprints: (vertex) => ({ type: 'playHallCard', card: 'blueprints', vertex }),
  ambush: (vertex) => ({ type: 'playHallCard', card: 'ambush', vertex }),
};

/** The end of "Click a glowing spot to …" for each mode. */
const MODE_TEXT: Record<Exclude<Mode, null>, string> = {
  road: 'build a road',
  ship: 'build a ship',
  outpost: 'build a settlement',
  stronghold: 'build a city',
  guard: 'recruit a knight',
  promote: 'promote a knight',
  activate: 'ready a knight',
  palisade: 'build a wall',
  chase: 'chase the Robber away',
  muster: 'recruit a free knight',
  drill: 'promote a knight for free',
  harvest: 'harvest around that city',
  masonry: 'build a free wall',
  blueprints: 'turn that settlement into a city',
  turncoat: 'win that knight over',
  ambush: 'drive that knight off',
  envoy: 'remove that road',
  peddler: 'set up the peddler there',
  tinkerer: 'pick a number to swap',
};

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** How long the fleet's attack on the island plays (sailing in, then three blows), in ms. Keep in step with style.css. */
const FLEET_RAID_MS = 2600;

/** Log lines that make a sound, by line key. */
const LOG_SOUNDS: Record<string, Sfx> = {
  roll: 'dice',
  roll7: 'storm',
  lucky: 'gold',
  gold: 'gold',
  steal: 'steal',
  play: 'card',
  windfall: 'card',
  embargo: 'card',
  exploreSea: 'explore',
  exploreGold: 'gold',
  exploreTake: 'explore',
  explore: 'explore',
  landfall: 'achieve',
  roadTake: 'achieve',
  warden: 'achieve',
  defender: 'achieve',
  raidWon: 'raid',
  raidLost: 'raid',
  raidNothing: 'raid',
  sacked: 'bad',
  razed: 'bad',
  palisadeLost: 'bad',
  hallHonor: 'achieve',
  crown: 'achieve',
  crownTake: 'achieve',
};

/** My own building makes a sound; other players' building stays quiet. */
const OWN_SOUNDS: Record<string, Sfx> = {
  road: 'build',
  ship: 'build',
  outpost: 'build',
  setupOutpost2: 'build',
  stronghold: 'build',
  guard: 'build',
  promote: 'build',
  activate: 'build',
  palisade: 'build',
  buyCard: 'card',
  bankTrade: 'trade',
  trade: 'trade',
  collects: 'coin',
  goldTake: 'coin',
  pickTake: 'coin',
  discard: 'bad',
  setupCity: 'build',
  raiseHall: 'build',
  hallDraw: 'card',
  hallPlay: 'card',
  hallGain: 'card',
  hallRally: 'card',
  hallSignal: 'card',
  hallScholar: 'card',
  hallPicks: 'card',
  hallWasted: 'card',
  lorePick: 'gold',
};

export class GameView {
  private mode: Mode = null;
  private modal: UserModal = null;
  /** Hall boxes turned over to show their red die numbers, such as "lore-3". */
  private tradeTab: TradeTab = 'players';
  private overTab: OverTab = 'score';
  private overDismissed = false;
  private discardSel = emptyRes();
  private discardGoods = emptyGoods();
  private goldSel = emptyRes();
  private windfallPicks: Resource[] = [];
  /** The first pick of a two-step hall card: Turncoat's rival guard, or Tinkerer's first tile. */
  private cardSel: number | null = null;
  /** The hall card whose choice window is open, and the dice chosen for an Omen. */
  private hallPick: HallCard | null = null;
  /** A Peddler card's gold tile, waiting for the resource it will trade 2:1. */
  private peddlerHex: number | null = null;
  private omenDice: [number, number] = [0, 0];
  /** Was the Robber mine to move at the last update? (A build picked once it is stays picked.) */
  private wasMyStorm = false;
  /** Busy Wharf: the resource I give each player, by seat. */
  private wharfGives: Array<Resource | null> = [];
  /** Trailblazer on a sea map: lay ships instead of roads. */
  private trailShips = false;
  private timerTick: number | null = null;
  private draft = {
    give: emptyDeal(),
    get: emptyDeal(),
    bankGive: null as TradeCard | null,
    bankGet: null as TradeCard | null,
    bankQty: 1,
  };
  private seenLog: number;
  private seenOffer: number | null;
  private knownCards: Map<CardType, number>;
  private alertKey = '';
  private diceAnimUntil = 0;
  private diceTimer: number | null = null;
  /** 3D rolling: the dice on the board (loaded for rooms that throw them), the throw last shown, and whether I just threw them myself. */
  private dice3d: DiceStage | null = null;
  private throwShown = 0;
  private throwPlaying = false;
  /** A hand of hall cards over the limit: the card picked to give up, by its place in the hand. */
  private dropSel: number | null = null;
  /** Lets the board catch up if a throw never reports that it has shown. */
  private throwGuard: number | null = null;
  private shook = false;
  private gone = false;
  /** 3D rolling with the dice on the board: players throw them by hand, with no Roll button. */
  private get byHand(): boolean {
    return this.g.rules.dice === 'physics' && !!this.dice3d;
  }
  private bannerTimer: number | null = null;
  private robTimer: number | null = null;
  /** Guards & Raiders: the fleet's step as last drawn, and whether it has just come home from a raid. */
  private fleetShown: number | null = null;
  /** The card-shaped descriptions of the cards in my hand. */
  private cardTips: CardTips | null = null;
  private fleetHome = false;
  /** Counts the fleet's moves, so each one throws up fresh spray. */
  private fleetMoves = 0;
  /** Until then the fleet is drawn at the island, attacking it. */
  private fleetRaidUntil = 0;
  private fleetTimer: number | null = null;
  private fleetResize: ResizeObserver | null = null;
  /** Phones: the players, log and chat slide up in a sheet. */
  private sheetOpen = false;
  /** Chat lines seen so far, and how many arrived while the sheet was closed. */
  private lastChat: ChatEntry | null = null;
  private unreadChat = 0;
  /** Five or six players on a wide screen: whether the chat pop-up is open (see chatTucked). */
  private chatOpen = false;
  private titleFlash: number | null = null;
  private readonly baseTitle = document.title;
  private readonly unsubs: Array<() => void> = [];
  private readonly camera: BoardCamera;
  private readonly el: {
    info: HTMLElement;
    dice: HTMLElement;
    topActions: HTMLElement;
    offer: HTMLElement;
    strip: HTMLElement;
    fleet: HTMLElement;
    sheetHead: HTMLElement;
    board: HTMLElement;
    banner: HTMLElement;
    rob: HTMLElement;
    prompt: HTMLElement;
    dock: HTMLElement;
    side: HTMLElement;
    modal: HTMLElement;
    toasts: HTMLElement;
    chat: HTMLElement | null;
  };

  constructor(
    private readonly root: HTMLElement,
    private readonly session: Session,
    private readonly onExit: () => void,
  ) {
    const online = !!session.online;
    root.innerHTML = `
      <div class="game">
        <main class="stage">
          <header class="topbar">
            <div class="logo">COLONIST <span>RUSH</span></div>
            <div class="top-info"></div>
            <div class="dice-slot"></div>
            <div class="top-actions"></div>
          </header>
          <div class="players-strip"></div>
          <div class="offer-slot"></div>
          <div class="board-wrap">
            <div class="board-slot"></div>
            <div class="cam-controls">
              <button type="button" data-cam="in" aria-label="+">+</button>
              <button type="button" data-cam="out" aria-label="−">−</button>
              <button type="button" data-cam="reset" aria-label="⟲">⟲</button>
            </div>
            <div class="fleet-slot"></div>
            <div class="turn-banner"></div>
            <div class="rob-alert" data-action="rob-close" hidden></div>
          </div>
          <div class="prompt"></div>
          <section class="dock"></section>
        </main>
        <div class="sheet-backdrop" data-action="sheet-close"></div>
        <aside class="sidebar">
          <div class="sheet-head"></div>
          <div class="side-dynamic"></div>
          ${
            online
              ? `<section class="panel chat"><h3><span class="chat-title"></span><button type="button" class="ghost chat-close" data-action="chat">✕</button></h3><ul class="chat-list"></ul>
                 <div class="chat-react">${REACTIONS.map((r) => `<button type="button" class="ghost" data-react="${r}">${r}</button>`).join('')}</div>
                 <form class="chat-form"><input maxlength="200" autocomplete="off" /><button type="submit"></button></form></section>`
              : ''
          }
        </aside>
        <div class="modal-root"></div>
      </div>
      <div class="toasts"></div>`;
    const q = (sel: string) => root.querySelector<HTMLElement>(sel)!;
    this.el = {
      info: q('.top-info'),
      dice: q('.dice-slot'),
      topActions: q('.top-actions'),
      offer: q('.offer-slot'),
      strip: q('.players-strip'),
      fleet: q('.fleet-slot'),
      sheetHead: q('.sheet-head'),
      board: q('.board-slot'),
      banner: q('.turn-banner'),
      rob: q('.rob-alert'),
      prompt: q('.prompt'),
      dock: q('.dock'),
      side: q('.side-dynamic'),
      modal: q('.modal-root'),
      toasts: q('.toasts'),
      chat: root.querySelector('.chat-list'),
    };
    this.camera = new BoardCamera(q('.board-wrap'));

    const g = session.game;
    this.seenLog = g.log.at(-1)?.id ?? 0;
    this.seenOffer = g.tradeOffer?.id ?? null;
    this.knownCards = this.cardCounts();
    this.alertKey = this.turnKey();
    this.lastChat = session.online?.chat().at(-1) ?? null;

    this.unsubs.push(session.subscribe(() => this.onGameChange()));
    this.unsubs.push(session.onError((m) => this.toast(errHtml(m), 'bad')));
    this.unsubs.push(
      onPrefs(() => {
        applyLang();
        this.render();
        this.renderChat();
      }),
    );
    if (session.online) {
      this.unsubs.push(
        session.online.subscribe(() => {
          this.render();
          this.renderChat();
        }),
      );
      this.unsubs.push(session.online.onReaction((seat, emoji) => this.floatReaction(seat, emoji)));
      root.querySelector('.chat-form')!.addEventListener('submit', this.onChatSubmit);
    }
    root.addEventListener('click', this.onClick);
    if (g.rules.dice === 'physics') this.loadDice3d();
    this.cardTips = new CardTips(root, (key) => this.cardTip(key));
    window.addEventListener('keydown', this.onKey);
    document.addEventListener('visibilitychange', this.onVisible);
    this.timerTick = window.setInterval(() => this.updateTimer(), 250);
    // The open sea around the map changes with the board's size (the window, a phone turned on its side).
    this.fleetResize = new ResizeObserver(() => this.placeFleet());
    this.fleetResize.observe(q('.board-wrap'));
    this.render();
    this.renderChat();
    // Joining a game that is waiting on me should still get my attention.
    if (this.alertKey) this.turnAlert();
  }

  destroy(): void {
    this.gone = true;
    for (const u of this.unsubs) u();
    this.root.removeEventListener('click', this.onClick);
    if (this.throwGuard !== null) clearTimeout(this.throwGuard);
    this.dice3d?.destroy();
    this.dice3d = null;
    this.cardTips?.destroy();
    window.removeEventListener('keydown', this.onKey);
    document.removeEventListener('visibilitychange', this.onVisible);
    if (this.timerTick !== null) clearInterval(this.timerTick);
    if (this.diceTimer !== null) clearTimeout(this.diceTimer);
    if (this.bannerTimer !== null) clearTimeout(this.bannerTimer);
    if (this.robTimer !== null) clearTimeout(this.robTimer);
    if (this.fleetTimer !== null) clearTimeout(this.fleetTimer);
    this.fleetResize?.disconnect();
    this.stopTitleFlash();
    this.camera.destroy();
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

  /** The turn waits on my move: my turn, or (Rush mode) a step of mine on someone else's turn: the Robber my knight chases, or the free roads or Informer's pick of a hall card I played. */
  private get myMove(): boolean {
    return this.g.mover === this.meId;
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
    if (err instanceof GameError) this.toast(errHtml(err.message), 'bad');
    else {
      console.error(err);
      this.toast(t('Something went wrong. Check the console for details.'), 'bad');
    }
    sound.play('bad');
  }

  private toast(html: string, kind = 'info'): void {
    showToast(this.el.toasts, html, kind);
  }

  private cardCounts(): Map<CardType, number> {
    const m = new Map<CardType, number>();
    for (const c of [...this.me.cards, ...this.me.freshCards]) m.set(c, (m.get(c) ?? 0) + 1);
    return m;
  }

  /** Which of my turns this is, or '' when the game is not waiting on me to take a turn. */
  private turnKey(): string {
    const g = this.g;
    if (g.current !== this.meId || g.phase === 'over' || g.phase === 'discard') return '';
    return g.phase === 'setup' ? `s${g.setupIndex}` : `t${g.turn}`;
  }

  /** 3D rolling: three.js only comes down for rooms that use it. Without WebGL the rolls just show as usual. */
  private loadDice3d(): void {
    import('./dice3d-view')
      .then(({ DiceStage }) => {
        if (this.gone) return;
        const stage = new DiceStage(this.root.querySelector('.board-wrap')!);
        // The player picked the dice up off the board, shook them and let go.
        stage.onThrow = (hand) => {
          this.shook = true;
          if (!this.act({ type: 'roll', hand })) {
            this.shook = false;
            stage.cancelThrow();
          }
        };
        this.dice3d = stage;
        this.render();
      })
      .catch((err) => console.warn('3D dice are not available', err));
  }

  /** The throw on the board has shown (or was given up on): the board catches up with the game. */
  private throwShownDone(): void {
    if (this.throwGuard !== null) clearTimeout(this.throwGuard);
    this.throwGuard = null;
    if (!this.throwPlaying) return;
    this.throwPlaying = false;
    if (!this.gone) this.onGameChange();
  }

  private onGameChange(): void {
    // A throw is on the board: the rest waits until the dice settle, so that they don't give the roll away.
    if (this.throwPlaying) return;
    const g = this.g;
    const th = g.lastThrow;
    if (th && this.dice3d && th.id > this.seenLog && th.id !== this.throwShown) {
      this.throwShown = th.id;
      // Rush mode waits for nobody: the game goes on while the dice roll, and taps on the board reach it.
      const rush = g.rules.rushMode;
      this.throwPlaying = !rush;
      const live = this.shook && th.roller === this.meId;
      this.shook = false;
      if (!rush) this.throwGuard = window.setTimeout(() => this.throwShownDone(), 15000);
      try {
        this.dice3d.play(th, {
          live,
          raiders: g.rules.raiders,
          sum: g.dice ? g.dice[0] + g.dice[1] : 0,
          passThrough: rush,
          onSettled: () => {
            if (!rush) this.throwShownDone();
            else if (!this.gone) this.render();
          },
        });
        if (!rush) return;
      } catch (err) {
        // The roll shows without its throw rather than not at all.
        console.error('3D dice:', err);
        this.throwPlaying = false;
      }
    }
    const myName = this.me.name;
    const sounds = new Set<Sfx>();
    for (const entry of g.log) {
      if (entry.id <= this.seenLog) continue;
      this.reactToLog(entry, myName, sounds);
    }
    this.seenLog = Math.max(this.seenLog, g.log.at(-1)?.id ?? 0);

    // Cards I just got (bought, or drawn when sharing the defence).
    const now = this.cardCounts();
    for (const [card, n] of now) {
      for (let i = this.knownCards.get(card) ?? 0; i < n; i++) {
        this.toast(tHtml('You drew {card}', { card: `${art(card)} <b>${cardName(card)}</b>` }), 'good');
      }
    }
    this.knownCards = now;

    // A new deal on the table.
    const offer = g.tradeOffer;
    if (offer && offer.id !== this.seenOffer && offer.from !== this.meId) sounds.add('offer');
    this.seenOffer = offer?.id ?? null;

    const key = this.turnKey();
    if (key && key !== this.alertKey) this.turnAlert();
    this.alertKey = key;

    for (const s of sounds) sound.play(s);

    if (!this.canBuild || (this.mode === 'chase' && g.validChaseSpots(this.meId).length === 0)) this.mode = null;
    // Rush mode: a build picked before the roll (a knight being readied, say) would hide the Robber's tiles
    // and keep the prompt on the build. When the Robber becomes mine to move, that step comes first.
    const myStorm = g.phase === 'storm' && this.myMove;
    if (myStorm && !this.wasMyStorm) this.mode = null;
    this.wasMyStorm = myStorm;
    if (isCardMode(this.mode) && (!g.mayPlayHallCard(this.meId, this.mode) || !this.me.hallCards.includes(this.mode))) this.mode = null;
    if (this.mode !== 'turncoat' && this.mode !== 'tinkerer') this.cardSel = null;
    const pick = this.hallPick;
    if (this.modal === 'hallPick' && (!pick || !this.me.hallCards.includes(pick) || !g.mayPlayHallCard(this.meId, pick))) this.modal = null;
    if (this.modal === 'halls' && !g.rules.raiders) this.modal = null;
    if (g.phase !== 'trailblazer' && !(g.phase === 'setup' && g.setupStage === 'road')) this.trailShips = false;
    if (g.phase !== 'discard') {
      this.discardSel = emptyRes();
      this.discardGoods = emptyGoods();
    }
    if (this.me.goldOwed <= 0) this.goldSel = emptyRes();
    if (this.me.hallDrop <= 0) this.dropSel = null;
    this.render();
  }

  /** Sounds and toasts for one new log line. */
  private reactToLog(e: LogEntry, myName: string, sounds: Set<Sfx>): void {
    const k = e.k ?? '';
    const p = e.p ?? {};
    const mine = e.player === this.meId;
    if ((k === 'roll' || k === 'roll7') && e.id !== this.throwShown) {
      sounds.add('dice');
      this.diceAnimUntil = Date.now() + 750;
      if (this.diceTimer !== null) clearTimeout(this.diceTimer);
      this.diceTimer = window.setTimeout(() => {
        this.diceTimer = null;
        this.render();
      }, 800);
    }
    if (k === 'win') {
      sounds.add(mine ? 'win' : 'lose');
      return;
    }
    if (k === 'raidWon' || k === 'raidLost' || k === 'raidNothing') this.fleetRaid();
    const s = LOG_SOUNDS[k] ?? (mine ? OWN_SOUNDS[k] : undefined);
    if (s) sounds.add(s);
    const involvesMe = p.victim === myName || p.other === myName;
    if (k === 'steal') {
      // Lines from before victims were named by seat only carry the name.
      const robbedMe = p.vid === undefined ? p.victim === myName : p.vid === this.meId;
      const seen = logParams(e, this.meId);
      const res = (seen.res ?? seen.good) as TradeCard | undefined;
      if (robbedMe) {
        sounds.add('steal');
        this.robbedAlert(e.player, res);
      } else if (mine) {
        const card = res ? `${tradeIcon(res)} <b>${tradeName(res)}</b>` : t('a card');
        this.toast(tHtml('You stole {card} from {name}', { card, name: `<b>${esc(String(p.victim ?? ''))}</b>` }), 'good');
      }
      return;
    }
    if (k === 'tribute') {
      if (p.vid === this.meId) sounds.add('steal');
      if (mine || p.vid === this.meId) this.toast(logHtml(e, this.meId), mine ? 'good' : 'bad');
      return;
    }
    // Hall cards that take from other players: the player and the ones they took from hear about it.
    if (k === 'broker' || k === 'informer' || k === 'feast') {
      const robbed = p.vid === this.meId || p.oid === this.meId;
      if (robbed) sounds.add('steal');
      if (mine || robbed) this.toast(logHtml(e, this.meId), mine ? 'good' : 'bad');
      return;
    }
    if (k === 'wharf') {
      if (mine || p.oid === this.meId) this.toast(logHtml(e, this.meId), 'info');
      return;
    }
    if (k === 'hallDraw' && mine) {
      const card = logParams(e, this.meId).card as HallCard | undefined;
      if (card) this.toast(tHtml('You drew {card}', { card: `${art(card)} <b>${hallCardName(card)}</b>` }), 'good');
      return;
    }

    let kind: string | null = null;
    switch (k) {
      case 'lucky':
        kind = 'lucky';
        break;
      case 'collects':
      case 'setupOutpost2':
      case 'goldTake':
      case 'goldAuto':
      case 'gold':
      case 'windfall':
      case 'embargo':
      case 'exploreTake':
      case 'exploreGold':
      case 'exploreSea':
      case 'explore':
      case 'setupCity':
      case 'pickTake':
      case 'pickAuto':
      case 'lorePick':
      case 'hallGain':
      case 'hallPicks':
      case 'hallScholar':
      case 'hallRally':
      case 'hallForge':
      case 'convoy':
        if (mine) kind = 'good';
        break;
      case 'levy':
      case 'unrest':
      case 'tinker':
        kind = mine ? 'good' : 'info';
        break;
      case 'peddler':
      case 'turncoat':
      case 'envoy':
      case 'ambush':
        kind = mine ? 'good' : p.oid === this.meId || p.fid === this.meId ? 'bad' : 'info';
        break;
      case 'hallWasted':
        if (mine) kind = 'info';
        break;
      case 'discard':
        if (mine) kind = 'bad';
        break;
      case 'trade':
        if (mine || involvesMe) kind = 'good';
        break;
      case 'hallSignal':
      case 'hallHonor':
      case 'crown':
      case 'landfall':
      case 'roadTake':
      case 'warden':
      case 'defender':
      case 'defenderTie':
        kind = mine ? 'good' : 'info';
        break;
      case 'crownTake':
        kind = mine ? 'good' : p.fid === this.meId ? 'bad' : 'info';
        break;
      case 'roadLose':
      case 'sacked':
      case 'razed':
      case 'palisadeLost':
        kind = mine ? 'bad' : 'info';
        break;
      case 'raidWon':
      case 'raidNothing':
        kind = 'good';
        break;
      case 'raidLost':
        kind = 'bad';
        break;
      case 'raidNear':
        if (Number(p.track) >= RAID.track - 2) kind = 'info';
        break;
      case 'away':
      case 'back':
      case 'timeUp':
        kind = 'info';
        break;
    }
    if (kind) this.toast(logHtml(e, this.meId), kind);
  }

  /** A big notice over the board for the player who was just robbed, showing the card they lost. */
  private robbedAlert(thiefId: number | undefined, res: TradeCard | undefined): void {
    const thief = thiefId === undefined ? null : this.g.players[thiefId];
    const who = thief ? `<b>${esc(thief.name)}</b>` : t('Someone');
    const card = res
      ? `<div class="rob-card" style="--c:${tradeInfo(res).color}"><span class="icon">${tradeIcon(res)}</span><span class="label">${tradeName(res)}</span></div>`
      : `<div class="rob-card unknown"><span class="icon">${art('hand')}</span></div>`;
    const el = this.el.rob;
    el.style.setProperty('--pc', thief?.color ?? '#e05a5a');
    el.innerHTML = `${card}<div class="rob-text"><span class="rob-title">${art('thief')} ${tHtml('{name} robbed you!', { name: who })}</span>
      <small>${res ? tHtml('You lost {card}', { card: `${tradeIcon(res)} ${tradeName(res)}` }) : t('You lost a card')}</small></div>`;
    el.hidden = false;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    buzz([90, 50, 90]);
    if (this.robTimer !== null) clearTimeout(this.robTimer);
    this.robTimer = window.setTimeout(() => this.hideRobbed(), 3600);
  }

  private hideRobbed(): void {
    if (this.robTimer !== null) clearTimeout(this.robTimer);
    this.robTimer = null;
    this.el.rob.classList.remove('show');
    this.el.rob.hidden = true;
  }

  /** Chime, a banner, and when the tab is in the background a title flash and a notification. */
  private turnAlert(): void {
    if (!prefs().alerts) return;
    sound.play('turn');
    const g = this.g;
    const text = g.phase === 'setup' ? t('Your turn to settle!') : t('Your turn!');
    this.el.banner.innerHTML = `<span>${text}</span>`;
    this.el.banner.classList.remove('show');
    void this.el.banner.offsetWidth;
    this.el.banner.classList.add('show');
    if (this.bannerTimer !== null) clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => this.el.banner.classList.remove('show'), 1800);
    buzz([120, 60, 120]);
    if (document.hidden) {
      this.startTitleFlash(this.el.banner.textContent ?? '');
      if ('Notification' in window && Notification.permission === 'granted') {
        try {
          const n = new Notification('Colonist Rush', { body: this.el.banner.textContent ?? '', tag: 'colonist-rush-turn', icon: '/favicon.svg' });
          n.onclick = () => {
            window.focus();
            n.close();
          };
        } catch {
          // some browsers only allow notifications from a service worker
        }
      }
    }
  }

  private startTitleFlash(text: string): void {
    this.stopTitleFlash();
    let on = false;
    this.titleFlash = window.setInterval(() => {
      on = !on;
      document.title = on ? `🔔 ${text}` : this.baseTitle;
    }, 900);
  }

  private stopTitleFlash(): void {
    if (this.titleFlash !== null) clearInterval(this.titleFlash);
    this.titleFlash = null;
    document.title = this.baseTitle;
  }

  private onVisible = (): void => {
    if (!document.hidden) this.stopTitleFlash();
  };

  private onKey = (e: KeyboardEvent): void => {
    if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select')) return;
    if (document.querySelector('.settings-overlay, .editor-overlay')) return;
    const g = this.g;
    if (e.key === 'Escape') {
      this.mode = null;
      this.modal = null;
      this.setSheet(false);
    } else if ((e.key === ' ' || e.key === 'r') && this.myTurn && g.phase === 'roll' && !this.byHand && !this.modal) {
      e.preventDefault();
      this.act({ type: 'roll' });
    } else if (e.key === 'e' && this.myTurn && this.myMove && (g.phase === 'main' || g.phase === 'trailblazer') && !this.modal && !this.othersPicking().length) {
      this.act({ type: 'endTurn' });
    } else if (e.key === '+' || e.key === '=') this.camera.zoomBy(1.25);
    else if (e.key === '-' || e.key === '_') this.camera.zoomBy(0.8);
    else if (e.key === '0') this.camera.reset();
    else return;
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
    const react = attr('[data-react]', 'data-react');
    if (react !== null) {
      this.session.online?.sendReaction(react);
      return;
    }
    const cam = attr('[data-cam]', 'data-cam');
    if (cam !== null) {
      if (cam === 'in') this.camera.zoomBy(1.3);
      else if (cam === 'out') this.camera.zoomBy(1 / 1.3);
      else this.camera.reset();
      return;
    }
    const v = attr('[data-vertex]', 'data-vertex');
    const e = attr('[data-edge]', 'data-edge');
    const h = attr('[data-hex]', 'data-hex');
    const action = attr('[data-action]', 'data-action');
    if (v !== null) this.clickVertex(+v);
    else if (e !== null) this.clickEdge(+e);
    else if (h !== null) this.clickHex(+h);
    else if (action !== null) {
      if (target.closest('button')) sound.play('click');
      this.doAction(action, attr('[data-action]', 'data-arg') ?? '');
    } else return;
    this.render();
  };

  private clickVertex(v: number): void {
    const g = this.g;
    if (this.myTurn && g.phase === 'setup' && g.setupStage === 'outpost') {
      this.act({ type: 'placeSetupOutpost', vertex: v });
      return;
    }
    if (this.mode === 'turncoat') {
      this.pickTurncoat(v);
      return;
    }
    const make = this.mode ? VERTEX_ACTIONS[this.mode] : undefined;
    if (!make) return;
    // Keep guard modes on so several guards can be readied in a row.
    const sticky = this.mode === 'activate' || this.mode === 'promote';
    if (!sticky) this.mode = null;
    this.act(make(v));
  }

  /** Turncoat: first the rival guard, then (when a corner fits) where the guard that joins me stands. */
  private pickTurncoat(v: number): void {
    const foe = this.cardSel;
    const spots = foe === null ? [] : this.g.turncoatSpots(this.meId, foe);
    if (foe !== null && v === foe && !spots.includes(v)) {
      this.cardSel = null;
      return;
    }
    if (foe === null && this.g.turncoatSpots(this.meId, v).length > 0) {
      this.cardSel = v;
      return;
    }
    this.mode = null;
    this.cardSel = null;
    this.act(foe === null ? { type: 'playHallCard', card: 'turncoat', vertex: v } : { type: 'playHallCard', card: 'turncoat', vertex: foe, params: { vertex2: v } });
  }

  private clickEdge(e: number): void {
    const g = this.g;
    if (this.myTurn && g.phase === 'setup' && g.setupStage === 'road') this.act({ type: this.trailKind() === 'ship' ? 'placeSetupShip' : 'placeSetupRoad', edge: e });
    else if (this.myMove && g.phase === 'trailblazer') this.act({ type: this.trailKind() === 'ship' ? 'buildShip' : 'buildRoad', edge: e });
    else if (this.mode === 'road' || this.mode === 'ship') {
      const type = this.mode === 'ship' ? 'buildShip' : 'buildRoad';
      this.mode = null;
      this.act({ type, edge: e });
    } else if (this.mode === 'envoy') {
      this.mode = null;
      this.act({ type: 'playHallCard', card: 'envoy', params: { edge: e } });
    }
  }

  /** What a Trailblazer card lays next: ships only when chosen, or when no road fits. */
  /** Road or ship: the choice offered when both fit (free roads from a card, or setup on a sea map). */
  private edgeKindPick(): string {
    const g = this.g;
    if (g.validRoadSpots(this.meId).length === 0 || g.validShipSpots(this.meId).length === 0) return '';
    const kind = this.trailKind();
    return ` <span class="seg inline"><button data-action="trail" data-arg="road" class="${kind === 'road' ? 'sel' : ''}">${art('road')} ${t('Road')}</button><button data-action="trail" data-arg="ship" class="${kind === 'ship' ? 'sel' : ''}">${art('ship')} ${t('Ship')}</button></span>`;
  }

  private trailKind(): 'road' | 'ship' {
    const g = this.g;
    if (!g.board.seafaring || g.validShipSpots(this.meId).length === 0) return 'road';
    if (g.validRoadSpots(this.meId).length === 0) return 'ship';
    return this.trailShips ? 'ship' : 'road';
  }

  /** What the peddler's owner trades 2:1, for its badge: " · Grain 2:1" (nothing on a desert). */
  private peddlerDeal(): string {
    const r = this.g.peddlerRes();
    return r ? ` · ${art(r)} ${resName(r)} 2:1` : '';
  }

  private clickHex(h: number): void {
    if (this.mode === 'peddler') {
      this.mode = null;
      // Gold is no resource: the player picks the one the peddler trades 2:1 there.
      if (this.g.board.hexes[h].terrain === 'gold') {
        this.peddlerHex = h;
        this.hallPick = 'peddler';
        this.modal = 'hallPick';
      } else this.act({ type: 'playHallCard', card: 'peddler', params: { hexes: [h] } });
    } else if (this.mode === 'tinkerer') {
      // Two tiles: the first stays marked until the second is picked (a second click on it takes it back).
      const first = this.cardSel;
      if (first === null) this.cardSel = h;
      else if (first === h) this.cardSel = null;
      else {
        this.mode = null;
        this.cardSel = null;
        this.act({ type: 'playHallCard', card: 'tinkerer', params: { hexes: [first, h] } });
      }
    } else if (this.myMove && this.g.phase === 'storm') this.act({ type: 'moveStorm', hex: h });
  }

  private doAction(action: string, arg: string): void {
    const g = this.g;
    const res = arg as Resource;
    const online = this.session.online;
    const d = this.draft;
    switch (action) {
      case 'sheet':
        this.setSheet(!this.sheetOpen);
        break;
      case 'chat':
        this.setChatOpen(!this.chatOpen);
        break;
      case 'sheet-close':
        this.setSheet(false);
        break;
      case 'rob-close':
        this.hideRobbed();
        break;
      case 'roll':
        this.act({ type: 'roll' });
        break;
      case 'end':
        this.mode = null;
        this.act({ type: 'endTurn' });
        break;
      case 'end-free-roads':
        this.act({ type: 'endFreeRoads' });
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
      case 'halls':
        this.modal = this.modal === 'halls' ? null : 'halls';
        break;
      case 'raise-hall':
        this.act({ type: 'raiseHall', hall: arg as Hall });
        break;
      case 'play-hall': {
        const card = arg as HallCard;
        const info = HALL_CARD_INFO[card];
        const useful = g.hallCardUseful(this.meId, card);
        if (useful && info.target && isCardMode(card)) {
          this.modal = null;
          this.cardSel = null;
          this.mode = this.mode === card ? null : card;
          break;
        }
        if (useful && info.pick) {
          this.mode = null;
          this.hallPick = card;
          this.omenDice = [0, 0];
          this.wharfGives = [];
          this.modal = 'hallPick';
          break;
        }
        // A card that does nothing now can still be played, to make room in a full hand.
        if (!useful && !confirm(t('{card} does nothing right now. Play it anyway to free a slot?', { card: hallCardName(card) }))) break;
        this.act({ type: 'playHallCard', card });
        break;
      }
      case 'hall-pick': {
        const card = this.hallPick;
        if (!card) break;
        const params: HallParams = {};
        if (card === 'peddler') {
          if (this.peddlerHex === null) break;
          params.hexes = [this.peddlerHex];
          params.res = arg as Resource;
        }
        switch (HALL_CARD_INFO[card].pick) {
          case 'player':
            params.player = +arg;
            break;
          case 'resource':
            params.res = arg as Resource;
            break;
          case 'good':
            params.good = arg as Good;
            break;
          case 'trade':
            params.trade = arg as TradeCard;
            break;
          case 'hall':
            params.hall = arg as Hall;
            break;
        }
        if (this.act({ type: 'playHallCard', card, params })) this.modal = null;
        break;
      }
      case 'wharf-give': {
        const [who, r] = arg.split(':');
        this.wharfGives[+who] = this.wharfGives[+who] === r ? null : (r as Resource);
        break;
      }
      case 'wharf-confirm': {
        const gives = g.players.map((p) => (p.id === this.meId ? null : (this.wharfGives[p.id] ?? null)));
        if (gives.some((r) => r) && this.act({ type: 'playHallCard', card: 'wharf', params: { gives } })) this.modal = null;
        break;
      }
      case 'omen-die': {
        const [i, n] = arg.split(':').map(Number);
        this.omenDice[i] = n;
        break;
      }
      case 'omen-confirm': {
        const [a, b] = this.omenDice;
        if (a && b && this.act({ type: 'playHallCard', card: 'omen', params: { dice: [a, b] } })) this.modal = null;
        break;
      }
      case 'settings':
        openSettings({ profile: false });
        break;
      case 'trail':
        this.trailShips = arg === 'ship';
        break;
      case 'speed':
        this.session.speed?.cycle();
        break;
      case 'new-game':
        if (g.phase === 'over' || confirm(t('Abandon this game and start a new one?'))) this.onExit();
        break;
      case 'leave':
        if (g.phase === 'over' || confirm(t('Leave this game? A bot will play your seat.'))) online?.leave();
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
      case 'over-tab':
        this.overTab = arg as OverTab;
        break;
      case 'discard-inc':
        if (this.discardSel[res] < this.me.hand[res] && this.discardPicked() < g.pendingDiscard[this.meId]) this.discardSel[res]++;
        break;
      case 'discard-dec':
        if (this.discardSel[res] > 0) this.discardSel[res]--;
        break;
      case 'discard-good-inc': {
        const x = arg as Good;
        if (this.discardGoods[x] < this.me.goods[x] && this.discardPicked() < g.pendingDiscard[this.meId]) this.discardGoods[x]++;
        break;
      }
      case 'discard-good-dec': {
        const x = arg as Good;
        if (this.discardGoods[x] > 0) this.discardGoods[x]--;
        break;
      }
      case 'discard-confirm':
        this.act({ type: 'discard', resources: { ...this.discardSel }, goods: { ...this.discardGoods } });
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
      case 'informer-take':
        this.act({ type: 'takeInformerCard', card: arg as HallCard });
        break;
      case 'hall-drop-pick':
        this.dropSel = Number(arg);
        break;
      case 'hall-drop-confirm': {
        const card = this.dropSel === null ? undefined : this.me.hallCards[this.dropSel];
        this.dropSel = null;
        if (card) this.act({ type: 'dropHallCard', card });
        break;
      }
      case 'trade-open':
        d.bankGive = null;
        d.bankGet = null;
        d.bankQty = 1;
        this.tradeTab = arg === 'bank' ? 'bank' : arg === 'players' ? 'players' : this.tradeTab;
        this.modal = 'trade';
        break;
      case 'trade-tab':
        this.tradeTab = arg as TradeTab;
        break;
      case 'trade-step': {
        const [side, dir, r] = arg.split(':') as ['give' | 'get', '+' | '-', TradeCard];
        const map = d[side];
        const other = d[side === 'give' ? 'get' : 'give'];
        if (dir === '+') {
          const cap = side === 'give' ? (isGood(r) ? this.me.goods[r] : this.me.hand[r]) : 19;
          if (map[r] < cap) {
            map[r]++;
            other[r] = 0;
          }
        } else if (map[r] > 0) map[r]--;
        break;
      }
      case 'trade-clear':
        d.give = emptyDeal();
        d.get = emptyDeal();
        break;
      case 'bank-give':
        d.bankGive = arg as TradeCard;
        d.bankQty = 1;
        if (d.bankGet === arg) d.bankGet = null;
        break;
      case 'bank-get':
        d.bankGet = arg as TradeCard;
        d.bankQty = Math.min(d.bankQty, Math.max(1, this.bankMax()));
        break;
      case 'bank-qty':
        d.bankQty = Math.max(1, Math.min(this.bankMax(), d.bankQty + (arg === '+' ? 1 : -1)));
        break;
      case 'bank-confirm': {
        const { bankGive, bankGet } = d;
        if (!bankGive || !bankGet) break;
        const n = Math.min(d.bankQty, this.bankMax());
        for (let i = 0; i < n; i++) if (!this.act({ type: 'bankTrade', give: bankGive, get: bankGet })) break;
        d.bankQty = 1;
        break;
      }
      case 'offer':
        if (dealCount(d.give) === 0 || dealCount(d.get) === 0) this.toast(t('Pick what you give and what you want.'), 'bad');
        else this.act({ type: 'offerTrade', give: { ...d.give }, get: { ...d.get } });
        break;
      case 'confirm-trade':
        if (this.act({ type: 'confirmTrade', with: +arg })) {
          d.give = emptyDeal();
          d.get = emptyDeal();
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

  /** The most cards the bank will hand me in one go for the chosen trade. */
  private bankMax(): number {
    const { bankGive, bankGet } = this.draft;
    if (!bankGive || !bankGet) return 0;
    const have = isGood(bankGive) ? this.me.goods[bankGive] : this.me.hand[bankGive];
    // Goods have no stock in the bank: they come from cities, and any number can be handed out.
    const stock = isGood(bankGet) ? Infinity : this.g.bank[bankGet];
    return Math.min(Math.floor(have / this.g.tradeRatio(this.meId, bankGive)), stock);
  }

  private modeSpots(mode: Exclude<Mode, null>): number[] {
    const g = this.g;
    const me = this.meId;
    switch (mode) {
      case 'road':
        return g.validRoadSpots(me);
      case 'ship':
        return g.validShipSpots(me);
      case 'outpost':
        return g.validOutpostSpots(me);
      case 'stronghold':
        return g.validStrongholdSpots(me);
      case 'guard':
        return g.validGuardSpots(me);
      case 'promote':
        return g.validPromoteSpots(me);
      case 'activate':
        return g.validActivateSpots(me);
      case 'palisade':
        return g.validPalisadeSpots(me);
      case 'chase':
        return g.validChaseSpots(me);
      case 'muster':
      case 'drill':
      case 'harvest':
      case 'masonry':
      case 'blueprints':
      case 'ambush':
      case 'envoy':
      case 'peddler':
      case 'tinkerer':
        return g.hallCardSpots(me, mode);
      case 'turncoat':
        return this.cardSel === null ? g.hallCardSpots(me, mode) : g.turncoatSpots(me, this.cardSel);
    }
  }

  private buildHighlight(): Highlight {
    const mode = this.mode;
    if (!this.canBuild || !mode) return { kind: 'none' };
    const ids = this.modeSpots(mode);
    const sel = this.cardSel === null ? [] : [this.cardSel];
    if (mode === 'road' || mode === 'ship') return { kind: mode === 'road' ? 'roads' : 'ships', ids };
    if (mode === 'envoy') return { kind: 'roads', ids };
    if (mode === 'peddler' || mode === 'tinkerer') return { kind: 'hexes', ids, sel };
    if (mode === 'outpost') return { kind: 'outposts', ids };
    if (mode === 'stronghold' || mode === 'palisade' || mode === 'harvest' || mode === 'masonry' || mode === 'blueprints') return { kind: 'strongholds', ids };
    return { kind: 'corners', ids, sel };
  }

  private highlight(): Highlight {
    const g = this.g;
    const me = this.meId;
    if (!this.myMove || this.rushPick) return this.buildHighlight();
    switch (g.phase) {
      case 'setup':
        if (g.setupStage !== 'outpost') return this.trailKind() === 'ship' ? { kind: 'ships', ids: g.validShipSpots(me) } : { kind: 'roads', ids: g.validRoadSpots(me) };
        // The second placement of Guards & Raiders is a city.
        return { kind: g.setupIndex >= g.players.length && g.isCitySetup() ? 'strongholds' : 'outposts', ids: g.validOutpostSpots(me) };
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

  private modePrompt(): string {
    let what = MODE_TEXT[this.mode!];
    // The second pick of a two-step card.
    if (this.cardSel !== null && this.mode === 'turncoat') what = 'place the knight that joins you';
    if (this.cardSel !== null && this.mode === 'tinkerer') what = 'pick the number to swap it with';
    const card = isCardMode(this.mode) ? `${art(this.mode)} <b>${hallCardName(this.mode)}</b>: ` : '';
    return `${card}${tHtml('Click a glowing spot to {what}.', { what: t(what) })} ${t('<kbd>Esc</kbd> cancels.')}`;
  }

  /** When a hall card can be played: on my turn after the roll (an Alchemist before it); in Rush mode at any moment, once the step under way is over (an Omen before a roll). */
  private hallWhen(card: HallCard): string {
    const rush = this.g.rules.rushMode;
    if (HALL_CARD_INFO[card].beforeRoll) return rush ? t('(play before a roll)') : t('(play on your turn, before the roll)');
    return rush ? t('(play once the step under way is over)') : t('(play on your turn, after the roll)');
  }

  /** Rush mode: a build picked on my own turn before the roll (or while the Robber moves) shows its spots. */
  private get rushPick(): boolean {
    const p = this.g.phase;
    return !!this.mode && this.canBuild && this.myTurn && p !== 'main' && p !== 'trailblazer';
  }

  /** The other players still choosing (resources the turn paid them, a hall card to give up): the turn cannot end before they have. */
  private othersPicking(): string[] {
    return this.g.players.filter((p) => p.id !== this.meId && (p.goldOwed > 0 || p.hallDrop > 0)).map((p) => p.name);
  }

  private prompt(): string {
    const g = this.g;
    // Whose move it is: the current player, or a knight's owner chasing the Robber on their turn.
    const name = g.players[g.mover].name;
    if (g.phase === 'over') return t('{name} wins the island!', { name: g.players[g.winner!].name });
    if (g.phase === 'discard') {
      const need = g.pendingDiscard[this.meId];
      if (need > 0 && g.discardFor === 'unrest') return tn('Unrest! Discard {n} card.', 'Unrest! Discard {n} cards.', need);
      if (need > 0) return tn('Rolled 7! Discard {n} card.', 'Rolled 7! Discard {n} cards.', need);
      const waiting = g.players.filter((p) => g.pendingDiscard[p.id] > 0).map((p) => p.name);
      return t('Waiting for {names} to discard…', { names: waiting.join(', ') });
    }
    if (!this.myMove) {
      if (this.mode) return `${art('rush')} ${this.modePrompt()}`;
      const doing: Record<string, string> = {
        setup: '{name} is choosing a spot…',
        roll: '{name} is about to roll…',
        storm: g.board.seafaring ? '{name} is moving the Robber or the Sea Robber…' : '{name} is moving the Robber…',
        steal: '{name} is picking a victim…',
        informer: '{name} is choosing which hall card to take…',
        main: '{name} is taking their turn…',
        trailblazer: '{name} is placing free roads…',
      };
      const rush = this.canBuild ? ` <small class="rush-note">${art('rush')} ${t('Rush: build, buy, trade and play cards any time.')}</small>` : '';
      return `<span class="dot" style="background:${g.players[g.mover].color}"></span>${t(doing[g.phase] ?? '{name}', { name })}${rush}`;
    }
    const picking = this.othersPicking();
    if (picking.length && g.phase === 'main') return t('Waiting for {names} to finish choosing: you can end your turn once they have.', { names: picking.join(', ') });
    if (this.rushPick) return `${art('rush')} ${this.modePrompt()}`;
    switch (g.phase) {
      case 'setup': {
        const second = g.setupIndex >= g.players.length;
        // Themed maps speak of home islands only when there is land to settle later.
        const home = g.board.map === 'weekly' ? g.board.hexes.some((h) => h.kind === 'land' && !h.home) : g.board.map !== 'heartland' && g.board.map !== 'classic';
        if (g.setupStage === 'road') {
          const city = second && g.isCitySetup();
          // Sea maps: a building on the coast may take a ship instead.
          if (g.validShipSpots(this.meId).length > 0) return (city ? t('Now place a road or a ship touching that city.') : t('Now place a road or a ship touching that settlement.')) + this.edgeKindPick();
          return city ? t('Now place a road touching that city.') : t('Now place a road touching that settlement.');
        }
        if (second && g.isCitySetup()) return home ? t('Place your city on a home island (it pays out right away).') : t('Place your city (it pays out right away).');
        if (second) return home ? t('Place your second settlement on a home island (it pays out right away).') : t('Place your second settlement (it pays out right away).');
        return home ? t('Place your first settlement on a home island.') : t('Place your first settlement.');
      }
      case 'roll':
        // 3D rolling: only the player's own hand throws.
        return this.byHand ? t('Your turn: grab the dice on the board, shake them and let go to throw') : `${t('Your turn: roll the dice')} <kbd>Space</kbd>`;
      case 'storm': {
        if (g.chasing) return t('Your knight chases the Robber: pick a new land tile for it.');
        if (g.sweep) return `${art('stormcaller')} <b>${hallCardName('stormcaller')}</b>: ${t('move the Robber, then take 1 card at random from everyone beside it.')}`;
        const sea = g.maelstromSpots().length > 0;
        // One span keeps the sentence and its drawing together in the prompt's flex row.
        const base = sea
          ? `<span>${tHtml('Move the Robber: click a land tile to block it, or a sea tile to send the {icon} Sea Robber there.', { icon: art('maelstrom') })}</span>`
          : t('Move the Robber: click a land tile to block it.');
        const gentle = g.robberSparesAll
          ? ` <small>${t('Until the raiders first attack, the Robber spares everyone.')}</small>`
          : g.niceRobber
            ? ` <small>${t('Nice Robber: players with {n} VP or less are sheltered.', { n: GENTLE_STORM_VP })}</small>`
            : '';
        return base + gentle;
      }
      case 'steal':
        return t('Choose who to rob.');
      case 'informer':
        return t('Informer: take one of their hall cards.');
      case 'trailblazer': {
        const n = g.freeRoads;
        // In Guards & Raiders the free roads come from a hall card: Surveyors, or an Envoy that took back one of my roads.
        const by = g.freeRoadsBy;
        const card = by === 'envoy' || by === 'scholar' ? hallCardName(by) : g.rules.raiders ? hallCardName('scholar') : cardName('trailblazer');
        if (!g.board.seafaring) return tn('{card}: place {n} free road.', '{card}: place {n} free roads.', n, { card });
        const pick = this.edgeKindPick();
        return tn('{card}: place {n} free road or ship.', '{card}: place {n} free roads or ships.', n, { card }) + pick;
      }
      case 'main':
        return this.mode ? this.modePrompt() : `${t('Build, trade, or end your turn')} <kbd>E</kbd>`;
      default:
        return '';
    }
  }

  private render(): void {
    if (this.throwPlaying) return;
    const g = this.g;
    // 3D rolling: the dice wait on the board for the roll of the player whose turn it is, on their board only.
    this.dice3d?.setWaiting(g.phase === 'roll', this.myTurn, g.rules.raiders);
    const look = prefs().view3d ? LOOK_3D : LOOK_FLAT;
    this.camera.setBox(boardBox(g, look));
    setHtml(this.el.info, this.renderInfo());
    setHtml(this.el.dice, this.renderDice());
    setHtml(this.el.topActions, this.renderTopActions());
    setHtml(this.el.offer, this.renderIncomingOffer());
    // Updated in place (like the side panel below), so the red light around my card count runs on smoothly.
    morphHtml(this.el.strip, this.renderStrip());
    // Guards & Raiders: the raider fleet in the open sea beside the map, updated in place so the ship sails from tile to tile.
    this.placeFleet();
    morphHtml(this.el.fleet, g.rules.raiders ? this.renderFleet() : '');
    setHtml(this.el.sheetHead, this.renderSheetHead());
    setHtml(this.el.board, renderBoard(g, this.highlight(), look, this.camera.viewBox()));
    this.camera.apply();
    setHtml(this.el.prompt, this.prompt());
    setHtml(this.el.dock, this.renderDock());
    this.cardTips?.refresh();
    const log = this.el.side.querySelector('.log-list');
    const atBottom = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    morphHtml(this.el.side, `${this.renderPlayers()}${this.renderBank()}${this.renderLog()}`);
    const newLog = this.el.side.querySelector('.log-list');
    if (newLog && atBottom) newLog.scrollTop = newLog.scrollHeight;
    // Updated in place, so a window does not flash or lose its scroll each time it changes.
    morphHtml(this.el.modal, this.renderModal());
    const tucked = this.chatTucked;
    const game = this.root.querySelector('.game');
    game?.classList.toggle('chat-tucked', tucked);
    game?.classList.toggle('chat-open', tucked && this.chatOpen);
    this.root.querySelector('.chat-title')?.replaceChildren(t('Chat'));
    this.root.querySelector('.chat-close')?.setAttribute('aria-label', t('Close'));
    const chatInput = this.root.querySelector<HTMLInputElement>('.chat-form input');
    if (chatInput) chatInput.placeholder = t('Say something…');
    this.root.querySelector('.chat-form button')?.replaceChildren(t('Send'));
    this.updateTimer();
  }

  /** A reaction floats up from the player's box in the side panel, or from their chip on the strip when that is what shows. */
  private floatReaction(seat: number, emoji: string): void {
    if (this.gone || !(REACTIONS as readonly string[]).includes(emoji)) return;
    const spots = [
      this.el.side.querySelectorAll<HTMLElement>('.player')[seat],
      this.el.strip.querySelectorAll<HTMLElement>('.strip-player')[seat],
    ];
    const box = spots
      .map((el) => el?.getBoundingClientRect())
      .find((r) => r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth);
    const x = box ? box.left + box.width / 2 : window.innerWidth / 2;
    const y = box ? box.top + Math.min(box.height / 2, 24) : window.innerHeight / 2;
    const el = document.createElement('span');
    el.className = 'reaction-float';
    el.textContent = emoji;
    // A little sideways drift, so a few at once don't sit on top of each other.
    el.style.cssText = `left:${x}px;top:${y}px;--drift:${Math.round(Math.random() * 40 - 20)}px`;
    const name = this.g.players[seat]?.name;
    if (name) el.title = name;
    this.root.appendChild(el);
    el.addEventListener('animationend', () => el.remove());
    window.setTimeout(() => el.remove(), 3000);
  }

  private renderChat(): void {
    const online = this.session.online;
    if (!online || !this.el.chat) return;
    const list = online.chat();
    const at = this.lastChat ? list.indexOf(this.lastChat) : -1;
    // A reconnect replaces the whole list; only lines after the last one seen are new.
    const fresh = at >= 0 ? list.slice(at + 1) : this.lastChat ? [] : list;
    this.lastChat = list.at(-1) ?? null;
    // Lines that come while the chat is out of sight are counted and shown as toasts.
    const phoneHidden = !this.sheetOpen && isPhone();
    if (phoneHidden || (this.chatTucked && !this.chatOpen)) {
      const myName = this.me.name;
      let added = 0;
      for (const c of fresh) {
        if (c.name === myName) continue;
        added++;
        this.toast(`${art('chat')} <b>${esc(c.name)}</b>: ${esc(c.text)}`, 'info');
      }
      this.unreadChat += added;
      if (phoneHidden) setHtml(this.el.topActions, this.renderTopActions());
      else if (added) {
        const toggle = this.root.querySelector('.log .chat-toggle');
        if (toggle) toggle.outerHTML = this.chatToggle();
      }
    }
    this.el.chat.innerHTML = list
      .map((c) => `<li><span class="dot" style="background:${esc(c.color)}"></span><b>${esc(c.name)}</b> ${esc(c.text)}</li>`)
      .join('');
    this.el.chat.scrollTop = this.el.chat.scrollHeight;
  }

  private mapLabel(): string {
    const g = this.g;
    if (g.board.map === 'custom') {
      // Online games leave the drawing out of the game state; the room still has its name.
      const name = g.rules.customMap?.name ?? this.session.online?.room().options.customMap?.name ?? t('Custom map');
      return `${art('pencil')} ${esc(name)}`;
    }
    if (g.board.map === 'weekly' && g.board.theme) return `${mapName('weekly')}: ${themeTitle(g.board.theme)} · ${sizeName(g.board.size)}`;
    return `${mapName(g.board.map)} · ${sizeName(g.board.size)}`;
  }

  private renderInfo(): string {
    const g = this.g;
    const turn = g.phase === 'setup' ? t('Settling the island') : t('Turn {n}', { n: g.turn });
    return `
      <div class="turn">${turn}<span class="turn-goal"> · ${t('First to {n} VP', { n: g.targetVp })}</span></div>
      <span class="map-chip">${this.mapLabel()}</span>
      ${g.rules.rushMode ? `<span class="map-chip rush" title="${t('Rush mode: dice roll by themselves; everyone builds, trades and plays cards any time')}">${art('rush')}<span class="chip-text"> ${t('Rush')}</span></span>` : ''}
      ${g.phase === 'discard' ? '' : `<span class="turn-timer" hidden>${art('timer')} <span class="tt-left"></span></span>`}`;
  }

  /**
   * Guards & Raiders: the raider fleet sailing a row of sea tiles toward the island, with the raid's
   * strength against the island's defense. placeFleet puts it beside the map. The ship's element stays
   * from one redraw to the next (morphHtml), so a new step makes it sail there.
   */
  private renderFleet(): string {
    const g = this.g;
    const raiding = Date.now() < this.fleetRaidUntil;
    // During a raid the ship is at the island, one step past the last tile.
    const step = raiding ? RAID.track : g.raidTrack;
    if (this.fleetShown !== null && step !== this.fleetShown) {
      // Back from a raid the ship turns up in the open sea again; any other change is a move, which throws up spray.
      this.fleetHome = this.fleetShown === RAID.track && !raiding;
      if (!this.fleetHome) this.fleetMoves++;
    }
    this.fleetShown = step;
    const warn = prefs().warnings;
    const near = warn && step >= RAID.track - 2;
    const tiles = Array.from({ length: RAID.track }, (_, i) => {
      // The fleet sets out from open sea before the first tile, so after n steps it is on tile n (and on the island at the last).
      if (i === 0) return '<span class="fleet-tile fleet-start"></span>';
      const cls = `${i < step ? ' passed' : ''}${warn && i >= RAID.track - 2 ? ' late' : ''}`;
      return `<span class="fleet-tile${cls}"></span>`;
    }).join('');
    const left = RAID.track - step;
    const where = raiding ? t('The raiders attack!') : tn('The raiders attack in {n} step.', 'The raiders attack in {n} steps.', left, { n: left });
    const wake = this.fleetMoves && !this.fleetHome ? `<span class="fleet-wake" data-key="w${this.fleetMoves}"></span>` : '';
    const ship = `<span class="fleet-ship${near ? ' near' : ''}${this.fleetHome ? ' home' : ''}" style="--step:${step}">${wake}<span class="fleet-hull">${art('raiders')}</span></span>`;
    const strength = g.raidStrength();
    const defense = g.players.reduce((s, p) => s + g.defenseOf(p.id), 0);
    const title = t('Raiders: when the fleet reaches the island it attacks. Strength: one per city. Defense: the ranks of all ready knights.');
    // The pill: which sea tile the fleet is on, over the cities it would attack against the guards' defense.
    const at = Math.min(step, RAID.track);
    return `<div class="fleet${raiding ? ' raiding' : ''}">
      <div class="fleet-track" title="${where}">${tiles}<span class="fleet-isle">${art('island')}</span>${ship}</div>
      <div class="fleet-vs ${defense >= strength ? 'safe' : 'danger'}" title="${where} ${title}">
        <div class="fleet-step${near ? ' near' : ''}" aria-label="${t('The raider fleet is on tile {n} of {max}', { n: at, max: RAID.track })}">${art('raiders')}<b>${at}</b><small>/${RAID.track}</small></div>
        <div class="fleet-sides"><span title="${t('Cities')}">${art('stronghold')} ${strength}</span><small>${t('vs')}</small><span title="${t('Defense')}">${art('guard')} ${defense}</span></div>
      </div>
    </div>`;
  }

  /**
   * Puts the fleet in the open sea around the map, beside it or above it, wherever its tiles come out
   * biggest; floating over the top of the map when there is no room around it (see fitFleet).
   */
  private placeFleet(): void {
    const slot = this.el.fleet;
    const wrap = slot.parentElement!;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (!this.g.rules.raiders || !w || !h) {
      delete slot.dataset.place;
      delete slot.dataset.dir;
      return;
    }
    // Where the fitted map leaves open sea (the board's SVG fits its view box in the middle).
    const box = boardBox(this.g, prefs().view3d ? LOOK_3D : LOOK_FLAT);
    const scale = Math.min(w / box.w, h / box.h);
    const { place, dir, cell, room } = fitFleet(w, h, (w - box.w * scale) / 2, (h - box.h * scale) / 2, RAID.track);
    const cellPx = `${cell}px`;
    const roomPx = `${Math.floor(room)}px`;
    const same = slot.dataset.place === place && slot.dataset.dir === dir;
    if (same && slot.style.getPropertyValue('--cell') === cellPx && slot.style.getPropertyValue('--room') === roomPx) return;
    slot.dataset.place = place;
    slot.dataset.dir = dir;
    slot.style.setProperty('--cell', cellPx);
    slot.style.setProperty('--room', roomPx);
    // A new place or size is not a move: the ship goes there at once instead of sailing.
    const ship = slot.querySelector<HTMLElement>('.fleet-ship');
    if (ship) {
      ship.style.transition = 'none';
      void ship.offsetWidth;
      ship.style.removeProperty('transition');
    }
  }

  /** The fleet reached the island: it sails onto it and attacks, then turns up again in the open sea. */
  private fleetRaid(): void {
    this.fleetRaidUntil = Date.now() + FLEET_RAID_MS;
    if (this.fleetTimer !== null) clearTimeout(this.fleetTimer);
    this.fleetTimer = window.setTimeout(() => {
      this.fleetTimer = null;
      this.render();
    }, FLEET_RAID_MS + 50);
  }

  /** A player's card count. Mine lights up red (a warning sign) while a 7 would cost me half my hand. */
  /**
   * A player's cards in hand (resources and goods) in LED digits: red, with a light running along the
   * number, while they hold more than their limit and a 7 would cost them half.
   */
  private handCount(p: Player): string {
    const n = handSize(p);
    const g = this.g;
    const limit = g.discardLimitFor(p.id);
    const over = prefs().warnings && g.phase !== 'over' && n > limit;
    let title = t('Cards in hand (resources and goods)');
    if (over && p.id === this.meId) title = t('You hold more than {n} cards: a 7 takes half of them.', { n: limit });
    else if (over) title = t('{name} holds more than {n} cards: a 7 takes half of them.', { name: p.name, n: limit });
    return led(n, over, title);
  }

  private renderDice(): string {
    const g = this.g;
    if (!g.dice || g.lastRoller === null) return `<div class="dice empty">${t('No roll yet')}</div>`;
    // Rush mode: the game goes on while the dice roll on the board; the roll shows here once they rest.
    if (g.rules.rushMode && this.dice3d?.busy) return `<div class="dice empty">${t('Rolling…')}</div>`;
    const [a, b] = g.dice;
    const lucky = g.luckyDoubles && a === b && a + b !== 7;
    const roller = g.players[g.lastRoller];
    const rolling = Date.now() < this.diceAnimUntil ? ' rolling' : '';
    const hall = g.eventHall;
    // Guards & Raiders: the event die, a die like the others. Three faces show the black raider ship; the
    // other three are the halls' colours with their goods, and then the red die says which levels draw a card.
    let event = '';
    let linked = '';
    if (g.rules.raiders && g.eventShip) event = `<span class="event-die ship" title="${t('Event die: the raider ship. The raider fleet moves 1 step closer.')}">${art('raiders')}</span>`;
    else if (g.rules.raiders && g.eventShip === false && hall) {
      const title = t('Event die: the {hall}. With the red die on {r}, every player with this hall at level {n} or higher draws a hall card.', { hall: hallName(hall), r: b, n: Math.max(1, b - 1) });
      event = `<span class="event-die hall" title="${title}">${art(HALL_INFO[hall].good)}</span>`;
      linked = ` style="--hc:${HALL_INFO[hall].color}"`;
    } else if (g.rules.raiders && g.eventShip === false) event = `<span class="event-die" title="${t('The raiders hold back')}">${art('anchor')}</span>`;
    return `<div class="dice${g.hasRolled ? '' : ' stale'}${rolling}${linked ? ' hall-roll' : ''}"${linked} title="${t('{name} rolled {n}', { name: roller.name, n: a + b })}">
      <span class="dot" style="background:${roller.color}"></span>${die(a)}${die(b, g.rules.raiders ? 'red' : '')}${event}<span class="sum ${a + b === 7 ? 'seven' : ''}">${a + b}</span>${lucky ? `<span class="lucky-badge">×2</span>` : ''}</div>`;
  }

  private renderTopActions(): string {
    const online = this.session.online;
    const common = `<button class="ghost icon-btn" data-action="settings" title="${t('Settings')}">${art('gear')}</button>
      <button class="ghost icon-btn" data-action="rules" title="${t('Rules')}">${art('book')}</button>`;
    const menu = `<button class="ghost icon-btn menu-btn ${this.sheetOpen ? 'sel' : ''}" data-action="sheet" title="${t('Players, log and chat')}" aria-label="${t('Players, log and chat')}">☰${
      this.unreadChat ? `<span class="unread">${this.unreadChat}</span>` : ''
    }</button>`;
    return online
      ? `${
          online.updating()
            ? `<span class="net-pill">${t('Server updating…')}</span>`
            : online.connected()
              ? ''
              : `<span class="net-pill">${t('Reconnecting…')}</span>`
        }
         <span class="room-chip wide-only" title="${t('Room code')}">${esc(online.room().code)}</span>
         ${common}
         <button class="ghost wide-only" data-action="leave">${t('Leave')}</button>
         ${menu}`
      : `<button class="ghost wide-only" data-action="speed" title="${t('Bot speed')}">${art('bot')} ${this.session.speed?.value() ?? 1}×</button>
         ${common}
         <button class="ghost wide-only" data-action="new-game">${t('New game')}</button>
         ${menu}`;
  }

  /** Phones: the top of the sheet, with what the top bar has no room for. */
  private renderSheetHead(): string {
    const online = this.session.online;
    const items = online
      ? `<span class="room-chip" title="${t('Room code')}">${esc(online.room().code)}</span>
         <button class="ghost small" data-action="leave">${t('Leave')}</button>`
      : `<button class="ghost small" data-action="speed" title="${t('Bot speed')}">${art('bot')} ${this.session.speed?.value() ?? 1}×</button>
         <button class="ghost small" data-action="new-game">${t('New game')}</button>`;
    return `<span class="map-chip">${this.mapLabel()}</span>${items}
      <button class="ghost icon-btn sheet-close" data-action="sheet-close" aria-label="${t('Close')}">✕</button>`;
  }

  /** Phones: every player in one row above the board. Tapping it opens the sheet. */
  private renderStrip(): string {
    const g = this.g;
    return g.players
      .map((p) => {
        const isMe = p.id === this.meId;
        const vp = isMe || g.phase === 'over' ? g.vp(p.id) : g.publicVp(p.id);
        const active = g.current === p.id && g.phase !== 'over';
        const waiting = g.waitingOn().includes(p.id) && g.phase !== 'setup';
        const crowns = g.rules.raiders ? art('crown').repeat(g.crownsOf(p.id)) : '';
        const badges = `${g.wardenHolder === p.id ? art('scout') : ''}${p.defender ? art('guard') : ''}${crowns}${p.honors ? art('honor') : ''}${g.peddler?.owner === p.id ? art('peddler') : ''}${g.peddler?.owner === p.id && g.peddler.res ? art(g.peddler.res) : ''}`;
        // Guards & Raiders has hall cards where other games have development cards.
        const cards = g.rules.raiders ? `${art('hallcard')}${hallCardTotal(p)}` : `${art('card')}${cardTotal(p)}`;
        // The road counter, as in the side panel's player boxes; gold for the holder of the Longest Road.
        const holder = g.longestRoadHolder === p.id;
        const roadTitle = `${g.board.seafaring ? t('Longest route (roads and ships)') : t('Longest road')}${holder ? ` · ${t('Longest Road')}` : ''}`;
        const road = `<span class="strip-road${holder ? ' holder' : ''}" title="${roadTitle}">${art('road')}${p.longestRoad}</span>`;
        return `<button type="button" class="strip-player ${active ? 'active' : ''} ${waiting ? 'waiting' : ''} ${isMe ? 'me' : ''}" style="--pc:${p.color}" data-action="sheet" title="${esc(p.name)}">
          <span class="avatar">${esc(p.name.slice(0, 1).toUpperCase())}</span>
          <span class="strip-info"><span class="strip-name">${esc(p.name)}</span><span class="strip-stats">${art('hand')}${this.handCount(p)} ${cards} ${road}${badges ? ` ${badges}` : ''}</span></span>
          <span class="strip-vp">${vp}</span></button>`;
      })
      .join('');
  }

  /** Five or six players on a wide screen: the chat folds away into a pop-up, so the log keeps its room. */
  private get chatTucked(): boolean {
    return !!this.session.online && this.g.players.length >= 5 && !isPhone();
  }

  /** The log's button that pops the chat up, with the count of lines not seen yet. */
  private chatToggle(): string {
    const unread = this.unreadChat ? `<span class="unread">${this.unreadChat}</span>` : '';
    return `<button type="button" class="ghost chat-toggle${this.chatOpen ? ' sel' : ''}" data-action="chat" aria-expanded="${this.chatOpen}">${art('chat')} ${t('Chat')}${unread}</button>`;
  }

  /** Opens or closes the chat pop-up (see chatTucked). */
  private setChatOpen(open: boolean): void {
    this.chatOpen = open;
    if (open) this.unreadChat = 0;
    this.render();
    if (!open) return;
    if (this.el.chat) this.el.chat.scrollTop = this.el.chat.scrollHeight;
    this.root.querySelector<HTMLInputElement>('.chat-form input')?.focus();
  }

  /** Phones: opens or closes the sheet with the players, log and chat. */
  private setSheet(open: boolean): void {
    this.sheetOpen = open;
    if (open) this.unreadChat = 0;
    this.root.querySelector('.game')?.classList.toggle('sheet-open', open);
    if (open) {
      const log = this.el.side.querySelector('.log-list');
      if (log) log.scrollTop = log.scrollHeight;
    }
  }

  /** Updates the countdown for whoever the game is waiting on. */
  private updateTimer(): void {
    const deadline = this.session.deadline();
    for (const el of this.root.querySelectorAll<HTMLElement>('.turn-timer')) {
      el.hidden = deadline === null || this.g.phase === 'over';
      if (deadline === null) continue;
      const left = deadline - Date.now();
      (el.querySelector('.tt-left') ?? el).textContent = clock(left);
      el.classList.toggle('low', left <= 15_000);
    }
  }

  private renderIncomingOffer(): string {
    const g = this.g;
    const o = g.tradeOffer;
    if (!o || !g.tradeOpen() || o.from === this.meId) return '';
    const from = g.players[o.from];
    const reply = o.responses[this.meId];
    if (reply !== null) {
      const text = reply === 'accept' ? t('You accepted {name}’s offer. Waiting for them…', { name: from.name }) : t('You declined {name}’s offer.', { name: from.name });
      return `<div class="offer-banner quiet" style="--pc:${from.color}"><span class="swatch"></span>${text}</div>`;
    }
    const canAccept = TRADE_CARDS.every((x) => (o.get[x] ?? 0) <= (isGood(x) ? this.me.goods[x] : this.me.hand[x]));
    return `
      <div class="offer-banner" style="--pc:${from.color}">
        <div class="offer-who"><span class="swatch"></span><b>${esc(from.name)}</b> ${t('offers a deal')}</div>
        <div class="offer-deal">
          <div class="offer-side"><small>${t('You get')}</small><div class="mini-cards res-row">${dealCards(o.give)}</div></div>
          <span class="offer-arrow">⇄</span>
          <div class="offer-side"><small>${t('You give')}</small><div class="mini-cards res-row">${dealCards(o.get)}</div></div>
        </div>
        <div class="offer-actions">
          <button class="primary" data-action="respond" data-arg="yes" ${canAccept ? '' : `disabled title="${t('You do not have the cards they want')}"`}>✓ ${t('Accept')}</button>
          <button data-action="respond" data-arg="no">✕ ${t('Decline')}</button>
        </div>
      </div>`;
  }

  private renderDock(): string {
    const g = this.g;
    const me = this.me;
    const main = this.canBuild;
    const hand = RESOURCES.map(
      (r) => `
        <div class="res-card ${me.hand[r] ? '' : 'zero'}" style="--c:${RESOURCE_INFO[r].color}" title="${resName(r)}">
          <span class="icon">${icon(r)}</span>
          <span class="count">${me.hand[r]}</span>
          <span class="label">${resName(r)}</span>
        </div>`,
    ).join('');
    // Guards & Raiders: the goods cities make, beside the resources.
    const goods = g.rules.raiders
      ? `<span class="hand-sep"></span>${GOODS.map(
          (x) => `
        <div class="res-card good ${me.goods[x] ? '' : 'zero'}" style="--c:${GOOD_INFO[x].color}" title="${goodName(x)}: ${t('a good, made by cities; raises halls')}">
          <span class="icon">${art(x)}</span>
          <span class="count">${me.goods[x]}</span>
          <span class="label">${goodName(x)}</span>
        </div>`,
        ).join('')}`
      : '';

    const playable = g.playableCards(this.meId);
    const counts = new Map<CardType, { ready: number; fresh: number }>();
    for (const c of me.cards) counts.set(c, { ready: (counts.get(c)?.ready ?? 0) + 1, fresh: counts.get(c)?.fresh ?? 0 });
    for (const c of me.freshCards) counts.set(c, { ready: counts.get(c)?.ready ?? 0, fresh: (counts.get(c)?.fresh ?? 0) + 1 });
    const cards = [...counts.entries()]
      .map(([c, n]) => {
        const can = playable.includes(c) && n.ready > 0;
        const note = n.fresh ? ` ${t('(new cards can be played next turn)')}` : '';
        return `<button class="dev-card ${c === 'landmark' ? 'passive' : ''} ${can ? 'ready' : ''}" ${can ? '' : 'disabled'} data-action="play" data-arg="${c}" data-tip="dev:${c}" aria-label="${cardName(c)}: ${cardText(c)}${note}">
          <span class="icon">${art(c)}</span><span class="dev-name">${cardName(c)}</span><span class="n">×${n.ready + n.fresh}</span>${n.fresh ? `<span class="new">${t('new')}</span>` : ''}
        </button>`;
      })
      .join('');

    // Hall cards: played on my own turn after the roll (an Alchemist before it; in Rush mode at any moment); the ones played on the board light it up first.
    const hallCounts = new Map<HallCard, number>();
    for (const c of me.hallCards) hallCounts.set(c, (hallCounts.get(c) ?? 0) + 1);
    const hallCards = [...hallCounts.entries()]
      .map(([c, n]) => {
        const info = HALL_CARD_INFO[c];
        const mayPlayHall = g.mayPlayHallCard(this.meId, c);
        const hint = mayPlayHall ? '' : ` ${this.hallWhen(c)}`;
        return `<button class="dev-card hall-card ${mayPlayHall ? 'ready' : ''} ${this.mode === c ? 'active' : ''}" style="--hc:${HALL_INFO[info.hall].color}" ${mayPlayHall ? '' : 'disabled'} data-action="play-hall" data-arg="${c}" data-tip="hall:${c}" aria-label="${hallCardName(c)} · ${hallName(info.hall)}: ${hallCardText(c)}${hint}">
          <span class="icon">${art(c)}</span><span class="dev-name">${hallCardName(c)}</span>${n > 1 ? `<span class="n">×${n}</span>` : ''}
        </button>`;
      })
      .join('');

    // The pieces I have left to build with, on their buttons.
    const piecesLeft: Partial<Record<BuildMode, number>> = {
      road: me.roadsLeft,
      ship: me.shipsLeft,
      outpost: Math.max(0, me.outpostsLeft),
      stronghold: me.strongholdsLeft,
      ...(g.rules.raiders ? { guard: Math.max(0, Math.min(me.guardsLeft, g.guardRoom(this.meId, 1))), palisade: me.palisadesLeft } : {}),
    };
    const btn = (kind: BuildMode, label: string) => {
      const spots = main ? this.modeSpots(kind).length : 0;
      const ok = main && g.canAfford(this.meId, kind) && spots > 0;
      const left = piecesLeft[kind];
      const leftBadge =
        left === undefined ? '' : `<span class="left${left ? '' : ' none'}" title="${tn('{n} piece left', '{n} pieces left', left, { n: left })}">${left}</span>`;
      return `<button class="build ${this.mode === kind ? 'active' : ''}" data-action="mode" data-arg="${kind}" ${ok ? '' : 'disabled'}>
        <span class="b-name">${art(kind)} ${label}</span><span class="costs res-row">${costChips(kind)}</span>${leftBadge}</button>`;
    };
    // Guards & Raiders has no development cards, so no button to buy one.
    const canBuy = main && g.canAfford(this.meId, 'card') && g.deckSize > 0;
    const buyBtn = g.rules.raiders
      ? ''
      : `<button class="build" data-action="buy" ${canBuy ? '' : 'disabled'} title="${t('Buy a development card')}"><span class="b-name">${art('card')} ${t('Dev card')}</span><span class="costs res-row">${costChips('card')}</span></button>`;
    const noCards = g.rules.raiders ? t('No hall cards yet') : t('No development cards yet');
    let turnBtn: string;
    if (this.myTurn && g.phase === 'roll' && !this.byHand) turnBtn = `<button class="primary big roll-btn" data-action="roll">${art('dice')} ${t('Roll')}</button>`;
    // Rush mode: free roads from a hall card I played on someone else's turn end with a button of their own.
    else if (!this.myTurn && this.myMove && g.phase === 'trailblazer') turnBtn = `<button class="primary big" data-action="end-free-roads" title="${t('Stop placing free roads')}">${t('Done')}</button>`;
    else turnBtn = `<button class="primary big" data-action="end" ${this.myTurn && this.myMove && (g.phase === 'main' || g.phase === 'trailblazer') && !this.othersPicking().length ? '' : 'disabled'}>${t('End turn')}</button>`;
    const offerOpen = g.tradeOffer && g.tradeOffer.from === this.meId;
    const tradeOk = main || (g.tradeOpen() && g.mayOffer(this.meId));

    let guards = '';
    if (g.rules.raiders) {
      const chase = this.modeSpots('chase').length > 0;
      const raisable = main && HALLS.some((h) => g.canRaiseHall(this.meId, h));
      const levels = HALLS.map((h) => `<span class="hall-lv" style="--c:${HALL_INFO[h].color}">${art(h)}${me.halls[h]}</span>`).join('');
      guards = `<div class="action-group guards">
        <button class="build halls ${this.modal === 'halls' ? 'active' : ''} ${raisable ? 'ready' : ''}" data-action="halls" title="${t('Halls: raise them with goods for abilities, hall cards and crowns')}"><span class="b-name">${art('halls')} ${t('Halls')}</span><span class="costs">${levels}</span></button>
        ${btn('guard', t('Knight'))}
        ${btn('promote', t('Promote'))}
        ${btn('activate', t('Ready'))}
        ${btn('palisade', t('Wall'))}
        ${chase ? `<button class="build chase ${this.mode === 'chase' ? 'active' : ''}" data-action="mode" data-arg="chase"><span class="b-name">${art('chase')} ${t('Chase')}</span><span class="costs">${t('free')}</span></button>` : ''}
      </div>`;
    }

    return `
      <div class="hand res-row">${hand}${goods}</div>
      <div class="cards">${hallCards}${cards || (hallCards ? '' : `<span class="muted">${noCards}</span>`)}</div>
      <div class="actions">
        <div class="build-row">
          <div class="action-group">
            ${btn('road', t('Road'))}
            ${g.board.seafaring ? btn('ship', t('Ship')) : ''}
            ${btn('outpost', t('Settlement'))}
            ${btn('stronghold', t('City'))}
            ${buyBtn}
          </div>
          ${guards}
        </div>
        <div class="action-group turn-group">
          <button class="build trade ${offerOpen ? 'active' : ''}" data-action="trade-open" ${tradeOk ? '' : 'disabled'}><span class="b-name">${art('trade')} ${t('Trade')}</span><span class="costs">${offerOpen ? t('offer open') : '⇄'}</span></button>
          ${turnBtn}
        </div>
      </div>`;
  }

  private renderPlayers(): string {
    const g = this.g;
    const seats = this.session.online?.room().seats;
    const rows = g.players
      .map((p) => {
        const isMe = p.id === this.meId;
        const vp = isMe || g.phase === 'over' ? g.vp(p.id) : g.publicVp(p.id);
        const seat = seats?.[p.id];
        const tags = [
          isMe ? `<em>${t('(you)')}</em>` : '',
          seat?.kind === 'bot' || (!seats && p.isBot) ? `<span class="tag">${t('bot')}</span>` : '',
          seat?.kind === 'human' && !seat.connected ? `<span class="tag warn">${t('offline')}</span>` : '',
          seat?.kind === 'human' && p.isBot ? `<span class="tag">${t('autopilot')}</span>` : '',
        ].join(' ');
        const badges = [
          g.longestRoadHolder === p.id ? `<span class="badge">${art('road')} ${t('Longest Road')}</span>` : '',
          g.wardenHolder === p.id ? `<span class="badge">${art('scout')} ${t('Warden')}</span>` : '',
          p.defender ? `<span class="badge">${art('guard')} ${t('Defender')}${p.defender > 1 ? ` ×${p.defender}` : ''}</span>` : '',
          ...HALLS.filter((h) => g.crowns[h] === p.id).map((h) => `<span class="badge crown" title="${t('Holds the crown of this hall: +2 VP')}">${art('crown')} ${hallName(h)}</span>`),
          p.honors ? `<span class="badge" title="${t('Victory point hall cards, shown at once')}">${art('honor')} ${t('Honors')}${p.honors > 1 ? ` ×${p.honors}` : ''}</span>` : '',
          g.peddler?.owner === p.id ? `<span class="badge" title="${hallCardText('peddler')}">${art('peddler')} ${hallCardName('peddler')}${this.peddlerDeal()}</span>` : '',
        ].join('');
        const halls = g.rules.raiders
          ? `<div class="stats halls-stats">
              ${HALLS.map((h) => `<span class="nowrap" title="${hallName(h)}">${art(h)} ${p.halls[h]}</span>`).join('')}
              <span class="sep"></span>
              <span title="${t('Hall cards')}">${art('hallcard')} ${hallCardTotal(p)}</span>
            </div>`
          : '';
        const waiting = g.waitingOn().includes(p.id) && g.phase !== 'setup';
        return `
          <div class="player ${g.current === p.id && g.phase !== 'over' ? 'active' : ''} ${waiting ? 'waiting' : ''}" style="--pc:${p.color}">
            <div class="player-head">
              <span class="avatar">${esc(p.name.slice(0, 1).toUpperCase())}</span>
              <span class="name">${esc(p.name)} ${tags}</span>
              <span class="vp" title="${isMe || g.rules.raiders ? t('Victory points') : t('Victory points (hidden VP cards not shown)')}">${vp}<small>${t('VP')}</small></span>
            </div>
            <div class="stats">
              <span class="hand-stat">${art('hand')} ${this.handCount(p)}</span>
              ${g.rules.raiders ? '' : `<span title="${t('Development cards')}">${art('card')} ${cardTotal(p)}</span>`}
              <span title="${g.board.seafaring ? t('Longest route (roads and ships)') : t('Longest road')}">${art('road')} ${p.longestRoad}</span>
              ${g.rules.raiders ? '' : `<span class="nowrap" title="${t('Knights played')}">${art('scout')} ${p.scoutsPlayed}</span>`}
              ${g.board.seafaring ? `<span title="${t('Landfalls: new islands settled, +1 VP each')}">${art('island')} ${p.landfalls.length}</span>` : ''}
              ${g.rules.raiders ? `<span title="${t('Defense: ranks of ready knights')}">${art('guard')} ${g.defenseOf(p.id)}</span>` : ''}
            </div>
            ${halls}
            ${badges ? `<div class="badges">${badges}</div>` : ''}
          </div>`;
      })
      .join('');
    return `<section class="panel players-panel"><h3>${t('Players')}</h3>${rows}</section>`;
  }

  /**
   * A card in my hand drawn as the card itself, for its description (see
   * CardTips): what kind of card, its picture, name and what it does, and
   * when I may play it if not now. `key` is a `data-tip` value.
   */
  private cardTip(key: string): string | null {
    const g = this.g;
    const me = g.players[this.meId];
    if (!me) return null;
    const [kind, id] = key.split(':');
    // The hints are written in brackets for the buttons; on the card they stand alone.
    const bare = (s: string) => s.replace(/^\s*\((.*)\)\s*$/, '$1');
    const face = (color: string, kicker: string, card: CardType | HallCard, name: string, text: string, note: string) =>
      `<div class="card-face" style="--tc:${color}"><span class="kicker">${kicker}</span><span class="pic">${art(card)}</span><b class="title">${name}</b><p class="text">${text}</p>${note ? `<small class="note">${bare(note)}</small>` : ''}</div>`;
    if (kind === 'dev' && (CARD_TYPES as readonly string[]).includes(id)) {
      const c = id as CardType;
      const onlyNew = !me.cards.includes(c) && me.freshCards.includes(c);
      return face('#5a4598', t('Development card'), c, cardName(c), cardText(c), onlyNew ? t('(new cards can be played next turn)') : '');
    }
    if (kind === 'hall' && id in HALL_CARD_INFO) {
      const c = id as HallCard;
      const info = HALL_CARD_INFO[c];
      const when = g.mayPlayHallCard(this.meId, c) ? '' : this.hallWhen(c);
      return face(HALL_INFO[info.hall].color, hallName(info.hall), c, hallCardName(c), hallCardText(c), when);
    }
    return null;
  }

  /** A game that hides the bank's counts keeps them hidden until it ends. */
  private bankHidden(): boolean {
    return this.g.rules.hideBank && this.g.phase !== 'over';
  }

  private renderBank(): string {
    const g = this.g;
    const hide = this.bankHidden();
    const n = (v: number) => (hide ? '?' : String(v));
    return `<section class="panel bank"><h3>${t('Bank')}</h3><div class="bank-row res-row"${hide ? ` title="${t('Bank counts are hidden in this game.')}"` : ''}>
      ${RESOURCES.map((r) => `<span title="${resName(r)}">${icon(r)} ${n(g.bank[r])}</span>`).join('')}
      ${g.rules.raiders ? '' : `<span title="${t('Development cards left')}">${art('card')} ${n(g.deckSize)}</span>`}</div></section>`;
  }

  /**
   * The game log, grouped by turn: a header on the player's color opens each turn
   * ("Turn 8 · Mira"), names stand out in their players' colors, a roll shows its
   * total on a die, and lines that are only background (the event die) are quieter.
   */
  private renderLog(): string {
    const g = this.g;
    const players = g.players.map((p) => ({ name: p.name, color: p.color }));
    let turn: number | undefined;
    const items = g.log
      .slice(-80)
      .map((e) => {
        let head = '';
        if (e.turn !== undefined && e.turn !== turn) {
          turn = e.turn;
          head = this.logTurnHead(e.turn, e.turnOf, players);
        }
        const sum = e.k === 'roll7' ? 7 : e.k === 'roll' ? Number(e.p?.sum ?? 0) : 0;
        const die = sum ? `<span class="die die-num log-die" aria-hidden="true">${sum}</span>` : '';
        const quiet = e.k === 'eventHall' ? ' log-quiet' : '';
        return `${head}<li class="log-${e.kind}${quiet}">${die}${logHtml(e, this.meId, players)}</li>`;
      })
      .join('');
    const head = this.chatTucked ? `<h3 class="log-head">${t('Log')}${this.chatToggle()}</h3>` : `<h3>${t('Log')}</h3>`;
    return `<section class="panel log">${head}<ul class="log-list">${items}</ul></section>`;
  }

  /** The line that opens a turn in the log, on the color of the player whose turn it is. */
  private logTurnHead(turn: number, of: number | undefined, players: readonly { name: string; color: string }[]): string {
    if (turn === 0) return `<li class="log-turn">${t('Settling the island')}</li>`;
    const p = of !== undefined ? players[of] : undefined;
    const who = p ? ` · ${markNames(esc(p.name), [p])}` : '';
    return `<li class="log-turn"${p ? ` style="--pc:${p.color}"` : ''}>${t('Turn {n}', { n: turn })}${who}</li>`;
  }

  // ------------------------------------------------------------ modals

  private renderModal(): string {
    const g = this.g;
    if (g.phase === 'over') {
      return this.overDismissed ? `<button class="primary floating" data-action="show-result">${t('Show results')}</button>` : this.modalOver();
    }
    if (g.phase === 'discard' && g.pendingDiscard[this.meId] > 0) return this.modalDiscard();
    if (this.me.goldOwed > 0) return this.modalGold();
    if (this.me.hallDrop > 0) return this.modalHallDrop();
    if (g.phase === 'steal' && this.myMove) return this.modalSteal();
    if (g.phase === 'informer' && this.myMove) return this.modalInformer();
    switch (this.modal) {
      case 'trade':
        return this.modalTrade();
      case 'windfall':
        return this.modalWindfall();
      case 'embargo':
        return this.modalEmbargo();
      case 'rules':
        return this.modalRules();
      case 'halls':
        return g.rules.raiders ? this.modalHalls() : '';
      case 'hallPick':
        return this.hallPick ? this.modalHallPick(this.hallPick) : '';
      default:
        return '';
    }
  }

  /** The choice a hall card asks for: a player, a resource, a good, a hall, or the dice. */
  private modalHallPick(card: HallCard): string {
    const g = this.g;
    const info = HALL_CARD_INFO[card];
    const chip = (x: string, label: string, ok = true, title = '') =>
      `<button class="chip" data-action="hall-pick" data-arg="${x}" ${ok ? '' : 'disabled'}${title ? ` title="${title}"` : ''}>${art(x as TradeCard)}<small>${label}</small></button>`;
    let body: string;
    switch (card === 'peddler' ? 'peddlerGold' : info.pick) {
      case 'peddlerGold':
        // The peddler on a gold tile: one resource to trade 2:1.
        body = `<p class="wharf-note">${t('The peddler is on gold: pick the one resource you will trade 2:1.')}</p>
          <div class="chips res-row">${RESOURCES.map((r) => chip(r, resName(r))).join('')}</div>`;
        break;
      case 'player': {
        const who = g.hallVictims(this.meId, card);
        body = `<div class="choices">${who
          .map((pid) => {
            const p = g.players[pid];
            const has = card === 'informer' ? t('{n} hall cards', { n: hallCardTotal(p) }) : tn('{n} card', '{n} cards', handSize(p));
            return `<button class="choice" data-action="hall-pick" data-arg="${pid}" style="--pc:${p.color}"><span class="avatar">${esc(p.name.slice(0, 1).toUpperCase())}</span>${esc(p.name)} <small>${has} · ${t('{n} VP', { n: g.publicVp(pid) })}</small></button>`;
          })
          .join('')}</div>`;
        break;
      }
      case 'resource':
        body = `<div class="chips res-row">${RESOURCES.map((r) => chip(r, resName(r))).join('')}</div>`;
        break;
      case 'good':
        body = `<div class="chips res-row">${GOODS.map((x) => chip(x, goodName(x))).join('')}</div>`;
        break;
      case 'trade':
        body = `<div class="chips res-row">${RESOURCES.map((r) => chip(r, resName(r))).join('')}</div>
          <div class="chips res-row">${GOODS.map((x) => chip(x, goodName(x))).join('')}</div>`;
        break;
      case 'hall':
        body = `<div class="chips res-row">${HALLS.map((h) => {
          const lv = this.me.halls[h];
          const ok = g.canRaiseHall(this.meId, h, 1);
          const cost = lv < HALL.max ? `${t('Level {n}', { n: lv + 1 })} · ${art(HALL_INFO[h].good).repeat(lv)}` : t('Top level');
          return `<button class="chip hall-chip" data-action="hall-pick" data-arg="${h}" ${ok ? '' : 'disabled'}>${art(h)}<small>${hallName(h)}</small><small class="cost-goods">${cost}</small></button>`;
        }).join('')}</div>`;
        break;
      case 'dice': {
        const [a, b] = this.omenDice;
        const row = (i: number, cls: string, sel: number) =>
          `<div class="omen-row">${[1, 2, 3, 4, 5, 6].map((n) => `<button class="omen-die ${sel === n ? 'sel' : ''}" data-action="omen-die" data-arg="${i}:${n}" aria-pressed="${sel === n}">${die(n, cls)}</button>`).join('')}</div>`;
        const total = a && b ? `<p class="picks">${t('Total: {n}', { n: a + b })}${a + b === 7 ? ` <small>${t('(a 7 moves the Robber)')}</small>` : ''}</p>` : '<p class="picks">&nbsp;</p>';
        body = `${row(0, '', a)}${row(1, 'red', b)}${total}`;
        break;
      }
      case 'swaps': {
        // Busy Wharf: one of my resources for each player who may hold goods.
        const gives = this.wharfGives;
        const hand = this.me.hand;
        const rows = g.players
          .filter((o) => o.id !== this.meId && handSize(o) > 0)
          .map((o) => {
            const chips = RESOURCES.map((r) => {
              const sel = gives[o.id] === r;
              const left = hand[r] - gives.filter((x, i) => x === r && i !== o.id).length;
              return `<button class="chip ${sel ? 'sel' : ''}" data-action="wharf-give" data-arg="${o.id}:${r}" aria-pressed="${sel}" ${sel || left > 0 ? '' : 'disabled'}>${art(r)}<small>${resName(r)}</small></button>`;
            }).join('');
            return `<div class="wharf-row"><span class="wharf-who"><span class="wharf-dot" style="background:${o.color}"></span>${esc(o.name)}</span><div class="chips res-row">${chips}</div></div>`;
          })
          .join('');
        body = `<p class="wharf-note">${t('Pick a resource to give each player. A player with no goods swaps nothing.')}</p>${rows}`;
        break;
      }
      default:
        body = '';
    }
    const confirm =
      info.pick === 'dice'
        ? `<button class="primary" data-action="omen-confirm" ${this.omenDice[0] && this.omenDice[1] ? '' : 'disabled'}>${t('Roll these')}</button>`
        : info.pick === 'swaps'
          ? `<button class="primary" data-action="wharf-confirm" ${this.wharfGives.some((r) => r) ? '' : 'disabled'}>${t('Swap')}</button>`
          : '';
    return this.wrapModal('hallPick', `
      <h2>${art(card)} ${hallCardName(card)}</h2><p>${hallCardText(card)}</p>
      ${body}
      <div class="modal-actions"><button data-action="close">${t('Cancel')}</button>${confirm}</div>`, 'hall-pick-modal');
  }

  /** Guards & Raiders: my goods, my three halls with what raising them costs and gives, and everyone's levels. */
  /** The halls window: a C-shaped board per hall, its five levels on boxes that are bought with a click and turn over to show their red die numbers. */
  private modalHalls(): string {
    const g = this.g;
    const me = this.me;
    const red = g.dice ? g.dice[1] : null;
    const boards = HALLS.map((h) => this.hallBoard(h)).join('');
    const others = g.players
      .filter((p) => p.id !== this.meId)
      .map(
        (p) => `<li style="--pc:${p.color}"><span class="avatar">${esc(p.name.slice(0, 1).toUpperCase())}</span><span class="seat-name">${esc(p.name)}</span>
          <span class="hall-levels">${HALLS.map((h) => `<span title="${hallName(h)}">${art(h)} ${p.halls[h]}</span>`).join('')}</span>
          <span class="muted">${t('{n} hall cards', { n: hallCardTotal(p) })}</span></li>`,
      )
      .join('');
    const event =
      red === null || !g.eventHall
        ? ''
        : `<p class="hint">${tHtml('Last roll: {hall} with a red die of {r}, so level {n} and up drew a card.', {
            hall: `${art(g.eventHall)} <b>${hallName(g.eventHall)}</b>`,
            r: red,
            n: Math.max(1, red - 1),
          })}</p>`;
    return this.wrapModal('halls', 
      `<div class="modal-head"><h2>${t('Halls')}</h2><button class="ghost icon-btn" data-action="close" aria-label="${t('Close')}">✕</button></div>
      <div class="goods-have"><div class="mini-cards res-row">${GOODS.map((x) => tradeCards(x, me.goods[x])).join('')}</div>
        <small class="muted">${t('A city on one of these tiles makes 1 resource and 1 good instead of 2 resources:')} ${goodsSources()}</small></div>
      <div class="hall-boards">${boards}</div>
      <p class="muted halls-how">${tHtml('Click a glowing box to raise that hall to its next level with your goods. A raised box turns over for good: its dice are the red die numbers that bring the level a hall card when the event die shows the hall (at most {n} in hand; victory point cards are shown at once). You hold {have}.', { n: HALL.hand, have: `<b>${hallCardTotal(me)}/${HALL.hand}</b>` })}</p>
      ${event}
      ${others ? `<h4>${t('Other players')}</h4><ul class="hall-others">${others}</ul>` : ''}`,
      'wide halls-modal',
    );
  }

  /** One hall's board: five level boxes round a C, the hall in its hollow, and what raising it takes below. */
  private hallBoard(h: Hall): string {
    const g = this.g;
    const me = this.me;
    const info = HALL_INFO[h];
    const good = info.good;
    const level = me.halls[h];
    const canRaise = this.canBuild && g.canRaiseHall(this.meId, h);
    let why = '';
    if (level < HALL.max && !canRaise) {
      if (!this.canBuild) why = t('You can raise halls on your turn after the roll (any time in Rush mode).');
      else if (me.goods[good] < level + 1) why = t('You need {n} {good}.', { n: level + 1, good: goodName(good) });
    }
    const boxes = C_SPOTS.map((spot, i) => {
      const n = i + 1;
      const done = n <= level;
      const ready = n === level + 1 && canRaise;
      const state = done ? 'done flipped' : n === level + 1 ? `next${ready ? ' ready' : ''}` : 'locked';
      const top = hallDrawTop(n);
      let badge = '';
      if (n === HALL.ability) badge = `<span class="box-badge" title="${t('Unlocks the ability')}">${art('spark')}</span>`;
      else if (n === HALL.crownAt) badge = `<span class="box-badge" title="${t('The first player here takes the crown')}">${art('crown')}</span>`;
      else if (n === HALL.max) badge = `<span class="box-badge" title="${t('The first player here takes the crown from a holder below it')}">${art('crown')}</span>`;
      let title = t('Level {n}: {cost} {good}. A red die of 1 to {top} brings a hall card.', { n, cost: n, good: goodName(good), top });
      if (done) title = t('Level {n} is yours: a red die of 1 to {top} brings a hall card.', { n, top });
      else if (ready) title = t('Raise to level {n} for {cost} {good}.', { n, cost: n, good: goodName(good) });
      else if (n === level + 1 && why) title += ` ${why}`;
      // Only the next level can be bought, and only when I can pay for it. Bought boxes stay turned over.
      return `<button class="hall-box ${state}" ${ready ? `data-action="raise-hall" data-arg="${h}"` : 'disabled'} style="left:${spot.x}px;top:${spot.y}px" title="${title}" aria-label="${title}">
        <span class="flip">
          <span class="face front"><span class="box-goods g${n}">${art(good).repeat(n)}</span><span class="box-lv">${n}</span>${badge}</span>
          <span class="face back"><span class="box-dice">${Array.from({ length: top }, (_, f) => die(f + 1, 'mini red')).join('')}</span><small>1–${top}</small><span class="box-lv">${n}</span><span class="box-check">✓</span></span>
        </span>
      </button>`;
    }).join('');
    const track = level >= 2 ? `<path class="track done" d="${cArc(level)}"/>` : '';

    let raise: string;
    if (level >= HALL.max) raise = `<span class="hall-top">${t('Top level')}</span>`;
    else if (canRaise) raise = `<span class="hall-next ready">${art('up')} ${t('Click the glowing box for level {n}', { n: level + 1 })} <span class="cost-goods">${art(good).repeat(level + 1)}</span></span>`;
    else raise = `<span class="hall-next">${art('lock')} ${why || t('Level {n}', { n: level + 1 })} <span class="cost-goods">${art(good).repeat(level + 1)}</span></span>`;
    const unlocked = level >= HALL.ability;
    const holder = g.crowns[h];
    let crown: string;
    if (holder === null) crown = `<div class="hall-line">${art('crown')}<span>${t('Crown: first to level {n}, +2 VP', { n: HALL.crownAt })}</span></div>`;
    else {
      const who = holder === this.meId ? t('Your crown (+2 VP)') : t('Crown: {name}', { name: g.players[holder].name });
      const steal = g.players[holder].halls[h] < HALL.max ? ` <small>${t('(the first to level {n} takes it)', { n: HALL.max })}</small>` : '';
      crown = `<div class="hall-line crown-holder">${art('crown')}<span>${who}${steal}</span></div>`;
    }
    const rivals = g.players
      .filter((p) => p.id !== this.meId)
      .map((p) => `<span class="rival" style="--pc:${p.color}" title="${esc(p.name)}: ${t('Level {n}', { n: p.halls[h] })}">${esc(p.name.slice(0, 1).toUpperCase())} ${p.halls[h]}</span>`)
      .join('');
    return `<section class="hall-board" style="--hc:${info.color}">
      <h3>${hallName(h)}</h3>
      <div class="hall-c">
        <svg class="hall-c-bg" viewBox="0 0 ${C_W} ${C_H}" aria-hidden="true"><path class="edge" d="${cArc(HALL.max)}"/><path class="felt" d="${cArc(HALL.max)}"/><path class="inlay" d="${cArc(HALL.max)}"/><path class="track" d="${cArc(HALL.max)}"/>${track}</svg>
        <div class="hall-core">${art(h)}<b class="core-lv">${t('Level {n}', { n: level })}</b></div>
        ${boxes}
      </div>
      <div class="hall-info">
        ${raise}
        <div class="hall-line ${unlocked ? 'on' : ''}">${art('spark')}<span>${hallAbility(h)}${unlocked ? '' : ` <small>${t('(from level {n})', { n: HALL.ability })}</small>`}</span></div>
        ${crown}
        <div class="hall-line">${art(good)}<span>${t('Raised with {good}', { good: goodName(good) })} · ${tn('{n} card left', '{n} cards left', g.hallDeckSize(h))}</span></div>
        ${rivals ? `<div class="hall-rivals">${rivals}</div>` : ''}
      </div>
    </section>`;
  }

  /** A window over the game. `key` names it, so a redraw of the same window updates it in place (see morphHtml) and another one opens afresh. */
  private wrapModal(key: string, body: string, cls = ''): string {
    return `<div class="overlay" data-key="${key}"><div class="modal ${cls}"${panelStyle(key)}>${body}</div></div>`;
  }

  /** Cards picked to discard so far, resources and goods. */
  private discardPicked(): number {
    return resCount(this.discardSel) + goodsCount(this.discardGoods);
  }

  private modalDiscard(): string {
    const g = this.g;
    const need = g.pendingDiscard[this.meId];
    const picked = this.discardPicked();
    const full = picked >= need;
    const row = (x: TradeCard, have: number, sel: number, kind: string) =>
      `<div class="stepper-row"><span>${tradeIcon(x)} ${tradeName(x)} <small>${t('(have {n})', { n: have })}</small></span>
        <span class="stepper"><button data-action="discard${kind}-dec" data-arg="${x}" ${sel > 0 ? '' : 'disabled'}>−</button><b>${sel}</b><button data-action="discard${kind}-inc" data-arg="${x}" ${sel < have && !full ? '' : 'disabled'}>+</button></span></div>`;
    const rows = RESOURCES.filter((r) => this.me.hand[r] > 0)
      .map((r) => row(r, this.me.hand[r], this.discardSel[r], ''))
      .join('');
    // Goods count toward the hand, so they can be thrown away too.
    const goodRows = GOODS.filter((x) => this.me.goods[x] > 0)
      .map((x) => row(x, this.me.goods[x], this.discardGoods[x], '-good'))
      .join('');
    const unrest = g.discardFor === 'unrest';
    // A 7 brought it: a die with the 7 on it, where Unrest has its own picture.
    const head = unrest ? `${art('unrest')} ${t('Unrest!')}` : `<span class="die die-num" aria-hidden="true">7</span> ${t('Rolled 7')}`;
    const text = unrest
      ? t('Unrest in your town: discard half of your cards, {n} ({picked}/{n} chosen).', { n: need, picked })
      : t('You hold more cards than your discard limit ({limit}). Discard {n} ({picked}/{n} chosen).', { limit: g.discardLimitFor(this.meId), n: need, picked });
    return this.wrapModal('discard', `
      <h2>${head}</h2>
      <p>${text}</p>
      ${rows}${goodRows ? `<h4 class="discard-goods">${t('Goods')}</h4>${goodRows}` : ''}
      <div class="modal-actions"><button class="primary" data-action="discard-confirm" ${picked === need ? '' : 'disabled'}>${t('Discard')}</button></div>`);
  }

  private modalGold(): string {
    const g = this.g;
    const due = this.goldDue();
    const picked = resCount(this.goldSel);
    // Picks come from a gold tile, the Lore Hall, a hall card, or a tie for the strongest defense.
    const from = this.me.pickFrom ?? 'gold';
    const title =
      from === 'gold'
        ? `${art('gold')} ${t('Gold!')}`
        : from === 'lore'
          ? `${art('lore')} ${hallName('lore')}`
          : from === 'defense'
            ? `${art('guard')} ${t('Tied defense')}`
            : `${art('hand')} ${t('Your pick')}`;
    if (due === 0) {
      const why = from === 'gold' ? t('You struck gold, but the bank has nothing left to pay you with.') : t('The bank has nothing left to pay you with.');
      return this.wrapModal('gold', `
        <h2>${title}</h2><p>${why}</p>
        <div class="modal-actions"><button class="primary" data-action="gold-confirm">${t('OK')}</button></div>`);
    }
    // What the bank holds, unless the game hides it.
    const stock = (r: Resource) => (this.bankHidden() ? '' : ` <small>${t('(bank {n})', { n: g.bank[r] })}</small>`);
    if (from !== 'gold') {
      const rowsPick = RESOURCES.map(
        (r) => `<div class="stepper-row"><span>${icon(r)} ${resName(r)}${stock(r)}</span>
        <span class="stepper"><button data-action="gold-dec" data-arg="${r}">−</button><b>${this.goldSel[r]}</b><button data-action="gold-inc" data-arg="${r}" ${g.bank[r] > this.goldSel[r] && picked < due ? '' : 'disabled'}>+</button></span></div>`,
      ).join('');
      const text =
        from === 'lore'
          ? t('Your roll brought you nothing, so your Lore Hall pays 1 resource of your choice.')
          : from === 'defense'
            ? t('You tied for the strongest defense against the raiders. Nobody gets the point, so pick 1 resource of your choice instead.')
            : tn('Pick {n} resource of your choice ({picked}/{n} chosen).', 'Pick {n} resources of your choice ({picked}/{n} chosen).', due, { picked });
      return this.wrapModal('gold', 
        `<h2>${title}</h2><p>${text}</p>${rowsPick}
        <div class="modal-actions"><button class="primary" data-action="gold-confirm" ${picked === due ? '' : 'disabled'}>${t('Take them')}</button></div>`,
        'gold-modal',
      );
    }
    const rows = RESOURCES.map(
      (r) => `<div class="stepper-row"><span>${icon(r)} ${resName(r)}${stock(r)}</span>
        <span class="stepper"><button data-action="gold-dec" data-arg="${r}">−</button><b>${this.goldSel[r]}</b><button data-action="gold-inc" data-arg="${r}" ${g.bank[r] > this.goldSel[r] && picked < due ? '' : 'disabled'}>+</button></span></div>`,
    ).join('');
    return this.wrapModal('gold', 
      `
      <h2>${art('gold')} ${t('Gold!')}</h2>
      <p>${tn('Your gold vein pays {n} resource of your choice ({picked}/{n} chosen).', 'Your gold vein pays {n} resources of your choice ({picked}/{n} chosen).', due, { picked })}</p>
      ${rows}
      <div class="modal-actions"><button class="primary" data-action="gold-confirm" ${picked === due ? '' : 'disabled'}>${t('Take them')}</button></div>`,
      'gold-modal',
    );
  }

  private modalSteal(): string {
    const g = this.g;
    const buttons = g
      .stealTargets()
      .map(
        (pid) => `<button class="choice" data-action="steal" data-arg="${pid}" style="--pc:${g.players[pid].color}">
          <span class="avatar">${esc(g.players[pid].name.slice(0, 1).toUpperCase())}</span>${esc(g.players[pid].name)} <small>${tn('{n} card', '{n} cards', handSize(g.players[pid]))}</small></button>`,
      )
      .join('');
    const sea = g.raider === 'maelstrom';
    return this.wrapModal('steal', 
      `<h2>${sea ? `${art('maelstrom')} ${t('Raid a ship')}` : `${art('storm')} ${t('Rob a neighbor')}`}</h2><p>${sea ? t('Take 1 random card from a player sailing beside the Sea Robber:') : t('Take 1 random card from:')}</p><div class="choices">${buttons}</div>`,
    );
  }

  /** Informer: the other player's hall cards, face up for me alone, to take the one I want. */
  private modalInformer(): string {
    const g = this.g;
    const o = g.informerFrom === null ? null : g.players[g.informerFrom];
    if (!o) return '';
    const cards = [...new Set(o.hallCards)]
      .map((c) => {
        const n = o.hallCards.filter((x) => x === c).length;
        return `<button class="choice-card" data-action="informer-take" data-arg="${c}" style="border-color:${HALL_INFO[HALL_CARD_INFO[c].hall].color}">
          <span class="choice-icon">${art(c)}</span><b>${hallCardName(c)}${n > 1 ? ` ×${n}` : ''}</b><small>${hallCardText(c)}</small></button>`;
      })
      .join('');
    return this.wrapModal(
      'informer',
      `<h2>${art('informer')} ${hallCardName('informer')}</h2><p>${tHtml('{name}’s hall cards: take the one you want.', { name: `<b>${esc(o.name)}</b>` })}</p><div class="choice-cards informer-cards">${cards}</div>`,
    );
  }

  /** A card came when the hand of hall cards was full: the player gives up one of them (the new one too), back under its deck. */
  private modalHallDrop(): string {
    const cards = this.me.hallCards;
    const limit = cards.length - this.me.hallDrop;
    const sel = this.dropSel !== null && this.dropSel < cards.length ? this.dropSel : null;
    const list = cards
      .map(
        (c, i) => `<button class="choice-card${sel === i ? ' sel' : ''}" data-action="hall-drop-pick" data-arg="${i}" style="border-color:${HALL_INFO[HALL_CARD_INFO[c].hall].color}">
          ${i === cards.length - 1 ? `<span class="new-tag">${t('New card')}</span>` : ''}<span class="choice-icon">${art(c)}</span><b>${hallCardName(c)}</b><small>${hallCardText(c)}</small></button>`,
      )
      .join('');
    const confirm =
      sel === null
        ? `<button class="primary" disabled>${t('Give up a card')}</button>`
        : `<button class="primary" data-action="hall-drop-confirm">${tHtml('Give up {card}', { card: `<b>${hallCardName(cards[sel])}</b>` })}</button>`;
    return this.wrapModal(
      'hall-drop',
      `<h2>${t('Your hand of hall cards is full')}</h2><p>${t('You may hold {n} hall cards. Pick one to give up (the new one counts too): it goes back under its deck.', { n: limit })}</p>
      <div class="choice-cards drop-cards">${list}</div><div class="modal-actions">${confirm}</div>`,
    );
  }

  private modalTrade(): string {
    const tab = this.tradeTab;
    const tabs = `<div class="tabs">
      <button class="${tab === 'players' ? 'sel' : ''}" data-action="trade-tab" data-arg="players">${art('trade')} ${t('Players')}</button>
      <button class="${tab === 'bank' ? 'sel' : ''}" data-action="trade-tab" data-arg="bank">${art('bank')} ${t('Bank & harbors')}</button></div>`;
    return this.wrapModal('trade', 
      `<div class="modal-head"><h2>${t('Trade')}</h2><button class="ghost icon-btn" data-action="close" aria-label="${t('Close')}">✕</button></div>
      ${tabs}
      ${tab === 'players' ? this.tradePlayers() : this.tradeBank()}`,
      'wide trade-modal',
    );
  }

  private tradePlayers(): string {
    const g = this.g;
    const d = this.draft;
    const own = g.tradeOffer && g.tradeOffer.from === this.meId ? g.tradeOffer : null;
    if (own) {
      const rows = g.players
        .filter((p) => p.id !== this.meId)
        .map((p) => {
          const r = own.responses[p.id];
          const status =
            r === 'accept'
              ? `<button class="primary small" data-action="confirm-trade" data-arg="${p.id}">✓ ${t('Trade with {name}', { name: p.name })}</button>`
              : r === 'decline'
                ? `<span class="resp no">✕ ${t('declined')}</span>`
                : `<span class="resp wait"><span class="spinner"></span> ${t('thinking…')}</span>`;
          return `<li style="--pc:${p.color}"><span class="avatar">${esc(p.name.slice(0, 1).toUpperCase())}</span><span class="seat-name">${esc(p.name)}</span>${status}</li>`;
        })
        .join('');
      return `
        <div class="offer-summary">
          <div class="offer-side"><small>${t('You give')}</small><div class="mini-cards res-row">${dealCards(own.give)}</div></div>
          <span class="offer-arrow">⇄</span>
          <div class="offer-side"><small>${t('You get')}</small><div class="mini-cards res-row">${dealCards(own.get)}</div></div>
        </div>
        <ul class="offer-responses">${rows}</ul>
        <div class="modal-actions"><button data-action="cancel-offer">${t('Withdraw offer')}</button></div>`;
    }
    const other = g.tradeOffer && g.tradeOffer.from !== this.meId ? g.players[g.tradeOffer.from] : null;
    const canOffer = g.tradeOpen() && g.mayOffer(this.meId) && !other && (g.rules.rushMode || this.myTurn);
    let note = '';
    if (other) note = t('{name}’s offer is on the table. Answer it first.', { name: other.name });
    else if (!canOffer)
      note = !g.rules.rushMode
        ? t('Deals with other players happen on your own turn, after the roll.')
        : g.phase === 'discard'
          ? t('Deals wait until everyone has discarded.')
          : t('Deals can be made once the dice are rolled.');

    // Guards & Raiders: goods can be part of a deal too, on a row after the five resources.
    const kinds: TradeCard[] = g.rules.raiders ? [...TRADE_CARDS] : [...RESOURCES];
    const side = (which: 'give' | 'get') =>
      kinds.map((r) => {
        const n = d[which][r];
        const have = isGood(r) ? this.me.goods[r] : this.me.hand[r];
        const off = which === 'give' && have === 0;
        return `<div class="trade-card ${n ? 'picked' : ''} ${off ? 'off' : ''} ${isGood(r) ? 'good' : ''} ${r === GOODS[0] ? 'first-good' : ''}" style="--c:${tradeInfo(r).color}">
          <button class="tc-face" data-action="trade-step" data-arg="${which}:+:${r}" ${off ? 'disabled' : ''} title="${tradeName(r)}">
            <span class="icon">${tradeIcon(r)}</span>${which === 'give' ? `<small>${t('have {n}', { n: have })}</small>` : `<small>${tradeName(r)}</small>`}
          </button>
          ${n ? `<span class="tc-count">${n}</span><button class="tc-minus" data-action="trade-step" data-arg="${which}:-:${r}" aria-label="−">−</button>` : ''}
        </div>`;
      }).join('');
    const ready = dealCount(d.give) > 0 && dealCount(d.get) > 0;
    return `
      <p class="muted">${t('Click cards to add them to the deal. Everyone sees your offer; you choose who to trade with.')}</p>
      <div class="trade-row"><h4>${t('You give')}</h4><div class="trade-cards res-row">${side('give')}</div></div>
      <div class="trade-row"><h4>${t('You get')}</h4><div class="trade-cards res-row">${side('get')}</div></div>
      ${note ? `<p class="hint">${note}</p>` : ''}
      <div class="modal-actions">
        <button data-action="trade-clear" ${dealCount(d.give) + dealCount(d.get) ? '' : 'disabled'}>${t('Clear')}</button>
        <button class="primary" data-action="offer" ${ready && canOffer ? '' : 'disabled'}>${art('trade')} ${t('Offer to everyone')}</button>
      </div>`;
  }

  private tradeBank(): string {
    const g = this.g;
    const d = this.draft;
    const can = this.canBuild;
    // Guards & Raiders: goods trade at the bank too, after the five resources.
    const kinds: TradeCard[] = g.rules.raiders ? [...RESOURCES, ...GOODS] : [...RESOURCES];
    const have = (x: TradeCard) => (isGood(x) ? this.me.goods[x] : this.me.hand[x]);
    const give = kinds
      .map((x) => {
        const ratio = g.tradeRatio(this.meId, x);
        const ok = can && have(x) >= ratio;
        return `<button class="bank-card ${isGood(x) ? 'good' : ''} ${x === GOODS[0] ? 'first-good' : ''} ${d.bankGive === x ? 'sel' : ''} ratio-${ratio}" style="--c:${tradeInfo(x).color}" data-action="bank-give" data-arg="${x}" ${ok ? '' : 'disabled'} title="${tradeName(x)}">
        <span class="icon">${tradeIcon(x)}</span><b class="ratio">${ratio}:1</b><small>${t('have {n}', { n: have(x) })}</small></button>`;
      })
      .join('');
    const get = kinds
      .map((x) => {
        const stock = isGood(x) ? null : g.bank[x];
        const ok = can && (stock === null || stock > 0) && d.bankGive !== x;
        return `<button class="bank-card ${isGood(x) ? 'good' : ''} ${x === GOODS[0] ? 'first-good' : ''} ${d.bankGet === x ? 'sel' : ''}" style="--c:${tradeInfo(x).color}" data-action="bank-get" data-arg="${x}" ${ok ? '' : 'disabled'} title="${tradeName(x)}">
        <span class="icon">${tradeIcon(x)}</span><small>${stock === null || this.bankHidden() ? tradeName(x) : t('bank {n}', { n: stock })}</small></button>`;
      })
      .join('');
    const max = this.bankMax();
    const qty = Math.min(d.bankQty, Math.max(1, max));
    let summary = `<span class="muted">${t('Pick what to give and what to get.')}</span>`;
    if (d.bankGive && d.bankGet && max > 0) {
      const ratio = g.tradeRatio(this.meId, d.bankGive);
      summary = `<div class="bank-deal">
        <div class="mini-cards">${tradeCards(d.bankGive, ratio * qty)}</div><span class="offer-arrow">→</span><div class="mini-cards">${tradeCards(d.bankGet, qty)}</div>
        <span class="stepper"><button data-action="bank-qty" data-arg="-" ${qty > 1 ? '' : 'disabled'}>−</button><b>×${qty}</b><button data-action="bank-qty" data-arg="+" ${qty < max ? '' : 'disabled'}>+</button></span></div>`;
    }
    const goodsNote = g.rules.raiders
      ? ` ${t('Goods trade 4:1 as well, or 2:1 once your Harbor Hall reaches level 3, which also makes every resource 3:1.')}`
      : '';
    return `
      ${can ? '' : `<p class="hint">${t('You can trade with the bank on your turn after the roll (any time in Rush mode).')}</p>`}
      <p class="muted">${t('Harbors you have settled improve your rates: 3:1 for any resource, 2:1 for their own.')}${goodsNote}</p>
      <div class="trade-row"><h4>${t('Give')}</h4><div class="bank-cards res-row">${give}</div></div>
      <div class="trade-row"><h4>${t('Get')}</h4><div class="bank-cards res-row">${get}</div></div>
      <div class="bank-summary">${summary}</div>
      <div class="modal-actions"><button class="primary" data-action="bank-confirm" ${d.bankGive && d.bankGet && max > 0 ? '' : 'disabled'}>${art('bank')} ${t('Trade with the bank')}</button></div>`;
  }

  private modalWindfall(): string {
    const picks = this.windfallPicks;
    const chips = RESOURCES.map(
      (r) => `<button class="chip" data-action="windfall-pick" data-arg="${r}" ${picks.length < 2 && this.g.bank[r] > picks.filter((p) => p === r).length ? '' : 'disabled'}>${icon(r)}<small>${resName(r)}</small></button>`,
    ).join('');
    return this.wrapModal('windfall', `
      <h2>${art('windfall')} ${cardName('windfall')}</h2><p>${t('Pick any 2 resources from the bank.')}</p>
      <div class="chips res-row">${chips}</div>
      <p class="picks">${picks.map((r) => icon(r)).join(' ') || '&nbsp;'}</p>
      <div class="modal-actions">
        <button data-action="close">${t('Cancel')}</button>
        <button data-action="windfall-reset" ${picks.length ? '' : 'disabled'}>${t('Clear')}</button>
        <button class="primary" data-action="windfall-confirm" ${picks.length === 2 ? '' : 'disabled'}>${t('Take them')}</button>
      </div>`);
  }

  private modalEmbargo(): string {
    const chips = RESOURCES.map((r) => `<button class="chip" data-action="embargo" data-arg="${r}">${icon(r)}<small>${resName(r)}</small></button>`).join('');
    return this.wrapModal('embargo', `
      <h2>${art('embargo')} ${cardName('embargo')}</h2><p>${cardText('embargo')}</p>
      <div class="chips res-row">${chips}</div>
      <div class="modal-actions"><button data-action="close">${t('Cancel')}</button></div>`);
  }

  private modalRules(): string {
    const g = this.g;
    const r = g.rules;
    const cards = (Object.keys(CARD_INFO) as CardType[]).map((c) => `<li>${art(c)} <b>${cardName(c)}</b>: ${cardText(c)}</li>`).join('');
    const sea = g.board.seafaring;
    const fog = g.board.hexes.some((h) => h.kind === 'fog') || g.board.map === 'cloudbank' || (g.board.theme !== undefined && THEME_INFO[g.board.theme].fog);
    const gold = fog || g.board.hexes.some((h) => h.terrain === 'gold');
    const timer = (this.session.online?.room().options.turnTimer ?? this.session.turnTimer ?? 0) > 0;
    const chips = [
      this.mapLabel(),
      r.rushMode ? `${art('rush')} ${t('Rush mode')}` : '',
      r.raiders ? `${art('guard')} ${t('Knights & Raiders')}` : '',
      t('{n} VP to win', { n: r.targetVp }),
      t('Discard limit: {n}', { n: r.discardLimit }),
      r.dice === 'balanced' ? t('Balanced dice') : r.dice === 'physics' ? t('3D rolling') : t('Random dice'),
      r.gentleStorm && !r.raiders ? t('Nice Robber') : '',
      r.luckyDoubles ? t('Lucky doubles') : '',
      r.twoTwelve ? t('2 & 12 together') : '',
      r.bankCards ? t('Bank: {n} of each', { n: r.bankCards }) : '',
      r.hideBank ? t('Bank counts hidden') : '',
      r.devDeck && !r.raiders ? t('{n} development cards', { n: CARD_TYPES.reduce((n, c) => n + r.devDeck![c], 0) }) : '',
      timer ? `${art('timer')} ${t('Timed turns')}` : '',
    ].filter(Boolean);
    const li = (title: string, body: string) => `<li><b>${title}</b> ${body}</li>`;
    const row = (kind: BuildKind, name: string, note: string) => `<tr><td>${name}</td><td><span class="costs res-row">${costChips(kind)}</span></td><td>${note}</td></tr>`;
    return this.wrapModal('rules', 
      `
      <div class="modal-head"><h2>${t('How to play')}</h2><button class="ghost icon-btn" data-action="close" aria-label="${t('Close')}">✕</button></div>
      <p>${r.rushMode ? t('Every match is a freshly grown island. First to {n} victory points wins the moment they reach it.', { n: r.targetVp }) : t('Every match is a freshly grown island. First to {n} victory points on their own turn wins.', { n: r.targetVp })}</p>
      <div class="rules-summary">${chips.map((c) => `<span class="rule-chip">${c}</span>`).join('')}</div>
      <ul class="rules-list">
        ${
          r.rushMode
            ? li(
                `${art('rush')} ${t('Rush mode:')}`,
                r.dice === 'physics'
                  ? r.raiders
                    ? t('the bots’ dice roll by themselves at the start of their turns; players throw their own. Everyone may build and trade with the bank or with each other at any time.')
                    : t('the bots’ dice roll by themselves at the start of their turns; players throw their own. Everyone may build, buy and play development cards, and trade with the bank or with each other, at any time. Two Resources and Monopoly can be played even on other players’ turns.')
                  : r.raiders
                    ? t('the dice roll by themselves at the start of every turn. Everyone may build and trade with the bank or with each other at any time.')
                    : t('the dice roll by themselves at the start of every turn. Everyone may build, buy and play development cards, and trade with the bank or with each other, at any time. Two Resources and Monopoly can be played even on other players’ turns.'),
              )
            : ''
        }
        ${
          r.raiders
            ? li(t('Setup:'), t('each player places a settlement and a road, then a city and a road in reverse order. Your city pays out at once.'))
            : li(t('Setup:'), t('each player places a settlement and a road, then again in reverse order. Your second settlement pays out at once.'))
        }
        ${li(t('Rolling:'), t('every tile showing the dice total pays its resource to each touching settlement (1) and city (2).'))}
        ${li(t('When the bank runs short:'), t('the player who rolled is paid first, then the others in turn order, as long as it lasts.'))}
        ${r.luckyDoubles ? li(t('Lucky doubles:'), t('roll doubles and every producing tile pays out twice.')) : ''}
        ${r.twoTwelve ? li(t('2 & 12 together:'), t('one tile carries both the 2 and the 12 and pays out when either is rolled; no tile has a 2 or a 12 alone. The tile this frees up gets a random number from 3 to 11.')) : ''}
        ${li(t('A 7 brings the Robber:'), t('anyone holding more cards than the discard limit ({n}) discards half; the roller moves the Robber to a land tile (it stops producing) and robs a neighbor.', { n: r.discardLimit }))}
        ${sea ? li(`${art('maelstrom')} ${t('The Sea Robber:')}`, t('on a sea map the roller may instead send the Sea Robber to a sea tile: no ship can sail its waters, and the roller robs a player with a ship beside it.')) : ''}
        ${r.gentleStorm && !r.raiders ? li(t('Nice Robber:'), t('players with {n} VP or less can’t be targeted or robbed.', { n: GENTLE_STORM_VP })) : ''}
        ${gold ? li(`${art('gold')} ${t('Gold Vein:')}`, t('pays out like any tile, but you pick which resource each card is.')) : ''}
        ${r.dice === 'balanced' ? li(t('Balanced dice:'), t('rolls are drawn from a shuffled deck of all 36 outcomes, so every number shows up close to its odds.')) : ''}
        ${r.dice === 'physics' ? li(t('3D rolling:'), t('when it is your turn to roll, the dice wait on the board for you. Grab them with the mouse or a finger and shake them: they knock about in your hand. Let go and they fly onto the board; how they bounce and land decides the roll (with Knights & Raiders the event die is thrown with them). Once they have shown the roll they go. Nobody throws for you, except the turn timer when time runs out.')) : ''}
        ${li(t('Building:'), sea ? t('settlements need a free corner on your road or ship, at least two steps from any other building.') : t('settlements need a free corner on your road, at least two steps from any other building.'))}
        ${li(t('Trading:'), t('4:1 with the bank, 3:1 or 2:1 at harbors you’ve settled, or offer a deal to everyone and pick who to trade with.'))}
        ${li(t('Bonuses:'), r.raiders ? t('Longest Road (5+ in a chain) is worth 2 VP.') : t('Longest Road (5+ in a chain) and Warden (3+ Knights played) are worth 2 VP each.'))}
        ${sea ? li(t('Ships'), t('sail on open water from your coastal buildings or your other ships. A chain switches between roads and ships only at your own building.')) : ''}
        ${sea ? li(t('Landfall:'), t('your first settlement on each island you didn’t start on is worth +1 VP.')) : ''}
        ${fog ? li(t('Clouds:'), t('build a road or ship next to a cloud tile to uncover it. Land you uncover gives you 1 of its resource (gold lets you pick).')) : ''}
        ${timer ? li(t('Timed turns:'), t('when the clock runs out, the game plays your move for you.')) : ''}
      </ul>
      ${
        r.raiders
          ? `<h3>${art('guard')} ${t('Knights & Raiders')}</h3><ul class="rules-list">
          ${li(t('The fleet:'), t('an event die rolls with the dice, one of which is red. Half its faces move the raider fleet one step, the other half show a hall. When the fleet reaches the island ({n} steps), the raiders attack.', { n: RAID.track }))}
          ${li(t('Strength and defense:'), t('the raiders are as strong as the number of cities on the board. The defense is the total rank of all ready knights.'))}
          ${li(t('A quiet start:'), t('until the raiders first attack, a rolled 7 is rolled again (no Robber, no discards), and the Robber spares everyone: when a knight or a card moves it, it can only go to a tile with no other player’s buildings beside it, and nobody can be robbed.'))}
          ${li(t('Victory:'), t('if the defense holds, the strongest defender becomes Defender of the Isle (+1 VP). A tie: nobody gets the point; each top defender picks 1 resource of their choice instead.'))}
          ${li(t('Defeat:'), t('the weakest defenders who own cities lose one: it falls back to a settlement. A city without a wall goes first; a wall falls with its city.'))}
          ${li(t('Knights:'), t('recruit them on corners your roads reach, promote them (rank 3 needs Watch Hall level 3) and ready them with wheat. After an attack every knight must be readied again.'))}
          ${li(t('Knight limits:'), t('each player may have up to {a} knights of rank 1, {b} of rank 2 and {c} of rank 3 at a time.', { a: guardLimit(r.pieces, 1), b: guardLimit(r.pieces, 2), c: guardLimit(r.pieces, 3) }))}
          ${li(t('Chase:'), t('on your turn a ready knight next to the Robber can drive it to another tile, robbing as usual.'))}
          ${li(t('Walls:'), t('each one around a city of yours raises your own discard limit by {n} (up to {max} walls). They do not hold off the raiders.', { n: RAID.palisadeLimit, max: RAID.palisades }))}
          </ul>
          <h3>${art('crown')} ${t('Goods & Halls')}</h3><ul class="rules-list">
          ${li(t('Goods:'), `${t('A city on one of these tiles makes 1 resource and 1 good instead of 2 resources:')} ${goodsSources()}.`)}
          ${li(t('Halls:'), t('each player has three, each with {top} levels. Raising one to level n costs n of its good. Level {a} unlocks its ability; the first player to reach level {c} takes its crown (+{vp} VP), and the first to reach level {top} takes the crown from a holder still below it.', { a: HALL.ability, c: HALL.crownAt, top: HALL.max, vp: HALL.crownVp }))}
          ${HALLS.map((h) => li(`${art(h)} ${hallName(h)}:`, `${art(HALL_INFO[h].good)} ${goodName(HALL_INFO[h].good)} · ${hallAbility(h)}`)).join('')}
          ${li(t('Hall cards:'), t('when the event die shows a hall, everyone whose level in it reaches the red die draws one of its cards: level n draws on a red 1 to n + 1 (at most {n} in hand). Victory point cards are shown at once. Play the others on your turn after the roll, as many as you like.', { n: HALL.hand }))}
          </ul>
          ${HALLS.map(
            (h) => `<h4>${art(h)} ${t('{hall} cards', { hall: hallName(h) })}</h4><ul class="rules-list compact">${(HALL_CARDS as readonly HallCard[])
              .filter((c) => HALL_CARD_INFO[c].hall === h)
              .map((c) => `<li>${art(c)} <b>${hallCardName(c)}</b> <small>×${HALL_CARD_INFO[c].count}</small>: ${hallCardText(c)}</li>`)
              .join('')}</ul>`,
          ).join('')}`
          : ''
      }
      <h3>${t('Costs')}</h3>
      <table class="costs-table">
        ${row('road', t('Road'), t('Connects your network'))}
        ${sea ? row('ship', t('Ship'), t('Carries your network across water')) : ''}
        ${row('outpost', t('Settlement'), t('1 VP'))}
        ${row('stronghold', t('City'), t('Upgrades a settlement: 2 VP, double yield'))}
        ${r.raiders ? '' : row('card', t('Development card'), t('Draw from the development deck'))}
        ${r.raiders ? row('guard', t('Knight'), t('Rank 1 knight on a corner your road reaches')) + row('promote', t('Promote'), t('Raise a knight one rank')) + row('activate', t('Ready'), t('A ready knight defends and can chase the Robber')) + row('palisade', t('Wall'), t('Around a city: +{n} to your discard limit', { n: RAID.palisadeLimit })) : ''}
      </table>
      ${r.raiders ? '' : `<h3>${t('Development cards')}</h3><ul class="rules-list">${cards}</ul>`}
      <div class="modal-actions"><button class="primary" data-action="close">${t('Got it')}</button></div>`,
      'wide',
    );
  }

  private modalOver(): string {
    const g = this.g;
    const winner = g.players[g.winner!];
    const online = this.session.online;
    const tab = this.overTab;
    const title = winner.id === this.meId ? `${art('landmark')} ${t('Victory!')}` : `${art('crown')} ${t('{name} wins', { name: winner.name })}`;
    let buttons = `<button data-action="view-board">${t('View board')}</button>`;
    if (!online) buttons += `<button class="primary" data-action="new-game">${t('New game')}</button>`;
    else if (online.room().host === online.room().you) buttons += `<button class="primary" data-action="lobby">${t('Back to lobby')}</button>`;
    else buttons += `<span class="muted">${t('Waiting for the host to start another round…')}</span><button data-action="leave">${t('Leave')}</button>`;
    const tabs = (['score', 'stats', 'dice'] as const)
      .map((id) => `<button class="${tab === id ? 'sel' : ''}" data-action="over-tab" data-arg="${id}">${{ score: `${art('honor')} ${t('Score')}`, stats: `${art('stats')} ${t('Statistics')}`, dice: `${art('dice')} ${t('Dice')}` }[id]}</button>`)
      .join('');
    const body = tab === 'score' ? this.overScore() : tab === 'stats' ? this.overStats() : this.overDice();
    return this.wrapModal('over', 
      `<div class="over-hero" style="--pc:${winner.color}"><h2>${title}</h2><p>${tn('The island is claimed after {n} turn.', 'The island is claimed after {n} turns.', g.turn)}</p></div>
      <div class="tabs">${tabs}</div>
      <div class="over-body">${body}</div>
      <div class="modal-actions">${buttons}</div>`,
      `wide over-modal seats-${g.players.length}`,
    );
  }

  private ranked() {
    const g = this.g;
    return [...g.players].sort((a, b) => g.vp(b.id) - g.vp(a.id) || (a.id === g.winner ? -1 : b.id === g.winner ? 1 : 0));
  }

  private overScore(): string {
    const g = this.g;
    const cols: Array<{ key: keyof ReturnType<typeof g.vpBreakdown>; head: string; title: string; show: boolean }> = [
      { key: 'outposts', head: art('outpost'), title: t('Settlements'), show: true },
      { key: 'strongholds', head: art('stronghold'), title: t('Cities'), show: true },
      // Victory point cards and the Warden come from development cards, which Guards & Raiders doesn't have.
      { key: 'landmarks', head: art('landmark'), title: t('VP cards'), show: !g.rules.raiders },
      { key: 'longestRoad', head: art('road'), title: t('Longest Road'), show: true },
      { key: 'warden', head: art('scout'), title: t('Warden'), show: !g.rules.raiders },
      { key: 'landfalls', head: art('island'), title: t('Landfalls'), show: g.board.seafaring },
      { key: 'defender', head: art('guard'), title: t('Defender'), show: g.rules.raiders },
      { key: 'crowns', head: art('crown'), title: t('Crowns'), show: g.rules.raiders },
      { key: 'honors', head: art('honor'), title: t('Honors'), show: g.rules.raiders },
      { key: 'peddler', head: art('peddler'), title: hallCardName('peddler'), show: g.rules.raiders },
    ];
    const shown = cols.filter((c) => c.show);
    const head = shown.map((c) => `<th title="${c.title}"><span class="th-icon">${c.head}</span><small>${c.title}</small></th>`).join('');
    const rows = this.ranked()
      .map((p, i) => {
        const b = g.vpBreakdown(p.id);
        const cells = shown.map((c) => `<td class="${b[c.key] ? '' : 'zero'}">${b[c.key]}</td>`).join('');
        return `<tr class="${p.id === g.winner ? 'winner' : ''}" style="--pc:${p.color}">
          <td class="rank">${p.id === g.winner ? art('crown') : i + 1}</td>
          <td class="who"><span class="avatar">${esc(p.name.slice(0, 1).toUpperCase())}</span>${esc(p.name)}${p.id === this.meId ? ` <em>${t('(you)')}</em>` : ''}</td>
          ${cells}<td class="total">${b.total}</td></tr>`;
      })
      .join('');
    return `<div class="table-scroll"><table class="score-table">
      <thead><tr><th></th><th>${t('Player')}</th>${head}<th class="total">${t('Total')}</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
  }

  private overStats(): string {
    const g = this.g;
    const players = this.ranked();
    const s = (p: { id: number }) => g.stats[p.id];
    const sum = (m: ResourceMap) => resCount(m);
    const rows: Array<[string, (p: (typeof players)[number]) => string]> = [
      [`${art('dice')} ${t('Dice rolls (7s)')}`, (p) => `${s(p).rolls} <small>(${s(p).sevens})</small>`],
      [`${art('hand')} ${t('Cards from dice')}`, (p) => `<b>${sum(s(p).produced)}</b>`],
      [t('…by resource'), (p) => `<span class="res-line">${bundle(s(p).produced)}</span>`],
      [`${art('gift')} ${t('Other cards gained')}`, (p) => String(s(p).received)],
      [`${art('dagger')} ${t('Cards stolen')}`, (p) => String(s(p).stolen)],
      [`${art('skull')} ${t('Cards lost to robbers')}`, (p) => String(s(p).lost)],
      [`${art('storm')} ${t('Cards discarded')}`, (p) => String(s(p).discarded)],
      [`${art('bank')} ${t('Bank trades')}`, (p) => String(s(p).bankTrades)],
      [`${art('trade')} ${t('Player trades')}`, (p) => String(s(p).playerTrades)],
      ...(g.rules.raiders
        ? ([[`${art('hallcard')} ${t('Hall cards played')}`, (p) => String(s(p).hallCardsPlayed ?? 0)]] as Array<[string, (p: (typeof players)[number]) => string]>)
        : ([
            [`${art('card')} ${t('Dev cards bought')}`, (p) => String(s(p).cardsBought)],
            [`${art('cardplay')} ${t('Dev cards played')}`, (p) => String(s(p).cardsPlayed)],
          ] as Array<[string, (p: (typeof players)[number]) => string]>)),
      [`${art('road')} ${t('Roads built')}`, (p) => String(s(p).built.road)],
      ...(g.board.seafaring ? [[`${art('ship')} ${t('Ships built')}`, (p: (typeof players)[number]) => String(s(p).built.ship)] as [string, (p: (typeof players)[number]) => string]] : []),
      [`${art('outpost')} ${t('Settlements built')}`, (p) => String(s(p).built.outpost)],
      [`${art('stronghold')} ${t('Cities built')}`, (p) => String(s(p).built.stronghold)],
      ...(g.rules.raiders
        ? ([
            [`${art('guard')} ${t('Knights recruited')}`, (p) => String(s(p).built.guard)],
            [`${art('crate')} ${t('Goods made')}`, (p) => String(s(p).goods ?? 0)],
            [`${art('halls')} ${t('Hall levels')}`, (p) => String(HALLS.reduce((n, h) => n + p.halls[h], 0))],
          ] as Array<[string, (p: (typeof players)[number]) => string]>)
        : []),
    ];
    // The highest number in each row stands out.
    const body = rows
      .map(([label, cell]) => {
        const values = players.map((p) => cell(p));
        const nums = values.map((v) => Number(v.replace(/<[^>]+>/g, '').split(' ')[0]));
        const top = Math.max(...nums.filter((n) => !Number.isNaN(n)));
        return `<tr><th>${label}</th>${values.map((v, i) => `<td class="${top > 0 && nums[i] === top ? 'best' : ''}">${v}</td>`).join('')}</tr>`;
      })
      .join('');
    const head = players.map((p) => `<th style="--pc:${p.color}"><span class="avatar">${esc(p.name.slice(0, 1).toUpperCase())}</span><small>${esc(p.name)}</small></th>`).join('');
    return `<div class="table-scroll"><table class="stats-table"><thead><tr><th></th>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  private overDice(): string {
    const g = this.g;
    const total = g.rollCounts.reduce((a, b) => a + b, 0);
    const max = Math.max(1, ...g.rollCounts, ...WAYS.map((w) => (total * w) / 36));
    const bars = g.rollCounts
      .slice(2)
      .map((n, i) => {
        const sum = i + 2;
        const expected = (total * WAYS[sum]) / 36;
        return `<div class="bar ${sum === 7 ? 'seven' : ''}" title="${t('{n} rolled {count} times (expected {exp})', { n: sum, count: n, exp: expected.toFixed(1) })}">
          <div class="col"><div class="fill" style="height:${(n / max) * 100}%"></div><div class="expect" style="bottom:${(expected / max) * 100}%"></div></div>
          <span>${sum}</span><small>${n}</small></div>`;
      })
      .join('');
    return `<div class="histogram">${bars}</div>
      <p class="muted center">${tn('{n} roll in all.', '{n} rolls in all.', total)} <span class="legend-expect"></span> ${t('expected')}</p>`;
  }
}
