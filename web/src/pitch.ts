import { PitchDetector } from "pitchy";

const MIN_HZ = 65, MAX_HZ = 1100;
/** How much the sound resembles a note: below this - noise, breathing, sibilants. */
const MIN_CLARITY = 0.75;
/** Quieter than this (about -56 dB) is silence in the room. */
const MIN_LEVEL = 0.0015;
const SHORT = 1024, LONG = 2048;
/** Below this too few periods fit in the short window: we trust the long one. */
const LOW_HZ = 150;
const JUMP_SEMITONES = 7;
/** How long we remember the last note, to tell an octave jump from a new phrase. */
const MEMORY_SECONDS = 0.2;

export interface PitchPoint {
  /** Time of the middle of the short window on the clock the samples came with, seconds.
      The long window is 10 ms older, but a common grid matters more: point times only increase. */
  time: number;
  /** Pitch in MIDI semitones; null - no voice. */
  midi: number | null;
}

/** A point together with the loudness of the same short window. */
export interface HeardPoint extends PitchPoint { level: number }

/** Pitch of a single voice from a stream of short blocks. */
export class PitchTracker {
  private readonly buffer = new Float32Array(LONG);
  private readonly short = PitchDetector.forFloat32Array(SHORT);
  private readonly long = PitchDetector.forFloat32Array(LONG);
  private readonly recent: HeardPoint[] = [];
  private last: { time: number; midi: number } | null = null;

  private readonly sampleRate: number;

  private readonly minLevel: number;
  private readonly minClarity: number;

  constructor(sampleRate: number, minLevel = MIN_LEVEL, minClarity = MIN_CLARITY) {
    this.minClarity = minClarity;
    this.minLevel = minLevel;
    this.sampleRate = sampleRate;
  }

  /** Takes the next block; returns a point one block late: that block is needed to remove clicks. */
  push(block: Float32Array, firstFrame: number): HeardPoint | null {
    this.buffer.copyWithin(0, block.length);
    this.buffer.set(block, LONG - block.length);
    const end = (firstFrame + block.length) / this.sampleRate;
    const level = loudness(this.buffer.subarray(LONG - SHORT)), midi = level < this.minLevel ? null : this.detect(end);
    const time = end - SHORT / 2 / this.sampleRate;
    if (midi !== null) this.last = { time, midi };
    this.recent.push({ time, midi, level });
    if (this.recent.length < 3) return null;
    const [before, middle, after] = this.recent as [HeardPoint, HeardPoint, HeardPoint];
    this.recent.shift();
    return { time: middle.time, midi: smooth(before.midi, middle.midi, after.midi), level: middle.level };
  }

  private detect(end: number): number | null {
    const tail = this.buffer.subarray(LONG - SHORT);
    const quick = this.find(this.short, tail);
    const known = this.last && end - this.last.time < MEMORY_SECONDS ? this.last.midi : null;
    const suspicious = quick === null || quick < toMidi(LOW_HZ) || (known !== null && Math.abs(quick - known) > JUMP_SEMITONES);
    if (!suspicious) return quick;
    const careful = this.find(this.long, this.buffer);
    if (careful === null) return quick;
    return quick === null || known === null || Math.abs(careful - known) <= Math.abs(quick - known) ? careful : quick;
  }

  private find(detector: PitchDetector<Float32Array>, samples: Float32Array): number | null {
    const [hz, clarity] = detector.findPitch(samples, this.sampleRate);
    return clarity >= this.minClarity && hz >= MIN_HZ && hz <= MAX_HZ ? toMidi(hz) : null;
  }
}

function loudness(samples: Float32Array): number {
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  return Math.sqrt(energy / samples.length);
}

const toMidi = (hz: number) => 69 + 12 * Math.log2(hz / 440);

/** Median of three neighboring points; a lone point in silence is a click. */
function smooth(before: number | null, middle: number | null, after: number | null): number | null {
  if (middle === null || (before === null && after === null)) return null;
  if (before === null || after === null) return middle;
  return Math.max(Math.min(before, middle), Math.min(Math.max(before, middle), after));
}
