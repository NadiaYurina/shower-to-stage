// The whole server: accounts, roles, song upload. Starts it on a generated song.   node --test server/tests/*.test.mjs
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

const here = new URL(".", import.meta.url).pathname, root = join(here, "../.."), work = mkdtempSync(join(tmpdir(), "karaoke-"));
const PORT = 5197, site = `http://localhost:${PORT}`, data = join(work, "data"), SETUP = "setup-code-1";
let server, log = "";
const start = async (extra = {}) => {
  server = spawn("node", [join(root, "server/server.mjs")], { env: { ...process.env, PORT, DATA_DIR: data, PUBLIC_DIR: join(work, "public"), SETUP_CODE: SETUP, TRUST_PROXY: "1", ...extra } });
  server.stderr.on("data", (part) => { log += part; });
  await new Promise((done, fail) => { server.stdout.on("data", (part) => { log += part; if (String(part).includes("Listening on port")) done(); }); server.once("exit", () => fail(new Error(log))); });
};
const stop = () => new Promise((done) => { server.removeAllListeners("exit"); server.once("exit", done); server.kill(); });

let visitor = 0;
/** A person with their own address and cookie. */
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
    try { json = JSON.parse(text); } catch { /* not everything is json */ }
    return { status: response.status, json, set, headers: response.headers };
  };
};
const admin = person(), user = person(), stranger = person();
let bundle;
/** Repacks the song with a change: for damaged files. */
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

test("without signing in only the page and the catalog are visible, internal files are not served", async () => {
  assert.deepEqual((await stranger("GET", "/api/me")).json, { user: null, setup: true });
  assert.deepEqual((await stranger("GET", "/api/songs")).json, []);
  for (const path of ["/api/users", "/songs/demo-beeps/song.json", "/api/net"]) assert.equal((await stranger("GET", path)).status, 401, path);
  for (const path of ["/app.db", "/..%2fdata%2fapp.db", "/server.mjs"]) assert.equal((await stranger("GET", path)).status, 404, path);
  assert.equal((await stranger("GET", "/%")).status, 400);
  assert.equal((await stranger("GET", "/")).status, 200);
});

test("the catalog can load local fonts before sign-in", async () => {
  writeFileSync(join(work, "public/type.woff2"), "test");
  const response = await fetch(site + "/type.woff2");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "font/woff2");
  assert.equal(await response.text(), "test");
});

test("the first admin signs up with the code, others freely", async () => {
  assert.equal((await person()("POST", "/api/register", { name: "Sly", password: "password1", code: "" })).status, 403);
  const first = await admin("POST", "/api/register", { name: "Admin", password: "password1", code: SETUP });
  assert.equal(first.json.user.role, "admin");
  assert.match(first.set, /HttpOnly; SameSite=Lax/);
  assert.equal((await person()("POST", "/api/register", { name: "Second", password: "password1", code: SETUP })).json.user.role, "user", "the admin code works once");
  const joined = await user("POST", "/api/register", { name: "Singer", password: "password2" }, { headers: { "x-forwarded-proto": "https" } });
  assert.equal(joined.json.user.role, "user");
  assert.match(joined.set, /Secure/);
  assert.equal((await person()("POST", "/api/register", { name: " singer ", password: "password3" })).status, 409, "names ignore case");
  assert.equal((await person()("POST", "/api/register", { name: "Who", password: "short" })).status, 400);
});

test("parallel sign-ups do not create two people with one name", async () => {
  const answers = await Promise.all(Array.from({ length: 4 }, () => person()("POST", "/api/register", { name: "Double", password: "password1" })));
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409, 409, 409]);
});

test("sign-in, foreign sites and guessing", async () => {
  const again = person();
  assert.equal((await again("POST", "/api/login", { name: "SINGER", password: "password2" })).status, 200);
  assert.equal((await again("POST", "/api/logout", {}, { origin: "https://example.com" })).status, 403);
  assert.equal((await again("POST", "/api/logout", {}, { origin: "" })).status, 403);
  assert.equal((await again("POST", "/api/logout", {})).status, 200);
  assert.equal((await again("GET", "/api/me")).json.user, null);
  const thief = person(), tries = [];
  for (let i = 0; i < 12; i++) tries.push((await thief("POST", "/api/login", { name: "Singer", password: `wrong${i}` })).status);
  assert.deepEqual([tries.filter((s) => s === 401).length, tries.filter((s) => s === 429).length], [10, 2]);
  assert.equal((await again("POST", "/api/login", { name: "Singer", password: "password2" })).status, 200, "others can still sign in");
});

