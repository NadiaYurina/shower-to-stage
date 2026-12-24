// Song catalog: shared by the site and the development server.
import { readFileSync, statSync } from "node:fs";

/** Voice range in a song without rare outliers: [lowest, middle, highest], MIDI semitones. */
function range({ pitch, sure }) {
  const known = pitch.filter((midi, i) => midi !== null && sure[i]).sort((a, b) => a - b);
  const at = (share) => Math.round(known[Math.floor((known.length - 1) * share)] * 10) / 10;
  // Less than a couple of seconds of singing is not a voice but noise in a backing track.
  return known.length < 120 ? null : [at(0.02), at(0.5), at(0.98)];
}

/** What the catalog shows about a song. */
export const summary = (slug, { title, artist, voices = [] }) => ({ slug, title, artist, voices: voices.map((voice) => ({ name: voice.name, range: range(voice) })) });

const known = new Map();
/** The same from a file. It is large, so it is reread only when it has changed. */
export function describe(slug, file) {
  const { mtimeMs, size } = statSync(file), stamp = `${mtimeMs}:${size}`;
  if (known.get(file)?.stamp !== stamp) {
    known.set(file, { stamp, entry: summary(slug, JSON.parse(readFileSync(file, "utf8"))) });
  }
  return known.get(file).entry;
}
