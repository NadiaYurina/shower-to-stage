import { english } from "./i18n.ts";
import { MAX_KEY, type Song } from "./song.ts";
import { isHit, type Compared } from "./take.ts";

/** With fewer comparisons than this (about ten seconds of singing) it is too early to give advice. */
const MIN_COMPARED = 900;
/** A line with fewer comparisons than this (about half a second) says nothing. */
const MIN_LINE = 45;
/** We show a line if its share of hits is below this, and no more than this many lines. */
const WEAK_LINE = 0.6, WEAK_LINES = 3;
/** A note counts as long from this length, seconds; conclusions need at least this many notes. */
const LONG_NOTE = 0.6, MIN_LONG_NOTES = 5;
/** How far we advise changing the key because of high or low notes. */
const MAX_ADVICE = 4;

export interface Report {
  /** Share of time on the note, 0-1; null - too little was sung. */
  score: number | null;
  /** In English; the screen translates them. */
  tips: string[];
  /** Which key to set; null - no need or no reason to change it. */
  key: number | null;
  /** The most difficult lines: they are worth repeating. */
  lines: { start: number; text: string; score: number }[];
}

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;
const rate = (samples: Compared[]) => samples.filter(({ off }) => off !== null && isHit(off)).length / samples.length;
const offs = (samples: Compared[]) => samples.flatMap(({ off }) => (off === null ? [] : [off]));

/** Error regardless of octave, from -6 to 6: men sing the same note an octave below women, and the other way round. */
const wrap = (off: number) => ((((off + 6) % 12) + 12) % 12) - 6;
/** How many different notes of the singer are among these moments; stray fractions of a second do not count. */
function variety(samples: Compared[]): number {
  const count = new Map<number, number>();
  for (const { wanted } of samples) count.set(Math.round(wanted), (count.get(Math.round(wanted)) ?? 0) + 1);
  return [...count.values()].filter((n) => n >= 20).length;
}

/** Recording review: key - the key it was sung in, passes - comparisons with the singer for each start of the song. Everything comes from the lines on the screen, so no server is needed. */
export function review(song: Song, voice: number, key: number, passes: Compared[][]): Report {
  passes = passes.map((pass) => pass.map((one) => ({ ...one, off: one.off === null ? null : wrap(one.off), exact: one.exact === null ? null : wrap(one.exact) })));
  const samples = passes.flat(), sung = samples.filter(({ off }) => off !== null), report: Report = { score: null, tips: [], key: null, lines: [] };
  if (samples.length < MIN_COMPARED || sung.length < MIN_COMPARED / 2) return { ...report, tips: [english("Sing for at least fifteen seconds to get a review.")] };
  report.score = rate(samples);

  report.key = otherKey(song, key, sung);
  if (report.key !== null) {
    // The person holds the melody, but in another key: it is easier to move the music to them.
    report.tips.push(english("You hold the melody, but almost always sing in another key. It is easier to move the music to your voice."));
  } else {
    const bias = median(sung.map(({ exact }) => exact!)), steady = sung.filter(({ exact }) => Math.abs(exact! - bias) <= 1).length / sung.length;
    if (steady >= 0.5 && Math.abs(bias) >= 0.3) report.tips.push(english(bias < 0 ? "You land slightly below the notes. Try taking them with more confidence and a good breath." : "You sing slightly sharp. Try to relax and listen to the music."));
    const range = rangeAdvice(key, sung);
    report.key = range.key;
    if (range.tip) report.tips.push(range.tip);
  }

  const silent = 1 - sung.length / samples.length;
  if (silent > 0.25) report.tips.push(english("The singer sang while you were not heard {n}% of the time: missed parts or singing too quietly.", { n: percent(silent) }));
  report.tips.push(...longNotes(song, voice, passes));
  report.lines = weakLines(song, voice, samples);
  if (!report.tips.length) {
    report.tips.push(english(report.score >= 0.75 ? "Great: you hold the notes, no need to change the key." : "The key is not the problem: you mostly slip on single notes. Listen to the singer and repeat the melody."));
  }
  return report;
}

/** The key the person actually sang in; null - they do not hold another one, or too little was sung to judge. */
function otherKey(song: Song, key: number, sung: Compared[]): number | null {
  if (sung.length < MIN_COMPARED || variety(sung) < 4) return null;
  // We take the exact difference: the time tolerance picks the nearest note and itself pulls the error towards zero.
  const share = (samples: Compared[], shift: number) => samples.filter(({ exact }) => isHit(wrap(exact! - shift))).length / samples.length;
  // We try only what can be set, and judge by exactly that step.
  const options = Array.from({ length: 2 * MAX_KEY + 1 }, (_, i) => i - MAX_KEY - key).filter((shift) => shift).map((shift) => ({ shift, hits: share(sung, shift), miss: median(sung.map(({ exact }) => Math.abs(wrap(exact! - shift)))) }));
  const most = Math.max(...options.map(({ hits }) => hits));
  // Steps with almost equal hits are told apart by accuracy, and identical ones an octave apart by the smaller step.
  const [first] = options.filter(({ hits }) => hits >= most - 0.05).sort((a, b) => (Math.abs(a.miss - b.miss) > 0.05 ? a.miss - b.miss : Math.abs(a.shift) - Math.abs(b.shift)));
  const best = first!.shift;
  if (first!.hits < 0.55 || first!.hits < share(sung, 0) + 0.25) return null;
  // This must hold in different lines, not in one long phrase.
  const lines = song.lines.map(({ words }) => sung.filter(({ time }) => time >= words[0]!.start && time <= words.at(-1)!.end)).filter((line) => line.length >= MIN_LINE);
  const agree = lines.filter((line) => share(line, best) > share(line, 0)).length;
  return agree >= 3 && agree >= lines.length * 0.6 ? key + best : null;
}

