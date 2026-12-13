import { Body, Box, ContactMaterial, Material, Plane, Quaternion, Vec3, World, type ContactEquation } from 'cannon-es';
import { randInt, type Rng } from './rng';

/**
 * 3D rolling: the player picks the dice up off the board, shakes them in their
 * hand and throws them, under real physics (cannon-es). Nothing is decided in
 * advance: the hand's path moves the dice, they knock against each other and
 * against the board's edges, and the face that ends up on top of each die is
 * the roll. (In the physics the hand is a closed box, called the cup here.) The rules
 * engine runs the throw (the server, in an online game) and keeps a recording
 * of it that every board plays back.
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

const STEP = 1 / 120;
const STEPS_PER_FRAME = 120 / THROW_FPS;
const GRAVITY = 200;
/** The hand is fast, but not so fast that a die could pass through the cup's wall in one step. */
const MAX_CUP_SPEED = 30;
/** Steps the cup is held still at first while the dice drop into it. */
const PRE_ROLL = 18;
/** Steps the dice get to come to rest after leaving the cup. */
const MAX_THROW_STEPS = 120 * 9;
/** Dice let go slower than this still roll on a little. */
const MIN_TOSS = 5;
/** Most cup frames recorded before the dice leave it (the others see the end of the shake). */
const CUP_FRAMES = 36;
/** A die whose top face is tilted further than this (the cosine) leans on something; it gets a nudge. */
const FLAT = 0.94;

