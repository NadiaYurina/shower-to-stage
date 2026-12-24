// The server: page, accounts, songs and voice tests. No external dependencies, needs Node 24+.
// Settings are environment variables, see docs/deploy.md.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { pipeline } from "node:stream";
import { pipeline as pipelineAsync } from "node:stream/promises";
import { gzipSync } from "node:zlib";
import { BundleError, FILES, SLUG, unpack } from "./bundle.mjs";
import { describe, summary } from "./catalog.mjs";
import { code, Store } from "./db.mjs";

const { PORT = "3000", TRUST_PROXY = "", MAX_SONG_MB = "200" } = process.env;
const DATA = resolve(process.env.DATA_DIR ?? "data"), PUBLIC = resolve(process.env.PUBLIC_DIR ?? "public");
const SONGS = join(DATA, "songs"), TEMP = join(DATA, "tmp"), MAX_SONG = Number(MAX_SONG_MB) * 1024 * 1024;
if (!(MAX_SONG > 0)) throw new Error("MAX_SONG_MB must be a number above zero");

mkdirSync(DATA, { recursive: true });
// In the container we start as root only to take over the mounted disk: hosting providers give it to root.
if (process.getuid?.() === 0 && process.env.RUN_AS) {
  const [uid, gid] = process.env.RUN_AS.split(":").map(Number);
  execFileSync("chown", ["-R", `${uid}:${gid}`, DATA]);
  process.setgroups([]);
  process.setgid(gid);
  process.setuid(uid);
}
mkdirSync(SONGS, { recursive: true });
/** While a song is being replaced, its previous version waits here. If the server stopped halfway, it goes back. */
const previous = (slug) => join(SONGS, `.old-${slug}`);
for (const name of readdirSync(SONGS).filter((name) => name.startsWith(".old-"))) {
  const place = join(SONGS, name.slice(5)), complete = FILES.every((file) => existsSync(join(place, file)));
  if (!complete) rmSync(place, { recursive: true, force: true });
  if (complete) rmSync(join(SONGS, name), { recursive: true, force: true }); else renameSync(join(SONGS, name), place);
}
rmSync(TEMP, { recursive: true, force: true });
mkdirSync(TEMP);

const store = new Store(join(DATA, "app.db"));
// The songs folder wins over the database: songs can simply be copied to the disk and appear after a restart.
const present = new Set();
for (const slug of readdirSync(SONGS).filter((name) => SLUG.test(name))) {
  try {
    if (!FILES.every((name) => existsSync(join(SONGS, slug, name)))) throw new Error("files are missing");
    store.saveSong(describe(slug, join(SONGS, slug, "song.json")));
    present.add(slug);
  } catch (error) { console.error(`Song ${slug} skipped: ${error.message}`); }
}
for (const { slug } of store.songs()) if (!present.has(slug)) store.removeSong(slug);

/** The code for the first admin: until there is one, only someone who sees the settings or the server log can take control. */
const setupCode = process.env.SETUP_CODE || code(16);
if (!store.hasAdmin) console.log(`No admin yet. Sign up on the site with the code: ${process.env.SETUP_CODE ? "see the SETUP_CODE variable" : setupCode}`);

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".m4a": "audio/mp4", ".webp": "image/webp", ".png": "image/png", ".woff2": "font/woff2" };
/** Already compressed: gzip would only waste time. */
const COMPRESSED = new Set([".m4a", ".webp", ".png", ".woff2"]);
const COOKIE = "session";
const same = (a, b) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

/** A refusal with a text a person can understand. */
class Refusal extends Error { constructor(status, text) { super(text); this.status = status; } }
const refuse = (status, text) => { throw new Refusal(status, text); };

/** One IPv6 household has a whole /64 of addresses, so they count as one. "::" stands for any number of zero groups. */
function network(ip) {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail] = ip.toLowerCase().split("%")[0].split("::").map((part) => (part ? part.split(":") : []));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(":");
}

/** Failed sign-ins and all sign-ups: at most TRIES per address in WINDOW ms. There is no limit per name: a stranger could use it to lock out the admin. */
const TRIES = 10, WINDOW = 10 * 60_000, BUSY = 8, REMEMBERED = 20_000;
const failures = new Map();
let checking = 0;
/** Password checks are slow on purpose, so the attempt is counted up front: parallel requests cannot get around the limit. */
async function guarded(ip, work, refund = true) {
  const from = network(ip), now = Date.now();
  let seen = failures.get(from);
  if (!seen || seen.until < now) {
    seen = { count: 0, until: now + WINDOW };
    // The oldest go first, so memory stays bounded however many addresses there are.
    failures.delete(from);
    if (failures.size >= REMEMBERED) failures.delete(failures.keys().next().value);
    failures.set(from, seen);
  }
  if (seen.count >= TRIES) refuse(429, "Too many attempts, wait 10 minutes.");
  if (checking >= BUSY) refuse(429, "The server is busy, try again in a few seconds.");
  seen.count++;
  checking++;
  try {
    const result = await work();
    if (refund) seen.count--;
    return result;
  } finally { checking--; }
}

