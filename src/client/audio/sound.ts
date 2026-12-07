import { readStored, type StoragePort } from '../progress/history';

/** Oscillator settings for one synthesized hit. */
export type Voice = { freq: number; gain: number; decay: number };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const finiteOr0 = (v: number): number => (Number.isFinite(v) ? v : 0);

/** A landing thud: heavier is lower and longer, harder is louder. */
export const impactVoice = (mass: number, speed: number): Voice => {
  const m = clamp(finiteOr0(mass), 0, 200);
  const s = clamp(finiteOr0(speed), 0, 12);
  return {
    freq: clamp(260 - 30 * Math.log2(1 + m), 45, 260),
    gain: clamp((Math.sqrt(m) * s) / 60, 0.04, 0.9),
    decay: clamp(0.12 + m / 400, 0.12, 0.6),
  };
};

/** Cargo entering the water: faster entries are louder and brighter. */
export const splashVoice = (speed: number): Voice => {
  const s = clamp(finiteOr0(speed), 0, 15);
  return { freq: 1800 + s * 150, gain: clamp(0.08 + s / 14, 0, 0.7), decay: 0.45 };
};

type ToneSpec = { freq: number; to?: number; type: OscillatorType; gain: number; attack?: number; decay: number; lowpass?: number };
type NoiseSpec = { filter: BiquadFilterType; freq: number; to?: number; q?: number; gain: number; decay: number };

const MUTE_KEY = 'ferry-tilt:muted';
const VOLUME = 0.55;
const SILENT = 0.0001;

/**
 * True for a context that should be resumed: anything but running or closed.
 * Includes iOS Safari's 'interrupted' (a call or another app took the audio).
 */
export const needsResume = (state: string): boolean => state !== 'running' && state !== 'closed';

/**
 * Sounds are scheduled only on a running context. On a suspended one the clock
 * is frozen, so queued sounds would all play at once when it resumes.
 */
export const canSchedule = (state: string): boolean => state === 'running';

/** Creates the page's AudioContext, or null where Web Audio is missing or refused. */
export const browserAudio = (): AudioContext | null => {
  try {
    return typeof AudioContext === 'undefined' ? null : new AudioContext();
  } catch {
    return null;
  }
};

/**
 * Procedural sound effects: every sound is synthesized with Web Audio, so the
 * game ships no audio files. The context starts on the first user gesture
 * (browsers refuse audio before one). Without Web Audio every call is a no-op.
 */
export class Sound {
  readonly #factory: () => AudioContext | null;
  readonly #storage: StoragePort | null;
  #ctx: AudioContext | null = null;
  #master: GainNode | null = null;
  #noiseBuffer: AudioBuffer | null = null;
  #failed = false;
  #muted: boolean;
  readonly #lastAt = new Map<string, number>();
  #played = 0;

  constructor(factory: () => AudioContext | null, storage: StoragePort | null) {
    this.#factory = factory;
    this.#storage = storage;
    this.#muted = readStored(storage, MUTE_KEY) === '1';
  }

  /** True once an audio context exists. */
  get available(): boolean {
    return this.#ctx !== null;
  }

  get muted(): boolean {
    return this.#muted;
  }

  /** Audio context state ('none' before the first gesture), for diagnostics. */
  get state(): string {
    return this.#ctx?.state ?? 'none';
  }

  /** Voices scheduled so far, for diagnostics. */
  get played(): number {
    return this.#played;
  }

