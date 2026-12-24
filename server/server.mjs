// Сервер караоке: страница, вход, песни и пробы голоса. Без внешних зависимостей, нужен Node 24+.
// Настройки - переменные окружения, они описаны в docs/deploy.md.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { pipeline } from "node:stream";
import { pipeline as pipelineAsync } from "node:stream/promises";
import { gzipSync } from "node:zlib";
import { BundleError, FILES, SLUG, unpack } from "./bundle.mjs";
import { describe } from "./catalog.mjs";
import { code, Store } from "./db.mjs";

const { PORT = "3000", REGISTRATION = "invite", TRUST_PROXY = "", MAX_SONG_MB = "200" } = process.env;
const DATA = resolve(process.env.DATA_DIR ?? "data"), PUBLIC = resolve(process.env.PUBLIC_DIR ?? "public");
const SONGS = join(DATA, "songs"), TEMP = join(DATA, "tmp"), MAX_SONG = Number(MAX_SONG_MB) * 1024 * 1024;
if (!["invite", "open"].includes(REGISTRATION)) throw new Error("REGISTRATION: invite или open");
if (!(MAX_SONG > 0)) throw new Error("MAX_SONG_MB должно быть числом больше нуля");

mkdirSync(DATA, { recursive: true });
// В контейнере стартуем от root только затем, чтобы забрать себе подключённый диск: хостинги отдают его root.
if (process.getuid?.() === 0 && process.env.RUN_AS) {
  const [uid, gid] = process.env.RUN_AS.split(":").map(Number);
  if (statSync(DATA).uid !== uid) execFileSync("chown", ["-R", `${uid}:${gid}`, DATA]);
  process.setgroups([]);
  process.setgid(gid);
  process.setuid(uid);
}
mkdirSync(SONGS, { recursive: true });
rmSync(TEMP, { recursive: true, force: true });
mkdirSync(TEMP);

const store = new Store(join(DATA, "app.db"));
// Папка с песнями главнее базы: их можно просто скопировать на диск, и после перезапуска они в каталоге.
const present = new Set();
for (const slug of readdirSync(SONGS).filter((name) => SLUG.test(name))) {
  try {
    if (!FILES.every((name) => existsSync(join(SONGS, slug, name)))) throw new Error("не хватает файлов");
    store.saveSong(describe(slug, join(SONGS, slug, "song.json")));
    present.add(slug);
  } catch (error) { console.error(`Песня ${slug} пропущена: ${error.message}`); }
}
for (const { slug } of store.songs()) if (!present.has(slug)) store.removeSong(slug);

/** Код для первого админа: пока его нет, управлять сайтом может только тот, кто видит настройки или журнал сервера. */
const setupCode = process.env.SETUP_CODE || code(16);
if (!store.hasAdmin) console.log(`Админа ещё нет. Зарегистрируйтесь на сайте с кодом: ${process.env.SETUP_CODE ? "он в переменной SETUP_CODE" : setupCode}`);

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".m4a": "audio/mp4" };
const COOKIE = "session";
const same = (a, b) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

/** Отказ с понятным человеку текстом. */
class Refusal extends Error { constructor(status, text) { super(text); this.status = status; } }
const refuse = (status, text) => { throw new Refusal(status, text); };

/** Неудачные входы и регистрации за последние WINDOW мс: не больше TRIES с адреса и ALL_TRIES со всех вместе. */
const TRIES = 10, ALL_TRIES = 200, WINDOW = 10 * 60_000, BUSY = 8;
let failures = [], checking = 0;
/** Проверка пароля долгая нарочно, поэтому попытку занимаем заранее: одновременные запросы не обойдут лимит. */
async function guarded(ip, work) {
  failures = failures.filter((f) => f.at > Date.now() - WINDOW);
  if (failures.length >= ALL_TRIES || failures.filter((f) => f.ip === ip).length >= TRIES || checking >= BUSY) refuse(429, "Слишком много попыток, подождите 10 минут.");
  const attempt = { ip, at: Date.now() };
  failures.push(attempt);
  checking++;
  try {
    const result = await work();
    failures = failures.filter((f) => f !== attempt);
    return result;
  } finally { checking--; }
}

