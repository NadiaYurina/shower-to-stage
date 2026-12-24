// Каталог: поиск, открытие песни и возврат, новые песни появляются сами.   (нужен npm run dev -- --port 5178)
// node tests/catalog.mjs
import { webkit } from "playwright";
import { fakeMic } from "./fake-mic.mjs";
import { DUET, catalogReady } from "./open-song.mjs";
const browser = await webkit.launch(), page = await browser.newPage(), results = [], url = process.env.PAGE ?? "http://localhost:5178/";
const check = (name, ok, details = "") => { results.push(ok); console.log(ok ? "ОК " : "НЕТ", name, details); };
page.on("pageerror", (e) => check("ошибка страницы", false, e.message));
await page.addInitScript(fakeMic, 180);
await page.goto(url);
await catalogReady(page);
const found = async (query) => { await page.fill("#search", query); return page.locator("#list a").evaluateAll((all) => all.map((a) => a.hash.slice(1))); };
const all = await found("");
for (const [query, slug] of [["  MONKEY ", "code-monkey"], ["coulton code", "code-monkey"], ["code-monkey", "code-monkey"]]) {
  const list = await found(query);
  check(`поиск «${query}»`, list.length === 1 && list[0] === slug, list.join());
}
check("ничего не нашлось", (await found("щщщ")).length === 0 && (await page.textContent("#found")).startsWith("Ничего"));
await found("monkey");
await page.click("#list a");
await page.waitForFunction(() => !document.getElementById("play").disabled);
check("песня открылась на своей странице", (await page.isVisible("#play")) && !(await page.isVisible("#search")) && (await page.textContent("#title")) === "Code Monkey");
await page.click("#mic", { delay: 100 });
await page.waitForFunction(() => mic.textContent === "Не петь");
await page.click("#record", { delay: 100 });
await page.waitForTimeout(3000);
await page.click("#back", { delay: 100 });
await page.waitForFunction(() => mic.textContent === "Петь", null, { timeout: 5000 });
check("в каталоге тихо, микрофон выключен, поиск на месте", (await page.isVisible("#search")) && !(await page.isVisible("#play")) && (await page.inputValue("#search")) === "monkey" && (await page.textContent("#clock")) !== "");
const at = await page.textContent("#record");
await page.goBack();
await page.waitForFunction(() => !document.getElementById("play").disabled);
check("«Назад» в браузере возвращает к песне, запись сохранилась", (await page.locator("#takes article").count()) === 1 && at === "Записать", await page.textContent("#takes strong"));

// Новая песня появляется сама, даже если каталог был пуст.
const empty = await browser.newPage();
await empty.clock.install();
let ready = false;
await empty.route("**/api/songs", async (route) => route.fulfill({ json: ready ? [{ slug: "aaa", title: "Новая", artist: "Кто-то" }] : [] }));
await empty.goto(url);
await empty.waitForFunction(() => document.getElementById("found").textContent.startsWith("Песен пока нет"));
ready = true;
await empty.clock.runFor(11_000);
check("первая песня появилась сама", await empty.waitForFunction(() => document.querySelectorAll("#list a").length === 1, null, { timeout: 5000 }).then(() => true, () => false));
const wrong = await browser.newPage();
await wrong.goto(`${url}#net-takoi`);
check("неизвестный адрес объясняется", await wrong.waitForFunction(() => document.getElementById("title").textContent.includes("такой песни нет"), null, { timeout: 5000 }).then(() => true, () => false));
await browser.close();
console.log("песен", all.length);
process.exit(results.every(Boolean) ? 0 : 1);