/** The address from a header is trusted only when our own proxy is known to be in front. */
const address = (req) => String((TRUST_PROXY && req.headers["x-real-ip"]) || req.socket.remoteAddress);

function signedIn(req) {
  const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
  if (token) return { user: store.session(token, "token"), token: true };
  const key = (req.headers.cookie ?? "").split(/; */).find((part) => part.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
  return { user: key && store.session(key, "web"), key, token: false };
}

/** With a cookie, changes are accepted only from our own page. */
function ownPage(req) {
  try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
}

const JSON_BYTES = 10_000;
async function body(req) {
  if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) refuse(415, "JSON is required.");
  const parts = [];
  let size = 0;
  for await (const part of req) { if ((size += part.length) > JSON_BYTES) refuse(413, "The request is too large."); parts.push(part); }
  try {
    const value = JSON.parse(Buffer.concat(parts).toString());
    if (value && typeof value === "object") return value;
  } catch { /* below */ }
  return refuse(400, "The request cannot be read.");
}

function send(res, status, value, headers = {}) {
  res.writeHead(status, { "Content-Type": TYPES[".json"], "Cache-Control": "no-store", ...headers });
  res.end(JSON.stringify(value));
}

function cookie(req, key, seconds) {
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  return { "Set-Cookie": `${COOKIE}=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure}` };
}

const checkPassword = (password) => {
  if (typeof password !== "string" || password.length < 8 || password.length > 200) refuse(400, "Password: 8 to 200 characters.");
  return password;
};
const about = (user) => ({ id: user.id, name: user.name, role: user.role, voices: store.voices(user.id), favorites: store.favorites(user.id) });
const enter = (req, res, user, { key, seconds } = store.startSession(user.id)) => {
  send(res, 200, { user: about(user) }, cookie(req, key, seconds));
};

async function register(req, res, { name, password, code: given }) {
  if (typeof name !== "string" || !/^[\p{L}\p{N}][\p{L}\p{N} ._-]{1,39}$/u.test(name.trim())) refuse(400, "Name: 2 to 40 letters or digits.");
  checkPassword(password);
  const user = await guarded(address(req), async () => {
    const first = !store.hasAdmin;
    const allowed = () => !first || (!store.hasAdmin && typeof given === "string" && same(given.trim(), setupCode));
    if (!allowed()) refuse(403, "An admin must sign up first: the code is in the server log.");
    return await store.addUser(name, password, first ? "admin" : "user", allowed) ?? refuse(409, "This name is already taken.");
  }, false);
  enter(req, res, user);
}

async function login(req, res, { name, password }) {
  if (typeof name !== "string" || typeof password !== "string" || password.length > 200) refuse(400, "Name and password are required.");
  const { user, session } = await guarded(address(req), async () => {
    const user = await store.checkUser(name, password), session = user && store.signIn(user);
    return session ? { user, session } : refuse(401, "Wrong name or password.");
  });
  enter(req, res, user, session);
}

/** Receives a song: first the whole file to disk, then the checks, and only a complete song replaces the old one. */
let uploading = 0;
async function upload(req, res, replace) {
  const size = Number(req.headers["content-length"] ?? 0);
  if (size > MAX_SONG) refuse(413, `The file is larger than ${MAX_SONG_MB} MB.`);
  if (uploading >= 2) refuse(429, "Two songs are already being uploaded, please wait.");
  uploading++;
  const work = join(TEMP, randomBytes(8).toString("hex")), file = `${work}.zip`;
  try {
    let got = 0;
    await pipelineAsync(req, async function* (parts) { for await (const part of parts) { if ((got += part.length) > MAX_SONG) refuse(413, `The file is larger than ${MAX_SONG_MB} MB.`); yield part; } }, createWriteStream(file));
    const song = await unpack(file, work), { slug } = song, place = join(SONGS, slug), entry = summary(slug, song);
    // The upload takes minutes: the role may have been taken away meanwhile. Nothing below waits, so it cannot change again.
    const { user } = signedIn(req);
    if (!user) refuse(401, "Sign in again.");
    if (user.role !== "admin") refuse(403, "Only an admin can do this.");
    if (existsSync(place) && !replace) refuse(409, `“${entry.title}” is already in the catalog.`);
    const old = previous(slug), replaced = existsSync(place);
    if (replaced) renameSync(place, old);
    try {
      renameSync(work, place);
      store.saveSong(entry, user.id);
    } catch (error) {
      // Moved away in one step, not deleted in place: a stop halfway must not leave half a song there.
      if (existsSync(place)) renameSync(place, work);
      if (replaced) renameSync(old, place);
      throw error;
    }
    rmSync(old, { recursive: true, force: true });
    send(res, 201, { slug, title: entry.title, artist: entry.artist });
  } finally {
    uploading--;
    for (const path of [file, work]) rmSync(path, { recursive: true, force: true });
  }
}

