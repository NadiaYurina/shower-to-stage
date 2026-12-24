"""Песня -> song.json: высота голоса, ноты и слова на одной шкале времени.

Обычно его зовёт add.py. Отдельно: source env.sh && uv run python analyze.py ../data/songs/<slug> --title "..." --artist "..."
Дуэт мужчины и женщины: добавить --duet "Имя мужчины,Имя женщины".
В папке песни должен лежать source.mp3 (или .wav/.flac/.m4a). Готовые дорожки (*.flac)
и words.json не пересчитываются; для пересчёта добавить --force.
Уже разобранную песню можно пересчитать без параметров: название и певцы возьмутся из song.json.
Текст берётся из LRCLIB; свой кладётся рядом как lyrics.lrc или lyrics.txt.
"""

import argparse
import json
import re
import os
import platform
import subprocess
import time
from pathlib import Path

import numpy as np

import lyrics

SEPARATION_MODEL = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"
# Оставляет только солиста: без неё линия в припевах прыгает на бэк-вокал.
LEAD_MODEL = "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt"
# Делит уже отделённый вокал на мужской и женский.
DUET_MODEL = "model_chorus_bs_roformer_ep_267_sdr_24.1275.ckpt"
WHISPER_MLX, WHISPER_FASTER = "mlx-community/whisper-large-v3-turbo", "large-v3-turbo"

# Растёт вместе с SONG_FORMAT в web/src/song.ts, когда меняется устройство song.json.
FORMAT = 2

# Диапазон поющего голоса: от нижнего баса до верхнего сопрано.
VOICE_MIN_HZ, VOICE_MAX_HZ = 65.0, 1100.0
VOICED_CONFIDENCE = 0.5
# Тише пика вокала на столько дБ - это остатки музыки и реверберация, а не пение.
SILENCE_BELOW_PEAK_DB = 38.0
# Та же высота (с точностью до октавы), а второй певец громче на столько дБ - это его отзвук.
BLEED_DB, BLEED_SEMITONES = 15.0, 0.7
# Место без солиста показываем, только если высота близка к его мелодии рядом; иначе это бэк-вокал.
NEAR_SOLO_SECONDS, NEAR_SOLO_SEMITONES = 3.0, 5.0
# Обрывок короче этого между паузами или скачками - ошибка распознавания, а не пение.
MIN_RUN_SECONDS, JUMP_SEMITONES = 0.08, 5.0
CONSONANT_SECONDS = 0.08
# Дальше этого слово не продлеваем: длинный хвост может быть уже другим голосом.
MAX_TAIL_SECONDS = 1.0
# У слова из настоящего текста начало известно точно, поэтому долгую ноту можно тянуть дальше.
MAX_ALIGNED_TAIL_SECONDS = 4.0
# Слово поёт и второй голос, если он звучит хотя бы такую долю от времени первого.
SHARED_WORD_RATIO = 0.5
# Столько пения подряд без единого слова - пропуск распознавания, а не вокализ.
MISSED_SINGING_SECONDS = 3.0
# Паузы короче этой (вдох, глухие согласные) не прерывают пение.
BREATH_SECONDS = 1.0


def separate(source: Path, model: str, stems: dict[str, str], force: bool) -> None:
    """Раскладывает запись на дорожки; stems - имя дорожки у модели -> имя файла без расширения."""
    if not force and all((source.parent / f"{name}.flac").exists() for name in stems.values()):
        return
    command = [
        "audio-separator", str(source),
        "--model_file_dir", os.environ["MODELS_DIR"],
        "-m", model,
        "--output_dir", str(source.parent),
        "--output_format", "FLAC",
        "--custom_output_names", json.dumps(stems),
    ]
    if len(stems) == 1:
        command += ["--single_stem", next(iter(stems))]
    subprocess.run(command, check=True)


def detect(path: Path):
    from swift_f0 import SwiftF0

    return SwiftF0().detect_file(path, fmin=VOICE_MIN_HZ, fmax=VOICE_MAX_HZ)


def to_midi(pitch):
    return 69.0 + 12.0 * np.log2(np.maximum(pitch.pitch_hz, 1.0) / 440.0)


def sounding(pitch, floor_db):
    return (pitch.confidence >= VOICED_CONFIDENCE) & (pitch.loudness_db >= floor_db)


