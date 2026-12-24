// Sound failures in Safari's engine: the page gives the reason, and the button is ready for another try.
import { webkit } from "playwright";
import { catalogReady, openSong } from "./open-song.mjs";

const cases = {
  "resume rejected": { patch: "C.prototype.resume = () => Promise.reject(new Error('no sound'))", plays: false },
  "resume hangs": { patch: "C.prototype.resume = () => new Promise(() => {})", plays: false },
  "the clock is stopped": { patch: "Object.defineProperty(BaseAudioContext.prototype, 'currentTime', { get: () => 0 })", plays: false },
  "no getOutputTimestamp": { patch: "delete C.prototype.getOutputTimestamp", plays: true },
};
const browser = await webkit.launch();
const results = await Promise.all(Object.entries(cases).map(async ([name, { patch, plays }]) => {
  const page = await browser.newPage();
  await page.addInitScript(`{ const C = AudioContext; ${patch}; }`);
  await page.goto(process.env.PAGE ?? "http://localhost:5178/");
  // Always the same song, whichever ones come first in the catalog.
  await catalogReady(page);
  await openSong(page, "code-monkey");
  await page.waitForFunction(() => title.textContent === "Code Monkey" && !document.getElementById("play").disabled);
  await page.click("#play", { delay: 100 });
  await page.waitForTimeout(4500);
  const s = await page.evaluate(() => ({ button: play.textContent, clock: clock.textContent, credit: credit.textContent }));
  const ok = plays ? s.button === "Pause" && s.clock !== "0:00" : s.button === "Play" && /sound/.test(s.credit);
  console.log(ok ? "OK  " : "FAIL", name, JSON.stringify(s));
  return ok;
}));
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);
