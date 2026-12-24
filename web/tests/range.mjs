// A person's voice: the range from what was sung, the type and songs for it. node tests/range.mjs   (needs songs in data/songs)
import { existsSync, readdirSync } from "node:fs";
import { classify, match, TYPES, VoiceMeter } from "../src/range.ts";
import { noteName } from "../src/song.ts";
import { describe } from "../../server/catalog.mjs";
const results = [], check = (name, ok, details = "") => { results.push(ok); console.log(ok ? "OK  " : "FAIL", name, details); };
const STEP = 0.008;
/** Sings pieces [from, to, seconds, loudness]; null instead of a note is silence. */
const sing = (...parts) => measure(false, ...parts), measure = (whole, ...parts) => {
  const meter = new VoiceMeter();
  let time = 0;
  for (const [from, to, seconds, level = 0.05] of parts) if (typeof from === "string") meter.next(from); else for (let t = 0; t < seconds; t += STEP) meter.add((time += STEP), from === null ? null : from + ((to - from) * t) / seconds, level);
  return whole ? meter : meter.profile;
};
const near = (a, b) => Math.abs(a - b) <= 1, same = (p, low, comfort, high) => p && near(p.low, low) && p.comfort === comfort && near(p.high, high);
const calm = [48, 48, 2], down = ["down"], up = ["up"], rest = [null, null, 0.4], show = JSON.stringify;
let p = sing(calm, down, [48, 41, 5], up, [48, 65, 8]);
check("smoothly down and up", same(p, 41, 48, 65), show(p));
p = sing(calm, down, [48, 43, 4], [31, 31, 1], up, [48, 60, 6], [72, 72, 0.2], [79, 79, 1]);
check("octave errors do not count", same(p, 43, 48, 60), show(p));
p = sing(calm, down, [48, 43, 4], [43, 39, 3, 0.001], up, [48, 60, 6]);
check("room noise does not count", same(p, 43, 48, 60), show(p));
p = sing(calm, down, [45, 45, 1], rest, [41, 41, 1], up, [52, 52, 1], rest, [57, 57, 1]);
check("steps work too", same(p, 41, 48, 57), show(p));
check("too little of the comfortable note - no result", sing([48, 48, 1]) === null);
p = sing(calm, down, [43, 43, 0.18], rest, [38, 38, 0.18], rest, [36, 36, 0.18], up, [54, 54, 1]);
check("short sounds do not extend the bottom", p.low === 48, show(p));
p = sing(calm, down, [48, 36, 1.2], up, [48, 60, 1.2]);
check("a fast slide counts with a margin", p.low >= 36 && p.low <= 40 && p.high <= 60 && p.high >= 56, show(p));
p = sing(calm, down, [48, 36, 1.2], [36, 36, 0.4], up, [48, 60, 1.2], [60, 60, 0.4]);
check("an edge that is held is exact", p.low === 36 && p.high === 60, show(p));
p = sing(calm, down, [48, 60, 3], up, [48, 40, 3]);
check("the wrong direction does not change the edge", p.low === 48 && p.high === 48, show(p));
p = sing(calm, down, [48, 44, 2], [32, 32, 0.04], [44, 41, 2], up, [48, 55, 3]);
check("a moment of error does not break the line", same(p, 41, 48, 55), show(p));
const flicker = (midi, times) => Array.from({ length: times }, () => [[midi, midi, 0.008], [null, null, 0.08]]).flat();
p = sing(calm, down, [48, 45, 2], ...flicker(40, 5), up, [48, 55, 3], ...flicker(60, 5));
check("pauses inside a sound do not count as singing", p.low === 45 && p.high <= 55, show(p));
check("a comfortable note made of scraps does not count", sing(...flicker(48, 30)) === null);
p = sing(calm, down, [48, 45, 2], [40, 40, 0.02], [33, 33, 0.35], rest, [40, 40, 0.02], [33, 33, 1], up, [48, 55, 3], [60, 60, 0.02], [67, 67, 1]);
check("random frames do not open a false octave", p.low === 45 && p.high <= 55, show(p));
check("an edge without a descent is not measured", !measure(true, calm, down, [48, 48, 2]).measured && measure(true, calm, down, [48, 45, 2]).measured);
check("a comfortable note made of different pieces does not count", sing([48, 48, 0.6], rest, [52, 52, 0.6], rest, [45, 45, 0.6]) === null && sing([44, 54, 4]) === null);
for (const type of TYPES) check(type.name.toLowerCase(), classify(type).type === type);
check("a male voice with falsetto stays a baritone", classify({ low: 43, comfort: 48, high: 76 }).type.name === "Baritone");
check("between two types both are named", classify({ low: 45, comfort: 50, high: 67 }).near !== null);
check("note names", noteName(57) === "A3" && noteName(60) === "C4", noteName(36));

const me = { low: 43, comfort: 48, high: 67 }, song = (...range) => [{ name: "", range }];
check("a fitting song stays as is", show(match(song(46, 54, 63), me)) === show({ voice: 0, key: 0, octave: 0 }));
check("a high one is moved down", match(song(50, 58, 69), me)?.key < 0, show(match(song(50, 58, 69), me)));
check("a female one is sung an octave below", show(match(song(58, 66, 75), me)) === show({ voice: 0, key: 0, octave: -1 }));
check("too wide a song is not suggested", match(song(40, 55, 72), me) === null && match([{ name: "", range: null }], me) === null);
const root = new URL("../../data/songs/", import.meta.url).pathname, songs = readdirSync(root).filter((s) => existsSync(`${root}${s}/song.json`)).map((s) => describe(s, `${root}${s}/song.json`));
for (const type of TYPES) {
  const fits = songs.map(({ slug, voices }) => ({ slug, how: match(voices, type) })).filter(({ how }) => how);
  check(`${type.name}: has songs`, fits.length > 0, `${fits.length}, same key ${fits.filter(({ how }) => !how.key).length}: ${fits.map(({ slug, how }) => `${slug.slice(0, 14)}${how.key ? ` ${how.key}` : ""}${how.octave ? ` oct${how.octave}` : ""}`).join("; ")}`);
}
process.exit(results.every(Boolean) ? 0 : 1);
