import { Body, Box, ContactMaterial, Material, Plane, Quaternion, Vec3, World, type ContactEquation } from 'cannon-es';
import { randInt, type Rng } from './rng';
import type { HandThrow } from './types';

/**
 * 3D rolling: the player picks the dice up off the board, shakes them in their
 * hand and throws them, under real physics (cannon-es). The dice knock about in
 * the hand as it moves; when it opens they fly on the way it was going, onto
 * the board, and roll, knocking against each other and the board's edges. The
 * face that ends up on top of each die is the roll. With Guards & Raiders a
 * third die, the event die, is thrown with them (see EVENT_DIE). (In the
 * physics the hand is a closed box, called the cup here.)
 *
 * The board of the player who throws runs the hand itself, so that the dice
 * move under their fingers at once, and sends how they lay and moved as the
 * hand opened. The rules engine (the server, in an online game) takes it from
 * there: it runs the throw and keeps a recording of it that every board plays
 * back. For bots, the turn timer and boards without 3D, the engine shakes the
 * dice in the hand itself. Either way the engine numbers the dice as they
 * leave the hand (see CUBE_TURNS), so that no hand can aim for a number.
 *
 * Units: a die is 1 wide. The tray is TRAY_W by TRAY_D with its floor at y = 0;
 * x runs across the board and z down it.
 */
export const TRAY_W = 16;
export const TRAY_D = 10.5;
/** Shake samples and recorded frames per second. */
export const THROW_FPS = 30;
/** Shake samples used: the last 4 seconds. */
export const MAX_SHAKE = 120;
/** Shake samples are whole tenths of a die. */
export const SHAKE_UNIT = 10;
/** How far the cup's centre may go from the middle of the board, so that it stays over it. */
export const CUP_RANGE_X = TRAY_W / 2 - 2.2;
export const CUP_RANGE_Z = TRAY_D / 2 - 2.25;
/** Height of the middle of the cup. */
export const CUP_Y = 3.2;
/** Half the inside of the cup, and half its walls' thickness. */
export const CUP_IN = 1.6;
const CUP_WALL = 0.25;
/** The face on each side of a die, in the order of a box's sides: +x, −x, +y, −y, +z, −z. Opposite faces add up to 7. */
export const FACE_ORDER = [2, 5, 1, 6, 3, 4] as const;
/** Frames of the dice in the hand that a throw keeps for the other boards: the last 1.2 seconds. */
export const HELD_FRAMES = 36;
/** Guards & Raiders: the event die is the third die thrown. Its faces 1 to 3 show the raider ship, 4 to 6 the halls in order (see rollEventDie). */
export const EVENT_DIE = 2;
/** How many dice a throw has. */
export const diceThrown = (raiders: boolean): number => (raiders ? 3 : 2);

/** One physics step, in seconds. */
export const STEP = 1 / 120;
export const STEPS_PER_FRAME = 120 / THROW_FPS;
const GRAVITY = 200;
/** The hand is fast, but not so fast that a die could pass through the cup's wall in one step. */
const MAX_CUP_SPEED = 30;
/** The hand bobs as it shakes: up to this high, and this often for the way it travels (radians a die). */
const BOB = 0.3;
const BOB_RATE = 2.4;
/** In the hand the middle of a die is at least this high. */
const HAND_LOW = CUP_Y - CUP_IN - BOB + 0.5;
/** Steps the cup is held still at first while the dice drop into it. */
const PRE_ROLL = 18;
/** Steps the dice get to come to rest after leaving the cup: dice still jittering against an edge or each other by then are as good as resting. */
const MAX_THROW_STEPS = 120 * 5;
/** The dice always leave the hand at least this fast, up a little, rolling forward this much for their speed. */
const MIN_TOSS = 22;
const LIFT = 5;
const ROLL_SPIN = 2.2;
/** A die whose top face is tilted further than this (the cosine) leans on something; it gets a nudge. */
const FLAT = 0.94;

/** A throw: what the dice show and how they got there. */
export interface ThrowResult {
  /** What each die shows: the two dice, then the event die if there is one. */
  dice: number[];
  /** The dice in the hand before it lets go, as in `frames`: the last of these is where the throw starts. */
  held: number[];
  /** From the moment the dice leave the hand, THROW_FPS a second: each die's x, y, z in hundredths, then its rotation (quaternion x, y, z, w) in thousandths. */
  frames: number[];
  /** How long the dice take to come to rest, in ms. */
  ms: number;
  /** The knocks after the throw, for their sound: frame and how hard (speed along the hit), in pairs. */
  hits: number[];
}

