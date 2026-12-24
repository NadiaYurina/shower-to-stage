"""Делает в папке ненастоящую песню из гудков: проверкам не нужны чужие записи. python3 demo_song.py ПАПКА [slug]"""

import json
import math
import struct
import subprocess
import sys
import wave
from pathlib import Path

RATE, SECONDS, FRAME, NOTE = 44100, 24, 0.016, 1.5
MELODY = [57, 59, 60, 62, 64, 62, 60, 59]


def midi_at(time: float) -> float | None:
    """Полторы секунды на ноту, последняя четверть секунды - вдох; первые три секунды только музыка."""
    return MELODY[int(time / NOTE) % len(MELODY)] if time >= 3 and time % NOTE < NOTE - 0.25 else None


def main() -> None:
    song_dir = Path(sys.argv[1]) / (sys.argv[2] if len(sys.argv) > 2 else "demo-gudki")
    song_dir.mkdir(parents=True, exist_ok=True)
    for name in ("vocals", "instrumental"):
        phase, sound = 0.0, bytearray()
        for i in range(RATE * SECONDS):
            time = i / RATE
            midi = midi_at(time) if name == "vocals" else 45
            phase += 440 * 2 ** (((midi or 45) - 69) / 12) / RATE
            level = 0 if midi is None else 0.3 if name == "vocals" else 0.2 * math.exp(-6 * (time % 0.75))
            value = int(32767 * level * sum(math.sin(2 * math.pi * phase * k) / k for k in (1, 2, 3)) / 1.9)
            sound += struct.pack("<h", value)
        wav = song_dir / f"{name}.wav"
        with wave.open(str(wav), "wb") as file:
            file.setparams((1, 2, RATE, 0, "NONE", ""))
            file.writeframes(bytes(sound))
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(wav), str(song_dir / f"{name}.flac")], check=True)
        wav.unlink()
    pitch = [midi_at(i * FRAME) for i in range(int(SECONDS / FRAME))]
    starts = [n * NOTE for n in range(2, int(SECONDS / NOTE))]
    words = [{"text": f"гу-{n + 1}", "start": start, "end": start + NOTE - 0.25, "voices": [0]} for n, start in enumerate(starts)]
    (song_dir / "song.json").write_text(json.dumps({
        "format": 2, "title": "Гудки", "artist": "Проверка", "credit": "Сделано программой", "language": "ru",
        "duration": SECONDS, "frame": FRAME, "firstFrame": 0,
        "voices": [{"name": "Проверка", "pitch": pitch, "sure": [int(p is not None) for p in pitch],
                    "notes": [{"start": s, "end": s + NOTE - 0.25, "midi": midi_at(s), "sure": True} for s in starts]}],
        "lyrics": None, "lines": [{"words": words[i : i + 4]} for i in range(0, len(words), 4)],
    }, ensure_ascii=False))
    print(song_dir)


if __name__ == "__main__":
    main()
