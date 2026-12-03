import { DEFAULT_RULES, cleanRules, type Action, type Board, type GameRules, type Snapshot } from '../game/types';

export const MAX_SEATS = 6;

export const PALETTE = [
  { name: 'Ruby', value: '#e5484d' },
  { name: 'Cobalt', value: '#3e7bfa' },
  { name: 'Ivory', value: '#f2efe6' },
  { name: 'Plum', value: '#a368f0' },
  { name: 'Ember', value: '#f2802b' },
  { name: 'Jade', value: '#1fb89a' },
] as const;

export const BOT_NAMES = ['Admiral Hale', 'Mira Quill', 'Tobin Rook', 'Juno Marsh', 'Pell Garrow', 'Odile Fenn'];

/** Seconds a player gets per turn online; 0 means no limit. */
export const TURN_TIMERS = [0, 60, 90, 120, 180] as const;

export interface RoomOptions extends GameRules {
  turnTimer: number;
}

export const DEFAULT_ROOM_OPTIONS: RoomOptions = { ...DEFAULT_RULES, turnTimer: 0 };

/** Reads room options from untrusted input, keeping `fallback` for anything missing or invalid. */
export function cleanRoomOptions(input: unknown, fallback: RoomOptions = DEFAULT_ROOM_OPTIONS): RoomOptions {
  const t = (input as { turnTimer?: unknown } | null)?.turnTimer;
  return {
    ...cleanRules(input, fallback),
    turnTimer: (TURN_TIMERS as readonly unknown[]).includes(t) ? (t as number) : fallback.turnTimer,
  };
}

export interface SeatView {
  name: string;
  color: string;
  kind: 'human' | 'bot';
  connected: boolean;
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

export interface ChatEntry {
  name: string;
  color: string;
  text: string;
  at: number;
}

export type ClientMsg =
  | { t: 'create'; name: string; color: string; token: string; options?: RoomOptions }
  | { t: 'join'; code: string; name: string; color: string; token: string }
  | { t: 'leave' }
  | { t: 'addBot' }
  | { t: 'removeSeat'; seat: number }
  | { t: 'setOptions'; options: RoomOptions }
  | { t: 'setColor'; color: string }
  | { t: 'start' }
  | { t: 'reset' }
  | { t: 'action'; action: Action }
  | { t: 'chat'; text: string };

export type ServerMsg =
  | { t: 'room'; room: RoomView }
  | { t: 'game'; board: Board; seat: number }
  /** `timerMs`: time left for whoever the game is waiting on, when a turn timer is running. */
  | { t: 'state'; state: Snapshot; timerMs?: number }
  | { t: 'chat'; entries: ChatEntry[]; replace?: boolean }
  | { t: 'error'; message: string; fatal?: boolean }
  | { t: 'left' };
