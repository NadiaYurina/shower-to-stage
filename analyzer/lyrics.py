"""Real song lyrics: finds them in the open LRCLIB database and aligns the words to the voice.

Your own lyrics take priority over found ones: put lyrics.lrc (timed lines) or lyrics.txt next to the song.
"""

from __future__ import annotations

import json
import re
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from difflib import SequenceMatcher
from pathlib import Path

import numpy as np

API = "https://lrclib.net/api/search"
# The model was trained on 1130 languages and uses Latin letters. Weights are CC BY-NC: personal use only.
ALIGN_MODEL = "MahmoudAshraf/mms-300m-1130-forced-aligner"
RATE, HOP = 16000, 320
CHUNK_SECONDS, CONTEXT_SECONDS = 30, 2
# This share of words must match in both the found and the heard text: otherwise it is another song or a fragment.
MIN_LIKENESS = 0.5
# A heard line missing from the lyrics is kept if it has this many words and there is real singing under it.
EXTRA_WORDS, EXTRA_VOICED = 4, 0.7
# Labels before a colon that are not sung; singer names are added to them.
LABELS = {"припев", "куплет", "бридж", "вместе", "все", "оба", "он", "она", "verse", "chorus", "bridge", "intro", "outro", "both", "all", "coro", "verso", "estribillo"}
# If LRC lines drift from our recording more than this, it is another version and its timing is no use.
MAX_SPREAD_SECONDS = 1.5
# How far a word may move from its expected place, and from what distance that becomes suspicious:
# in a chorus of identical words the letters do not tell which repeat it is.
REACH_SECONDS, DOUBT_SECONDS = 4.0, 1.0
LONG_WORD_SECONDS = 2.5

CYRILLIC = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюяіўєї", "a b v g d e yo zh z i y k l m n o p r s t u f kh ts ch sh shch  y  e yu ya i u ye yi".split(" ")))
STAMP = re.compile(r"\[(\d+):(\d+(?:[.:]\d+)?)\]")


def plain(word: str) -> str:
    """Word for comparison: without case, punctuation or the difference between "е" and "ё"."""
    return "".join(c for c in unicodedata.normalize("NFKD", word.lower().replace("ё", "е").replace("й", "и")) if c.isalnum())


def spell(word: str) -> str:
    """Word in the model's letters: a-z and the apostrophe."""
    latin = "".join(CYRILLIC.get(c, c) for c in unicodedata.normalize("NFC", word.lower()))
    return "".join(c for c in unicodedata.normalize("NFKD", latin) if "a" <= c <= "z" or c == "'")


def parse(text: str, artist: str = "") -> list[dict]:
    """LRC or plain text → lines {start, words}; start is None if there is no time."""
    lines, labels = [], LABELS | {plain(w) for w in artist.split()}
    for raw in text.splitlines():
        stamps = [int(m) * 60 + float(s.replace(":", ".")) for m, s in STAMP.findall(raw)]
        # [Chorus] and "Smith:" at the start of a line are labels, they are not sung.
        body = re.sub(r"\[[^\]]*\]|<[\d:.]+>", " ", raw)
        label, colon, sung = body.partition(":")
        if colon and label.split() and all(plain(w) in labels or w.isdigit() for w in label.split()):
            body = sung
        words = [w for w in body.split() if plain(w)]
        if words:
            lines += [{"start": t, "words": words} for t in stamps or [None]]
    return sorted(lines, key=lambda l: l["start"]) if lines and all(l["start"] is not None for l in lines) else lines


def compare(lines: list[dict], heard: list[dict]) -> tuple[float, list[tuple[int, float]]]:
    """Likeness to the recognised text, and anchors: lyrics word number → time when it was heard."""
    ours = [plain(w) for line in lines for w in line["words"]]
    theirs = [plain(w["text"]) for w in heard]
    if not ours or not theirs:
        return 0.0, []
    blocks = SequenceMatcher(None, ours, theirs, autojunk=False).get_matching_blocks()
    matched = sum(b.size for b in blocks)
    # Take the worse of the two shares: a fragment matches in full, but much more was heard.
    likeness = matched / max(len(ours), len(theirs))
    # A single matching "and" can be anywhere; only two words in a row make an anchor.
    anchors = [(b.a + i, heard[b.b + i]["start"]) for b in blocks if b.size >= 2 for i in range(b.size)]
    return likeness, anchors


def firsts(lines: list[dict]) -> list[int]:
    """Number of the first word of each line."""
    return [0, *np.cumsum([len(line["words"]) for line in lines])[:-1].tolist()]


def offset(lines: list[dict], anchors: list[tuple[int, float]]) -> tuple[float, float] | None:
    """Time shift of the LRC relative to our recording, and the spread around it."""
    at = dict(anchors)
    gaps = [at[n] - line["start"] for n, line in zip(firsts(lines), lines) if line["start"] is not None and n in at]
    if len(gaps) < 3:
        return None
    middle = float(np.median(gaps))
    return middle, float(np.median(np.abs(np.array(gaps) - middle)))