def floor_of(pitch):
    return np.percentile(pitch.loudness_db, 99) - SILENCE_BELOW_PEAK_DB


def near_solo(times, midi, sure, unsure):
    """Оставляет из неуверенных кадров те, что продолжают мелодию солиста."""
    keep = np.zeros(len(times), dtype=bool)
    reach = round(NEAR_SOLO_SECONDS / (times[1] - times[0])) if len(times) > 1 else 0
    for i in np.flatnonzero(unsure):
        window = slice(max(0, i - reach), i + reach + 1)
        solo = midi[window][sure[window]]
        keep[i] = len(solo) >= 10 and abs(midi[i] - np.median(solo)) <= NEAR_SOLO_SEMITONES
    return keep


def drop_blips(times, midi, voiced):
    """Убирает короткие обрывки между паузами и резкими скачками."""
    voiced = voiced.copy()
    if len(times) < 2:
        return voiced
    shortest = MIN_RUN_SECONDS / (times[1] - times[0])
    start = None
    for i in range(len(times) + 1):
        broken = i == len(times) or not voiced[i] or (
            start is not None and i > start and abs(midi[i] - midi[i - 1]) > JUMP_SEMITONES
        )
        if start is not None and broken:
            if i - start < shortest:
                voiced[start:i] = False
            start = None
        if start is None and i < len(times) and voiced[i]:
            start = i
    return voiced


def build_voice(name, pitch, midi, voiced, sure, loudness_db):
    """Собирает один голос: линия по кадрам и ноты."""
    from swift_f0 import PitchResult, segment_notes

    times = pitch.timestamps
    voiced = drop_blips(times, midi, voiced)
    clean = PitchResult(
        timestamps=times,
        pitch_hz=440.0 * 2 ** ((midi - 69.0) / 12.0),
        confidence=np.where(voiced, np.maximum(pitch.confidence, VOICED_CONFIDENCE), 0.0),
        loudness_db=loudness_db,
    )
    jumps = np.flatnonzero(voiced[1:] & voiced[:-1] & (np.abs(np.diff(midi)) > JUMP_SEMITONES)) + 1
    notes = []
    for note in segment_notes(clean):
        # Нота не перешагивает скачок: на нём рвётся и линия.
        cuts = [float(times[j]) for j in jumps if note.start < times[j] < note.end]
        for start, end in zip([float(note.start), *cuts], [*cuts, float(note.end)]):
            inside = (times >= start) & (times < end)
            if inside.any() and voiced[inside].mean() >= 0.5:
                notes.append({
                    "start": round(start, 3),
                    "end": round(end, 3),
                    "midi": round(float(np.median(midi[inside & voiced])), 2),
                    "sure": bool(sure[inside].mean() >= 0.5),
                })
    return {
        "name": name,
        # Высота в полутонах MIDI на каждый кадр; null - голоса нет.
        "pitch": [round(float(m), 2) if v else None for m, v in zip(midi, voiced)],
        # 1 - высота по отдельной дорожке певца, 0 - по всему вокалу: может быть бэк-вокал.
        "sure": [int(x) for x in sure],
        "notes": notes,
    }


def solo_line(song_dir: Path):
    """Высота по солисту, а где он не слышен отдельно - по всему вокалу с пометкой sure=0."""
    whole, solo = detect(song_dir / "vocals.flac"), detect(song_dir / "lead.flac")
    if len(whole.timestamps) != len(solo.timestamps):
        raise ValueError("vocals.flac и lead.flac разной длины: пересчитайте с --force")
    sure = sounding(solo, floor_of(solo))
    midi = np.where(sure, to_midi(solo), to_midi(whole))
    extra = near_solo(whole.timestamps, midi, sure, sounding(whole, floor_of(whole)) & ~sure)
    # Громкость с одной дорожки: на стыке двух разных ноты рвались бы из-за перепада уровня.
    solo.confidence = np.where(sure, solo.confidence, whole.confidence)
    return solo, midi, sure | extra, sure, whole.loudness_db


def solo_voice(song_dir: Path, name: str):
    return [build_voice(name, *solo_line(song_dir))]


