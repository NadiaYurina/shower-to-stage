import { signedOut } from "./api";
import type { SongVoice } from "./range";

export interface Entry { slug: string; title: string; artist: string; voices?: SongVoice[] }

/** Without case, accents and punctuation; "ё" and "е" are the same: this way a song is found without recalling its exact spelling. */
const plain = (text: string) => text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Songs that contain all the words of the query; word order does not matter. Latin letters work too: the song's address is written in them. */
export function find(songs: Entry[], query: string): Entry[] {
  const words = plain(query).split(" ").filter(Boolean);
  return songs.filter(({ slug, title, artist }) => {
    const text = plain(`${artist} ${title} ${slug}`);
    return words.every((word) => text.includes(word));
  });
}

/** The page with all songs. A song opens by a #slug link, so the browser's "Back" works too. */
export class Catalog {
  songs: Entry[] = [];
  /** Songs appeared or changed. */
  onChange: () => void = () => {};
  private loaded = false;

  constructor(private readonly search: HTMLInputElement, private readonly list: HTMLElement, private readonly note: HTMLElement) {
    search.addEventListener("input", () => this.show());
    // Enter opens the first match.
    search.addEventListener("keydown", (event) => { if (event.key === "Enter" && search.value.trim()) this.list.querySelector("a")?.click(); });
  }

  /** Reloads the catalog: new songs appear by themselves. */
  async refresh(): Promise<void> {
    const response = await fetch("/api/songs");
    if (response.status === 401) throw new Error(signedOut());
    if (!response.ok) throw new Error("The catalog is not responding, retrying in a few seconds.");
    const songs: Entry[] = await response.json();
    songs.sort((a, b) => a.artist.localeCompare(b.artist, "ru") || a.title.localeCompare(b.title, "ru"));
    // An extra redraw would disrupt a click or keyboard selection.
    if (this.loaded && JSON.stringify(songs) === JSON.stringify(this.songs)) return;
    this.songs = songs;
    this.loaded = true;
    this.show();
    this.onChange();
  }

  fail(error: unknown): void {
    if (!this.loaded) this.note.textContent = error instanceof Error ? error.message : String(error);
  }

  private show(): void {
    const found = find(this.songs, this.search.value);
    this.list.replaceChildren(...found.map(({ slug, title, artist }) => {
      const link = document.createElement("a"), name = document.createElement("strong"), by = document.createElement("span");
      link.href = `#${slug}`;
      name.textContent = title;
      by.textContent = artist;
      link.append(name, by);
      return link;
    }));
    this.note.textContent = !this.songs.length ? "No songs yet: an admin will add the first one."
      : !found.length ? "Nothing found. Try part of the title or the artist's name."
      : found.length < this.songs.length ? `Found: ${found.length} of ${this.songs.length}` : `Songs: ${found.length}`;
  }
}
