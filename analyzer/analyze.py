"""Song -> song.json: voice pitch, notes and words on one timeline.

Usually called by add.py. On its own: source env.sh && uv run python analyze.py ../data/songs/<slug> --title "..." --artist "..."
Duet of a man and a woman: add --duet "Man's name,Woman's name".
The song folder must contain source.mp3 (or .wav/.flac/.m4a). Existing tracks (*.flac)
and words.json are not recomputed; add --force to recompute them.
A song that was already analysed can be redone without options: title and singers come from song.json.
Lyrics come from LRCLIB; put your own next to the song as lyrics.lrc or lyrics.txt.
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
# Keeps only the lead singer: without it the line jumps to the backing vocals in choruses.
LEAD_MODEL = "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt"
# Splits the already separated vocals into male and female.
DUET_MODEL = "model_chorus_bs_roformer_ep_267_sdr_24.1275.ckpt"
WHISPER_MLX, WHISPER_FASTER = "mlx-community/whisper-large-v3-turbo", "large-v3-turbo"

# Goes up together with SONG_FORMAT in web/src/song.ts when the structure of song.json changes.
FORMAT = 2

# Singing voice range: from low bass to high soprano.
VOICE_MIN_HZ, VOICE_MAX_HZ = 65.0, 1100.0
VOICED_CONFIDENCE = 0.5
# This many dB below the vocal peak is leftover music and reverb, not singing.
SILENCE_BELOW_PEAK_DB = 38.0
# Same pitch (ignoring octaves) and the other singer is louder by this many dB: it is their bleed.
BLEED_DB, BLEED_SEMITONES = 15.0, 0.7
# A spot without the lead is shown only if the pitch is close to the lead melody nearby; otherwise it is backing vocals.
NEAR_SOLO_SECONDS, NEAR_SOLO_SEMITONES = 3.0, 5.0
# A fragment shorter than this between pauses or jumps is a detection error, not singing.
MIN_RUN_SECONDS, JUMP_SEMITONES = 0.08, 5.0
CONSONANT_SECONDS = 0.08
# Words are not extended beyond this: a long tail may already be another voice.
MAX_TAIL_SECONDS = 1.0
# A word from the real lyrics has an exact start, so a long note can be extended further.
MAX_ALIGNED_TAIL_SECONDS = 4.0
# The second voice sings the word too if it sounds for at least this share of the first voice's time.
SHARED_WORD_RATIO = 0.5
# This much continuous singing without a single word is a recognition gap, not a vocalise.
MISSED_SINGING_SECONDS = 3.0
# Pauses shorter than this (breath, voiceless consonants) do not interrupt singing.
BREATH_SECONDS = 1.0


def separate(source: Path, model: str, stems: dict[str, str], force: bool) -> None:
    """Splits a recording into tracks; stems maps the model's track name -> file name without extension."""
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
    """Of the unsure frames, keeps those that continue the lead melody."""
    keep = np.zeros(len(times), dtype=bool)
    reach = round(NEAR_SOLO_SECONDS / (times[1] - times[0])) if len(times) > 1 else 0
    for i in np.flatnonzero(unsure):
        window = slice(max(0, i - reach), i + reach + 1)
        solo = midi[window][sure[window]]
        keep[i] = len(solo) >= 10 and abs(midi[i] - np.median(solo)) <= NEAR_SOLO_SEMITONES
    return keep


def drop_blips(times, midi, voiced):
    """Removes short fragments between pauses and sharp jumps."""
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
    """Builds one voice: the per-frame line and the notes."""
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
        # A note does not cross a jump: the line breaks there too.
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
        # Pitch in MIDI semitones for each frame; null means no voice.
        "pitch": [round(float(m), 2) if v else None for m, v in zip(midi, voiced)],
        # 1: pitch from the singer's own track, 0: from the full vocals, so it may be backing vocals.
        "sure": [int(x) for x in sure],
        "notes": notes,
    }


