// The whole path on a real server: an admin sets up the site and uploads a song, a friend joins by link, sings and keeps a voice test.
// node tests/site.mjs [webkit|chromium]   Starts the server itself with the page from dist (npm run build).
// A running site without an admin: SITE=http://localhost:3000 SETUP_CODE=... node tests/site.mjs
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as playwright from "playwright";
import { fakeMic } from "./fake-mic.mjs";

const engine = process.argv[2] ?? "webkit", root = new URL("../../", import.meta.url).pathname, work = mkdtempSync(join(tmpdir(), "karaoke-page-"));
const PORT = engine === "webkit" ? 5191 : 5192, site = process.env.SITE ?? `http://localhost:${PORT}`, setup = process.env.SETUP_CODE ?? "setup-code-1";
const results = [], check = (name, ok, details = "") => { results.push(Boolean(ok)); console.log(ok ? "OK  " : "FAIL", name, details); };
const song = execFileSync("python3", [join(root, "server/tests/demo_song.py"), work]).toString().trim(), bundle = execFileSync("python3", [join(root, "analyzer/pack.py"), song]).toString().trim();
let server;
if (!process.env.SITE) {
  server = spawn("node", [join(root, "server/server.mjs")], { env: { ...process.env, PORT, DATA_DIR: join(work, "data"), PUBLIC_DIR: join(root, "web/dist"), SETUP_CODE: setup }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((done) => server.stdout.on("data", (part) => { if (String(part).includes("Listening on port")) done(); }));
}
const browser = await playwright[engine].launch();
try {
  const visit = async (path = "/") => {
    const page = await (await browser.newContext({ viewport: { width: 1512, height: 860 } })).newPage();
    page.on("pageerror", (e) => check("page error", false, e.message));
    await page.addInitScript(fakeMic, 120);
    await page.goto(site + path);
    await page.waitForSelector("#sign", { state: "visible" });
    return page;
  };
  const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);
  const note = (page, start) => page.waitForFunction((start) => document.getElementById("admin-note").textContent.startsWith(start), start);
  const admin = await visit();
  await shot(admin, "s1-first");
  await admin.fill("#sign-name", "Admin");
  await admin.fill("#sign-password", "password-1");
  await admin.fill("#sign-invite", "ne-tot");
  await admin.click("#sign-go", { delay: 60 });
  await admin.waitForFunction(() => document.getElementById("sign-error").textContent !== "");
  check("a wrong code is refused", (await admin.textContent("#sign-error")).startsWith("An admin must sign up first"), await admin.textContent("#sign-error"));
  await admin.fill("#sign-invite", setup);
  await admin.click("#sign-go", { delay: 60 });
  await admin.waitForSelector("#me-admin", { state: "visible" });
  await admin.click("#me-admin", { delay: 60 });
  await admin.setInputFiles("#upload-files", bundle);
  await admin.waitForFunction(() => document.querySelector("#upload-list li span:last-of-type")?.textContent === "in the catalog");
  check("the song is uploaded and listed", (await admin.textContent("#admin-songs li span")) === "Demo - Beeps");
  await admin.setInputFiles("#upload-files", bundle);
  await admin.click("#upload-list button");
  await admin.waitForFunction(() => document.querySelector("#upload-list li:last-child span:last-of-type").textContent === "in the catalog");
  check("an existing song can be replaced", true);
  await admin.click("#token-new", { delay: 60 });
  await admin.click("#token-new", { delay: 60 });
  await note(admin, "The key is shown");
  check("the script key is created", (await admin.textContent("#token")).length > 30);
  const link = await admin.textContent("#invite-link");

  const friend = await visit(new URL(link).hash.replace(/^/, "/"));
  check("the link opens sign-up", (await friend.textContent("#sign-title")) === "Sign up" && (await friend.inputValue("#sign-invite")).length === 12);
  await friend.fill("#sign-name", "Friend");
  await friend.fill("#sign-password", "password-2");
  await friend.keyboard.press("Enter");
  await friend.waitForSelector("#list a");
  await shot(friend, "s2-catalog");
  check("a regular person does not see the admin section", !(await friend.isVisible("#me-admin")) && !friend.url().includes("invite"), friend.url());
  await friend.evaluate(() => { location.hash = "/admin"; });
  await friend.waitForTimeout(200);
  check("nor by its direct address", !(await friend.isVisible("#admin")) && (await friend.isVisible("#catalog")));
  await friend.click("#list a", { delay: 60 });
  await friend.waitForFunction(() => document.getElementById("play").disabled === false);
  await friend.click("#mic", { delay: 60 });
  await friend.waitForFunction(() => mic.textContent === "Stop singing");
  await friend.click("#key-up", { delay: 60 });
  await friend.click("#record", { delay: 60 });
  await friend.waitForTimeout(7000);
  await friend.click("#record", { delay: 60 });
  await friend.waitForSelector("#takes article");
  const sung = await friend.evaluate(() => ({ key: document.getElementById("key-value").textContent, score: score.textContent }));
  check("the song plays in another key, the recording is ready", sung.key === "+1" && /\d/.test(sung.score), JSON.stringify(sung));
  // voice.mjs sings the whole voice test; what matters here is that the result is kept on the server.
  await friend.evaluate(() => fetch("/api/me/voice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ low: 45, comfort: 52, high: 69 }) }));
  await friend.goto(site);
  await friend.waitForSelector("#voice-card", { state: "visible" });
  await friend.waitForFunction(() => document.getElementById("voice-title").textContent.startsWith("Your range"));
  await friend.click("#me-out", { delay: 60 });
  await friend.waitForSelector("#sign", { state: "visible" });
  await friend.fill("#sign-name", "friend");
  await friend.fill("#sign-password", "password-2");
  await friend.click("#sign-go", { delay: 60 });
  await friend.waitForFunction(() => document.getElementById("voice-title").textContent.startsWith("Your range: A2–A4"));
  check("the voice is still there after signing in again", true);

  await admin.reload();
  await admin.waitForFunction(() => document.querySelectorAll("#admin-users li").length === 2);
  await shot(admin, "s3-admin");
  await admin.click("#admin-songs button", { delay: 60 });
  check("one click deletes nothing", (await admin.locator("#admin-songs li").count()) === 1 && (await admin.textContent("#admin-songs button")) === "Really delete?");
  await admin.click("#admin-songs button", { delay: 60 });
  await note(admin, "“Beeps” deleted");
  check("the song is deleted", (await admin.locator("#admin-songs li").count()) === 0);
} finally {
  await browser.close();
  server?.kill();
  rmSync(work, { recursive: true });
}
process.exit(results.every(Boolean) ? 0 : 1);
