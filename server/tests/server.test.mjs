// Сервер целиком: входы, роли, приём песен. Поднимает его сам на ненастоящей песне.   node --test server/tests/*.test.mjs
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

const here = new URL(".", import.meta.url).pathname, root = join(here, "../.."), work = mkdtempSync(join(tmpdir(), "karaoke-"));
const PORT = 5197, site = `http://localhost:${PORT}`, data = join(work, "data"), SETUP = "setup-code-1";
let server, log = "";
const start = async (extra = {}) => {
  server = spawn("node", [join(root, "server/server.mjs")], { env: { ...process.env, PORT, DATA_DIR: data, PUBLIC_DIR: join(work, "public"), SETUP_CODE: SETUP, TRUST_PROXY: "1", ...extra } });
  server.stderr.on("data", (part) => { log += part; });
  await new Promise((done, fail) => { server.stdout.on("data", (part) => { log += part; if (String(part).includes("Сайт на порту")) done(); }); server.once("exit", () => fail(new Error(log))); });
};
const stop = () => new Promise((done) => { server.removeAllListeners("exit"); server.once("exit", done); server.kill(); });

let visitor = 0;
/** Человек со своим адресом и cookie. */
const person = () => {
  const ip = `10.0.0.${++visitor}`;
  let cookie = "";
  return async (method, path, body, { headers = {}, origin = site } = {}) => {
    const raw = Buffer.isBuffer(body);
    const response = await fetch(site + path, { method, headers: { "x-real-ip": ip, ...(cookie && { cookie }), ...(origin && { origin }), ...(body && !raw && { "content-type": "application/json" }), ...headers }, body: raw ? body : body && JSON.stringify(body) });
    const set = response.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* не всё json */ }
    return { status: response.status, json, set, headers: response.headers };
  };
};
const admin = person(), user = person(), stranger = person();
let bundle, invite;
/** Перепаковывает песню с правкой: для испорченных файлов. */
const repack = (python) => {
  const out = join(work, "bad.zip");
  execFileSync("python3", ["-c", `
import json,sys,zipfile
z=zipfile.ZipFile(sys.argv[1]); f={n:z.read(n) for n in z.namelist()}; mode=zipfile.ZIP_STORED
song=json.loads(f["song.json"])
${python}
if "song.json" in f: f["song.json"]=json.dumps(song).encode()
o=zipfile.ZipFile(sys.argv[2],"w",mode)
for n,b in f.items(): o.writestr(n,b)
o.close()`, bundle, out]);
  return readFileSync(out);
};

before(async () => {
  const song = execFileSync("python3", [join(here, "demo_song.py"), work]).toString().trim();
  bundle = execFileSync("python3", [join(root, "analyzer/pack.py"), song]).toString().trim();
  cpSync(join(root, "web/index.html"), join(work, "public/index.html"));
  await start();
});
after(async () => { await stop(); rmSync(work, { recursive: true }); });

test("без входа ничего не видно, служебные файлы не отдаются", async () => {
  assert.deepEqual((await stranger("GET", "/api/me")).json, { user: null, setup: true, registration: "invite" });
  for (const path of ["/api/songs", "/api/users", "/songs/demo-gudki/song.json", "/api/net"]) assert.equal((await stranger("GET", path)).status, 401, path);
  for (const path of ["/app.db", "/..%2fdata%2fapp.db", "/server.mjs"]) assert.equal((await stranger("GET", path)).status, 404, path);
  assert.equal((await stranger("GET", "/%")).status, 400);
  assert.equal((await stranger("GET", "/")).status, 200);
});

test("первый админ входит по коду, остальные по приглашению", async () => {
  assert.equal((await person()("POST", "/api/register", { name: "Хитрый", password: "password1", invite: "" })).status, 403);
  const first = await admin("POST", "/api/register", { name: "Админ", password: "password1", invite: SETUP });
  assert.equal(first.json.user.role, "admin");
  assert.match(first.set, /HttpOnly; SameSite=Lax/);
  assert.equal((await person()("POST", "/api/register", { name: "Второй", password: "password1", invite: SETUP })).status, 403, "код админа одноразовый");
  invite = (await admin("GET", "/api/invite")).json.invite;
  const joined = await user("POST", "/api/register", { name: "Певец", password: "password2", invite }, { headers: { "x-forwarded-proto": "https" } });
  assert.equal(joined.json.user.role, "user");
  assert.match(joined.set, /Secure/);
  assert.equal((await person()("POST", "/api/register", { name: " певец ", password: "password3", invite })).status, 409, "имя без учёта регистра");
  assert.equal((await person()("POST", "/api/register", { name: "Кто", password: "мало", invite })).status, 400);
});

