// The live pitch detector on real singing, compared with the line built by the analyzer.
// node tests/pitch.mjs   (needs analyzed songs in data/songs and ffmpeg)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { PitchTracker } from "../src/pitch.ts";
import { DUET } from "./open-song.mjs";

const RATE = 48000, BLOCK = 512, songs = new URL("../../data/songs/", import.meta.url).pathname;
const cases = [["code-monkey", "lead", 0], [DUET, "male", 0], [DUET, "female", 1]];
const at = (sorted, q) => sorted[Math.floor(sorted.length * q)];
let failed = false;
for (const [slug, stem, n] of cases) {
  if (!existsSync(`${songs}${slug}/${stem}.flac`)) continue;
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", `${songs}${slug}/${stem}.flac`, "-ac", "1", "-ar", RATE, "-f", "f32le", "-"], { maxBuffer: 1 << 28 });
  const audio = new Float32Array(raw.buffer, raw.byteOffset, raw.length >> 2);
  const song = JSON.parse(readFileSync(`${songs}${slug}/song.json`, "utf8")), { pitch, sure } = song.voices[n];
  const tracker = new PitchTracker(RATE), errors = [];
  let sung = 0, heard = 0, octave = 0, extra = 0;
  const started = performance.now();
  for (let i = 0; i + BLOCK <= audio.length; i += BLOCK) {
    const point = tracker.push(audio.slice(i, i + BLOCK), i);
    if (!point) continue;
    const frame = Math.round((point.time - song.firstFrame) / song.frame), target = pitch[frame];
    if (target == null || !sure[frame]) { if (point.midi !== null && target == null) extra++; continue; }
    sung++;
    if (point.midi === null) continue;
    heard++;
    const off = Math.abs(point.midi - target);
    errors.push(off);
    if (Math.abs(off - 12) < 1.5) octave++;
  }
  const spent = performance.now() - started;
  errors.sort((a, b) => a - b);
  const near = errors.filter((e) => e <= 1).length / errors.length;
  console.log(`${song.voices[n].name}: heard ${(100 * heard / sung).toFixed(0)}% of the singing, within a semitone ${(100 * near).toFixed(1)}%, median ${(100 * at(errors, 0.5)).toFixed(0)} cents, p95 ${(100 * at(errors, 0.95)).toFixed(0)}, octave errors ${(100 * octave / heard).toFixed(2)}%, extra ${(extra * BLOCK / RATE).toFixed(0)} s, computing ${(100 * spent / (audio.length / RATE * 1000)).toFixed(1)}% of real time`);
  if (near < 0.9 || heard / sung < 0.85) failed = true;
}
process.exit(failed ? 1 : 0);