const clampInt = (v: number, max: number) => Math.max(-max, Math.min(max, Math.round(v)));

/**
 * A shake as it may be used: whole tenths within the hand's reach, only its last
 * MAX_SHAKE samples. Null when it is not a shake at all (missing or broken);
 * the dice are then shaken for the player. Holding still and letting go is a
 * throw too.
 */
export function cleanShake(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length < 4 || raw.length > MAX_SHAKE * 8) return null;
  const all = Math.floor(raw.length / 2);
  const n = Math.min(all, MAX_SHAKE);
  const out: number[] = [];
  for (let i = all - n; i < all; i++) {
    const x: unknown = raw[2 * i];
    const z: unknown = raw[2 * i + 1];
    if (typeof x !== 'number' || typeof z !== 'number' || !Number.isFinite(x) || !Number.isFinite(z)) return null;
    out.push(clampInt(x, CUP_RANGE_X * SHAKE_UNIT), clampInt(z, CUP_RANGE_Z * SHAKE_UNIT));
  }
  return out;
}

const numbers = (a: unknown, min: number, max: number): a is number[] =>
  Array.isArray(a) && a.length >= min && a.length <= max && a.every((v) => typeof v === 'number' && Number.isFinite(v));

/**
 * The dice in a player's hand as their board sends them, as they may be used:
 * whole numbers within the board, only the last HELD_FRAMES frames, and the
 * dice let go of above the board, not lying on it. Null when it is no hand at
 * all (missing, broken, the wrong number of dice, or two dice in one place);
 * the dice are then shaken for the player.
 */
export function cleanHand(raw: unknown, n = 2): HandThrow | null {
  if (!raw || typeof raw !== 'object') return null;
  const { frames, motion, hand } = raw as Record<string, unknown>;
  const per = 7 * n;
  if (!numbers(frames, per, 400 * per) || frames.length % per || !numbers(motion, 6 * n, 6 * n) || !numbers(hand, 2, 2)) return null;
  const f = frames.slice(-HELD_FRAMES * per).map(Math.round);
  for (let k = 0; k < f.length; k += 7) {
    f[k] = clampInt(f[k], (TRAY_W / 2 - 0.5) * 100);
    f[k + 1] = Math.max(50, Math.min(1300, f[k + 1]));
    f[k + 2] = clampInt(f[k + 2], (TRAY_D / 2 - 0.5) * 100);
    for (let j = 3; j < 7; j++) f[k + j] = clampInt(f[k + j], 1000);
  }
  const last = f.length - per;
  for (let k = last; k < f.length; k += 7) {
    f[k + 1] = Math.max(f[k + 1], Math.round(HAND_LOW * 100));
    if (!f[k + 3] && !f[k + 4] && !f[k + 5] && !f[k + 6]) f[k + 6] = 1000;
  }
  for (let a = last; a < f.length; a += 7) {
    for (let b = a + 7; b < f.length; b += 7) if (Math.hypot(f[a] - f[b], f[a + 1] - f[b + 1], f[a + 2] - f[b + 2]) < 90) return null;
  }
  return {
    frames: f,
    motion: motion.map((v, i) => clampInt(v, i % 6 < 3 ? 4000 : 6000)),
    hand: hand.map((v) => clampInt(v, MAX_CUP_SPEED * 100)),
  };
}

/**
 * Where the cup is at every physics step of a shake: x, z pairs. It follows the
 * samples but never faster than a hand can move it.
 */
export function cupTrack(shake: readonly number[]): Float64Array {
  const n = shake.length / 2;
  const steps = PRE_ROLL + 1 + (n - 1) * STEPS_PER_FRAME;
  const out = new Float64Array(steps * 2);
  let x = shake[0] / SHAKE_UNIT;
  let z = shake[1] / SHAKE_UNIT;
  let k = 0;
  for (let i = 0; i <= PRE_ROLL; i++) {
    out[k++] = x;
    out[k++] = z;
  }
  const max = MAX_CUP_SPEED * STEP;
  for (let s = 1; s < n; s++) {
    const ax = shake[2 * s - 2] / SHAKE_UNIT;
    const az = shake[2 * s - 1] / SHAKE_UNIT;
    const bx = shake[2 * s] / SHAKE_UNIT;
    const bz = shake[2 * s + 1] / SHAKE_UNIT;
    for (let j = 1; j <= STEPS_PER_FRAME; j++) {
      let dx = ax + ((bx - ax) * j) / STEPS_PER_FRAME - x;
      let dz = az + ((bz - az) * j) / STEPS_PER_FRAME - z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d > max) {
        dx *= max / d;
        dz *= max / d;
      }
      x += dx;
      z += dz;
      out[k++] = x;
      out[k++] = z;
    }
  }
  return out;
}