  setMuted(muted: boolean): void {
    this.#muted = muted;
    try {
      this.#storage?.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch {
      // Blocked storage: the choice lasts for this page only.
    }
    if (this.#ctx && this.#master) this.#master.gain.setTargetAtTime(muted ? 0 : VOLUME, this.#ctx.currentTime, 0.02);
  }

  /** Call only from a user gesture: creates the audio context if needed, then resumes it. */
  unlock(): void {
    if (!this.#ctx && !this.#failed) this.#build();
    this.resume();
  }

  /**
   * Resume an existing context (the tab is visible again). Never creates one:
   * that needs a user gesture, and this is not called from one.
   */
  resume(): void {
    if (this.#ctx && needsResume(this.#ctx.state)) void this.#ctx.resume().catch(() => undefined);
  }

  /** Stop the audio clock while the game is paused (hidden tab). */
  suspend(): void {
    if (this.#ctx?.state === 'running') void this.#ctx.suspend().catch(() => undefined);
  }

  select(): void {
    this.#tone(0, { freq: 620, type: 'triangle', gain: 0.12, decay: 0.09 });
    this.#tone(0.05, { freq: 930, type: 'triangle', gain: 0.08, decay: 0.08 });
  }

  rotate(): void {
    this.#noise(0, { filter: 'highpass', freq: 2500, gain: 0.2, decay: 0.03 });
    this.#noise(0.06, { filter: 'highpass', freq: 2800, gain: 0.16, decay: 0.03 });
  }

  /** The crane lets go: a short rope whoosh. */
  release(): void {
    this.#noise(0, { filter: 'bandpass', freq: 900, to: 280, q: 1.2, gain: 0.22, decay: 0.22 });
    this.#tone(0, { freq: 300, to: 180, type: 'sine', gain: 0.05, decay: 0.15 });
  }

  impact(mass: number, speed: number): void {
    const v = impactVoice(mass, speed);
    this.#tone(0, { freq: v.freq, to: v.freq * 0.55, type: 'sine', gain: v.gain, decay: v.decay });
    this.#noise(0, { filter: 'lowpass', freq: 500, to: 150, gain: v.gain * 0.5, decay: Math.min(0.25, v.decay) });
    // Wood knock on top of the thud for the heavy items.
    if (mass >= 55) this.#tone(0, { freq: v.freq * 2.1, type: 'triangle', gain: v.gain * 0.25, decay: 0.08 });
  }

  splash(speed: number): void {
    const v = splashVoice(speed);
    this.#noise(0, { filter: 'lowpass', freq: v.freq, to: 500, gain: v.gain, decay: v.decay });
    this.#noise(0, { filter: 'bandpass', freq: 3000, q: 0.7, gain: v.gain * 0.35, decay: 0.2 });
    for (let i = 0; i < 3; i++) {
      const f = 500 + Math.random() * 400;
      this.#tone(0.15 + i * 0.09, { freq: f, to: f * 1.6, type: 'sine', gain: 0.04, decay: 0.06 });
    }
  }

  /** Hull creak: cargo is sliding or the tilt is dangerous. Rate-limited. */
  creak(): void {
    if (!this.#every('creak', 0.9)) return;
    this.#tone(0, { freq: 95, to: 70, type: 'sawtooth', gain: 0.07, decay: 0.55, lowpass: 700 });
    this.#tone(0.05, { freq: 143, to: 105, type: 'sawtooth', gain: 0.04, decay: 0.45, lowpass: 700 });
  }

  /** Two-tone alarm while the ferry is past the capsize angle. Rate-limited. */
  alarm(): void {
    if (!this.#every('alarm', 0.5)) return;
    this.#tone(0, { freq: 740, type: 'square', gain: 0.06, decay: 0.12, lowpass: 2400 });
    this.#tone(0.16, { freq: 587, type: 'square', gain: 0.06, decay: 0.12, lowpass: 2400 });
  }

  /** Countdown second; the last one is higher. */
  tick(final: boolean): void {
    this.#tone(0, { freq: final ? 1320 : 880, type: 'sine', gain: 0.1, decay: 0.07 });
  }

  overboard(): void {
    this.#tone(0, { freq: 392, type: 'triangle', gain: 0.14, decay: 0.14 });
    this.#tone(0.16, { freq: 294, type: 'triangle', gain: 0.14, decay: 0.3 });
  }

  win(stars: number): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    for (const [i, f] of notes.entries()) this.#tone(i * 0.11, { freq: f, type: 'triangle', gain: 0.14, decay: 0.25 });
    // Ship's horn under the arpeggio.
    this.#tone(0, { freq: 196, type: 'sawtooth', gain: 0.09, attack: 0.05, decay: 0.7, lowpass: 900 });
    for (let i = 0; i < clamp(Math.round(finiteOr0(stars)), 0, 3); i++) {
      this.#tone(0.55 + i * 0.18, { freq: 1568, type: 'sine', gain: 0.09, decay: 0.18 });
    }
  }

  lose(): void {
    this.#tone(0, { freq: 330, to: 165, type: 'sawtooth', gain: 0.1, decay: 0.8, lowpass: 800 });
    this.#tone(0.25, { freq: 247, to: 123, type: 'triangle', gain: 0.08, decay: 0.7 });
  }

  /** A crest is coming: two bell strokes from the channel buoy. */
  waveWarning(): void {
    for (const at of [0, 0.38]) {
      this.#tone(at, { freq: 784, type: 'sine', gain: 0.12, decay: 0.6 });
      this.#tone(at, { freq: 1176, type: 'sine', gain: 0.04, decay: 0.35 });
    }
  }

  /** The crest reaches the hull: a low boom and a rush of water. `height` in metres. */
  waveHit(height: number): void {
    const k = clamp(finiteOr0(height) / 0.24, 0.4, 1);
    this.#tone(0, { freq: 70, to: 45, type: 'sine', gain: 0.22 * k, decay: 0.5 });
    this.#noise(0, { filter: 'lowpass', freq: 1400, to: 300, gain: 0.32 * k, decay: 0.9 });
  }

  /** Porcelain breaking: a bright crack and falling shards. */
  shatter(): void {
    this.#noise(0, { filter: 'highpass', freq: 3200, gain: 0.4, decay: 0.12 });
    for (let i = 0; i < 6; i++) {
      const f = 2200 + Math.random() * 2600;
      this.#tone(0.03 + i * 0.045 + Math.random() * 0.02, { freq: f, type: 'triangle', gain: 0.06, decay: 0.07 });
    }
  }

  /** The anchor goes over the side: chain rattle, then a splash. */
  anchor(): void {
    for (let i = 0; i < 7; i++) this.#noise(i * 0.045, { filter: 'bandpass', freq: 2400, q: 3, gain: 0.12, decay: 0.03 });
    this.#noise(0.36, { filter: 'lowpass', freq: 1600, to: 400, gain: 0.22, decay: 0.4 });
  }

  /** She leaned far and came back: a short rising chime. Rate-limited. */
  nearMiss(): void {
    if (!this.#every('near-miss', 1)) return;
    this.#tone(0, { freq: 523.25, to: 784, type: 'triangle', gain: 0.08, decay: 0.2 });
  }

  // ------------------------------------------------------------------ synthesis

  #build(): void {
    const ctx = this.#create();
    if (!ctx) {
      this.#failed = true;
      return;
    }
    const comp = ctx.createDynamicsCompressor();
    comp.connect(ctx.destination);
    const master = ctx.createGain();
    master.gain.value = this.#muted ? 0 : VOLUME;
    master.connect(comp);
    // One second of white noise, reused by every noisy sound.
    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.#ctx = ctx;
    this.#master = master;
    this.#noiseBuffer = noise;
  }

  #create(): AudioContext | null {
    try {
      return this.#factory();
    } catch {
      return null;
    }
  }

  /** The context to schedule on, or null when silent. */
  #live(): { ctx: AudioContext; out: GainNode } | null {
    if (this.#muted || !this.#ctx || !this.#master || !canSchedule(this.#ctx.state)) return null;
    return { ctx: this.#ctx, out: this.#master };
  }

  #every(key: string, seconds: number): boolean {
    const live = this.#live();
    if (!live) return false;
    const now = live.ctx.currentTime;
    const last = this.#lastAt.get(key);
    if (last !== undefined && now - last < seconds) return false;
    this.#lastAt.set(key, now);
    return true;
  }

  #envelope(ctx: AudioContext, t: number, gain: number, attack: number, decay: number): GainNode {
    const g = ctx.createGain();
    g.gain.setValueAtTime(SILENT, t);
    g.gain.exponentialRampToValueAtTime(Math.max(gain, SILENT * 2), t + attack);
    g.gain.exponentialRampToValueAtTime(SILENT, t + attack + decay);
    return g;
  }

  #tone(delay: number, s: ToneSpec): void {
    const live = this.#live();
    if (!live) return;
    const { ctx, out } = live;
    const t = ctx.currentTime + delay;
    const attack = s.attack ?? 0.005;
    const osc = ctx.createOscillator();
    osc.type = s.type;
    osc.frequency.setValueAtTime(s.freq, t);
    if (s.to !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(1, s.to), t + attack + s.decay);
    const env = this.#envelope(ctx, t, s.gain, attack, s.decay);
    if (s.lowpass !== undefined) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = s.lowpass;
      osc.connect(lp).connect(env);
    } else {
      osc.connect(env);
    }
    env.connect(out);
    osc.start(t);
    osc.stop(t + attack + s.decay + 0.05);
    this.#played++;
  }

  #noise(delay: number, s: NoiseSpec): void {
    const live = this.#live();
    if (!live || !this.#noiseBuffer) return;
    const { ctx, out } = live;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.#noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = s.filter;
    f.frequency.setValueAtTime(s.freq, t);
    if (s.to !== undefined) f.frequency.exponentialRampToValueAtTime(Math.max(1, s.to), t + s.decay);
    if (s.q !== undefined) f.Q.value = s.q;
    const env = this.#envelope(ctx, t, s.gain, 0.004, s.decay);
    src.connect(f).connect(env).connect(out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + s.decay + 0.05);
    this.#played++;
  }
}
