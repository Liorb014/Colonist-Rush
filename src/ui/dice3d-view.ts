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
import { CUP_RANGE_X, CUP_RANGE_Z, CUP_Y, FACE_ORDER, MAX_SHAKE, PICKUP_MS, SHAKE_UNIT, THROW_FPS, TRAY_D, TRAY_W, cleanShake, cupTrack } from '../game/dice3d';
import type { DiceThrow } from '../game/types';
import { sound } from './audio';

/**
 * 3D rolling on the board. At the start of a turn the dice wait on the board;
 * the player whose turn it is picks them up (press on them), shakes them in
 * the hand (move) and throws them (let go): the hand's path goes to the rules
 * engine, which throws the dice under physics and records the throw (see
 * game/dice3d.ts). Every board plays that recording back; nothing is decided
 * here. Once the dice have shown the roll they go away until the next turn.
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

/** Glossy dice, with a golden glow for the moment they show the roll. */
const dieMaterials = (red: boolean) =>
  FACE_ORDER.map((n) => new MeshPhysicalMaterial({ map: faceTexture(n, red), roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.15, emissive: 0xffd36b, emissiveIntensity: 0 }));

const clampInt = (v: number, max: number) => Math.max(-max, Math.min(max, Math.round(v)));
const ease = (k: number) => 1 - (1 - k) * (1 - k);

/** The camera leans this far (radians) from straight down, so the dice show their sides. */
const TILT = 0.3;
/** The dice drop onto the board this long when a turn starts. */
const DROP_MS = 380;
/** The dice blend this long from the hand into the recorded throw. */
const BLEND_MS = 120;
/** Once they rest the dice show the roll this long, then fade out this long. */
const REST_MS = 1900;
const FADE_MS = 500;
/** Dice let go with no throw coming back go back to the board after this. */
const THROWN_MS = 5000;

type State = 'idle' | 'waiting' | 'held' | 'thrown' | 'replay' | 'throw' | 'rest';

export interface PlayOptions {
  /** The player threw these dice here themselves, so they are already in the air. */
  live: boolean;
  /** The second die is red (Guards & Raiders). */
  red: boolean;
  /** What the dice add up to, for the badge once they rest. */
  sum: number;
  /** The dice have come to rest (or the player skipped ahead). */
  onSettled: () => void;
}

export class DiceStage {
  /** The player let go of the dice: the hand's path, to send with the roll. */
  onThrow: (shake: number[] | null) => void = () => {};
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(32, 1, 1, 400);
  private readonly ray = new Raycaster();
  private readonly dice: Mesh[] = [];
  private readonly white = dieMaterials(false);
  private readonly red = dieMaterials(true);
  private readonly badge: HTMLDivElement;
  private readonly sizeWatch: ResizeObserver;
  private portrait = false;
  private state: State = 'idle';
  private stateStart = 0;
  private lastTick = 0;
  // What the board wants: dice waiting for this turn's roll, mine to throw, the second one red.
  private wantWaiting = false;
  private mine = false;
  private redDie = false;
  // The hand.
  private pointerId = -1;
  private pointer = { x: 0, y: 0 };
  private samples: number[] = [];
  private sampleTimer: number | null = null;
  private thrownTimer: number | null = null;
  private clickTimer: number | null = null;
  private swallowClick = false;
  private lastRattle = 0;
  private readonly spin = [new Vector3(1, 0.3, 0.2).normalize(), new Vector3(-0.2, 0.5, 1).normalize()];
  // Where the dice were when they were picked up or thrown, to move on smoothly from there.
  private from: Array<{ p: Vector3; q: Quaternion }> = [];
  // The throw being played.
  private th: DiceThrow | null = null;
  private opts: PlayOptions | null = null;
  private hitAt = 0;
  private settled = false;
  private readonly qa = new Quaternion();
  private readonly qb = new Quaternion();
  private readonly dq = new Quaternion();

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
    for (let i = 0; i < 2; i++) {
      const die = new Mesh(box, this.white);
      die.castShadow = true;
      die.visible = false;
      this.dice.push(die);
      this.scene.add(die);
    }