test("one IPv6 network shares one limit, however the address is written", async () => {
  const from = async (ip) => (await person()("POST", "/api/login", { name: "Nobody", password: "wrong" }, { headers: { "x-real-ip": ip } })).status;
  const same = ["2001:db8::1", "2001:db8:0:0:1::", "2001:0db8::2:3:4", "2001:DB8:0:0:a:b:c:d"], seen = [];
  for (let i = 0; i < 11; i++) seen.push(await from(same[i % same.length]));
  assert.deepEqual([seen.filter((s) => s === 401).length, seen.at(-1)], [10, 429]);
  assert.equal(await from("2001:db8:0:1::1"), 401, "another network");
});

test("one address cannot create accounts without end", async () => {
  const eager = person(), seen = [];
  for (let i = 0; i < 11; i++) seen.push((await eager("POST", "/api/register", { name: `Eager ${i}`, password: "password1" })).status);
  assert.deepEqual([seen.filter((s) => s === 200).length, seen.at(-1)], [10, 429]);
});

test("a regular user manages nothing", async () => {
  for (const [method, path] of [["GET", "/api/users"], ["POST", "/api/token"], ["DELETE", "/api/songs/demo-beeps"], ["POST", "/api/songs/demo-beeps"], ["POST", "/api/users/2"], ["DELETE", "/api/users/1"], ["POST", "/api/users/1/password"]]) {
    assert.equal((await user(method, path, method === "POST" ? { role: "admin" } : undefined)).status, 403, `${method} ${path}`);
  }
  assert.equal((await user("POST", "/api/songs")).status, 403);
});

test("an admin uploads a song, a user listens to it", async () => {
  const sent = await admin("POST", "/api/songs", readFileSync(bundle));
  assert.deepEqual([sent.status, sent.json], [201, { slug: "demo-beeps", title: "Beeps", artist: "Demo" }]);
  const [song] = (await user("GET", "/api/songs")).json;
  assert.deepEqual([song.slug, song.voices[0].range], ["demo-beeps", [57, 60, 64]]);
  for (const name of ["song.json", "vocals.m4a", "instrumental.m4a"]) assert.equal((await user("GET", `/songs/demo-beeps/${name}`)).status, 200, name);
  const { headers } = await user("GET", "/songs/demo-beeps/vocals.m4a");
  assert.equal((await user("GET", "/songs/demo-beeps/vocals.m4a", undefined, { headers: { "if-none-match": headers.get("etag") } })).status, 304);
  assert.equal((await admin("POST", "/api/songs", readFileSync(bundle))).status, 409);
  assert.equal((await admin("POST", "/api/songs?replace=1", readFileSync(bundle))).status, 201);
});

test("a guest sings only open songs, favorites need an account", async () => {
  const guest = person(), song = "/songs/demo-beeps/song.json";
  assert.deepEqual((await guest("GET", "/api/songs")).json.map((s) => [s.slug, s.open]), [["demo-beeps", true]]);
  assert.equal((await guest("GET", song)).status, 200, "a song is open from the start");
  assert.equal((await admin("POST", "/api/songs/demo-beeps", { open: false })).status, 200);
  assert.equal((await guest("GET", song)).status, 401);
  assert.equal((await admin("POST", "/api/songs?replace=1", readFileSync(bundle))).status, 201);
  assert.equal((await guest("GET", song)).status, 401, "a new version stays closed");
  assert.equal((await user("GET", song)).status, 200);
  assert.equal((await admin("POST", "/api/songs/demo-beeps", { open: true })).status, 200);
  assert.equal((await guest("GET", song)).status, 200);
  assert.equal((await admin("POST", "/api/songs/none", { open: true })).status, 404);
  assert.equal((await guest("POST", "/api/me/voice", { low: 43, comfort: 48, high: 65 })).status, 401);
  assert.equal((await guest("POST", "/api/me/favorites", { slug: "demo-beeps", on: true })).status, 401);
  assert.deepEqual((await user("POST", "/api/me/favorites", { slug: "none", on: true })).json, { favorites: [] });
  assert.deepEqual((await user("POST", "/api/me/favorites", { slug: "demo-beeps", on: true })).json, { favorites: ["demo-beeps"] });
  assert.deepEqual((await user("GET", "/api/me")).json.user.favorites, ["demo-beeps"]);
  assert.deepEqual((await admin("GET", "/api/me")).json.user.favorites, []);
  assert.deepEqual((await user("POST", "/api/me/favorites", { slug: "demo-beeps", on: false })).json, { favorites: [] });
});

