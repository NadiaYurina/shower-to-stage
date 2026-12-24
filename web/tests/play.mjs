// Проверка кнопки «Играть» в движке Safari. Нужен запущенный npm run dev -- --port 5178.
import { webkit } from "playwright";
import { DUET, openSong } from "./open-song.mjs";

const browser = await webkit.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 700 } });
page.on("pageerror", (e) => console.log("ОШИБКА СТРАНИЦЫ:", e.message));
page.on("console", (m) => console.log("консоль:", m.text()));
await page.addInitScript(() => {
  const Real = window.AudioContext;
  window.AudioContext = class extends Real { constructor(...a) { super(...a); window.testCtx = this; } };
});
await page.goto(process.env.PAGE ?? "http://localhost:5178/");
let failed = false;
for (const slug of ["code-monkey", DUET]) {
  await openSong(page, slug);
  const started = Date.now();
  await page.waitForFunction(() => !document.getElementById("play").disabled, null, { timeout: 30000 });
  const loaded = Date.now() - started;
  await page.click("#play", { delay: 100 });
  const seen = [];
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(700);
    seen.push(await page.evaluate(() => {
      const c = window.testCtx, o = c.getOutputTimestamp?.();
      return { clock: clock.textContent, button: play.textContent, state: c.state, now: +c.currentTime.toFixed(2),
        out: o && [o.contextTime, o.performanceTime].map((x) => x?.toFixed?.(2)), perf: +performance.now().toFixed(0), base: c.baseLatency, output: c.outputLatency };
    }));
  }
  console.log(slug, `загрузка ${loaded} мс`);
  for (const s of seen) console.log("  ", JSON.stringify(s));
  if (seen.at(-1).clock === "0:00") failed = true;
  await page.click("#play", { delay: 100 });
}
await browser.close();
console.log(failed ? "НЕ РАБОТАЕТ" : "ИГРАЕТ");
process.exit(failed ? 1 : 0);
