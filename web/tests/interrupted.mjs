// Safari interrupts the sound mid-song: the song resumes by itself or honestly pauses.
// node tests/interrupted.mjs   (needs npm run dev -- --port 5178)
import { webkit } from "playwright";
import { catalogReady, openSong } from "./open-song.mjs";

/** play - whether the song must be playing in the end. */
const cases = {
  "the sound came back": { play: true, act: "await real.suspend()" },
  "two interruptions in a row, the first attempt failed": { play: true, act: "fails = 1; await real.suspend(); ctx.dispatchEvent(new Event('statechange'))" },
  "the sound did not come back": { play: false, act: "fails = 99; await real.suspend()" },
  "running, but the clock is stopped": { play: false, act: "const at = ctx.currentTime; await real.suspend(); Object.defineProperty(ctx, 'currentTime', { get: () => at }); " },
  "the clock is broken": { play: false, act: "ctx.getOutputTimestamp = () => { throw new Error('clock') }; fails = 99; await real.suspend()" },
  "the person pressed pause during recovery": { play: false, quiet: true, act: "fails = 1; await real.suspend(); play.click()" },
};
const browser = await webkit.launch();
const results = await Promise.all(Object.entries(cases).map(async ([name, { play, quiet, act }]) => {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    const Real = AudioContext;
    window.fails = 0;
    window.AudioContext = class extends Real {
      constructor(...a) { super(...a); window.ctx = this; window.real = { suspend: () => super.suspend() }; }
      resume() { return window.fails-- > 0 ? Promise.reject(new Error("busy")) : super.resume(); }
    };
  });
  await page.goto(process.env.PAGE ?? "http://localhost:5178/");
  // Always the same song, whichever ones come first in the catalog.
  await catalogReady(page);
  await openSong(page, "code-monkey");
  await page.waitForFunction(() => title.textContent === "Code Monkey" && !document.getElementById("play").disabled);
  await page.click("#play", { delay: 100 });
  await page.waitForTimeout(2000);
  await page.evaluate(`(async () => { ${act} })()`);
  await page.waitForTimeout(4800);
  const look = () => page.evaluate(() => ({ button: play.textContent, clock: clock.textContent, credit: credit.textContent.slice(0, 40) }));
  const first = await look();
  await page.waitForTimeout(1200);
  const then = await look(), moves = first.clock !== then.clock, told = /sound|clock/i.test(then.credit);
  const ok = play ? then.button === "Pause" && moves : then.button === "Play" && !moves && (quiet || told);
  console.log(ok ? "OK  " : "FAIL", name, JSON.stringify(then), moves ? "moving" : "stopped");
  return ok;
}));
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);
