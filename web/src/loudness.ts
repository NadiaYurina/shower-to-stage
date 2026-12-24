/** Voice loudness in the finished recording: a whispered verse and a full-voice chorus must be equally audible over the music. */

/** Headroom at the top, so that the file does not distort. */
export const PEAK = 0.89;
/** Quieter than this is room noise, not singing. */
const FLOOR = 0.003;
/** Singing is at most this many times quieter than the loudest places; anything quieter is breathing and leftover music. */
const RANGE = 10;
/** With less singing time than this we do not adjust the loudness: there is nothing to amplify. */
const MIN_SUNG_SECONDS = 0.5;
/** The voice is this many times louder than the music. */
const VOICE_OVER_MUSIC = 1.4;
const MAX_GAIN = 20;
/** How much of the voice's level variation we remove: 1 - all even, 0 - as sung. */
const EVEN = 0.8;
const FRAME_SECONDS = 0.02;
/** The window we measure loudness over and the window it changes over: any shorter and you can hear the loudness "breathe". */
const LEVEL_SECONDS = 0.4, GLIDE_SECONDS = 0.3;

export const peak = (samples: Float32Array) => samples.reduce((top, v) => Math.max(top, Math.abs(v)), 0);
export const scale = (samples: Float32Array, by: number) => { for (let i = 0; i < samples.length; i++) samples[i]! *= by; };

/** Average over a window of 2 * reach + 1 values around each one. */
function smooth(values: Float32Array, reach: number): Float32Array {
  const sums = new Float64Array(values.length + 1);
  for (let i = 0; i < values.length; i++) sums[i + 1] = sums[i]! + values[i]!;
  return values.map((_, i) => {
    const from = Math.max(0, i - reach), until = Math.min(values.length, i + reach + 1);
    return (sums[until]! - sums[from]!) / (until - from);
  });
}

/** Mean square for each frame. */
function energies(channels: Float32Array[], frame: number): Float32Array {
  const count = Math.ceil(channels[0]!.length / frame);
  return Float32Array.from({ length: count }, (_, k) => {
    let sum = 0;
    for (const samples of channels) for (let i = k * frame; i < Math.min(samples.length, (k + 1) * frame); i++) sum += samples[i]! ** 2;
    return sum / frame / channels.length;
  });
}

/** Multiplies the sound by a smooth curve given by its value at the start of each frame. */
function apply(channels: Float32Array[], frame: number, at: (k: number) => number): void {
  for (let k = 0; k * frame < channels[0]!.length; k++) {
    const from = at(k), step = (at(k + 1) - from) / frame;
    for (const samples of channels) for (let i = 0; i < frame && k * frame + i < samples.length; i++) samples[k * frame + i]! *= from + step * i;
  }
}

/** The quietest and the usual singing level; null - nobody sang or only noise is heard. */
export function singing(voice: Float32Array, rate: number): { quiet: number; usual: number } | null {
  const frame = Math.round(FRAME_SECONDS * rate), heard = energies([voice], frame).filter((v) => v > FLOOR ** 2).sort();
  if (heard.length * FRAME_SECONDS < MIN_SUNG_SECONDS) return null;
  const loud = Math.sqrt(heard[Math.floor(heard.length * 0.8)]!);
  const quiet = Math.max(FLOOR, loud / RANGE), sung = heard.filter((v) => v >= quiet ** 2);
  return { quiet, usual: Math.sqrt(sung[sung.length >> 1]!) };
}

/** Keeps the voice at one loudness slightly above the music. Noise between phrases is not raised. */
export function level(voice: Float32Array, music: Float32Array[], rate: number): void {
  const sung = singing(voice, rate);
  if (!sung) return;
  const frame = Math.round(FRAME_SECONDS * rate), played = energies(music, frame).filter((v) => v > 1e-6);
  const loudness = played.length ? Math.sqrt(played.reduce((a, b) => a + b, 0) / played.length) : 0;
  const target = loudness ? loudness * VOICE_OVER_MUSIC : sung.usual * Math.min(MAX_GAIN, PEAK / peak(voice));
  const heard = energies([voice], frame), levels = smooth(heard, Math.round(LEVEL_SECONDS / FRAME_SECONDS / 2)).map(Math.sqrt);
  const gains = levels.map((now) => {
    const held = Math.max(now, sung.quiet), gain = (target / sung.usual) * (sung.usual / held) ** EVEN;
    // Below the quietest singing the loudness falls together with the sound itself: that is noise.
    return Math.log(Math.min(MAX_GAIN, gain) * Math.min(1, now / sung.quiet) + 1e-6);
  });
  const glide = smooth(gains, Math.round(GLIDE_SECONDS / FRAME_SECONDS / 2)).map(Math.exp);
  // The windows are wider than a phrase, and the gain would spill into the silence around it: no gain further than HOLD frames from sound.
  const HOLD = 5, open = heard.map((_, k) => (heard.subarray(Math.max(0, k - HOLD), k + HOLD + 1).some((v) => v > FLOOR ** 2) ? 1 : 0)), fade = smooth(open, 2);
  apply([voice], frame, (k) => { const i = Math.min(k, glide.length - 1), gain = glide[i]!; return gain > 1 ? 1 + (gain - 1) * fade[i]! : gain; });
}

/** Holds down only the loud bursts: one shout must not make the whole recording quieter. */
export function limit(channels: Float32Array[], rate: number): void {
  const frame = Math.round(0.005 * rate), count = Math.ceil(channels[0]!.length / frame), REACH = 4;
  const needed = Float32Array.from({ length: count }, (_, k) => Math.min(1, PEAK / Math.max(1e-6, ...channels.map((c) => peak(c.subarray(k * frame, (k + 1) * frame))))));
  // The average of minimums over the same window never exceeds what is needed, so the peak is sure not to stick out.
  const lowest = needed.map((_, k) => Math.min(...needed.subarray(Math.max(0, k - REACH - 1), k + REACH + 1)));
  const curve = smooth(lowest, REACH);
  apply(channels, frame, (k) => curve[Math.min(k, count - 1)]!);
}
