# Shower to Stage

**Karaoke that shows how you sing.**

[Русский](README.md)

The page draws the singer's pitch line and your own voice from the microphone on top of it, so you see where you hit the note and where you drift. Record a take, listen back, and sing the hard part again.

- backing track and original vocals with separate volume, timed lyrics
- key change without tempo change
- recording, a review of each take, and hints on missed notes
- voice test: range on a piano, voice type, matching songs
- sign-up by invitation; admins add songs

The interface and the detailed docs are in Russian for now.

## Run it

You need Docker with Compose.

```bash
git clone https://github.com/andr81/shower-to-stage.git
cd shower-to-stage
docker compose up -d --build
docker compose logs karaoke
```

The log shows a one-time admin code. Open http://localhost:3000 and register with it. Browsers allow the microphone only on `localhost` or over https; see [docs/deploy.md](docs/deploy.md) for a public site or Railway.

## Add a song

The repository contains no songs. Prepare your own mp3 on your computer:

```bash
./prepare.sh "Artist - Title.mp3"
```

The script separates the vocals, finds notes and lyrics, and builds a `.song.zip` that an admin uploads on the site. A song takes 4-6 minutes on a MacBook M2 Max; the first run also downloads the models. Only Apple Silicon Macs have been tested end to end. Linux and Windows (WSL) have code paths but no full run yet.

## Rights

No license has been chosen yet, so all rights are reserved for now. Models and libraries have their own terms, and some models forbid commercial use: [THIRD_PARTY.md](THIRD_PARTY.md). Upload only songs you have the rights to.