def read_parts(song_dir: Path, names: list[str]) -> list[tuple[float, float, int]]:
    """Кто поёт один: parts.txt со строками «0:12-1:09 Иванов». Что не названо, поют вместе.

    Модель делит голоса на мужской и женский по звуку и путает высокого тенора с женщиной; человек знает точнее.
    """
    path = song_dir / "parts.txt"
    if not path.exists():
        return []
    parts = []
    for line in path.read_text().splitlines():
        if not line.strip():
            continue
        span, _, name = line.strip().partition(" ")
        start, end = (sum(float(x) * 60**i for i, x in enumerate(reversed(t.split(":")))) for t in span.split("-"))
        if name.strip() not in names or start >= end:
            raise ValueError(f"{path.name}: не понимаю строку «{line}», певцы: {', '.join(names)}")
        parts.append((start, end, names.index(name.strip())))
    return parts


def duet_voices(song_dir: Path, names: list[str]):
    """По линии на каждого певца; отзвук одного в дорожке другого отбрасывается."""
    whole = detect(song_dir / "vocals.flac")
    floor = floor_of(whole)
    tracks = [detect(song_dir / "male.flac"), detect(song_dir / "female.flac")]
    if len({len(track.timestamps) for track in [whole, *tracks]}) != 1:
        raise ValueError("vocals.flac, male.flac и female.flac разной длины: пересчитайте с --force")
    apart = np.abs((to_midi(tracks[0]) - to_midi(tracks[1]) + 6.0) % 12.0 - 6.0)
    parts = read_parts(song_dir, names)
    line = solo_line(song_dir) if parts else None
    voices = []
    for n, (name, own, other) in enumerate(zip(names, tracks, reversed(tracks))):
        bleed = sounding(other, floor) & (own.loudness_db < other.loudness_db - BLEED_DB) & (apart < BLEED_SEMITONES)
        voiced, midi, sure, loudness = sounding(own, floor) & ~bleed, to_midi(own), np.ones(len(bleed), dtype=bool), own.loudness_db.copy()
        for start, end, singer in parts:
            # Поёт один: линия берётся как в обычной песне, без подпевок, второй молчит.
            alone = (whole.timestamps >= start) & (whole.timestamps < end)
            pitch, solo_midi, solo_voiced, solo_sure, solo_loudness = line
            voiced[alone] = solo_voiced[alone] & (singer == n)
            midi[alone], sure[alone], loudness[alone], own.confidence[alone] = solo_midi[alone], solo_sure[alone], solo_loudness[alone], pitch.confidence[alone]
        voices.append(build_voice(name, own, midi, voiced, sure, loudness))
    return voices


def missed_singing(lines: list, times, voiced) -> list[tuple[float, float]]:
    """Непрерывные участки пения, на которых нет ни одного слова."""
    words = sorted((w for line in lines for w in line["words"]), key=lambda w: w["start"])
    uncovered = voiced.copy()
    for word in words:
        uncovered[(times >= word["start"]) & (times <= word["end"])] = False
    frames = np.flatnonzero(uncovered)
    if not len(frames):
        return []
    holes = []
    for run in np.split(frames, np.flatnonzero(np.diff(times[frames]) > BREATH_SECONDS) + 1):
        start, end = float(times[run[0]]), float(times[run[-1]])
        # Слово внутри участка делит его: распознавать поверх готовых слов нельзя.
        inner = [w for w in words if start < w["start"] < end]
        for left, right in zip([start, *(w["end"] for w in inner)], [*(w["start"] for w in inner), end]):
            sung = ((times[run] >= left) & (times[run] <= right)).sum() * (times[1] - times[0])
            if sung >= MISSED_SINGING_SECONDS:
                before = max((w["end"] for w in words if w["end"] <= left + 0.01), default=0.0)
                after = min((w["start"] for w in words if w["start"] >= right - 0.01), default=float(times[-1]))
                holes.append((max(before, left - 0.5), min(after, right + 0.5)))
    return holes


def split_at(lines: list, moment: float) -> list:
    """Разрывает строку, внутрь которой попадает найденный пропуск."""
    result = []
    for line in lines:
        head = [w for w in line["words"] if w["start"] < moment]
        tail = [w for w in line["words"] if w["start"] >= moment]
        result += [{"words": part} for part in (head, tail) if part]
    return result


