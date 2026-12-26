# For agents

- Read `README.md` and `docs/development.md`. Everything in the repository except `web/src/ru.ts` is in English and concise.
- `web/` is a page without a framework. Modules used by Node tests import each other with `.ts` and avoid parameter properties.
- The page speaks English and Russian. Write texts in English through `say()` and `t()` from `web/src/i18n.ts` and add the Russian to `web/src/ru.ts`, server errors too.
- `server/` uses only built-in Node 24 modules. `api()` in `server.mjs` decides permissions; the page only hides buttons. Add database steps in `db.mjs` only at the end.
- `analyzer/` is Python run through `uv`; run `source analyzer/env.sh` first.
- The song format is changed in three places at once: `docs/song-format.md`.
- After changes: `node --test server/tests/*.test.mjs`, `node web/tests/language.mjs`, `cd web && npm run build`, `node tests/site.mjs webkit`.
- Never add `data/`, songs, lyrics or keys to git. Never print `SONG_TOKEN` or `SETUP_CODE`.
- To add a song: `.claude/skills/add-song/SKILL.md`.