test("одновременные регистрации не дают двух админов и двух одинаковых имён", async () => {
  const answers = await Promise.all(Array.from({ length: 4 }, () => person()("POST", "/api/register", { name: "Двойник", password: "password1", invite })));
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409, 409, 409]);
});

test("вход, чужой сайт и перебор", async () => {
  const again = person();
  assert.equal((await again("POST", "/api/login", { name: "ПЕВЕЦ", password: "password2" })).status, 200);
  assert.equal((await again("POST", "/api/logout", {}, { origin: "https://example.com" })).status, 403);
  assert.equal((await again("POST", "/api/logout", {}, { origin: "" })).status, 403);
  assert.equal((await again("POST", "/api/logout", {})).status, 200);
  assert.equal((await again("GET", "/api/songs")).status, 401);
  const thief = person(), tries = [];
  for (let i = 0; i < 12; i++) tries.push((await thief("POST", "/api/login", { name: "Певец", password: `mimo${i}` })).status);
  assert.deepEqual([tries.filter((s) => s === 401).length, tries.filter((s) => s === 429).length], [10, 2]);
  assert.equal((await again("POST", "/api/login", { name: "Певец", password: "password2" })).status, 200, "другим вход не закрыт");
});

test("обычный пользователь ничем не управляет", async () => {
  for (const [method, path] of [["GET", "/api/users"], ["GET", "/api/invite"], ["POST", "/api/invite"], ["POST", "/api/token"], ["DELETE", "/api/songs/demo-gudki"], ["POST", "/api/users/2"], ["DELETE", "/api/users/1"], ["POST", "/api/users/1/password"]]) {
    assert.equal((await user(method, path, method === "POST" ? { role: "admin" } : undefined)).status, 403, `${method} ${path}`);
  }
  assert.equal((await user("POST", "/api/songs", readFileSync(bundle))).status, 403);
});

test("админ загружает песню, пользователь её слушает", async () => {
  const sent = await admin("POST", "/api/songs", readFileSync(bundle));
  assert.deepEqual([sent.status, sent.json], [201, { slug: "demo-gudki", title: "Гудки", artist: "Проверка" }]);
  const [song] = (await user("GET", "/api/songs")).json;
  assert.deepEqual([song.slug, song.voices[0].range], ["demo-gudki", [57, 60, 64]]);
  for (const name of ["song.json", "vocals.m4a", "instrumental.m4a"]) assert.equal((await user("GET", `/songs/demo-gudki/${name}`)).status, 200, name);
  const { headers } = await user("GET", "/songs/demo-gudki/vocals.m4a");
  assert.equal((await user("GET", "/songs/demo-gudki/vocals.m4a", undefined, { headers: { "if-none-match": headers.get("etag") } })).status, 304);
  assert.equal((await admin("POST", "/api/songs", readFileSync(bundle))).status, 409);
  assert.equal((await admin("POST", "/api/songs?replace=1", readFileSync(bundle))).status, 201);
});

test("испорченные файлы не принимаются и мусора не оставляют", async () => {
  const good = readFileSync(bundle), flipped = Buffer.from(good);
  flipped[Math.floor(good.length / 2)] ^= 255;
  const bad = {
    "не zip": Buffer.from("привет".repeat(100)), "пустой": Buffer.alloc(30), "оборван": good.subarray(0, good.length - 500), "байт испорчен": flipped,
    "со сжатием": repack("mode=zipfile.ZIP_DEFLATED"), "чужой путь": repack('f["../../app.db"]=f.pop("vocals.m4a")'), "лишний файл": repack('f["x.html"]=b"x"'),
    "без звука": repack('del f["vocals.m4a"]'), "звук не звук": repack('f["vocals.m4a"]=b"<html>"*50'), "slug наружу": repack('song["slug"]="../x"'),
    "старый формат": repack('song["format"]=1'), "нота-текст": repack('song["voices"][0]["pitch"][5]="x"'), "голос не найден": repack('song["lines"][0]["words"][0]["voices"]=[7]'), "нет слов": repack('song["lines"]=None'),
  };
  for (const [name, body] of Object.entries(bad)) {
    const { status, json } = await admin("POST", "/api/songs?replace=1", body);
    assert.equal(status, 422, `${name}: ${status}`);
    assert.ok(json.error.length > 5, name);
  }
  assert.deepEqual(readdirSync(join(data, "tmp")), []);
  assert.equal((await user("GET", "/songs/demo-gudki/song.json")).status, 200, "прежняя песня цела");
});

