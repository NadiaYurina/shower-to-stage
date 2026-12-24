// We sing with the singer's own voice at a known delay: the line must land on the notes.
// node tests/mic.mjs [webkit|chromium]   (needs npm run dev -- --port 5178)
import * as playwright from "playwright";
import { fakeMic } from "./fake-mic.mjs";
import { DUET, catalogReady, openSong } from "./open-song.mjs";

const DELAY = 180, engine = process.argv[2] ?? "webkit";
const browser = await playwright[engine].launch();
const results = [];
const check = (name, ok, details) => { results.push(ok); console.log(ok ? "OK  " : "FAIL", name, JSON.stringify(details)); };

async function open() {
  const page = await browser.newPage({ viewport: { width: 1400, height: 700 } });
  page.on("pageerror", (e) => console.log("page error:", e.message));
  await page.addInitScript(fakeMic, DELAY);
  await page.goto(process.env.PAGE ?? "http://localhost:5178/");
  // Always the same song, whichever ones come first in the catalog.
  await catalogReady(page);
  await openSong(page, "code-monkey");
  await page.waitForFunction(() => title.textContent === "Code Monkey" && !document.getElementById("play").disabled);
  return page;
}
const state = (page) => page.evaluate(() => ({ score: parseInt(score.textContent.match(/\d+/)?.[0] ?? 0), hint: hint.textContent, mic: mic.textContent, off: mic.disabled,
  vocals: vocals.value, live: window.streams.filter((s) => s.getTracks().some((t) => t.readyState === "live")).length }));
const scoreAt = async (page, ms) => {
  await page.evaluate((ms) => { const d = document.getElementById("delay"); d.value = ms; d.dispatchEvent(new Event("input")); }, ms);
  await page.waitForTimeout(600);
  return (await state(page)).score;
};

async function singing() {
  const page = await open();
  await page.evaluate(() => { window.denyMic = true; });
  await page.click("#mic", { delay: 100 });
  await page.waitForTimeout(200);
  let s = await state(page);
  check("denied access is explained", /No access/.test(s.hint) && s.mic === "Sing", s);
  await page.evaluate(() => { window.denyMic = false; });
  await page.click("#mic", { delay: 100 });
  await page.waitForFunction(() => mic.textContent === "Stop singing");
  s = await state(page);
  check("the microphone is on, the singer's voice is removed", s.vocals === "0" && s.live === 1, s);
  await page.click("#play", { delay: 100 });
  await page.waitForTimeout(8000);
  await page.screenshot({ path: process.env.SHOT ?? "/dev/null", type: "png" });
  await page.click("#play", { delay: 100 });
  await page.waitForTimeout(500);
  // The song is paused, so all delays are compared on the same singing.
  const scores = {};
  for (const ms of [DELAY, 210, 240, 270, 600]) scores[ms] = await scoreAt(page, ms);
  const best = Math.max(...Object.values(scores));
  check("the own voice hits the notes", best >= 90, scores);
  check("a wrong delay spoils the score", scores[600] < best - 15, scores[600]);
  await page.click("#mic", { delay: 100 });
  s = await state(page);
  check("the singer's voice is back, the microphone is released", s.vocals === "1" && s.mic === "Sing" && s.live === 0, s);
}

/** The microphone was turned on mid-song: the music must not go silent. */
async function midway() {
  const page = await open(), loud = () => page.evaluate(() => window.loudness());
  await page.click("#play", { delay: 100 });
  await page.waitForTimeout(4000);
  const before = await loud();
  await page.click("#mic", { delay: 100 });
  await page.waitForFunction(() => mic.textContent === "Stop singing");
  await page.waitForTimeout(2500);
  const singing = await loud();
  await page.click("#mic", { delay: 100 });
  await page.waitForTimeout(2500);
  const after = await loud();
  check("the music plays before, during and after singing", [before, singing, after].every(([left, right]) => left > 20 && right > 20), { before, singing, after });
  check("mono while singing, then stereo again", before[2] > 3 && singing[2] === 0 && after[2] > 3, { before, singing, after });
}

