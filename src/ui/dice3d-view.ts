import {
  CanvasTexture,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshPhysicalMaterial,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CUP_IN, CUP_RANGE_X, CUP_RANGE_Z, CUP_Y, DiceWorld, cleanHand, diceThrown, FACE_ORDER, HELD_FRAMES, PICKUP_MS, STEP, STEPS_PER_FRAME, THROW_FPS, TRAY_D, TRAY_W } from '../game/dice3d';
import { HALL_INFO, HALLS, RAID, type DiceThrow, type HandThrow } from '../game/types';
import { artSvg } from './art';
import { sound } from './audio';

/**
 * 3D rolling on the board. At the start of a turn the dice wait on the board;
 * the player whose turn it is picks them up (press on them) and shakes them
 * (move): here the physics runs the hand, so the dice knock about in it under
 * the pointer. Letting go throws them: they fly on at once, and how they lay
 * and moved goes to the rules engine, which throws them under physics and
 * records the throw (see game/dice3d.ts). The recording takes over from the
 * dice here as it comes; every other board plays it back, the shaking in the
 * hand included. With Guards & Raiders the event die is thrown with them. Once
 * the dice have shown the roll they go away: they wait on the board only for
 * the player whose throw is next, and show on the other boards when thrown.
 */

const PIPS: Record<number, Array<[number, number]>> = {
  1: [[0.5, 0.5]],
  2: [[0.27, 0.27], [0.73, 0.73]],
  3: [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]],
  4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
  5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
  6: [[0.27, 0.25], [0.73, 0.25], [0.27, 0.5], [0.73, 0.5], [0.27, 0.75], [0.73, 0.75]],
};

