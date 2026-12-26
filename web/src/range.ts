import type { Key } from "./i18n.ts";
import { MAX_KEY } from "./song.ts";

export interface SongVoice { name: string; /** The lowest, the middle and the highest note. */ range: [number, number, number] | null }
/** The person's voice, MIDI semitones. */
export interface Profile { low: number; comfort: number; high: number }

/** How long the voice must stay at the edge and beyond it: this way a short squeak does not become the extreme note. */
const EDGE = 0.3;
/** How long the comfortable note must be held steady, and how much it may waver meanwhile. */
const COMFORT_SECONDS = 1.2, WOBBLE = 1.2;
/** Neighboring points of one pitch line: further apart in pitch or time is already another line. */
const JUMP = 1.5, PAUSE = 0.1;
/** One point adds no more than this: a pause inside a line is not singing. Points come about every 10 ms. */
const FRAME = 0.015;
/** An octave error in pitch detection shorter than this does not break the line. */
const STRAY = 0.06;
/** After a breath the voice continues no further than this from what is already found; more is an octave error or a foreign sound. */
const GAP = 5;
/** How long a line must stay near the notes already found to be trusted. */
const ANCHOR = 0.1;
/** Quieter than -50 dB is room noise; 16 times quieter than the usual voice most likely is too. */
const QUIET = 0.003, QUIETER = 0.06;
/** How far one must move from the comfortable note for the edge to count as measured. */
const MIN_DOWN = 2, MIN_UP = 5;

/** Collects the sung notes: first the comfortable one, then the lowest, then the highest. An edge changes only during its own step. */
export class VoiceMeter {
  phase: "comfort" | "down" | "up" = "comfort";
  /** The comfortable note; null until it has been held long enough. */
  comfort: number | null = null;
  private low = 0;
  private high = 0;
  private usual = 0;
  private line: { time: number; midi: number; level: number }[] = [];
  private stray: { time: number; midi: number; level: number }[] = [];
  /** How many seconds the current line spent on each note. */
  private spent = new Map<number, number>();
  /** How many seconds the voice sounded in the current line. */
  private voiced = 0;

  /** Returns true if this is a voice, not noise. */
  add(time: number, midi: number | null, level: number): boolean {
    if (midi === null || level < Math.max(QUIET, this.usual * QUIETER)) return false;
    const point = { time, midi, level }, last = this.line.at(-1);
    if (last && time - last.time <= PAUSE && !this.near(midi)) {
      // A new line must be coherent by itself: random frames near the voice do not start it.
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

  /** A new step measures only what is sung after it. */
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
    // The line comes from the notes already found or starts near them.
    const notes = [...this.spent.keys()].sort((a, b) => a - b);
    const known = notes.filter((n) => n >= this.low - GAP && n <= this.high + GAP).reduce((sum, n) => sum + this.spent.get(n)!, 0);
    if (known < ANCHOR) return;
    if (this.phase === "down") this.low = Math.min(this.low, this.edge(notes) ?? this.low);
    else this.high = Math.max(this.high, this.edge(notes.reverse()) ?? this.high);
  }

  /** The extreme note at and beyond which the voice stayed for EDGE seconds; you can hurry at the edge, but not skip past it. */
  private edge(notes: number[]): number | null {
    let seconds = 0;
    for (const note of notes) if ((seconds += this.spent.get(note)!) >= EDGE) return note;
    return null;
  }

  /** How much of the comfortable note has been sung, from 0 to 1. */
  get progress(): number {
    return this.comfort !== null ? 1 : this.voiced / COMFORT_SECONDS;
  }

  /** The edge of the current step is measured: the voice really moved away from the comfortable note. */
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
  name: Key; about: Key; songs: Key; example: Key;
  /** The usual range for the piano. */
  usual: [number, number];
  /** What to expect from an untrained person: the lower, comfortable and upper notes. */
  low: number; comfort: number; high: number;
}
/** The thresholds are an estimate for an untrained voice, not a teacher's classification: we do not hear the timbre or the transitions between registers. */
export const TYPES: VoiceType[] = [
  { name: "Bass", about: "The lowest male voice, thick and dark. It is rare.", songs: "Low melodies usually suit it, and songs by other singers often have to be moved down.", example: "Feodor Chaliapin", usual: [40, 64], low: 39, comfort: 45, high: 62 },
  { name: "Baritone", about: "The middle male voice and the most common one: full at the bottom and bright in the middle.", songs: "Melodies in the middle of the male range usually suit it, and high choruses are easier in a lower key.", example: "Frank Sinatra", usual: [43, 67], low: 43, comfort: 48, high: 65 },
  { name: "Tenor", about: "A high male voice, light and ringing.", songs: "High choruses usually suit it, while low verses may sound quiet.", example: "Thom Yorke of Radiohead", usual: [48, 72], low: 47, comfort: 52, high: 69 },
  { name: "Contralto", about: "The lowest female voice, warm and thick. It is rare.", songs: "Low female parts and high male parts usually suit it.", example: "Annie Lennox", usual: [53, 77], low: 51, comfort: 55, high: 74 },
  { name: "Mezzo-soprano", about: "The middle female voice: warm at the bottom and strong in the middle.", songs: "The middle of the female range usually suits it, and the highest choruses are easier in a lower key.", example: "Frida of ABBA", usual: [57, 81], low: 54, comfort: 57, high: 77 },
  { name: "Soprano", about: "A high female voice, light and ringing.", songs: "High melodies usually suit it, and low verses are easier in a higher key.", example: "Agnetha Fältskog of ABBA", usual: [60, 84], low: 57, comfort: 60, high: 81 },
];

/** The nearest type, and its neighbor if the voice is almost in the middle. The top weighs little: many people go into falsetto there. */
export function classify({ low, comfort, high }: Profile): { type: VoiceType; near: VoiceType | null } {
  const far = (type: VoiceType) => Math.abs(low - type.low) + 0.7 * Math.abs(comfort - type.comfort) + 0.3 * Math.min(8, Math.abs(high - type.high));
  const [best, second] = [...TYPES].sort((a, b) => far(a) - far(b));
  return { type: best!, near: far(second!) - far(best!) < 1.5 ? second! : null };
}

export interface Match { voice: number; key: number; /** How many octaves above or below the singer the person sings. */ octave: number }

/** How to sing the song with this voice; null - there is no comfortable key. */
export function match(voices: SongVoice[], { low, comfort, high }: Profile): Match | null {
  let best: { cost: number; match: Match } | null = null;
  voices.forEach(({ range }, voice) => {
    if (!range) return;
    for (let key = -MAX_KEY; key <= MAX_KEY; key++) for (const octave of [0, -1, 1]) {
      const [bottom, usual, top] = range.map((midi) => midi + key + 12 * octave) as [number, number, number];
      // The person reached the extreme notes once, a whole song cannot be sung on them. The middle of the song must lie near the comfortable note.
      const strain = Math.max(0, low + 0.5 - bottom) + Math.max(0, top - (high - 1.5)) + Math.max(0, usual - (comfort + 9)) + Math.max(0, comfort - 3 - usual);
      if (strain > 0.5) continue;
      const cost = strain + Math.abs(key) + (octave ? 1.5 : 0);
      if (!best || cost < best.cost) best = { cost, match: { voice, key, octave } };
    }
  });
  return (best as { match: Match } | null)?.match ?? null;
}
