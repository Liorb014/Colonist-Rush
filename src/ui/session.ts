import { botNeedsToAct, botStep } from '../game/ai';
import type { Game } from '../game/game';
import type { Action } from '../game/types';
import type { ChatEntry, RoomView } from '../net/protocol';

/** Extra hooks the game screen gets when playing online. */
export interface OnlineHooks {
  room(): RoomView;
  chat(): ChatEntry[];
  connected(): boolean;
  /** When the turn timer runs out (Date.now() clock), or null when no timer is running. */
  deadline(): number | null;
  sendChat(text: string): void;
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
  private destroyed = false;
  private readonly unsubscribe: () => void;

  constructor(
    readonly game: Game,
    readonly me: number,
  ) {
    this.unsubscribe = game.subscribe(() => this.scheduleBots());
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
          if (g.phase === 'main' || g.phase === 'trailblazer') g.endTurn();
        } catch {
          // leave it for the next tick
        }
      }
      this.scheduleBots();
    }, base / this.speedValue);
  }
}