test("damaged files are refused and leave nothing behind", async () => {
  const good = readFileSync(bundle), flipped = Buffer.from(good);
  flipped[Math.floor(good.length / 2)] ^= 255;
  const bad = {
    "not a zip": Buffer.from("hello".repeat(100)), "empty": Buffer.alloc(30), "cut short": good.subarray(0, good.length - 500), "one byte damaged": flipped,
    "compressed": repack("mode=zipfile.ZIP_DEFLATED"), "path outside": repack('f["../../app.db"]=f.pop("vocals.m4a")'), "extra file": repack('f["x.html"]=b"x"'),
    "no audio": repack('del f["vocals.m4a"]'), "audio is not audio": repack('f["vocals.m4a"]=b"<html>"*50'), "slug outside": repack('song["slug"]="../x"'),
    "old format": repack('song["format"]=1'), "note is text": repack('song["voices"][0]["pitch"][5]="x"'), "unknown voice": repack('song["lines"][0]["words"][0]["voices"]=[7]'), "audio cut short": repack('f["vocals.m4a"]=f["vocals.m4a"][:-900]'), "no lines": repack('song["lines"]=None'),
  };
  for (const [name, body] of Object.entries(bad)) {
    const { status, json } = await admin("POST", "/api/songs?replace=1", body);
    assert.equal(status, 422, `${name}: ${status}`);
    assert.ok(json.error.length > 5, name);
  }
  assert.deepEqual(readdirSync(join(data, "tmp")), []);
  assert.equal((await user("GET", "/songs/demo-beeps/song.json")).status, 200, "the previous song is intact");
});

test("a script key uploads songs and nothing else", async () => {
  const { token } = (await admin("POST", "/api/token", {})).json, key = { headers: { authorization: `Bearer ${token}` }, origin: "" }, script = person();
  assert.equal((await script("GET", "/api/users", undefined, key)).status, 403);
  assert.equal((await script("POST", "/api/token", {}, key)).status, 403);
  await admin("POST", "/api/songs/demo-beeps", { open: false });
  assert.equal((await script("GET", "/songs/demo-beeps/song.json", undefined, key)).status, 401);
  await admin("POST", "/api/songs/demo-beeps", { open: true });
  const run = (...args) => { try { return execFileSync("python3", [join(root, "analyzer/pack.py"), join(work, "demo-beeps"), "--upload", site, ...args], { env: { ...process.env, SONG_TOKEN: token }, stdio: "pipe" }).toString(); } catch (error) { return String(error.stderr); } };
  assert.match(run(), /already in the catalog.*--replace/);
  assert.match(run("--replace"), /uploaded/);
});

test("a voice test is stored for its own person", async () => {
  assert.equal((await user("POST", "/api/me/voice", { low: 43, comfort: 48, high: 65 })).status, 201);
  assert.equal((await user("POST", "/api/me/voice", { low: 42, comfort: 48, high: 67 })).json.voices.length, 2);
  assert.equal((await user("POST", "/api/me/voice", { low: 60, comfort: 48, high: 67 })).status, 400);
  assert.equal((await user("GET", "/api/me")).json.user.voices[0].high, 67);
  assert.equal((await admin("GET", "/api/me")).json.user.voices.length, 0);
});