/** Compares hits on the highest and the lowest notes with the middle. We judge only by what was actually sung. */
function rangeAdvice(key: number, sung: Compared[]): { key: number | null; tip?: string } {
  if (sung.length < MIN_COMPARED) return { key: null };
  const notes = sung.map(({ wanted }) => wanted).sort((a, b) => a - b), at = (share: number) => notes[Math.floor((notes.length - 1) * share)]!;
  const [low, high] = [at(0.2), at(0.8)], middle = sung.filter(({ wanted }) => wanted > low && wanted < high);
  const top = sung.filter(({ wanted }) => wanted >= high), bottom = sung.filter(({ wanted }) => wanted <= low);
  if (high - low < 3 || [top, middle, bottom].some((part) => part.length < 150)) return { key: null };
  const above = median(offs(top)), below = median(offs(bottom)), usual = rate(middle);
  if (above <= -0.7 && below >= 0.7) return { key: null, tip: english("You sing high notes too low and low notes too high, so the melody comes out flatter. Changing the key will not help: practise the highest and lowest parts separately.") };
  const hard = (part: Compared[]) => usual >= 0.3 && rate(part) < usual * 0.6 && variety(part) >= 2;
  // We shift just enough for the difficult notes to land closer to those the person already sings well.
  const move = (edge: number, way: number) => {
    const wish = Math.max(1, Math.min(MAX_ADVICE, Math.ceil(Math.abs(edge - at(0.5)) / 2))), next = Math.max(-MAX_KEY, Math.min(MAX_KEY, key + way * wish));
    // At the limit the step left is too small: it would change nothing.
    return Math.abs(next - key) * 2 >= wish && next !== key ? next : null;
  };
  if (above <= -0.7 && hard(top)) return { key: move(high, -1), tip: english("High notes are harder: you hit {edge}% there against {middle}% in the middle.", { edge: percent(rate(top)), middle: percent(usual) }) };
  if (below >= 0.7 && hard(bottom)) return { key: move(low, 1), tip: english("Low notes are harder: you hit {edge}% there against {middle}% in the middle.", { edge: percent(rate(bottom)), middle: percent(usual) }) };
  return { key: null };
}

const percent = (share: number) => Math.round(share * 100);

/** How long notes are held: whether they are steady and do not slide towards the end. */
function longNotes(song: Song, voice: number, passes: Compared[][]): string[] {
  const slides: number[] = [], wobbles: number[] = [], long = song.voices[voice]!.notes.filter((note) => note.end - note.start >= LONG_NOTE);
  for (const samples of passes) for (const note of long) {
    const inside = offs(samples.filter(({ time }) => time >= note.start && time <= note.end));
    // Missing the note completely is not wavering but a different error.
    if (inside.length < 40 || Math.abs(median([...inside])) > 2) continue;
    const third = Math.floor(inside.length / 3), usual = median([...inside]);
    slides.push(median(inside.slice(-third)) - median(inside.slice(0, third)));
    wobbles.push(median(inside.map((off) => Math.abs(off - usual))));
  }
  if (slides.length < MIN_LONG_NOTES) return [];
  const slide = median(slides), wobble = median(wobbles);
  if (slide <= -0.4) return [english("Your voice slides down at the end of long notes. Save some air for the end of the phrase.")];
  if (slide >= 0.4) return [english("Your voice drifts up at the end of long notes. Hold them gently, without pushing.")];
  if (wobble >= 0.5) return [english("Long notes waver. Practise holding them and keep the line steady.")];
  return [];
}

function weakLines(song: Song, voice: number, samples: Compared[]): Report["lines"] {
  return song.lines
    .filter(({ words }) => words.some((word) => word.voices.includes(voice)))
    .flatMap(({ words }) => {
      const start = words[0]!.start, end = words.at(-1)!.end, inside = samples.filter(({ time }) => time >= start && time <= end);
      return inside.length < MIN_LINE ? [] : [{ start, text: words.map((word) => word.text).join(" "), score: rate(inside) }];
    })
    .filter(({ score }) => score < WEAK_LINE)
    .sort((a, b) => a.score - b.score)
    .slice(0, WEAK_LINES)
    .sort((a, b) => a.start - b.start);
}