/** A shake for a bot, a timer or a board without 3D: back and forth for about a second. */
export function randomShake(rng: Rng): number[] {
  const n = 24 + randInt(rng, 18);
  const cx = (rng() - 0.5) * 4;
  const cz = (rng() - 0.5) * 1.6;
  const ax = 0.8 + rng() * 1.2;
  const az = 0.5 + rng() * 0.8;
  const fx = 2.5 + rng() * 1.5;
  const fz = 2.5 + rng() * 1.5;
  const px = rng() * 2 * Math.PI;
  const pz = rng() * 2 * Math.PI;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / THROW_FPS;
    out.push(
      clampInt((cx + ax * Math.sin(2 * Math.PI * fx * t + px)) * SHAKE_UNIT, CUP_RANGE_X * SHAKE_UNIT),
      clampInt((cz + az * Math.sin(2 * Math.PI * fz * t + pz)) * SHAKE_UNIT, CUP_RANGE_Z * SHAKE_UNIT),
    );
  }
  return out;
}

/** A rotation picked evenly from all rotations. */
function randomRotation(rng: Rng): Quaternion {
  const u = rng();
  const a = Math.sqrt(1 - u);
  const b = Math.sqrt(u);
  const t1 = rng() * 2 * Math.PI;
  const t2 = rng() * 2 * Math.PI;
  return new Quaternion(a * Math.sin(t1), a * Math.cos(t1), b * Math.sin(t2), b * Math.cos(t2));
}

const SIDES = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 1, 0), new Vec3(0, -1, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];

/** The face of a die that points up, and how level it is (1 = flat). */
export function topFace(q: { x: number; y: number; z: number; w: number }): { face: number; level: number } {
  const rot = new Quaternion(q.x, q.y, q.z, q.w);
  let face: number = FACE_ORDER[0];
  let level = -2;
  SIDES.forEach((side, i) => {
    const up = rot.vmult(side).y;
    if (up > level) {
      level = up;
      face = FACE_ORDER[i];
    }
  });
  return { face, level };
}

function plane(world: World, material: Material, x: number, y: number, z: number, rx: number, ry: number): void {
  const b = new Body({ mass: 0, shape: new Plane(), material });
  b.position.set(x, y, z);
  b.quaternion.setFromEuler(rx, ry, 0);
  world.addBody(b);
}

/** The dice (two, or three with the event die), the board and, until it lets go of them, the hand: one physics world, here and on the board of the player who throws. */
export class DiceWorld {
  readonly world = new World({ gravity: new Vec3(0, -GRAVITY, 0) });
  readonly dice: Body[];
  /** Every knock of a die, with how hard it was (speed along the hit). */
  onKnock: ((v: number) => void) | null = null;
  /** Where the hand is and how it moves. */
  readonly hand = { x: 0, y: CUP_Y, z: 0, vx: 0, vz: 0 };
  private readonly wallMat = new Material('wall');
  private cup: Body | null = null;
  // How fast the hand has been going lately, and how far along its bob is.
  private pace = 0;
  private bob = 0;

  constructor(n = 2) {
    const world = this.world;
    const dieMat = new Material('die');
    const floorMat = new Material('floor');
    world.addContactMaterial(new ContactMaterial(dieMat, floorMat, { friction: 0.3, restitution: 0.5 }));
    world.addContactMaterial(new ContactMaterial(dieMat, this.wallMat, { friction: 0.15, restitution: 0.5 }));
    world.addContactMaterial(new ContactMaterial(dieMat, dieMat, { friction: 0.2, restitution: 0.45 }));
    // The board and its invisible edges, with a lid high above so that nothing flies off.
    plane(world, floorMat, 0, 0, 0, -Math.PI / 2, 0);
    plane(world, this.wallMat, -TRAY_W / 2, 0, 0, 0, Math.PI / 2);
    plane(world, this.wallMat, TRAY_W / 2, 0, 0, 0, -Math.PI / 2);
    plane(world, this.wallMat, 0, 0, -TRAY_D / 2, 0, 0);
    plane(world, this.wallMat, 0, 0, TRAY_D / 2, 0, Math.PI);
    plane(world, this.wallMat, 0, 14, 0, Math.PI / 2, 0);
    this.dice = Array.from({ length: n }, () => {
      const die = new Body({ mass: 1, shape: new Box(new Vec3(0.5, 0.5, 0.5)), material: dieMat, linearDamping: 0.1, angularDamping: 0.1 });
      die.addEventListener('collide', (e: { contact: ContactEquation }) => this.onKnock?.(Math.abs(e.contact.getImpactVelocityAlongNormal())));
      world.addBody(die);
      return die;
    });
  }

