import type { PitchPoint } from "./pitch.ts";
import type { Song } from "./song.ts";
import { Take, type Compared } from "./take.ts";

/** Notes of one recording. Each start of the song is kept separately, as in the file itself: after seeking back
    the old singing stays, although the line on the screen has already erased it. */
export class Sung {
  private readonly passes: { take: Take; from: number; zero: number; open: boolean }[] = [];

  private readonly song: Song;
  private readonly voice: number;

  constructor(song: Song, voice: number) {
    this.song = song;
    this.voice = voice;
  }

  /** The song started from position `from` at moment `startedAt`; the recording began at moment since, sometimes later. */
  start(from: number, startedAt: number, since = startedAt): void {
    const take = new Take(this.song, this.voice);
    take.start(from, startedAt);
    this.passes.push({ take, from: from + since - startedAt, zero: startedAt - from, open: true });
  }

  /** The song or the recording stopped; the voice is still on its way, and its points will come later.
      The boundary is on the AudioContext clock, as in the file: the clock on the page lags by the speaker latency. */
  finish(stoppedAt: number): void {
    const pass = this.passes.at(-1);
    if (!pass?.open) return;
    pass.open = false;
    pass.take.finish(Math.min(this.song.duration, stoppedAt - pass.zero), stoppedAt);
  }

  add(point: PitchPoint): void {
    for (const { take } of this.passes) take.add(point);
  }

  /** Comparison with the singer's voice for each start. */
  compare(voice: number, delay: number): Compared[][] {
    return this.passes.map(({ take, from }) => {
      take.setDelay(delay);
      take.follow(voice);
      return take.compare(from, Infinity);
    });
  }
}
