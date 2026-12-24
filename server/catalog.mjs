// Каталог песен: общий для сайта и для сервера разработки.
import { readFileSync, statSync } from "node:fs";

/** Диапазон голоса в песне без редких выбросов: [самая низкая, средняя, самая высокая], полутоны MIDI. */
function range({ pitch, sure }) {
  const known = pitch.filter((midi, i) => midi !== null && sure[i]).sort((a, b) => a - b);
  const at = (share) => Math.round(known[Math.floor((known.length - 1) * share)] * 10) / 10;
  // Меньше пары секунд пения - это не голос, а мусор в минусовке.
  return known.length < 120 ? null : [at(0.02), at(0.5), at(0.98)];
}

const known = new Map();
/** Что каталог показывает о песне. Файл большой, поэтому перечитывается, только когда изменился. */
export function describe(slug, file) {
  const { mtimeMs, size } = statSync(file), stamp = `${mtimeMs}:${size}`;
  if (known.get(file)?.stamp !== stamp) {
    const { title, artist, voices = [] } = JSON.parse(readFileSync(file, "utf8"));
    known.set(file, { stamp, entry: { slug, title, artist, voices: voices.map((voice) => ({ name: voice.name, range: range(voice) })) } });
  }
  return known.get(file).entry;
}
