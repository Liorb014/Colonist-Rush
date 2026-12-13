import {
  CanvasTexture,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  TorusGeometry,
  WebGLRenderer,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CUP_RANGE_X, CUP_RANGE_Z, CUP_Y, FACE_ORDER, MAX_SHAKE, SHAKE_UNIT, THROW_FPS, TRAY_D, TRAY_W, cleanShake, cupTrack } from '../game/dice3d';
import type { DiceThrow } from '../game/types';

/**
 * 3D rolling on the board: the cup in the player's hand while they shake it,
 * and the recorded throw (see game/dice3d.ts) played back for everyone. The
 * dice only show here what the rules engine worked out; nothing is decided here.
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

const dieMaterials = (red: boolean) => FACE_ORDER.map((n) => new MeshStandardMaterial({ map: faceTexture(n, red), roughness: 0.35, metalness: 0 }));

const clampInt = (v: number, max: number) => Math.max(-max, Math.min(max, Math.round(v)));

/** The cup takes this long to come up off the dice, and the dice stay this long once they rest. */
const LIFT_MS = 450;
const REST_MS = 1800;
const FADE_MS = 500;
/** A cup held after the shake that no throw comes for goes away after this. */
const HOLD_MS = 6000;

type Phase = 'idle' | 'shake' | 'hold' | 'replay' | 'throw' | 'rest';

export interface PlayOptions {
  /** The player shook this cup here themselves, so it is already in place. */
  live: boolean;
  /** The second die is red (Guards & Raiders). */
  red: boolean;
  /** The dice leave the cup. */
  onRelease: () => void;
  /** The dice have come to rest (or the player skipped ahead). */
  onSettled: () => void;
}

export class DiceStage {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(30, 1, 1, 200);
  private readonly dice: Mesh[] = [];
  private readonly white = dieMaterials(false);
  private readonly red = dieMaterials(true);
  private readonly cup = new Group();
  private readonly cupMats: MeshStandardMaterial[];
  private readonly sizeWatch: ResizeObserver;
  private portrait = false;
  private dist = 30;
  private phase: Phase = 'idle';
  private phaseStart = 0;
  // The shake: where the pointer went down and is now, and the cup's samples so far.
  private press = { x: 0, y: 0 };
  private pointer = { x: 0, y: 0 };
  private samples: number[] = [];
  private sampleTimer: number | null = null;
  private holdTimer: number | null = null;
  private tilt = { x: 0, z: 0 };
  // The throw being played.
  private th: DiceThrow | null = null;
  private opts: PlayOptions | null = null;
  private toss = { x: 1, z: 0 };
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
    host.insertBefore(this.canvas, host.querySelector('.cam-controls'));
    this.canvas.addEventListener('pointerdown', this.onSkip);