/** A throw: what the dice show and how they got there. */
export interface ThrowResult {
  dice: [number, number];
  /** The cup's last moments before the dice leave it: x, z pairs in hundredths, THROW_FPS a second. */
  cup: number[];
  /** From the moment the dice leave the cup, THROW_FPS a second: each die's x, y, z in hundredths, then its rotation (quaternion x, y, z, w) in thousandths. */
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
 * throw too: the dice just drop.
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

/**
 * Where the cup is at every physics step of a shake: x, z pairs. It follows the
 * samples but never faster than a hand can move it. The board uses this too,
 * for the cup in the player's hand, so both agree on where the dice leave it.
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

/** A shake for a player who just clicked, a bot or a timer: back and forth for about a second. */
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

/**
 * Shakes the dice in the cup along `shake` (or a shake of its own when there is
 * none), throws them and lets them come to rest. The rng only places the dice
 * in the cup at the start (so nobody can work out a shake for a number) and
 * shakes for those who don't.
 */
export function throwDice(rng: Rng, shake: number[] | null): ThrowResult {
  const path = shake ?? randomShake(rng);
  const track = cupTrack(path);
  const steps = track.length / 2;

  const world = new World({ gravity: new Vec3(0, -GRAVITY, 0) });
  const dieMat = new Material('die');
  const floorMat = new Material('floor');
  const wallMat = new Material('wall');
  world.addContactMaterial(new ContactMaterial(dieMat, floorMat, { friction: 0.35, restitution: 0.35 }));
  world.addContactMaterial(new ContactMaterial(dieMat, wallMat, { friction: 0.15, restitution: 0.5 }));
  world.addContactMaterial(new ContactMaterial(dieMat, dieMat, { friction: 0.2, restitution: 0.45 }));

  // The board and its invisible edges, with a lid high above so that nothing flies off.
  plane(world, floorMat, 0, 0, 0, -Math.PI / 2, 0);
  plane(world, wallMat, -TRAY_W / 2, 0, 0, 0, Math.PI / 2);
  plane(world, wallMat, TRAY_W / 2, 0, 0, 0, -Math.PI / 2);
  plane(world, wallMat, 0, 0, -TRAY_D / 2, 0, 0);
  plane(world, wallMat, 0, 0, TRAY_D / 2, 0, Math.PI);
  plane(world, wallMat, 0, 14, 0, Math.PI / 2, 0);

  // The cup: a closed box moved by the hand.
  const cup = new Body({ mass: 0, type: Body.KINEMATIC, material: wallMat });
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
  cup.position.set(track[0], CUP_Y, track[1]);
  world.addBody(cup);

  // The dice start in opposite corners of the cup, each turned any way at all.
  const sx = rng() < 0.5 ? -1 : 1;
  const sz = rng() < 0.5 ? -1 : 1;
  const corner = a - 0.88;
  const dice = [-1, 1].map((side) => {
    const die = new Body({ mass: 1, shape: new Box(new Vec3(0.5, 0.5, 0.5)), material: dieMat, linearDamping: 0.1, angularDamping: 0.1 });
    die.position.set(track[0] + side * sx * corner, CUP_Y + side * corner, track[1] + side * sz * corner);
    die.quaternion.copy(randomRotation(rng));
    world.addBody(die);
    return die;
  });

  // The shake.
  for (let i = 1; i < steps; i++) {
    cup.velocity.set((track[2 * i] - track[2 * i - 2]) / STEP, 0, (track[2 * i + 1] - track[2 * i - 1]) / STEP);
    world.step(STEP);
  }
  const cupFrames: number[] = [];
  for (let i = steps - 1, f = 0; i >= 0 && f < CUP_FRAMES; i -= STEPS_PER_FRAME, f++) {
    cupFrames.unshift(Math.round(track[2 * i] * 100), Math.round(track[2 * i + 1] * 100));
  }

  // The throw: the hand lets go, and the dice fly on the way it was moving, up a little and spinning.
  world.removeBody(cup);
  const vx = cup.velocity.x;
  const vz = cup.velocity.z;
  const speed = Math.sqrt(vx * vx + vz * vz);
  let dirX: number;
  let dirZ: number;
  if (speed > 0.5) {
    dirX = vx / speed;
    dirZ = vz / speed;
  } else {
    const angle = rng() * 2 * Math.PI;
    dirX = Math.cos(angle);
    dirZ = Math.sin(angle);
  }
  const push = Math.max(0, MIN_TOSS - speed);
  for (const die of dice) {
    die.velocity.x += dirX * push;
    die.velocity.z += dirZ * push;
    die.velocity.y += 2 + speed * 0.15;
    die.angularVelocity.x += (rng() - 0.5) * 16;
    die.angularVelocity.y += (rng() - 0.5) * 16;
    die.angularVelocity.z += (rng() - 0.5) * 16;
  }

  // Every knock from here on, for its sound: once per frame, not twice for the same pair.
  const hits: number[] = [];
  let step = 0;
  let lastFrame = -1;
  for (const die of dice) {
    die.addEventListener('collide', (e: { contact: ContactEquation }) => {
      const v = Math.abs(e.contact.getImpactVelocityAlongNormal());
      const frame = Math.floor(step / STEPS_PER_FRAME);
      if (v < 2 || frame === lastFrame) return;
      lastFrame = frame;
      hits.push(frame, Math.min(40, Math.round(v)));
    });
  }

  const frames: number[] = [];
  const record = () => {
    for (const die of dice) {
      const p = die.position;
      const q = die.quaternion;
      frames.push(Math.round(p.x * 100), Math.round(p.y * 100), Math.round(p.z * 100));
      frames.push(Math.round(q.x * 1000), Math.round(q.y * 1000), Math.round(q.z * 1000), Math.round(q.w * 1000));
    }
  };
  record();
  let still = 0;
  let nudges = 0;
  while (step < MAX_THROW_STEPS) {
    world.step(STEP);
    step++;
    if (step % STEPS_PER_FRAME === 0) record();
    // After 3 seconds, slow is still enough: a die creeping down an edge gets its knock instead of creeping for ever.
    const slow = step > 360 ? 25 : 1;
    const resting = dice.every((d) => d.velocity.lengthSquared() < 0.01 * slow && d.angularVelocity.lengthSquared() < 0.04 * slow);
    still = resting ? still + 1 : 0;
    if (still < 24) continue;
    // A die leaning on an edge or on the other die: the table gets a knock.
    const leaning = dice.find((d) => topFace(d.quaternion).level < FLAT);
    if (!leaning || nudges >= 3) break;
    nudges++;
    still = 0;
    leaning.velocity.set((rng() - 0.5) * 4, 5, (rng() - 0.5) * 4);
    leaning.angularVelocity.set((rng() - 0.5) * 12, (rng() - 0.5) * 12, (rng() - 0.5) * 12);
  }
  if (step % STEPS_PER_FRAME !== 0) record();

  // The faces are read from the recording, so that they are exactly what the board shows.
  const last = frames.length - 14;
  const read = (k: number) => topFace({ x: frames[k + 3] / 1000, y: frames[k + 4] / 1000, z: frames[k + 5] / 1000, w: frames[k + 6] / 1000 }).face;
  const framesCount = frames.length / 14;
  return { dice: [read(last), read(last + 7)], cup: cupFrames, frames, ms: Math.round(((framesCount - 1) * 1000) / THROW_FPS), hits };
}

/** How long the board takes to pick the dice up for a throw it plays back. */
export const PICKUP_MS = 250;

/** How long a board takes to show a throw: the dice picked up, the end of the shake, the dice tumbling, and a moment to see them. Bots wait this long before they go on. */
export function throwShowMs(th: { cup: number[]; ms: number }): number {
  return PICKUP_MS + Math.round(((th.cup.length / 2) * 1000) / THROW_FPS) + th.ms + 600;
}
