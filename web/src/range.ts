import { MAX_KEY, noteName } from "./song.ts";

export interface SongVoice { name: string; /** Самая низкая, средняя и самая высокая нота. */ range: [number, number, number] | null }
/** Голос человека, полутоны MIDI. */
export interface Profile { low: number; comfort: number; high: number }

/** Столько голос должен пробыть у края и дальше него: так короткий писк не станет крайней нотой. */
const EDGE = 0.3;
/** Столько надо ровно тянуть удобную ноту и насколько она при этом может гулять. */
const COMFORT_SECONDS = 1.2, WOBBLE = 1.2;
/** Соседние точки одной линии голоса: дальше по высоте или времени - уже другая линия. */
const JUMP = 1.5, PAUSE = 0.1;
/** Больше этого одна точка не добавляет: пауза внутри линии - не пение. Точки идут примерно через 10 мс. */
const FRAME = 0.015;
/** Ошибка определения высоты на октаву короче этого линию не рвёт. */
const STRAY = 0.06;
/** После вдоха голос продолжает не дальше этого от уже найденного; больше - ошибка на октаву или чужой звук. */
const GAP = 5;
/** Столько линия должна пробыть рядом с уже найденными нотами, чтобы ей верить. */
const ANCHOR = 0.1;
/** Тише -50 дБ - шум комнаты; тише обычного голоса в 16 раз - скорее всего тоже. */
const QUIET = 0.003, QUIETER = 0.06;
/** Насколько надо уйти от удобной ноты, чтобы край считался измеренным. */
const MIN_DOWN = 2, MIN_UP = 5;

/** Собирает спетые ноты: сначала удобную, потом самую низкую, потом самую высокую. Край меняется только на своём шаге. */
export class VoiceMeter {
  phase: "comfort" | "down" | "up" = "comfort";
  /** Удобная нота; null, пока её тянули слишком мало. */
  comfort: number | null = null;
  private low = 0;
  private high = 0;
  private usual = 0;
  private line: { time: number; midi: number; level: number }[] = [];
  private stray: { time: number; midi: number; level: number }[] = [];
  /** Сколько секунд текущая линия провела на каждой ноте. */
  private spent = new Map<number, number>();
  /** Сколько секунд в текущей линии голос звучал. */
  private voiced = 0;

  /** Возвращает true, если это голос, а не шум. */
  add(time: number, midi: number | null, level: number): boolean {
    if (midi === null || level < Math.max(QUIET, this.usual * QUIETER)) return false;
    const point = { time, midi, level }, last = this.line.at(-1);
    if (last && time - last.time <= PAUSE && !this.near(midi)) {
      // Новая линия должна быть связной сама: случайные кадры рядом с голосом её не начинают.
      const before = this.stray.at(-1);
      if (before && Math.abs(midi - before.midi) > JUMP) this.stray = [];
      this.stray.push(point);
      if (time - this.stray[0]!.time < STRAY) return true;
      const fresh = this.stray;
      this.restart();
      for (const old of fresh) this.follow(old);
      return true;
    }
    if (last && time - last.time > PAUSE) this.restart();
    this.stray = [];
    this.follow(point);
    return true;
  }

  /** Новый шаг меряет только то, что спето после него. */
  next(phase: "down" | "up"): void {
    this.phase = phase;
    this.restart();
  }

  private restart(): void {
    this.line = [];
    this.stray = [];
    this.spent.clear();
    this.voiced = 0;
  }

  private near(midi: number): boolean {
    if (this.phase === "comfort") return Math.abs(midi - middle(this.line.map((point) => point.midi))) <= WOBBLE;
    return Math.abs(midi - this.line.at(-1)!.midi) <= JUMP;
  }

  private follow(point: { time: number; midi: number; level: number }): void {
    const last = this.line.at(-1), note = Math.round(point.midi), seconds = last ? Math.min(FRAME, point.time - last.time) : 0;
    this.voiced += seconds;
    this.line.push(point);
    if (this.phase === "comfort") {
      if (this.comfort !== null || this.voiced < COMFORT_SECONDS) return;
      this.comfort = this.low = this.high = Math.round(middle(this.line.map(({ midi }) => midi)));
      this.usual = middle(this.line.map(({ level }) => level));
      return;
    }
    this.spent.set(note, (this.spent.get(note) ?? 0) + seconds);
    // Линия идёт от уже найденных нот или начинается рядом с ними.
    const notes = [...this.spent.keys()].sort((a, b) => a - b);
    const known = notes.filter((n) => n >= this.low - GAP && n <= this.high + GAP).reduce((sum, n) => sum + this.spent.get(n)!, 0);
    if (known < ANCHOR) return;
    if (this.phase === "down") this.low = Math.min(this.low, this.edge(notes) ?? this.low);
    else this.high = Math.max(this.high, this.edge(notes.reverse()) ?? this.high);
  }

  /** Крайняя нота, на которой и дальше которой голос пробыл EDGE секунд; спешить у края можно, проскочить нельзя. */
  private edge(notes: number[]): number | null {
    let seconds = 0;
    for (const note of notes) if ((seconds += this.spent.get(note)!) >= EDGE) return note;
    return null;
  }

