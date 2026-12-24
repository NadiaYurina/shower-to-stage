// Catalog: search, opening a song and going back, new songs appearing by themselves.   (needs npm run dev -- --port 5178)
// node tests/catalog.mjs
import { webkit } from "playwright";
import { fakeMic } from "./fake-mic.mjs";
import { DUET, catalogReady } from "./open-song.mjs";
const browser = await webkit.launch(), page = await browser.newPage(), results = [], url = process.env.PAGE ?? "http://localhost:5178/";
const check = (name, ok, details = "") => { results.push(ok); console.log(ok ? "OK  " : "FAIL", name, details); };
page.on("pageerror", (e) => check("page error", false, e.message));
await page.addInitScript(fakeMic, 180);
await page.goto(url);
await catalogReady(page);
const found = async (query) => { await page.fill("#search", query); return page.locator("#list a").evaluateAll((all) => all.map((a) => a.hash.slice(1))); };
const all = await found("");
for (const [query, slug] of [["  MONKEY ", "code-monkey"], ["coulton code", "code-monkey"], ["code-monkey", "code-monkey"]]) {
  const list = await found(query);
  check(`search “${query}”`, list.length === 1 && list[0] === slug, list.join());
}
check("nothing found", (await found("zzzzzz")).length === 0 && (await page.textContent("#found")).startsWith("Nothing found"));
await found("monkey");
await page.click("#list a");
await page.waitForFunction(() => !document.getElementById("play").disabled);
check("the song opened on its own page", (await page.isVisible("#play")) && !(await page.isVisible("#search")) && (await page.textContent("#title")) === "Code Monkey");
await page.click("#mic", { delay: 100 });
await page.waitForFunction(() => mic.textContent === "Stop singing");
await page.click("#record", { delay: 100 });
await page.waitForTimeout(3000);
await page.click("#back", { delay: 100 });
await page.waitForFunction(() => mic.textContent === "Sing", null, { timeout: 5000 });
check("the catalog is quiet, the microphone is off, the search is kept", (await page.isVisible("#search")) && !(await page.isVisible("#play")) && (await page.inputValue("#search")) === "monkey" && (await page.textContent("#clock")) !== "");
const at = await page.textContent("#record");
await page.goBack();
await page.waitForFunction(() => !document.getElementById("play").disabled);
check("the browser's “Back” returns to the song, the recording is kept", (await page.locator("#takes article").count()) === 1 && at === "Record", await page.textContent("#takes strong"));

// A new song appears by itself, even if the catalog was empty.
const empty = await browser.newPage();
await empty.clock.install();
let ready = false;
await empty.route("**/api/songs", async (route) => route.fulfill({ json: ready ? [{ slug: "aaa", title: "New", artist: "Someone" }] : [] }));
await empty.goto(url);
await empty.waitForFunction(() => document.getElementById("found").textContent.startsWith("No songs yet"));
ready = true;
await empty.clock.runFor(11_000);
check("the first song appeared by itself", await empty.waitForFunction(() => document.querySelectorAll("#list a").length === 1, null, { timeout: 5000 }).then(() => true, () => false));
const wrong = await browser.newPage();
await wrong.goto(`${url}#no-such-song`);
check("an unknown address is explained", await wrong.waitForFunction(() => document.getElementById("title").textContent.includes("there is no such song"), null, { timeout: 5000 }).then(() => true, () => false));
await browser.close();
console.log("songs", all.length);
process.exit(results.every(Boolean) ? 0 : 1);
