# Development

You can run the page without the server and without songs of your own: the two commands below are enough. Run the checks from the second part before you send changes.

You need Node 24+, Python 3.12+ and ffmpeg.

## The page

```bash
python3 server/tests/demo_song.py data/songs   # a song made of beeps, if you have none
cd web && npm install && npm run dev -- --port 5178
```

There is no sign-in in this mode: you are a fake admin, and songs come from `data/songs`. Reload the page yourself after a change: automatic reload is off so that it does not interrupt singing.

With the real server:

```bash
SETUP_CODE=dev node server/server.mjs                             # from the root, data in ./data
cd web && API=http://localhost:3000 npm run dev -- --port 5178    # in another window
```

## Checks

```bash
node --test server/tests/*.test.mjs                  # the server
node web/tests/language.mjs                          # every text has a Russian translation
cd web && npm run build && npx playwright install    # the page and browsers
node tests/site.mjs webkit                           # the whole path in a browser
```

These only need the song made of beeps; GitHub Actions runs them too. The other files in `web/tests` check the sound on real recordings that are not in the repository: Code Monkey by Jonathan Coulton and a duet of your choice (`DUET=<folder in data/songs>`).

Song preparation: `cd analyzer && source env.sh && uv run python -m unittest test_analyze`.
