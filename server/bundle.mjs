// A prepared song in one file: an uncompressed zip with song.json, vocals.m4a and instrumental.m4a. The format is described in docs/song-format.md.
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { crc32 } from "node:zlib";

export const SONG_FORMAT = 2, SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const FILES = ["song.json", "vocals.m4a", "instrumental.m4a"];
const MAX_JSON = 20 * 1024 * 1024, MAX_SECONDS = 3600;

/** The file is not acceptable; the text is shown to the person. */
export class BundleError extends Error {}
const need = (ok, text) => { if (!ok) throw new BundleError(text); };

async function read(file, start, length) {
  const buffer = Buffer.alloc(length), { bytesRead } = await file.read(buffer, 0, length, start);
  need(bytesRead === length, "The file is cut short, build it again");
  return buffer;
}

/** The zip directory: only our names and only uncompressed, so unpacking never takes more space than the file itself. */
async function entries(file) {
  const { size } = await file.stat(), tailSize = Math.min(size, 65_557);
  need(size >= 22, "This is not a song file");
  const tail = await read(file, size - tailSize, tailSize), end = tail.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  need(end >= 0 && end + 22 <= tail.length, "This is not a song file");
  const count = tail.readUInt16LE(end + 10), listSize = tail.readUInt32LE(end + 12), listStart = tail.readUInt32LE(end + 16);
  need(count === FILES.length && listStart + listSize <= size && listSize < 4096, "A song file must contain song.json, vocals.m4a and instrumental.m4a");
  const list = await read(file, listStart, listSize), found = new Map();
  for (let at = 0; found.size < count;) {
    need(at + 46 <= list.length && list.readUInt32LE(at) === 0x02014b50, "The file directory is damaged");
    const [flags, method] = [list.readUInt16LE(at + 8), list.readUInt16LE(at + 10)];
    const [crc, packed, plain] = [16, 20, 24].map((shift) => list.readUInt32LE(at + shift));
    const [nameSize, extraSize, noteSize] = [28, 30, 32].map((shift) => list.readUInt16LE(at + shift)), header = list.readUInt32LE(at + 42);
    const name = list.toString("utf8", at + 46, at + 46 + nameSize);
    need(FILES.includes(name) && !found.has(name), `Unexpected file inside: ${name.slice(0, 80)}`);
    need(method === 0 && packed === plain && !(flags & 1), "A song file must not be compressed: build it with pack.py");
    const local = await read(file, header, 30);
    need(local.readUInt32LE(0) === 0x04034b50, "The song file is damaged");
    const start = header + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
    need(plain > 0 && start + plain <= size, "The song file is cut short");
    need([...found.values()].every((other) => start >= other.start + other.size || start + plain <= other.start), "The file directory is damaged");
    found.set(name, { start, size: plain, crc });
    at += 46 + nameSize + extraSize + noteSize;
  }
  return found;
}

/** Walks the top-level boxes of an m4a: a track cut short during preparation must not replace a good one. */
async function checkAudio(file, name, { start, size }) {
  const boxes = [];
  for (let at = 0; at < size;) {
    need(at + 8 <= size && boxes.length < 1000, `${name} is cut short`);
    const head = await read(file, start + at, Math.min(16, size - at)), short = head.readUInt32BE(0);
    const length = short === 1 && head.length === 16 ? Number(head.readBigUInt64BE(8)) : short === 0 ? size - at : short;
    need(length >= 8 && at + length <= size, `${name} is cut short`);
    boxes.push(head.toString("latin1", 4, 8));
    at += length;
  }
  need(boxes[0] === "ftyp" && boxes.includes("moov") && boxes.includes("mdat"), `${name} is not m4a`);
}

const isTime = (value) => Number.isFinite(value) && value >= 0 && value <= MAX_SECONDS;
const isText = (value, max, min = 0) => typeof value === "string" && value.length <= max && value.trim().length >= min;

/** Checks everything the page relies on: a broken song must not break it for everyone. */
export function checkSong(song) {
  need(song && typeof song === "object", "song.json is empty");
  need(song.format === SONG_FORMAT, `The song was prepared by another version: format ${SONG_FORMAT} is needed, the file has ${String(song.format).slice(0, 20)}`);
  need(isText(song.slug, 120, 1) && SLUG.test(song.slug), "song.json has no valid slug");
  need(isText(song.title, 200, 1) && isText(song.artist, 200) && isText(song.credit, 1000) && isText(song.language, 20), "song.json has no title, artist, credit or language");
  need(song.audio === "m4a", "The audio must be m4a");
  need(isTime(song.duration) && song.duration > 0 && isTime(song.firstFrame) && song.frame >= 0.002 && song.frame <= 0.1, "song.json has wrong times");
  need(Array.isArray(song.voices) && song.voices.length >= 1 && song.voices.length <= 4, "A song must have one to four voices");
  const frames = song.voices[0]?.pitch?.length;
  need(frames > 0 && frames <= MAX_SECONDS / 0.002 && Math.abs(song.firstFrame + frames * song.frame - song.duration) < 5, "The pitch line does not match the song length");
  for (const voice of song.voices) {
    need(isText(voice?.name, 200) && Array.isArray(voice.pitch) && Array.isArray(voice.sure) && voice.pitch.length === frames && voice.sure.length === frames, "The pitch line is incomplete");
    need(voice.pitch.every((midi) => midi === null || (Number.isFinite(midi) && midi >= 0 && midi <= 127)) && voice.sure.every((sure) => sure === 0 || sure === 1), "The pitch line has wrong notes");
    need(Array.isArray(voice.notes) && voice.notes.length <= 20_000 && voice.notes.every((note) => note && isTime(note.start) && isTime(note.end) && note.end >= note.start && Number.isFinite(note.midi) && note.midi >= 0 && note.midi <= 127 && typeof note.sure === "boolean"), "The song has wrong notes");
  }
  need(Array.isArray(song.lines) && song.lines.length <= 5000, "The lyrics are malformed");
  for (const line of song.lines) {
    need(Array.isArray(line?.words) && line.words.length > 0 && line.words.length <= 500, "The song has an empty line");
    need(line.words.every((word) => word && isText(word.text, 200) && isTime(word.start) && isTime(word.end) && word.end >= word.start && Array.isArray(word.voices) && word.voices.every((n) => Number.isInteger(n) && n >= 0 && n < song.voices.length)), "The lyrics are malformed");
  }
  return song;
}

/** Unpacks a song file into the folder `to` and returns the parsed song.json. */
export async function unpack(path, to) {
  const file = await open(path);
  try {
    const found = await entries(file), json = found.get("song.json");
    need(json.size <= MAX_JSON, "song.json is too large");
    const text = await read(file, json.start, json.size);
    let song;
    try { song = JSON.parse(text.toString("utf8")); } catch { throw new BundleError("song.json cannot be read"); }
    checkSong(song);
    await mkdir(to, { recursive: true });
    for (const [name, { start, size, crc }] of found) {
      if (name.endsWith(".m4a")) await checkAudio(file, name, { start, size });
      let sum = 0;
      await pipeline(createReadStream(path, { start, end: start + size - 1 }), async function* (parts) { for await (const part of parts) { sum = crc32(part, sum); yield part; } }, createWriteStream(join(to, name)));
      need(sum === crc, `${name} is damaged, build the song file again`);
    }
    return song;
  } finally {
    await file.close();
  }
}
