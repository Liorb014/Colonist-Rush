/**
 * The history of entries, for the owner's activity page (game-leads.onrender.com): when each one started and how long it
 * lasted. OilToFly keeps the list for all the owner's games; this side watches who is in and sends it what changed.
 *
 * The history never says who it was: an entry has a random id, its times, and which of two kinds it is. A player's name
 * goes along only for the notification that OilToFly sends to the owner's phone when someone goes in: it passes the name
 * on and doesn't keep it.
 *   player   someone in a room
 *   visitor  someone who has the game open and never went into a room (if they do, their visitor entry is dropped)
 * Someone who drops out and is back within two minutes is still in the same entry.
 *
 * Nothing here can hold up a game: what can't be sent now (OilToFly may be asleep and take a minute to wake) waits
 * in memory and goes later.
 */
import { randomUUID } from 'node:crypto';

export type EntryKind = 'player' | 'visitor';

/** What a player's seat remembers, so that the entry goes on when the next server takes the room over. */
export interface KeptEntry {
  id: string;
  start: number;
  seen: number;
}

/** Someone in a room now. */
export interface Present {
  /** The same for as long as it is the same person: an id of theirs in this server's memory, never sent. */
  key: unknown;
  /** The seat, or whatever travels with them to the next server. */
  seat: { entry?: KeptEntry };
  /** The random id of their tab, if it said one, so that the tab isn't counted as a visitor. */
  tab?: string | null;
  /** For the owner's notification; empty when they gave none. */
  name?: string;
}

/** Everyone who is here now: players, and open tabs with the moment each was last heard from. */
export interface Here {
  players: Iterable<Present>;
  tabs: Iterable<readonly [id: string, at: number]>;
}

/** An entry as OilToFly's POST /entries takes it. */
export interface EntryRow {
  id: string;
  game: string;
  kind?: EntryKind;
  start?: number;
  end?: number;
  inside?: boolean;
  drop?: boolean;
  name?: string;
}

export interface EntryLogOptions {
  /** The game's name in OilToFly's list. */
  game: string;
  /** Where to send; empty turns the history off. By default only the live server on Render sends. */
  url?: string;
  /** The headers that show the entries come from this game; null when there is no way to show it. */
  headers?: () => Record<string, string> | null;
  gapMs?: number;
  beatMs?: number;
  sendEveryMs?: number;
}

interface Entry extends KeptEntry {
  kind: EntryKind;
  inside: boolean;
  /** When the last note about it was put in the outbox. */
  notedAt: number;
  /** OilToFly may have heard of it. */
  sent: boolean;
  name?: string;
}

const LIVE_URL = 'https://oiltofly-qgyt.onrender.com/entries';
const OUTBOX_MAX = 5000;
const BATCH = 100;

const ownersKey = (): Record<string, string> | null => {
  const key = process.env.STATS_KEY?.trim();
  return key ? { Authorization: `Bearer ${key}` } : null;
};

export class EntryLog {
  private readonly game: string;
  private readonly url: string;
  private readonly headers: () => Record<string, string> | null;
  private readonly gapMs: number;
  private readonly beatMs: number;
  private readonly sendEveryMs: number;
  private readonly players = new Map<unknown, Entry>();
  private readonly visitors = new Map<string, Entry>();
  /** Tabs that have been in a room, and when each was last heard from: no visitors, even back on the start screen. */
  private readonly played = new Map<string, number>();
  /** The newest note about each entry that OilToFly hasn't confirmed yet. */
  private readonly outbox = new Map<string, { row: EntryRow; entry?: Entry }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private sending = false;
  private failures = 0;
  private nextSendAt = 0;

  constructor(opts: EntryLogOptions) {
    this.game = opts.game;
    this.url = opts.url ?? process.env.ENTRIES_URL?.trim() ?? (process.env.RENDER ? LIVE_URL : '');
    this.headers = opts.headers ?? ownersKey;
    this.gapMs = opts.gapMs ?? 2 * 60_000;
    this.beatMs = opts.beatMs ?? 5 * 60_000;
    this.sendEveryMs = opts.sendEveryMs ?? 10_000;
  }

  /** Looks once a second at who is here, and sends what changed. */
  start(look: () => Here, everyMs = 1000): void {
    if (!this.url || this.timer) return;
    this.timer = setInterval(() => {
      try {
        const { players, tabs } = look();
        this.update(players, tabs);
      } catch (err) {
        console.error('[entries]', err);
      }
      if (this.outbox.size && !this.sending && Date.now() >= this.nextSendAt) void this.send();
    }, everyMs);
    this.timer.unref();
  }

