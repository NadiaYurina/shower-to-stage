// Singing over music from the speakers: a room model instead of a live microphone.
// node tests/echo.mjs [0|1|2|tones]   (voice number or synthetic sounds; all voices without it; needs analyzed songs in data/songs and ffmpeg)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { DelayMeter } from "../src/delay.ts";
import { BLOCK, EchoCanceller } from "../src/echo.ts";
import { PitchTracker } from "../src/pitch.ts";
import { DUET } from "./open-song.mjs";

const RATE = 48000, SECONDS = 45, songs = new URL("../../data/songs/", import.meta.url).pathname;
const read = (path, from) => {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", from, "-t", SECONDS, "-i", path, "-ac", "1", "-ar", RATE, "-f", "f32le", "-"], { maxBuffer: 1 << 28 });
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
};
let seed = 7;
const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1;
const power = (x) => x.reduce((s, v) => s + v * v, 0) / x.length;

/** A laptop speaker (weak bass, slight distortion), an 85 ms path, room reverberation. */
function room(music) {
  const out = new Float32Array(music.length), taps = [[4080, 1]];
  for (let n = 0; n < 220; n++) { const t = Math.floor(Math.abs(random()) * 9600); taps.push([4080 + 40 + t, 0.22 * random() * Math.exp(-t / 2400)]); }
  let low = 0;
  const driven = music.map((v) => { low += 0.026 * (v - low); return Math.tanh(1.5 * (v - low)) / 1.5; });
  for (const [delay, gain] of taps) for (let i = delay; i < out.length; i++) out[i] += gain * driven[i - delay];
  return out;
}

function run(mic, music, song, voice, from, cancel, skip = 8) {
  const tracker = new PitchTracker(RATE), canceller = new EchoCanceller(RATE), meter = new DelayMeter(RATE), { pitch, sure } = song.voices[voice];
  let sung = 0, heard = 0, near = 0, quiet = 0, ghost = 0, spent = 0, before = 0, after = 0;
  for (let i = 0; i + BLOCK <= mic.length; i += BLOCK) {
    let block = mic.slice(i, i + BLOCK);
    const t0 = performance.now();
    if (cancel) { meter.push(block, music.slice(i, i + BLOCK)); const r = canceller.process(block, music.slice(i, i + BLOCK), meter.leaks); if (i > skip * RATE) { before += power(block); after += power(r); } block = r; }
    spent += performance.now() - t0;
    const point = tracker.push(block, i);
    if (!point || point.time < skip) continue;
    const frame = Math.round((from + point.time - song.firstFrame) / song.frame), target = pitch[frame];
    if (target == null) { quiet++; if (point.midi !== null) ghost++; continue; }
    if (!sure[frame]) continue;
    sung++;
    if (point.midi === null) continue;
    heard++;
    if (Math.abs(point.midi - target) <= 1) near++;
  }
  return { hit: Math.round((100 * near) / sung), miss: Math.round((100 * (heard - near)) / sung), ghost: Math.round((100 * ghost) / quiet),
    suppression: cancel ? Math.round(10 * Math.log10(before / after)) : 0, load: +((100 * spent) / (mic.length / RATE * 1000)).toFixed(1), path: cancel ? meter.delay : null, peak: cancel ? [meter.latest.height, meter.latest.over].map((v) => +v.toFixed(3)) : 0 };
}

const voices = [["code-monkey", "lead", 0, 12], [DUET, "male", 0, 330], [DUET, "female", 1, 330]];
let failed = false;
if (process.argv[2] === "tones") {
  tones();
  process.exit(failed ? 1 : 0);
}

