import type { PitchPoint } from "./pitch";
import { frameAt, type Song } from "./song.ts";

/** Closer than this to the singer - on the note. */
const HIT_SEMITONES = 1;
/** A small time tolerance: nobody comes in frame-perfect. Nearest frames first. */
const LENIENCY = [0, -1, 1, -2, 2, -3, 3];
/** How many of the latest points decide which octave the person sings in, and what share must favor a change. */
const OCTAVE_VOTES = 120, OCTAVE_MAJORITY = 0.6;
/** With fewer comparisons than this (about a second of singing) the score means nothing. */
const MIN_JUDGED = 100;
/** How long after the song stops we still wait for the voice that is on its way. */
const TAIL_SECONDS = 1;

interface SungPoint extends PitchPoint {
  /** How many semitones to shift the voice by to put it in the singer's octave. */
  shift: number;
}
/** One take from the song's start to its stop. */
interface Run {
  /** Limits in song time, as the person heard it. */
  from: number; until: number;
  /** Start and end of accepting points, on the AudioContext clock. */
  startedAt: number; closesAt: number;
  points: SungPoint[];
  votes: number[];
  shift: number;
}
export interface Judged { time: number; midi: number; /** Difference from the singer in semitones; null - the singer is silent. */ off: number | null }

/** A moment when the singer sings confidently, and what the person sang at that time. */
export interface Compared {
  time: number;
  /** The singer's note in the octave the person sings in. */
  wanted: number;
  /** The person's difference in semitones; null - they were silent. */
  off: number | null;
  /** The same without the time tolerance: it reveals slightly flat singing. */
  exact: number | null;
}

/** What the person sang over one song. Points hold time without the delay correction, so it can be changed later. */
export class Take {
  private runs: Run[] = [];
  private delay = 0;
  private cached: number | null | undefined;
  private readonly song: Song;
  private voice: number;

  constructor(song: Song, voice: number) {
    this.song = song;
    this.voice = voice;
  }

  /** Whose part we sing: the line and the score are compared with this voice. */
  follow(voice: number): void {
    this.voice = voice;
    this.replay();
  }

  /** Delay from the song in the headphones to the voice in the program, seconds. */
  setDelay(seconds: number): void {
    this.delay = seconds;
    this.replay();
  }

  /** The song was started from position `from`: old singing beyond it is erased. */
  start(from: number, startedAt: number): void {
    const shift = this.runs.at(-1)?.shift ?? 0;
    for (const run of this.runs) run.until = Math.min(run.until, from);
    this.runs = this.runs.filter((run) => run.from < run.until && run.points.length);
    this.runs.push({ from, until: Infinity, startedAt, closesAt: Infinity, points: [], votes: [], shift });
    this.cached = undefined;
  }

  /** The song was stopped here. The voice is still on its way, so points before this position may come later. */
  finish(at: number, stoppedAt: number): void {
    const run = this.runs.at(-1);
    if (!run) return;
    run.until = Math.min(run.until, at);
    run.closesAt = stoppedAt + TAIL_SECONDS;
    this.cached = undefined;
  }

  /** A point on the AudioContext clock. Right after a seek both takes get it: the delay decides whose it is. */
  add({ time, midi }: PitchPoint): void {
    for (const run of this.runs) {
      if (time < run.startedAt || time > run.closesAt) continue;
      const point = { time: run.from + time - run.startedAt, midi, shift: run.shift };
      this.vote(run, point);
      run.points.push(point);
      this.cached = undefined;
    }
  }

  get empty(): boolean {
    return this.runs.every((run) => !run.points.length);
  }

  /** Pitch in the singer's octave: for the live point, even when the song is stopped. */
  fold(midi: number): number {
    return midi + (this.runs.at(-1)?.shift ?? 0);
  }

  /** Another singer or another delay: work out the octave of what is already sung again. */
  private replay(): void {
    for (const run of this.runs) {
      run.votes = [];
      for (const point of run.points) this.vote(run, point);
    }
    this.cached = undefined;
  }

  /** The octave changes only if the person steadily sings in another one: otherwise the line would jump. */
  private vote(run: Run, point: SungPoint): void {
    const time = point.time - this.delay;
    point.shift = run.shift;
    if (point.midi === null || time < run.from || time >= run.until) return;
    const target = this.target(time, (t) => Math.abs((((t - point.midi!) % 12) + 18) % 12 - 6));
    if (target === null) return;
    const shift = Math.round((target - point.midi) / 12) * 12;
    run.votes.push(shift);
    if (run.votes.length > OCTAVE_VOTES) run.votes.shift();
    if (shift === run.shift) return;
    const share = run.votes.filter((v) => v === shift).length / run.votes.length;
    if (share >= OCTAVE_MAJORITY) point.shift = run.shift = shift;
  }

  /** The singer's note near this moment that is closest by the distance measure; on a tie, the nearest in time. */
  private target(time: number, distance: (midi: number) => number): number | null {
    const { pitch } = this.song.voices[this.voice]!;
    const middle = frameAt(this.song, time);
    let best: number | null = null, least = Infinity;
    for (const step of LENIENCY) {
      const midi = pitch[middle + step];
      if (midi == null) continue;
      const apart = distance(midi);
      if (apart < least - 0.01) [best, least] = [midi, apart];
    }
    return best;
  }

  private judge(point: SungPoint): Judged | null {
    if (point.midi === null) return null;
    const time = point.time - this.delay, midi = point.midi + point.shift;
    const target = this.target(time, (t) => Math.abs(t - midi));
    return { time, midi, off: target === null ? null : midi - target };
  }

  /** Points of the take that the person sang to the song they were hearing, between from and to. */
  private *heard(run: Run, from = -Infinity, to = Infinity): Generator<SungPoint> {
    const start = Math.max(from, run.from);
    let low = 0, high = run.points.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (run.points[middle]!.time - this.delay < start) low = middle + 1; else high = middle;
    }
    for (let i = low; i < run.points.length; i++) {
      const point = run.points[i]!, time = point.time - this.delay;
      if (time > to || time >= run.until) return;
      yield point;
    }
  }

  /** What was sung between from and to, in order; null - silence or a boundary between takes. */
  between(from: number, to: number): (Judged | null)[] {
    const result: (Judged | null)[] = [];
    for (const run of this.runs) {
      if (run.until <= from || run.from > to) continue;
      if (result.length) result.push(null);
      for (const point of this.heard(run, from, to)) result.push(this.judge(point));
    }
    return result;
  }

  /** Everything that can be compared with the singer in a section of the song. */
  compare(from: number, to: number): Compared[] {
    const { pitch, sure } = this.song.voices[this.voice]!, result: Compared[] = [];
    for (const run of this.runs) {
      for (const point of this.heard(run, from, to)) {
        const time = point.time - this.delay, frame = frameAt(this.song, time), target = pitch[frame];
        if (target == null || !sure[frame]) continue;
        result.push({ time, wanted: target - point.shift, off: this.judge(point)?.off ?? null, exact: point.midi === null ? null : point.midi + point.shift - target });
      }
    }
    return result;
  }

  /** Share of the time the singer sang when the person was on the note; null - nothing to compare yet. */
  score(): number | null {
    if (this.cached !== undefined) return this.cached;
    const all = this.compare(-Infinity, Infinity), judged = all.length, hits = all.filter(({ off }) => off !== null && isHit(off)).length;
    return (this.cached = judged >= MIN_JUDGED ? hits / judged : null);
  }
}

export const isHit = (off: number) => Math.abs(off) <= HIT_SEMITONES;