def search(artist: str, title: str) -> list[dict]:
    """Candidates from LRCLIB; an empty list if the database is unavailable or the song is not found."""
    found = {}
    names = [artist, re.split(r"\s+(?:и|&|feat\.?)\s+|,", artist)[0]]
    for query in dict.fromkeys(f"{name} {title}".strip() for name in names):
        request = urllib.request.Request(f"{API}?{urllib.parse.urlencode({'q': query})}", headers={"User-Agent": "karaoke-lyrics/1.0"})
        try:
            with urllib.request.urlopen(request, timeout=25) as response:
                found |= {item["id"]: item for item in json.load(response)}
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            print(f"LRCLIB did not respond: {error}", flush=True)
    return list(found.values())


def choose(candidates: list[dict], heard: list[dict], artist: str = "") -> dict | None:
    """The most similar lyrics; among equally similar ones, those whose line times fit the recording better."""
    best = None
    for item in candidates:
        for text in (item.get("syncedLyrics"), item.get("plainLyrics")):
            lines = parse(text or "", artist)
            likeness, anchors = compare(lines, heard)
            if likeness < MIN_LIKENESS:
                continue
            shift = offset(lines, anchors)
            fits = shift is not None and shift[1] <= MAX_SPREAD_SECONDS
            rank = likeness + (0.1 - 0.05 * shift[1] if fits else 0)
            if best is None or rank > best["rank"]:
                best = {"rank": rank, "source": f"LRCLIB {item['id']}", "likeness": round(likeness, 3), "lines": lines, "shift": shift if fits else None}
    return best


def find(song_dir: Path, artist: str, title: str, heard: list[dict], force: bool = False) -> dict | None:
    """Song lyrics: your own file or the most similar from LRCLIB. The database response is stored; the choice is made anew each time."""
    for name in ("lyrics.lrc", "lyrics.txt"):
        if (song_dir / name).exists():
            lines = parse((song_dir / name).read_text(), artist)
            likeness, anchors = compare(lines, heard)
            shift = offset(lines, anchors)
            return {"source": name, "likeness": round(likeness, 3), "lines": lines, "shift": shift if shift and shift[1] <= MAX_SPREAD_SECONDS else None}
    cache = song_dir / "lyrics.json"
    saved = json.loads(cache.read_text()) if cache.exists() and not force else None
    if isinstance(saved, list) and (best := choose(saved, heard, artist)):
        return best
    # A cover under another name is fine too: comparison with what was heard filters out a different song.
    for name in dict.fromkeys([artist, ""]):
        found = search(name, title)
        if best := choose(found, heard, artist):
            cache.write_text(json.dumps([{k: item.get(k) for k in ("id", "duration", "syncedLyrics", "plainLyrics")} for item in found], ensure_ascii=False))
            return best
    return None


def expected(lines: list[dict], heard: list[dict], shift) -> np.ndarray:
    """Approximate time of each word: from anchors in the recognised text and from line times."""
    _, anchors = compare(lines, heard)
    points = dict(anchors)
    if shift:
        for n, line in zip(firsts(lines), lines):
            if line["start"] is None:
                continue
            known = line["start"] + shift[0]
            # An anchor far from its line means another repeat of the chorus matched.
            for i in range(n, n + len(line["words"])):
                if i in points and not -1.5 <= points[i] - known <= 12:
                    del points[i]
            points.setdefault(n, known)
    # Time must increase: keep the longest increasing chain.
    chain = rising(sorted(points.items()))
    if len(chain) < 2:
        raise ValueError("the lyrics do not match what was heard")
    total = sum(len(line["words"]) for line in lines)
    return np.interp(np.arange(total), [n for n, _ in chain], [t for _, t in chain])


def rising(points: list[tuple[int, float]]) -> list[tuple[int, float]]:
    length, previous = [1] * len(points), [-1] * len(points)
    for i in range(len(points)):
        for j in range(i):
            if points[j][1] <= points[i][1] and length[j] + 1 > length[i]:
                length[i], previous[i] = length[j] + 1, j
    chain, i = [], int(np.argmax(length)) if points else -1
    while i >= 0:
        chain.append(points[i])
        i = previous[i]
    return chain[::-1]


