import FFT from "fft.js";

/** Block length in samples: capture.worklet.js collects the same amount. */
export const BLOCK = 512;
/** How much past music we remember: speaker and microphone latency plus the room's reverberation, seconds. */
const MEMORY_SECONDS = 0.4;
/** How fast the room model forgets the old: closer to 1 - more stable, further away - adapts to the new faster. */
const FORGET = 0.9995;
const NEAR_SMOOTHING = 0.8;
/** Whether the subtraction helps is judged by roughly the last three seconds of music. */
const BENEFIT_SMOOTHING = 0.996;
/** A quick check, about 0.1 s: something in the room changed abruptly and the subtraction started adding sound. */
const HARM_SMOOTHING = 0.9;
/** Quieter than this, the music is not playing. */
const MUSIC_POWER = 1e-8;
const SIZE = BLOCK * 2, BINS = BLOCK + 1;

/**
 * Subtracts the music that the page itself plays from the microphone.
 *
 * An adaptive frequency-domain Kalman filter (Enzner, Vary, 2006), split into blocks: it learns by itself how the music
 * gets from the speakers to the microphone, and keeps learning while the person sings over it.
 */
export class EchoCanceller {
  private readonly fft = new FFT(SIZE);
  private readonly parts: number;
  /** Spectra of the latest music blocks in a ring, the room model and its uncertainty. */
  private readonly music: Float64Array[];
  private readonly room: Float64Array[];
  private readonly doubt: Float64Array[];
  private readonly near = new Float64Array(BINS);
  private readonly history = new Float64Array(SIZE);
  private head = 0;
  private turn = 0;
  /** Average microphone power before and after the subtraction. */
  private before = 0;
  private after = 0;
  private lateBefore = 0;
  private lateAfter = 0;
  /** Share of cleaned sound in the output: changes smoothly, without a click. */
  private wet = 0;
  private readonly error = new Float64Array(BINS * 2);
  private readonly total = new Float64Array(BINS);
  private readonly time = new Float64Array(SIZE);
  private readonly spectrum = new Float64Array(SIZE * 2);
  private readonly wave = new Float64Array(SIZE * 2);

  constructor(sampleRate: number) {
    this.parts = Math.ceil((MEMORY_SECONDS * sampleRate) / BLOCK);
    const make = (length: number, value = 0) => Array.from({ length: this.parts }, () => new Float64Array(length).fill(value));
    this.music = make(BINS * 2);
    this.room = make(BINS * 2);
    this.doubt = make(BINS, 1);
  }

  /** How many decibels quieter the microphone got without the music over the last seconds; near zero - nothing to subtract. */
  get benefit(): number {
    return 10 * Math.log10((this.before + 1e-12) / (this.after + 1e-12));
  }

  /** mic and music are the same stretch of time; returns the microphone without the music.
      leaks - whether an independent measurement hears the music in the microphone; null - not known yet. */
  process(mic: Float32Array, music: Float32Array, leaks: boolean | null): Float32Array {
    const { parts, near, error, total } = this;
    this.history.copyWithin(0, BLOCK);
    this.history.set(music, BLOCK);
    this.head = (this.head + parts - 1) % parts;
    this.forward(this.history, this.music[this.head]!);

    const sum = this.spectrum.fill(0);
    for (let p = 0; p < parts; p++) {
      const x = this.music[(this.head + p) % parts]!, w = this.room[p]!;
      for (let i = 0; i < BINS * 2; i += 2) {
        sum[i]! += x[i]! * w[i]! - x[i + 1]! * w[i + 1]!;
        sum[i + 1]! += x[i]! * w[i + 1]! + x[i + 1]! * w[i]!;
      }
    }
    this.inverse(sum);
    const voice = new Float32Array(BLOCK);
    this.time.fill(0);
    for (let i = 0; i < BLOCK; i++) {
      voice[i] = mic[i]! - this.wave[(BLOCK + i) * 2]!;
      this.time[BLOCK + i] = voice[i]!;
    }

    this.forward(this.time, error);
    total.fill(0);
    for (let p = 0; p < parts; p++) {
      const x = this.music[(this.head + p) % parts]!, d = this.doubt[p]!;
      for (let k = 0; k < BINS; k++) total[k]! += (x[2 * k]! ** 2 + x[2 * k + 1]! ** 2) * d[k]!;
    }
    for (let k = 0; k < BINS; k++) {
      near[k] = NEAR_SMOOTHING * near[k]! + (1 - NEAR_SMOOTHING) * (error[2 * k]! ** 2 + error[2 * k + 1]! ** 2);
      total[k] = 1 / (total[k]! + 2 * near[k]! + 1e-9);
    }
    for (let p = 0; p < parts; p++) {
      const x = this.music[(this.head + p) % parts]!, w = this.room[p]!, d = this.doubt[p]!;
      for (let k = 0; k < BINS; k++) {
        const a = 2 * k, b = a + 1, gain = d[k]! * total[k]!;
        w[a]! += gain * (x[a]! * error[a]! + x[b]! * error[b]!);
        w[b]! += gain * (x[a]! * error[b]! - x[b]! * error[a]!);
        const power = x[a]! ** 2 + x[b]! ** 2;
        d[k] = FORGET ** 2 * (1 - 0.5 * gain * power) * d[k]! + (1 - FORGET ** 2) * (w[a]! ** 2 + w[b]! ** 2);
      }
    }
    // Each part of the model covers only its own stretch of time; one part per block, to save computation.
    for (let n = 0; n < 4; n++) {
      this.constrain(this.room[this.turn]!);
      this.turn = (this.turn + 1) % parts;
    }
    if (power(music) > MUSIC_POWER) {
      const before = power(mic), after = power(voice);
      this.before = BENEFIT_SMOOTHING * this.before + before;
      this.after = BENEFIT_SMOOTHING * this.after + after;
      this.lateBefore = HARM_SMOOTHING * this.lateBefore + before;
      this.lateAfter = HARM_SMOOTHING * this.lateAfter + after;
    }
    // Quieter is not proof yet: the filter can subtract the voice itself if it sings in unison with the music.
    // So when the measurement says there is no music in the microphone (headphones), we return the sound as is.
    const useful = leaks !== false && this.after < this.before && this.lateAfter < 1.1 * this.lateBefore;
    const from = this.wet, to = (this.wet = useful ? 1 : 0);
    if (from + to < 2) for (let i = 0; i < BLOCK; i++) {
      const share = from + ((to - from) * (i + 1)) / BLOCK;
      voice[i] = share * voice[i]! + (1 - share) * mic[i]!;
    }
    return voice;
  }

  private constrain(part: Float64Array): void {
    this.spectrum.fill(0);
    this.spectrum.set(part);
    this.inverse(this.spectrum);
    for (let i = 0; i < SIZE; i++) this.time[i] = i < BLOCK ? this.wave[i * 2]! : 0;
    this.forward(this.time, part);
  }

  private forward(time: Float64Array, out: Float64Array): void {
    this.fft.realTransform(this.wave, time);
    out.set(this.wave.subarray(0, BINS * 2));
  }

  private inverse(half: Float64Array): void {
    this.fft.completeSpectrum(half);
    this.fft.inverseTransform(this.wave, half);
  }
}

const power = (block: Float32Array) => block.reduce((sum, v) => sum + v * v, 0) / block.length;
