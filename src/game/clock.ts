import type { Game } from './game';

/** Seconds a player gets per turn; 0 means no limit. */
export const TURN_TIMERS = [0, 30, 45, 60, 90, 120, 180, 300] as const;

/**
 * The turn timer, for online rooms and games against bots alike. Each turn
 * (or setup placement) gets one deadline. A discard gets its own shorter
 * clock, and time spent waiting on discards does not count against the turn.
 * Bots are never timed.
 */
export class TurnClock {
  /** When the player(s) the game is waiting on run out of time, or null when no clock is running. */
  deadline: number | null = null;
  private handle: ReturnType<typeof setTimeout> | null = null;
  private key = '';
  private turnDeadline = 0;
  private discardDeadline = 0;
  private discardSince: number | null = null;

  /**
   * @param onTimeUp called with the players who ran out of time
   * @param unitMs length of one timer second (tests shorten it)
   */
  constructor(
    private readonly onTimeUp: (late: number[]) => void,
    private readonly unitMs = 1000,
  ) {}

  /** Starts, continues or stops the clock to match what `g` is waiting for. Call after every change. */
  update(g: Game, secs: number): void {
    this.stop();
    if (!secs || g.phase === 'over') return;
    const now = Date.now();
    const key = g.phase === 'setup' ? `setup ${g.setupIndex}` : `turn ${g.turn}`;
    if (key !== this.key) {
      this.key = key;
      this.turnDeadline = now + secs * this.unitMs;
      this.discardSince = null;
    }
    if (g.phase === 'discard') {
      if (this.discardSince === null) {
        this.discardSince = now;
        this.discardDeadline = now + Math.max(20, Math.round(secs / 3)) * this.unitMs;
      }
    } else if (this.discardSince !== null) {
      this.turnDeadline += now - this.discardSince; // waiting on other players' discards does not use up the turn
      this.discardSince = null;
    }
    if (!g.waitingOn().some((i) => !g.players[i].isBot)) return; // bots need no clock
    const deadline = g.phase === 'discard' ? this.discardDeadline : this.turnDeadline;
    this.deadline = deadline;
    this.handle = setTimeout(() => {
      this.handle = null;
      this.deadline = null;
      const late = g.waitingOn().filter((i) => !g.players[i].isBot);
      if (late.length) this.onTimeUp(late);
    }, Math.max(0, deadline - now));
  }

  /** Milliseconds left, or undefined when no clock is running. */
  remaining(): number | undefined {
    return this.deadline === null ? undefined : Math.max(0, this.deadline - Date.now());
  }

  stop(): void {
    if (this.handle) clearTimeout(this.handle);
    this.handle = null;
    this.deadline = null;
  }

  /** Forget the current turn, so the next update starts a fresh one (a new game). */
  reset(): void {
    this.stop();
    this.key = '';
  }
}
