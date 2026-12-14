import { BoxGeometry, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { botStep } from '../src/game/ai';
import { CUP_IN, CUP_RANGE_X, CUP_Y, DiceWorld, FACE_ORDER, HELD_FRAMES, MAX_SHAKE, SHAKE_UNIT, cleanHand, cleanShake, cupTrack, throwDice, topFace, type ThrowResult } from '../src/game/dice3d';
import { HALLS, RAID } from '../src/game/types';
import { Game } from '../src/game/game';
import { makeRng } from '../src/game/rng';
import { cleanRules, type PlayerSetup } from '../src/game/types';

const bots = (n: number): PlayerSetup[] => Array.from({ length: n }, (_, i) => ({ name: `Bot ${i + 1}`, color: '#fff', isBot: true }));

/** What the last frame of a recording of `n` dice shows on top of each. */
const topsOf = (f: number[], n = 2): number[] => {
  const last = f.length - 7 * n;
  return Array.from({ length: n }, (_, i) => last + 7 * i).map((k) => topFace({ x: f[k + 3] / 1000, y: f[k + 4] / 1000, z: f[k + 5] / 1000, w: f[k + 6] / 1000 }).face);
};
const shown = (r: ThrowResult, n = 2): number[] => topsOf(r.frames, n);

/** The dice as a board shakes them in the hand: picked up at (1, 0.5), shaken left and right, and let go. */
function shaken(n = 2) {
  const w = new DiceWorld(n);
  w.grab(1, 0.5);
  const spots = n === 2 ? [[-0.75, 0], [0.75, 0]] : [[-0.75, -0.5], [0.75, -0.5], [0, 0.75]];
  w.dice.forEach((d, i) => d.position.set(1 + spots[i][0], CUP_Y - CUP_IN + 0.52, 0.5 + spots[i][1]));
  const frames: number[] = [];
  for (let s = 1; s <= 200; s++) {
    w.shake(1 + 1.5 * Math.sin(s / 6), 0.5);
    if (s % 4 === 0) w.record(frames);
  }
  w.record(frames);
  const motion = w.dice.flatMap((d) => [d.velocity, d.angularVelocity].flatMap((v) => [v.x, v.y, v.z].map((n) => Math.round(n * 100))));
  return { world: w, hand: { frames, motion, hand: [Math.round(w.hand.vx * 100), Math.round(w.hand.vz * 100)] } };
}
const shakenHand = () => shaken().hand;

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
      // The dice in the hand first, and the throw from where it let go of them.
      expect(r.held.length % 14).toBe(0);
      expect(r.held.length / 14).toBeGreaterThan(1);
      expect(r.held.length / 14).toBeLessThanOrEqual(HELD_FRAMES);
      for (const k of [0, 7]) expect(r.frames.slice(k, k + 3)).toEqual(r.held.slice(r.held.length - 14 + k, r.held.length - 11 + k));
    }
  });

  it('gives the same throw for the same start and shake, and another for another shake', () => {
    const a = throwDice(makeRng(3), shake);
    expect(throwDice(makeRng(3), shake)).toEqual(a);
    const mirrored = shake.map((v, i) => (i % 2 ? v : -v));
    expect(throwDice(makeRng(3), mirrored).frames).not.toEqual(a.frames);
  });

  // Hundreds of throws: slow when the machine is busy.
  it('lands every face about as often', { timeout: 30_000 }, () => {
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

  it('throws from the hand the player’s board shook, where it let go, and any number from the same hand', () => {
    const hand = cleanHand(shakenHand())!;
    expect(hand).not.toBeNull();
    const r = throwDice(makeRng(4), null, hand);
    expect(shown(r)).toEqual(r.dice);
    expect(r.held).toHaveLength(hand.frames.length);
    const last = hand.frames.length - 14;
    for (const k of [0, 7]) expect(r.frames.slice(k, k + 3)).toEqual(hand.frames.slice(last + k, last + k + 3));
    // The hand decides where the dice go, but the engine numbers them: the same hand comes up every number.
    const counts = [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 120; i++) {
      const t = throwDice(makeRng(100 + i), null, hand);
      counts[t.dice[0]]++;
      counts[t.dice[1]]++;
    }
    for (let face = 1; face <= 6; face++) expect(counts[face]).toBeGreaterThan(20);
  });

  it('flies the dice on the thrower’s board just where the engine throws them', () => {
    const { world, hand } = shaken();
    const sent = cleanHand(hand)!;
    world.letGo(sent);
    world.release();
    const r = throwDice(makeRng(8), null, sent);
    // The first half second, while the throw is on its way back to that board.
    for (let f = 0; f < 15; f++) {
      world.dice.forEach((die, i) => {
        const k = f * 14 + i * 7;
        expect(Math.abs(die.position.x * 100 - r.frames[k])).toBeLessThanOrEqual(1);
        expect(Math.abs(die.position.y * 100 - r.frames[k + 1])).toBeLessThanOrEqual(1);
        expect(Math.abs(die.position.z * 100 - r.frames[k + 2])).toBeLessThanOrEqual(1);
      });
      for (let s = 0; s < 4; s++) world.step();
    }
  });

  it('takes the dice in a hand only as they could be, kept on the board', () => {
    const hand = shakenHand();
    expect(cleanHand(undefined)).toBeNull();
    expect(cleanHand({ ...hand, frames: hand.frames.slice(1) })).toBeNull();
    expect(cleanHand({ ...hand, motion: [1, 2] })).toBeNull();
    expect(cleanHand({ ...hand, hand: [NaN, 0] })).toBeNull();
    // Only the last frames are kept, for the other boards.
    expect(cleanHand(hand)!.frames).toHaveLength(HELD_FRAMES * 14);
    // Both dice in one place is no hand.
    const same = hand.frames.slice(-14);
    same.splice(7, 3, same[0], same[1], same[2]);
    expect(cleanHand({ ...hand, frames: same })).toBeNull();
    // Out of reach, let go of lying on the board, flung too hard: kept within bounds.
    const wild = hand.frames.slice(-14);
    wild[0] = 1e6;
    wild[1] = 0;
    wild[8] = -5;
    const c = cleanHand({ frames: wild, motion: hand.motion.map(() => 1e7), hand: [1e9, -1e9] })!;
    expect(c.frames[0]).toBe(750);
    expect(c.frames[1]).toBeGreaterThanOrEqual(180);
    expect(c.frames[8]).toBeGreaterThanOrEqual(180);
    expect(Math.max(...c.motion)).toBeLessThanOrEqual(6000);
    expect(c.hand).toEqual([3000, -3000]);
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

  it('throws the event die with the dice for Knights & Raiders, each of its faces as often', { timeout: 30_000 }, () => {
    const rng = makeRng(5);
    const hand = cleanHand(shaken(3).hand, 3)!;
    expect(hand.frames).toHaveLength(HELD_FRAMES * 21);
    // A hand of three dice is no hand of two, and the other way round.
    expect(cleanHand(shaken(3).hand)).toBeNull();
    expect(cleanHand(shakenHand(), 3)).toBeNull();
    const counts = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 180; i++) {
      const r = throwDice(rng, i % 3 ? null : shake, i % 3 === 1 ? hand : null, 3);
      expect(r.dice).toHaveLength(3);
      expect(shown(r, 3)).toEqual(r.dice);
      expect(r.frames.length % 21).toBe(0);
      expect(r.held.length % 21).toBe(0);
      counts[r.dice[2] - 1]++;
    }
    for (const c of counts) expect(c).toBeGreaterThan(15);
  });

  it('reads the event in a Knights & Raiders game from the event die thrown', () => {
    const game = new Game({ players: bots(3), dice: 'physics', raiders: true, seed: 8 });
    const phase = (): string => game.phase;
    while (phase() === 'setup') botStep(game);
    for (let i = 0; i < 12 && phase() !== 'over'; i++) {
      while (phase() !== 'roll' && phase() !== 'over') botStep(game);
      if (phase() === 'over') break;
      if (i % 2) game.apply(game.current, { type: 'roll', hand: shaken(3).hand });
      else game.roll();
      const th = game.lastThrow!;
      expect(th.n).toBe(3);
      const [a, b, event] = topsOf(th.frames, 3);
      expect([a, b]).toEqual(game.dice);
      expect(game.eventShip).toBe(event <= RAID.shipFaces);
      expect(game.eventHall).toBe(event <= RAID.shipFaces ? null : HALLS[event - RAID.shipFaces - 1]);
    }
  });

  it('decides the roll in a game, from the player’s shake or one of its own', () => {
    expect(cleanRules({ dice: 'physics' }).dice).toBe('physics');
    const game = new Game({ players: bots(3), dice: 'physics', seed: 21 });
    while (game.phase === 'setup') botStep(game);
    expect(game.phase).toBe('roll');

    game.apply(game.current, { type: 'roll', hand: shakenHand() });
    const th = game.lastThrow!;
    expect(th.held).toHaveLength(HELD_FRAMES * 14);
    const line = game.log.find((e) => e.id === th.id)!;
    expect(line.k === 'roll' || line.k === 'roll7').toBe(true);
    expect(th.roller).toBe(game.lastRoller);
    const f = th.frames;
    const last = f.length - 14;
    const faces = [last, last + 7].map((k) => topFace({ x: f[k + 3] / 1000, y: f[k + 4] / 1000, z: f[k + 5] / 1000, w: f[k + 6] / 1000 }).face);
    expect(faces).toEqual(game.dice);

    // A shake from a board without 3D, and a bot (or a click without either) that gets a shake of its own.
    while (game.phase !== 'roll') botStep(game);
    game.apply(game.current, { type: 'roll', shake });
    expect(game.lastThrow!.id).toBeGreaterThan(th.id);
    while (game.phase !== 'roll') botStep(game);
    const before2 = game.lastThrow!.id;
    game.roll();
    expect(game.lastThrow!.id).toBeGreaterThan(before2);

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
