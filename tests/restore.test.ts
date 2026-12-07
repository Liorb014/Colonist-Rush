import { describe, expect, it } from 'vitest';
import { botStep, forceMove } from '../src/game/ai';
import { Game, type GameSave } from '../src/game/game';
import { makeRng, rngPosition } from '../src/game/rng';
import { MAP_IDS } from '../src/game/types';

const COLORS = ['#e5484d', '#3e7bfa', '#30a46c', '#f5d90a', '#8e4ec6', '#f76b15'];
const bots = (n: number) => COLORS.slice(0, n).map((color, i) => ({ name: `Bot ${i}`, color, isBot: true }));

function play(g: Game, steps: number): void {
  for (let i = 0; i < steps && g.phase !== 'over'; i++) if (!botStep(g)) forceMove(g, g.current);
}

/** What a server hands over and takes back: the save after a trip through JSON. */
const roundTrip = (g: Game) => Game.restore(JSON.parse(JSON.stringify(g.save())) as GameSave);

const expectSame = (a: Game, b: Game) => expect(JSON.stringify(b.snapshot(null))).toBe(JSON.stringify(a.snapshot(null)));

describe('saving and restoring a game', () => {
  it('carries the random numbers on from where they were', () => {
    const r = makeRng(42);
    r();
    r();
    const copy = makeRng(rngPosition(r)!);
    expect([copy(), copy(), copy()]).toEqual([r(), r(), r()]);
    expect(rngPosition(() => 0.5)).toBeNull();
  });

  it.each(MAP_IDS.filter((m) => m !== 'custom'))('plays a restored %s game on exactly like the original', (map) => {
    const g = new Game({ map, players: bots(4), seed: 7 });
    play(g, 150);
    const copy = roundTrip(g);
    expectSame(g, copy);
    // Same dice, same draws, same bot choices from here on.
    play(g, 400);
    play(copy, 400);
    expectSame(g, copy);
  });

  it('keeps what players never see: the deck, the hall decks, the fog and the dice', () => {
    const g = new Game({ map: 'cloudbank', raiders: true, dice: 'balanced', players: bots(3), seed: 11 });
    play(g, 120);
    const save = g.save();
    expect(save.fog.length).toBeGreaterThan(0);
    const copy = roundTrip(g);
    expect(copy.deck).toEqual(g.deck);
    expect(copy.hallDecks).toEqual(g.hallDecks);
    play(g, 600);
    play(copy, 600);
    expectSame(g, copy);
  });

  it('plays a restored game to the end', () => {
    const g = new Game({ players: bots(5), seed: 3 });
    play(g, 200);
    const copy = roundTrip(g);
    play(copy, 40_000);
    expect(copy.phase).toBe('over');
    expect(copy.winner).not.toBeNull();
  });

  it('fills in anything a save from an older version lacks', () => {
    const g = new Game({ players: bots(3), seed: 5 });
    play(g, 60);
    const save = JSON.parse(JSON.stringify(g.save())) as GameSave & { state: { players: Array<Record<string, unknown>> } };
    delete save.state.raidTrack;
    delete save.state.players[0].honors;
    const copy = Game.restore(save);
    expect(copy.raidTrack).toBe(0);
    expect(copy.players[0].honors).toBe(0);
    play(copy, 200);
    expect(copy.turn).toBeGreaterThan(g.turn);
  });
});