const isNote = (midi) => Number.isInteger(midi) && midi >= 30 && midi <= 100;

/** Everything under /api/. Permissions are decided here; the page only hides the buttons. */
async function api(req, res, path, query) {
  const route = `${req.method} ${path.replace(/^\/api\/(songs|users)\/[^/]+/, "/api/$1/:id")}`, id = path.split("/")[3];
  // The body is read before the permission check: from the check to the change nothing waits.
  const small = req.method === "POST" && route !== "POST /api/songs" ? await body(req) : {};
  const { user, key, token } = signedIn(req);
  if (req.method !== "GET" && !token && !ownPage(req)) refuse(403, "Reload the page.");
  if (route === "GET /api/me") return send(res, 200, { user: user ? about(user) : null, setup: !store.hasAdmin });
  if (route === "POST /api/register") return register(req, res, small);
  if (route === "POST /api/login") return login(req, res, small);
  // The catalog is visible to everyone; whether a song plays without signing in is decided per song.
  if (route === "GET /api/songs") return send(res, 200, store.songs());
  if (!user) refuse(401, "Sign in again.");
  // A script key can only upload songs: a leaked key cannot create a new admin.
  if (token && route !== "POST /api/songs") refuse(403, "This key can only upload songs.");
  switch (route) {
    case "POST /api/logout": store.endSession(key); return send(res, 200, {}, cookie(req, "", 0));
    case "POST /api/me/voice": {
      const { low, comfort, high } = small;
      if (![low, comfort, high].every(isNote) || low > comfort || comfort > high) refuse(400, "The voice range is malformed.");
      store.addVoice(user.id, { low, comfort, high });
      return send(res, 201, { voices: store.voices(user.id) });
    }
    case "POST /api/me/favorites": {
      const { slug, on } = small;
      if (typeof slug !== "string" || typeof on !== "boolean") refuse(400, "The request cannot be read.");
      store.setFavorite(user.id, slug, on);
      return send(res, 200, { favorites: store.favorites(user.id) });
    }
    case "POST /api/me/password": {
      const { old, password } = small;
      checkPassword(password);
      if (typeof old !== "string" || old.length > 200) refuse(400, "The old password is wrong.");
      await guarded(address(req), async () => await store.checkUser(user.name, old) ?? refuse(400, "The old password is wrong."));
      if (!await store.setPassword(user.id, password, () => signedIn(req).user?.id === user.id)) refuse(401, "Sign in again.");
      return enter(req, res, user);
    }
  }
  if (user.role !== "admin") refuse(403, "Only an admin can do this.");
  switch (route) {
    case "POST /api/songs": return upload(req, res, query.get("replace") === "1");
    case "POST /api/songs/:id": {
      if (typeof small.open !== "boolean") refuse(400, "The request cannot be read.");
      if (!store.openSong(id, small.open)) refuse(404, "There is no such song.");
      return send(res, 200, {});
    }
    case "DELETE /api/songs/:id": {
      if (!SLUG.test(id) || !store.removeSong(id)) refuse(404, "There is no such song.");
      const gone = join(TEMP, randomBytes(8).toString("hex"));
      if (existsSync(join(SONGS, id))) renameSync(join(SONGS, id), gone);
      rmSync(gone, { recursive: true, force: true });
      return send(res, 200, {});
    }
    case "GET /api/users": return send(res, 200, store.users());
    case "POST /api/users/:id": {
      const { role } = small;
      if (!["user", "admin"].includes(role)) refuse(400, "Role: user or admin.");
      if (!store.setRole(Number(id), role)) refuse(409, "The last admin cannot be removed.");
      return send(res, 200, {});
    }
    case "DELETE /api/users/:id":
      if (!store.removeUser(Number(id))) refuse(409, "There is no such user, or this is the last admin.");
      return send(res, 200, {});
    case "POST /api/users/:id/password": {
      const password = code(12);
      if (!await store.setPassword(Number(id), password, () => signedIn(req).user?.role === "admin")) refuse(404, "There is no such user.");
      return send(res, 200, { password });
    }
    case "POST /api/token": return send(res, 201, { token: store.startSession(user.id, "token").key });
  }
  refuse(404, "There is no such address.");
}