/** Sounds that are easy to get wrong: there is no music in the microphone, but it resembles the voice. */
function tones() {
  const length = RATE * 12, white = Float32Array.from({ length }, () => 0.3 * random());
  const tone = (hz, vibrato = 0, phase = 0, parts = [1, 0.5, 0.3]) => {
    let angle = 0;
    return Float32Array.from({ length }, (_, i) => {
      angle += (2 * Math.PI * hz * 2 ** ((vibrato * Math.sin(i / 1500)) / 12)) / RATE;
      return 0.2 * parts.reduce((sum, a, n) => sum + a * Math.sin((n + 1) * angle + phase * n), 0) + 0.0005 * random();
    });
  };
  const feed = (mic, music, seconds = 4, rate = RATE) => {
    const canceller = new EchoCanceller(rate), meter = new DelayMeter(rate);
    let before = 0, after = 0;
    const seen = new Set();
    for (let i = 0; i + BLOCK <= length; i += BLOCK) {
      const m = mic.slice(i, i + BLOCK), x = music.slice(i, i + BLOCK);
      meter.push(m, x);
      const out = canceller.process(m, x, meter.leaks);
      if (i > seconds * RATE) { before += power(m); after += power(out); seen.add(meter.delay === null ? null : Math.round(meter.delay * 1000)); }
    }
    return { quieterDb: +(10 * Math.log10(before / after)).toFixed(1), delayMs: [...seen] };
  };
  const check = (name, r, ok) => { failed ||= !ok; console.log(ok ? "OK  " : "FAIL", name, JSON.stringify(r)); };
  const intact = (r) => Math.abs(r.quieterDb) < 0.3 && r.delayMs.every((d) => d === null);
  const music = tone(220);
  for (const [name, voice] of [["unison", tone(220, 0, 1, [0.6, 0.8, 0.2])], ["unison with vibrato", tone(220, 0.2, 1)], ["four semitones higher", tone(277.2, 0.2)]]) {
    const r = feed(voice, music);
    check(`headphones, ${name}: the voice is intact`, r, intact(r));
  }
  for (const ms of [100, 125, 180]) {
    const r = feed(white.map((_, i) => white[i + ms * 48] ?? 0), white);
    check(`microphone ahead of the music by ${ms} ms - not a delay`, r, r.delayMs.every((d) => d === null));
  }
  for (const rate of [44100, 88200, 96000]) {
    const shift = (ms) => white.map((_, i) => white[i + Math.round((ms * rate) / 1000)] ?? 0);
    const early = [100, 125, 180].flatMap((ms) => feed(shift(ms), white, 4, rate).delayMs), path = feed(shift(-85), white, 4, rate).delayMs;
    check(`rate ${rate}: being ahead is not a delay, the real path is 85 ms`, { early, path }, early.every((d) => d === null) && path.length === 1 && path[0] === 85);
  }
  // Headphones put on mid-song: the old delay is forgotten, the sound does not get louder.
  const half = length / 2, r = feed(white.map((_, i) => (i < half ? 0.5 * (white[i - 4080] ?? 0) : music[i])), white, 6.1);
  check("the music disappeared from the microphone", r, r.delayMs.includes(null) && r.quieterDb > -0.5);
}
for (const [slug, stem, voice, from] of process.argv[2] ? [voices[process.argv[2]]] : voices) {
  if (!existsSync(`${songs}${slug}/${stem}.flac`)) continue;
  const song = JSON.parse(readFileSync(`${songs}${slug}/song.json`, "utf8")), who = song.voices[voice].name;
  const music = read(`${songs}${slug}/instrumental.flac`, from), singer = read(`${songs}${slug}/${stem}.flac`, from), echo = room(music);
  const mix = (sound, ratio) => {
    const gain = ratio === null ? 0 : Math.sqrt((power(echo) / power(singer)) * 10 ** (ratio / 10));
    return Float32Array.from(sound, (v, i) => v + gain * singer[i] + 0.0005 * random());
  };
  const check = (name, r, ok) => { failed ||= !ok; console.log(ok ? "OK  " : "FAIL", who, "-", name, JSON.stringify(r)); };
  const go = (mic, played = music, skip) => run(mic, played, song, voice, from, true, skip);
  const near = (r) => Math.abs((r.path ?? 0) - 0.085) < 0.003;
  const none = new Float32Array(music.length);

  let r = go(mix(echo, 0));
  check("voice level with the music", r, r.hit >= 80 && near(r));
  r = go(mix(echo, -10));
  check("voice 10 dB quieter than the music", r, r.hit >= 70 && near(r));
  r = go(mix(echo, null));
  check("the person is silent", r, r.miss + r.ghost <= 1 && near(r));
  r = go(mix(echo, null), music, 1);
  check("the person is silent, counting from the first second", r, r.miss + r.ghost <= 5);
  // The laptop was moved or the system volume turned down mid-song.
  r = go(mix(echo.map((v, i) => (i < echo.length / 2 ? v : 0.4 * (echo[i - 90] ?? 0))), 0));
  check("the sound in the room changed", r, r.hit >= 75);
  for (const db of [10, 20]) {
    r = go(mix(echo, db));
    check(`voice ${db} dB louder than the music`, r, r.hit >= 85 && near(r));
  }
  // With headphones there is nothing to subtract: the singing must stay intact and the delay unknown.
  const plain = run(mix(none, 0), music, song, voice, from, false);
  r = go(mix(none, 0));
  check("headphones", { ...r, withoutCancel: plain.hit }, r.hit >= plain.hit - 2 && r.path === null);
  if (stem !== "lead") {
    const other = read(`${songs}${slug}/${stem === "male" ? "female" : "male"}.flac`, from);
    r = go(mix(none, 0), music.map((v, i) => v + other[i]));
    check("headphones, the second singer is playing", { ...r, withoutCancel: plain.hit }, r.hit >= plain.hit - 2 && r.path === null);
  }
}
process.exit(failed ? 1 : 0);
