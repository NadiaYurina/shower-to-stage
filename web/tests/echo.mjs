// Пение поверх музыки из динамиков: модель комнаты вместо живого микрофона.
// node tests/echo.mjs [0|1|2|tones]   (номер голоса или искусственные звуки; без него все голоса; нужны разобранные песни в data/songs и ffmpeg)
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

/** Динамик ноутбука (слабый бас, лёгкие искажения), путь 85 мс, отзвук комнаты. */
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
  return { верно: Math.round((100 * near) / sung), мимо: Math.round((100 * (heard - near)) / sung), призрак: Math.round((100 * ghost) / quiet),
    подавление: cancel ? Math.round(10 * Math.log10(before / after)) : 0, счёт: +((100 * spent) / (mic.length / RATE * 1000)).toFixed(1), путь: cancel ? meter.delay : null, пик: cancel ? [meter.latest.height, meter.latest.over].map((v) => +v.toFixed(3)) : 0 };
}

const voices = [["code-monkey", "lead", 0, 12], [DUET, "male", 0, 330], [DUET, "female", 1, 330]];
let failed = false;
if (process.argv[2] === "tones") {
  tones();
  process.exit(failed ? 1 : 0);
}

/** Звуки, на которых легко ошибиться: музыки в микрофоне нет, но она похожа на голос. */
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
    return { тише_на_дБ: +(10 * Math.log10(before / after)).toFixed(1), сдвиг_мс: [...seen] };
  };
  const check = (name, r, ok) => { failed ||= !ok; console.log(ok ? "ОК " : "НЕТ", name, JSON.stringify(r)); };
  const intact = (r) => Math.abs(r.тише_на_дБ) < 0.3 && r.сдвиг_мс.every((d) => d === null);
  const music = tone(220);
  for (const [name, voice] of [["унисон", tone(220, 0, 1, [0.6, 0.8, 0.2])], ["унисон с вибрато", tone(220, 0.2, 1)], ["на четыре полутона выше", tone(277.2, 0.2)]]) {
    const r = feed(voice, music);
    check(`наушники, ${name}: голос цел`, r, intact(r));
  }
  for (const ms of [100, 125, 180]) {
    const r = feed(white.map((_, i) => white[i + ms * 48] ?? 0), white);
    check(`микрофон раньше музыки на ${ms} мс - не сдвиг`, r, r.сдвиг_мс.every((d) => d === null));
  }
  for (const rate of [44100, 88200, 96000]) {
    const shift = (ms) => white.map((_, i) => white[i + Math.round((ms * rate) / 1000)] ?? 0);
    const early = [100, 125, 180].flatMap((ms) => feed(shift(ms), white, 4, rate).сдвиг_мс), path = feed(shift(-85), white, 4, rate).сдвиг_мс;
    check(`частота ${rate}: опережение не сдвиг, настоящий путь 85 мс`, { early, path }, early.every((d) => d === null) && path.length === 1 && path[0] === 85);
  }
  // Надели наушники посреди песни: старый сдвиг забывается, звук не становится громче.
  const half = length / 2, r = feed(white.map((_, i) => (i < half ? 0.5 * (white[i - 4080] ?? 0) : music[i])), white, 6.1);
  check("музыка исчезла из микрофона", r, r.сдвиг_мс.includes(null) && r.тише_на_дБ > -0.5);
}
for (const [slug, stem, voice, from] of process.argv[2] ? [voices[process.argv[2]]] : voices) {
  if (!existsSync(`${songs}${slug}/${stem}.flac`)) continue;
  const song = JSON.parse(readFileSync(`${songs}${slug}/song.json`, "utf8")), who = song.voices[voice].name;
  const music = read(`${songs}${slug}/instrumental.flac`, from), singer = read(`${songs}${slug}/${stem}.flac`, from), echo = room(music);
  const mix = (sound, ratio) => {
    const gain = ratio === null ? 0 : Math.sqrt((power(echo) / power(singer)) * 10 ** (ratio / 10));
    return Float32Array.from(sound, (v, i) => v + gain * singer[i] + 0.0005 * random());
  };
  const check = (name, r, ok) => { failed ||= !ok; console.log(ok ? "ОК " : "НЕТ", who, "-", name, JSON.stringify(r)); };
  const go = (mic, played = music, skip) => run(mic, played, song, voice, from, true, skip);
  const near = (r) => Math.abs((r.путь ?? 0) - 0.085) < 0.003;
  const none = new Float32Array(music.length);

  let r = go(mix(echo, 0));
  check("голос вровень с музыкой", r, r.верно >= 80 && near(r));
  r = go(mix(echo, -10));
  check("голос тише музыки на 10 дБ", r, r.верно >= 70 && near(r));
  r = go(mix(echo, null));
  check("человек молчит", r, r.мимо + r.призрак <= 1 && near(r));
  r = go(mix(echo, null), music, 1);
  check("человек молчит, считая с первой секунды", r, r.мимо + r.призрак <= 5);
  // Ноутбук подвинули или громкость системы убавили посреди песни.
  r = go(mix(echo.map((v, i) => (i < echo.length / 2 ? v : 0.4 * (echo[i - 90] ?? 0))), 0));
  check("звук в комнате поменялся", r, r.верно >= 75);
  for (const db of [10, 20]) {
    r = go(mix(echo, db));
    check(`голос громче музыки на ${db} дБ`, r, r.верно >= 85 && near(r));
  }
  // В наушниках вычитать нечего: пение должно остаться целым, а задержка - неизвестной.
  const plain = run(mix(none, 0), music, song, voice, from, false);
  r = go(mix(none, 0));
  check("наушники", { ...r, без_вычитания: plain.верно }, r.верно >= plain.верно - 2 && r.путь === null);
  if (stem !== "lead") {
    const other = read(`${songs}${slug}/${stem === "male" ? "female" : "male"}.flac`, from);
    r = go(mix(none, 0), music.map((v, i) => v + other[i]));
    check("наушники, играет второй певец", { ...r, без_вычитания: plain.верно }, r.верно >= plain.верно - 2 && r.путь === null);
  }
}
process.exit(failed ? 1 : 0);
