"""Готовит песни: ./prepare.sh "Артист - Название.mp3" [ещё файлы] [--duet ОН,ОНА] [--upload https://мой-сайт]

Каждая песня становится одним файлом .song.zip: его загружают на сайт. Файлы разбираются по очереди: видеокарта одна.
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
PRIVATE = "Личный файл для внутренней пробы, не для публикации"
LETTERS = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюя", "a b v g d e e zh z i i k l m n o p r s t u f h ts ch sh sch - y - e yu ya".split()))


def slug_of(text: str) -> str:
    latin = "".join(LETTERS.get(c, c).replace("-", "") if c in LETTERS else c for c in unicodedata.normalize("NFC", text).lower())
    plain = unicodedata.normalize("NFKD", latin).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")


def names_of(file: Path) -> tuple[str, str]:
    """«Артист - Название.mp3» → артист и название."""
    artist, dash, title = unicodedata.normalize("NFC", file.stem).partition(" - ")
    return (artist.strip().replace(" & ", " и ") if re.search("[а-яё]", artist, re.I) else artist.strip(), title.strip()) if dash else ("", file.stem)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("files", type=Path, nargs="+")
    parser.add_argument("--duet", metavar="ОН,ОНА", help="дуэт мужчины и женщины: их имена через запятую; только для одного файла")
    parser.add_argument("--language", help="ru, en, ...; по умолчанию определяется сам")
    parser.add_argument("--credit", default=PRIVATE)
    parser.add_argument("--upload", metavar="АДРЕС", help="сразу загрузить на сайт; ключ админа берётся из переменной SONG_TOKEN")
    parser.add_argument("--replace", action="store_true", help="заменить песню, если на сайте она уже есть")
    args = parser.parse_args()
    if args.upload:
        pack.token()
    if args.duet and len(args.files) > 1:
        parser.error("--duet относится к одной песне, добавьте её отдельно")
    failed = []
    for file in args.files:
        artist, title = names_of(file)
        slug = slug_of(f"{artist} {title}")
        if not slug:
            parser.error(f"из имени «{file.name}» не получилось название папки")
        song_dir = SONGS / slug
        print(f"\n=== {artist} - {title} → {song_dir.name}", flush=True)
        song_dir.mkdir(parents=True, exist_ok=True)
        source = song_dir / f"source{file.suffix.lower()}"
        if source.exists() and not filecmp.cmp(file, source, shallow=False):
            parser.error(f"{slug} уже есть, и это другой файл; переименуйте новый")
        shutil.copyfile(file, source)
        command = [sys.executable, str(Path(__file__).with_name("analyze.py")), str(song_dir), "--title", title, "--artist", artist, "--credit", args.credit]
        for option in ("duet", "language"):
            if value := getattr(args, option):
                command += [f"--{option}", value]
        # Одна неудача не должна останавливать остальные песни.
        if subprocess.run(command, cwd=Path(__file__).parent).returncode:
            failed.append(file.name)
            continue
        try:
            bundle = pack.pack(song_dir)
            print(f"Файл песни: {bundle}", flush=True)
            if args.upload:
                print(pack.upload(bundle, args.upload, args.replace), flush=True)
        except pack.PackError as error:
            print(error, flush=True)
            failed.append(file.name)
    print("\nНе получились: " + ", ".join(failed) if failed else "\nГотово", flush=True)
    sys.exit(bool(failed))


if __name__ == "__main__":
    main()
