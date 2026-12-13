import { BoxGeometry, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { botStep } from '../src/game/ai';
import { CUP_RANGE_X, FACE_ORDER, MAX_SHAKE, SHAKE_UNIT, cleanShake, cupTrack, throwDice, topFace, type ThrowResult } from '../src/game/dice3d';
import { Game } from '../src/game/game';
import { makeRng } from '../src/game/rng';
import { cleanRules, type PlayerSetup } from '../src/game/types';

const bots = (n: number): PlayerSetup[] => Array.from({ length: n }, (_, i) => ({ name: `Bot ${i + 1}`, color: '#fff', isBot: true }));

/** What the last recorded frame shows on top of each die. */
const shown = (r: ThrowResult): number[] => {
  const f = r.frames;
  const last = f.length - 14;
  return [last, last + 7].map((k) => topFace({ x: f[k + 3] / 1000, y: f[k + 4] / 1000, z: f[k + 5] / 1000, w: f[k + 6] / 1000 }).face);
};

/** A shake: the cup goes left and right and back a few times. */
const shake = [0, 0, 10, 0, 20, 5, 10, 10, 0, 0, -10, -5, -20, 0, -10, 5, 0, 0, 10, 0, 20, -5, 10, 0];

describe('3D rolling', () => {
  it('throws dice that come to rest showing what they rolled', () => {
    const rng = makeRng(7);
    for (let i = 0; i < 20; i++) {
      const r = throwDice(rng, i % 2 ? shake : null);
      for (const d of r.dice) expect(d >= 1 && d <= 6).toBe(true);
      expect(shown(r)).toEqual(r.dice);
      expect(r.frames.length % 14).toBe(0);
      expect(r.ms).toBe(Math.round(((r.frames.length / 14 - 1) * 1000) / 30));
      // Resting on the board, not in the air or through it.
      for (const k of [r.frames.length - 14, r.frames.length - 7]) expect(r.frames[k + 1]).toBeGreaterThanOrEqual(45);
    }
  });

  it('gives the same throw for the same start and shake, and another for another shake', () => {
    const a = throwDice(makeRng(3), shake);
    expect(throwDice(makeRng(3), shake)).toEqual(a);
    const mirrored = shake.map((v, i) => (i % 2 ? v : -v));
    expect(throwDice(makeRng(3), mirrored).frames).not.toEqual(a.frames);
  });

  it('lands every face about as often', () => {
    const rng = makeRng(99);
    const counts = [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 150; i++) {
      const r = throwDice(rng, null);
      counts[r.dice[0]]++;
      counts[r.dice[1]]++;
    }
    // 300 dice: about 50 of each face.
    for (let face = 1; face <= 6; face++) {
      expect(counts[face]).toBeGreaterThan(25);
      expect(counts[face]).toBeLessThan(80);
    }
  });

  it('draws on top, in 3D, the face the throw reads', () => {
    // The sides of a three.js box (its material groups) face the ways FACE_ORDER gives them.
    const box = new BoxGeometry(1, 1, 1);
    const normals = box.getAttribute('normal');
    const index = box.getIndex()!;
    const sides = box.groups.map((g) => new Vector3().fromBufferAttribute(normals, index.getX(g.start)));
    expect(sides.map((n) => [n.x + 0, n.y + 0, n.z + 0])).toEqual([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]);
    // Turned the way the last frame turns it, the side carrying the face that was read points up.
    const rng = makeRng(5);
    for (let i = 0; i < 10; i++) {
      const r = throwDice(rng, null);
      const f = r.frames;
      const last = f.length - 14;
      [last, last + 7].forEach((k, d) => {
        const q = new Quaternion(f[k + 3], f[k + 4], f[k + 5], f[k + 6]).normalize();
        const ups = sides.map((n) => n.clone().applyQuaternion(q).y);
        expect(FACE_ORDER[ups.indexOf(Math.max(...ups))]).toBe(r.dice[d]);
      });
    }
  });

  it('takes any hand path, kept within reach', () => {
    expect(cleanShake(undefined)).toBeNull();
    expect(cleanShake('shake')).toBeNull();
    expect(cleanShake([1, 2])).toBeNull();
    // Picked up and let go without moving: the dice just drop.
    expect(cleanShake([1, 2, 3, 4])).toEqual([1, 2, 3, 4]);
    expect(cleanShake(new Array(40).fill(3))).toHaveLength(40);
    expect(cleanShake([...shake.slice(0, 10), 'x', 1])).toBeNull();
    expect(cleanShake([...shake.slice(0, 10), Infinity, 1])).toBeNull();
    expect(cleanShake(new Array(5000).fill(1))).toBeNull();
    const wild = Array.from({ length: 400 }, (_, i) => (i % 4 < 2 ? 1e6 : -1e6) + 0.4);
    const s = cleanShake(wild)!;
    expect(s).toHaveLength(MAX_SHAKE * 2);
    expect(Math.max(...s)).toBe(CUP_RANGE_X * SHAKE_UNIT);
    expect(s.every(Number.isInteger)).toBe(true);
    expect(cleanShake(wild.map((v) => -v))!.every(Number.isInteger)).toBe(true);
  });

  it('records the knocks after the throw, for their sound', () => {
    const r = throwDice(makeRng(12), shake);
    expect(r.hits.length).toBeGreaterThan(0);
    expect(r.hits.length % 2).toBe(0);
    const frames = r.frames.length / 14;
    for (let i = 0; i < r.hits.length; i += 2) {
      expect(r.hits[i]).toBeGreaterThanOrEqual(0);
      expect(r.hits[i]).toBeLessThan(frames);
      if (i) expect(r.hits[i]).toBeGreaterThan(r.hits[i - 2]);
      expect(r.hits[i + 1]).toBeGreaterThanOrEqual(2);
      expect(r.hits[i + 1]).toBeLessThanOrEqual(40);
    }
  });

  it('moves the cup no faster than a hand', () => {
    const track = cupTrack([0, 0, 75, 0, -75, 0, 75, 0]);
    let fastest = 0;
    for (let i = 2; i < track.length; i += 2) fastest = Math.max(fastest, Math.hypot(track[i] - track[i - 2], track[i + 1] - track[i - 1]));
    expect(fastest).toBeLessThanOrEqual(30 / 120 + 1e-9);
  });

  it('decides the roll in a game, from the player’s shake or one of its own', () => {
    expect(cleanRules({ dice: 'physics' }).dice).toBe('physics');
    const game = new Game({ players: bots(3), dice: 'physics', seed: 21 });
    while (game.phase === 'setup') botStep(game);
    expect(game.phase).toBe('roll');

    game.apply(game.current, { type: 'roll', shake });
    const th = game.lastThrow!;
    const line = game.log.find((e) => e.id === th.id)!;
    expect(line.k === 'roll' || line.k === 'roll7').toBe(true);
    expect(th.roller).toBe(game.lastRoller);
    const f = th.frames;
    const last = f.length - 14;
    const faces = [last, last + 7].map((k) => topFace({ x: f[k + 3] / 1000, y: f[k + 4] / 1000, z: f[k + 5] / 1000, w: f[k + 6] / 1000 }).face);
    expect(faces).toEqual(game.dice);

    // A bot (or a click without a shake) gets a shake of its own.
    while (game.phase !== 'roll') botStep(game);
    game.roll();
    expect(game.lastThrow!.id).toBeGreaterThan(th.id);

    // Dice set by a card are not thrown; the save leaves the recording out.
    while (game.phase !== 'roll') botStep(game);
    const before = game.lastThrow;
    game.roll([2, 3]);
    expect(game.lastThrow).toBe(before);
    const save = game.save();
    expect(JSON.stringify(save)).not.toContain('"lastThrow"');
    expect(Game.restore(save).lastThrow).toBeNull();
  });
});
