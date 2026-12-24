// A song in the old format: the page must say so, and another song must still play.
import { webkit } from "playwright";
import { DUET, catalogReady, openSong } from "./open-song.mjs";

const browser = await webkit.launch();
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("page error:", e.message));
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
console.log("old format:", JSON.stringify(broken));
await openSong(page, DUET);
await page.waitForTimeout(3000);
const loaded = await state();
if (!loaded.disabled) await page.click("#play", { delay: 100 });
await page.waitForTimeout(2500);
const after = await state();
console.log("another song:", JSON.stringify(after));
await browser.close();
const ok = broken.title.includes("old version") && after.clock !== "0:00";
console.log(ok ? "OK" : "FAIL");
process.exit(ok ? 0 : 1);
