// Края записи и громкость голоса на синтетике: node tests/recorder.mjs
import { Recorder } from "../src/recorder.ts";
const RATE = 48000, BLOCK = 512, results = [];
const check = (name, ok, details = "") => { results.push(ok); console.log(ok ? "ОК " : "НЕТ", name, details); };
/** Кормит запись блоками до until секунд; voice и music - звук по времени AudioContext. */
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
check("хвост голоса после перемотки остаётся в своём отрезке", Math.abs(top(sound) / RATE - 0.74) < 0.001, `${(top(sound) / RATE).toFixed(3)} с, длина ${(sound.length / RATE).toFixed(2)}`);

r = new Recorder(RATE);
r.start(0.1); r.start(0.3);
feed(r, 1, () => 0);
check("два запуска подряд не дублируют начало", Math.abs(r.duration - 0.92) < 0.02, r.duration.toFixed(2));

const music = (t) => 0.14 * Math.sin(2 * Math.PI * 220 * t);
for (const [name, level, sings] of [["шум не усиливается", 0.0005, false], ["тихое пение слышно", 0.01, true]]) {
  r = new Recorder(RATE);
  r.start(0);
  feed(r, 3, (t) => level * Math.SQRT2 * Math.sin(2 * Math.PI * 330 * t), music);
  r.finish(3);
  const solo = rms(await read(r.voice(0))), mix = await read(r.mix(0, 0), 2), voice = rms(mix.map((v, i) => v - music(i / RATE)));
  check(name, sings ? voice > 0.1 && voice < 0.2 && solo > 0.1 : voice < 0.002 && solo < 0.002, `голос в смеси ${voice.toFixed(4)}, отдельно ${solo.toFixed(4)}, музыка 0.099`);
}

// Куплет вдесятеро тише припева: в сведённой записи оба должны быть слышны поверх музыки, без обрезанных пиков.
r = new Recorder(RATE);
r.start(0);
const song = (t) => (t < 5 ? 0.03 : 0.3) * Math.SQRT2 * Math.sin(2 * Math.PI * 330 * t);
feed(r, 10, song, music);
r.finish(10);
sound = await read(r.mix(0, 0), 2);
const part = (from, until) => rms(sound.slice(from * RATE, until * RATE).map((v, i) => v - music(from + i / RATE)));
const soft = part(1, 4), full = part(6, 9);
check("тихий куплет слышен рядом с громким припевом", soft > 0.08 && full / soft < 2 && sound.reduce((m, v) => Math.max(m, Math.abs(v)), 0) <= 0.9, `куплет ${soft.toFixed(3)}, припев ${full.toFixed(3)}, музыка 0.099`);
// Фон рядом с фразой: выравнивание не должно вытащить его вместе с голосом.
r = new Recorder(RATE);
r.start(0);
feed(r, 2, (t) => (t > 0.6 && t < 1.4 ? 0.02 : 0.0005) * Math.SQRT2 * Math.sin(2 * Math.PI * 330 * t), (t) => (t < 2 ? music(t) : 0));
r.finish(2);
sound = await read(r.mix(0, 0), 2);
const near = (from, until) => rms(sound.slice(from * RATE, until * RATE).map((v, i) => v - music(from + i / RATE)));
check("шум вокруг фразы не усиливается", near(0.1, 0.4) < 0.0008 && near(1.6, 1.9) < 0.0008 && near(0.7, 1.3) > 0.08, `${near(0.1, 0.4).toFixed(4)}, фраза ${near(0.7, 1.3).toFixed(3)}, после ${near(1.6, 1.9).toFixed(4)}`);
process.exit(results.every(Boolean) ? 0 : 1);
