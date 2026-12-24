import FFT from "fft.js";

/** The comparison window is no shorter than this, with a new one every half window: otherwise a lead is confused with a delay. */
const WINDOW_SECONDS = 0.65;
/** Sound from the speakers does not return to the program faster than 5 ms, only a false peak can be there.
    Longer than half a window cannot be measured: negative delays sit there. */
const MIN_DELAY_SECONDS = 0.005, MAX_DELAY_SECONDS = 0.3;
/** Share of the past in the accumulated comparison: we remember about two seconds of music, to notice a device change. */
const KEEP = 0.8;
/** A frequency counts if the music at it is no more than 50 dB quieter than at the loudest one. */
const AUDIBLE = 1e-5;
/** Quieter than this, the music is not playing. */
const MUSIC_POWER = 1e-8;
/** A real path gives one peak 0.3-0.75 high, far above any other. Without music in the microphone
    the highest peak is at most 0.04 and almost equal to the second (measured in tests/echo.mjs and tests/mic.mjs). */
const MIN_HEIGHT = 0.08, OVER_SECOND = 2.5;
/** We look for the second peak further than this from the first: closer in lies the first one itself. */
const PEAK_SECONDS = 0.002;
/** For this many music windows in a row without confirmation we keep the previous delay: quiet places give nothing to measure. */
const TRUST_WINDOWS = 5;
/** After this many music windows we can judge whether the music is in the microphone. */
const FIRST_WINDOWS = 4;

/** Measures how many seconds it takes the music from the speakers to return to the microphone (GCC-PHAT cross-correlation). */
export class DelayMeter {
  private readonly fft: FFT;
  private readonly mic: Float64Array;
  private readonly music: Float64Array;
  private filled = 0;
  private readonly micSpectrum: Float64Array;
  private readonly musicSpectrum: Float64Array;
  /** Accumulated comparison by frequency. */
  private readonly cross: Float64Array;
  private readonly sampleRate: number;
  private readonly size: number;
  private readonly hop: number;
  /** The latest measurement, seconds; null - no music heard in the microphone. */
  delay: number | null = null;
  /** The latest window without checks, for the log: where the peak is, how high it is and how many times higher than the second. */
  latest = { at: 0, height: 0, over: 0 };
  private windows = 0;
  /** How many frequencies are accumulated in cross, with the same forgetting. */
  private weight = 0;
  private unconfirmed = 0;
  private readonly even: Float64Array;

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.size = 2 ** Math.ceil(Math.log2(WINDOW_SECONDS * sampleRate));
    this.hop = this.size / 2;
    this.fft = new FFT(this.size);
    this.mic = new Float64Array(this.size);
    this.music = new Float64Array(this.size);
    this.micSpectrum = new Float64Array(this.size * 2);
    this.musicSpectrum = new Float64Array(this.size * 2);
    this.cross = new Float64Array(this.size + 2);
    this.even = new Float64Array(this.size * 2);
  }

  /** Whether the music is heard in the microphone; null - too early to judge. */
  get leaks(): boolean | null {
    return this.delay !== null ? true : this.windows < FIRST_WINDOWS ? null : false;
  }

  push(mic: Float32Array, music: Float32Array): void {
    this.mic.set(mic, this.hop + this.filled);
    this.music.set(music, this.hop + this.filled);
    this.filled += mic.length;
    if (this.filled < this.hop) return;
    this.filled = 0;
    if (this.music.reduce((sum, v) => sum + v * v, 0) / this.size > MUSIC_POWER) this.measure();
    this.mic.copyWithin(0, this.hop);
    this.music.copyWithin(0, this.hop);
  }

  private measure(): void {
    const { micSpectrum: m, musicSpectrum: x, cross, even } = this;
    this.fft.realTransform(m, this.mic);
    this.fft.realTransform(x, this.music);
    even.fill(0);
    let loudest = 0;
    for (let k = 0; k <= this.hop; k++) loudest = Math.max(loudest, x[2 * k]! ** 2 + x[2 * k + 1]! ** 2);
    const floor = AUDIBLE * loudest;
    this.weight *= KEEP;
    for (let k = 0; k <= this.hop; k++) {
      const a = 2 * k, b = a + 1;
      cross[a]! *= KEEP;
      cross[b]! *= KEEP;
      // Frequencies where the music is silent give only noise.
      if (x[a]! ** 2 + x[b]! ** 2 > floor) {
        // We take only the phase from each window: a loud past must not outweigh a quiet present.
        const re = m[a]! * x[a]! + m[b]! * x[b]!, im = m[b]! * x[a]! - m[a]! * x[b]!, size = Math.hypot(re, im) + 1e-12;
        cross[a]! += re / size;
        cross[b]! += im / size;
        this.weight++;
      }
      even[a] = cross[a]!;
      even[b] = cross[b]!;
    }
    this.fft.completeSpectrum(even);
    this.fft.inverseTransform(m, even);
    const first = Math.round(MIN_DELAY_SECONDS * this.sampleRate), last = Math.min(this.hop, Math.round(MAX_DELAY_SECONDS * this.sampleRate));
    // 1 - the microphone repeats the music exactly at all of its frequencies.
    const scale = this.size / (2 * this.weight + 1e-9), height = (i: number) => scale * Math.abs(m[2 * i]!);
    let peak = first, second = 0;
    for (let i = first; i < last; i++) if (height(i) > height(peak)) peak = i;
    const near = PEAK_SECONDS * this.sampleRate;
    for (let i = first; i < last; i++) if (Math.abs(i - peak) > near) second = Math.max(second, height(i));
    this.windows++;
    this.latest = { at: peak / this.sampleRate, height: height(peak), over: height(peak) / (second + 1e-9) };
    if (this.latest.height > MIN_HEIGHT && this.latest.over > OVER_SECOND) {
      this.delay = this.latest.at;
      this.unconfirmed = 0;
    } else if (++this.unconfirmed > TRUST_WINDOWS) this.delay = null;
  }
}
