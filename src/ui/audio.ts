import { onPrefs, prefs } from './prefs';

/** Every sound the game makes, all synthesised in the browser (no audio files). */
export type Sfx =
  | 'click'
  | 'dice'
  | 'build'
  | 'coin'
  | 'card'
  | 'trade'
  | 'storm'
  | 'steal'
  | 'bad'
  | 'turn'
  | 'win'
  | 'lose'
  | 'gold'
  | 'raid'
  | 'explore'
  | 'achieve'
  | 'offer';

type Osc = OscillatorType;

/** Notes of the D major pentatonic scale across a few octaves, as frequencies. */
const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);
const PENTA = [62, 64, 66, 69, 71, 74, 76, 78, 81, 83];
/** D – A – Bm – G, one chord per bar. */
const CHORDS = [
  [50, 57, 62, 66],
  [45, 57, 61, 64],
  [47, 54, 59, 62],
  [43, 55, 59, 62],
];
const BAR = 3.2;

/** The volumes to play at: a muted channel is silent but keeps its slider setting. */
function levels(): { sfx: number; music: number } {
  const p = prefs();
  return { sfx: p.muteSfx ? 0 : p.sfx, music: p.muteMusic ? 0 : p.music };
}

class SoundEngine {
  private ctx: AudioContext | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private echo: DelayNode | null = null;
  private noise: AudioBuffer | null = null;
  private musicTimer: number | null = null;
  private nextBar = 0;
  private bar = 0;