def letters(vocals: Path) -> tuple[np.ndarray, dict[str, int]]:
    """Letter probabilities for every 20 ms of voice."""
    import librosa
    import torch
    from transformers import AutoModelForCTC, AutoTokenizer

    device = "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"
    vocab = AutoTokenizer.from_pretrained(ALIGN_MODEL).get_vocab()
    model = AutoModelForCTC.from_pretrained(ALIGN_MODEL).to(device).eval()
    sound, _ = librosa.load(vocals, sr=RATE, mono=True)
    chunk, context, parts = CHUNK_SECONDS * RATE, CONTEXT_SECONDS * RATE, []
    with torch.inference_mode():
        for start in range(0, len(sound), chunk):
            left = max(0, start - context)
            piece = sound[left : start + chunk + context]
            piece = np.pad(piece, (0, max(0, 2 * HOP - len(piece))))
            piece = (piece - piece.mean()) / (piece.std() + 1e-7)
            out = torch.log_softmax(model(torch.tensor(piece)[None].to(device)).logits[0].float().cpu(), -1).numpy()
            skip = (start - left) // HOP
            parts.append(out[skip : skip + min(chunk, len(sound) - start) // HOP])
    return np.concatenate(parts), vocab


def align(chances: np.ndarray, vocab: dict[str, int], words: list[str], around: np.ndarray, blank: int = 0) -> list[tuple[float, float]]:
    """The most likely path through the letters of the known lyrics (CTC): start and end of each word."""
    tokens, owner, near = [], [], []
    for n, word in enumerate(words):
        spelled = [vocab[c] for c in spell(word) if c in vocab]
        # Letters of a word are expected from its start to the next word, but no longer than LONG_WORD_SECONDS.
        room = min(LONG_WORD_SECONDS, around[n + 1] - around[n]) if n + 1 < len(words) else 0.0
        tokens += spelled
        owner += [n] * len(spelled)
        near += [around[n] + room * i / len(spelled) for i in range(len(spelled))]
    if not tokens:
        raise ValueError("the lyrics have no words")
    frames, step = len(chances), HOP / RATE
    owner_array = np.array(owner)
    # States: pause, letter, pause, letter, ... pause.
    count = 2 * len(tokens) + 1
    label = np.full(count, blank)
    label[1::2] = tokens
    near = np.array(near)
    low, high = np.empty(count), np.empty(count)
    low[1::2], high[1::2] = near - REACH_SECONDS, near + REACH_SECONDS
    # A pause can last from the previous letter to the next one.
    low[0::2], high[0::2] = np.r_[-np.inf, low[1::2]], np.r_[high[1::2], np.inf]
    same = np.zeros(count, dtype=bool)
    same[3::2] = label[3::2] == label[1:-2:2]
    penalty = np.zeros(count)
    score = np.full(count, -np.inf)
    score[0] = 0.0
    back = np.zeros((frames, count), dtype=np.int8)
    for t in range(frames):
        one = np.r_[-np.inf, score[:-1]]
        two = np.r_[-np.inf, -np.inf, score[:-2]]
        # Only a letter can jump over a pause, and only to a different letter.
        two[0::2] = -np.inf
        two[same] = -np.inf
        if t == 0:
            one[1] = 0.0
        options = np.stack([score, one, two])
        back[t] = options.argmax(0)
        penalty[1::2] = 0.5 * ((t * step - near) / DOUBT_SECONDS) ** 2
        score = options.max(0) + chances[t, label] - penalty
        score[(t * step < low) | (t * step > high)] = -np.inf
    state = count - 1 if score[-1] >= score[-2] else count - 2
    if not np.isfinite(score[state]):
        raise ValueError("the lyrics do not fit the voice")
    path = np.empty(frames, dtype=int)
    for t in range(frames - 1, -1, -1):
        path[t] = state
        state -= int(back[t, state])
    result = []
    for n in range(len(words)):
        mine = np.flatnonzero(owner_array == n)
        hits = np.flatnonzero((path % 2 == 1) & np.isin(path // 2, mine)) if len(mine) else []
        if len(hits):
            result.append((float(hits[0] * step), float((hits[-1] + 1) * step)))
        else:
            # A number or symbol without letters: take the place from its neighbours.
            result.append((float(around[n]), float(around[n]) + 0.05))
    return result


def place(found: dict, heard_lines: list[dict], vocals: Path, times: np.ndarray, voiced: np.ndarray) -> list[dict]:
    """Lines with the time of each word, in the same form that recognition gives."""
    lines, heard = found["lines"], [w for line in heard_lines for w in line["words"]]
    words, around = [w for line in lines for w in line["words"]], expected(lines, heard, found["shift"])
    if not any(c.isalpha() for word in words for c in word):
        raise ValueError("the lyrics have no words")
    spans = align(*letters(vocals), words, around)
    rest = iter(zip(words, spans))
    placed = [
        {"words": [{"text": text, "start": round(start, 3), "end": round(end, 3)} for text, (start, end) in (next(rest) for _ in line["words"])]}
        for line in lines
    ]
    return sorted(placed + extra(heard_lines, spans, times, voiced), key=lambda line: line["words"][0]["start"])


def extra(heard_lines: list[dict], spans: list[tuple[float, float]], times: np.ndarray, voiced: np.ndarray) -> list[dict]:
    """Heard lines that are not in the lyrics: the database often omits repeated choruses and the ending."""
    result = []
    for line in heard_lines:
        start, end = line["words"][0]["start"], line["words"][-1]["end"]
        inside = (times >= start) & (times <= end)
        free = not any(a < end and b > start for a, b in spans)
        if free and len(line["words"]) >= EXTRA_WORDS and inside.any() and voiced[inside].mean() >= EXTRA_VOICED:
            result.append(line)
    return result
