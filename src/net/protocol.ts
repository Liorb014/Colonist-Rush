import { isTurnTimer } from '../game/clock';
import { DEFAULT_RULES, cleanRules, type Action, type Board, type BotLevel, type DiceThrow, type GameRules, type Snapshot } from '../game/types';

export const MAX_SEATS = 6;

/** Ready-made player colors. Players may also pick any color of their own. */
export const PALETTE = [
  { name: 'Ruby', value: '#e5484d' },
  { name: 'Cobalt', value: '#3e7bfa' },
  { name: 'Ivory', value: '#f2efe6' },
  { name: 'Plum', value: '#a368f0' },
  { name: 'Ember', value: '#f2802b' },
  { name: 'Jade', value: '#1fb89a' },
  { name: 'Sun', value: '#f5d33d' },
  { name: 'Rose', value: '#ff7eb6' },
  { name: 'Sky', value: '#5fd4f4' },
  { name: 'Moss', value: '#7cbf3f' },
  { name: 'Cocoa', value: '#9a6544' },
  { name: 'Slate', value: '#5b6478' },
] as const;

/** A color as `#rrggbb` in lower case, or null if it is not one. */
export function cleanColor(v: unknown): string | null {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null;
}

const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

/** How different two colors look (0 for the same color, about 765 for black against white). */
export function colorDistance(a: string, b: string): number {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  // Weighted toward how the eye sees green and red.
  return Math.sqrt(2 * (r1 - r2) ** 2 + 4 * (g1 - g2) ** 2 + 3 * (b1 - b2) ** 2);
}

/** Colors closer than this are too easy to confuse on the board. */
export const MIN_COLOR_GAP = 90;

export const tooClose = (color: string, others: Iterable<string>) => [...others].some((o) => colorDistance(color, o) < MIN_COLOR_GAP);

/** The first ready-made color that stands apart from all of `used`. */
export function freePaletteColor(used: string[]): string {
  return (PALETTE.find((c) => !tooClose(c.value, used)) ?? PALETTE.find((c) => !used.includes(c.value)) ?? PALETTE[0]).value;
}

export const BOT_NAMES = ['Admiral Hale', 'Mira Quill', 'Tobin Rook', 'Juno Marsh', 'Pell Garrow', 'Odile Fenn'];

export interface RoomOptions extends GameRules {
  /** Seconds per turn, 0 for no limit. */
  turnTimer: number;
}

export const DEFAULT_ROOM_OPTIONS: RoomOptions = { ...DEFAULT_RULES, turnTimer: 0 };

/** Reads room options from untrusted input, keeping `fallback` for anything missing or invalid. */
export function cleanRoomOptions(input: unknown, fallback: RoomOptions = DEFAULT_ROOM_OPTIONS): RoomOptions {
  const t = (input as { turnTimer?: unknown } | null)?.turnTimer;
  return {
    ...cleanRules(input, fallback),
    turnTimer: isTurnTimer(t) ? t : fallback.turnTimer,
  };
}

export interface SeatView {
  name: string;
  color: string;
  kind: 'human' | 'bot';
  connected: boolean;
  /** How well a bot plays. */
  level?: BotLevel;
}

export interface RoomView {
  code: string;
  seats: SeatView[];
  /** Seat index of the player who can change settings and start. */
  host: number;
  /** Your own seat index. */
  you: number;
  options: RoomOptions;
  inGame: boolean;
  /** Addresses other devices on your network can use, shown only to the person hosting on this machine. */
  lanHosts?: string[];
}

/** The emoji a player can send from the chat: everyone sees it float up from that player's seat. */
export const REACTIONS = ['👍', '👎', '😂', '😮', '😢', '😡', '🎉', '🔥', '👏', '🙏', '🤔', '😎', '😱', '🤝', '💪', '❤️'] as const;

export interface ChatEntry {
  name: string;
  color: string;
  text: string;
  at: number;
}

export type ClientMsg =
  /** `tab` (also when joining): the random id this tab says it is open with (see here.ts), so it isn't counted as a visitor too. */
  | { t: 'create'; name: string; color: string; token: string; tab?: string; options?: RoomOptions }
  /** `sealed`: the room as the last server handed it over, in case this server doesn't have it (it was just restarted). */
  | { t: 'join'; code: string; name: string; color: string; token: string; tab?: string; sealed?: string }
  | { t: 'leave' }
  | { t: 'addBot'; level?: BotLevel }
  | { t: 'setBotLevel'; seat: number; level: BotLevel }
  | { t: 'removeSeat'; seat: number }
  | { t: 'setOptions'; options: RoomOptions }
  /** Your own color, or, for the host, a bot's: the bot's `seat`. */
  | { t: 'setColor'; color: string; seat?: number }
  /** Your own name, or, for the host, a bot's: the bot's `seat`. */
  | { t: 'setName'; name: string; seat?: number }
  | { t: 'start' }
  | { t: 'reset' }
  | { t: 'action'; action: Action }
  | { t: 'chat'; text: string }
  /** One of REACTIONS, shown to everyone and not kept. */
  | { t: 'react'; emoji: string }
  /** Is the connection still alive? The server answers `pong`. */
  | { t: 'ping' };

export type ServerMsg =
  | { t: 'room'; room: RoomView }
  | { t: 'game'; board: Board; seat: number }
  /** `timerMs`: time left for whoever the game is waiting on, when a turn timer is running. */
  /** `throw`: 3D rolling, a new throw for the board to play, sent once with the state it led to. */
  | { t: 'state'; state: Snapshot; timerMs?: number; throw?: DiceThrow }
  | { t: 'chat'; entries: ChatEntry[]; replace?: boolean }
  /** A reaction from the player in `seat`. */
  | { t: 'react'; seat: number; emoji: string }
  /** `missing`: this server has no room with that code. Right after an update it may still be on its way from the last server. */
  | { t: 'error'; message: string; fatal?: boolean; missing?: boolean }
  | { t: 'left' }
  /** The server is about to stop (an update): keep `sealed`, the whole room locked, and hand it to the next server on rejoining. */
  | { t: 'moving'; sealed: string }
  /**
   * The room, locked, sent every so often while it changes. If the server stops
   * without handing the room over (a crash, a forced stop), rejoining with it
   * brings the game back on the next server, as it was when this was sent.
   */
  | { t: 'saved'; sealed: string }
  /** Sent on connecting, to say this server answers pings, and then in answer to each ping. */
  | { t: 'pong' };