def solo_line(song_dir: Path):
    """Pitch from the lead singer; where the lead is not heard separately, from the full vocals, marked sure=0."""
    whole, solo = detect(song_dir / "vocals.flac"), detect(song_dir / "lead.flac")
    if len(whole.timestamps) != len(solo.timestamps):
        raise ValueError("vocals.flac and lead.flac differ in length: rerun with --force")
    sure = sounding(solo, floor_of(solo))
    midi = np.where(sure, to_midi(solo), to_midi(whole))
    extra = near_solo(whole.timestamps, midi, sure, sounding(whole, floor_of(whole)) & ~sure)
    # Loudness from one track: where two different tracks meet, the level change would break notes.
    solo.confidence = np.where(sure, solo.confidence, whole.confidence)
    return solo, midi, sure | extra, sure, whole.loudness_db


def solo_voice(song_dir: Path, name: str):
    return [build_voice(name, *solo_line(song_dir))]


def read_parts(song_dir: Path, names: list[str]) -> list[tuple[float, float, int]]:
    """Who sings alone: parts.txt with lines like "0:12-1:09 Smith". Anything not listed is sung together.

    The model splits voices into male and female by sound and mistakes a high tenor for a woman; a person knows better.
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
            raise ValueError(f"{path.name}: cannot parse line '{line}', singers: {', '.join(names)}")
        parts.append((start, end, names.index(name.strip())))
    return parts


def duet_voices(song_dir: Path, names: list[str]):
    """One line per singer; bleed of one singer in the other's track is dropped."""
    whole = detect(song_dir / "vocals.flac")
    floor = floor_of(whole)
    tracks = [detect(song_dir / "male.flac"), detect(song_dir / "female.flac")]
    if len({len(track.timestamps) for track in [whole, *tracks]}) != 1:
        raise ValueError("vocals.flac, male.flac and female.flac differ in length: rerun with --force")
    apart = np.abs((to_midi(tracks[0]) - to_midi(tracks[1]) + 6.0) % 12.0 - 6.0)
    parts = read_parts(song_dir, names)
    line = solo_line(song_dir) if parts else None
    voices = []
    for n, (name, own, other) in enumerate(zip(names, tracks, reversed(tracks))):
        bleed = sounding(other, floor) & (own.loudness_db < other.loudness_db - BLEED_DB) & (apart < BLEED_SEMITONES)
        voiced, midi, sure, loudness = sounding(own, floor) & ~bleed, to_midi(own), np.ones(len(bleed), dtype=bool), own.loudness_db.copy()
        for start, end, singer in parts:
            # One singer alone: the line is taken as in a regular song, without backing vocals; the other is silent.
            alone = (whole.timestamps >= start) & (whole.timestamps < end)
            pitch, solo_midi, solo_voiced, solo_sure, solo_loudness = line
            voiced[alone] = solo_voiced[alone] & (singer == n)
            midi[alone], sure[alone], loudness[alone], own.confidence[alone] = solo_midi[alone], solo_sure[alone], solo_loudness[alone], pitch.confidence[alone]
        voices.append(build_voice(name, own, midi, voiced, sure, loudness))
    return voices


def missed_singing(lines: list, times, voiced) -> list[tuple[float, float]]:
    """Continuous stretches of singing that have no words at all."""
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
        # A word inside the stretch splits it: recognition must not run over existing words.
        inner = [w for w in words if start < w["start"] < end]
        for left, right in zip([start, *(w["end"] for w in inner)], [*(w["start"] for w in inner), end]):
            sung = ((times[run] >= left) & (times[run] <= right)).sum() * (times[1] - times[0])
            if sung >= MISSED_SINGING_SECONDS:
                before = max((w["end"] for w in words if w["end"] <= left + 0.01), default=0.0)
                after = min((w["start"] for w in words if w["start"] >= right - 0.01), default=float(times[-1]))
                holes.append((max(before, left - 0.5), min(after, right + 0.5)))
    return holes


def split_at(lines: list, moment: float) -> list:
    """Splits the line that has the found gap inside it."""
    result = []
    for line in lines:
        head = [w for w in line["words"] if w["start"] < moment]
        tail = [w for w in line["words"] if w["start"] >= moment]
        result += [{"words": part} for part in (head, tail) if part]
    return result


