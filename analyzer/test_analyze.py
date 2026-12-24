"""Tests on synthetic data: uv run python -m unittest test_analyze"""

import tempfile
import unittest
from pathlib import Path

import numpy as np

import analyze as a
import lyrics as l

TIMES = np.arange(0, 30, 0.016)


def sung(*spans):
    return np.logical_or.reduce([(TIMES >= s) & (TIMES <= e) for s, e in spans])


def line(*words):
    return {"words": [{"text": "x", "start": s, "end": e} for s, e in words]}


class PlaceWords(unittest.TestCase):
    def test_next_singer_does_not_take_the_word(self):
        words = a.place_words([line((1.0, 1.5), (2.5, 2.9))], TIMES, [sung((1.0, 1.49)), sung((1.5, 3.0))])[0]["words"]
        self.assertEqual(words[0]["voices"], [0])
        self.assertLessEqual(words[0]["end"], 1.51)
        self.assertEqual(words[1]["voices"], [1])

    def test_words_never_overlap(self):
        for first, second in [((0.9, 1.15), 1.1), ((0.96, 0.99), 0.99)]:
            for voiced in (sung((0, 5)), sung((1.12, 5))):
                words = [w for l in a.place_words([line(first, (second, second + 0.3))], TIMES, [voiced]) for w in l["words"]]
                self.assertLessEqual(words[0]["end"], words[1]["start"])

    def test_line_without_voice_is_dropped(self):
        self.assertEqual(a.place_words([line((1.0, 2.0))], TIMES, [sung((10, 12))]), [])


class MissedSinging(unittest.TestCase):
    def test_hole_inside_one_line(self):
        holes = a.missed_singing([line((0.0, 1.0), (6.0, 7.0))], TIMES, sung((0, 1), (1.3, 5.7), (6, 7)))
        self.assertEqual(len(holes), 1)
        self.assertTrue(1.0 <= holes[0][0] <= 1.3 and 5.7 <= holes[0][1] <= 6.0)

    def test_separate_short_phrases_are_not_joined(self):
        self.assertEqual(a.missed_singing([], TIMES, sung((2, 3.6), (25, 26.6))), [])

    def test_hole_splits_the_line(self):
        self.assertEqual([len(l["words"]) for l in a.split_at([line((0, 1), (6, 7))], 1.2)], [1, 1])


class Parts(unittest.TestCase):
    def read(self, text):
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / "parts.txt").write_text(text)
            return a.read_parts(Path(folder), ["Him", "Her"])

    def test_times_and_names(self):
        self.assertEqual(self.read("0:12-1:09 Him\n\n1:24.5-2:20 Her\n"), [(12.0, 69.0, 0), (84.5, 140.0, 1)])

    def test_mistakes_are_not_ignored(self):
        for text in ("0:12-1:09 Someone", "1:09-0:12 Him"):
            with self.assertRaises(ValueError):
                self.read(text)

    def test_no_file_means_together(self):
        with tempfile.TemporaryDirectory() as folder:
            self.assertEqual(a.read_parts(Path(folder), ["Him", "Her"]), [])


class Lyrics(unittest.TestCase):
    def test_parse(self):
        text = "[00:05.50]Раз, два\n[00:01.00][00:09.00]Он: три\n[00:03.00]\n[Припев]"
        self.assertEqual([(x["start"], x["words"]) for x in l.parse(text)], [(1.0, ["три"]), (5.5, ["Раз,", "два"]), (9.0, ["три"])])
        self.assertEqual(l.parse("Раз\n\nдва - три")[1], {"start": None, "words": ["два", "три"]})
        self.assertEqual([x["words"] for x in l.parse("Иванов: раз\nЯ сказал: два", "Пётр Иванов")], [["раз"], ["Я", "сказал:", "два"]])

    def test_part_of_the_song_is_refused(self):
        heard = [{"text": t, "start": i, "end": i + 1} for i, t in enumerate("раз два три четыре пять шесть".split())]
        self.assertIsNone(l.choose([{"id": 1, "syncedLyrics": None, "plainLyrics": "раз два"}], heard))

    def test_line_without_time_and_numbers(self):
        heard = [{"text": t, "start": i, "end": i + 1} for i, t in enumerate("раз два три четыре пять шесть семь восемь".split())]
        lines = l.parse("[00:00]раз два\n[00:02]три четыре\n[00:04]пять шесть\nсемь восемь")
        np.testing.assert_allclose(l.expected(lines, heard, (0.0, 0.0)), range(8))
        with self.assertRaises(ValueError):
            l.align(np.zeros((10, 3)), {"a": 1}, ["1", "2"], np.array([0.0, 0.1]))

    def test_missing_chorus_is_kept(self):
        chorus = {"words": [{"text": "x", "start": 10 + i, "end": 10.9 + i} for i in range(4)]}
        self.assertEqual(l.extra([chorus], [(1.0, 9.0)], TIMES, sung((10, 14))), [chorus])
        self.assertEqual(l.extra([chorus], [(1.0, 9.0)], TIMES, sung((0, 5))), [])

    def test_spell(self):
        self.assertEqual(l.spell("Объём,"), "obyom")
        self.assertEqual(l.spell("señor's"), "senor's")

    def test_other_song_is_refused(self):
        heard = [{"text": t, "start": i, "end": i + 1} for i, t in enumerate("раз два три четыре пять шесть".split())]
        self.assertIsNone(l.choose([{"id": 1, "syncedLyrics": None, "plainLyrics": "совсем другие слова здесь"}], heard))
        self.assertEqual(l.choose([{"id": 2, "syncedLyrics": None, "plainLyrics": "раз два три\nчетыре пять шесть"}], heard)["likeness"], 1.0)

    def test_align_finds_each_word(self):
        vocab, frames = {"<blank>": 0, "a": 1, "b": 2}, 100
        chances = np.full((frames, 3), np.log(0.01))
        spoken = np.zeros(frames, dtype=int)
        # "ab" at 0.4 s, "bba" at 1.2 s: the double letter is separated by a pause.
        spoken[20:24], spoken[24:28], spoken[60:62], spoken[64:66], spoken[70:75] = 1, 2, 2, 2, 1
        chances[np.arange(frames), spoken] = np.log(0.98)
        spans = l.align(chances, vocab, ["ab", "bba"], np.array([0.5, 1.0]))
        np.testing.assert_allclose(spans, [(0.4, 0.56), (1.2, 1.5)], atol=0.001)


class Language(unittest.TestCase):
    def test_letters_of_the_title(self):
        self.assertEqual([a.language_of(t) for t in ("Есть только миг", "Обійми", "Creep")], ["ru", "uk", None])


class DropBlips(unittest.TestCase):
    def test_short_octave_jump_is_removed(self):
        midi = np.full(100, 60.0)
        midi[50:53] = 72.0
        voiced = a.drop_blips(TIMES[:100], midi, np.ones(100, dtype=bool))
        self.assertFalse(voiced[50:53].any())
        self.assertEqual(voiced.sum(), 97)

    def test_real_leap_is_kept(self):
        midi = np.where(np.arange(100) < 50, 60.0, 72.0)
        self.assertTrue(a.drop_blips(TIMES[:100], midi, np.ones(100, dtype=bool)).all())


if __name__ == "__main__":
    unittest.main()