/** A face like the dice in the corner of the screen: cream with dark pips, or red with light ones. */
function faceTexture(n: number, red: boolean): CanvasTexture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const x = c.getContext('2d')!;
  const bg = x.createLinearGradient(0, 0, s, s);
  bg.addColorStop(0, red ? '#ff7a6b' : '#ffffff');
  bg.addColorStop(1, red ? '#c92f22' : '#e9e2cd');
  x.fillStyle = bg;
  x.fillRect(0, 0, s, s);
  for (const [px, py] of PIPS[n]) {
    const r = (n === 1 ? 0.12 : 0.085) * s;
    const g = x.createRadialGradient(px * s - r * 0.3, py * s - r * 0.3, r * 0.1, px * s, py * s, r);
    g.addColorStop(0, red ? '#ffffff' : '#3b4466');
    g.addColorStop(1, red ? '#f0e2cc' : '#12172a');
    x.fillStyle = g;
    x.beginPath();
    x.arc(px * s, py * s, r, 0, Math.PI * 2);
    x.fill();
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Dice with a soft sheen: no glare or glow, so the number on top is easy to read. */
const dieMaterials = (red: boolean) =>
  FACE_ORDER.map((n) => new MeshPhysicalMaterial({ map: faceTexture(n, red), roughness: 0.45, clearcoat: 0.3, clearcoatRoughness: 0.35 }));

/** Guards & Raiders' event die: the raider ship on black on faces 1 to 3, and each hall's good on its colour on the others. */
function eventTexture(face: number): CanvasTexture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const x = c.getContext('2d')!;
  const hall = face > RAID.shipFaces ? HALLS[face - RAID.shipFaces - 1] : null;
  x.fillStyle = hall ? HALL_INFO[hall].color : '#2a2a33';
  x.fillRect(0, 0, s, s);
  const shade = x.createLinearGradient(0, 0, s, s);
  shade.addColorStop(0, 'rgba(255,255,255,0.4)');
  shade.addColorStop(0.5, 'rgba(255,255,255,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.4)');
  x.fillStyle = shade;
  x.fillRect(0, 0, s, s);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  const img = new Image();
  img.onload = () => {
    x.drawImage(img, s * 0.1, s * 0.1, s * 0.8, s * 0.8);
    tex.needsUpdate = true;
  };
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(artSvg(hall ? HALL_INFO[hall].good : 'raiders'))}`;
  return tex;
}

const eventMaterials = () =>
  FACE_ORDER.map((n) => new MeshPhysicalMaterial({ map: eventTexture(n), roughness: 0.45, clearcoat: 0.3, clearcoatRoughness: 0.35 }));

const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v));
const ease = (k: number) => 1 - (1 - k) * (1 - k);

/** The camera leans this far (radians) from straight down, so the dice show their sides. */
const TILT = 0.3;
/** The dice drop onto the board this long when a turn starts. */
const DROP_MS = 380;
/** The dice blend this long from where they are into the recorded throw. */
const BLEND_MS = 200;
/** The dice are lifted into the hand this long. */
const LIFT_MS = 140;
/** For the player whose throw it is, the waiting dice hop now and then, this long. */
const HOP_MS = 320;
const HOP_EVERY = 4000;
/** Once they rest the dice show the roll this long, then fade out this long. */
const REST_MS = 1200;
const FADE_MS = 400;
/** Dice let go with no throw coming back go back to the board after this. */
const THROWN_MS = 5000;
/** The longest a throw may take to show, start to finish: past that the board clears it, whatever happened. */
const MAX_SHOW_MS = 12000;

type State = 'idle' | 'waiting' | 'held' | 'thrown' | 'replay' | 'throw' | 'rest';

export interface PlayOptions {
  /** The player threw these dice here themselves, so they are already in the air. */
  live: boolean;
  /** Guards & Raiders: the second die is red, and the event die is thrown with them. */
  raiders: boolean;
  /** What the dice add up to, for the badge once they rest. */
  sum: number;
  /** The dice have come to rest (or the player skipped ahead). */
  onSettled: () => void;
  /** Rush mode: the game goes on while the dice roll, so taps on the board reach it instead of skipping the throw. */
  passThrough?: boolean;
}

/** The knocks in frames of the dice (where a die's motion turns sharply), for their sound: frame and how hard, in pairs. */
function knocksIn(f: number[], per: number): number[] {
  const out: number[] = [];
  for (let i = 1; i + 1 < f.length / per; i++) {
    let hard = 0;
    for (let k = i * per; k < i * per + per; k += 7) {
      let s = 0;
      for (let m = 0; m < 3; m++) s += ((f[k + per + m] - 2 * f[k + m] + f[k - per + m]) * THROW_FPS) ** 2;
      hard = Math.max(hard, Math.sqrt(s) / 100);
    }
    // Falling alone turns a die's motion about 7 a frame; a knock, much more.
    if (hard > 14) out.push(i, Math.min(40, Math.round(hard / 1.5)));
  }
  return out;
}

export class DiceStage {
  /** The player let go of the dice: how they lay and moved, to send with the roll. */
  onThrow: (hand: HandThrow) => void = () => {};
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(32, 1, 1, 400);
  private readonly ray = new Raycaster();
  private readonly dice: Mesh[] = [];
  private readonly white = dieMaterials(false);
  private readonly red = dieMaterials(true);
  private readonly event = eventMaterials();
  private readonly badge: HTMLDivElement;
  private readonly sizeWatch: ResizeObserver;
  private portrait = false;
  private state: State = 'idle';
  private stateStart = 0;
  // What the board wants: the dice waiting for my throw this turn; Guards & Raiders (a red die, and the event die).
  private wantWaiting = false;
  private mine = false;
  private raiders = false;
  /** Dice in play: 2, or 3 with the event die. */
  private count = 2;
  /** Dice nobody saw waiting come into view as they are picked up. */
  private appear = false;
  // The hand: the pointer that holds the dice, and the physics of the dice in it (and flying from it, until the throw comes back).
  private pointerId = -1;
  private pointer = { x: 0, y: 0 };
  private sim: DiceWorld | null = null;
  private simAt = 0;
  private simSteps = 0;
  private heldFrames: number[] = [];
  private releasedAt = 0;
  private knockAt = 0;
  private thrownTimer: number | null = null;
  /** Clears a throw that is taking too long to show (an animation that stalled or failed). */
  private showTimer: number | null = null;
  private clickTimer: number | null = null;
  private readonly hopTimer: number;
  private hopAt = -Infinity;
  private swallowClick = false;
  // Where the dice were when they were picked up or thrown, to move on smoothly from there.
  private from: Array<{ p: Vector3; q: Quaternion }> = [];
  // The throw being played.
  private th: DiceThrow | null = null;
  private opts: PlayOptions | null = null;
  private hitAt = 0;
  private heldHits: number[] = [];
  private blendStart = 0;
  /** The recording takes over dice already flying here: they keep their place, and only their numbers change. */
  private takeOver = false;
  private settled = false;
  private readonly qa = new Quaternion();
  private readonly qb = new Quaternion();

  constructor(private readonly host: HTMLElement) {
    this.renderer = new WebGLRenderer({ alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.canvas = this.renderer.domElement;
    this.canvas.className = 'dice-stage';
    const before = host.querySelector('.cam-controls');
    host.insertBefore(this.canvas, before);
    this.badge = document.createElement('div');
    this.badge.className = 'dice-result';
    host.insertBefore(this.badge, before);
    host.addEventListener('pointerdown', this.onDown, { capture: true });
    host.addEventListener('pointermove', this.onHover);
    host.addEventListener('click', this.onClick, { capture: true });

    this.scene.add(new HemisphereLight(0xffffff, 0x8a7a5a, 1.2));
    const sun = new DirectionalLight(0xffffff, 2.8);
    sun.position.set(-7, 22, -9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 60 });
    this.scene.add(sun);
    const ground = new Mesh(new PlaneGeometry(TRAY_W + 8, TRAY_D + 8), new ShadowMaterial({ opacity: 0.36 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    const box = new RoundedBoxGeometry(1, 1, 1, 4, 0.13);
    for (let i = 0; i < 3; i++) {
      const die = new Mesh(box, this.white);
      die.castShadow = true;
      die.visible = false;
      this.dice.push(die);
      this.scene.add(die);
    }

    this.sizeWatch = new ResizeObserver(() => this.fit());
    this.sizeWatch.observe(host);
    this.fit();
    this.hopTimer = window.setInterval(() => this.hop(), HOP_EVERY);
  }

  destroy(): void {
    this.endGrab();
    for (const t of [this.thrownTimer, this.clickTimer, this.showTimer]) if (t !== null) clearTimeout(t);
    clearInterval(this.hopTimer);
    this.renderer.setAnimationLoop(null);
    this.sizeWatch.disconnect();
    this.host.removeEventListener('pointerdown', this.onDown, { capture: true });
    this.host.removeEventListener('pointermove', this.onHover);
    this.host.removeEventListener('click', this.onClick, { capture: true });
    this.host.style.cursor = '';
    this.canvas.remove();
    this.badge.remove();
    this.renderer.dispose();
  }

  /** True while a throw is being played (the board waits for it). */
  get busy(): boolean {
    return this.state === 'replay' || this.state === 'throw';
  }

  /** This turn's roll is still to come (`on`), `mine` to throw: then the dice wait on the board for me. Nobody else sees them until they are thrown. */
  setWaiting(on: boolean, mine: boolean, raiders: boolean): void {
    const was = this.wantWaiting;
    this.wantWaiting = on && mine;
    this.mine = mine;
    this.raiders = raiders;
    if (this.state === 'idle' || this.state === 'waiting') this.count = diceThrown(raiders);
    if (this.wantWaiting && this.state === 'idle') this.enterWaiting();
    else if (!this.wantWaiting && this.state === 'waiting') this.toIdle();
    if (this.wantWaiting && !was && this.state === 'rest') {
      // The next turn has begun: the last roll makes way (after showing for at least a moment).
      const t = performance.now() - this.stateStart;
      if (t < REST_MS) this.stateStart = performance.now() - REST_MS + Math.max(0, 700 - t);
    }
  }

  /** The roll the dice were thrown for did not happen: they go back on the board. */
  cancelThrow(): void {
    if (this.state === 'thrown' || this.state === 'held') {
      this.endGrab();
      this.putBack();
    }
  }

  // ---------------------------------------------------------------- the hand

  private onDown = (ev: PointerEvent): void => {
    // A tap on the board while the dice roll skips to where they stop.
    if (this.busy && ev.target === this.canvas) {
      this.swallow(ev);
      this.skip();
      return;
    }
    if (this.state !== 'waiting' || !this.mine || ev.button !== 0 || this.pointerId !== -1) return;
    if (!this.onDice(ev.clientX, ev.clientY)) return;
    this.swallow(ev);
    this.pointerId = ev.pointerId;
    this.pointer = { x: ev.clientX, y: ev.clientY };
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onCancel);
    this.keepFrom();
    this.grab();
    this.setState('held');
    sound.play('dice');
  };

  private onMove = (ev: PointerEvent): void => {
    if (ev.pointerId === this.pointerId) this.pointer = { x: ev.clientX, y: ev.clientY };
  };

  private onUp = (ev: PointerEvent): void => {
    if (ev.pointerId !== this.pointerId || !this.sim) return;
    this.pointer = { x: ev.clientX, y: ev.clientY };
    const now = performance.now();
    this.advance(now);
    this.endGrab();
    // The hand opens: the dice fly on here at once, and how they lay and moved goes with the roll.
    const sim = this.sim;
    const frames = this.heldFrames.slice(-(HELD_FRAMES - 1) * 7 * this.count);
    sim.record(frames);
    const motion: number[] = [];
    for (const d of sim.dice) {
      for (const v of [d.velocity, d.angularVelocity]) motion.push(Math.round(v.x * 100), Math.round(v.y * 100), Math.round(v.z * 100));
    }
    const hand = [Math.round(sim.hand.vx * 100), Math.round(sim.hand.vz * 100)];
    // The dice fly on here from just what the engine gets, so that both throw them alike.
    const sent = cleanHand({ frames, motion, hand }, this.count);
    if (sent) sim.letGo(sent);
    sim.release();
    this.releasedAt = now;
    this.setState('thrown');
    this.thrownTimer = window.setTimeout(() => {
      this.thrownTimer = null;
      if (this.state === 'thrown') this.putBack();
    }, THROWN_MS);
    this.onThrow({ frames, motion, hand });
  };

  private onCancel = (ev: PointerEvent): void => {
    if (ev.pointerId !== this.pointerId) return;
    this.endGrab();
    this.putBack();
  };

  /** Showing which dice can be picked up. */
  private onHover = (ev: PointerEvent): void => {
    if (this.state !== 'waiting' || !this.mine || this.pointerId !== -1) return;
    this.host.style.cursor = this.onDice(ev.clientX, ev.clientY) ? 'grab' : '';
  };

  /** The click that ends a grab or a skip is not a click on the board. */
  private onClick = (ev: MouseEvent): void => {
    if (!this.swallowClick) return;
    this.swallowClick = false;
    ev.preventDefault();
    ev.stopImmediatePropagation();
  };

  private swallow(ev: PointerEvent): void {
    ev.preventDefault();
    ev.stopImmediatePropagation();
    this.swallowClick = true;
    if (this.clickTimer !== null) clearTimeout(this.clickTimer);
    // If no click comes (the pointer ended somewhere else), the next real one must not be lost.
    this.clickTimer = window.setTimeout(() => {
      this.clickTimer = null;
      if (this.pointerId === -1) this.swallowClick = false;
    }, 8000);
  }

  private endGrab(): void {
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onCancel);
    if (this.pointerId !== -1 && this.clickTimer !== null) {
      clearTimeout(this.clickTimer);
      this.clickTimer = window.setTimeout(() => {
        this.clickTimer = null;
        this.swallowClick = false;
      }, 400);
    }
    this.pointerId = -1;
    this.host.style.cursor = '';
  }

  /** Is this point of the screen on (or right beside) one of the dice? */
  private onDice(cx: number, cy: number): boolean {
    const p = this.toTray(cx, cy, 0.5);
    return !!p && this.dice.some((d) => d.visible && Math.hypot(d.position.x - p.x, d.position.z - p.z) < 1.4);
  }

  /** Where the hand is: right under the pointer, within reach of the board. */
  private handTarget(): [number, number] {
    const p = this.toTray(this.pointer.x, this.pointer.y, CUP_Y) ?? { x: 0, z: 0 };
    return [clamp(p.x, CUP_RANGE_X), clamp(p.z, CUP_RANGE_Z)];
  }

  /** The hand closes around the dice, which lie in it as they lay on the board: from here the physics moves them. */
  private grab(): void {
    const [x, z] = this.handTarget();
    const sim = new DiceWorld(this.count);
    sim.grab(x, z);
    // Side by side on the floor of the hand; three in a triangle.
    const spots = this.count === 2 ? [[-0.75, 0], [0.75, 0]] : [[-0.75, -0.5], [0.75, -0.5], [0, 0.75]];
    sim.dice.forEach((die, i) => {
      const q = this.dice[i].quaternion;
      die.position.set(x + spots[i][0], CUP_Y - CUP_IN + 0.52, z + spots[i][1]);
      die.quaternion.set(q.x, q.y, q.z, q.w);
    });
    sim.onKnock = (v) => this.knock(v);
    this.sim = sim;
    this.simAt = performance.now();
    this.simSteps = 0;
    this.heldFrames = [];
    sim.record(this.heldFrames);
  }

  /** Runs the physics up to `now`: while the dice are held, the hand follows the pointer. */
  private advance(now: number): void {
    const sim = this.sim!;
    const ms = STEP * 1000;
    // After a stall (a hidden tab) the dice go on from where they were rather than race to catch up.
    this.simAt = Math.max(this.simAt, now - 200);
    const held = this.state === 'held';
    const [tx, tz] = held ? this.handTarget() : [0, 0];
    while (this.simAt + ms <= now) {
      this.simAt += ms;
      if (!held) {
        sim.step();
        continue;
      }
      sim.shake(tx, tz);
      if (++this.simSteps % STEPS_PER_FRAME === 0) {
        sim.record(this.heldFrames);
        if (this.heldFrames.length > HELD_FRAMES * 7 * this.count) this.heldFrames.splice(0, 7 * this.count);
      }
    }
  }

  /** The dice where the physics has them; `lift` of the way there from where they were, as they are picked up. */
  private drawSim(lift: number): void {
    this.sim!.dice.forEach((b, i) => {
      const d = this.dice[i];
      d.position.set(b.position.x, b.position.y, b.position.z);
      d.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      if (lift < 1) {
        const k = ease(lift);
        d.position.lerpVectors(this.from[i].p, d.position, k);
        d.quaternion.slerpQuaternions(this.from[i].q, d.quaternion.clone(), k);
      }
    });
  }


  /** A die knocks in the hand or on the board here: its sound, not too many at once. */
  private knock(v: number): void {
    const now = performance.now();
    if (v < 2.5 || now - this.knockAt < 45) return;
    this.knockAt = now;
    sound.knock(Math.min(40, v) / 30);
  }

  /** The dice waiting for my throw hop now and then, to show where they are. */
  private hop(): void {
    if (this.state !== 'waiting' || !this.mine || this.pointerId !== -1 || performance.now() - this.stateStart < 2000) return;
    this.hopAt = performance.now();
    this.renderer.setAnimationLoop(this.frame);
  }

  // ---------------------------------------------------------------- the throw

  /** Plays a throw: the dice picked up and shaken (unless the player has just thrown them), then the throw itself. */
  play(th: DiceThrow, opts: PlayOptions): void {
    if (this.thrownTimer !== null) clearTimeout(this.thrownTimer);
    this.thrownTimer = null;
    const live = opts.live && this.state === 'thrown';
    // The clock ran out while the player held the dice: the game threw them.
    if (this.state === 'held') this.endGrab();
    this.th = th;
    this.opts = opts;
    this.armShowTimer(th);
    this.settled = false;
    this.hitAt = 0;
    this.raiders = opts.raiders;
    this.count = th.n ?? 2;
    this.dressDice();
    this.badge.className = 'dice-result';
    this.appear = !this.dice[0].visible;
    if (this.appear) this.placeAtRest();
    this.diceOpacity(this.appear ? 0 : 1);
    this.dice.forEach((d, i) => (d.visible = i < this.count));
    this.keepFrom();
    // Thrown here: the recording takes over from the dice in the air, as far into the throw as they are.
    this.takeOver = live;
    if (live) this.startThrow(this.releasedAt);
    else {
      this.sim = null;
      this.heldHits = knocksIn(th.held, 7 * this.count);
      this.setState('replay');
      sound.play('dice');
    }
  }

  /** The recorded throw from its start at `at` (now, unless the dice are already flying), blending in from where the dice are. */
  private startThrow(at = performance.now()): void {
    if (this.appear) {
      this.appear = false;
      this.diceOpacity(1);
    }
    this.keepFrom();
    this.sim = null;
    this.setState('throw');
    this.stateStart = at;
    this.blendStart = performance.now();
    // Knocks already heard here.
    const hits = this.th!.hits;
    const f = ((this.blendStart - at) * THROW_FPS) / 1000;
    while (this.hitAt < hits.length && hits[this.hitAt] < f) this.hitAt += 2;
  }

  private settle(): void {
    if (this.settled) return;
    this.settled = true;
    this.setState('rest');
    this.showBadge();
    this.callSettled();
  }

  private skip(): void {
    if (!this.th) return;
    if (this.state === 'replay') this.startThrow();
    this.showFrame(this.th.frames, this.th.frames.length / (7 * this.count) - 1, 0, 1);
    this.settle();
  }

  /** The dice at frame `i` of a recording, `a` of the way to the next one, `k` of the way there from where they were. */
  private showFrame(f: number[], i: number, a: number, k: number): void {
    const per = 7 * this.count;
    const n = f.length / per;
    const j = Math.min(i + 1, n - 1);
    this.active.forEach((die, d) => {
      const p = i * per + d * 7;
      const q = j * per + d * 7;
      const at = (m: number) => (f[p + m] + (f[q + m] - f[p + m]) * a) / 100;
      die.position.set(at(0), at(1), at(2));
      this.qa.set(f[p + 3], f[p + 4], f[p + 5], f[p + 6]).normalize();
      this.qb.set(f[q + 3], f[q + 4], f[q + 5], f[q + 6]).normalize();
      die.quaternion.slerpQuaternions(this.qa, this.qb, a);
      if (k < 1) {
        const from = this.from[d];
        die.position.lerpVectors(from.p, die.position, ease(k));
        if (!this.takeOver) die.quaternion.slerpQuaternions(from.q, die.quaternion.clone(), ease(k));
      }
    });
  }

  /** The roll, big, above the dice. */
  private showBadge(): void {
    const mid = new Vector3();
    for (const d of this.active) mid.add(d.position);
    mid.multiplyScalar(1 / this.count);
    mid.y += 1.3;
    mid.project(this.camera);
    this.badge.style.left = `${((mid.x + 1) / 2) * this.host.clientWidth}px`;
    this.badge.style.top = `${((1 - mid.y) / 2) * this.host.clientHeight}px`;
    this.badge.style.opacity = '';
    this.badge.textContent = String(this.opts?.sum ?? '');
    this.badge.className = `dice-result show${this.opts?.sum === 7 ? ' seven' : ''}`;
  }

  // ---------------------------------------------------------------- drawing

  private frame = (now: number): void => {
    try {
      this.step(now);
    } catch (err) {
      console.error('3D dice:', err);
      this.recover();
    }
  };

  private step(now: number): void {
    const t = now - this.stateStart;
    switch (this.state) {
      case 'waiting': {
        // The dice drop onto the board and bounce once; for the player whose throw it is they hop now and then.
        const k = Math.min(1, t / DROP_MS);
        const drop = 3 * (k < 0.7 ? 1 - (k / 0.7) ** 2 : 0.18 * Math.sin(((k - 0.7) / 0.3) * Math.PI));
        const h = (now - this.hopAt) / HOP_MS;
        this.active.forEach((d, i) => {
          const hk = h - i * 0.2;
          d.position.y = 0.5 + drop + (hk > 0 && hk < 1 ? 0.7 * Math.sin(Math.PI * hk) : 0);
        });
        if (k >= 1 && h >= 1.2) {
          this.renderer.render(this.scene, this.camera);
          this.renderer.setAnimationLoop(null);
          return;
        }
        break;
      }
      case 'held':
      case 'thrown':
        this.advance(now);
        this.drawSim(this.state === 'held' ? (now - this.stateStart) / LIFT_MS : 1);
        break;
      case 'replay': {
        // Picked up off the board, then shaken in the hand as the player shook them.
        const h = this.th!.held;
        const n = h.length / (7 * this.count);
        if (n === 0) {
          this.startThrow();
          break;
        }
        if (t < PICKUP_MS) {
          if (this.appear) this.diceOpacity(t / PICKUP_MS);
          this.showFrame(h, 0, 0, t / PICKUP_MS);
          break;
        }
        if (this.appear) {
          this.appear = false;
          this.diceOpacity(1);
        }
        const f = ((t - PICKUP_MS) * THROW_FPS) / 1000;
        while (this.hitAt < this.heldHits.length && this.heldHits[this.hitAt] <= f) {
          sound.knock(this.heldHits[this.hitAt + 1] / 30);
          this.hitAt += 2;
        }
        if (f >= n - 1) {
          this.showFrame(h, n - 1, 0, 1);
          this.hitAt = 0;
          this.startThrow();
          break;
        }
        this.showFrame(h, Math.floor(f), f - Math.floor(f), 1);
        break;
      }
      case 'throw': {
        const th = this.th!;
        const n = th.frames.length / (7 * this.count);
        const f = (t * THROW_FPS) / 1000;
        // The knocks as the dice hit the board and each other.
        while (this.hitAt < th.hits.length && th.hits[this.hitAt] <= f) {
          sound.knock(th.hits[this.hitAt + 1] / 30);
          this.hitAt += 2;
        }
        const blend = (now - this.blendStart) / BLEND_MS;
        if (f >= n - 1 && blend >= 1) {
          this.showFrame(th.frames, n - 1, 0, 1);
          this.settle();
        } else this.showFrame(th.frames, Math.min(Math.floor(f), n - 1), Math.min(1, f - Math.floor(f)), blend);
        break;
      }
      case 'rest': {
        // The dice show the roll a moment, then fade away.
        if (t > REST_MS + FADE_MS) {
          this.finish();
          return;
        }
        if (t > REST_MS) {
          const o = 1 - (t - REST_MS) / FADE_MS;
          this.diceOpacity(o);
          this.badge.style.opacity = String(o);
        }
        break;
      }
      case 'idle':
        return;
    }
    this.renderer.render(this.scene, this.camera);
  }

  /** Done showing the roll: the dice go until the next turn's (or straight back, if it has come). */
  private finish(): void {
    if (this.showTimer !== null) clearTimeout(this.showTimer);
    this.showTimer = null;
    this.badge.className = 'dice-result';
    this.badge.style.opacity = '';
    this.th = null;
    this.putBack();
  }

  /** Tells the board the roll has shown; a failure there must not hold up the dice. */
  private callSettled(): void {
    try {
      this.opts?.onSettled();
    } catch (err) {
      console.error(err);
    }
  }

  /** Starts the clock on a throw being shown: if it is still on the board well after it should have gone, the board clears it. */
  private armShowTimer(th: DiceThrow): void {
    if (this.showTimer !== null) clearTimeout(this.showTimer);
    const heldMs = PICKUP_MS + ((th.held.length / (7 * (th.n ?? 2))) * 1000) / THROW_FPS;
    const due = Math.min(MAX_SHOW_MS, heldMs + th.ms + BLEND_MS + REST_MS + FADE_MS + 1500);
    this.showTimer = window.setTimeout(() => {
      this.showTimer = null;
      if (this.state === 'replay' || this.state === 'throw' || this.state === 'rest') {
        console.warn('3D dice: the throw took too long to show, so the board cleared it');
        this.clearThrow();
      }
    }, due);
  }

  /** Ends the throw being shown at once: the dice go, and the board hears that the roll has shown. */
  private clearThrow(): void {
    const settled = this.settled;
    this.settled = true;
    this.finish();
    if (!settled) this.callSettled();
  }

  /** Drawing failed: whatever was on the board ends here, so that nothing waits on it. */
  private recover(): void {
    try {
      this.endGrab();
      if (this.th) this.clearThrow();
      else this.toIdle();
    } catch (err) {
      console.error(err);
      this.renderer.setAnimationLoop(null);
      this.canvas.classList.remove('on');
    }
  }

  /** The dice go where the board wants them: waiting for this turn's roll, or away. */
  private putBack(): void {
    if (this.wantWaiting) this.enterWaiting();
    else this.toIdle();
  }

  private setState(s: State): void {
    this.state = s;
    this.stateStart = performance.now();
    this.canvas.classList.toggle('on', s !== 'idle');
    this.canvas.classList.toggle('skip', this.busy && !this.opts?.passThrough);
    this.host.style.cursor = s === 'held' ? 'grabbing' : '';
    this.renderer.setAnimationLoop(s === 'idle' ? null : this.frame);
  }

  private enterWaiting(): void {
    this.sim = null;
    this.hopAt = -Infinity;
    this.appear = false;
    this.placeAtRest();
    this.dressDice();
    this.diceOpacity(1);
    this.dice.forEach((d, i) => (d.visible = i < this.count));
    this.setState('waiting');
  }

  /** The dice in play: the first two, and the event die with Guards & Raiders. */
  private get active(): Mesh[] {
    return this.dice.slice(0, this.count);
  }

  /** White dice, the second one red with Guards & Raiders, and the event die. */
  private dressDice(): void {
    this.dice[0].material = this.white;
    this.dice[1].material = this.raiders ? this.red : this.white;
    this.dice[2].material = this.event;
  }

  private toIdle(): void {
    this.sim = null;
    for (const d of this.dice) d.visible = false;
    this.diceOpacity(1);
    this.host.style.cursor = '';
    this.setState('idle');
  }

  /** The dice side by side at the near edge of the board, each lying on a face, turned any way. */
  private placeAtRest(): void {
    const ups = [
      [0, 0, 0],
      [Math.PI / 2, 0, 0],
      [-Math.PI / 2, 0, 0],
      [Math.PI, 0, 0],
      [0, 0, Math.PI / 2],
      [0, 0, -Math.PI / 2],
    ];
    // Side by side right at the near edge, below the island (the corners hold the zoom buttons and the raider fleet).
    this.active.forEach((d, i) => {
      const side = (i - (this.count - 1) / 2) * 1.35;
      if (this.portrait) d.position.set(TRAY_W / 2 - 0.75, 0.5, side);
      else d.position.set(side, 0.5, TRAY_D / 2 - 0.75);
      const [rx, ry, rz] = ups[Math.floor(Math.random() * 6)];
      d.rotation.set(rx, ry, rz);
      this.qa.setFromAxisAngle(new Vector3(0, 1, 0), Math.random() * Math.PI * 2);
      d.quaternion.premultiply(this.qa);
    });
  }

  private keepFrom(): void {
    this.from = this.dice.map((d) => ({ p: d.position.clone(), q: d.quaternion.clone() }));
  }

  private diceOpacity(o: number): void {
    for (const m of [...this.white, ...this.red, ...this.event]) {
      m.transparent = o < 1;
      m.opacity = o;
    }
  }

  /** The board point under a point of the screen, at height `y`. */
  private toTray(cx: number, cy: number, y: number): { x: number; z: number } | null {
    const r = this.host.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    this.ray.setFromCamera(new Vector2(((cx - r.left) / r.width) * 2 - 1, -(((cy - r.top) / r.height) * 2 - 1)), this.camera);
    const { origin, direction } = this.ray.ray;
    if (Math.abs(direction.y) < 1e-6) return null;
    const t = (y - origin.y) / direction.y;
    return t > 0 ? { x: origin.x + t * direction.x, z: origin.z + t * direction.z } : null;
  }

  /** The whole board in view, seen a little from the near side: long side across a wide screen, along an upright one. */
  private fit(): void {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.portrait = h > w * 1.05;
    this.camera.aspect = w / h;
    const back = this.portrait ? new Vector3(Math.sin(TILT), Math.cos(TILT), 0) : new Vector3(0, Math.cos(TILT), Math.sin(TILT));
    if (this.portrait) this.camera.up.set(-1, 0, 0);
    else this.camera.up.set(0, 0, -1);
    const corners = [-1, 1].flatMap((sx) => [-1, 1].map((sz) => new Vector3((sx * (TRAY_W + 0.6)) / 2, 0, (sz * (TRAY_D + 0.6)) / 2)));
    let lo = 4;
    let hi = 400;
    for (let i = 0; i < 40; i++) {
      const d = (lo + hi) / 2;
      this.aim(back, d);
      const fits = corners.every((c) => {
        const p = c.clone().project(this.camera);
        return Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1;
      });
      if (fits) hi = d;
      else lo = d;
    }
    this.aim(back, hi);
    if (this.state === 'waiting' && this.dice[0].visible) {
      const keep = this.dice.map((d) => d.position.y);
      this.placeAtRest();
      this.dice.forEach((d, i) => (d.position.y = keep[i]));
    }
    if (this.state !== 'idle') this.renderer.render(this.scene, this.camera);
  }

  private aim(back: Vector3, d: number): void {
    this.camera.position.copy(back).multiplyScalar(d);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }
}
