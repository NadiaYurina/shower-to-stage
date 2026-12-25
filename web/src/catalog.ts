import { english, say, t, trouble, type Key } from "./i18n.ts";
import type { SongVoice } from "./range";

export interface Entry { slug: string; title: string; artist: string; voices?: SongVoice[]; /** Plays without signing in. */ open?: boolean }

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
  /** The star next to a song was clicked. */
  onStar: (slug: string, on: boolean) => void = () => {};
  /** The "Favorites" button was clicked; false - there is nothing to show yet. */
  onFavorites: () => boolean = () => true;
  private loaded = false;
  private guest = true;
  private favorites = new Set<string>();

  constructor(private readonly search: HTMLInputElement, private readonly list: HTMLElement, private readonly note: HTMLElement, private readonly only: HTMLElement) {
    only.addEventListener("click", () => { if (this.onFavorites()) this.filter(!this.filtered); });
    search.addEventListener("input", () => this.show());
    // Enter opens the first match.
    search.addEventListener("keydown", (event) => { if (event.key === "Enter" && search.value.trim()) this.list.querySelector("a")?.click(); });
  }

  /** Reloads the catalog: new songs appear by themselves. */
  async refresh(): Promise<void> {
    const response = await fetch("/api/songs");
    if (!response.ok) throw new Error(english("The catalog is not responding, retrying in a few seconds."));
    const songs: Entry[] = await response.json();
    songs.sort((a, b) => a.artist.localeCompare(b.artist, "ru") || a.title.localeCompare(b.title, "ru"));
    // An extra redraw would disrupt a click or keyboard selection.
    if (this.loaded && JSON.stringify(songs) === JSON.stringify(this.songs)) return;
    this.songs = songs;
    this.loaded = true;
    this.show();
    this.onChange();
  }

  /** Someone signed in, or their favorites changed. */
  setFavorites(slugs: string[]): void {
    this.guest = false;
    this.favorites = new Set(slugs);
    if (this.loaded) this.show();
  }

  private get filtered(): boolean { return this.only.getAttribute("aria-pressed") === "true"; }
  /** Shows only the favorites, or all songs. */
  filter(on: boolean): void {
    this.only.setAttribute("aria-pressed", String(on));
    this.show();
  }

  fail(error: unknown): void {
    if (!this.loaded) say(this.note, trouble(error));
  }

  private show(): void {
    const found = find(this.songs, this.search.value).filter(({ slug }) => !this.filtered || this.favorites.has(slug));
    this.list.replaceChildren(...found.map(({ slug, title, artist, open }) => {
      const link = document.createElement("a"), name = document.createElement("strong"), by = document.createElement("span");
      link.href = `#${slug}`;
      name.textContent = title;
      by.textContent = artist;
      link.append(name, by);
      if (this.guest && !open) {
        const closed = document.createElement("em");
        say(closed, () => t("Sign in to sing"));
        link.append(closed);
      }
      const card = document.createElement("div"), star = document.createElement("button"), on = this.favorites.has(slug);
      star.className = "star";
      star.textContent = on ? "★" : "☆";
      say(star, () => t("Favorite: {title}", { title }), "aria-label");
      star.setAttribute("aria-pressed", String(on));
      star.addEventListener("click", () => this.onStar(slug, !on));
      card.append(link, star);
      return card;
    }));
    this.list.classList.toggle("no-favorites", this.filtered && !this.favorites.size);
    const all = this.songs.length, n = found.length, note: Key = !all ? "No songs yet: an admin will add the first one."
      : this.filtered && !this.favorites.size ? "No favorites yet: click ☆ next to a song."
      : !n ? "Nothing found. Try part of the title or the artist's name."
      : n < all ? "Found: {n} of {all}" : "Songs: {n}";
    say(this.note, () => t(note, { n, all }));
  }
}
