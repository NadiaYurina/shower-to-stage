import type { Recorder } from "./recorder";
import type { Report } from "./report";

function make<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  Object.assign(element, props);
  element.append(...children);
  return element;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** Готовые записи под плеером: послушать, поправить, скачать. Живут, пока открыта страница. */
export class Takes {
  private readonly unsaved = new Set<Recorder>();
  private count = 0;
  private slug = "";

  constructor(private readonly list: HTMLElement, private readonly page: {
    /** Запись начали слушать. */
    onListen: () => void;
    /** Нажали на трудную строку или на совет о тональности. */
    onSeek: (time: number) => void;
    onKey: (key: number) => void;
  }) {
    addEventListener("beforeunload", (event) => { if (this.unsaved.size) event.preventDefault(); });
  }

  /** Советы относятся к своей песне: у других записей эти кнопки выключены. */
  belong(slug: string): void {
    this.slug = slug;
    for (const card of this.list.children) {
      for (const button of card.querySelectorAll<HTMLButtonElement>(".review button")) {
        button.disabled = (card as HTMLElement).dataset.slug !== slug;
        button.title = button.disabled ? "Откройте в каталоге песню этой записи" : "";
      }
    }
  }

  /** Останавливает прослушивание: в новую запись старая попасть не должна. */
  quiet(): void {
    for (const audio of this.list.querySelectorAll("audio")) audio.pause();
  }

  /** delay - сдвиг голоса в секундах, с которым рисовалась линия; slug - что пели. */
  add(recorder: Recorder, song: string, delay: number, sung: { slug: string; report: Report }): void {
    const name = `${song} (запись ${++this.count})`, audio = make("audio", { controls: true });
    const slider = (label: string, min: number, max: number, step: number, value: number, unit: string) => {
      // Границы раньше значения: иначе браузер обрежет его до обычных 0-100.
      const input = make("input", { type: "range", min, max, step, value }), shown = make("span", { textContent: `${value} ${unit}` });
      input.addEventListener("input", () => { shown.textContent = `${input.value} ${unit}`; });
      // Файл собираем, когда ползунок отпустили: на длинной песне это доли секунды.
      input.addEventListener("change", () => render());
      return { input, label: make("label", {}, label, input, shown) };
    };
    const loudness = slider("Громкость голоса", -12, 12, 1, 0, "дБ"), shift = slider("Сдвиг голоса", 0, 600, 5, Math.round(delay * 200) * 5, "мс");
    const seconds = () => Number(shift.input.value) / 1000;
    let mixed: Blob;
    const render = () => {
      const at = audio.currentTime, playing = !audio.paused;
      URL.revokeObjectURL(audio.src);
      mixed = recorder.mix(seconds(), Number(loudness.input.value));
      this.unsaved.add(recorder);
      audio.addEventListener("loadedmetadata", () => { audio.currentTime = at; }, { once: true });
      audio.src = URL.createObjectURL(mixed);
      // Safari может не дать продолжить без нажатия: тогда просто пауза.
      if (playing) audio.play().catch(() => {});
    };
    const save = (label: string, suffix: string, build: () => Blob) => {
      const button = make("button", { className: "quiet", textContent: label });
      button.addEventListener("click", () => {
        const url = URL.createObjectURL(build());
        make("a", { href: url, download: `${name}${suffix}.wav`.replace(/[/\\:]/g, "-") }).click();
        // Браузер читает файл уже после щелчка.
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        this.unsaved.delete(recorder);
      });
      return button;
    };
    const listen = make("button", { className: "listen", textContent: "Слушать" });
    listen.addEventListener("click", () => { if (audio.paused) audio.play().catch(() => {}); else audio.pause(); });
    audio.addEventListener("play", () => { listen.textContent = "Стоп"; });
    audio.addEventListener("pause", () => { listen.textContent = "Слушать"; });
    const remove = make("button", { className: "quiet", textContent: "Удалить" });
    const card = make("article", {},
      make("strong", { textContent: `${name}, ${clock(recorder.duration)}` }), listen, audio, loudness.label, shift.label,
      save("Скачать с музыкой", "", () => mixed),
      save("Скачать голос", " голос", () => recorder.voice(seconds())), remove, this.review(sung.report));
    card.dataset.slug = sung.slug;
    remove.addEventListener("click", () => {
      audio.pause();
      URL.revokeObjectURL(audio.src);
      this.unsaved.delete(recorder);
      card.remove();
    });
    audio.addEventListener("play", () => {
      for (const other of this.list.querySelectorAll("audio")) if (other !== audio) other.pause();
      this.page.onListen();
    });
    render();
    this.list.prepend(card);
    this.belong(this.slug);
    card.scrollIntoView({ block: "nearest" });
  }

  /** Разбор пения: оценка, советы и строки, которые стоит повторить. */
  private review({ score, tips, key, lines }: Report): HTMLElement {
    const box = make("div", { className: "review" }, make("strong", { textContent: score === null ? "Разбор" : `Разбор: в ноту ${Math.round(score * 100)}%` }));
    box.append(...tips.map((tip) => make("p", { textContent: tip })));
    if (key !== null) {
      const button = make("button", { textContent: `Поставить тональность ${key > 0 ? "+" : ""}${key}`.replace("-", "−") });
      button.addEventListener("click", () => this.page.onKey(key));
      box.append(button);
    }
    if (lines.length) {
      box.append(make("p", { textContent: "Повторите эти строки:" }), ...lines.map((line) => {
        const button = make("button", { className: "quiet", textContent: `${clock(line.start)} ${line.text}, ${Math.round(line.score * 100)}%` });
        button.addEventListener("click", () => this.page.onSeek(line.start));
        return button;
      }));
    }
    return box;
  }
}
