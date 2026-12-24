import { createReadStream, existsSync, readdirSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { describe } from "../server/catalog.mjs";

const API = process.env.API;
const SONGS = resolve(import.meta.dirname, "../data/songs");
const TYPES: Record<string, string> = { ".json": "application/json", ".flac": "audio/flac" };

/** Development only: songs straight from data/songs and one fake admin, so no server is needed.
    With API=http://localhost:3000 all of this comes from the real server. */
function local(): Plugin {
  const user = { id: 1, name: "Developer", role: "admin", voices: [] as object[], favorites: [] as string[] };
  return {
    name: "local",
    configureServer(server) {
      server.middlewares.use("/api", (req, res) => {
        let body = "";
        req.on("data", (chunk) => { body += chunk; });
        req.on("end", () => {
          const route = `${req.method} ${req.url}`, slugs = existsSync(SONGS) ? readdirSync(SONGS).filter((slug) => existsSync(join(SONGS, slug, "song.json"))) : [];
          const answer = route === "GET /me" ? { user, setup: false }
            : route === "GET /songs" ? slugs.map((slug) => ({ ...describe(slug, join(SONGS, slug, "song.json")), open: true }))
            : route === "POST /me/voice" ? { voices: user.voices = [{ ...JSON.parse(body), created: Date.now() }, ...user.voices].slice(0, 10) }
            : route === "POST /me/favorites" ? { favorites: user.favorites = [...user.favorites.filter((slug) => slug !== JSON.parse(body).slug), ...(JSON.parse(body).on ? [JSON.parse(body).slug] : [])] }
            : route === "GET /users" ? [user] : null;
          res.statusCode = answer ? 200 : 501;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(answer ?? { error: "Only the real server can do this: docs/development.md" }));
        });
      });
      server.middlewares.use("/songs", (req, res) => {
        const file = resolve(SONGS, "." + decodeURIComponent((req.url ?? "/").split("?")[0]!)), type = TYPES[extname(file)];
        if (!file.startsWith(SONGS + sep) || !type || !existsSync(file)) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader("Content-Type", type);
        res.setHeader("Content-Length", statSync(file).size);
        createReadStream(file).pipe(res);
      });
    },
  };
}

/** Logs what happens to the sound on the page to the server output: there is no other way to look into someone else's browser. */
function log(): Plugin {
  return {
    name: "log",
    configureServer(server) {
      server.middlewares.use("/log", (req, res) => {
        let body = "";
        req.on("data", (chunk) => { if (body.length < 4000) body += chunk; });
        req.on("end", () => { console.log("[audio]", body); res.end(); });
      });
    },
  };
}

// A code edit must not reload a page where someone is singing: ⌘R picks up the new version.
export default defineConfig({ plugins: [...(API ? [] : [local()]), log()],
  server: { hmr: false, proxy: API ? { "/api": API, "/songs": API } : {} }, cacheDir: process.env.VITE_CACHE });