def listener():
    """Распознавание слов: на маке с чипом Apple через MLX, на остальных компьютерах через faster-whisper."""
    if platform.system() == "Darwin" and platform.machine() == "arm64" and os.environ.get("WHISPER") != "faster":
        import mlx_whisper

        def hear(path, **options):
            result = mlx_whisper.transcribe(path, path_or_hf_repo=WHISPER_MLX, **options)
            return result["language"], [[(w["word"], w["start"], w["end"]) for w in s.get("words", [])] for s in result["segments"]]
    else:
        import librosa
        from faster_whisper import WhisperModel

        # Видеокарту он находит сам, а int8 и на обычном процессоре считает за разумное время.
        model = WhisperModel(os.environ.get("WHISPER_MODEL", WHISPER_FASTER), compute_type="int8")

        def hear(path, **options):
            # Звук читаем сами: встроенное чтение ломается с новыми версиями библиотеки av.
            segments, info = model.transcribe(librosa.load(path, sr=16000, mono=True)[0], **options)
            return info.language, [[(w.word, w.start, w.end) for w in s.words or []] for s in segments]
    return hear


def transcribe(song_dir: Path, language: str | None, times, voiced, force: bool) -> dict:
    cache = song_dir / "words.json"
    if cache.exists() and not force:
        saved = json.loads(cache.read_text())
        if language in (None, saved["language"]):
            return saved

    hear = listener()

    def recognize(language, **options):
        # Без условия на прошлый текст: иначе одна ошибка на проигрыше тянется через всю песню.
        found, segments = hear(str(song_dir / "vocals.flac"), language=language, word_timestamps=True, condition_on_previous_text=False, **options)
        lines = []
        for segment in segments:
            words = [{"text": text.strip(), "start": round(float(start), 3), "end": round(float(end), 3)} for text, start, end in segment if text.strip()]
            if words:
                lines.append({"words": words})
        return found, lines

    language, lines = recognize(language, hallucination_silence_threshold=2.0)
    # Whisper любит пропускать повторы припева: такие места распознаём отдельно.
    for start, end in missed_singing(lines, times, voiced):
        _, found = recognize(language, clip_timestamps=[start, end])
        lines = split_at(lines, start) + [line for line in found if line["words"][0]["start"] >= start - 0.1 and line["words"][-1]["end"] <= end + 0.1]
    lines.sort(key=lambda line: line["words"][0]["start"])
    data = {"language": language, "lines": lines}
    cache.write_text(json.dumps(data, ensure_ascii=False, indent=1))
    return data


def place_words(lines: list, times, voiced_by_voice: list, known: bool = False) -> list:
    """Прижимает границы слов к звучащему голосу и отмечает, кто поёт слово.

    Whisper растягивает слова на соседние паузы, поэтому его границы - только подсказка.
    """
    words = [dict(w) for line in lines for w in line["words"]]
    for i, word in enumerate(words):
        limit = words[i + 1]["start"] if i + 1 < len(words) else float(times[-1])
        start, end = word["start"], min(word["end"], limit)
        # Кто поёт, решаем до продления слова: в хвосте может вступить уже другой певец.
        inside = (times >= start) & (times <= end)
        heard = [int(v[inside].sum()) for v in voiced_by_voice]
        word["voices"] = [n for n, count in enumerate(heard) if count and count >= SHARED_WORD_RATIO * max(heard)]
        if word["voices"]:
            voiced = np.logical_or.reduce([voiced_by_voice[n] for n in word["voices"]])
            frames = np.flatnonzero(inside & voiced)
            # Глухая согласная звучит раньше, чем у голоса появляется высота.
            start = max(start, float(times[frames[0]]) - CONSONANT_SECONDS)
            # Слово тянется, пока голос не замолчал, не началось следующее слово и хвост не слишком длинный.
            last, until = frames[-1], min(limit, end + (MAX_ALIGNED_TAIL_SECONDS if known else MAX_TAIL_SECONDS))
            while last + 1 < len(times) and voiced[last + 1] and times[last + 1] <= until:
                last += 1
            end = min(limit, max(float(times[last]), start + 0.05))
        word["start"], word["end"] = round(start, 3), round(max(start, end), 3)
    rest = iter(words)
    placed = [{"words": [next(rest) for _ in line["words"]]} for line in lines]
    # Распознанная строка, под которой никто не поёт, - выдумка на проигрыше. В настоящем тексте это бэк-вокал.
    return [line for line in placed if known or any(word["voices"] for word in line["words"])]


