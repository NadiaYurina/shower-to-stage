"""Packs a prepared song into one .song.zip file and uploads it to the site.

python3 pack.py ../data/songs/<slug> [more folders] [--upload https://my-site] [--replace]
Needs only ffmpeg. The admin creates the upload key on the site; it is taken from the SONG_TOKEN variable.
"""

import argparse
import http.client
import json
import os
import subprocess
import sys
import urllib.parse
import zipfile
from pathlib import Path

PARTS = ("vocals", "instrumental")


class PackError(Exception):
    """The text is shown to the user as is."""


# Taken out of the environment at once, so that ffmpeg and the models do not inherit it.
TOKEN = os.environ.pop("SONG_TOKEN", "").strip()


def token() -> str:
    if TOKEN:
        return TOKEN
    raise PackError("No key. Create one in the admin section of the site and put it in the SONG_TOKEN variable.")


def aac() -> list[str]:
    """Apple's codec sounds cleaner but exists only on a Mac."""
    known = subprocess.run(["ffmpeg", "-v", "error", "-encoders"], capture_output=True, text=True).stdout
    return ["-c:a", "aac_at" if " aac_at " in known else "aac"]


def plays(track: Path) -> bool:
    """Decodes the whole track: a damaged one must not reach the site."""
    return subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-i", str(track), "-f", "null", "-"]).returncode == 0


def pack(song_dir: Path) -> Path:
    try:
        return build(song_dir.resolve())
    except (OSError, ValueError) as error:
        raise PackError(f"{song_dir.name}: {error}") from error


def build(song_dir: Path) -> Path:
    if not (song_dir / "song.json").exists():
        raise PackError(f"{song_dir.name}: the song is not prepared yet")
    song = json.loads((song_dir / "song.json").read_text())
    song |= {"slug": song_dir.name, "audio": "m4a"}
    for part in PARTS:
        source, ready = song_dir / f"{part}.flac", song_dir / f"{part}.m4a"
        if ready.exists() and ready.stat().st_mtime >= source.stat().st_mtime and plays(ready):
            continue
        # Write to a temporary file first: an interrupted one must not pass for a finished one.
        fresh = song_dir / f"{part}.{os.getpid()}.new.m4a"
        command = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(source), "-map", "0:a:0", "-map_metadata", "-1", *aac(), "-b:a", "160k", "-movflags", "+faststart", str(fresh)]
        if subprocess.run(command).returncode or not plays(fresh):
            fresh.unlink(missing_ok=True)
            raise PackError(f"{song_dir.name}: ffmpeg could not compress {part}.flac")
        fresh.replace(ready)
    bundle, fresh = song_dir / f"{song_dir.name}.song.zip", song_dir / f"{os.getpid()}.new.zip"
    # No compression: the audio is already compressed, and this makes the file easier for the server to check.
    with zipfile.ZipFile(fresh, "w", zipfile.ZIP_STORED) as archive:
        archive.writestr("song.json", json.dumps(song, ensure_ascii=False, separators=(",", ":")))
        for part in PARTS:
            archive.write(song_dir / f"{part}.m4a", f"{part}.m4a")
    fresh.replace(bundle)
    return bundle


def upload(bundle: Path, site: str, replace: bool = False) -> str:
    address = urllib.parse.urlsplit(site if "//" in site else f"https://{site}")
    local = address.hostname in ("localhost", "127.0.0.1", "::1")
    if address.scheme not in ("http", "https") or not address.hostname:
        raise PackError("The site address must start with https://")
    if address.scheme == "http" and not local:
        raise PackError("Over http the whole network can see the key. Use https:// or localhost.")
    link = (http.client.HTTPSConnection if address.scheme == "https" else http.client.HTTPConnection)(address.hostname, address.port, timeout=120)
    headers = {"Authorization": f"Bearer {token()}", "Content-Type": "application/zip", "Content-Length": str(bundle.stat().st_size)}
    try:
        with bundle.open("rb") as body:
            link.request("POST", "/api/songs" + ("?replace=1" if replace else ""), body, headers)
            answer = link.getresponse()
            text = answer.read().decode("utf-8", "replace")
    except OSError as error:
        raise PackError(f"{bundle.name}: the site did not accept the file: {error}") from error
    finally:
        link.close()
    if answer.status != 201:
        try:
            text = json.loads(text)["error"]
        except (ValueError, KeyError, TypeError):
            text = f"status {answer.status}"
        raise PackError(f"{bundle.name}: {text}" + (" Add --replace to replace it." if answer.status == 409 else ""))
    return f"{bundle.name}: uploaded"


def main() -> None:
    parser = argparse.ArgumentParser(description="Packs a song into one file and uploads it to the site")
    parser.add_argument("songs", type=Path, nargs="+", help="folders of prepared songs")
    parser.add_argument("--upload", metavar="URL")
    parser.add_argument("--replace", action="store_true", help="replace the song if it is already on the site")
    args = parser.parse_args()
    failed = False
    for song_dir in args.songs:
        try:
            bundle = pack(song_dir)
            print(upload(bundle, args.upload, args.replace) if args.upload else bundle, flush=True)
        except PackError as error:
            failed = True
            print(error, file=sys.stderr, flush=True)
    sys.exit(failed)


if __name__ == "__main__":
    main()
