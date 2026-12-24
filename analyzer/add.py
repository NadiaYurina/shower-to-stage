"""Prepares songs: ./prepare.sh "Artist - Title.mp3" [more files] [--duet HIM,HER] [--upload https://my-site]

Each song becomes one .song.zip file to upload to the site. Files are processed one by one: there is only one GPU.
"""

import argparse
import filecmp
import re
import shutil
import subprocess
import sys
import unicodedata
from pathlib import Path

import pack

SONGS = Path(__file__).resolve().parent.parent / "data" / "songs"
PRIVATE = "Personal file for private testing, not for publication"
LETTERS = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюя", "a b v g d e e zh z i i k l m n o p r s t u f h ts ch sh sch - y - e yu ya".split()))


def slug_of(text: str) -> str:
    latin = "".join(LETTERS.get(c, c).replace("-", "") if c in LETTERS else c for c in unicodedata.normalize("NFC", text).lower())
    plain = unicodedata.normalize("NFKD", latin).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")


def names_of(file: Path) -> tuple[str, str]:
    """"Artist - Title.mp3" → artist and title."""
    artist, dash, title = unicodedata.normalize("NFC", file.stem).partition(" - ")
    return (artist.strip().replace(" & ", " и ") if re.search("[а-яё]", artist, re.I) else artist.strip(), title.strip()) if dash else ("", file.stem)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("files", type=Path, nargs="+")
    parser.add_argument("--duet", metavar="HIM,HER", help="duet of a man and a woman: their names separated by a comma; for a single file only")
    parser.add_argument("--language", help="ru, en, ...; detected automatically by default")
    parser.add_argument("--credit", default=PRIVATE)
    parser.add_argument("--upload", metavar="URL", help="upload to the site right away; the admin key is taken from the SONG_TOKEN variable")
    parser.add_argument("--replace", action="store_true", help="replace the song if it is already on the site")
    args = parser.parse_args()
    if args.upload:
        pack.token()
    if args.duet and len(args.files) > 1:
        parser.error("--duet applies to one song, add it separately")
    failed = []
    for file in args.files:
        artist, title = names_of(file)
        slug = slug_of(f"{artist} {title}")
        if not slug:
            print(f"Could not make a folder name from '{file.name}'", flush=True)
            failed.append(file.name)
            continue
        song_dir = SONGS / slug
        print(f"\n=== {artist} - {title} → {song_dir.name}", flush=True)
        source = song_dir / f"source{file.suffix.lower()}"
        try:
            if any(not filecmp.cmp(file, old, shallow=False) for old in song_dir.glob("source.*")):
                raise OSError(f"{song_dir} was made from a different file. Rename the new one, or delete that folder to prepare the song again.")
            if not file.is_file():
                raise OSError(f"{file}: no such file")
            song_dir.mkdir(parents=True, exist_ok=True)
            if not source.exists():
                shutil.copyfile(file, source)
        except OSError as error:
            print(error, flush=True)
            failed.append(file.name)
            continue
        command = [sys.executable, str(Path(__file__).with_name("analyze.py")), str(song_dir), "--title", title, "--artist", artist, "--credit", args.credit]
        for option in ("duet", "language"):
            if value := getattr(args, option):
                command += [f"--{option}", value]
        # One failure must not stop the other songs.
        if subprocess.run(command, cwd=Path(__file__).parent).returncode:
            failed.append(file.name)
            continue
        try:
            bundle = pack.pack(song_dir)
            print(f"Song file: {bundle}", flush=True)
            if args.upload:
                print(pack.upload(bundle, args.upload, args.replace), flush=True)
        except pack.PackError as error:
            print(error, flush=True)
            failed.append(file.name)
    print("\nFailed: " + ", ".join(failed) if failed else "\nDone", flush=True)
    sys.exit(bool(failed))


if __name__ == "__main__":
    main()
