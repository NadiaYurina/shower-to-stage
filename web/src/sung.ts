import type { PitchPoint } from "./pitch.ts";
import type { Song } from "./song.ts";
import { Take, type Compared } from "./take.ts";

/** Ноты одной записи. Каждый запуск песни хранится отдельно, как в самом файле: после перемотки назад
    старое пение остаётся, хотя линия на экране его уже стёрла. */
export class Sung {
  private readonly passes: { take: Take; from: number; zero: number; open: boolean }[] = [];

  private readonly song: Song;
  private readonly voice: number;

  constructor(song: Song, voice: number) {
    this.song = song;
    this.voice = voice;
  }

  /** Песня пошла с места from в миг startedAt; запись началась в миг since, иногда позже. */
  start(from: number, startedAt: number, since = startedAt): void {
    const take = new Take(this.song, this.voice);
    take.start(from, startedAt);
    this.passes.push({ take, from: from + since - startedAt, zero: startedAt - from, open: true });
  }

  /** Песня или запись остановилась; голос ещё в пути, и его точки придут позже.
      Граница по часам AudioContext, как в файле: часы на странице отстают на задержку динамиков. */
  finish(stoppedAt: number): void {
    const pass = this.passes.at(-1);
    if (!pass?.open) return;
    pass.open = false;
    pass.take.finish(Math.min(this.song.duration, stoppedAt - pass.zero), stoppedAt);
  }

  add(point: PitchPoint): void {
    for (const { take } of this.passes) take.add(point);
  }

  /** Сравнение с голосом певца по каждому запуску. */
  compare(voice: number, delay: number): Compared[][] {
    return this.passes.map(({ take, from }) => {
      take.setDelay(delay);
      take.follow(voice);
      return take.compare(from, Infinity);
    });
  }
}