  /** Сколько удобной ноты уже спето, от 0 до 1. */
  get progress(): number {
    return this.comfort !== null ? 1 : this.voiced / COMFORT_SECONDS;
  }

  /** Край текущего шага измерен: голос действительно ушёл от удобной ноты. */
  get measured(): boolean {
    if (this.comfort === null || this.phase === "comfort") return false;
    return this.phase === "down" ? this.comfort - this.low >= MIN_DOWN : this.high - this.comfort >= MIN_UP;
  }

  get profile(): Profile | null {
    return this.comfort === null ? null : { low: this.low, comfort: this.comfort, high: this.high };
  }
}

const middle = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1]!;

export interface VoiceType {
  name: string; about: string; songs: string; example: string;
  /** Обычный диапазон для пианино. */
  usual: [number, number];
  /** Чего ждать от человека без подготовки: нижняя, удобная и верхняя ноты. */
  low: number; comfort: number; high: number;
}
/** Пороги - прикидка для голоса без подготовки, а не классификация преподавателя: тембр и переходы между регистрами мы не слышим. */
export const TYPES: VoiceType[] = [
  { name: "Бас", about: "Самый низкий мужской голос, густой и тёмный. Встречается редко.", songs: "Обычно удобны низкие мелодии, а песни других певцов чаще приходится опускать.", example: "Фёдора Шаляпина", usual: [40, 64], low: 39, comfort: 45, high: 62 },
  { name: "Баритон", about: "Средний мужской голос, самый частый у мужчин: плотный внизу и яркий в середине.", songs: "Обычно удобны мелодии в середине мужского диапазона, а высокие припевы легче тональностью ниже.", example: "Иосифа Кобзона", usual: [43, 67], low: 43, comfort: 48, high: 65 },
  { name: "Тенор", about: "Высокий мужской голос, светлый и звонкий.", songs: "Обычно удобны высокие припевы, а низкие куплеты могут звучать тихо.", example: "Тома Йорка из Radiohead", usual: [48, 72], low: 47, comfort: 52, high: 69 },
  { name: "Контральто", about: "Самый низкий женский голос, тёплый и густой. Встречается редко.", songs: "Обычно удобны низкие женские партии и высокие мужские.", example: "Энни Леннокс", usual: [53, 77], low: 51, comfort: 55, high: 74 },
  { name: "Меццо-сопрано", about: "Средний женский голос: тёплый внизу и сильный в середине.", songs: "Обычно удобна середина женского диапазона, а самые высокие припевы легче тональностью ниже.", example: "Фриду из ABBA", usual: [57, 81], low: 54, comfort: 57, high: 77 },
  { name: "Сопрано", about: "Высокий женский голос, лёгкий и звонкий.", songs: "Обычно удобны высокие мелодии, а низкие куплеты легче тональностью выше.", example: "Агнету Фельтског из ABBA", usual: [60, 84], low: 57, comfort: 60, high: 81 },
];

/** Ближайший тип и сосед, если голос почти посередине. Верх весит мало: там многие уходят в фальцет. */
export function classify({ low, comfort, high }: Profile): { type: VoiceType; near: VoiceType | null } {
  const far = (type: VoiceType) => Math.abs(low - type.low) + 0.7 * Math.abs(comfort - type.comfort) + 0.3 * Math.min(8, Math.abs(high - type.high));
  const [best, second] = [...TYPES].sort((a, b) => far(a) - far(b));
  return { type: best!, near: far(second!) - far(best!) < 1.5 ? second! : null };
}

export interface Match { voice: number; key: number; /** На сколько октав человек поёт выше или ниже певца. */ octave: number }

/** Как спеть песню этим голосом; null - удобной тональности нет. */
export function match(voices: SongVoice[], { low, comfort, high }: Profile): Match | null {
  let best: { cost: number; match: Match } | null = null;
  voices.forEach(({ range }, voice) => {
    if (!range) return;
    for (let key = -MAX_KEY; key <= MAX_KEY; key++) for (const octave of [0, -1, 1]) {
      const [bottom, usual, top] = range.map((midi) => midi + key + 12 * octave) as [number, number, number];
      // До крайних нот человек дотянулся один раз, на них всю песню не споёшь. Середина песни должна лежать рядом с удобной нотой.
      const strain = Math.max(0, low + 0.5 - bottom) + Math.max(0, top - (high - 1.5)) + Math.max(0, usual - (comfort + 9)) + Math.max(0, comfort - 3 - usual);
      if (strain > 0.5) continue;
      const cost = strain + Math.abs(key) + (octave ? 1.5 : 0);
      if (!best || cost < best.cost) best = { cost, match: { voice, key, octave } };
    }
  });
  return (best as { match: Match } | null)?.match ?? null;
}

const NAMES = ["до", "до-диез", "ре", "ре-диез", "ми", "фа", "фа-диез", "соль", "соль-диез", "ля", "ля-диез", "си"];
const OCTAVES = ["контроктавы", "большой октавы", "малой октавы", "первой октавы", "второй октавы", "третьей октавы"];
/** «ля малой октавы (A3)». */
export const noteWords = (midi: number) => `${NAMES[midi % 12]} ${OCTAVES[Math.floor(midi / 12) - 2] ?? ""} (${noteName(midi)})`;
