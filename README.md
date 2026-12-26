# Shower to Stage

**Karaoke that shows how you sing.**

The page draws the singer's pitch line and puts your own voice from the microphone on top of it. You see where you hit the note and where you go too high or too low. Record a take, listen back, and sing the hard part again.

- backing track and original vocals with separate volume, timed lyrics
- key change without tempo change
- recording, a review of each take, and hints on missed notes
- voice test: your range on a piano, your voice type, matching songs
- English and Russian, switched at the top of the page
- open to guests: an account is only needed for the voice test and favorites
- admins add songs and can close a song to guests

## Run it

You need Docker with Compose.

```bash
git clone https://github.com/andr81/shower-to-stage.git
cd shower-to-stage
docker compose up -d --build
docker compose logs karaoke
```

The log shows a one-time admin code. Open http://localhost:3000 and sign up with it. Then send friends the address: anyone can sign up. In "Songs and people" you can close a song to people without an account.

Browsers allow the microphone only on `localhost` or over https.

## Add a song

The repository contains no songs. You prepare your own mp3 files on your computer:

```bash
./prepare.sh "Artist - Title.mp3"
```

The script separates the vocals from the music, finds the notes and lyrics, and builds a `.song.zip`. An admin uploads it on the site. A song takes 4-6 minutes on a MacBook M2 Max. The first run takes longer because it downloads the models. Details: [docs/songs.md](docs/songs.md).

To try the site without preparing anything, make a song of beeps (needs Python and ffmpeg) and upload `data/songs/demo-beeps/demo-beeps.song.zip`:

```bash
python3 server/tests/demo_song.py data/songs
python3 analyzer/pack.py data/songs/demo-beeps
```

Only Macs with Apple silicon have been tested end to end. There is code for Linux and Windows (through WSL), but no full run there yet.

## Deploy to Railway

Any host that runs a Docker container with a persistent disk will do. Railway is one example:

1. Fork this repository. In Railway, choose New Project → Deploy from GitHub repo and select your fork. Railway picks up `Dockerfile` and `railway.json`.
2. Attach a volume to the service with the mount path `/data`. Songs and accounts live there; without it they disappear on the next deploy.
3. Add the variables `TRUST_PROXY=1` and `SETUP_CODE=<your secret code>`.
4. In Settings → Networking, generate a domain. Railway provides https, so the microphone works.
5. Open the site and sign up with your `SETUP_CODE`. You are the admin.

Every push to the connected branch deploys a new version. If it does not, give the [Railway GitHub app](https://github.com/apps/railway-app/installations/new) access to the repository and connect it again in Settings → Source. Your own server, all settings and backups: [docs/deploy.md](docs/deploy.md).

## How it is built

| Folder | What is inside |
|---|---|
| `web/` | the page: TypeScript, Vite, Web Audio |
| `server/` | a Node server without dependencies, SQLite database |
| `analyzer/` | song preparation in Python |

Want to help? See [CONTRIBUTING.md](CONTRIBUTING.md). Song format: [docs/song-format.md](docs/song-format.md). What comes next: [docs/plan-worker.md](docs/plan-worker.md).

## Rights

No license has been chosen yet, so all rights are reserved for now. Models and libraries have their own terms, and one model forbids commercial use: [THIRD_PARTY.md](THIRD_PARTY.md). Upload only songs you have the rights to.
