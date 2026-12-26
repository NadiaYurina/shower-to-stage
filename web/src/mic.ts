import workletUrl from "./capture.worklet.js?url&no-inline";
import { DelayMeter } from "./delay";
import { EchoCanceller } from "./echo";
import { english, type Key } from "./i18n";
import { PitchTracker, type HeardPoint } from "./pitch";
import type { SoundBlock } from "./recorder";

const REASONS: Record<string, Key> = {
  NotAllowedError: "No access to the microphone. Allow it for this page in the browser settings.",
  NotFoundError: "No microphone found. Connect one and try again.",
  NotReadableError: "The microphone is used by another program.",
};

const release = (stream: MediaStream) => { for (const track of stream.getTracks()) track.stop(); };

/** Microphone on the clock of the same AudioContext as the song. */
export class Mic {
  state: "off" | "pending" | "on" = "off";
  private stream: MediaStream | null = null;
  private nodes: AudioNode[] = [];
  private meter: DelayMeter | null = null;
  private canceller: EchoCanceller | null = null;
  private level = 0;
  private nextFrame = 0;
  private cancelMusic = true;
  private tracker: PitchTracker | null = null;
  /** Grows on every start and stop: a late permission uses it to learn that it is no longer needed. */
  private request = 0;

  /** Every block heard: the voice already without the music, and what the page was playing at that moment. */
  onSound: (block: SoundBlock) => void = () => {};

  private readonly ctx: AudioContext;
  private readonly music: AudioNode;
  private readonly onPitch: (point: HeardPoint) => void;
  private readonly onEnd: () => void;

  /** music - what the page plays: we subtract it from the microphone. onEnd is called if the microphone disconnected by itself. */
  private readonly minLevel?: number;
  private readonly minClarity?: number;
  constructor(ctx: AudioContext, music: AudioNode, onPitch: (point: HeardPoint) => void, onEnd: () => void, minLevel?: number, minClarity?: number) {
    this.minClarity = minClarity;
    this.minLevel = minLevel;
    this.ctx = ctx;
    this.music = music;
    this.onPitch = onPitch;
    this.onEnd = onEnd;
  }

  /** How long the sound takes to get from the microphone to us; the browser does not always know. */
  get delay(): number {
    const settings = this.stream?.getAudioTracks()[0]?.getSettings() as { latency?: number } | undefined;
    return settings?.latency || 0.01;
  }

  /** Measured path from the program through the speakers back to the program; null - no music heard in the microphone. */
  get measuredDelay(): number | null {
    return this.cancelMusic ? this.meter?.delay ?? null : null;
  }

  /** How the music subtraction is going, for the log. */
  snapshot(): object {
    const settings = this.stream?.getAudioTracks()[0]?.getSettings();
    return { level: this.level, benefit: this.canceller?.benefit, delay: this.meter?.delay, ...this.meter?.latest, cancel: this.cancelMusic, processed: this.processed, rate: settings?.sampleRate };
  }

  /** Call processing spoils singing; true if the browser did not turn it off. */
  get processed(): boolean {
    const settings = this.stream?.getAudioTracks()[0]?.getSettings();
    return Boolean(settings?.echoCancellation || settings?.noiseSuppression);
  }

  /** Returns false if the microphone was turned off while waiting. */
  async start(): Promise<boolean> {
    if (this.state !== "off") return false;
    if (!navigator.mediaDevices) throw new Error(english("Browsers allow the microphone only on https or localhost pages."));
    const request = ++this.request;
    this.state = "pending";
    let stream: MediaStream | null = null;
    try {
      // A sound failure may stop the song, but the "Play" button will report that.
      this.ctx.resume().catch(() => {});
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      });
      if (request !== this.request) {
        release(stream);
        return false;
      }
      // From this moment the microphone is on, and stop() must see it even if the module is still loading.
      this.stream = stream;
      await this.ctx.audioWorklet.addModule(workletUrl);
      if (request !== this.request) return false;
      this.connect(stream, request);
      this.state = "on";
      return true;
    } catch (error) {
      if (stream) release(stream);
      if (request !== this.request) return false;
      this.stop();
      throw new Error(REASONS[(error as Error).name] ?? english("The microphone did not start: {why}", { why: error instanceof Error ? error.message : String(error) }));
    }
  }

  private connect(stream: MediaStream, request: number): void {
    const track = stream.getAudioTracks()[0];
    if (track?.readyState !== "live") throw new Error(english("it was disconnected"));
    const source = this.ctx.createMediaStreamSource(stream);
    const capture = new AudioWorkletNode(this.ctx, "capture", { numberOfInputs: 2, channelCount: 2, channelCountMode: "explicit" });
    // Without a path to the output the browser may not run the node; the volume is zero, so the singer does not hear themselves.
    const silent = this.ctx.createGain();
    silent.gain.value = 0;
    source.connect(capture).connect(silent).connect(this.ctx.destination);
    this.music.connect(capture, 0, 1);
    this.nodes = [source, capture, silent];
    this.reset();
    capture.port.onmessage = ({ data }: MessageEvent<{ mic: Float32Array; left: Float32Array; right: Float32Array; firstFrame: number }>) => {
      if (request !== this.request) return;
      this.level = Math.hypot(...data.mic) / Math.sqrt(data.mic.length);
      // The sound was interrupted: past blocks are no longer adjacent to the new ones, so we build the room model again.
      if (this.nextFrame && data.firstFrame !== this.nextFrame) this.reset();
      this.nextFrame = data.firstFrame + data.mic.length;
      const canceller = this.canceller!, meter = this.meter!;
      let clean = data.mic;
      if (this.cancelMusic) {
        // With the microphone on the page plays in mono: the speakers play exactly this mix.
        const music = data.left.map((v, i) => (v + data.right[i]!) / 2);
        meter.push(data.mic, music);
        clean = canceller.process(data.mic, music, meter.leaks);
      }
      this.onSound({ voice: clean, left: data.left, right: data.right, firstFrame: data.firstFrame });
      // On receiving this block the page may have turned the microphone off.
      const point = this.tracker?.push(clean, data.firstFrame);
      if (point) this.onPitch(point);
    };
    track.addEventListener("ended", () => {
      if (request !== this.request) return;
      this.stop();
      this.onEnd();
    });
  }

  /** Whether to subtract the page's music; can be turned off with headphones. While it was off, the room model went stale. */
  setCancel(on: boolean): void {
    if (on && !this.cancelMusic && this.canceller) this.reset();
    this.cancelMusic = on;
  }

  /** Starts listening from a clean slate. */
  private reset(): void {
    this.tracker = new PitchTracker(this.ctx.sampleRate, this.minLevel, this.minClarity);
    this.canceller = new EchoCanceller(this.ctx.sampleRate);
    this.meter = new DelayMeter(this.ctx.sampleRate);
  }

  stop(): void {
    this.request++;
    this.state = "off";
    const capture = this.nodes[1] as AudioWorkletNode | undefined;
    if (capture) {
      this.music.disconnect(capture);
      capture.port.onmessage = null;
      capture.port.close();
    }
    this.nextFrame = 0;
    for (const node of this.nodes) node.disconnect();
    this.meter = this.canceller = this.tracker = null;
    if (this.stream) release(this.stream);
    this.nodes = [];
    this.stream = null;
  }
}