/** A real file inside root, or null: a link to the outside does not count. */
function inside(root, path) {
  try {
    const full = realpathSync(resolve(root, "." + path)), info = statSync(full);
    return full.startsWith(realpathSync(root) + sep) && info.isFile() ? { full, info } : null;
  } catch { return null; }
}

const packed = new Map(), PACKED = 60;
/** A compressed file from memory; checked by etag, so an updated file is compressed again. */
function gzipped(full, etag) {
  const ready = packed.get(full)?.etag === etag ? packed.get(full) : { etag, body: gzipSync(readFileSync(full)) };
  // Recently used ones go last; the oldest are dropped so that memory does not grow with the catalog.
  packed.delete(full);
  packed.set(full, ready);
  if (packed.size > PACKED) packed.delete(packed.keys().next().value);
  return ready.body;
}

function file(req, res, root, path) {
  const type = TYPES[extname(path)], found = type && inside(root, path);
  if (!found) { res.writeHead(404); return res.end(); }
  const { full, info } = found, etag = `"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`;
  // private: a copy stays only in the browser of the person who signed in.
  const headers = { "Content-Type": type, ETag: etag, "Cache-Control": "private, no-cache", Vary: "Accept-Encoding" };
  if (req.headers["if-none-match"] === etag) { res.writeHead(304, headers); return res.end(); }
  const small = !COMPRESSED.has(extname(path)) && /\bgzip\b(?!;q=0(\.0*)?\b)/.test(req.headers["accept-encoding"] ?? "") ? gzipped(full, etag) : null;
  res.writeHead(200, { ...headers, "Content-Length": small?.length ?? info.size, ...(small && { "Content-Encoding": "gzip" }) });
  if (req.method === "HEAD" || small) return res.end(req.method === "HEAD" ? undefined : small);
  // Someone closing the tab is normal; the file is closed automatically.
  pipeline(createReadStream(full), res, () => {});
}

const server = createServer(async (req, res) => {
  try {
    res.setHeader("X-Robots-Tag", "noindex");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    // Not no-referrer: with it the browser hides Origin even on requests from our own page.
    res.setHeader("Referrer-Policy", "same-origin");
    const url = new URL(req.url, "http://site"), path = decodeURIComponent(url.pathname);
    if (path === "/health") return res.end("ok");
    if (path.startsWith("/api/")) return await api(req, res, path, url.searchParams);
    if (req.method !== "GET" && req.method !== "HEAD") refuse(405, "This method is not allowed.");
    if (path.startsWith("/songs/")) {
      // A script key does not open songs: it only uploads them.
      const { user, token } = signedIn(req), [, , slug, name, ...rest] = path.split("/");
      if ((!user || token) && !store.isOpen(slug)) refuse(401, "Sign in to open this song.");
      if (!SLUG.test(slug) || !FILES.includes(name) || rest.length) refuse(404, "There is no such song.");
      return file(req, res, SONGS, `/${slug}/${name}`);
    }
    return file(req, res, PUBLIC, path === "/" ? "/index.html" : path);
  } catch (error) {
    // Refused before reading the whole request: the connection cannot be reused.
    if (!req.complete && !res.headersSent) res.setHeader("Connection", "close");
    const status = error instanceof Refusal ? error.status : error instanceof BundleError ? 422 : error instanceof URIError || error.code === "ERR_INVALID_URL" ? 400 : 500;
    if (status === 500 && error.code !== "ERR_STREAM_PREMATURE_CLOSE") console.error(error);
    if (res.headersSent || res.destroyed) return res.destroy();
    send(res, status, { error: status === 500 ? "Something broke on the server." : status === 400 && !(error instanceof Refusal) ? "Bad address." : error.message });
  }
});
// A large song takes long on a slow network; silent connections are closed after two minutes.
server.requestTimeout = 30 * 60_000;
server.setTimeout(120_000).listen(Number(PORT), () => console.log(`Listening on port ${PORT}, songs: ${store.songs().length}`));
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => {
  server.close(() => { store.close(); process.exit(0); });
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 5000).unref();
});
