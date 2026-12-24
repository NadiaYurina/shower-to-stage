// Safari прерывает звук посреди песни: она продолжается сама или честно встаёт на паузу.
// node tests/interrupted.mjs   (нужен npm run dev -- --port 5178)
import { webkit } from "playwright";
import { catalogReady, openSong } from "./open-song.mjs";

/** play - должна ли песня в итоге играть. */
const cases = {
  "звук вернулся": { play: true, act: "await real.suspend()" },
  "два прерывания подряд, первая попытка сорвалась": { play: true, act: "fails = 1; await real.suspend(); ctx.dispatchEvent(new Event('statechange'))" },
  "звук не вернулся": { play: false, act: "fails = 99; await real.suspend()" },
  "running, но часы стоят": { play: false, act: "const at = ctx.currentTime; await real.suspend(); Object.defineProperty(ctx, 'currentTime', { get: () => at }); " },
  "часы сломаны": { play: false, act: "ctx.getOutputTimestamp = () => { throw new Error('часы') }; fails = 99; await real.suspend()" },
  "человек нажал паузу во время восстановления": { play: false, quiet: true, act: "fails = 1; await real.suspend(); play.click()" },
};
const browser = await webkit.launch();
const results = await Promise.all(Object.entries(cases).map(async ([name, { play, quiet, act }]) => {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    const Real = AudioContext;
    window.fails = 0;
    window.AudioContext = class extends Real {
      constructor(...a) { super(...a); window.ctx = this; window.real = { suspend: () => super.suspend() }; }
      resume() { return window.fails-- > 0 ? Promise.reject(new Error("занято")) : super.resume(); }
    };
  });
  await page.goto(process.env.PAGE ?? "http://localhost:5178/");
  // Песня всегда одна и та же, какие бы ни стояли в каталоге первыми.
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
  const then = await look(), moves = first.clock !== then.clock, told = /звук|часы/i.test(then.credit);
  const ok = play ? then.button === "Пауза" && moves : then.button === "Играть" && !moves && (quiet || told);
  console.log(ok ? "ОК " : "НЕТ", name, JSON.stringify(then), moves ? "идёт" : "стоит");
  return ok;
}));
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);
