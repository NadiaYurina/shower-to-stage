// Сбои звука в движке Safari: страница говорит причину, а кнопка готова к новой попытке.
import { webkit } from "playwright";
import { catalogReady, openSong } from "./open-song.mjs";

const cases = {
  "resume отклонён": { patch: "C.prototype.resume = () => Promise.reject(new Error('нет звука'))", plays: false },
  "resume завис": { patch: "C.prototype.resume = () => new Promise(() => {})", plays: false },
  "часы стоят": { patch: "Object.defineProperty(BaseAudioContext.prototype, 'currentTime', { get: () => 0 })", plays: false },
  "нет getOutputTimestamp": { patch: "delete C.prototype.getOutputTimestamp", plays: true },
};
const browser = await webkit.launch();
const results = await Promise.all(Object.entries(cases).map(async ([name, { patch, plays }]) => {
  const page = await browser.newPage();
  await page.addInitScript(`{ const C = AudioContext; ${patch}; }`);
  await page.goto(process.env.PAGE ?? "http://localhost:5178/");
  // Песня всегда одна и та же, какие бы ни стояли в каталоге первыми.
  await catalogReady(page);
  await openSong(page, "code-monkey");
  await page.waitForFunction(() => title.textContent === "Code Monkey" && !document.getElementById("play").disabled);
  await page.click("#play", { delay: 100 });
  await page.waitForTimeout(4500);
  const s = await page.evaluate(() => ({ button: play.textContent, clock: clock.textContent, credit: credit.textContent }));
  const ok = plays ? s.button === "Пауза" && s.clock !== "0:00" : s.button === "Играть" && /звук/.test(s.credit);
  console.log(ok ? "ОК " : "НЕТ", name, JSON.stringify(s));
  return ok;
}));
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);
