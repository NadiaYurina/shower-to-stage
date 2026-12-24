// Голос человека: диапазон по спетому, тип и песни под него. node tests/range.mjs   (нужны песни в data/songs)
import { existsSync, readdirSync } from "node:fs";
import { classify, match, noteWords, TYPES, VoiceMeter } from "../src/range.ts";
import { describe } from "../../server/catalog.mjs";
const results = [], check = (name, ok, details = "") => { results.push(ok); console.log(ok ? "ОК " : "НЕТ", name, details); };
const STEP = 0.008;
/** Поёт куски [от, до, секунды, громкость]; null вместо ноты - тишина. */
const sing = (...parts) => measure(false, ...parts), measure = (whole, ...parts) => {
  const meter = new VoiceMeter();
  let time = 0;
  for (const [from, to, seconds, level = 0.05] of parts) if (typeof from === "string") meter.next(from); else for (let t = 0; t < seconds; t += STEP) meter.add((time += STEP), from === null ? null : from + ((to - from) * t) / seconds, level);
  return whole ? meter : meter.profile;
};
const near = (a, b) => Math.abs(a - b) <= 1, same = (p, low, comfort, high) => p && near(p.low, low) && p.comfort === comfort && near(p.high, high);
const calm = [48, 48, 2], down = ["down"], up = ["up"], rest = [null, null, 0.4], show = JSON.stringify;
let p = sing(calm, down, [48, 41, 5], up, [48, 65, 8]);
check("плавно вниз и вверх", same(p, 41, 48, 65), show(p));
p = sing(calm, down, [48, 43, 4], [31, 31, 1], up, [48, 60, 6], [72, 72, 0.2], [79, 79, 1]);
check("ошибки на октаву не считаются", same(p, 43, 48, 60), show(p));
p = sing(calm, down, [48, 43, 4], [43, 39, 3, 0.001], up, [48, 60, 6]);
check("шум комнаты не считается", same(p, 43, 48, 60), show(p));
p = sing(calm, down, [45, 45, 1], rest, [41, 41, 1], up, [52, 52, 1], rest, [57, 57, 1]);
check("ступеньками тоже можно", same(p, 41, 48, 57), show(p));
check("мало удобной ноты - нет результата", sing([48, 48, 1]) === null);
p = sing(calm, down, [43, 43, 0.18], rest, [38, 38, 0.18], rest, [36, 36, 0.18], up, [54, 54, 1]);
check("короткие звуки низ не достраивают", p.low === 48, show(p));
p = sing(calm, down, [48, 36, 1.2], up, [48, 60, 1.2]);
check("быстрое скольжение засчитано с запасом", p.low >= 36 && p.low <= 40 && p.high <= 60 && p.high >= 56, show(p));
p = sing(calm, down, [48, 36, 1.2], [36, 36, 0.4], up, [48, 60, 1.2], [60, 60, 0.4]);
check("край с задержкой точный", p.low === 36 && p.high === 60, show(p));
p = sing(calm, down, [48, 60, 3], up, [48, 40, 3]);
check("не в ту сторону края не меняет", p.low === 48 && p.high === 48, show(p));
p = sing(calm, down, [48, 44, 2], [32, 32, 0.04], [44, 41, 2], up, [48, 55, 3]);
check("миг ошибки линию не рвёт", same(p, 41, 48, 55), show(p));
const flicker = (midi, times) => Array.from({ length: times }, () => [[midi, midi, 0.008], [null, null, 0.08]]).flat();
p = sing(calm, down, [48, 45, 2], ...flicker(40, 5), up, [48, 55, 3], ...flicker(60, 5));
check("паузы внутри звука не считаются пением", p.low === 45 && p.high <= 55, show(p));
check("удобная нота из обрывков не считается", sing(...flicker(48, 30)) === null);
p = sing(calm, down, [48, 45, 2], [40, 40, 0.02], [33, 33, 0.35], rest, [40, 40, 0.02], [33, 33, 1], up, [48, 55, 3], [60, 60, 0.02], [67, 67, 1]);
check("случайные кадры не открывают ложную октаву", p.low === 45 && p.high <= 55, show(p));
check("край без спуска не измерен", !measure(true, calm, down, [48, 48, 2]).measured && measure(true, calm, down, [48, 45, 2]).measured);
check("удобная нота из разных кусков не считается", sing([48, 48, 0.6], rest, [52, 52, 0.6], rest, [45, 45, 0.6]) === null && sing([44, 54, 4]) === null);
for (const type of TYPES) check(type.name.toLowerCase(), classify(type).type === type);
check("мужской голос с фальцетом остаётся баритоном", classify({ low: 43, comfort: 48, high: 76 }).type.name === "Баритон");
check("между типами названы оба", classify({ low: 45, comfort: 50, high: 67 }).near !== null);
check("нота словами", noteWords(57) === "ля малой октавы (A3)" && noteWords(60) === "до первой октавы (C4)", noteWords(36));

const me = { low: 43, comfort: 48, high: 67 }, song = (...range) => [{ name: "", range }];
check("своя песня без изменений", show(match(song(46, 54, 63), me)) === show({ voice: 0, key: 0, octave: 0 }));
check("высокую опускаем", match(song(50, 58, 69), me)?.key < 0, show(match(song(50, 58, 69), me)));
check("женскую поём октавой ниже", show(match(song(58, 66, 75), me)) === show({ voice: 0, key: 0, octave: -1 }));
check("слишком широкую не советуем", match(song(40, 55, 72), me) === null && match([{ name: "", range: null }], me) === null);
const root = new URL("../../data/songs/", import.meta.url).pathname, songs = readdirSync(root).filter((s) => existsSync(`${root}${s}/song.json`)).map((s) => describe(s, `${root}${s}/song.json`));
for (const type of TYPES) {
  const fits = songs.map(({ slug, voices }) => ({ slug, how: match(voices, type) })).filter(({ how }) => how);
  check(`${type.name}: песни есть`, fits.length > 0, `${fits.length}, без смены ${fits.filter(({ how }) => !how.key).length}: ${fits.map(({ slug, how }) => `${slug.slice(0, 14)}${how.key ? ` ${how.key}` : ""}${how.octave ? ` окт${how.octave}` : ""}`).join("; ")}`);
}
process.exit(results.every(Boolean) ? 0 : 1);
