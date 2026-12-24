import type { SongVoice } from "./range";

export interface Entry { slug: string; title: string; artist: string; voices?: SongVoice[] }

/** Без регистра, ударений и знаков; «ё» и «е» одинаковы: так песню находят, не вспоминая точного написания. */
const plain = (text: string) => text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Песни, где есть все слова запроса; порядок слов не важен. Латиницей тоже можно: адрес песни записан ею. */
export function find(songs: Entry[], query: string): Entry[] {
  const words = plain(query).split(" ").filter(Boolean);
  return songs.filter(({ slug, title, artist }) => {
    const text = plain(`${artist} ${title} ${slug}`);
    return words.every((word) => text.includes(word));
  });
}

/** Страница со всеми песнями. Песня открывается по ссылке #slug, поэтому работает и «Назад» в браузере. */
export class Catalog {
  songs: Entry[] = [];
  /** Песни появились или изменились. */
  onChange: () => void = () => {};
  private loaded = false;

  constructor(private readonly search: HTMLInputElement, private readonly list: HTMLElement, private readonly note: HTMLElement) {
    search.addEventListener("input", () => this.show());
    // Enter открывает первую найденную.
    search.addEventListener("keydown", (event) => { if (event.key === "Enter" && search.value.trim()) this.list.querySelector("a")?.click(); });
  }

  /** Перечитывает каталог: новые песни появляются сами. */
  async refresh(): Promise<void> {
    const response = await fetch("/api/songs");
    if (response.status === 401) throw new Error("Вход истёк, обновите страницу.");
    if (!response.ok) throw new Error("Каталог не отвечает, попробую ещё раз через несколько секунд.");
    const songs: Entry[] = await response.json();
    songs.sort((a, b) => a.artist.localeCompare(b.artist, "ru") || a.title.localeCompare(b.title, "ru"));
    // Лишняя перерисовка сбила бы нажатие и выбор с клавиатуры.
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
    this.note.textContent = !this.songs.length ? "Песен пока нет: админ добавит первую."
      : !found.length ? "Ничего не нашлось. Попробуйте часть названия или имя артиста."
      : found.length < this.songs.length ? `Найдено: ${found.length} из ${this.songs.length}` : `Всего песен: ${found.length}`;
  }
}
