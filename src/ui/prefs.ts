import { isBotLevel, type BotLevel } from '../game/types';
import { DEFAULT_ROOM_OPTIONS, MAX_SEATS, PALETTE, cleanColor, cleanRoomOptions, type RoomOptions } from '../net/protocol';

export type Lang = 'en' | 'he';

/** Everything this browser remembers about the player. */
export interface Prefs {
  name: string;
  color: string;
  lang: Lang;
  /** Sound effects and music volume, 0 to 1. */
  sfx: number;
  music: number;
  /** Silenced without losing the volume set above. */
  muteSfx: boolean;
  muteMusic: boolean;
  /** Draw the board tilted, with raised tiles. */
  view3d: boolean;
  /** Chime, flash the tab and send a notification when it is your turn. */
  alerts: boolean;
  /** Warning signs: the raider fleet glows red two steps from the island, and my card count while a 7 would cost me half. */
  warnings: boolean;
  /** Blur the game behind pop-up panels (it only dims otherwise). */
  blurPanels: boolean;
  /** Opponents in an offline game. */
  bots: number;
  /** How well bots play, offline and when added to a room. */
  botLevel: BotLevel;
  /** The options a new room (or offline game) starts with. */
  options: RoomOptions;
}

const KEY = 'colonist-rush.settings';
const MAX_BOTS = MAX_SEATS - 1;

const unit = (v: unknown, d: number) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : d);

export function loadPrefs(): Prefs {
  const defaults: Prefs = {
    name: '',
    color: PALETTE[0].value,
    lang: navigator.language?.startsWith('he') ? 'he' : 'en',
    sfx: 0.7,
    music: 0.35,
    muteSfx: false,
    muteMusic: false,
    view3d: true,
    alerts: true,
    warnings: true,
    blurPanels: false,
    bots: 3,
    botLevel: 'normal',
    options: DEFAULT_ROOM_OPTIONS,
  };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs> & Record<string, unknown>;
    return {
      name: typeof saved.name === 'string' ? saved.name.slice(0, 16) : defaults.name,
      color: cleanColor(saved.color) ?? defaults.color,
      lang: saved.lang === 'he' || saved.lang === 'en' ? saved.lang : defaults.lang,
      sfx: unit(saved.sfx, defaults.sfx),
      music: unit(saved.music, defaults.music),
      muteSfx: saved.muteSfx === true,
      muteMusic: saved.muteMusic === true,
      view3d: typeof saved.view3d === 'boolean' ? saved.view3d : defaults.view3d,
      alerts: typeof saved.alerts === 'boolean' ? saved.alerts : defaults.alerts,
      warnings: typeof saved.warnings === 'boolean' ? saved.warnings : defaults.warnings,
      blurPanels: typeof saved.blurPanels === 'boolean' ? saved.blurPanels : defaults.blurPanels,
      bots: Number.isInteger(saved.bots) ? Math.min(MAX_BOTS, Math.max(1, saved.bots as number)) : defaults.bots,
      botLevel: isBotLevel(saved.botLevel) ? saved.botLevel : defaults.botLevel,
      // Older saves kept targetVp and rushRolls (now luckyDoubles) at the top level.
      options: cleanRoomOptions({ ...saved, ...(saved.options ?? {}) }, DEFAULT_ROOM_OPTIONS),
    };
  } catch {
    return defaults;
  }
}

const listeners = new Set<(p: Prefs) => void>();
let cache: Prefs | null = null;

/** The current preferences (read once, then kept in step with every save). */
export function prefs(): Prefs {
  cache ??= loadPrefs();
  return cache;
}

export function savePrefs(change: Partial<Prefs>): Prefs {
  const next = { ...prefs(), ...change };
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // private mode: keep it for this visit only
  }
  for (const fn of listeners) fn(next);
  return next;
}

export function onPrefs(fn: (p: Prefs) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The name to play under: what the player typed, or a friendly default. */
export const playerName = () => prefs().name.trim() || 'Player';
