// Готовая песня одним файлом: zip без сжатия, внутри song.json, vocals.m4a и instrumental.m4a. Формат описан в docs/song-format.md.
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { crc32 } from "node:zlib";

export const SONG_FORMAT = 2, SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const FILES = ["song.json", "vocals.m4a", "instrumental.m4a"];
const MAX_JSON = 20 * 1024 * 1024, MAX_SECONDS = 3600;

/** Файл не подошёл; текст показываем человеку. */
export class BundleError extends Error {}
const need = (ok, text) => { if (!ok) throw new BundleError(text); };

async function read(file, start, length) {
  const buffer = Buffer.alloc(length), { bytesRead } = await file.read(buffer, 0, length, start);
  need(bytesRead === length, "Файл оборван, соберите его ещё раз");
  return buffer;
}

/** Оглавление zip: только наши имена и только без сжатия, поэтому распаковка не бывает больше самого файла. */
async function entries(file) {
  const { size } = await file.stat(), tailSize = Math.min(size, 65_557);
  need(size >= 22, "Это не файл песни");
  const tail = await read(file, size - tailSize, tailSize), end = tail.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  need(end >= 0 && end + 22 <= tail.length, "Это не файл песни");
  const count = tail.readUInt16LE(end + 10), listSize = tail.readUInt32LE(end + 12), listStart = tail.readUInt32LE(end + 16);
  need(count === FILES.length && listStart + listSize <= size && listSize < 4096, "В файле песни должны быть song.json, vocals.m4a и instrumental.m4a");
  const list = await read(file, listStart, listSize), found = new Map();
  for (let at = 0; found.size < count;) {
    need(at + 46 <= list.length && list.readUInt32LE(at) === 0x02014b50, "Оглавление файла повреждено");
    const [flags, method] = [list.readUInt16LE(at + 8), list.readUInt16LE(at + 10)];
    const [crc, packed, plain] = [16, 20, 24].map((shift) => list.readUInt32LE(at + shift));
    const [nameSize, extraSize, noteSize] = [28, 30, 32].map((shift) => list.readUInt16LE(at + shift)), header = list.readUInt32LE(at + 42);
    const name = list.toString("utf8", at + 46, at + 46 + nameSize);
    need(FILES.includes(name) && !found.has(name), `Лишний файл внутри: ${name.slice(0, 80)}`);
    need(method === 0 && packed === plain && !(flags & 1), "Файл песни должен быть без сжатия: соберите его скриптом pack.py");
    const local = await read(file, header, 30);
    need(local.readUInt32LE(0) === 0x04034b50, "Файл песни повреждён");
    const start = header + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
    need(plain > 0 && start + plain <= size, "Файл песни оборван");
    found.set(name, { start, size: plain, crc });
    at += 46 + nameSize + extraSize + noteSize;
  }
  return found;
}

const isTime = (value) => Number.isFinite(value) && value >= 0 && value <= MAX_SECONDS;
const isText = (value, max, min = 0) => typeof value === "string" && value.length <= max && value.trim().length >= min;

/** Проверяет всё, на что рассчитывает страница: кривая песня не должна ломать её всем. */
export function checkSong(song) {
  need(song && typeof song === "object", "song.json пустой");
  need(song.format === SONG_FORMAT, `Песня подготовлена другой версией: нужен формат ${SONG_FORMAT}, а в файле ${String(song.format).slice(0, 20)}`);
  need(isText(song.slug, 120, 1) && SLUG.test(song.slug), "В song.json нет правильного slug");
  need(isText(song.title, 200, 1) && isText(song.artist, 200) && isText(song.credit, 1000) && isText(song.language, 20), "В song.json нет названия, артиста, источника или языка");
  need(song.audio === "m4a", "Звук должен быть в m4a");
  need(isTime(song.duration) && song.duration > 0 && isTime(song.firstFrame) && song.frame >= 0.002 && song.frame <= 0.1, "В song.json неверное время");
  need(Array.isArray(song.voices) && song.voices.length >= 1 && song.voices.length <= 4, "В песне должно быть от одного до четырёх голосов");
  const frames = song.voices[0]?.pitch?.length;
  need(frames > 0 && frames <= MAX_SECONDS / 0.002 && Math.abs(song.firstFrame + frames * song.frame - song.duration) < 5, "Линия голоса не совпадает с длиной песни");
  for (const voice of song.voices) {
    need(isText(voice?.name, 200) && Array.isArray(voice.pitch) && Array.isArray(voice.sure) && voice.pitch.length === frames && voice.sure.length === frames, "Линия голоса неполная");
    need(voice.pitch.every((midi) => midi === null || (Number.isFinite(midi) && midi >= 0 && midi <= 127)) && voice.sure.every((sure) => sure === 0 || sure === 1), "В линии голоса неверные ноты");
    need(Array.isArray(voice.notes) && voice.notes.length <= 20_000 && voice.notes.every((note) => note && isTime(note.start) && isTime(note.end) && note.end >= note.start && Number.isFinite(note.midi) && note.midi >= 0 && note.midi <= 127 && typeof note.sure === "boolean"), "В песне неверные ноты");
  }
  need(Array.isArray(song.lines) && song.lines.length <= 5000, "Слова записаны неверно");
  for (const line of song.lines) {
    need(Array.isArray(line?.words) && line.words.length > 0 && line.words.length <= 500, "В песне есть пустая строка");
    need(line.words.every((word) => word && isText(word.text, 200) && isTime(word.start) && isTime(word.end) && word.end >= word.start && Array.isArray(word.voices) && word.voices.every((n) => Number.isInteger(n) && n >= 0 && n < song.voices.length)), "Слова записаны неверно");
  }
  return song;
}

/** Раскладывает файл песни в папку to и возвращает разобранный song.json. */
export async function unpack(path, to) {
  const file = await open(path);
  try {
    const found = await entries(file), json = found.get("song.json");
    need(json.size <= MAX_JSON, "song.json слишком большой");
    const text = await read(file, json.start, json.size);
    let song;
    try { song = JSON.parse(text.toString("utf8")); } catch { throw new BundleError("song.json не читается"); }
    checkSong(song);
    await mkdir(to, { recursive: true });
    for (const [name, { start, size, crc }] of found) {
      if (name.endsWith(".m4a")) need(size > 12 && (await read(file, start + 4, 4)).toString("latin1") === "ftyp", `${name} - не m4a`);
      let sum = 0;
      await pipeline(createReadStream(path, { start, end: start + size - 1 }), async function* (parts) { for await (const part of parts) { sum = crc32(part, sum); yield part; } }, createWriteStream(join(to, name)));
      need(sum === crc, `${name} повреждён, соберите файл песни ещё раз`);
    }
    return song;
  } finally {
    await file.close();
  }
}