  /** Compares who is here now with a moment ago. */
  update(players: Iterable<Present>, tabs: Iterable<readonly [string, number]>, now = Date.now()): void {
    const here = new Set<unknown>();
    for (const { key, seat, tab, name } of players) {
      here.add(key);
      const e = this.entryOf(key, seat.entry, now);
      e.seen = now;
      e.name = name;
      if (!e.inside || now - e.notedAt >= this.beatMs) {
        e.inside = true;
        this.note(e, now);
      }
      seat.entry = { id: e.id, start: e.start, seen: now };
      if (tab) this.wentIn(tab, now);
    }
    this.lookForGone(this.players, here, now);

    const open = new Set<unknown>();
    for (const [tab, at] of tabs) {
      if (this.played.has(tab)) {
        this.played.set(tab, now);
        continue;
      }
      open.add(tab);
      let e = this.visitors.get(tab);
      if (!e || at - e.seen > this.gapMs) this.visitors.set(tab, (e = this.begin('visitor', at)));
      e.seen = Math.max(e.seen, at);
      if (!e.inside || now - e.notedAt >= this.beatMs) {
        e.inside = true;
        this.note(e, now);
      }
    }
    this.lookForGone(this.visitors, open, now);
    for (const [tab, at] of this.played) if (now - at > this.gapMs) this.played.delete(tab);
  }

  /**
   * Before the server stops. OilToFly hears how long whoever is in has been in up to now; with `carriedOn` they are
   * still in, because the next server gets their seats, and their entries with them. Waits `waitMs` for each answer.
   */
  async stop({ carriedOn = true, waitMs = 5000 } = {}): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (!this.url) return;
    for (const e of [...this.players.values(), ...this.visitors.values()]) {
      if (!e.inside) continue;
      e.inside = carriedOn && e.kind === 'player';
      this.note(e, Date.now());
    }
    while (this.outbox.size) if (!(await this.send(waitMs))) return;
  }

  /** The entry someone here now is in: theirs from a moment ago, the one their seat brought along, or a new one. */
  private entryOf(key: unknown, kept: KeptEntry | undefined, now: number): Entry {
    let e = this.players.get(key);
    if (!e && kept && now - kept.seen <= this.gapMs) {
      // The same seat under another key (a refreshed page, say) goes on in the same entry.
      for (const [k, other] of this.players) if (other.id === kept.id) (this.players.delete(k), (e = other));
      e ??= { ...this.begin('player', kept.start), id: kept.id, seen: kept.seen };
    }
    if (!e || now - e.seen > this.gapMs) e = this.begin('player', now);
    this.players.set(key, e);
    return e;
  }

  private begin(kind: EntryKind, at: number): Entry {
    return { id: randomUUID(), kind, start: at, seen: at, inside: false, notedAt: 0, sent: false };
  }

  /** Whoever isn't here any more has left, at the moment they were last seen. They have `gapMs` to come back. */
  private lookForGone<K>(entries: Map<K, Entry>, here: Set<unknown>, now: number): void {
    for (const [key, e] of entries) {
      if (here.has(key)) continue;
      if (e.inside) {
        e.inside = false;
        this.note(e, now);
      } else if (now - e.seen > this.gapMs) entries.delete(key);
    }
  }

  /** This tab went into a room: it was no visitor after all. */
  wentIn(tab: string, now = Date.now()): void {
    this.played.set(tab, now);
    const e = this.visitors.get(tab);
    if (!e) return;
    this.visitors.delete(tab);
    if (e.sent) this.outbox.set(e.id, { row: { id: e.id, game: this.game, drop: true } });
    else this.outbox.delete(e.id);
  }

  private note(e: Entry, now: number): void {
    e.notedAt = now;
    const row: EntryRow = { id: e.id, game: this.game, kind: e.kind, start: e.start, end: e.seen, inside: e.inside };
    if (e.name) row.name = Buffer.from(e.name).toString(); // half an emoji (a name cut in its middle) would spoil the JSON
    this.outbox.set(e.id, { row, entry: e });
    if (this.outbox.size > OUTBOX_MAX) this.outbox.delete(this.outbox.keys().next().value!);
  }

  /** Sends the oldest notes. True when OilToFly took them, or never will; otherwise they are tried again later. */
  private async send(waitMs = 90_000): Promise<boolean> {
    const headers = this.headers();
    const batch = [...this.outbox.values()].slice(0, BATCH);
    if (!headers) {
      this.outbox.clear();
      return true;
    }
    this.sending = true;
    for (const { entry } of batch) if (entry) entry.sent = true; // it may arrive even if the answer doesn't
    let answer: string;
    try {
      const res = await fetch(this.url, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries: batch.map((note) => note.row) }),
        redirect: 'error',
        signal: AbortSignal.timeout(waitMs),
      });
      answer = String(res.status);
      // 400, 413 and 422: it understood and refuses these, now and later.
      if (res.ok || [400, 413, 422].includes(res.status)) {
        if (!res.ok) console.error(`[entries] refused (${answer}): ${batch.length} let go`);
        else if (this.failures) console.log('[entries] sending again');
        this.failures = 0;
        this.nextSendAt = Date.now() + this.sendEveryMs;
        for (const note of batch) if (this.outbox.get(note.row.id) === note) this.outbox.delete(note.row.id);
        return true;
      }
    } catch (err) {
      answer = err instanceof Error ? err.message : String(err);
    } finally {
      this.sending = false;
    }
    if (!this.failures++) console.log(`[entries] not taken (${answer}); trying again later`);
    this.nextSendAt = Date.now() + Math.min(this.sendEveryMs * 2 ** this.failures, 5 * 60_000);
    return false;
  }
}
