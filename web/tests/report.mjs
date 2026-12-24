// Советы после записи: человек, который ошибается известным образом. node tests/report.mjs   (нужна data/songs/code-monkey)
import { readFileSync } from "node:fs";
import { review } from "../src/report.ts";
import { Sung } from "../src/sung.ts";
const song = JSON.parse(readFileSync(new URL("../../data/songs/code-monkey/song.json", import.meta.url), "utf8")), results = [];
const { pitch } = song.voices[0], known = pitch.filter((v) => v !== null).sort((a, b) => a - b), at = (share) => known[Math.floor(known.length * share)];
/** Спеть всю песню: sing получает ноту певца и время, возвращает ноту человека. */
const sing = (how, until = song.duration, key = 0) => {
  const sung = new Sung(song, 0);
  sung.start(0, 0);
  pitch.forEach((midi, i) => { const time = song.firstFrame + i * song.frame; if (time < until) sung.add({ time, midi: midi === null ? null : how(midi, time) }); });
  sung.finish(until);
  return review(song, 0, key, sung.compare(0, 0));
};
const check = (name, report, ok) => { results.push(ok(report)); console.log(results.at(-1) ? "ОК " : "НЕТ", name, `${report.score === null ? "-" : Math.round(report.score * 100)}%, тональность ${report.key}, строк ${report.lines.length}, советы: ${report.tips.join(" | ")}`); };
const good = (r) => r.key === null && r.score > 0.95 && !r.lines.length;
check("точно в ноту", sing((m) => m), good);
check("октавой ниже", sing((m) => m - 12), good);
check("всё на два полутона ниже", sing((m) => m - 2), (r) => r.key === -2);
check("всё на три полутона выше", sing((m) => m + 3), (r) => r.key === 3);
check("не достаёт до высоких", sing((m) => Math.min(m, at(0.75) - 2)), (r) => r.key < 0);
check("не достаёт до низких", sing((m) => Math.max(m, at(0.25) + 2)), (r) => r.key > 0);
check("мелодия площе", sing((m) => at(0.5) + (m - at(0.5)) * 0.4), (r) => r.key === null && r.tips.some((t) => t.includes("площе")));
check("занижает на 40 центов", sing((m) => m - 0.4), (r) => r.key === null && r.tips.some((t) => t.includes("не дотягиваете")));
const line = song.lines[8], [from, to] = [line.words[0].start, line.words.at(-1).end];
check("одна строка мимо", sing((m, t) => (t >= from && t <= to ? m + 4 : m)), (r) => r.key === null && r.lines.some((l) => l.start === from));
check("пропускает половину", sing((m, t) => (t % 10 < 5 ? m : null)), (r) => r.key === null && r.tips.some((t) => t.includes("не было слышно")));
check("слишком мало", sing((m) => m, 12), (r) => r.score === null && r.key === null);
check("прыгает между октавами", sing((m, t) => (Math.floor(t / 0.7) % 2 ? m : m - 12)), (r) => r.key === null && r.score > 0.9 && !r.lines.length);
check("тянет одну ноту", sing(() => at(0.5) + 2), (r) => r.key === null);
check("молчит на высоких", sing((m) => (m > at(0.75) ? null : m)), (r) => r.key === null);
check("тон выше только в одном куске", sing((m, t) => (t > 20 && t < 26 ? m + 2 : null), 60), (r) => r.key === null);
// Спел 40 секунд верно, вернулся в начало и 15 секунд спел мимо: в файле оба куска, и в разборе тоже.
const twice = new Sung(song, 0);
const pass = (from, length, startedAt, add) => {
  twice.start(from, startedAt);
  pitch.forEach((midi, i) => { const time = song.firstFrame + i * song.frame; if (time >= from && time < from + length) twice.add({ time: startedAt + time - from, midi: midi === null ? null : midi + add }); });
  twice.finish(startedAt + length);
};
pass(0, 40, 0, 0); pass(0, 15, 50, 4);
const [one, two] = twice.compare(0, 0), both = review(song, 0, 0, [one, two]), expected = one.length / (one.length + two.length);
check("перемотка назад не стирает спетое", both, (r) => Math.abs(r.score - expected) < 0.06 && r.key === null);
check("+5 при тональности -5", sing((m) => m + 5, song.duration, -5), (r) => r.key === 0);
check("+5 при тональности +5: через октаву", sing((m) => m + 5, song.duration, 5), (r) => r.key === -2);
check("+2,4 при тональности +5", sing((m) => m + 2.4, song.duration, 5), (r) => r.key === -5);
check("высокие трудны, но ниже уже некуда", sing((m) => Math.min(m, at(0.75) - 2), song.duration, -6), (r) => r.key === null && r.tips.some((t) => t.includes("Высокие")));
process.exit(results.every(Boolean) ? 0 : 1);