/** Адресу из заголовка верим, только если перед нами точно стоит свой прокси. */
const address = (req) => String((TRUST_PROXY && (req.headers["x-real-ip"] ?? req.headers["x-forwarded-for"]?.split(",").at(-1)?.trim())) || req.socket.remoteAddress);

function signedIn(req) {
  const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
  if (token) return { user: store.session(token, "token"), token: true };
  const key = (req.headers.cookie ?? "").split(/; */).find((part) => part.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
  return { user: key && store.session(key, "web"), key, token: false };
}

/** Менять что-либо по cookie можно только со своей страницы. */
function ownPage(req) {
  try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
}

const JSON_BYTES = 10_000;
async function body(req) {
  if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) refuse(415, "Нужен JSON.");
  const parts = [];
  let size = 0;
  for await (const part of req) { if ((size += part.length) > JSON_BYTES) refuse(413, "Слишком большой запрос."); parts.push(part); }
  try {
    const value = JSON.parse(Buffer.concat(parts).toString());
    if (value && typeof value === "object") return value;
  } catch { /* ниже */ }
  return refuse(400, "Запрос не читается.");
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
  if (typeof password !== "string" || password.length < 8 || password.length > 200) refuse(400, "Пароль: от 8 до 200 знаков.");
  return password;
};
const about = (user) => ({ id: user.id, name: user.name, role: user.role, voices: store.voices(user.id) });
const enter = (req, res, user) => {
  const { key, seconds } = store.startSession(user.id);
  send(res, 200, { user: about(user) }, cookie(req, key, seconds));
};

async function register(req, res) {
  const { name, password, invite } = await body(req);
  if (typeof name !== "string" || !/^[\p{L}\p{N}][\p{L}\p{N} ._-]{1,39}$/u.test(name.trim())) refuse(400, "Имя: от 2 до 40 букв или цифр.");
  checkPassword(password);
  const given = typeof invite === "string" ? invite.trim() : "";
  const user = await guarded(address(req), async () => {
    const first = !store.hasAdmin;
    const allowed = () => (first ? !store.hasAdmin && same(given, setupCode) : REGISTRATION === "open" || same(given, store.invite()));
    if (!allowed()) refuse(403, first ? "Сначала должен войти админ: нужен код из журнала сервера." : "Код приглашения не подошёл.");
    return await store.addUser(name, password, first ? "admin" : "user", allowed) ?? refuse(409, "Такое имя уже занято.");
  });
  enter(req, res, user);
}

async function login(req, res) {
  const { name, password } = await body(req);
  if (typeof name !== "string" || typeof password !== "string" || password.length > 200) refuse(400, "Нужны имя и пароль.");
  enter(req, res, await guarded(address(req), async () => await store.checkUser(name, password) ?? refuse(401, "Имя или пароль не подошли.")));
}

/** Приём песни: сначала целиком на диск, потом проверка, и только целая песня заменяет прежнюю. */
let uploading = 0;
async function upload(req, res, user, replace) {
  const size = Number(req.headers["content-length"] ?? 0);
  if (size > MAX_SONG) refuse(413, `Файл больше ${MAX_SONG_MB} МБ.`);
  if (uploading >= 2) refuse(429, "Уже загружаются две песни, подождите.");
  uploading++;
  const work = join(TEMP, randomBytes(8).toString("hex")), file = `${work}.zip`;
  try {
    let got = 0;
    await pipelineAsync(req, async function* (parts) { for await (const part of parts) { if ((got += part.length) > MAX_SONG) refuse(413, `Файл больше ${MAX_SONG_MB} МБ.`); yield part; } }, createWriteStream(file));
    const { slug } = await unpack(file, work), place = join(SONGS, slug), entry = { ...describe(slug, join(work, "song.json")) };
    if (existsSync(place) && !replace) refuse(409, `Песня «${entry.title}» уже есть в каталоге.`);
    if (existsSync(place)) renameSync(place, `${work}.old`);
    try { renameSync(work, place); } catch (error) { if (existsSync(`${work}.old`)) renameSync(`${work}.old`, place); throw error; }
    store.saveSong(entry, user.id);
    send(res, 201, { slug, title: entry.title, artist: entry.artist });
  } finally {
    uploading--;
    for (const path of [file, work, `${work}.old`]) rmSync(path, { recursive: true, force: true });
  }
}