  constructor() {
    const unlock = () => {
      this.unlock();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    onPrefs(() => this.applyVolumes());
  }

  /** Browsers only allow sound after the player has touched the page. */
  private unlock(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;
    this.sfxBus = ctx.createGain();
    this.sfxBus.connect(ctx.destination);
    this.musicBus = ctx.createGain();
    // A soft echo gives the music some space.
    const echo = ctx.createDelay(1);
    echo.delayTime.value = 0.36;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.32;
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    echo.connect(feedback).connect(echo);
    echo.connect(wet).connect(this.musicBus);
    this.echo = echo;
    this.musicBus.connect(ctx.destination);
    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.applyVolumes();
  }

  private applyVolumes(): void {
    const p = levels();
    if (!this.ctx || !this.sfxBus || !this.musicBus) return;
    const now = this.ctx.currentTime;
    this.sfxBus.gain.setTargetAtTime(p.sfx * 0.9, now, 0.05);
    this.musicBus.gain.setTargetAtTime(p.music * 0.5, now, 0.3);
    if (p.music > 0 && this.musicTimer === null) this.startMusic();
    if (p.music === 0 && this.musicTimer !== null) this.stopMusic();
  }

  // -------------------------------------------------------------- helpers

  private tone(freq: number, start: number, dur: number, opts: { type?: Osc; gain?: number; attack?: number; to?: number; bus?: AudioNode; detune?: number } = {}): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(freq, start);
    if (opts.to) osc.frequency.exponentialRampToValueAtTime(opts.to, start + dur);
    if (opts.detune) osc.detune.value = opts.detune;
    const peak = opts.gain ?? 0.3;
    const attack = opts.attack ?? 0.005;
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(peak, start + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(g).connect(opts.bus ?? this.sfxBus!);
    osc.start(start);
    osc.stop(start + dur + 0.05);
  }

  private burst(start: number, dur: number, opts: { freq?: number; q?: number; gain?: number; type?: BiquadFilterType; to?: number } = {}): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = opts.type ?? 'bandpass';
    filter.frequency.setValueAtTime(opts.freq ?? 2000, start);
    if (opts.to) filter.frequency.exponentialRampToValueAtTime(opts.to, start + dur);
    filter.Q.value = opts.q ?? 1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(opts.gain ?? 0.3, start + Math.min(0.02, dur / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    src.connect(filter).connect(g).connect(this.sfxBus!);
    src.start(start, Math.random() * 0.5);
    src.stop(start + dur + 0.05);
  }

  // ---------------------------------------------------------------- sfx

  /** A die knocking on the board or on the other die: `hard` from a tap (0) to a crack (1). */
  knock(hard: number): void {
    if (!this.ctx || levels().sfx <= 0) return;
    // A knock that can't be played is just not heard: it must never stop the dice.
    try {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      const t = this.ctx.currentTime + 0.005;
      const g = Number.isFinite(hard) ? Math.max(0.15, Math.min(1, hard)) : 0.5;
      this.burst(t, 0.04, { freq: 1600 + Math.random() * 1800, q: 3, gain: 0.3 * g });
      this.tone(180 + Math.random() * 140, t, 0.06, { type: 'triangle', gain: 0.16 * g });
    } catch {
      // Not heard.
    }
  }

  play(name: Sfx): void {
    if (!this.ctx || levels().sfx <= 0) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const t = this.ctx.currentTime + 0.01;
    switch (name) {
      case 'click':
        this.tone(1100, t, 0.05, { gain: 0.08 });
        break;
      case 'dice': {
        let at = t;
        for (let i = 0; i < 7; i++) {
          this.burst(at, 0.05, { freq: 2500 + Math.random() * 2000, q: 4, gain: 0.25 });
          this.tone(300 + Math.random() * 200, at, 0.04, { type: 'triangle', gain: 0.08 });
          at += 0.04 + Math.random() * 0.06;
        }
        this.tone(140, at, 0.12, { type: 'sine', gain: 0.25 });
        break;
      }
      case 'build':
        this.tone(190, t, 0.12, { type: 'triangle', gain: 0.35 });
        this.tone(130, t + 0.09, 0.16, { type: 'triangle', gain: 0.3 });
        this.burst(t, 0.03, { freq: 1500, q: 2, gain: 0.15 });
        break;
      case 'coin':
        this.tone(1318, t, 0.12, { gain: 0.16 });
        this.tone(1760, t + 0.07, 0.35, { gain: 0.16 });
        break;
      case 'card':
        this.burst(t, 0.18, { freq: 1200, to: 5000, q: 1.5, gain: 0.18, type: 'bandpass' });
        break;
      case 'trade':
        this.tone(660, t, 0.15, { type: 'triangle', gain: 0.16 });
        this.tone(880, t + 0.1, 0.25, { type: 'triangle', gain: 0.16 });
        break;
      case 'storm':
        this.burst(t, 1.4, { freq: 180, q: 0.7, gain: 0.5, type: 'lowpass', to: 60 });
        this.burst(t + 0.05, 0.25, { freq: 900, q: 0.6, gain: 0.3, type: 'lowpass', to: 200 });
        break;
      case 'steal':
        this.tone(1200, t, 0.25, { type: 'sine', gain: 0.15, to: 380 });
        break;
      case 'bad':
        this.tone(140, t, 0.18, { type: 'sawtooth', gain: 0.1 });
        this.tone(110, t + 0.1, 0.22, { type: 'sawtooth', gain: 0.1 });
        break;
      case 'turn':
        [1047, 1319, 1568].forEach((f, i) => this.tone(f, t + i * 0.11, 0.7, { gain: 0.16 }));
        this.tone(2093, t + 0.33, 0.9, { gain: 0.07 });
        break;
      case 'offer':
        this.tone(1047, t, 0.18, { gain: 0.14 });
        this.tone(1047, t + 0.2, 0.3, { gain: 0.14 });
        break;
      case 'win':
        [523, 659, 784, 1047].forEach((f, i) => this.tone(f, t + i * 0.14, 0.4, { type: 'triangle', gain: 0.22 }));
        [523, 659, 784, 1047].forEach((f) => this.tone(f, t + 0.6, 1.4, { type: 'triangle', gain: 0.12 }));
        break;
      case 'lose':
        [392, 349, 311].forEach((f, i) => this.tone(f, t + i * 0.22, 0.5, { type: 'triangle', gain: 0.18 }));
        break;
      case 'gold':
        for (let i = 0; i < 6; i++) this.tone(1500 + Math.random() * 1500, t + i * 0.05, 0.2, { gain: 0.08 });
        break;
      case 'raid':
        this.tone(220, t, 0.9, { type: 'sawtooth', gain: 0.12, attack: 0.08, to: 196 });
        this.tone(110, t, 0.9, { type: 'sawtooth', gain: 0.08, attack: 0.08 });
        break;
      case 'explore':
        this.burst(t, 0.5, { freq: 400, to: 3000, q: 2, gain: 0.18 });
        break;
      case 'achieve':
        [784, 988, 1175].forEach((f) => this.tone(f, t, 0.8, { type: 'triangle', gain: 0.12 }));
        break;
    }
  }

  // --------------------------------------------------------------- music

  private startMusic(): void {
    if (!this.ctx || this.musicTimer !== null) return;
    this.nextBar = this.ctx.currentTime + 0.3;
    this.musicTimer = window.setInterval(() => this.scheduleMusic(), 250);
  }

  private stopMusic(): void {
    if (this.musicTimer !== null) clearInterval(this.musicTimer);
    this.musicTimer = null;
  }

  /** Schedules the bars that start within the next second: a soft pad, a bass note and a few plucked notes. */
  private scheduleMusic(): void {
    const ctx = this.ctx!;
    const bus = this.musicBus!;
    while (this.nextBar < ctx.currentTime + 1) {
      const t = this.nextBar;
      const chord = CHORDS[this.bar % CHORDS.length];
      // Pad: two slightly detuned voices per note, slow in and out.
      for (const n of chord.slice(1)) {
        for (const d of [-6, 6]) this.tone(midi(n), t, BAR + 0.6, { type: 'sine', gain: 0.035, attack: 0.9, bus, detune: d });
      }
      this.tone(midi(chord[0] - 12), t, BAR * 0.5, { type: 'triangle', gain: 0.07, attack: 0.05, bus });
      this.tone(midi(chord[0] - 12), t + BAR / 2, BAR * 0.5, { type: 'triangle', gain: 0.05, attack: 0.05, bus });
      // Plucks: a sparse, wandering melody, echoed.
      for (let step = 0; step < 8; step++) {
        if (Math.random() > (step % 2 ? 0.22 : 0.4)) continue;
        const note = PENTA[Math.floor(Math.random() * PENTA.length)];
        const at = t + (step * BAR) / 8;
        this.tone(midi(note), at, 0.9, { type: 'sine', gain: 0.06, bus: this.echo! });
        this.tone(midi(note), at, 0.6, { type: 'triangle', gain: 0.035, bus });
      }
      this.bar++;
      this.nextBar += BAR;
    }
  }
}

export const sound = new SoundEngine();
