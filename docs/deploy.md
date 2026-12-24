# Deploying

You need one container and one persistent disk mounted at `/data`. It holds the songs (`/data/songs`) and the database (`/data/app.db`). Without the disk everything is lost on the next deploy. Run a single copy of the server: SQLite is not meant for several.

## Settings

| Variable | Default | What it does |
|---|---|---|
| `SETUP_CODE` | random, in the log | the code for the first admin; stops working once they sign up |
| `TRUST_PROXY` | empty | set to `1` if your own proxy or a hosting provider is in front; sign-in limits then use the visitor's address from `X-Real-IP` |
| `MAX_SONG_MB` | `200` | size limit for one song |
| `PORT` | `3000` | port |
| `DATA_DIR` | `/data` in the container | folder for songs and the database |

Do not set `TRUST_PROXY=1` without a proxy: visitors could fake their address.

## At home

Run `docker compose up -d --build` and open http://localhost:3000. For another port: `PORT=8080 docker compose up -d`.

## Your own server

The microphone works only over https. The simplest way is to put [Caddy](https://caddyserver.com) in front: it gets a certificate by itself. `Caddyfile`:

```
karaoke.example.com {
    reverse_proxy 127.0.0.1:3000 {
        header_up X-Real-IP {remote_host}
    }
}
```

Start the container with `TRUST_PROXY=1`.

With another proxy, make sure it keeps the original `Host`, sets `X-Forwarded-Proto` to `https`, and overwrites `X-Real-IP` with the visitor's address. Otherwise sign-in fails, the session cookie is not marked secure, or sign-in limits can be bypassed.

## Railway

The steps are in the [README](../README.md#deploy-to-railway).

## Songs and backups

If song folders are already in `/data/songs`, the server adds them to the catalog when it starts.

Make a backup before every update: an older version does not start with a database that a newer one has already changed, so going back needs the backup too.

Songs are open to guests. An update from a version that required signing in opens the songs you already have; close them in "Songs and people" if needed.

To make a backup, stop the server and save all of `/data`:

```bash
docker compose stop
docker compose cp karaoke:/data ./backup
docker compose start
```

An admin resets forgotten passwords in "Songs and people". The project does not send email.
