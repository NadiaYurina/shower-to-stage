// Edge cases of changing the key: a late reply to an old command, and seeking from a loud place into silence.
// node tests/key-edges.mjs [webkit|chromium]   (needs npm run dev -- --port 5178)
import * as playwright from "playwright";
const engine = process.argv[2] ?? "webkit";
const browser = await playwright[engine].launch({ args: engine === "chromium" ? ["--autoplay-policy=no-user-gesture-required"] : [] }), page = await browser.newPage();
await page.goto(process.env.PAGE ?? "http://localhost:5178/");
const out = await page.evaluate(async () => {
  const { Player } = await import("/src/player.ts"), { KeyShift } = await import("/src/key.ts");
  const RATE = 48000, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // Ten seconds of a tone, then ten seconds of exact zeros.
  const bytes = new DataView(new ArrayBuffer(44 + 20 * RATE * 2)), text = (at, s) => [...s].forEach((c, i) => bytes.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); bytes.setUint32(4, bytes.byteLength - 8, true); text(8, "WAVEfmt "); bytes.setUint32(16, 16, true); bytes.setUint16(20, 1, true); bytes.setUint16(22, 1, true);
  bytes.setUint32(24, RATE, true); bytes.setUint32(28, RATE * 2, true); bytes.setUint16(32, 2, true); bytes.setUint16(34, 16, true); text(36, "data"); bytes.setUint32(40, 20 * RATE * 2, true);
  for (let i = 0; i < 10 * RATE; i++) bytes.setInt16(44 + i * 2, 12000 * Math.sin((2 * Math.PI * 220 * i) / RATE), true);
  const url = URL.createObjectURL(new Blob([bytes.buffer]));
  const player = new Player(), { ctx } = player, blocks = [];
  await player.load(url, url);
  await ctx.audioWorklet.addModule("/src/capture.worklet.js");
  const tap = new AudioWorkletNode(ctx, "capture", { numberOfInputs: 2, channelCount: 2, channelCountMode: "explicit" }), silent = ctx.createConstantSource();
  silent.offset.value = 0; silent.connect(tap, 0, 0); silent.start(); player.output.connect(tap, 0, 1); tap.connect(ctx.destination);
  tap.port.onmessage = ({ data }) => blocks.push(data);
  const peak = (from, until) => blocks.filter((b) => b.firstFrame >= from * RATE && b.firstFrame + 512 <= until * RATE).reduce((m, b) => b.left.reduce((n, v) => Math.max(n, Math.abs(v)), m), 0);
  const seeks = [];
  for (const key of [3, -4, 6, -6]) {
    player.key = key;
    await player.seek(2); await player.play();
    const at = ctx.currentTime;
    await player.seek(15);
    await wait(50);
    seeks.push({ key, before: peak(at - 0.3, at), after: peak(at + 0.01, at + 0.9) });
    player.pause();
  }
  // The reply to the first command never comes, while the second command is already playing on the same nodes.
  const set = KeyShift.prototype.set;
  let first = true;
  KeyShift.prototype.set = async function (n) { const done = set.call(this, n); if (first) { first = false; await new Promise(() => {}); } return done; };
  player.key = 1; await player.seek(1);
  const stuck = player.play().catch(() => {});
  await wait(200);
  player.pause(); player.key = 2;
  await player.play();
  await wait(3000);
  await stuck;
  const now = ctx.currentTime;
  return { seeks, late: peak(now - 0.5, now), playing: player.playing };
});
let ok = out.playing && out.late > 0.1;
console.log(ok ? "OK  " : "FAIL", "a late reply does not mute the new command", out.late.toFixed(3));
for (const { key, before, after } of out.seeks) {
  const good = before > 0.1 && after < 1e-4;
  ok &&= good;
  console.log(good ? "OK  " : "FAIL", "seeking into silence", key, `before ${before.toFixed(3)}, after ${after.toFixed(5)}`);
}
await browser.close();
process.exit(ok ? 0 : 1);