test("ключ скрипта загружает песни и больше ничего", async () => {
  const { token } = (await admin("POST", "/api/token", {})).json, key = { headers: { authorization: `Bearer ${token}` }, origin: "" }, script = person();
  assert.equal((await script("GET", "/api/users", undefined, key)).status, 403);
  assert.equal((await script("POST", "/api/invite", {}, key)).status, 403);
  const run = (...args) => { try { return execFileSync("python3", [join(root, "analyzer/pack.py"), join(work, "demo-gudki"), "--upload", site, ...args], { env: { ...process.env, SONG_TOKEN: token }, stdio: "pipe" }).toString(); } catch (error) { return String(error.stderr); } };
  assert.match(run(), /уже есть в каталоге.*--replace/);
  assert.match(run("--replace"), /на сайте/);
});

test("проба голоса хранится у своего человека", async () => {
  assert.equal((await user("POST", "/api/me/voice", { low: 43, comfort: 48, high: 65 })).status, 201);
  assert.equal((await user("POST", "/api/me/voice", { low: 42, comfort: 48, high: 67 })).json.voices.length, 2);
  assert.equal((await user("POST", "/api/me/voice", { low: 60, comfort: 48, high: 67 })).status, 400);
  assert.equal((await user("GET", "/api/me")).json.user.voices[0].high, 67);
  assert.equal((await admin("GET", "/api/me")).json.user.voices.length, 0);
});

test("роли, пароли и последний админ", async () => {
  const people = (await admin("GET", "/api/users")).json, id = (name) => people.find((p) => p.name === name).id;
  assert.ok(people.every((p) => !("password" in p)));
  assert.equal((await admin("POST", `/api/users/${id("Админ")}`, { role: "user" })).status, 409);
  assert.equal((await admin("DELETE", `/api/users/${id("Админ")}`)).status, 409);
  assert.equal((await admin("POST", `/api/users/${id("Певец")}`, { role: "admin" })).status, 200);
  assert.equal((await user("GET", "/api/users")).status, 200, "новая роль действует сразу");
  assert.equal((await admin("POST", `/api/users/${id("Певец")}`, { role: "user" })).status, 200);
  const { password } = (await admin("POST", `/api/users/${id("Певец")}/password`, {})).json;
  assert.equal((await user("GET", "/api/songs")).status, 401, "прежний вход закрыт");
  assert.equal((await user("POST", "/api/login", { name: "Певец", password })).status, 200);
  assert.equal((await user("POST", "/api/me/password", { old: "mimo", password: "password9" })).status, 400);
  assert.equal((await user("POST", "/api/me/password", { old: password, password: "password9" })).status, 200);
  assert.equal((await user("GET", "/api/songs")).status, 200);
  assert.equal((await admin("DELETE", `/api/users/${id("Двойник")}`)).status, 200);
  const old = invite;
  invite = (await admin("POST", "/api/invite", {})).json.invite;
  assert.equal((await person()("POST", "/api/register", { name: "Опоздал", password: "password1", invite: old })).status, 403);
});

test("после перезапуска всё на месте, скопированная на диск песня появляется сама", async () => {
  await stop();
  cpSync(join(data, "songs/demo-gudki"), join(data, "songs/vtoraya"), { recursive: true });
  cpSync(join(data, "songs/demo-gudki/song.json"), join(data, "songs/polovina/song.json"));
  symlinkSync("/etc/hosts", join(data, "songs/vtoraya/x.json"));
  writeFileSync(join(data, "tmp/ostatok.zip"), "x");
  await start({ REGISTRATION: "open" });
  assert.deepEqual((await user("GET", "/api/songs")).json.map((s) => s.slug), ["demo-gudki", "vtoraya"]);
  assert.equal((await user("GET", "/api/me")).json.user.voices.length, 2);
  assert.equal(existsSync(join(data, "tmp/ostatok.zip")), false);
  assert.equal((await user("GET", "/songs/vtoraya/x.json")).status, 404);
  assert.equal((await person()("POST", "/api/register", { name: "Прохожий", password: "password1" })).status, 200, "открытая регистрация");
  assert.equal((await admin("DELETE", "/api/songs/vtoraya")).status, 200);
  assert.equal(existsSync(join(data, "songs/vtoraya")), false);
  assert.ok(!log.includes("Error:"), log);
});