  /** The hand closes, a cup around (x, z): place the dice in it next. */
  grab(x: number, z: number): void {
    const cup = new Body({ mass: 0, type: Body.KINEMATIC, material: this.wallMat });
    const a = CUP_IN;
    const t = CUP_WALL;
    const o = a + t;
    const s = a + 2 * t;
    cup.addShape(new Box(new Vec3(s, t, s)), new Vec3(0, -o, 0));
    cup.addShape(new Box(new Vec3(s, t, s)), new Vec3(0, o, 0));
    cup.addShape(new Box(new Vec3(t, a, s)), new Vec3(o, 0, 0));
    cup.addShape(new Box(new Vec3(t, a, s)), new Vec3(-o, 0, 0));
    cup.addShape(new Box(new Vec3(a, a, t)), new Vec3(0, 0, o));
    cup.addShape(new Box(new Vec3(a, a, t)), new Vec3(0, 0, -o));
    cup.position.set(x, CUP_Y, z);
    this.world.addBody(cup);
    this.cup = cup;
    Object.assign(this.hand, { x, y: CUP_Y, z, vx: 0, vz: 0 });
  }

  /** One step of the shake: the hand moves toward (tx, tz), no faster than a hand can, bobbing as it goes. */
  shake(tx: number, tz: number): void {
    const h = this.hand;
    let dx = tx - h.x;
    let dz = tz - h.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    const max = MAX_CUP_SPEED * STEP;
    if (d > max) {
      dx *= max / d;
      dz *= max / d;
    }
    const moved = Math.min(d, max);
    this.pace += (moved / STEP - this.pace) * 0.05;
    this.bob += moved * BOB_RATE;
    const y = CUP_Y + BOB * Math.min(1, this.pace / 15) * Math.sin(this.bob);
    h.vx = dx / STEP;
    h.vz = dz / STEP;
    this.cup?.velocity.set(h.vx, (y - h.y) / STEP, h.vz);
    h.x += dx;
    h.y = y;
    h.z += dz;
    this.world.step(STEP);
  }

  /** The dice just as a hand let go of them (see cleanHand): the engine throws them from here, and so does the board that shook them. */
  letGo(hand: HandThrow): void {
    const f = hand.frames;
    const last = f.length - 7 * this.dice.length;
    this.dice.forEach((die, i) => {
      const k = last + i * 7;
      const m = hand.motion.slice(i * 6, i * 6 + 6).map((v) => v / 100);
      die.position.set(f[k] / 100, f[k + 1] / 100, f[k + 2] / 100);
      die.quaternion.set(f[k + 3], f[k + 4], f[k + 5], f[k + 6]).normalize();
      die.velocity.set(m[0], m[1], m[2]);
      die.angularVelocity.set(m[3], m[4], m[5]);
    });
    this.hand.vx = hand.hand[0] / 100;
    this.hand.vz = hand.hand[1] / 100;
  }

  /** The hand opens: the dice fly on the way it was going (toward the middle of the board if it had stopped), up a little and rolling forward. */
  release(): void {
    if (this.cup) this.world.removeBody(this.cup);
    this.cup = null;
    const { vx, vz } = this.hand;
    const speed = Math.sqrt(vx * vx + vz * vz);
    let dx = 0;
    let dz = -1;
    if (speed > 2) {
      dx = vx / speed;
      dz = vz / speed;
    } else {
      const mx = this.dice.reduce((s, d) => s + d.position.x, 0) / this.dice.length;
      const mz = this.dice.reduce((s, d) => s + d.position.z, 0) / this.dice.length;
      const m = Math.sqrt(mx * mx + mz * mz);
      if (m > 0.5) {
        dx = -mx / m;
        dz = -mz / m;
      }
    }
    const toss = Math.max(0, MIN_TOSS - speed);
    const roll = Math.max(speed, MIN_TOSS) * ROLL_SPIN;
    for (const die of this.dice) {
      die.velocity.x += dx * toss;
      die.velocity.z += dz * toss;
      die.velocity.y += LIFT + speed * 0.1;
      die.angularVelocity.x += dz * roll;
      die.angularVelocity.z -= dx * roll;
    }
  }

