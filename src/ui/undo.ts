/**
 * Undo and redo over snapshots of some state, each kept as a string. A change
 * is recorded once it is done (a whole brush stroke is one step), and making a
 * new change after undoing drops the steps that could have been redone.
 */
export class UndoHistory {
  private past: string[] = [];
  private future: string[] = [];

  /** `limit` caps how many steps back are kept. */
  constructor(private readonly limit = 100) {}

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** A change took the state from `before` to `after`. A change that changed nothing is not a step. */
  record(before: string, after: string): void {
    if (before === after) return;
    this.past.push(before);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  /** The state one step back from `now`, or null when there is none. */
  undo(now: string): string | null {
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(now);
    return prev;
  }

  /** The state one step forward from `now` again, or null when there is none. */
  redo(now: string): string | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(now);
    return next;
  }
}