    this.scene.add(new HemisphereLight(0xffffff, 0xb9a27a, 1.5));
    const sun = new DirectionalLight(0xffffff, 2.2);
    sun.position.set(-8, 26, -10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 70 });
    this.scene.add(sun);
    const ground = new Mesh(new PlaneGeometry(TRAY_W + 6, TRAY_D + 6), new ShadowMaterial({ opacity: 0.32 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    const box = new RoundedBoxGeometry(1, 1, 1, 4, 0.12);
    for (let i = 0; i < 2; i++) {
      const die = new Mesh(box, this.white);
      die.castShadow = true;
      die.visible = false;
      this.dice.push(die);
      this.scene.add(die);
    }

    // A leather dice cup with a brass rim, closed by the hand on top.
    this.cupMats = [
      new MeshStandardMaterial({ color: 0x8a5a36, roughness: 0.75, transparent: true }),
      new MeshStandardMaterial({ color: 0x5b3a22, roughness: 0.85, transparent: true }),
      new MeshStandardMaterial({ color: 0xd8b26a, roughness: 0.35, metalness: 0.5, transparent: true }),
    ];
    // Drawn a little smaller and lower than the cup the dice are shaken in (they are out of sight inside), so it doesn't hide half the board.
    const body = new Mesh(new CylinderGeometry(1.55, 1.4, 3, 40), [this.cupMats[0], this.cupMats[1], this.cupMats[1]]);
    body.position.y = -0.5;
    body.castShadow = true;
    const rim = new Mesh(new TorusGeometry(1.55, 0.11, 10, 40), this.cupMats[2]);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 1;
    const lid = new Mesh(new TorusGeometry(1.05, 0.06, 8, 40), this.cupMats[2]);
    lid.rotation.x = Math.PI / 2;
    lid.position.y = 1.02;
    this.cup.add(body, rim, lid);
    this.cup.visible = false;
    this.scene.add(this.cup);

    this.sizeWatch = new ResizeObserver(() => this.fit());
    this.sizeWatch.observe(host);
    this.fit();
  }

  destroy(): void {
    this.stopSampling();
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.renderer.setAnimationLoop(null);
    this.sizeWatch.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onSkip);
    this.canvas.remove();
    this.renderer.dispose();
  }

  /** True while a throw is being played (the board waits for it). */
  get busy(): boolean {
    return this.phase === 'replay' || this.phase === 'throw';
  }

  // ---------------------------------------------------------------- the shake

  /** The player takes the cup: until `endShake` it follows the pointer, from the middle of the board. */
  beginShake(x: number, y: number): void {
    this.reset();
    this.press = { x, y };
    this.pointer = { x, y };
    this.samples = [];
    this.sample();
    this.sampleTimer = window.setInterval(() => this.sample(), 1000 / THROW_FPS);
    this.cupOpacity(1);
    this.cup.visible = true;
    this.setPhase('shake');
  }

  moveShake(x: number, y: number): void {
    this.pointer = { x, y };
  }

  /** The player lets go: the shake to send, or null when it was no real shake (the game then shakes for them). */
  endShake(): number[] | null {
    if (this.phase !== 'shake') return null;
    this.stopSampling();
    this.sample();
    const shake = cleanShake(this.samples);
    if (!shake) {
      this.reset();
      return null;
    }
    this.setPhase('hold');
    this.holdTimer = window.setTimeout(() => {
      this.holdTimer = null;
      if (this.phase === 'hold') this.reset();
    }, HOLD_MS);
    return shake;
  }

  cancelShake(): void {
    if (this.phase === 'shake' || this.phase === 'hold') this.reset();
  }

  /** Where the pointer puts the cup, in whole tenths: moved as far on the board as the pointer moved on the screen. */
  private target(): [number, number] {
    const dx = this.pointer.x - this.press.x;
    const dy = this.pointer.y - this.press.y;
    const k = (2 * (this.dist - CUP_Y) * Math.tan((this.camera.fov * Math.PI) / 360)) / Math.max(1, this.canvas.clientHeight);
    // Upright screens show the board turned a quarter: down the screen is along x.
    const x = this.portrait ? dy * k : dx * k;
    const z = this.portrait ? -dx * k : dy * k;
    return [clampInt(x * SHAKE_UNIT, CUP_RANGE_X * SHAKE_UNIT), clampInt(z * SHAKE_UNIT, CUP_RANGE_Z * SHAKE_UNIT)];
  }

  private sample(): void {
    this.samples.push(...this.target());
    if (this.samples.length > MAX_SHAKE * 2) this.samples.splice(0, this.samples.length - MAX_SHAKE * 2);
  }

  private stopSampling(): void {
    if (this.sampleTimer !== null) clearInterval(this.sampleTimer);
    this.sampleTimer = null;
  }

  /** The cup in the hand, where the game will have it: the same path the throw follows. */
  private drawHeldCup(): void {
    const s = this.phase === 'shake' ? [...this.samples, ...this.target()] : this.samples;
    if (s.length < 2) return;
    const track = cupTrack(s);
    const n = track.length / 2;
    const x = track[2 * n - 2];
    const z = track[2 * n - 1];
    const vx = n > 1 ? (x - track[2 * n - 4]) * 120 : 0;
    const vz = n > 1 ? (z - track[2 * n - 3]) * 120 : 0;
    this.placeCup(x, z, vx, vz);
  }

  /** The cup leans into the way it moves. */
  private placeCup(x: number, z: number, vx: number, vz: number): void {
    const lean = (v: number) => Math.max(-0.35, Math.min(0.35, v * 0.012));
    this.tilt.x += (lean(vz) - this.tilt.x) * 0.3;
    this.tilt.z += (lean(-vx) - this.tilt.z) * 0.3;
    this.cup.position.set(x, CUP_Y, z);
    this.cup.rotation.set(this.tilt.x, 0, this.tilt.z);
  }

  // ---------------------------------------------------------------- the throw

  /** Plays a throw: the end of its shake (unless the player is holding the cup already), then the dice. */
  play(th: DiceThrow, opts: PlayOptions): void {
    this.stopSampling();
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.th = th;
    this.opts = opts;
    this.settled = false;
    this.dice[0].material = this.white;
    this.dice[1].material = opts.red ? this.red : this.white;
    this.diceOpacity(1);
    const live = opts.live && this.phase === 'hold';
    const c = th.cup;
    const n = c.length / 2;
    this.toss = n > 1 ? norm(c[2 * n - 2] - c[2 * n - 4], c[2 * n - 1] - c[2 * n - 3]) : { x: 1, z: 0 };
    if (live || n === 0) {
      this.startThrow();
      return;
    }
    this.tilt = { x: 0, z: 0 };
    this.cup.visible = true;
    this.cupOpacity(0);
    this.setPhase('replay');
  }

  private startThrow(): void {
    this.setPhase('throw');
    for (const d of this.dice) d.visible = true;
    this.showFrame(0, 0);
    this.opts?.onRelease();
  }

  private settle(): void {
    if (this.settled) return;
    this.settled = true;
    this.cup.visible = false;
    this.setPhase('rest');
    this.opts?.onSettled();
  }

  /** A tap on the board while the dice roll skips to where they stop. */
  private onSkip = (ev: PointerEvent): void => {
    if (!this.busy || !this.th) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (this.phase === 'replay') this.startThrow();
    this.showFrame(this.th.frames.length / 14 - 1, 0);
    this.settle();
  };

  /** Both dice at frame `i`, `a` of the way to the next one. */
  private showFrame(i: number, a: number): void {
    const f = this.th!.frames;
    const n = f.length / 14;
    const j = Math.min(i + 1, n - 1);
    this.dice.forEach((die, d) => {
      const p = i * 14 + d * 7;
      const q = j * 14 + d * 7;
      const lerp = (k: number) => (f[p + k] + (f[q + k] - f[p + k]) * a) / 100;
      die.position.set(lerp(0), lerp(1), lerp(2));
      this.qa.set(f[p + 3], f[p + 4], f[p + 5], f[p + 6]).normalize();
      this.qb.set(f[q + 3], f[q + 4], f[q + 5], f[q + 6]).normalize();
      die.quaternion.slerpQuaternions(this.qa, this.qb, a);
    });
  }

  // ---------------------------------------------------------------- drawing

  private frame = (now: number): void => {
    const t = now - this.phaseStart;
    switch (this.phase) {
      case 'shake':
      case 'hold':
        this.drawHeldCup();
        break;
      case 'replay': {
        const c = this.th!.cup;
        const n = c.length / 2;
        const f = (t * THROW_FPS) / 1000;
        if (f >= n - 1) {
          this.startThrow();
          break;
        }
        const i = Math.floor(f);
        const a = f - i;
        const x = (c[2 * i] + (c[2 * i + 2] - c[2 * i]) * a) / 100;
        const z = (c[2 * i + 1] + (c[2 * i + 3] - c[2 * i + 1]) * a) / 100;
        this.placeCup(x, z, (c[2 * i + 2] - c[2 * i]) * 0.3, (c[2 * i + 3] - c[2 * i + 1]) * 0.3);
        this.cupOpacity(Math.min(1, t / 150));
        break;
      }
      case 'throw': {
        // The cup comes up and away, tipping the way it was going.
        const lift = Math.min(1, t / LIFT_MS);
        this.cup.visible = lift < 1;
        this.cup.position.y = CUP_Y + 6 * lift * lift;
        this.cup.rotation.set(this.toss.z * lift, 0, -this.toss.x * lift);
        this.cupOpacity(1 - lift);
        const n = this.th!.frames.length / 14;
        const f = (t * THROW_FPS) / 1000;
        if (f >= n - 1) {
          this.showFrame(n - 1, 0);
          this.settle();
        } else this.showFrame(Math.floor(f), f - Math.floor(f));
        break;
      }
      case 'rest':
        if (t > REST_MS + FADE_MS) {
          this.reset();
          return;
        }
        if (t > REST_MS) this.diceOpacity(1 - (t - REST_MS) / FADE_MS);
        break;
      case 'idle':
        return;
    }
    this.renderer.render(this.scene, this.camera);
  };

  private setPhase(p: Phase): void {
    this.phase = p;
    this.phaseStart = performance.now();
    this.canvas.classList.toggle('on', p !== 'idle');
    this.canvas.classList.toggle('skip', this.busy);
    this.renderer.setAnimationLoop(p === 'idle' ? null : this.frame);
  }

  /** Nothing on the board. */
  private reset(): void {
    this.stopSampling();
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.cup.visible = false;
    for (const d of this.dice) d.visible = false;
    this.diceOpacity(1);
    this.tilt = { x: 0, z: 0 };
    this.setPhase('idle');
  }

  private cupOpacity(o: number): void {
    for (const m of this.cupMats) m.opacity = o;
    this.cup.children[0].castShadow = o > 0.6;
  }

  private diceOpacity(o: number): void {
    for (const m of [...this.white, ...this.red]) {
      m.transparent = o < 1;
      m.opacity = o;
    }
  }

  /** The whole board in view: long side across a wide screen, along an upright one. */
  private fit(): void {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.portrait = h > w * 1.05;
    const across = (this.portrait ? TRAY_D : TRAY_W) + 1;
    const down = (this.portrait ? TRAY_W : TRAY_D) + 1;
    const tan = Math.tan((this.camera.fov * Math.PI) / 360);
    this.camera.aspect = w / h;
    this.dist = Math.max(down / 2 / tan, across / 2 / (tan * this.camera.aspect));
    this.camera.position.set(0, this.dist, 0);
    if (this.portrait) this.camera.up.set(-1, 0, 0);
    else this.camera.up.set(0, 0, -1);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
    if (this.phase !== 'idle') this.renderer.render(this.scene, this.camera);
  }
}

function norm(x: number, z: number): { x: number; z: number } {
  const l = Math.sqrt(x * x + z * z);
  return l > 0 ? { x: x / l, z: z / l } : { x: 1, z: 0 };
}