def listener():
    """Word recognition: MLX on a Mac with an Apple chip, faster-whisper on other computers."""
    if platform.system() == "Darwin" and platform.machine() == "arm64" and os.environ.get("WHISPER") != "faster":
        import mlx_whisper

        def hear(path, **options):
            result = mlx_whisper.transcribe(path, path_or_hf_repo=WHISPER_MLX, **options)
            return result["language"], [[(w["word"], w["start"], w["end"]) for w in s.get("words", [])] for s in result["segments"]]
    else:
        import librosa
        from faster_whisper import WhisperModel

        # It finds the GPU by itself, and int8 runs in reasonable time even on a regular CPU.
        model = WhisperModel(os.environ.get("WHISPER_MODEL", WHISPER_FASTER), compute_type="int8")

        def hear(path, **options):
            # We read the audio ourselves: the built-in reader breaks with newer versions of the av library.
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
        # Not conditioned on previous text: otherwise one error in an instrumental break carries through the whole song.
        found, segments = hear(str(song_dir / "vocals.flac"), language=language, word_timestamps=True, condition_on_previous_text=False, **options)
        lines = []
        for segment in segments:
            words = [{"text": text.strip(), "start": round(float(start), 3), "end": round(float(end), 3)} for text, start, end in segment if text.strip()]
            if words:
                lines.append({"words": words})
        return found, lines

    language, lines = recognize(language, hallucination_silence_threshold=2.0)
    # Whisper tends to skip repeated choruses: such places are recognised separately.
    for start, end in missed_singing(lines, times, voiced):
        _, found = recognize(language, clip_timestamps=[start, end])
        lines = split_at(lines, start) + [line for line in found if line["words"][0]["start"] >= start - 0.1 and line["words"][-1]["end"] <= end + 0.1]
    lines.sort(key=lambda line: line["words"][0]["start"])
    data = {"language": language, "lines": lines}
    cache.write_text(json.dumps(data, ensure_ascii=False, indent=1))
    return data


def place_words(lines: list, times, voiced_by_voice: list, known: bool = False) -> list:
    """Snaps word boundaries to the sounding voice and marks who sings each word.

    Whisper stretches words over neighbouring pauses, so its boundaries are only a hint.
    """
    words = [dict(w) for line in lines for w in line["words"]]
    for i, word in enumerate(words):
        limit = words[i + 1]["start"] if i + 1 < len(words) else float(times[-1])
        start, end = word["start"], min(word["end"], limit)
        # Who sings is decided before extending the word: another singer may come in during the tail.
        inside = (times >= start) & (times <= end)
        heard = [int(v[inside].sum()) for v in voiced_by_voice]
        word["voices"] = [n for n, count in enumerate(heard) if count and count >= SHARED_WORD_RATIO * max(heard)]
        if word["voices"]:
            voiced = np.logical_or.reduce([voiced_by_voice[n] for n in word["voices"]])
            frames = np.flatnonzero(inside & voiced)
            # A voiceless consonant sounds before the voice has a pitch.
            start = max(start, float(times[frames[0]]) - CONSONANT_SECONDS)
            # The word extends until the voice stops, the next word starts or the tail gets too long.
            last, until = frames[-1], min(limit, end + (MAX_ALIGNED_TAIL_SECONDS if known else MAX_TAIL_SECONDS))
            while last + 1 < len(times) and voiced[last + 1] and times[last + 1] <= until:
                last += 1
            end = min(limit, max(float(times[last]), start + 0.05))
        word["start"], word["end"] = round(start, 3), round(max(start, end), 3)
    rest = iter(words)
    placed = [{"words": [next(rest) for _ in line["words"]]} for line in lines]
    # A recognised line with nobody singing under it is made up over an instrumental break. In the real lyrics it is backing vocals.
    return [line for line in placed if known or any(word["voices"] for word in line["words"])]


