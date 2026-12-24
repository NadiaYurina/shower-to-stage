import { MAX_KEY, type Song } from "./song.ts";
import { isHit, type Compared } from "./take.ts";

/** Меньше стольких сравнений (около десяти секунд пения) советовать рано. */
const MIN_COMPARED = 900;
/** Строка короче стольких сравнений (около половины секунды) ни о чём не говорит. */
const MIN_LINE = 45;
/** Строку показываем, если попаданий меньше этой доли, и не больше стольких строк. */
const WEAK_LINE = 0.6, WEAK_LINES = 3;
/** Нота считается длинной с такой длины, секунды; выводы - хотя бы по стольким нотам. */
const LONG_NOTE = 0.6, MIN_LONG_NOTES = 5;
/** Насколько советуем менять тональность из-за высоких или низких нот. */
const MAX_ADVICE = 4;

export interface Report {
  /** Доля времени в ноте, 0-1; null - спето слишком мало. */
  score: number | null;
  tips: string[];
  /** Какую тональность поставить; null - менять не нужно или незачем. */
  key: number | null;
  /** Самые трудные строки: их стоит повторить. */
  lines: { start: number; text: string; score: number }[];
}

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;
const rate = (samples: Compared[]) => samples.filter(({ off }) => off !== null && isHit(off)).length / samples.length;
const offs = (samples: Compared[]) => samples.flatMap(({ off }) => (off === null ? [] : [off]));

/** Ошибка без учёта октавы, от -6 до 6: ту же ноту октавой ниже поют и мужчины за женщинами, и наоборот. */
const wrap = (off: number) => ((((off + 6) % 12) + 12) % 12) - 6;
/** Сколько разных нот певца среди этих мигов; случайные доли секунды не в счёт. */
function variety(samples: Compared[]): number {
  const count = new Map<number, number>();
  for (const { wanted } of samples) count.set(Math.round(wanted), (count.get(Math.round(wanted)) ?? 0) + 1);
  return [...count.values()].filter((n) => n >= 20).length;
}

/** Разбор записи: key - тональность, в которой пели, passes - сравнения с певцом по каждому запуску песни. Всё берётся из линий на экране, поэтому сервер не нужен. */
export function review(song: Song, voice: number, key: number, passes: Compared[][]): Report {
  passes = passes.map((pass) => pass.map((one) => ({ ...one, off: one.off === null ? null : wrap(one.off), exact: one.exact === null ? null : wrap(one.exact) })));
  const samples = passes.flat(), sung = samples.filter(({ off }) => off !== null), report: Report = { score: null, tips: [], key: null, lines: [] };
  if (samples.length < MIN_COMPARED || sung.length < MIN_COMPARED / 2) return { ...report, tips: ["Для разбора спойте хотя бы секунд пятнадцать."] };
  report.score = rate(samples);

  report.key = otherKey(song, key, sung);
  if (report.key !== null) {
    // Человек держит мелодию, но в другой тональности: проще подвинуть музыку к нему.
    report.tips.push("Мелодию вы держите, но почти всё время поёте в другой тональности. Удобнее подвинуть музыку к вашему голосу.");
  } else {
    const bias = median(sung.map(({ exact }) => exact!)), steady = sung.filter(({ exact }) => Math.abs(exact! - bias) <= 1).length / sung.length;
    if (steady >= 0.5 && Math.abs(bias) >= 0.3) report.tips.push(bias < 0 ? "Чуть-чуть не дотягиваете до нот снизу. Попробуйте брать их увереннее, с хорошим вдохом." : "Чуть-чуть завышаете. Попробуйте петь спокойнее и слушать музыку.");
    const range = rangeAdvice(key, sung);
    report.key = range.key;
    if (range.tip) report.tips.push(range.tip);
  }

  const silent = 1 - sung.length / samples.length;
  if (silent > 0.25) report.tips.push(`Певец пел, а вас не было слышно ${Math.round(silent * 100)}% времени. Это пропущенные места или слишком тихое пение.`);
  report.tips.push(...longNotes(song, voice, passes));
  report.lines = weakLines(song, voice, samples);
  if (!report.tips.length) {
    report.tips.push(report.score >= 0.75 ? "Отлично: вы держите ноты, менять тональность не нужно." : "Причина не в тональности: чаще всего вы сбиваетесь на отдельных нотах. Послушайте певца и повторите мелодию.");
  }
  return report;
}

