export interface Word {
  text: string; start: number; end: number;
  /** Номера голосов, которые поют слово. */
  voices: number[];
}
export interface Note { start: number; end: number; midi: number; sure: boolean }
export interface Voice {
  name: string;
  /** Высота голоса в полутонах MIDI на каждый кадр; null - голоса нет. */
  pitch: (number | null)[];
  /** 1 - высота по дорожке самого певца, 0 - по всему вокалу, там может быть бэк-вокал. */
  sure: (0 | 1)[];
  notes: Note[];
}
/** Растёт вместе с FORMAT в analyzer/analyze.py, когда меняется устройство song.json. */
export const SONG_FORMAT = 2;
export interface Song {
  format: number;
  title: string; artist: string; credit: string; language: string; duration: number;
  /** Шаг между кадрами pitch и время первого кадра, секунды. */
  frame: number; firstFrame: number;
  /** Расширение звука: на сайте лежат сжатые m4a, при разработке исходные flac. */
  audio?: string;
  voices: Voice[];
  lines: { words: Word[] }[];
}

/** Тональность меняем не дальше шести полутонов: та же нота есть в другую сторону. */
export const MAX_KEY = 6;

const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
export const noteName = (midi: number) => `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;

export const frameAt = (song: Song, time: number) => Math.round((time - song.firstFrame) / song.frame);

/** Средняя (медианная) высота голоса на отрезке или null, если голоса там нет. */
export function pitchBetween(song: Song, voice: Voice, start: number, end: number): number | null {
  const values = voice.pitch
    .slice(Math.max(0, frameAt(song, start)), Math.max(0, frameAt(song, end) + 1))
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  return values.length ? values[values.length >> 1]! : null;
}

/** Диапазон для вертикальной шкалы: без редких выбросов и не уже октавы. */
export function pitchRange(song: Song): [number, number] {
  const values = song.voices.flatMap((voice) => voice.pitch).filter((v): v is number => v !== null).sort((a, b) => a - b);
  if (!values.length) return [48, 72];
  let low = values[Math.floor(values.length * 0.01)]! - 2;
  let high = values[Math.floor(values.length * 0.99)]! + 3;
  if (high - low < 12) {
    const middle = (high + low) / 2;
    [low, high] = [middle - 6, middle + 6];
  }
  return [low, high];
}
