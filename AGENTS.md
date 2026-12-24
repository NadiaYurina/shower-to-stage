# Для агентов

- Прочитай `README.md` и `docs/development.md`. Комментарии, тексты интерфейса и документы - на русском, коротко.
- `web/` - страница без фреймворка. Модули для проверок в Node импортируют друг друга с `.ts`, без parameter properties.
- `server/` - только встроенные модули Node 24. Права проверяет `api()` в `server.mjs`, страница лишь прячет кнопки. Шаги базы в `db.mjs` только дописывать в конец.
- `analyzer/` - Python через `uv`, перед запуском `source analyzer/env.sh`.
- Менять формат песни сразу в трёх местах: `docs/song-format.md`.
- После правок: `node --test server/tests/*.test.mjs`, `cd web && npm run build`, `node tests/site.mjs webkit`.
- Не добавлять в git `data/`, песни, тексты песен, ключи. Не печатать `SONG_TOKEN` и `SETUP_CODE`.
- Добавить песню: `.claude/skills/add-song/SKILL.md`.
