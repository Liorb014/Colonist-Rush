import { botNeedsToAct, botStep, timeOut } from '../game/ai';
import { TurnClock } from '../game/clock';
import type { Game } from '../game/game';
import { throwShowMs } from '../game/dice3d';
import type { Action, DiceThrow } from '../game/types';
import type { ChatEntry, RoomView } from '../net/protocol';

/** Extra hooks the game screen gets when playing online. */
export interface OnlineHooks {
  room(): RoomView;
  chat(): ChatEntry[];
  connected(): boolean;
  /** True while the server is stopping for an update and the game is on its way to the next one. */
  updating(): boolean;
  /** When the turn timer runs out (Date.now() clock), or null when no timer is running. */
  deadline(): number | null;
  sendChat(text: string): void;
  sendReaction(emoji: string): void;
  /** Calls `fn` with each reaction as it comes: the seat (player index) and the emoji. */
  onReaction(fn: (seat: number, emoji: string) => void): () => void;
  backToLobby(): void;
  leave(): void;
  /** Fires when the room, chat or connection changes. */
  subscribe(fn: () => void): () => void;
}

/** What the game screen talks to: a game to draw, and a way to send moves. */
export interface Session {
  readonly game: Game;
  /** The player index this screen controls. */
  readonly me: number;
  /** Local sessions apply moves at once and throw GameError on bad ones; online sessions report errors through onError. */
  send(action: Action): void;
  subscribe(fn: () => void): () => void;
  onError(fn: (message: string) => void): () => void;
  destroy(): void;
  /** Bot speed control (local games only). */
  speed?: { value(): number; cycle(): void };
  online?: OnlineHooks;
  /** Seconds per turn in a local game (online games keep it in the room). */
  readonly turnTimer?: number;
  /** When the turn timer runs out (Date.now() clock), or null when no timer is running. */
  deadline(): number | null;
}

/** A game against bots that runs entirely in the browser. */
export class LocalSession implements Session {
  readonly speed = {
    value: () => this.speedValue,
    cycle: () => {
      this.speedValue = this.speedValue >= 4 ? 1 : this.speedValue * 2;
    },
  };
  private speedValue = 1;
  private botTimer: number | null = null;
  /** 3D rolling: the last throw, and when the board will have shown it (bots wait till then). */
  private throwSeen: DiceThrow | null = null;
  private throwUntil = 0;
  private destroyed = false;
  private readonly unsubscribe: () => void;
  private readonly clock = new TurnClock((late) => timeOut(this.game, late));

  /** @param turnTimer seconds per turn for the human player; 0 for no limit */
  constructor(
    readonly game: Game,
    readonly me: number,
    readonly turnTimer = 0,
  ) {
    this.unsubscribe = game.subscribe(() => this.onChange());
    this.onChange();
  }

  deadline(): number | null {
    return this.clock.deadline;
  }

  private onChange(): void {
    if (this.destroyed) return;
    const th = this.game.lastThrow;
    if (th && th !== this.throwSeen) {
      this.throwSeen = th;
      this.throwUntil = Date.now() + throwShowMs(th);
    }
    this.clock.update(this.game, this.turnTimer);
    this.scheduleBots();
  }

  send(action: Action): void {
    this.game.apply(this.me, action);
  }

  subscribe(fn: () => void): () => void {
    return this.game.subscribe(fn);
  }

  onError(): () => void {
    return () => {};
  }

  destroy(): void {
    this.destroyed = true;
    this.clock.stop();
    if (this.botTimer !== null) clearTimeout(this.botTimer);
    this.unsubscribe();
  }

  private scheduleBots(): void {
    const g = this.game;
    if (this.destroyed || this.botTimer !== null || !botNeedsToAct(g)) return;
    const base =
      g.tradeOffer && !g.currentPlayer.isBot
        ? 450
        : g.phase === 'setup'
          ? 450
          : g.phase === 'roll'
            ? 750
            : g.phase === 'discard'
              ? 300
              : 600;
    this.botTimer = window.setTimeout(() => {
      this.botTimer = null;
      try {
        botStep(g);
      } catch (err) {
        console.error('Bot error', err);
        try {
          if ((g.phase === 'main' || g.phase === 'trailblazer') && g.currentPlayer.isBot) g.endTurn();
        } catch {
          // leave it for the next tick
        }
      }
      this.scheduleBots();
    }, base / this.speedValue + Math.max(0, this.throwUntil - Date.now()));
  }
}
