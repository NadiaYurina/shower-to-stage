"""Настоящий текст песни: находит его в открытой базе LRCLIB и расставляет слова по голосу.

Свой текст важнее найденного: положите рядом с песней lyrics.lrc (строки со временем) или lyrics.txt.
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
# Модель учили на 1130 языках, буквы у неё латинские. Веса CC BY-NC: только для личного использования.
ALIGN_MODEL = "MahmoudAshraf/mms-300m-1130-forced-aligner"
RATE, HOP = 16000, 320
CHUNK_SECONDS, CONTEXT_SECONDS = 30, 2
# Такая доля слов обязана совпасть и в найденном тексте, и в услышанном: иначе это другая песня или обрывок.
MIN_LIKENESS = 0.5
# Услышанную строку, которой нет в тексте, оставляем, если в ней столько слов и под ней правда поют.
EXTRA_WORDS, EXTRA_VOICED = 4, 0.7
# Пометки перед двоеточием, которые не поют; имена певцов добавляются к ним.
LABELS = {"припев", "куплет", "бридж", "вместе", "все", "оба", "он", "она", "verse", "chorus", "bridge", "intro", "outro", "both", "all", "coro", "verso", "estribillo"}
# Строки LRC разъезжаются с нашей записью сильнее - значит, это другая версия, и её время не годится.
MAX_SPREAD_SECONDS = 1.5
# На столько слово может отойти от ожидаемого места, и с какого отхода это уже подозрительно:
# в припеве из одинаковых слов по буквам не понять, который это повтор.
REACH_SECONDS, DOUBT_SECONDS = 4.0, 1.0
LONG_WORD_SECONDS = 2.5

CYRILLIC = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюяіўєї", "a b v g d e yo zh z i y k l m n o p r s t u f kh ts ch sh shch  y  e yu ya i u ye yi".split(" ")))
STAMP = re.compile(r"\[(\d+):(\d+(?:[.:]\d+)?)\]")


def plain(word: str) -> str:
    """Слово для сравнения: без регистра, знаков и разницы между «е» и «ё»."""
    return "".join(c for c in unicodedata.normalize("NFKD", word.lower().replace("ё", "е").replace("й", "и")) if c.isalnum())


def spell(word: str) -> str:
    """Слово буквами модели: a-z и апостроф."""
    latin = "".join(CYRILLIC.get(c, c) for c in unicodedata.normalize("NFC", word.lower()))
    return "".join(c for c in unicodedata.normalize("NFKD", latin) if "a" <= c <= "z" or c == "'")


def parse(text: str, artist: str = "") -> list[dict]:
    """LRC или простой текст → строки {start, words}; start - None, если времени нет."""
    lines, labels = [], LABELS | {plain(w) for w in artist.split()}
    for raw in text.splitlines():
        stamps = [int(m) * 60 + float(s.replace(":", ".")) for m, s in STAMP.findall(raw)]
        # [Припев] и «Иванов:» в начале строки - пометки, их не поют.
        body = re.sub(r"\[[^\]]*\]|<[\d:.]+>", " ", raw)
        label, colon, sung = body.partition(":")
        if colon and label.split() and all(plain(w) in labels or w.isdigit() for w in label.split()):
            body = sung
        words = [w for w in body.split() if plain(w)]
        if words:
            lines += [{"start": t, "words": words} for t in stamps or [None]]
    return sorted(lines, key=lambda l: l["start"]) if lines and all(l["start"] is not None for l in lines) else lines


def compare(lines: list[dict], heard: list[dict]) -> tuple[float, list[tuple[int, float]]]:
    """Похожесть на распознанное и опоры: номер слова текста → время, когда оно прозвучало."""
    ours = [plain(w) for line in lines for w in line["words"]]
    theirs = [plain(w["text"]) for w in heard]
    if not ours or not theirs:
        return 0.0, []
    blocks = SequenceMatcher(None, ours, theirs, autojunk=False).get_matching_blocks()
    matched = sum(b.size for b in blocks)
    # Берём худшую из двух долей: у обрывка совпадёт весь текст, но услышано гораздо больше.
    likeness = matched / max(len(ours), len(theirs))
    # Одиночное совпавшее «и» может оказаться где угодно, опора - только два слова подряд.
    anchors = [(b.a + i, heard[b.b + i]["start"]) for b in blocks if b.size >= 2 for i in range(b.size)]
    return likeness, anchors


def firsts(lines: list[dict]) -> list[int]:
    """Номер первого слова каждой строки."""
    return [0, *np.cumsum([len(line["words"]) for line in lines])[:-1].tolist()]


def offset(lines: list[dict], anchors: list[tuple[int, float]]) -> tuple[float, float] | None:
    """Сдвиг времени LRC относительно нашей записи и разброс вокруг него."""
    at = dict(anchors)
    gaps = [at[n] - line["start"] for n, line in zip(firsts(lines), lines) if line["start"] is not None and n in at]
    if len(gaps) < 3:
        return None
    middle = float(np.median(gaps))
    return middle, float(np.median(np.abs(np.array(gaps) - middle)))


def search(artist: str, title: str) -> list[dict]:
    """Кандидаты из LRCLIB; пустой список, если базы нет или песня не нашлась."""
    found = {}
    names = [artist, re.split(r"\s+(?:и|&|feat\.?)\s+|,", artist)[0]]
    for query in dict.fromkeys(f"{name} {title}".strip() for name in names):
        request = urllib.request.Request(f"{API}?{urllib.parse.urlencode({'q': query})}", headers={"User-Agent": "karaoke-lyrics/1.0"})
        try:
            with urllib.request.urlopen(request, timeout=25) as response:
                found |= {item["id"]: item for item in json.load(response)}
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            print(f"LRCLIB не ответил: {error}", flush=True)
    return list(found.values())


def choose(candidates: list[dict], heard: list[dict], artist: str = "") -> dict | None:
    """Самый похожий текст; из одинаково похожих - тот, чьё время строк лучше ложится на запись."""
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
    """Текст песни: свой файл или самый похожий из LRCLIB. Хранится ответ базы, а выбор каждый раз делается заново."""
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
    # Кавер под другим именем тоже годится: чужую песню отсеет сравнение с услышанным.
    for name in dict.fromkeys([artist, ""]):
        found = search(name, title)
        if best := choose(found, heard, artist):
            cache.write_text(json.dumps([{k: item.get(k) for k in ("id", "duration", "syncedLyrics", "plainLyrics")} for item in found], ensure_ascii=False))
            return best
    return None


def expected(lines: list[dict], heard: list[dict], shift) -> np.ndarray:
    """Примерное время каждого слова: по опорам из распознанного и по времени строк."""
    _, anchors = compare(lines, heard)
    points = dict(anchors)
    if shift:
        for n, line in zip(firsts(lines), lines):
            if line["start"] is None:
                continue
            known = line["start"] + shift[0]
            # Опора далеко от своей строки - совпал другой повтор припева.
            for i in range(n, n + len(line["words"])):
                if i in points and not -1.5 <= points[i] - known <= 12:
                    del points[i]
            points.setdefault(n, known)
    # Время обязано расти: оставляем самую длинную возрастающую цепочку.
    chain = rising(sorted(points.items()))
    if len(chain) < 2:
        raise ValueError("текст не похож на услышанное")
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
    """Вероятности букв на каждые 20 мс голоса."""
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
    """Самый вероятный путь по буквам известного текста (CTC): начало и конец каждого слова."""
    tokens, owner, near = [], [], []
    for n, word in enumerate(words):
        spelled = [vocab[c] for c in spell(word) if c in vocab]
        # Буквы слова ждём от его начала до следующего слова, но не дольше LONG_WORD_SECONDS.
        room = min(LONG_WORD_SECONDS, around[n + 1] - around[n]) if n + 1 < len(words) else 0.0
        tokens += spelled
        owner += [n] * len(spelled)
        near += [around[n] + room * i / len(spelled) for i in range(len(spelled))]
    if not tokens:
        raise ValueError("в тексте нет слов")
    frames, step = len(chances), HOP / RATE
    owner_array = np.array(owner)
    # Состояния: пауза, буква, пауза, буква, ... пауза.
    count = 2 * len(tokens) + 1
    label = np.full(count, blank)
    label[1::2] = tokens
    near = np.array(near)
    low, high = np.empty(count), np.empty(count)
    low[1::2], high[1::2] = near - REACH_SECONDS, near + REACH_SECONDS
    # Пауза может тянуться от предыдущей буквы до следующей.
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
        # Через паузу прыгает только буква, и только на другую букву.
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
        raise ValueError("текст не ложится на голос")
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
            # Число или знак без букв: место возьмём у соседей.
            result.append((float(around[n]), float(around[n]) + 0.05))
    return result


def place(found: dict, heard_lines: list[dict], vocals: Path, times: np.ndarray, voiced: np.ndarray) -> list[dict]:
    """Строки с временем каждого слова в том же виде, что даёт распознавание."""
    lines, heard = found["lines"], [w for line in heard_lines for w in line["words"]]
    words, around = [w for line in lines for w in line["words"]], expected(lines, heard, found["shift"])
    if not any(c.isalpha() for word in words for c in word):
        raise ValueError("в тексте нет слов")
    spans = align(*letters(vocals), words, around)
    rest = iter(zip(words, spans))
    placed = [
        {"words": [{"text": text, "start": round(start, 3), "end": round(end, 3)} for text, (start, end) in (next(rest) for _ in line["words"])]}
        for line in lines
    ]
    return sorted(placed + extra(heard_lines, spans, times, voiced), key=lambda line: line["words"][0]["start"])


def extra(heard_lines: list[dict], spans: list[tuple[float, float]], times: np.ndarray, voiced: np.ndarray) -> list[dict]:
    """Услышанные строки, которых в тексте нет: в базе часто пропускают повторы припева и концовку."""
    result = []
    for line in heard_lines:
        start, end = line["words"][0]["start"], line["words"][-1]["end"]
        inside = (times >= start) & (times <= end)
        free = not any(a < end and b > start for a, b in spans)
        if free and len(line["words"]) >= EXTRA_WORDS and inside.any() and voiced[inside].mean() >= EXTRA_VOICED:
            result.append(line)
    return result