const isNote = (midi) => Number.isInteger(midi) && midi >= 30 && midi <= 100;

/** Всё под /api/. Кому что можно, решается здесь, а страница только прячет лишние кнопки. */
async function api(req, res, path, query) {
  const { user, key, token } = signedIn(req), route = `${req.method} ${path.replace(/^\/api\/(songs|users)\/[^/]+/, "/api/$1/:id")}`, id = path.split("/")[3];
  if (req.method !== "GET" && !token && !ownPage(req)) refuse(403, "Откройте страницу заново.");
  if (route === "GET /api/me") return send(res, 200, { user: user ? about(user) : null, setup: !store.hasAdmin, registration: REGISTRATION });
  if (route === "POST /api/register") return register(req, res);
  if (route === "POST /api/login") return login(req, res);
  if (!user) refuse(401, "Войдите ещё раз.");
  // Ключ скрипта умеет только загружать песни: из утёкшего ключа нельзя сделать нового админа.
  if (token && !["GET /api/songs", "POST /api/songs"].includes(route)) refuse(403, "Этим ключом можно только загружать песни.");
  switch (route) {
    case "GET /api/songs": return send(res, 200, store.songs());
    case "POST /api/logout": store.endSession(key); return send(res, 200, {}, cookie(req, "", 0));
    case "POST /api/me/voice": {
      const { low, comfort, high } = await body(req);
      if (![low, comfort, high].every(isNote) || low > comfort || comfort > high) refuse(400, "Диапазон голоса записан неверно.");
      store.addVoice(user.id, { low, comfort, high });
      return send(res, 201, { voices: store.voices(user.id) });
    }
    case "POST /api/me/password": {
      const { old, password } = await body(req);
      checkPassword(password);
      await guarded(address(req), async () => await store.checkUser(user.name, String(old ?? "")) ?? refuse(400, "Старый пароль не подошёл."));
      await store.setPassword(user.id, password);
      return enter(req, res, user);
    }
  }
  if (user.role !== "admin") refuse(403, "Это может только админ.");
  switch (route) {
    case "POST /api/songs": return upload(req, res, user, query.get("replace") === "1");
    case "DELETE /api/songs/:id": {
      if (!SLUG.test(id) || !store.removeSong(id)) refuse(404, "Такой песни нет.");
      const gone = join(TEMP, randomBytes(8).toString("hex"));
      if (existsSync(join(SONGS, id))) renameSync(join(SONGS, id), gone);
      rmSync(gone, { recursive: true, force: true });
      return send(res, 200, {});
    }
    case "GET /api/users": return send(res, 200, store.users());
    case "POST /api/users/:id": {
      const { role } = await body(req);
      if (!["user", "admin"].includes(role)) refuse(400, "Роль: user или admin.");
      if (!store.setRole(Number(id), role)) refuse(409, "Последнего админа убрать нельзя.");
      return send(res, 200, {});
    }
    case "DELETE /api/users/:id":
      if (!store.removeUser(Number(id))) refuse(409, "Такого пользователя нет, или это последний админ.");
      return send(res, 200, {});
    case "POST /api/users/:id/password": {
      const password = code(12);
      if (!await store.setPassword(Number(id), password)) refuse(404, "Такого пользователя нет.");
      return send(res, 200, { password });
    }
    case "GET /api/invite": return send(res, 200, { invite: store.invite() });
    case "POST /api/invite": return send(res, 200, { invite: store.invite(true) });
    case "POST /api/token": return send(res, 201, { token: store.startSession(user.id, "token").key });
  }
  refuse(404, "Такого адреса нет.");
}

