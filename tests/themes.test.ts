import { afterEach, describe, expect, it, vi } from 'vitest';
import { botStep, forceMove } from '../src/game/ai';
import { Game } from '../src/game/game';
import { effectiveSize } from '../src/game/maps';
import { THEME_INFO, nextThemeAt, weeklyTheme } from '../src/game/themes';
import { MAP_SIZES, RESOURCES, THEME_IDS, type Board, type PlayerSetup, type ThemeId } from '../src/game/types';

const bots = (n: number): PlayerSetup[] => Array.from({ length: n }, (_, i) => ({ name: `Bot ${i + 1}`, color: '#fff', isBot: true }));

const DAY = 24 * 3600 * 1000;
/** Monday 14 December 2026, 00:00 UTC: the first week of the rotation. */
const FIRST = Date.UTC(2026, 11, 14);
/** Some moment in the week that `theme` is on. */
const weekOf = (theme: ThemeId) => FIRST + THEME_IDS.indexOf(theme) * 7 * DAY + 3 * DAY + 5 * 3600 * 1000;

/** A Map of the Week game, as if it were started during `theme`'s week. */
function themed(theme: ThemeId, opts: { players: number; size?: (typeof MAP_SIZES)[number]; seed: number; twoTwelve?: boolean }): Game {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(weekOf(theme));
  try {
    return new Game({ map: 'weekly', players: bots(opts.players), size: opts.size, seed: opts.seed, twoTwelve: opts.twoTwelve });
  } finally {
    vi.useRealTimers();
  }
}

afterEach(() => vi.useRealTimers());

describe('the Map of the Week', () => {
  it('starts a new theme every Monday at midnight UTC, going round all of them', () => {
    expect(weeklyTheme(FIRST)).toBe('forest');
    expect(weeklyTheme(FIRST - 1)).toBe(THEME_IDS[THEME_IDS.length - 1]);
    expect(weeklyTheme(FIRST + 7 * DAY - 1)).toBe('forest');
    expect(weeklyTheme(FIRST + 7 * DAY)).toBe(THEME_IDS[1]);
    const weeks = THEME_IDS.map((_, i) => weeklyTheme(FIRST + i * 7 * DAY + DAY));
    expect(new Set(weeks).size).toBe(THEME_IDS.length);
    expect(weeklyTheme(FIRST + THEME_IDS.length * 7 * DAY)).toBe('forest');
    expect(nextThemeAt(FIRST + 2 * DAY)).toBe(FIRST + 7 * DAY);
    expect(new Date(nextThemeAt(FIRST + 2 * DAY)).getUTCDay()).toBe(1);
  });

  it('describes every theme', () => {
    for (const id of THEME_IDS) {
      expect(THEME_INFO[id].name.length).toBeGreaterThan(0);
      expect(THEME_INFO[id].blurb.length).toBeGreaterThan(20);
    }
  });

  it('keeps the theme a game started with, even after the week is over', () => {
    const g = themed('volcano', { players: 3, seed: 4 });
    expect(g.board.map).toBe('weekly');
    expect(g.board.theme).toBe('volcano');
    const copy = Game.restore(JSON.parse(JSON.stringify(g.save())));
    expect(copy.board.theme).toBe('volcano');
  });

  const cases = THEME_IDS.flatMap((theme) => MAP_SIZES.flatMap((size) => [2, 4, 6].map((n) => [theme, size, n] as const)));

  it.each(cases)('%s / %s / %i players is fair and playable', (theme, size, n) => {
    for (const seed of [1, 2, 3]) {
      const game = themed(theme, { players: n, size, seed, twoTwelve: seed === 2 });
      const { board } = game;
      const info = THEME_INFO[theme];
      expect(board.theme).toBe(theme);
      expect(board.size).toBe(effectiveSize(size, n));
      expect(board.seafaring).toBe(info.seafaring);
      expect(board.hexes.some((h) => h.kind === 'fog')).toBe(info.fog);

      const land = board.hexes.filter((h) => h.kind === 'land');
      expect(land.every((h) => h.terrain !== null)).toBe(true);
      expect(land.filter((h) => h.terrain !== 'wasteland').every((h) => h.number !== null)).toBe(true);
      expect(board.hexes.filter((h) => h.kind !== 'land').every((h) => h.terrain === null && h.number === null)).toBe(true);
      // Every resource can be had from the start.
      const home = land.filter((h) => h.home);
      for (const r of RESOURCES) expect(home.some((h) => h.terrain === r)).toBe(true);
      // Harbors sit on a land–sea coast and never next to fog.
      expect(board.harbors.length).toBeGreaterThanOrEqual(6);
      for (const hb of board.harbors) {
        const kinds = board.edges[hb.edge].hexes.map((h) => board.hexes[h].kind);
        expect(kinds.filter((k) => k === 'land')).toHaveLength(1);
        expect(kinds).not.toContain('fog');
      }
      expect(game.board.hexes[game.storm].kind).toBe('land');
      // Room for everyone's two setup settlements.
      expect(game.setupSpots().length).toBeGreaterThanOrEqual(n * 4);
    }
  });

  it('gives the Enchanted Forest only timber harbors and clouds over its middle', () => {
    const { board } = themed('forest', { players: 4, seed: 9 });
    expect(new Set(board.harbors.map((h) => h.type))).toEqual(new Set(['timber']));
    const centre = board.hexes.find((h) => h.q === 0 && h.r === 0)!;
    expect(centre.kind).toBe('fog');
    const land = board.hexes.filter((h) => h.kind === 'land');
    const timber = land.filter((h) => h.terrain === 'timber').length;
    for (const r of RESOURCES) if (r !== 'timber') expect(timber).toBeGreaterThan(land.filter((h) => h.terrain === r).length);
  });

  it('makes the Twin Kingdoms mirror images of each other', () => {
    for (const seed of [1, 2, 3, 4]) {
      const { board } = themed('twins', { players: 4, seed });
      const kingdoms = board.hexes.filter((h) => h.kind === 'land' && h.home);
      const mid = board.hexes.find((h) => h.terrain === 'gold')!.x;
      const side = (b: Board, west: boolean) =>
        b.hexes
          .filter((h) => kingdoms.includes(h) && (h.x < mid) === west)
          .map((h) => `${Math.abs(h.x - mid).toFixed(2)},${h.y.toFixed(2)},${h.terrain},${h.number}`)
          .sort();
      expect(side(board, true)).toEqual(side(board, false));
      const harbors = (west: boolean) =>
        board.harbors
          .filter((h) => (h.x < mid) === west)
          .map((h) => `${Math.abs(h.x - mid).toFixed(2)},${h.y.toFixed(2)},${h.type}`)
          .sort();
      expect(harbors(true)).toEqual(harbors(false));
    }
  });

  it('plays every theme to the end with bots', () => {
    for (const theme of THEME_IDS) {
      const g = themed(theme, { players: 4, seed: 5 });
      for (let i = 0; i < 20000 && g.phase !== 'over'; i++) if (!botStep(g)) forceMove(g, g.current);
      expect(g.phase).toBe('over');
    }
  });
});