/** Тональность, в которой человек пел на самом деле; null - он не держит другую или спето слишком мало, чтобы судить. */
function otherKey(song: Song, key: number, sung: Compared[]): number | null {
  if (sung.length < MIN_COMPARED || variety(sung) < 4) return null;
  // Берём точную разницу: запас по времени выбирает ближайшую ноту и сам приближает ошибку к нулю.
  const share = (samples: Compared[], shift: number) => samples.filter(({ exact }) => isHit(wrap(exact! - shift))).length / samples.length;
  // Перебираем только то, что можно поставить, и судим именно по этому шагу.
  const options = Array.from({ length: 2 * MAX_KEY + 1 }, (_, i) => i - MAX_KEY - key).filter((shift) => shift).map((shift) => ({ shift, hits: share(sung, shift), miss: median(sung.map(({ exact }) => Math.abs(wrap(exact! - shift)))) }));
  const most = Math.max(...options.map(({ hits }) => hits));
  // Почти равные по попаданиям различает точность, а одинаковые через октаву - меньший шаг.
  const [first] = options.filter(({ hits }) => hits >= most - 0.05).sort((a, b) => (Math.abs(a.miss - b.miss) > 0.05 ? a.miss - b.miss : Math.abs(a.shift) - Math.abs(b.shift)));
  const best = first!.shift;
  if (first!.hits < 0.55 || first!.hits < share(sung, 0) + 0.25) return null;
  // Так должно быть в разных строках, а не в одной долгой фразе.
  const lines = song.lines.map(({ words }) => sung.filter(({ time }) => time >= words[0]!.start && time <= words.at(-1)!.end)).filter((line) => line.length >= MIN_LINE);
  const agree = lines.filter((line) => share(line, best) > share(line, 0)).length;
  return agree >= 3 && agree >= lines.length * 0.6 ? key + best : null;
}

/** Сравнивает попадания на самых высоких и самых низких нотах с серединой. Судим только по тому, что прозвучало. */
function rangeAdvice(key: number, sung: Compared[]): { key: number | null; tip?: string } {
  if (sung.length < MIN_COMPARED) return { key: null };
  const notes = sung.map(({ wanted }) => wanted).sort((a, b) => a - b), at = (share: number) => notes[Math.floor((notes.length - 1) * share)]!;
  const [low, high] = [at(0.2), at(0.8)], middle = sung.filter(({ wanted }) => wanted > low && wanted < high);
  const top = sung.filter(({ wanted }) => wanted >= high), bottom = sung.filter(({ wanted }) => wanted <= low);
  if (high - low < 3 || [top, middle, bottom].some((part) => part.length < 150)) return { key: null };
  const above = median(offs(top)), below = median(offs(bottom)), usual = rate(middle);
  if (above <= -0.7 && below >= 0.7) return { key: null, tip: "Высокие ноты вы берёте ниже, чем надо, а низкие выше: мелодия выходит площе. Смена тональности тут не поможет, учите самые высокие и самые низкие места отдельно." };
  const hard = (part: Compared[]) => usual >= 0.3 && rate(part) < usual * 0.6 && variety(part) >= 2;
  // Сдвигаем настолько, чтобы трудные ноты попали ближе к тем, где человек уже поёт хорошо.
  const move = (edge: number, way: number) => {
    const wish = Math.max(1, Math.min(MAX_ADVICE, Math.ceil(Math.abs(edge - at(0.5)) / 2))), next = Math.max(-MAX_KEY, Math.min(MAX_KEY, key + way * wish));
    // На краю остаётся слишком маленький шаг: он ничего не даст.
    return Math.abs(next - key) * 2 >= wish && next !== key ? next : null;
  };
  if (above <= -0.7 && hard(top)) return { key: move(high, -1), tip: `Высокие ноты даются труднее: там вы попадаете в ${percent(rate(top))} против ${percent(usual)} в середине.` };
  if (below >= 0.7 && hard(bottom)) return { key: move(low, 1), tip: `Низкие ноты даются труднее: там вы попадаете в ${percent(rate(bottom))} против ${percent(usual)} в середине.` };
  return { key: null };
}

const percent = (share: number) => `${Math.round(share * 100)}%`;

/** Как держатся длинные ноты: ровно ли и не сползают ли к концу. */
function longNotes(song: Song, voice: number, passes: Compared[][]): string[] {
  const slides: number[] = [], wobbles: number[] = [], long = song.voices[voice]!.notes.filter((note) => note.end - note.start >= LONG_NOTE);
  for (const samples of passes) for (const note of long) {
    const inside = offs(samples.filter(({ time }) => time >= note.start && time <= note.end));
    // Мимо ноты совсем - это не дрожание, а другая ошибка.
    if (inside.length < 40 || Math.abs(median([...inside])) > 2) continue;
    const third = Math.floor(inside.length / 3), usual = median([...inside]);
    slides.push(median(inside.slice(-third)) - median(inside.slice(0, third)));
    wobbles.push(median(inside.map((off) => Math.abs(off - usual))));
  }
  if (slides.length < MIN_LONG_NOTES) return [];
  const slide = median(slides), wobble = median(wobbles);
  if (slide <= -0.4) return ["К концу длинных нот голос сползает вниз. Оставляйте воздух на конец фразы."];
  if (slide >= 0.4) return ["К концу длинных нот голос уходит вверх. Держите их спокойнее, без нажима."];
  if (wobble >= 0.5) return ["Длинные ноты плавают. Потяните их отдельно, следя, чтобы линия была ровной."];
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
