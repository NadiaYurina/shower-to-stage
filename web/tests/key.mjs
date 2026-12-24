// Changing the key: the pitch moves by exactly that much, the timing does not drift, the sound has no gaps.
// node tests/key.mjs [webkit|chromium]   (needs npm run dev -- --port 5178)
import * as playwright from "playwright";
import { catalogReady } from "./open-song.mjs";
const engine = process.argv[2] ?? "webkit";
const browser = await playwright[engine].launch({ args: engine === "chromium" ? ["--autoplay-policy=no-user-gesture-required"] : [] }), page = await browser.newPage();
page.on("pageerror", (e) => console.log("page error:", e.message));
await page.goto(process.env.PAGE ?? "http://localhost:5178/");
await catalogReady(page);
await page.evaluate(() => {
  window.go = async (keys) => {
    const { Player } = await import("/src/player.ts"), { PitchTracker } = await import("/src/pitch.ts"), player = new Player(), { ctx } = player;
    const out = [];
    await player.load("/songs/code-monkey/vocals.flac", "/songs/code-monkey/instrumental.flac");
    await ctx.audioWorklet.addModule("/src/capture.worklet.js");
    for (const [channel, key] of keys) {
      player.setVolume(0, channel === 0 ? 1 : 0); player.setVolume(1, channel === 1 ? 1 : 0);
      const tap = new AudioWorkletNode(ctx, "capture", { numberOfInputs: 2, channelCount: 2, channelCountMode: "explicit" }), blocks = [];
      const silent = ctx.createConstantSource(); silent.offset.value = 0; silent.connect(tap, 0, 0); silent.start();
      player.output.connect(tap, 0, 1); tap.connect(ctx.destination);
      tap.port.onmessage = ({ data }) => blocks.push(data);
      let startedAt = 0;
      player.onStart = (_, at) => { startedAt = at; };
      player.key = key;
      await player.seek(20);
      await player.play();
      await new Promise((r) => setTimeout(r, 6000));
      const stopped = ctx.currentTime;
      player.pause();
      await new Promise((r) => setTimeout(r, 400));
      player.output.disconnect(tap); silent.stop();
      // From 10 ms after the pause nothing must come out of the node.
      const after = blocks.filter((b) => b.firstFrame > (stopped + 0.01) * 48000).flatMap((b) => [...b.left]), tail = Math.max(0, ...after.map(Math.abs));
      const sound = new Float32Array(6 * 48000), first = Math.round(startedAt * 48000);
      for (const b of blocks) b.left.forEach((l, i) => { const v = (l + b.right[i]) / 2; const n = b.firstFrame + i - first; if (n >= 0 && n < sound.length) sound[n] = v; });
      const tracker = new PitchTracker(48000), pitch = [], level = [];
      for (let i = 0; i + 512 <= sound.length; i += 512) pitch.push(tracker.push(sound.slice(i, i + 512), i)?.midi ?? null);
      for (let i = 0; i + 240 <= sound.length; i += 240) level.push(Math.hypot(...sound.subarray(i, i + 240)));
      out.push({ tail, channel, key, pitch, level, gaps: blocks.filter((b, i) => i && b.firstFrame !== blocks[i - 1].firstFrame + 512).length });
    }
    return out;
  };
});
await page.click("#catalog h1");
const runs = await page.evaluate((keys) => window.go(keys), [[0, 0], [0, 3], [0, -4], [1, 0], [1, 3], [1, -4]]);
await browser.close();
let failed = false;
const median = (v) => v.sort((a, b) => a - b)[v.length >> 1];
for (const run of runs.filter((r) => r.key)) {
  const base = runs.find((r) => r.channel === run.channel && !r.key);
  let best = [-2, 0];
  for (let lag = -60; lag <= 60; lag++) {
    let xy = 0, xx = 0, yy = 0;
    for (let i = 100; i < base.level.length - 100; i++) { const x = Math.sqrt(base.level[i]), y = Math.sqrt(run.level[i + lag]); xy += x * y; xx += x * x; yy += y * y; }
    const c = xy / Math.sqrt(xx * yy);
    if (c > best[0]) best = [c, lag * 5];
  }
  const ms = best[1], steps = Math.round(ms / (512 / 48)), diffs = base.pitch.map((m, i) => (m !== null && run.pitch[i + steps] != null ? run.pitch[i + steps] - m : null)).filter((v) => v !== null);
  const shift = diffs.length > 50 ? median(diffs) : null, loud = Math.hypot(...run.level) / Math.hypot(...base.level);
  const ok = Math.abs(ms) <= 15 && best[0] > 0.9 && (run.channel === 1 || Math.abs(shift - run.key) < 0.15) && !run.gaps && run.tail < 1e-4 && loud > 0.7 && loud < 1.4;
  failed ||= !ok;
  console.log(ok ? "OK  " : "FAIL", run.channel ? "music" : "voice", run.key, `time shift ${ms} ms, loudness similarity ${best[0].toFixed(3)}, pitch ${shift?.toFixed(2)}, loudness x${loud.toFixed(2)}, gaps ${run.gaps}, tail after the pause ${run.tail.toFixed(4)}`);
}
process.exit(failed ? 1 : 0);
