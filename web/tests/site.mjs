// Весь путь на настоящем сервере: админ заводит сайт и загружает песню, друг входит по ссылке, поёт и проверяет голос.
// node tests/site.mjs [webkit|chromium]   Сам поднимает сервер со страницей из dist (npm run build).
// Готовый сайт без админа: SITE=http://localhost:3000 SETUP_CODE=... node tests/site.mjs
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as playwright from "playwright";
import { fakeMic } from "./fake-mic.mjs";

const engine = process.argv[2] ?? "webkit", root = new URL("../../", import.meta.url).pathname, work = mkdtempSync(join(tmpdir(), "karaoke-page-"));
const PORT = engine === "webkit" ? 5191 : 5192, site = process.env.SITE ?? `http://localhost:${PORT}`, setup = process.env.SETUP_CODE ?? "setup-code-1";
const results = [], check = (name, ok, details = "") => { results.push(Boolean(ok)); console.log(ok ? "ОК " : "НЕТ", name, details); };
const song = execFileSync("python3", [join(root, "server/tests/demo_song.py"), work]).toString().trim(), bundle = execFileSync("python3", [join(root, "analyzer/pack.py"), song]).toString().trim();
let server;
if (!process.env.SITE) {
  server = spawn("node", [join(root, "server/server.mjs")], { env: { ...process.env, PORT, DATA_DIR: join(work, "data"), PUBLIC_DIR: join(root, "web/dist"), SETUP_CODE: setup }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((done) => server.stdout.on("data", (part) => { if (String(part).includes("Сайт на порту")) done(); }));
}
const browser = await playwright[engine].launch();
try {
  const visit = async (path = "/") => {
    const page = await (await browser.newContext({ viewport: { width: 1512, height: 860 } })).newPage();
    page.on("pageerror", (e) => check("ошибка страницы", false, e.message));
    await page.addInitScript(fakeMic, 120);
    await page.goto(site + path);
    await page.waitForSelector("#sign", { state: "visible" });
    return page;
  };
  const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);
  const note = (page, start) => page.waitForFunction((start) => document.getElementById("admin-note").textContent.startsWith(start), start);
  const admin = await visit();
  await shot(admin, "s1-first");
  await admin.fill("#sign-name", "Админ");
  await admin.fill("#sign-password", "password-1");
  await admin.fill("#sign-invite", "ne-tot");
  await admin.click("#sign-go", { delay: 60 });
  await admin.waitForFunction(() => document.getElementById("sign-error").textContent !== "");
  check("чужой код не пускает", (await admin.textContent("#sign-error")).startsWith("Сначала должен войти админ"), await admin.textContent("#sign-error"));
  await admin.fill("#sign-invite", setup);
  await admin.click("#sign-go", { delay: 60 });
  await admin.waitForSelector("#me-admin", { state: "visible" });
  await admin.click("#me-admin", { delay: 60 });
  await admin.setInputFiles("#upload-files", bundle);
  await admin.waitForFunction(() => document.querySelector("#upload-list li span:last-of-type")?.textContent === "в каталоге");
  check("песня загружена и видна в списке", (await admin.textContent("#admin-songs li span")) === "Проверка - Гудки");
  await admin.setInputFiles("#upload-files", bundle);
  await admin.click("#upload-list button");
  await admin.waitForFunction(() => document.querySelector("#upload-list li:last-child span:last-of-type").textContent === "в каталоге");
  check("повторную песню можно заменить", true);
  await admin.click("#token-new", { delay: 60 });
  await admin.click("#token-new", { delay: 60 });
  await note(admin, "Ключ показан");
  check("ключ для скрипта создан", (await admin.textContent("#token")).length > 30);
  const link = await admin.textContent("#invite-link");

  const friend = await visit(new URL(link).hash.replace(/^/, "/"));
  check("ссылка сразу открывает регистрацию", (await friend.textContent("#sign-title")) === "Регистрация" && (await friend.inputValue("#sign-invite")).length === 12);
  await friend.fill("#sign-name", "Подруга");
  await friend.fill("#sign-password", "password-2");
  await friend.keyboard.press("Enter");
  await friend.waitForSelector("#list a");
  await shot(friend, "s2-catalog");
  check("обычному человеку раздел админа не виден", !(await friend.isVisible("#me-admin")) && !friend.url().includes("invite"), friend.url());
  await friend.evaluate(() => { location.hash = "/admin"; });
  await friend.waitForTimeout(200);
  check("и по прямому адресу тоже", !(await friend.isVisible("#admin")) && (await friend.isVisible("#catalog")));
  await friend.click("#list a", { delay: 60 });
  await friend.waitForFunction(() => document.getElementById("play").disabled === false);
  await friend.click("#mic", { delay: 60 });
  await friend.waitForFunction(() => mic.textContent === "Не петь");
  await friend.click("#key-up", { delay: 60 });
  await friend.click("#record", { delay: 60 });
  await friend.waitForTimeout(7000);
  await friend.click("#record", { delay: 60 });
  await friend.waitForSelector("#takes article");
  const sung = await friend.evaluate(() => ({ key: document.getElementById("key-value").textContent, score: score.textContent }));
  check("песня играет в другой тональности, запись готова", sung.key === "+1" && /\d/.test(sung.score), JSON.stringify(sung));
  // Проверку голоса целиком поёт voice.mjs, здесь важно, что результат лежит на сервере.
  await friend.evaluate(() => fetch("/api/me/voice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ low: 45, comfort: 52, high: 69 }) }));
  await friend.goto(site);
  await friend.waitForSelector("#voice-card", { state: "visible" });
  await friend.waitForFunction(() => document.getElementById("voice-title").textContent.startsWith("Ваш диапазон"));
  await friend.click("#me-out", { delay: 60 });
  await friend.waitForSelector("#sign", { state: "visible" });
  await friend.fill("#sign-name", "подруга");
  await friend.fill("#sign-password", "password-2");
  await friend.click("#sign-go", { delay: 60 });
  await friend.waitForFunction(() => document.getElementById("voice-title").textContent.startsWith("Ваш диапазон: A2–A4"));
  check("после нового входа голос на месте", true);

  await admin.reload();
  await admin.waitForFunction(() => document.querySelectorAll("#admin-users li").length === 2);
  await shot(admin, "s3-admin");
  await admin.click("#admin-songs button", { delay: 60 });
  check("одно нажатие ничего не удаляет", (await admin.locator("#admin-songs li").count()) === 1 && (await admin.textContent("#admin-songs button")) === "Точно удалить?");
  await admin.click("#admin-songs button", { delay: 60 });
  await note(admin, "«Гудки» удалена");
  check("песня удалена", (await admin.locator("#admin-songs li").count()) === 0);
} finally {
  await browser.close();
  server?.kill();
  rmSync(work, { recursive: true });
}
process.exit(results.every(Boolean) ? 0 : 1);
