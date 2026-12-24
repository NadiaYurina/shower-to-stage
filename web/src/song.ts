export interface Word {
  text: string; start: number; end: number;
  /** Numbers of the voices that sing the word. */
  voices: number[];
}
export interface Note { start: number; end: number; midi: number; sure: boolean }
export interface Voice {
  name: string;
  /** Voice pitch in MIDI semitones for each frame; null - no voice. */
  pitch: (number | null)[];
  /** 1 - pitch from the singer's own track, 0 - from all the vocals, which may include backing vocals. */
  sure: (0 | 1)[];
  notes: Note[];
}
/** Grows together with FORMAT in analyzer/analyze.py when the structure of song.json changes. */
export const SONG_FORMAT = 2;
export interface Song {
  format: number;
  title: string; artist: string; credit: string; language: string; duration: number;
  /** Step between pitch frames and the time of the first frame, seconds. */
  frame: number; firstFrame: number;
  /** Audio file extension: the site has compressed m4a, development has the source flac. */
  audio?: string;
  voices: Voice[];
  lines: { words: Word[] }[];
}

/** We change the key by at most six semitones: the same note exists in the other direction. */
export const MAX_KEY = 6;

const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
export const noteName = (midi: number) => `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;

export const frameAt = (song: Song, time: number) => Math.round((time - song.firstFrame) / song.frame);

/** Average (median) voice pitch over a section, or null if there is no voice there. */
export function pitchBetween(song: Song, voice: Voice, start: number, end: number): number | null {
  const values = voice.pitch
    .slice(Math.max(0, frameAt(song, start)), Math.max(0, frameAt(song, end) + 1))
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  return values.length ? values[values.length >> 1]! : null;
}

/** Range for the vertical scale: without rare outliers and no narrower than an octave. */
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
