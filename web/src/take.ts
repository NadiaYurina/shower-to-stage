import type { PitchPoint } from "./pitch";
import { frameAt, type Song } from "./song.ts";

/** Ближе этого к певцу - попал в ноту. */
const HIT_SEMITONES = 1;
/** Небольшой запас по времени: никто не вступает кадр в кадр. Ближайшие кадры - первыми. */
const LENIENCY = [0, -1, 1, -2, 2, -3, 3];
/** По скольким последним точкам решаем, в какой октаве поёт человек, и какая доля должна быть за смену. */
const OCTAVE_VOTES = 120, OCTAVE_MAJORITY = 0.6;
/** Меньше этого числа сравнений (около секунды пения) оценка ничего не значит. */
const MIN_JUDGED = 100;
/** Столько после остановки песни ещё ждём голос, который в пути. */
const TAIL_SECONDS = 1;

interface SungPoint extends PitchPoint {
  /** На сколько полутонов сдвинуть голос, чтобы он оказался в октаве певца. */
  shift: number;
}
/** Один проход от запуска песни до остановки. */
interface Run {
  /** Границы по песне, как её слышал человек. */
  from: number; until: number;
  /** Начало и конец приёма точек по часам AudioContext. */
  startedAt: number; closesAt: number;
  points: SungPoint[];
  votes: number[];
  shift: number;
}
export interface Judged { time: number; midi: number; /** Отличие от певца в полутонах; null - певец молчит. */ off: number | null }

/** Миг, когда певец уверенно поёт, и что в это время пел человек. */
export interface Compared {
  time: number;
  /** Нота певца в той октаве, в которой поёт человек. */
  wanted: number;
  /** Отличие человека в полутонах; null - он молчал. */
  off: number | null;
  /** То же без запаса по времени: по нему видно лёгкое занижение. */
  exact: number | null;
}

/** Что спел человек поверх одной песни. В точках время без поправки на задержку: её можно менять потом. */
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

  /** За кого поём: линия и оценка сравниваются с этим голосом. */
  follow(voice: number): void {
    this.voice = voice;
    this.replay();
  }

  /** Задержка от песни в наушниках до голоса в программе, секунды. */
  setDelay(seconds: number): void {
    this.delay = seconds;
    this.replay();
  }

  /** Песню запустили с места from: дальше него старое пение стирается. */
  start(from: number, startedAt: number): void {
    const shift = this.runs.at(-1)?.shift ?? 0;
    for (const run of this.runs) run.until = Math.min(run.until, from);
    this.runs = this.runs.filter((run) => run.from < run.until && run.points.length);
    this.runs.push({ from, until: Infinity, startedAt, closesAt: Infinity, points: [], votes: [], shift });
    this.cached = undefined;
  }

  /** Песню остановили здесь. Голос ещё в пути, поэтому точки до этого места могут прийти позже. */
  finish(at: number, stoppedAt: number): void {
    const run = this.runs.at(-1);
    if (!run) return;
    run.until = Math.min(run.until, at);
    run.closesAt = stoppedAt + TAIL_SECONDS;
    this.cached = undefined;
  }

  /** Точка по часам AudioContext. Сразу после перемотки её получают оба прохода: чья она, решает задержка. */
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

  /** Высота в октаве певца: для живой точки, даже когда песня стоит. */
  fold(midi: number): number {
    return midi + (this.runs.at(-1)?.shift ?? 0);
  }

  /** Другой певец или другая задержка: октаву по уже спетому определяем заново. */
  private replay(): void {
    for (const run of this.runs) {
      run.votes = [];
      for (const point of run.points) this.vote(run, point);
    }
    this.cached = undefined;
  }

  /** Октава меняется, только если человек устойчиво поёт в другой: иначе линия прыгала бы. */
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

  /** Самая близкая по мерке distance нота певца рядом с этим мигом; при равенстве - ближайшая по времени. */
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

  /** Точки прохода, которые человек спел под слышимую ему песню, между from и to. */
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

  /** Спетое между from и to по порядку; null - тишина или граница проходов. */
  between(from: number, to: number): (Judged | null)[] {
    const result: (Judged | null)[] = [];
    for (const run of this.runs) {
      if (run.until <= from || run.from > to) continue;
      if (result.length) result.push(null);
      for (const point of this.heard(run, from, to)) result.push(this.judge(point));
    }
    return result;
  }

  /** Всё, что можно сравнить с певцом на отрезке песни. */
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

  /** Доля времени, когда певец пел, а человек попадал в ноту; null - сравнивать ещё нечего. */
  score(): number | null {
    if (this.cached !== undefined) return this.cached;
    const all = this.compare(-Infinity, Infinity), judged = all.length, hits = all.filter(({ off }) => off !== null && isHit(off)).length;
    return (this.cached = judged >= MIN_JUDGED ? hits / judged : null);
  }
}

export const isHit = (off: number) => Math.abs(off) <= HIT_SEMITONES;