def language_of(title: str) -> str | None:
    """Language from the letters of the title: by ear, Whisper sometimes takes a Russian song for an English one."""
    if not re.search("[а-яёіїєґ]", title, re.I):
        return None
    return "uk" if re.search("[іїєґ]", title, re.I) else "ru"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("song_dir", type=Path)
    parser.add_argument("--title")
    parser.add_argument("--artist")
    parser.add_argument("--credit", help="license and source of the recording")
    parser.add_argument("--language", default=None, help="ru, en, ...; detected automatically by default")
    parser.add_argument("--duet", default=None, metavar="HIM,HER", help="duet of a man and a woman: their names separated by a comma")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    if (ready := args.song_dir / "song.json").exists():
        old = json.loads(ready.read_text())
        old["duet"] = ",".join(v["name"] for v in old["voices"]) if len(old["voices"]) == 2 else None
        for option in ("title", "artist", "credit", "language", "duet"):
            if getattr(args, option) is None:
                setattr(args, option, old[option])
    if not args.title:
        parser.error("a title is required: --title")
    args.artist, args.credit = args.artist or "", args.credit or ""
    args.language = args.language or language_of(args.title)
    names = [n.strip() for n in args.duet.split(",")] if args.duet else None
    if names and len(names) != 2:
        parser.error('--duet expects two names separated by a comma, for example "Smith,Jones"')

    song_dir = args.song_dir.resolve()
    source = next(p for p in sorted(song_dir.glob("source.*")) if p.suffix in {".mp3", ".wav", ".flac", ".m4a"})
    started = time.time()

    def step(text: str) -> None:
        print(f"[{time.time() - started:6.1f}s] {text}", flush=True)

    step("separating voice and music")
    separate(source, SEPARATION_MODEL, {"Vocals": "vocals", "Instrumental": "instrumental"}, args.force)
    if names:
        step("splitting the duet into two voices")
        separate(song_dir / "vocals.flac", DUET_MODEL, {"male": "male", "female": "female"}, args.force)
    if not names or read_parts(song_dir, names):
        step("lead singer without backing vocals")
        separate(source, LEAD_MODEL, {"Vocals": "lead"}, args.force)
    step("voice pitch")
    voices = duet_voices(song_dir, names) if names else solo_voice(song_dir, args.artist)
    times = detect(song_dir / "vocals.flac").timestamps
    step("words")
    voiced = [np.array([p is not None for p in v["pitch"]]) for v in voices]
    transcript = transcribe(song_dir, args.language, times, np.logical_or.reduce(voiced), args.force)
    lines, origin = transcript["lines"], None
    heard = [word for line in lines for word in line["words"]]
    if found := lyrics.find(song_dir, args.artist, args.title, heard, args.force):
        step(f"real lyrics: {found['source']}, {found['likeness']:.0%} match with what was heard")
        try:
            lines, origin = lyrics.place(found, lines, song_dir / "vocals.flac", times, np.logical_or.reduce(voiced)), found["source"]
        except ValueError as error:
            step(f"{error}, keeping the recognised text")
    else:
        step("real lyrics not found, keeping the recognised text")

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
        # Where the lyrics came from: LRCLIB or your own file; null means recognised.
        "lyrics": origin,
        "lines": place_words(lines, times, voiced, origin is not None),
    }
    (song_dir / "song.json").write_text(json.dumps(song, ensure_ascii=False))
    for voice, heard in zip(voices, voiced):
        line = np.array([p for p in voice["pitch"] if p is not None])
        if len(line):
            low, high = np.percentile(line, [2, 98])
            sure = np.array(voice["sure"], dtype=bool)[heard].mean()
            step(f"{voice['name']}: sings {len(line) * song['frame']:.0f} s, MIDI {low:.1f}-{high:.1f}, sure {sure:.0%}")
        else:
            step(f"{voice['name']}: no voice found, looks like a backing track")
    step(f"done: lines {len(song['lines'])}, words {sum(len(l['words']) for l in song['lines'])}")


if __name__ == "__main__":
    main()
