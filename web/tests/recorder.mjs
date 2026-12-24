// Recording edges and voice loudness on synthetic sound: node tests/recorder.mjs
import { Recorder } from "../src/recorder.ts";
const RATE = 48000, BLOCK = 512, results = [];
const check = (name, ok, details = "") => { results.push(ok); console.log(ok ? "OK  " : "FAIL", name, details); };
/** Feeds the recorder blocks up to until seconds; voice and music are sound by AudioContext time. */
const feed = (r, until, voice, music = () => 0) => {
  for (let first = 0; first < until * RATE; first += BLOCK) {
    const make = (f) => Float32Array.from({ length: BLOCK }, (_, i) => f((first + i) / RATE, first + i));
    r.add({ voice: make(voice), left: make(music), right: make(music), firstFrame: first });
  }
};
const read = async (blob, channels = 1) => { const all = new Int16Array((await blob.arrayBuffer()).slice(44)); return Array.from({ length: all.length / channels }, (_, i) => all[i * channels] / 32767); };
const rms = (v) => Math.sqrt(v.reduce((s, x) => s + x * x, 0) / v.length), top = (v) => v.reduce((m, x, i) => (Math.abs(x) > Math.abs(v[m]) ? i : m), 0);

let r = new Recorder(RATE);
r.start(0.1); r.finish(1); r.start(1.05); r.finish(2);
feed(r, 3, (_, n) => (n === Math.round(1.02 * RATE) ? 1 : 0));
let sound = await read(r.voice(0.18));
check("the tail of the voice after a seek stays in its own section", Math.abs(top(sound) / RATE - 0.74) < 0.001, `${(top(sound) / RATE).toFixed(3)} s, length ${(sound.length / RATE).toFixed(2)}`);

r = new Recorder(RATE);
r.start(0.1); r.start(0.3);
feed(r, 1, () => 0);
check("two starts in a row do not duplicate the beginning", Math.abs(r.duration - 0.92) < 0.02, r.duration.toFixed(2));

const music = (t) => 0.14 * Math.sin(2 * Math.PI * 220 * t);
for (const [name, level, sings] of [["noise is not amplified", 0.0005, false], ["quiet singing is audible", 0.01, true]]) {
  r = new Recorder(RATE);
  r.start(0);
  feed(r, 3, (t) => level * Math.SQRT2 * Math.sin(2 * Math.PI * 330 * t), music);
  r.finish(3);
  const solo = rms(await read(r.voice(0))), mix = await read(r.mix(0, 0), 2), voice = rms(mix.map((v, i) => v - music(i / RATE)));
  check(name, sings ? voice > 0.1 && voice < 0.2 && solo > 0.1 : voice < 0.002 && solo < 0.002, `voice in the mix ${voice.toFixed(4)}, alone ${solo.toFixed(4)}, music 0.099`);
}

// The verse is ten times quieter than the chorus: in the mix both must be heard over the music, without clipped peaks.
r = new Recorder(RATE);
r.start(0);
const song = (t) => (t < 5 ? 0.03 : 0.3) * Math.SQRT2 * Math.sin(2 * Math.PI * 330 * t);
feed(r, 10, song, music);
r.finish(10);
sound = await read(r.mix(0, 0), 2);
const part = (from, until) => rms(sound.slice(from * RATE, until * RATE).map((v, i) => v - music(from + i / RATE)));
const soft = part(1, 4), full = part(6, 9);
check("a quiet verse is audible next to a loud chorus", soft > 0.08 && full / soft < 2 && sound.reduce((m, v) => Math.max(m, Math.abs(v)), 0) <= 0.9, `verse ${soft.toFixed(3)}, chorus ${full.toFixed(3)}, music 0.099`);
// Background next to a phrase: levelling must not bring it up together with the voice.
r = new Recorder(RATE);
r.start(0);
feed(r, 2, (t) => (t > 0.6 && t < 1.4 ? 0.02 : 0.0005) * Math.SQRT2 * Math.sin(2 * Math.PI * 330 * t), (t) => (t < 2 ? music(t) : 0));
r.finish(2);
sound = await read(r.mix(0, 0), 2);
const near = (from, until) => rms(sound.slice(from * RATE, until * RATE).map((v, i) => v - music(from + i / RATE)));
check("noise around a phrase is not amplified", near(0.1, 0.4) < 0.0008 && near(1.6, 1.9) < 0.0008 && near(0.7, 1.3) > 0.08, `${near(0.1, 0.4).toFixed(4)}, phrase ${near(0.7, 1.3).toFixed(3)}, after ${near(1.6, 1.9).toFixed(4)}`);
process.exit(results.every(Boolean) ? 0 : 1);