    this.sizeWatch = new ResizeObserver(() => this.fit());
    this.sizeWatch.observe(host);
    this.fit();
  }

  destroy(): void {
    this.endGrab();
    for (const t of [this.thrownTimer, this.clickTimer]) if (t !== null) clearTimeout(t);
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

  /** The dice wait on the board for this turn's roll (`mine`: for me to throw), or not. */
  setWaiting(on: boolean, mine: boolean, red: boolean): void {
    const was = this.wantWaiting;
    this.wantWaiting = on;
    this.mine = mine;
    this.redDie = red;
    if (on && this.state === 'idle') this.enterWaiting();
    else if (!on && this.state === 'waiting') this.toIdle();
    if (!mine && this.state === 'waiting') this.host.style.cursor = '';
    if (on && !was && this.state === 'rest') {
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
    this.samples = [];
    this.sample();
    this.sampleTimer = window.setInterval(() => this.sample(), 1000 / THROW_FPS);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onCancel);
    this.keepFrom();
    this.setState('held');
    sound.play('dice');
  };

  private onMove = (ev: PointerEvent): void => {
    if (ev.pointerId === this.pointerId) this.pointer = { x: ev.clientX, y: ev.clientY };
  };

  private onUp = (ev: PointerEvent): void => {
    if (ev.pointerId !== this.pointerId) return;
    this.pointer = { x: ev.clientX, y: ev.clientY };
    this.sample();
    this.endGrab();
    const shake = cleanShake(this.samples);
    this.setState('thrown');
    this.thrownTimer = window.setTimeout(() => {
      this.thrownTimer = null;
      if (this.state === 'thrown') this.putBack();
    }, THROWN_MS);
    this.onThrow(shake);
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
    if (this.sampleTimer !== null) clearInterval(this.sampleTimer);
    this.sampleTimer = null;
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

  /** Where the hand is: right under the pointer, in whole tenths, within reach of the board. */
  private handTarget(): [number, number] {
    const p = this.toTray(this.pointer.x, this.pointer.y, CUP_Y) ?? { x: 0, z: 0 };
    return [clampInt(p.x * SHAKE_UNIT, CUP_RANGE_X * SHAKE_UNIT), clampInt(p.z * SHAKE_UNIT, CUP_RANGE_Z * SHAKE_UNIT)];
  }

  private sample(): void {
    this.samples.push(...this.handTarget());
    if (this.samples.length > MAX_SHAKE * 2) this.samples.splice(0, this.samples.length - MAX_SHAKE * 2);
  }

  /** The dice in the hand at (x, z), moving at (vx, vz): rattling and turning, faster the harder they are shaken. */
  private placeHeld(x: number, z: number, vx: number, vz: number, dt: number, now: number, lift = 1): void {
    const speed = Math.sqrt(vx * vx + vz * vz);
    const shake = Math.min(1, speed / 12);
    this.dice.forEach((d, i) => {
      const side = i ? 1 : -1;
      const jig = 0.06 + 0.16 * shake;
      const tx = x + side * 0.62 + Math.sin(now * 0.037 + i * 2.1) * jig;
      const ty = CUP_Y + Math.sin(now * 0.021 + i * 1.7) * (0.12 + 0.2 * shake);
      const tz = z + side * 0.22 + Math.cos(now * 0.029 + i * 1.3) * jig;
      if (lift < 1) {
        const k = ease(lift);
        const f = this.from[i];
        d.position.set(f.p.x + (tx - f.p.x) * k, f.p.y + (ty - f.p.y) * k, f.p.z + (tz - f.p.z) * k);
      } else d.position.set(tx, ty, tz);
      const axis = this.spin[i];
      axis.x += (Math.random() - 0.5) * 0.3;
      axis.y += (Math.random() - 0.5) * 0.3;
      axis.z += (Math.random() - 0.5) * 0.3;
      axis.normalize();
      this.dq.setFromAxisAngle(axis, (4 + speed * 0.6) * dt);
      d.quaternion.premultiply(this.dq);
    });
    if (speed > 9 && now - this.lastRattle > 650) {
      this.lastRattle = now;
      sound.play('dice');
    }
  }

  /** The dice in the hand from its samples: the same path the game throws them from. */
  private drawHand(dt: number, now: number): void {
    const s = this.state === 'held' ? [...this.samples, ...this.handTarget()] : this.samples;
    if (s.length < 2) return;
    const track = cupTrack(s);
    const n = track.length / 2;
    const x = track[2 * n - 2];
    const z = track[2 * n - 1];
    const vx = n > 1 ? (x - track[2 * n - 4]) * 120 : 0;
    const vz = n > 1 ? (z - track[2 * n - 3]) * 120 : 0;
    const lift = this.state === 'held' ? Math.min(1, (now - this.stateStart) / 140) : 1;
    this.placeHeld(x, z, vx, vz, dt, now, lift);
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
    this.settled = false;
    this.hitAt = 0;
    this.dice[0].material = this.white;
    this.dice[1].material = opts.red ? this.red : this.white;
    this.glow(0);
    this.diceOpacity(1);
    this.badge.className = 'dice-result';
    if (!this.dice[0].visible) this.placeAtRest();
    for (const d of this.dice) d.visible = true;
    this.keepFrom();
    if (live) this.startThrow();
    else {
      this.setState('replay');
      sound.play('dice');
    }
  }

  private startThrow(): void {
    this.keepFrom();
    this.setState('throw');
  }

  private settle(): void {
    if (this.settled) return;
    this.settled = true;
    this.setState('rest');
    this.showBadge();
    this.opts?.onSettled();
  }

  private skip(): void {
    if (!this.th) return;
    if (this.state === 'replay') this.startThrow();
    this.showFrame(this.th.frames.length / 14 - 1, 0, 1);
    this.settle();
  }

  /** Both dice at frame `i`, `a` of the way to the next one, `k` of the way there from where they were. */
  private showFrame(i: number, a: number, k: number): void {
    const f = this.th!.frames;
    const n = f.length / 14;
    const j = Math.min(i + 1, n - 1);
    this.dice.forEach((die, d) => {
      const p = i * 14 + d * 7;
      const q = j * 14 + d * 7;
      const at = (m: number) => (f[p + m] + (f[q + m] - f[p + m]) * a) / 100;
      die.position.set(at(0), at(1), at(2));
      this.qa.set(f[p + 3], f[p + 4], f[p + 5], f[p + 6]).normalize();
      this.qb.set(f[q + 3], f[q + 4], f[q + 5], f[q + 6]).normalize();
      die.quaternion.slerpQuaternions(this.qa, this.qb, a);
      if (k < 1) {
        const from = this.from[d];
        die.position.lerpVectors(from.p, die.position, ease(k));
        die.quaternion.slerpQuaternions(from.q, die.quaternion.clone(), ease(k));
      }
    });
  }

  /** The roll, big, above the dice. */
  private showBadge(): void {
    const mid = new Vector3().addVectors(this.dice[0].position, this.dice[1].position).multiplyScalar(0.5);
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
    const t = now - this.stateStart;
    const dt = Math.min(0.05, (now - (this.lastTick || now)) / 1000);
    this.lastTick = now;
    switch (this.state) {
      case 'waiting': {
        // The dice drop onto the board, bounce once and lie still (then the drawing stops).
        const k = Math.min(1, t / DROP_MS);
        const bounce = k < 0.7 ? 1 - (k / 0.7) ** 2 : 0.18 * Math.sin(((k - 0.7) / 0.3) * Math.PI);
        for (const d of this.dice) d.position.y = 0.5 + 3 * bounce;
        if (k >= 1) {
          this.renderer.render(this.scene, this.camera);
          this.renderer.setAnimationLoop(null);
          return;
        }
        break;
      }
      case 'held':
      case 'thrown':
        this.drawHand(dt, now);
        break;
      case 'replay': {
        const c = this.th!.cup;
        const n = c.length / 2;
        if (n === 0) {
          this.startThrow();
          break;
        }
        if (t < PICKUP_MS) {
          this.placeHeld(c[0] / 100, c[1] / 100, 0, 0, dt, now, t / PICKUP_MS);
          break;
        }
        const f = ((t - PICKUP_MS) * THROW_FPS) / 1000;
        if (f >= n - 1) {
          this.startThrow();
          break;
        }
        const i = Math.floor(f);
        const a = f - i;
        const x = (c[2 * i] + (c[2 * i + 2] - c[2 * i]) * a) / 100;
        const z = (c[2 * i + 1] + (c[2 * i + 3] - c[2 * i + 1]) * a) / 100;
        this.placeHeld(x, z, ((c[2 * i + 2] - c[2 * i]) * THROW_FPS) / 100, ((c[2 * i + 3] - c[2 * i + 1]) * THROW_FPS) / 100, dt, now);
        break;
      }
      case 'throw': {
        const th = this.th!;
        const n = th.frames.length / 14;
        const f = (t * THROW_FPS) / 1000;
        // The knocks as the dice hit the board and each other.
        while (this.hitAt < th.hits.length && th.hits[this.hitAt] <= f) {
          sound.knock(th.hits[this.hitAt + 1] / 30);
          this.hitAt += 2;
        }
        if (f >= n - 1) {
          this.showFrame(n - 1, 0, 1);
          this.settle();
        } else this.showFrame(Math.floor(f), f - Math.floor(f), t / BLEND_MS);
        break;
      }
      case 'rest': {
        // A golden flash as the roll shows, then the dice wait a moment and fade away.
        this.glow(t < 120 ? (t / 120) * 0.55 : Math.max(0, 0.55 * (1 - (t - 120) / 700)));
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
  };

  /** Done showing the roll: the dice go until the next turn's (or straight back, if it has come). */
  private finish(): void {
    this.badge.className = 'dice-result';
    this.badge.style.opacity = '';
    this.th = null;
    this.putBack();
  }

  /** The dice go where the board wants them: waiting for this turn's roll, or away. */
  private putBack(): void {
    if (this.wantWaiting) this.enterWaiting();
    else this.toIdle();
  }

  private setState(s: State): void {
    this.state = s;
    this.stateStart = performance.now();
    this.lastTick = 0;
    this.canvas.classList.toggle('on', s !== 'idle');
    this.canvas.classList.toggle('skip', this.busy);
    this.host.style.cursor = s === 'held' ? 'grabbing' : '';
    this.renderer.setAnimationLoop(s === 'idle' ? null : this.frame);
  }

  private enterWaiting(): void {
    this.placeAtRest();
    this.dice[0].material = this.white;
    this.dice[1].material = this.redDie ? this.red : this.white;
    this.diceOpacity(1);
    this.glow(0);
    for (const d of this.dice) d.visible = true;
    this.setState('waiting');
  }

  private toIdle(): void {
    for (const d of this.dice) d.visible = false;
    this.diceOpacity(1);
    this.glow(0);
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
    this.dice.forEach((d, i) => {
      const side = i ? 1 : -1;
      if (this.portrait) d.position.set(TRAY_W / 2 - 1.8, 0.5, side * 0.8);
      else d.position.set(side * 0.8, 0.5, TRAY_D / 2 - 1.8);
      const [rx, ry, rz] = ups[Math.floor(Math.random() * 6)];
      d.rotation.set(rx, ry, rz);
      this.qa.setFromAxisAngle(new Vector3(0, 1, 0), Math.random() * Math.PI * 2);
      d.quaternion.premultiply(this.qa);
    });
  }

  private keepFrom(): void {
    this.from = this.dice.map((d) => ({ p: d.position.clone(), q: d.quaternion.clone() }));
  }

  private glow(g: number): void {
    for (const m of [...this.white, ...this.red]) m.emissiveIntensity = g;
  }

  private diceOpacity(o: number): void {
    for (const m of [...this.white, ...this.red]) {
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