/** Without headphones: the microphone hears both the voice and the music at the same level. */
async function speakers() {
  const page = await open();
  await page.evaluate(() => { window.speakers = true; });
  await page.click("#mic", { delay: 100 });
  await page.waitForFunction(() => mic.textContent === "Stop singing");
  await page.evaluate(() => { document.getElementById("vocals").value = 0; });
  await page.click("#play", { delay: 100 });
  await page.waitForTimeout(14000);
  await page.click("#play", { delay: 100 });
  await page.waitForTimeout(600);
  const s = await state(page), measured = await page.evaluate(() => Number(document.getElementById("delay").value));
  check("without headphones the music does not interfere", s.score >= 80, s.score);
  check("the voice delay is measured by itself", measured >= DELAY + 10 && measured <= DELAY + 60, measured);
  // The subtraction was turned off and on: we measure anew, not from old memory.
  await page.click("#cancel", { delay: 100 });
  await page.click("#cancel", { delay: 100 });
  await page.click("#play", { delay: 100 });
  await page.waitForTimeout(6000);
  await page.click("#play", { delay: 100 });
  const again = await page.evaluate(() => Number(document.getElementById("delay").value));
  check("the delay is the same after the switch", Math.abs(again - measured) <= 10, [measured, again]);
  check("the subtraction can be turned off", await page.evaluate(() => !document.getElementById("cancel-label").hidden && document.getElementById("cancel").checked), true);
  const scores = {};
  for (const ms of [measured - 60, measured, measured + 60]) scores[ms] = await scoreAt(page, ms);
  check("the measured delay is better than its neighbors", scores[measured] >= Math.max(...Object.values(scores)), scores);
}

async function races() {
  const page = await open();
  await page.evaluate(() => { window.holdMic = true; });
  await page.click("#mic", { delay: 100 });
  await openSong(page, DUET);
  await page.waitForFunction(() => !document.getElementById("play").disabled);
  await page.click("#mic", { delay: 100 });
  await page.click("#mic", { delay: 100 });
  await page.waitForTimeout(200);
  await page.evaluate(() => { window.asks[1](); });
  await page.waitForFunction(() => mic.textContent === "Stop singing");
  await page.evaluate(() => { window.asks[0](); });
  await page.waitForTimeout(300);
  let s = await state(page);
  check("a late permission does not hold the microphone", s.live === 1 && s.mic === "Stop singing", s);
  await page.route("**/code-monkey/song.json", (route) => route.fulfill({ body: "not json" }));
  await openSong(page, "code-monkey");
  await page.waitForFunction(() => title.textContent.startsWith("Could not open"));
  s = await state(page);
  check("the song did not open, but the microphone can be turned off", !s.off && s.mic === "Stop singing", s);
  await page.click("#mic", { delay: 100 });
  s = await state(page);
  check("the microphone is off, the volume is back", s.live === 0 && s.vocals === "1" && s.mic === "Sing", s);
}

async function cancel() {
  const page = await open();
  // Access is granted, but the capture module hangs.
  await page.evaluate(() => { AudioWorklet.prototype.addModule = () => new Promise(() => {}); });
  await page.click("#mic", { delay: 100 });
  await page.waitForFunction(() => window.streams.length === 1);
  const before = await state(page);
  await page.click("#mic", { delay: 100 });
  const s = await state(page);
  check("cancelling releases the microphone at once", before.live === 1 && before.mic === "Cancel" && s.live === 0 && s.mic === "Sing", s);
}

