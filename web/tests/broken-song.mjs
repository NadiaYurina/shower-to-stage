// Песня в старом формате: страница должна сказать об этом, а соседняя песня - играть.
import { webkit } from "playwright";
import { DUET, catalogReady, openSong } from "./open-song.mjs";

const browser = await webkit.launch();
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("ошибка страницы:", e.message));
await page.route("**/songs/code-monkey/song.json", async (route) => {
  const song = await (await route.fetch()).json();
  const { voices, format, ...rest } = song;
  await route.fulfill({ json: { ...rest, ...voices[0] } });
});
await page.goto(process.env.PAGE ?? "http://localhost:5178/");
await catalogReady(page);
await openSong(page, "code-monkey");
await page.waitForTimeout(3000);
const state = () => page.evaluate(() => ({ title: title.textContent, button: play.textContent, disabled: play.disabled, clock: clock.textContent }));
const broken = await state();
console.log("старый формат:", JSON.stringify(broken));
await openSong(page, DUET);
await page.waitForTimeout(3000);
const loaded = await state();
if (!loaded.disabled) await page.click("#play", { delay: 100 });
await page.waitForTimeout(2500);
const after = await state();
console.log("другая песня:", JSON.stringify(after));
await browser.close();
const ok = broken.title.includes("старой версией") && after.clock !== "0:00";
console.log(ok ? "ОК" : "НЕ РАБОТАЕТ");
process.exit(ok ? 0 : 1);
