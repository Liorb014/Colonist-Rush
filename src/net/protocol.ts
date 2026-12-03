import type { Action, Board, Snapshot } from '../game/types';

export const MAX_SEATS = 4;

export const PALETTE = [
  { name: 'Ruby', value: '#e5484d' },
  { name: 'Cobalt', value: '#3e7bfa' },
  { name: 'Ivory', value: '#f2efe6' },
  { name: 'Plum', value: '#a368f0' },
] as const;

export const BOT_NAMES = ['Admiral Hale', 'Mira Quill', 'Tobin Rook', 'Juno Marsh'];

export const VP_CHOICES = [8, 10, 12] as const;

export interface RoomOptions {
  targetVp: number;
  rushRolls: boolean;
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
  | { t: 'state'; state: Snapshot }
  | { t: 'chat'; entries: ChatEntry[]; replace?: boolean }
  | { t: 'error'; message: string; fatal?: boolean }
  | { t: 'left' };