async function rules() {
  const page = await open();
  const r = await page.evaluate(async () => {
    const { Take } = await import("/src/take.ts");
    const { PitchTracker } = await import("/src/pitch.ts");
    const line = Array.from({ length: 1000 }, (_, i) => 57 + (i % 200 < 100 ? 0 : 3));
    const voice = (pitch) => ({ name: "", notes: [], sure: pitch.map(() => 1), pitch });
    const song = { frame: 0.016, firstFrame: 0, voices: [voice(line), voice(line.map((m) => m + 12))] };
    const D = 0.24, percent = (t) => (t.score() === null ? null : Math.round(t.score() * 100));
    // clock - the AudioContext clock at the start: it runs forward even when the song is rewound.
    const sing = (up, from = 0, to = 16, take = new Take(song, 0), clock = 0) => {
      take.setDelay(D);
      take.start(from, clock);
      for (let t = from; t < to + D; t += 0.008) {
        const frame = Math.round((t - D) / 0.016);
        take.add({ time: clock + t - from, midi: line[frame] === undefined ? null : line[frame] + up });
      }
      take.finish(to, clock + to - from);
      return take;
    };
    const times = (points) => points.filter(Boolean).map((p) => p.time);
    const sorted = (list) => list.every((t, i) => !i || t > list[i - 1]);

    const switched = sing(0);
    switched.follow(1);
    const rewound = sing(0);
    sing(0, 5, 10, rewound, 100);
    const seam = times(rewound.between(4.9, 5.1));
    // The song was stopped at second 10, the last words are still on their way.
    const tail = new Take(song, 0);
    tail.setDelay(D);
    tail.start(0, 0);
    for (let t = 0; t < 10.5; t += 0.008) { if (t >= 10 && t < 10.008) tail.finish(10, 10); tail.add({ time: t, midi: 57 }); }
    // The same, but the song was moved to second 12 at once; then a minute's pause with the microphone on.
    const hop = new Take(song, 0);
    hop.setDelay(D);
    hop.start(0, 0);
    for (let t = 0; t < 5; t += 0.008) hop.add({ time: t, midi: 57 });
    hop.finish(5, 5);
    hop.start(12, 5.03);
    for (let t = 5; t < 7; t += 0.008) hop.add({ time: t, midi: 57 });
    const hopped = [times(hop.between(4, 6)).at(-1), times(hop.between(11, 15))[0]].map((t) => +t.toFixed(2));
    hop.finish(13.9, 7);
    const folded = hop.fold(57);
    for (let t = 8.5; t < 68; t += 0.008) hop.add({ time: t, midi: 45 });
    const idle = hop.fold(57) === folded;
    const late = new Take(song, 0);
    late.start(0, 0);
    for (let t = 0; t < 16; t += 0.008) late.add({ time: t, midi: (line[Math.round((t - D) / 0.016)] ?? 57) - 12 });
    late.setDelay(D);
    // A jump an octave up without mistakes.
    const leap = { frame: 0.016, firstFrame: 0, voices: [voice(Array.from({ length: 600 }, (_, i) => (i < 300 ? 60 : 72)))] };
    const jumper = new Take(leap, 0);
    jumper.start(0, 0);
    for (let i = 0; i < 600; i++) jumper.add({ time: i * 0.016, midi: i < 300 ? 60 : 72 });

    const rate = 48000, tracker = new PitchTracker(rate), stamps = [];
    let phase = 0;
    for (let i = 0; i < rate * 1.5; i += 384) {
      const block = Float32Array.from({ length: 384 }, (_, k) => {
        const t = (i + k) / rate;
        phase += (2 * Math.PI * (t < 0.5 || t > 1 ? 220 : 100)) / rate;
        return Math.sin(phase) * 0.3;
      });
      const point = tracker.push(block, i);
      if (point) stamps.push(point.time);
    }
    const long = { frame: 0.016, firstFrame: 0, voices: [voice(Array.from({ length: 26500 }, (_, i) => 57 + ((i >> 6) % 5)))] };
    const big = new Take(long, 0);
    big.start(0, 0);
    for (let i = 0; i < 52500; i++) big.add({ time: i * 0.008, midi: 45 + (((i / 2) >> 6) % 5) });
    let t0 = performance.now();
    big.setDelay(0.1);
    big.score();
    const slider = performance.now() - t0;
    t0 = performance.now();
    for (let i = 0; i < 1000; i++) big.score();
    return {
      level: percent(sing(0)), octaveBelow: percent(sing(-12)), twoBelow: percent(sing(-24)), offBy4: percent(sing(4)),
      otherSinger: percent(switched), delayLater: percent(late), seam: seam.length, seamSorted: sorted(times(rewound.between(0, 16))),
      end: +times(tail.between(9, 11)).at(-1).toFixed(2), leapMisses: jumper.between(0, 10).filter((p) => p && Math.abs(p.off) > 1).length,
      tailAfterSeek: hopped, pauseAddsNothing: idle, stampsGrow: sorted(stamps), sliderMs: Math.round(slider), thousandScoresMs: Math.round(performance.now() - t0),
    };
  });
  check("an octave is forgiven", [r.level, r.octaveBelow, r.twoBelow, r.otherSinger, r.delayLater].every((x) => x >= 97), r);
  check("singing off is visible", r.offBy4 <= 10, r.offBy4);
  check("seeking does not mix up the points", r.seam >= 23 && r.seam <= 27 && r.seamSorted && r.stampsGrow, [r.seam, r.seamSorted, r.stampsGrow]);
  check("the last word is not lost", r.end >= 9.97 && r.end <= 10, r.end);
  check("the tail is intact after a quick seek too", r.tailAfterSeek[0] >= 4.97 && r.tailAfterSeek[0] <= 5 && r.tailAfterSeek[1] >= 12 && r.tailAfterSeek[1] < 12.05 && r.pauseAddsNothing, [r.tailAfterSeek, r.pauseAddsNothing]);
  check("a clean octave jump is not a mistake", r.leapMisses === 0, r.leapMisses);
  check("seven minutes of singing are not slow", r.sliderMs < 150 && r.thousandScoresMs < 50, [r.sliderMs, r.thousandScoresMs]);
}

await Promise.all([singing(), speakers(), midway(), races(), cancel(), rules()]);
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);