  step(): void {
    this.world.step(STEP);
  }

  /** Adds the dice to a recording: x, y, z in hundredths, then the rotation in thousandths. */
  record(out: number[]): void {
    for (const die of this.dice) {
      const p = die.position;
      const q = die.quaternion;
      out.push(Math.round(p.x * 100), Math.round(p.y * 100), Math.round(p.z * 100));
      out.push(Math.round(q.x * 1000), Math.round(q.y * 1000), Math.round(q.z * 1000), Math.round(q.w * 1000));
    }
  }
}

const H = Math.SQRT1_2;
/**
 * The 24 ways to turn a die that leave it looking just as it did, but for its
 * numbers: none, a quarter or half turn about a face, a third of a turn about
 * a corner, a half turn about an edge (as quaternions x, y, z, w). The engine
 * numbers each die by turning it one of these ways at random, in its own frame,
 * in the recording (the physics never sees it): the die goes just where the
 * hand threw it, and comes up each number equally often, however it was thrown.
 */
export const CUBE_TURNS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 0, 1],
  [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0],
  [H, 0, 0, H], [-H, 0, 0, H], [0, H, 0, H], [0, -H, 0, H], [0, 0, H, H], [0, 0, -H, H],
  [0.5, 0.5, 0.5, 0.5], [0.5, 0.5, -0.5, 0.5], [0.5, -0.5, 0.5, 0.5], [0.5, -0.5, -0.5, 0.5],
  [-0.5, 0.5, 0.5, 0.5], [-0.5, 0.5, -0.5, 0.5], [-0.5, -0.5, 0.5, 0.5], [-0.5, -0.5, -0.5, 0.5],
  [H, H, 0, 0], [H, -H, 0, 0], [H, 0, H, 0], [H, 0, -H, 0], [0, H, H, 0], [0, H, -H, 0],
];

/** Die `d` turned by `g` (in its own frame) in every frame of a recording with `per` numbers a frame. */
function turnFrames(f: number[], d: number, g: readonly number[], per: number): void {
  const [bx, by, bz, bw] = g;
  for (let k = d * 7 + 3; k < f.length; k += per) {
    const [ax, ay, az, aw] = [f[k], f[k + 1], f[k + 2], f[k + 3]];
    f[k] = Math.round(ax * bw + aw * bx + ay * bz - az * by);
    f[k + 1] = Math.round(ay * bw + aw * by + az * bx - ax * bz);
    f[k + 2] = Math.round(az * bw + aw * bz + ax * by - ay * bx);
    f[k + 3] = Math.round(aw * bw - ax * bx - ay * by - az * bz);
  }
}

/** The dice shaken in the hand along a path, for those who don't shake them themselves: the frames of the dice in it. */
function shakeDice(w: DiceWorld, rng: Rng, path: number[]): number[] {
  const track = cupTrack(path);
  const steps = track.length / 2;
  w.grab(track[0], track[1]);
  // The dice start in corners of the cup far enough apart (opposite ones for two), each turned any way at all.
  const sx = rng() < 0.5 ? -1 : 1;
  const sz = rng() < 0.5 ? -1 : 1;
  const corner = CUP_IN - 0.88;
  const spots = w.dice.length === 2 ? [[-1, -1, -1], [1, 1, 1]] : [[-1, -1, -1], [1, 1, -1], [1, -1, 1]];
  w.dice.forEach((die, i) => {
    const [cx, cy, cz] = spots[i];
    die.position.set(track[0] + cx * sx * corner, CUP_Y + cy * corner, track[1] + cz * sz * corner);
    die.quaternion.copy(randomRotation(rng));
  });
  const per = 7 * w.dice.length;
  const held: number[] = [];
  const keep = () => {
    w.record(held);
    if (held.length > HELD_FRAMES * per) held.splice(0, per);
  };
  keep();
  for (let i = 1; i < steps; i++) {
    w.shake(track[2 * i], track[2 * i + 1]);
    if (i % STEPS_PER_FRAME === 0) keep();
  }
  if ((steps - 1) % STEPS_PER_FRAME !== 0) keep();
  return held;
}