def language_of(title: str) -> str | None:
    """Язык по буквам названия: на слух Whisper иногда принимает русскую песню за английскую."""
    if not re.search("[а-яёіїєґ]", title, re.I):
        return None
    return "uk" if re.search("[іїєґ]", title, re.I) else "ru"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("song_dir", type=Path)
    parser.add_argument("--title")
    parser.add_argument("--artist")
    parser.add_argument("--credit", help="лицензия и источник записи")
    parser.add_argument("--language", default=None, help="ru, en, ...; по умолчанию определяется сам")
    parser.add_argument("--duet", default=None, metavar="ОН,ОНА", help="дуэт мужчины и женщины: их имена через запятую")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    if (ready := args.song_dir / "song.json").exists():
        old = json.loads(ready.read_text())
        old["duet"] = ",".join(v["name"] for v in old["voices"]) if len(old["voices"]) == 2 else None
        for option in ("title", "artist", "credit", "language", "duet"):
            if getattr(args, option) is None:
                setattr(args, option, old[option])
    if not args.title:
        parser.error("нужно название: --title")
    args.artist, args.credit = args.artist or "", args.credit or ""
    args.language = args.language or language_of(args.title)
    names = [n.strip() for n in args.duet.split(",")] if args.duet else None
    if names and len(names) != 2:
        parser.error('--duet ждёт два имени через запятую, например "Иванов,Петрова"')

    song_dir = args.song_dir.resolve()
    source = next(p for p in sorted(song_dir.glob("source.*")) if p.suffix in {".mp3", ".wav", ".flac", ".m4a"})
    started = time.time()

    def step(text: str) -> None:
        print(f"[{time.time() - started:6.1f}s] {text}", flush=True)

    step("разделение на голос и музыку")
    separate(source, SEPARATION_MODEL, {"Vocals": "vocals", "Instrumental": "instrumental"}, args.force)
    if names:
        step("разделение дуэта на два голоса")
        separate(song_dir / "vocals.flac", DUET_MODEL, {"male": "male", "female": "female"}, args.force)
    if not names or read_parts(song_dir, names):
        step("солист без бэк-вокала")
        separate(source, LEAD_MODEL, {"Vocals": "lead"}, args.force)
    step("высота голоса")
    voices = duet_voices(song_dir, names) if names else solo_voice(song_dir, args.artist)
    times = detect(song_dir / "vocals.flac").timestamps
    step("слова")
    voiced = [np.array([p is not None for p in v["pitch"]]) for v in voices]
    transcript = transcribe(song_dir, args.language, times, np.logical_or.reduce(voiced), args.force)
    lines, origin = transcript["lines"], None
    heard = [word for line in lines for word in line["words"]]
    if found := lyrics.find(song_dir, args.artist, args.title, heard, args.force):
        step(f"настоящий текст: {found['source']}, совпадает с услышанным на {found['likeness']:.0%}")
        try:
            lines, origin = lyrics.place(found, lines, song_dir / "vocals.flac", times, np.logical_or.reduce(voiced)), found["source"]
        except ValueError as error:
            step(f"{error}, остаётся распознанный")
    else:
        step("настоящий текст не нашёлся, остаётся распознанный")

    song = {
        "format": FORMAT,
        "title": args.title,
        "artist": args.artist,
        "credit": args.credit,
        "language": transcript["language"],
        "duration": round(float(times[-1]), 3),
        "frame": round(float(times[1] - times[0]), 6),
        "firstFrame": round(float(times[0]), 6),
        "voices": voices,
        # Откуда текст: из LRCLIB или из своего файла; null - распознан.
        "lyrics": origin,
        "lines": place_words(lines, times, voiced, origin is not None),
    }
    (song_dir / "song.json").write_text(json.dumps(song, ensure_ascii=False))
    for voice, heard in zip(voices, voiced):
        line = np.array([p for p in voice["pitch"] if p is not None])
        if len(line):
            low, high = np.percentile(line, [2, 98])
            sure = np.array(voice["sure"], dtype=bool)[heard].mean()
            step(f"{voice['name']}: поёт {len(line) * song['frame']:.0f} с, MIDI {low:.1f}-{high:.1f}, уверенно {sure:.0%}")
        else:
            step(f"{voice['name']}: голоса не нашлось, похоже на минусовку")
    step(f"готово: строк {len(song['lines'])}, слов {sum(len(l['words']) for l in song['lines'])}")


if __name__ == "__main__":
    main()
