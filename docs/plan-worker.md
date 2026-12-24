# Plan: preparing mp3 files on the server

This does not exist yet. For now, songs are prepared on your own computer and uploaded ready to use.

The goal: an admin uploads an mp3 on the site, the song is prepared automatically, and a powerful machine runs only while it is needed.

1. The server saves the mp3 to disk and creates a job in SQLite: `waiting`, `running`, `done` or `failed`.
2. The server starts a worker through a replaceable module: a local container, or a GPU host billed by the second.
3. The worker is an image with `analyzer/`. With a one-time key it fetches the mp3, reports its stage every minute, sends back the `.song.zip` and shuts down.
4. The server checks the file with the same code as a manual upload and deletes the mp3.
5. If the worker is silent for 10 minutes, the server stops it and tries once more, then shows an error. Limits on time and on jobs per day prevent a large bill.

Already in place: the song format, the file check, an upload-only key, and speech recognition that is not limited to Macs.

To decide first: where to run the worker and what a song costs; where to keep the models so they are not downloaded every time; what to use instead of models with unsuitable licenses ([THIRD_PARTY.md](../THIRD_PARTY.md)).