/**
 * Throws the dice and lets them come to rest: from the player's hand as their
 * board shook it, else shaken here along `shake` (or a shake of its own when
 * there is none). The rng numbers the dice as they leave the hand (so nobody
 * can work out a hand for a number), places them in the cup when it shakes
 * them here, and shakes for those who don't.
 */
export function throwDice(rng: Rng, shake: number[] | null, hand: HandThrow | null = null, n = 2): ThrowResult {
  const w = new DiceWorld(n);
  const per = 7 * n;
  let held: number[];
  if (hand) {
    held = hand.frames.slice();
    w.letGo(hand);
  } else held = shakeDice(w, rng, shake ?? randomShake(rng));
  w.release();

  // Every knock from here on, for its sound: once per frame, not twice for the same pair.
  const hits: number[] = [];
  let step = 0;
  let lastFrame = -1;
  w.onKnock = (v) => {
    const frame = Math.floor(step / STEPS_PER_FRAME);
    if (v < 2 || frame === lastFrame) return;
    lastFrame = frame;
    hits.push(frame, Math.min(40, Math.round(v)));
  };

  const frames: number[] = [];
  w.record(frames);
  let still = 0;
  let nudges = 0;
  while (step < MAX_THROW_STEPS) {
    w.step();
    step++;
    if (step % STEPS_PER_FRAME === 0) w.record(frames);
    // After 1.5 seconds, slow is still enough: a die creeping down an edge gets its knock instead of creeping for ever.
    const slow = step > 180 ? 25 : 1;
    const resting = w.dice.every((d) => d.velocity.lengthSquared() < 0.01 * slow && d.angularVelocity.lengthSquared() < 0.04 * slow);
    still = resting ? still + 1 : 0;
    if (still < 24) continue;
    // A die leaning on an edge of the board or on another die: the table gets a knock, which hops it toward the middle.
    const leaning = w.dice.find((d) => topFace(d.quaternion).level < FLAT);
    if (!leaning || nudges >= 3) break;
    nudges++;
    still = 0;
    const { x, z } = leaning.position;
    const away = Math.hypot(x, z) || 1;
    leaning.velocity.set((-x / away) * 3 + (rng() - 0.5) * 2, 5, (-z / away) * 3 + (rng() - 0.5) * 2);
    leaning.angularVelocity.set((rng() - 0.5) * 12, (rng() - 0.5) * 12, (rng() - 0.5) * 12);
  }
  if (step % STEPS_PER_FRAME !== 0) w.record(frames);

  // The dice numbered, in the hand and in the throw alike.
  for (let i = 0; i < n; i++) {
    const g = CUBE_TURNS[randInt(rng, CUBE_TURNS.length)];
    turnFrames(held, i, g, per);
    turnFrames(frames, i, g, per);
  }

  // The faces are read from the recording, so that they are exactly what the board shows.
  const last = frames.length - per;
  const read = (k: number) => topFace({ x: frames[k + 3] / 1000, y: frames[k + 4] / 1000, z: frames[k + 5] / 1000, w: frames[k + 6] / 1000 }).face;
  const framesCount = frames.length / per;
  return { dice: w.dice.map((_, i) => read(last + 7 * i)), held, frames, ms: Math.round(((framesCount - 1) * 1000) / THROW_FPS), hits };
}

/** How long the board takes to pick the dice up for a throw it plays back. */
export const PICKUP_MS = 250;

/** The dice blend this long from where they are into a recorded throw. */
export const BLEND_MS = 200;
/** Once they rest the dice show the roll this long, then fade out this long. */
export const REST_MS = 1200;
export const FADE_MS = 400;

/**
 * How long a board takes to show a throw: the dice picked up, shaken in the hand, tumbling, a moment
 * to see the roll, and fading away. Bots wait this long before they go on, so that the next throw
 * never starts while the last one's dice are still on the board.
 */
export function throwShowMs(th: { held: number[]; ms: number; n?: number }): number {
  return PICKUP_MS + Math.round(((th.held.length / (7 * (th.n ?? 2))) * 1000) / THROW_FPS) + th.ms + BLEND_MS + REST_MS + FADE_MS + 200;
}
