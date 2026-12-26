import { english } from "./i18n";
import { KeyError, KeyShift, SETTLE_SECONDS } from "./key";
import { log } from "./log";

const NO_SOUND = english("The browser did not start the sound. Check that sound is allowed for this page and reload it.");

/** How many times we try to bring interrupted sound back. */
const RECOVERIES = 3;

/** Waits for a promise for at most ms, then throws a clear error. */
async function within<T>(ms: number, promise: Promise<T>, text: string): Promise<T> {
  let timer = 0;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => { timer = window.setTimeout(() => reject(new Error(text)), ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** The voice and the music play on the same AudioContext clock, so they never drift apart. */
export class Player {
  /** All voice analysis windows are tuned for 48 kHz, even if the sound card runs at 96. */
  readonly ctx = new AudioContext({ sampleRate: 48000 });
  /** Everything the page plays, with volumes applied: exactly this is subtracted from the microphone. */
  readonly output: GainNode;
  private readonly stereo: GainNode;
  private readonly mono: GainNode;
  private readonly gains: [GainNode, GainNode];
  private buffers: AudioBuffer[] = [];
  private sources: AudioBufferSourceNode[] = [];
  private startedAt = 0;
  private offset = 0;
  /** Grows on every play/pause: a start that was waiting for resume() uses it to learn that it was cancelled. */
  private command = 0;
  private loading = 0;
  /** The command we are bringing the sound back for; 0 - none. */
  private recovering = 0;
  private shift: KeyShift | null = null;
  /** How many semitones the song is shifted by; changes while it is stopped and applies from the next start. */
  key = 0;
  /** What the user wants; the sound may come a little later. */
  playing = false;
  /** The song started from position `from` at moment `startedAt` on the AudioContext clock. */
  onStart: (from: number, startedAt: number) => void = () => {};
  /** The song went silent at position `at` at moment `stoppedAt` on the AudioContext clock. */
  onStop: (at: number, stoppedAt: number) => void = () => {};

  /** The pitch shift broke in the middle of a song. */
  onKeyBroken: () => void = () => {};

  /** The sound was interrupted by the browser or the system, not by the person. */
  onInterrupted: () => void = () => {};

  constructor() {
    this.gains = [this.ctx.createGain(), this.ctx.createGain()];
    this.output = this.ctx.createGain();
    this.stereo = this.ctx.createGain();
    this.output.connect(this.stereo).connect(this.ctx.destination);
    // Stereo and mono are both ready in advance, only the volume changes: if the channel count changes during playback,
    // Safari mutes the node forever, without an error.
    const downmix = this.ctx.createGain();
    downmix.channelCount = 1;
    downmix.channelCountMode = "explicit";
    this.mono = this.ctx.createGain();
    this.mono.gain.value = 0;
    this.output.connect(downmix).connect(this.mono).connect(this.ctx.destination);
    for (const gain of this.gains) gain.connect(this.output);
    this.ctx.addEventListener("statechange", () => {
      log("state", () => this.snapshot());
      if (this.sources.length && this.ctx.state !== "running") void this.recover();
    });
  }

  /** Returns false if another song was opened while this one was loading. */
  async load(vocals: string, music: string): Promise<boolean> {
    const id = ++this.loading;
    this.pause();
    this.offset = 0;
    this.buffers = [];
    const buffers = await within(60_000, Promise.all(
      [vocals, music].map(async (url) => {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`${url}: ${response.status}`);
        return this.ctx.decodeAudioData(await response.arrayBuffer());
      }),
    ), english("the sound did not load within a minute, reload the page"));
    if (id !== this.loading) return false;
    this.buffers = buffers;
    return true;
  }

  get duration(): number {
    return this.buffers[0]?.duration ?? 0;
  }

  /** The output clock is not available everywhere and can break: then the fallback calculation in heard is used. */
  private get stamp(): AudioTimestamp {
    try {
      return this.ctx.getOutputTimestamp?.() ?? {};
    } catch {
      return {};
    }
  }

  /** The AudioContext moment that is audible right now, not just sent to the output. */
  private get heard(): number {
    const { contextTime, performanceTime } = this.stamp;
    if (contextTime && performanceTime) {
      const heard = contextTime + (performance.now() - performanceTime) / 1000;
      // Right after the start the pair can be stale.
      if (heard <= this.ctx.currentTime && this.ctx.currentTime - heard < 1) return heard;
    }
    return this.ctx.currentTime - (this.ctx.baseLatency || 0) - (this.ctx.outputLatency || 0);
  }

  /** The moment the song started or is about to start sounding, on the AudioContext clock; null - stopped or still preparing. */
  get since(): number | null {
    return this.sources.length ? this.startedAt : null;
  }

  get time(): number {
    if (!this.sources.length) return this.offset;
    return Math.min(this.duration, this.offset + Math.max(0, this.heard - this.startedAt));
  }

  /** How long the sound takes to get from the program to the headphones, seconds. */
  get outputDelay(): number {
    return Math.max(0, this.ctx.currentTime - this.heard);
  }

  /** Safari and the system interrupt the sound on their own (microphone, call, sleep). The clock stands still meanwhile,
      and the song can continue from the same place. If that fails - an honest pause: the next click must be "Play". */
  private async recover(): Promise<void> {
    const id = this.command;
    // Interruptions come in bursts: one recovery per user command is enough.
    if (this.recovering === id) return;
    this.recovering = id;
    for (let attempt = 0; attempt < RECOVERIES; attempt++) {
      try {
        await within(1000, this.ctx.resume(), NO_SOUND);
      } catch (error) {
        log("not recovered", () => ({ error: String(error), attempt }));
      }
      // "running" does not yet mean that sound is flowing: check whether the clock is moving.
      const before = this.ctx.currentTime;
      await new Promise((resolve) => setTimeout(resolve, 300));
      if (id !== this.command) return;
      if (this.ctx.state === "running" && this.ctx.currentTime > before) {
        this.recovering = 0;
        return;
      }
    }
    try {
      this.pause();
    } finally {
      this.onInterrupted();
    }
  }

  /** Sound state for the log. */
  snapshot(): object {
    const { state, currentTime, sampleRate, baseLatency, outputLatency } = this.ctx;
    const { contextTime, performanceTime } = this.stamp;
    return { state, currentTime, sampleRate, baseLatency, outputLatency, contextTime, performanceTime, playing: this.playing, sources: this.sources.length, buffers: this.buffers.length, offset: this.offset };
  }

  /** In mono both speakers play the same thing, and the music can be subtracted from the microphone exactly. */
  setMono(mono: boolean): void {
    this.stereo.gain.setTargetAtTime(mono ? 0 : 1, this.ctx.currentTime, 0.01);
    this.mono.gain.setTargetAtTime(mono ? 1 : 0, this.ctx.currentTime, 0.01);
  }

  setVolume(channel: 0 | 1, value: number): void {
    this.gains[channel].gain.setTargetAtTime(value, this.ctx.currentTime, 0.01);
  }

  async play(): Promise<void> {
    if (this.playing || !this.buffers.length) return;
    this.playing = true;
    const id = ++this.command;
    try {
      // If sound is unavailable, resume() may never settle.
      log("play", () => this.snapshot());
      await within(3000, this.ctx.resume(), NO_SOUND);
      log("resumed", () => this.snapshot());
      if (id !== this.command) return;
      const shift = this.key ? await this.shifted(id) : null;
      if (id !== this.command) return;
      if (this.offset >= this.duration - 0.05) this.offset = 0;
      // Sound takes longer through the pitch shift: start the source earlier so that the song clock shows what is audible.
      const start = this.ctx.currentTime + 0.03 + (shift ? SETTLE_SECONDS : 0);
      this.startedAt = start + (shift?.latency ?? 0);
      for (const [i, buffer] of this.buffers.entries()) {
        const source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(shift?.input(i) ?? this.gains[i]!);
        source.start(start, this.offset);
        this.sources.push(source);
      }
      shift?.open(this.startedAt);
      this.onStart(this.offset, this.startedAt);
      // resume() can succeed while the clock stands still: there is no sound then.
      await new Promise((resolve) => setTimeout(resolve, 1000));
      log("second", () => ({ ...this.snapshot(), current: id === this.command }));
      if (id === this.command && this.ctx.currentTime <= this.startedAt) throw new Error(NO_SOUND);
    } catch (error) {
      log("failed", () => ({ ...this.snapshot(), error: String(error), current: id === this.command }));
      if (id !== this.command) return;
      this.pause();
      throw error;
    }
  }

  /** The shift nodes are prepared when first needed; if they broke, we make new ones next time. */
  private async shifted(id: number): Promise<KeyShift | null> {
    try {
      const shift = this.shift ?? await this.prepare();
      if (id !== this.command) return null;
      try {
        await within(3000, shift.set(this.key), "the module is not responding");
      } catch (error) {
        // The nodes are shared: if the next command has already taken them, it decides itself whether they work.
        if (id === this.command) this.drop(shift);
        throw error;
      }
      return shift;
    } catch (error) {
      log("key failed", () => ({ error: String(error) }));
      throw new KeyError();
    }
  }

  private async prepare(): Promise<KeyShift> {
    const creating = KeyShift.create(this.ctx, this.gains);
    let made: KeyShift;
    try {
      made = await within(10_000, creating, "the module did not load");
    } catch (error) {
      // The nodes may also appear after the deadline: nobody needs them by then.
      creating.then((late) => late.dispose(), () => {});
      throw error;
    }
    // While we were preparing, another command managed to do the same.
    if (this.shift) {
      made.dispose();
      return this.shift;
    }
    made.onBroken(() => {
      if (!this.drop(made) || !this.key) return;
      this.pause();
      this.onKeyBroken();
    });
    return (this.shift = made);
  }

  /** Removes broken nodes; false - these were old nodes and no longer affect the song. */
  private drop(shift: KeyShift): boolean {
    shift.dispose();
    if (this.shift !== shift) return false;
    this.shift = null;
    return true;
  }

  pause(): void {
    this.command++;
    this.playing = false;
    const sources = this.sources;
    try {
      this.offset = this.time;
    } finally {
      this.sources = [];
      this.shift?.close();
      for (const source of sources) {
        source.stop();
        source.disconnect();
      }
      if (sources.length) this.onStop(this.offset, this.ctx.currentTime);
    }
  }

  /** resume - whether to play from the new position. Done as one command, so the next pause is sure to cancel it. */
  async seek(time: number, resume = this.playing): Promise<void> {
    this.pause();
    this.offset = Math.max(0, Math.min(this.duration, time));
    if (resume) await this.play();
  }
}
