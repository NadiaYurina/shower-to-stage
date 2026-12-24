import { level, limit, peak, PEAK, scale, singing } from "./loudness.ts";

/** How long we keep recording after the song stops: the voice travels from the speakers through the room and arrives later than the music. */
export const TAIL_SECONDS = 0.8;

export interface SoundBlock { voice: Float32Array; left: Float32Array; right: Float32Array; firstFrame: number }
interface Chunk { first: number; voice: Int16Array; left: Int16Array; right: Int16Array }
type Track = "voice" | "left" | "right";

const pack = (samples: Float32Array) => Int16Array.from(samples, (v) => Math.max(-1, Math.min(1, v)) * 32767);

/** Records the voice and what the page played straight into browser memory; nothing goes to the server. */
export class Recorder {
  private chunks: Chunk[] = [];
  /** Stretches when the song was playing, in AudioContext samples. Pauses are not recorded. */
  private parts: { from: number; until: number }[] = [];
  private readonly rate: number;

  constructor(rate: number) {
    this.rate = rate;
  }

  /** The song started at this moment on the AudioContext clock. */
  start(at: number): void {
    this.finish(at);
    this.parts.push({ from: Math.round(at * this.rate), until: Infinity });
  }

  /** The music stopped; the voice still on its way is recorded for another TAIL_SECONDS. */
  finish(at: number): void {
    const part = this.parts.at(-1);
    if (part) part.until = Math.max(part.from, Math.min(part.until, Math.round(at * this.rate)));
  }

  add({ voice, left, right, firstFrame }: SoundBlock): void {
    // After a quick seek two stretches need the same block: the tail of the old one and the start of the new one.
    const wanted = this.parts.some((part) => firstFrame + voice.length > part.from && firstFrame < part.until + TAIL_SECONDS * this.rate);
    if (wanted) this.chunks.push({ first: firstFrame, voice: pack(voice), left: pack(left), right: pack(right) });
  }

  /** The last sounds of the voice have arrived. */
  get complete(): boolean {
    return this.end >= (this.parts.at(-1)?.until ?? 0) + TAIL_SECONDS * this.rate;
  }

  /** How much of the song is recorded, seconds. */
  get duration(): number {
    const end = this.end;
    return this.parts.reduce((sum, part) => sum + Math.max(0, Math.min(part.until, end) - part.from), 0) / this.rate;
  }

  private get end(): number {
    const last = this.chunks.at(-1);
    return last ? last.first + last.voice.length : -Infinity;
  }

  /** A track with all stretches in a row; shift - how many samples later it arrived. */
  private track(name: Track, shift = 0): Float32Array {
    const parts = this.parts.map(({ from, until }) => ({ from, length: Math.max(0, Math.min(until, this.end) - from) }));
    const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const { from, length } of parts) {
      for (const chunk of this.chunks) {
        const place = chunk.first - from - shift, data = chunk[name];
        for (let i = Math.max(0, -place); i < data.length && place + i < length; i++) out[offset + place + i] = data[i]! / 32767;
      }
      offset += length;
    }
    return out;
  }

  /** The voice alone; aligned with the music, so that it can be mixed in another program. */
  voice(delay: number): Blob {
    const voice = this.track("voice", Math.round(delay * this.rate));
    if (singing(voice, this.rate)) scale(voice, Math.min(20, PEAK / peak(voice)));
    return wav([voice], this.rate);
  }

  /** The voice together with the music. loudness - correction to the automatic voice loudness, decibels. */
  mix(delay: number, loudness: number): Blob {
    const voice = this.track("voice", Math.round(delay * this.rate)), left = this.track("left"), right = this.track("right");
    level(voice, [left, right], this.rate);
    const gain = 10 ** (loudness / 20);
    for (let i = 0; i < voice.length; i++) {
      left[i]! += voice[i]! * gain;
      right[i]! += voice[i]! * gain;
    }
    limit([left, right], this.rate);
    return wav([left, right], this.rate);
  }
}

function wav(channels: Float32Array[], rate: number): Blob {
  const count = channels.length, frames = channels[0]!.length, bytes = frames * count * 2;
  const header = new DataView(new ArrayBuffer(44)), text = (at: number, value: string) => { for (let i = 0; i < 4; i++) header.setUint8(at + i, value.charCodeAt(i)); };
  text(0, "RIFF"); header.setUint32(4, 36 + bytes, true); text(8, "WAVE"); text(12, "fmt ");
  header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, count, true);
  header.setUint32(24, rate, true); header.setUint32(28, rate * count * 2, true); header.setUint16(32, count * 2, true); header.setUint16(34, 16, true);
  text(36, "data"); header.setUint32(40, bytes, true);
  const data = new Int16Array(frames * count);
  channels.forEach((channel, c) => { for (let i = 0; i < frames; i++) data[i * count + c] = Math.max(-1, Math.min(1, channel[i]!)) * 32767; });
  return new Blob([header, data], { type: "audio/wav" });
}
