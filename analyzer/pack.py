"""Собирает подготовленную песню в один файл .song.zip и загружает его на сайт.

python3 pack.py ../data/songs/<slug> [ещё папки] [--upload https://мой-сайт] [--replace]
Нужен только ffmpeg. Ключ для загрузки админ создаёт на сайте; он берётся из переменной SONG_TOKEN.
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
    """Текст показываем человеку как есть."""


def token() -> str:
    if value := os.environ.get("SONG_TOKEN", "").strip():
        return value
    raise PackError("Нет ключа. Создайте его на сайте в разделе админа и положите в переменную SONG_TOKEN.")


def aac() -> list[str]:
    """Кодек Apple звучит чище, но есть только на маке."""
    known = subprocess.run(["ffmpeg", "-v", "error", "-encoders"], capture_output=True, text=True).stdout
    return ["-c:a", "aac_at" if " aac_at " in known else "aac"]


def pack(song_dir: Path) -> Path:
    song_dir = song_dir.resolve()
    if not (song_dir / "song.json").exists():
        raise PackError(f"{song_dir.name}: песня ещё не подготовлена")
    song = json.loads((song_dir / "song.json").read_text())
    song |= {"slug": song_dir.name, "audio": "m4a"}
    for part in PARTS:
        source, ready = song_dir / f"{part}.flac", song_dir / f"{part}.m4a"
        if ready.exists() and ready.stat().st_mtime >= source.stat().st_mtime:
            continue
        # Сначала во временный файл: прерванный не должен сойти за готовый.
        fresh = song_dir / f"{part}.new.m4a"
        command = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(source), "-map", "0:a:0", "-map_metadata", "-1", *aac(), "-b:a", "160k", "-movflags", "+faststart", str(fresh)]
        if subprocess.run(command).returncode:
            raise PackError(f"{song_dir.name}: ffmpeg не смог сжать {part}.flac")
        fresh.replace(ready)
    bundle, fresh = song_dir / f"{song_dir.name}.song.zip", song_dir / "new.zip"
    # Без сжатия: звук уже сжат, а серверу так проще проверить файл.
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
        raise PackError("Адрес сайта должен начинаться с https://")
    if address.scheme == "http" and not local:
        raise PackError("По http ключ увидит вся сеть. Нужен https:// или localhost.")
    link = (http.client.HTTPSConnection if address.scheme == "https" else http.client.HTTPConnection)(address.hostname, address.port, timeout=120)
    headers = {"Authorization": f"Bearer {token()}", "Content-Type": "application/zip", "Content-Length": str(bundle.stat().st_size)}
    try:
        with bundle.open("rb") as body:
            link.request("POST", "/api/songs" + ("?replace=1" if replace else ""), body, headers)
            answer = link.getresponse()
            text = answer.read().decode("utf-8", "replace")
    except OSError as error:
        raise PackError(f"{bundle.name}: сайт не принял файл: {error}") from error
    finally:
        link.close()
    if answer.status != 201:
        try:
            text = json.loads(text)["error"]
        except (ValueError, KeyError, TypeError):
            text = f"ответ {answer.status}"
        raise PackError(f"{bundle.name}: {text}" + (" Чтобы заменить её, добавьте --replace." if answer.status == 409 else ""))
    return f"{bundle.name}: на сайте"


def main() -> None:
    parser = argparse.ArgumentParser(description="Собирает песню в один файл и загружает на сайт")
    parser.add_argument("songs", type=Path, nargs="+", help="папки подготовленных песен")
    parser.add_argument("--upload", metavar="АДРЕС")
    parser.add_argument("--replace", action="store_true", help="заменить песню, если на сайте она уже есть")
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
