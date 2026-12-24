# Song format

A song is one zip with markup and two audio tracks. The server accepts only this kind of file and refuses anything that differs from the description below.

`<song>.song.zip` is an **uncompressed** zip with exactly three files: `song.json`, `vocals.m4a`, `instrumental.m4a`. `analyzer/pack.py` builds it, `server/bundle.mjs` checks it.

## song.json, format 2

| Field | Meaning |
|---|---|
| `format` | `2` |
| `slug` | the song's name in the address: latin letters, digits, hyphens |
| `title`, `artist`, `credit`, `language` | title, artist, source of the recording, language |
| `audio` | `"m4a"` |
| `duration` | length in seconds |
| `frame`, `firstFrame` | step of the pitch line and the time of its first point, in seconds |
| `voices` | one to four voices |
| `lyrics` | where the lyrics come from, or `null` |
| `lines` | lines: `{ "words": [...] }` |

A voice has `name`; `pitch`, the pitch at each point as a MIDI note number or `null`; `sure`, `1` if the pitch is reliable and `0` if not; and `notes`, a list of `{ start, end, midi, sure }`, where `sure` is `true` or `false`. All voices have the same number of points.

A word has `text`, `start` and `end` in seconds, and `voices`, the numbers of the voices that sing it.

If you change the format, increase `format` in `analyzer/analyze.py`, `server/bundle.mjs` and on the page. `server/tests/demo_song.py` makes a small example.