/** Настоящий файл внутри root или null: ссылка наружу не считается. */
function inside(root, path) {
  try {
    const full = realpathSync(resolve(root, "." + path)), info = statSync(full);
    return full.startsWith(realpathSync(root) + sep) && info.isFile() ? { full, info } : null;
  } catch { return null; }
}

const packed = new Map(), PACKED = 60;
/** Сжатый файл из памяти; ключ с etag, поэтому обновлённый сожмётся заново. */
function gzipped(full, etag) {
  const ready = packed.get(full)?.etag === etag ? packed.get(full) : { etag, body: gzipSync(readFileSync(full)) };
  // Последние нужные - в конце; самые старые забываем, чтобы память не росла вместе с каталогом.
  packed.delete(full);
  packed.set(full, ready);
  if (packed.size > PACKED) packed.delete(packed.keys().next().value);
  return ready.body;
}

function file(req, res, root, path) {
  const type = TYPES[extname(path)], found = type && inside(root, path);
  if (!found) { res.writeHead(404); return res.end(); }
  const { full, info } = found, etag = `"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`;
  // private: копия остаётся только в браузере того, кто вошёл.
  const headers = { "Content-Type": type, ETag: etag, "Cache-Control": "private, no-cache", Vary: "Accept-Encoding" };
  if (req.headers["if-none-match"] === etag) { res.writeHead(304, headers); return res.end(); }
  const small = type !== TYPES[".m4a"] && /\bgzip\b(?!;q=0(\.0*)?\b)/.test(req.headers["accept-encoding"] ?? "") ? gzipped(full, etag) : null;
  res.writeHead(200, { ...headers, "Content-Length": small?.length ?? info.size, ...(small && { "Content-Encoding": "gzip" }) });
  if (req.method === "HEAD" || small) return res.end(req.method === "HEAD" ? undefined : small);
  // Человек закрыл вкладку - обычное дело, файл при этом закрывается сам.
  pipeline(createReadStream(full), res, () => {});
}

const server = createServer(async (req, res) => {
  try {
    res.setHeader("X-Robots-Tag", "noindex");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    // Не no-referrer: с ним браузер скрывает Origin и при запросах со своей же страницы.
    res.setHeader("Referrer-Policy", "same-origin");
    const url = new URL(req.url, "http://site"), path = decodeURIComponent(url.pathname);
    if (path === "/health") return res.end("ok");
    if (path.startsWith("/api/")) return await api(req, res, path, url.searchParams);
    if (req.method !== "GET" && req.method !== "HEAD") refuse(405, "Так нельзя.");
    if (path.startsWith("/songs/")) {
      if (!signedIn(req).user) refuse(401, "Войдите ещё раз.");
      const [, , slug, name, ...rest] = path.split("/");
      if (!SLUG.test(slug) || !FILES.includes(name) || rest.length) refuse(404, "Такой песни нет.");
      return file(req, res, SONGS, `/${slug}/${name}`);
    }
    return file(req, res, PUBLIC, path === "/" ? "/index.html" : path);
  } catch (error) {
    // Отказали, не дочитав запрос: соединение дальше использовать нельзя.
    if (!req.complete && !res.headersSent) res.setHeader("Connection", "close");
    const status = error instanceof Refusal ? error.status : error instanceof BundleError ? 422 : error instanceof URIError || error.code === "ERR_INVALID_URL" ? 400 : 500;
    if (status === 500 && error.code !== "ERR_STREAM_PREMATURE_CLOSE") console.error(error);
    if (res.headersSent || res.destroyed) return res.destroy();
    send(res, status, { error: status === 500 ? "На сервере что-то сломалось." : status === 400 && !(error instanceof Refusal) ? "Неверный адрес." : error.message });
  }
});
// Большая песня по медленной сети идёт долго; молчащие соединения при этом закрываются через две минуты.
server.requestTimeout = 30 * 60_000;
server.setTimeout(120_000).listen(Number(PORT), () => console.log(`Сайт на порту ${PORT}, песен: ${store.songs().length}`));
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => {
  server.close(() => { store.close(); process.exit(0); });
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 5000).unref();
});
