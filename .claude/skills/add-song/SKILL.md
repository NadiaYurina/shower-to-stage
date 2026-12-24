---
name: add-song
description: Prepare a song from an mp3 and upload it to the karaoke site. Use for "add a song", "prepare this mp3", "upload the song to the site".
---

# Add a song

Details and options: `docs/songs.md`.

1. Check the file name: `Artist - Title.mp3`. If it is unclear who sings, ask. Do not rename the user's file; make a copy in `.cache/`.
2. For a duet of a man and a woman add `--duet Him,Her`. If the language is known, add `--language`.
3. Run in the background: `./prepare.sh "file.mp3"`. It takes minutes; songs go one at a time.
4. Check `data/songs/<song>/song.json`: where the lyrics come from (`lyrics`), how many lines there are, and whether there are long gaps where someone sings. If the lyrics are wrong, suggest that the user adds `lyrics.lrc` or `lyrics.txt`, then run again.
5. Upload only if the user asked and named the site: `python3 analyzer/pack.py data/songs/<song> --upload https://site`. The key comes from `SONG_TOKEN`; if it is missing, ask the user to set it themselves and never take it in the chat. Use `--replace` only after the user agrees to replace the song.
6. Say what is ready, where the file is and what to check by ear. Do not print the lyrics.
