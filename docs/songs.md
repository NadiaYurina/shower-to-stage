# Preparing a song

In short: install uv and ffmpeg, run `./prepare.sh "Artist - Title.mp3"`, and upload the finished `.song.zip` a few minutes later.

## What to install

- [uv](https://docs.astral.sh/uv/), which installs the right Python by itself
- ffmpeg

On a Mac: `brew install uv ffmpeg`. On Windows, work in WSL. The models take several gigabytes and live in `.cache` inside the project.

## A regular song

```bash
./prepare.sh "Artist - Title.mp3"
```

The file name matters: the artist and title come from it and are used to find lyrics on [LRCLIB](https://lrclib.net). Only the artist, title and length are sent there; the audio stays on your computer. You can pass several files at once.

The finished song is in `data/songs/<song>/<song>.song.zip`. Upload it on the site in "Songs and people".

| Option | Why |
|---|---|
| `--language en` | the language was detected wrong |
| `--duet Him,Her` | a duet of a man and a woman: two pitch lines |
| `--credit "..."` | where the recording comes from and on what terms |
| `--upload https://site` | upload right away |
| `--replace` | replace a song that is already on the site |

For `--upload`, an admin creates a key on the site and you put it in the `SONG_TOKEN` variable. The key can only upload songs. Do not keep it in the repository.

## Wrong or badly timed lyrics

Put `lyrics.txt` (plain text) or `lyrics.lrc` (timed lines) in the song folder and run the same command again. Your text wins over the one found online.

## Build the file without recalculating

```bash
python3 analyzer/pack.py data/songs/<song>
```

## Check before uploading

Listen to the beginning, a chorus and the end on the local page ([development.md](development.md)). Words should light up with the voice, and the line should follow the singer.
