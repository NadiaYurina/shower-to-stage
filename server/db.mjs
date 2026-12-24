// The database: users, sessions, voice tests, song catalog. One SQLite file on the same disk as the songs.
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";

const DAY = 86_400_000, WEB_DAYS = 30, TOKEN_DAYS = 365;
const COST = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const derive = promisify(scrypt);
const digest = (text) => createHash("sha256").update(text).digest("hex");
/** Names are compared without case or variant spellings of a letter: “Anna” and “anna” are one person. */
/** Random ids are never reused: an old admin tab cannot hit another person after a deletion. */
const newId = () => randomInt(1, 2 ** 47);
export const nameKey = (name) => name.normalize("NFKC").trim().toLowerCase();

// Each step runs once; add new ones only at the end.
const STEPS = [`
  CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, key TEXT NOT NULL UNIQUE, password TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'admin')), created INTEGER NOT NULL) STRICT;
  CREATE TABLE sessions (hash TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('web', 'token')), expires INTEGER NOT NULL) STRICT;
  CREATE INDEX sessions_user ON sessions (user);
  CREATE TABLE voices (id INTEGER PRIMARY KEY, user INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    low INTEGER NOT NULL, comfort INTEGER NOT NULL, high INTEGER NOT NULL, created INTEGER NOT NULL) STRICT;
  CREATE INDEX voices_user ON voices (user, id);
  CREATE TABLE songs (slug TEXT PRIMARY KEY, title TEXT NOT NULL, artist TEXT NOT NULL, voices TEXT NOT NULL,
    author INTEGER REFERENCES users ON DELETE SET NULL, created INTEGER NOT NULL) STRICT;
  CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
`, `
  ALTER TABLE songs ADD COLUMN open INTEGER NOT NULL DEFAULT 1;
  CREATE TABLE favorites (user INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, slug TEXT NOT NULL, PRIMARY KEY (user, slug)) STRICT;
`];

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString("base64url")}.${(await derive(password.normalize("NFKC"), salt, 32, COST)).toString("base64url")}`;
}
async function samePassword(password, saved) {
  const [salt, hash] = saved.split(".").map((part) => Buffer.from(part, "base64url"));
  return timingSafeEqual(await derive(password.normalize("NFKC"), salt, 32, COST), hash);
}
/** No look-alike characters: people dictate this code and type it on a phone. */
export const code = (length) => Array.from({ length }, () => "abcdefghjkmnpqrstuvwxyz23456789"[randomInt(31)]).join("");

export class Store {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    const { user_version: done } = this.get("PRAGMA user_version");
    if (done > STEPS.length) throw new Error("The database was created by a newer version of the program");
    STEPS.slice(done).forEach((step, i) => this.all_or_nothing(() => this.db.exec(`${step}; PRAGMA user_version = ${done + i + 1}`)));
    // So that an unknown name takes as long to answer as a known one.
    this.nobody = hashPassword(randomBytes(16).toString("hex"));
  }
  get(sql, ...values) { return this.db.prepare(sql).get(...values); }
  all(sql, ...values) { return this.db.prepare(sql).all(...values); }
  run(sql, ...values) { return this.db.prepare(sql).run(...values); }
  all_or_nothing(work) {
    this.db.exec("BEGIN IMMEDIATE");
    try { const result = work(); this.db.exec("COMMIT"); return result; } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
  close() { this.db.close(); }

  get hasAdmin() { return Boolean(this.get("SELECT 1 FROM users WHERE role = 'admin'")); }

  /** The new user, or null if the name is taken. check is the final permission check inside the same transaction. */
  async addUser(name, password, role, check = () => true) {
    const hash = await hashPassword(password);
    return this.all_or_nothing(() => {
      if (!check() || this.get("SELECT 1 FROM users WHERE key = ?", nameKey(name))) return null;
      const id = newId();
      this.run("INSERT INTO users (id, name, key, password, role, created) VALUES (?, ?, ?, ?, ?, ?)", id, name.trim(), nameKey(name), hash, role, Date.now());
      return { id, name: name.trim(), role };
    });
  }
  async checkUser(name, password) {
    const user = this.get("SELECT id, name, role, password FROM users WHERE key = ?", nameKey(name));
    const right = await samePassword(password, user?.password ?? await this.nobody);
    if (!user || !right) return null;
    return { id: user.id, name: user.name, role: user.role, password: user.password };
  }
  /** Signs in, unless the password was changed while it was being checked. */
  signIn(user) {
    return this.all_or_nothing(() => (this.get("SELECT 1 FROM users WHERE id = ? AND password = ?", user.id, user.password) ? this.startSession(user.id) : null));
  }
  /** Changes the password and ends all previous sessions. check is the final permission check inside the same transaction. */
  async setPassword(id, password, check = () => true) {
    const hash = await hashPassword(password);
    return this.all_or_nothing(() => {
      if (!check()) return false;
      this.run("DELETE FROM sessions WHERE user = ?", id);
      return this.run("UPDATE users SET password = ? WHERE id = ?", hash, id).changes > 0;
    });
  }
  users() { return this.all("SELECT id, name, role, created FROM users ORDER BY key"); }
  /** The last admin cannot be demoted or deleted: nobody could manage the site then. */
  setRole(id, role) {
    return this.run("UPDATE users SET role = ? WHERE id = ? AND (? = 'admin' OR role = 'user' OR (SELECT count(*) FROM users WHERE role = 'admin') > 1)", role, id, role).changes > 0;
  }
  removeUser(id) {
    return this.run("DELETE FROM users WHERE id = ? AND (role = 'user' OR (SELECT count(*) FROM users WHERE role = 'admin') > 1)", id).changes > 0;
  }

  /** A session: only the browser or the script knows the key, the database keeps its hash. */
  startSession(user, kind = "web") {
    const key = randomBytes(32).toString("base64url"), days = kind === "web" ? WEB_DAYS : TOKEN_DAYS;
    this.run("DELETE FROM sessions WHERE expires < ?", Date.now());
    // A person has one script key: a new one replaces the old one.
    if (kind === "token") this.run("DELETE FROM sessions WHERE user = ? AND kind = 'token'", user);
    this.run("INSERT INTO sessions (hash, user, kind, expires) VALUES (?, ?, ?, ?)", digest(key), user, kind, Date.now() + days * DAY);
    return { key, seconds: days * 86_400 };
  }
  session(key, kind) {
    return this.get("SELECT users.id, name, role FROM sessions JOIN users ON users.id = user WHERE hash = ? AND kind = ? AND expires > ?", digest(key), kind, Date.now());
  }
  endSession(key) { this.run("DELETE FROM sessions WHERE hash = ?", digest(key)); }

  addVoice(user, { low, comfort, high }) {
    this.run("INSERT INTO voices (user, low, comfort, high, created) VALUES (?, ?, ?, ?, ?)", user, low, comfort, high, Date.now());
    this.run("DELETE FROM voices WHERE user = ? AND id NOT IN (SELECT id FROM voices WHERE user = ? ORDER BY id DESC LIMIT 100)", user, user);
  }
  voices(user) { return this.all("SELECT low, comfort, high, created FROM voices WHERE user = ? ORDER BY id DESC LIMIT 10", user); }

  songs() { return this.all("SELECT slug, title, artist, voices, open FROM songs ORDER BY slug").map((song) => ({ ...song, voices: JSON.parse(song.voices), open: song.open === 1 })); }
  /** An open song plays without signing in. */
  isOpen(slug) { return this.get("SELECT open FROM songs WHERE slug = ?", slug)?.open === 1; }
  openSong(slug, open) { return this.run("UPDATE songs SET open = ? WHERE slug = ?", open ? 1 : 0, slug).changes > 0; }

  favorites(user) { return this.all("SELECT slug FROM favorites WHERE user = ? ORDER BY slug", user).map(({ slug }) => slug); }
  setFavorite(user, slug, on) {
    if (!on) this.run("DELETE FROM favorites WHERE user = ? AND slug = ?", user, slug);
    else this.run("INSERT OR IGNORE INTO favorites (user, slug) SELECT ?, slug FROM songs WHERE slug = ?", user, slug);
  }
  saveSong({ slug, title, artist, voices }, author = null) {
    this.run(`INSERT INTO songs (slug, title, artist, voices, author, created) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (slug) DO UPDATE SET title = excluded.title, artist = excluded.artist, voices = excluded.voices, author = coalesce(excluded.author, author)`,
    slug, title, artist, JSON.stringify(voices), author, Date.now());
  }
  removeSong(slug) { return this.run("DELETE FROM songs WHERE slug = ?", slug).changes > 0; }
}
