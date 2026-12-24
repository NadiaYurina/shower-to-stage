// Advice after a recording: a person who makes known mistakes. node tests/report.mjs   (needs data/songs/code-monkey)
import { readFileSync } from "node:fs";
import { review } from "../src/report.ts";
import { Sung } from "../src/sung.ts";
const song = JSON.parse(readFileSync(new URL("../../data/songs/code-monkey/song.json", import.meta.url), "utf8")), results = [];
const { pitch } = song.voices[0], known = pitch.filter((v) => v !== null).sort((a, b) => a - b), at = (share) => known[Math.floor(known.length * share)];
/** Sings the whole song: how takes the singer's note and the time and returns the person's note. */
const sing = (how, until = song.duration, key = 0) => {
  const sung = new Sung(song, 0);
  sung.start(0, 0);
  pitch.forEach((midi, i) => { const time = song.firstFrame + i * song.frame; if (time < until) sung.add({ time, midi: midi === null ? null : how(midi, time) }); });
  sung.finish(until);
  return review(song, 0, key, sung.compare(0, 0));
};
const check = (name, report, ok) => { results.push(ok(report)); console.log(results.at(-1) ? "OK  " : "FAIL", name, `${report.score === null ? "-" : Math.round(report.score * 100)}%, key ${report.key}, lines ${report.lines.length}, tips: ${report.tips.join(" | ")}`); };
const good = (r) => r.key === null && r.score > 0.95 && !r.lines.length;
check("exactly on the note", sing((m) => m), good);
check("an octave below", sing((m) => m - 12), good);
check("everything two semitones lower", sing((m) => m - 2), (r) => r.key === -2);
check("everything three semitones higher", sing((m) => m + 3), (r) => r.key === 3);
check("cannot reach the high notes", sing((m) => Math.min(m, at(0.75) - 2)), (r) => r.key < 0);
check("cannot reach the low notes", sing((m) => Math.max(m, at(0.25) + 2)), (r) => r.key > 0);
check("a flatter melody", sing((m) => at(0.5) + (m - at(0.5)) * 0.4), (r) => r.key === null && r.tips.some((t) => t.includes("flatter")));
check("40 cents flat", sing((m) => m - 0.4), (r) => r.key === null && r.tips.some((t) => t.includes("slightly below the notes")));
const line = song.lines[8], [from, to] = [line.words[0].start, line.words.at(-1).end];
check("one line off", sing((m, t) => (t >= from && t <= to ? m + 4 : m)), (r) => r.key === null && r.lines.some((l) => l.start === from));
check("skips half", sing((m, t) => (t % 10 < 5 ? m : null)), (r) => r.key === null && r.tips.some((t) => t.includes("you were not heard")));
check("too little", sing((m) => m, 12), (r) => r.score === null && r.key === null);
check("jumps between octaves", sing((m, t) => (Math.floor(t / 0.7) % 2 ? m : m - 12)), (r) => r.key === null && r.score > 0.9 && !r.lines.length);
check("holds a single note", sing(() => at(0.5) + 2), (r) => r.key === null);
check("silent on the high notes", sing((m) => (m > at(0.75) ? null : m)), (r) => r.key === null);
check("a tone higher in one section only", sing((m, t) => (t > 20 && t < 26 ? m + 2 : null), 60), (r) => r.key === null);
// Sang 40 seconds right, went back to the start and sang 15 seconds off: both parts are in the file, and in the review too.
const twice = new Sung(song, 0);
const pass = (from, length, startedAt, add) => {
  twice.start(from, startedAt);
  pitch.forEach((midi, i) => { const time = song.firstFrame + i * song.frame; if (time >= from && time < from + length) twice.add({ time: startedAt + time - from, midi: midi === null ? null : midi + add }); });
  twice.finish(startedAt + length);
};
pass(0, 40, 0, 0); pass(0, 15, 50, 4);
const [one, two] = twice.compare(0, 0), both = review(song, 0, 0, [one, two]), expected = one.length / (one.length + two.length);
check("seeking back does not erase what was sung", both, (r) => Math.abs(r.score - expected) < 0.06 && r.key === null);
check("+5 in key -5", sing((m) => m + 5, song.duration, -5), (r) => r.key === 0);
check("+5 in key +5: across the octave", sing((m) => m + 5, song.duration, 5), (r) => r.key === -2);
check("+2.4 in key +5", sing((m) => m + 2.4, song.duration, 5), (r) => r.key === -5);
check("high notes are hard, but the key cannot go lower", sing((m) => Math.min(m, at(0.75) - 2), song.duration, -6), (r) => r.key === null && r.tips.some((t) => t.includes("High notes are harder")));
process.exit(results.every(Boolean) ? 0 : 1);
