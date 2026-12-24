// Recording: we sing with the singer's voice at a known delay and seek in the middle; in the file the voice must line up with the music.
// node tests/record.mjs [webkit|chromium] [key]   (needs npm run dev -- --port 5178 and ffmpeg)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import * as playwright from "playwright";
import { fakeMic } from "./fake-mic.mjs";
import { catalogReady, openSong } from "./open-song.mjs";
const engine = process.argv[2] ?? "webkit", key = Number(process.argv[3] ?? 0), DELAY = 180, RATE = 48000;
const browser = await playwright[engine].launch(), page = await browser.newPage({ viewport: { width: 1400, height: 800 } }), results = [];
const check = (name, ok, details = "") => { results.push(ok); console.log(ok ? "OK  " : "FAIL", name, details); };
page.on("pageerror", (e) => check("page error", false, e.message));
await page.addInitScript(fakeMic, DELAY);
// The microphone hears the speakers too: the page must measure the delay itself and remove the music.
await page.addInitScript(() => { window.speakers = true; });
await page.goto(process.env.PAGE ?? "http://localhost:5178/");
await catalogReady(page);
await openSong(page, "code-monkey");
await page.waitForFunction(() => title.textContent === "Code Monkey" && !document.getElementById("play").disabled);
for (let i = 0; i < Math.abs(key); i++) await page.click(key > 0 ? "#key-up" : "#key-down", { delay: 100 });
await page.click("#mic", { delay: 100 });
await page.waitForFunction(() => mic.textContent === "Stop singing");
const length = 190.6, jump = async (t) => { const box = await page.locator("#overview").boundingBox(); await page.mouse.click(box.x + (box.width * t) / length, box.y + box.height / 2); };
await jump(20);
await page.click("#record", { delay: 100 });
await page.waitForTimeout(12000);
await jump(60);
await page.waitForTimeout(4000);
const measured = await page.inputValue("#delay");
await page.click("#record", { delay: 100 });
check("the recording stopped mid-song together with the song", (await page.textContent("#play")) === "Play" && (await page.textContent("#record")) === "Record");
await page.waitForSelector("#takes article");
check("one recording appeared", (await page.locator("#takes article").count()) === 1, await page.textContent("#takes strong"));
const save = async (label) => {
  const [download] = await Promise.all([page.waitForEvent("download"), page.click(`#takes button:text("${label}")`)]);
  const file = readFileSync(await download.path()), channels = file.readUInt16LE(22), all = new Int16Array(file.buffer.slice(file.byteOffset + 44, file.byteOffset + file.length));
  return { name: download.suggestedFilename(), channels, sound: Float32Array.from({ length: all.length / channels }, (_, i) => all[i * channels] / 32767) };
};
const mix = await save("Download with music"), solo = await save("Download voice");
await page.locator("#takes audio").evaluate((a) => new Promise((done) => (a.readyState ? done() : a.addEventListener("loadedmetadata", done))));
const heard = await page.locator("#takes audio").evaluate((a) => a.duration);
check("the recording can be played on the page", Math.abs(heard - mix.sound.length / RATE) < 0.05, heard.toFixed(2));
await page.click(".listen", { delay: 100 });
await page.waitForTimeout(700);
const listening = await page.locator("#takes audio").evaluate((a) => [a.paused, a.currentTime]);
check("“Listen” plays the recording", !listening[0] && listening[1] > 0.2 && (await page.textContent(".listen")) === "Stop", listening[1].toFixed(2));
await page.click('#takes button:text("Delete")', { delay: 100 });
check("the recording is deleted", (await page.locator("#takes article").count()) === 0);
// “Stop singing” right during a recording: the end of the voice must not be lost.
await jump(20);
await page.click("#record", { delay: 100 });
await page.waitForTimeout(3000);
await page.click("#mic", { delay: 100 });
await page.waitForSelector("#takes article");
const last = (await save("Download voice")).sound;
let silent = 0;
while (silent < last.length && !last[last.length - 1 - silent]) silent++;
check("“Stop singing” does not cut off the end of the voice", silent < 0.02 * RATE && last.length > 2 * RATE, `empty at the end ${Math.round(silent / 48)} ms of ${(last.length / RATE).toFixed(1)} s`);
check("the microphone turned off", (await page.textContent("#mic")) === "Sing");
await browser.close();
check("files", mix.channels === 2 && solo.channels === 1 && mix.sound.length === solo.sound.length, `${mix.name} | ${solo.name} | ${(mix.sound.length / RATE).toFixed(2)} s`);

// In another key the waves are different; key.mjs checks that the timing does not drift then.
if (!key) {
  const RATE8 = 8000, thin = (sound) => Float32Array.from({ length: Math.floor(sound.length / 6) }, (_, i) => { let sum = 0; for (let k = 0; k < 6; k++) sum += sound[i * 6 + k]; return sum / 6; });
  const load = (stem) => { const raw = execFileSync("ffmpeg", ["-v", "error", "-i", new URL(`../../data/songs/code-monkey/${stem}.flac`, import.meta.url).pathname, "-ac", "1", "-ar", RATE, "-f", "f32le", "-"], { maxBuffer: 1 << 28 }); return thin(new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length))); };
  /** Where a piece of the recording lies in the song, by matching waves, seconds. */
  const place = (sound, from, song, near) => {
    const part = sound.subarray(from * RATE8, (from + 1.5) * RATE8);
    let best = [0, 0], own = Math.hypot(...part);
    for (let start = Math.round((near - 1) * RATE8); start < (near + 1) * RATE8; start++) {
      let xy = 0, yy = 0;
      for (let i = 0; i < part.length; i++) { xy += part[i] * song[start + i]; yy += song[start + i] ** 2; }
      const c = xy / own / Math.sqrt(yy);
      if (c > best[0]) best = [c, start / RATE8];
    }
    return best;
  };
  const vocals = load("vocals"), music = load("instrumental"), voice = thin(solo.sound), both = thin(mix.sound);
  for (const [name, from, near] of [["before the seek", 9, 29], ["after the seek", mix.sound.length / RATE - 2, 61.8]]) {
    const v = place(voice, from, vocals, near), m = place(both, from, music, near);
    check(`${name}: the voice lines up with the music`, v[0] > 0.6 && m[0] > 0.3 && Math.abs(v[1] - m[1]) < 0.01, `delay ${measured} ms, voice ${v[1].toFixed(4)} s (${v[0].toFixed(2)}), music ${m[1].toFixed(4)} s (${m[0].toFixed(2)})`);
  }
}
process.exit(results.every(Boolean) ? 0 : 1);
