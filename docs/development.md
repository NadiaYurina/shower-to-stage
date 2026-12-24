# Разработка

Страницу можно запустить без сервера и без своих песен: хватит двух команд ниже. Перед отправкой правок запустите три проверки из второй части.

Нужны Node 24+, Python 3.12+ и ffmpeg.

## Страница

```bash
python3 server/tests/demo_song.py data/songs   # песня из гудков, если своих нет
cd web && npm install && npm run dev -- --port 5178
```

Вход не нужен: в этом режиме есть один ненастоящий админ, песни берутся из `data/songs`. После правки обновите страницу сами: автообновление выключено, чтобы не сбивать пение.

С настоящим сервером:

```bash
SETUP_CODE=dev node server/server.mjs                             # из корня, данные в ./data
cd web && API=http://localhost:3000 npm run dev -- --port 5178    # в другом окне
```

## Проверки

```bash
node --test server/tests/*.test.mjs                  # сервер
cd web && npm run build && npx playwright install    # страница и браузеры
node tests/site.mjs webkit                           # весь путь в браузере
```

Им хватает песни из гудков, их же запускает GitHub Actions. Остальные файлы в `web/tests` проверяют звук на настоящих записях, которых нет в репозитории: Code Monkey Джонатана Колтона и дуэта на ваш выбор (`DUET=<папка из data/songs>`).

Расчёт песен: `cd analyzer && source env.sh && uv run python -m unittest test_analyze`.