test("roles, passwords and the last admin", async () => {
  const people = (await admin("GET", "/api/users")).json, id = (name) => people.find((p) => p.name === name).id;
  assert.ok(people.every((p) => !("password" in p)));
  assert.equal((await admin("POST", `/api/users/${id("Admin")}`, { role: "user" })).status, 409);
  assert.equal((await admin("DELETE", `/api/users/${id("Admin")}`)).status, 409);
  assert.equal((await admin("POST", `/api/users/${id("Singer")}`, { role: "admin" })).status, 200);
  assert.equal((await user("GET", "/api/users")).status, 200, "the new role works at once");
  assert.equal((await admin("POST", `/api/users/${id("Singer")}`, { role: "user" })).status, 200);
  const { password } = (await admin("POST", `/api/users/${id("Singer")}/password`, {})).json;
  assert.equal((await user("GET", "/api/me")).json.user, null, "the previous session is closed");
  assert.equal((await user("POST", "/api/login", { name: "Singer", password })).status, 200);
  assert.equal((await user("POST", "/api/me/password", { old: "wrong", password: "password9" })).status, 400);
  assert.equal((await user("POST", "/api/me/password", { old: password, password: "password9" })).status, 200);
  assert.equal((await user("GET", "/api/songs")).status, 200);
  assert.equal((await admin("DELETE", `/api/users/${id("Double")}`)).status, 200);
});

test("losing the role stops an upload that has already started", async () => {
  const boss = person(), { user: { id } } = (await boss("POST", "/api/register", { name: "Boss", password: "password1" })).json;
  await admin("POST", `/api/users/${id}`, { role: "admin" });
  const { token } = (await boss("POST", "/api/token", {})).json, file = readFileSync(bundle);
  const slow = new ReadableStream({ async start(out) { out.enqueue(file.subarray(0, 5000)); await new Promise((done) => setTimeout(done, 300)); out.enqueue(file.subarray(5000)); out.close(); } });
  const sending = fetch(`${site}/api/songs?replace=1`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: slow, duplex: "half" });
  await new Promise((done) => setTimeout(done, 100));
  assert.equal((await admin("POST", `/api/users/${id}`, { role: "user" })).status, 200);
  assert.equal((await sending).status, 403);
});

test("an interrupted replacement gives the previous song back", async () => {
  await stop();
  renameSync(join(data, "songs/demo-beeps"), join(data, "songs/.old-demo-beeps"));
  await start();
  assert.deepEqual((await user("GET", "/api/songs")).json.map((s) => s.slug), ["demo-beeps"]);
  assert.deepEqual(readdirSync(join(data, "songs")), ["demo-beeps"]);
  // Stopped while the new version was half there.
  await stop();
  renameSync(join(data, "songs/demo-beeps"), join(data, "songs/.old-demo-beeps"));
  cpSync(join(data, "songs/.old-demo-beeps/song.json"), join(data, "songs/demo-beeps/song.json"));
  await start();
  assert.equal((await user("GET", "/songs/demo-beeps/vocals.m4a")).status, 200);
  assert.deepEqual(readdirSync(join(data, "songs")), ["demo-beeps"]);
});

test("everything survives a restart, a song copied to the disk appears by itself", async () => {
  await stop();
  cpSync(join(data, "songs/demo-beeps"), join(data, "songs/second"), { recursive: true });
  cpSync(join(data, "songs/demo-beeps/song.json"), join(data, "songs/half/song.json"));
  symlinkSync("/etc/hosts", join(data, "songs/second/x.json"));
  writeFileSync(join(data, "tmp/leftover.zip"), "x");
  await start();
  assert.deepEqual((await user("GET", "/api/songs")).json.map((s) => s.slug), ["demo-beeps", "second"]);
  assert.equal((await user("GET", "/api/me")).json.user.voices.length, 2);
  assert.equal(existsSync(join(data, "tmp/leftover.zip")), false);
  assert.equal((await user("GET", "/songs/second/x.json")).status, 404);
  assert.equal((await person()("POST", "/api/register", { name: "Passerby", password: "password1" })).status, 200);
  assert.equal((await admin("DELETE", "/api/songs/second")).status, 200);
  assert.equal(existsSync(join(data, "songs/second")), false);
  assert.ok(!log.includes("Error:"), log);
});
