import { known, say, t, type Key } from "./i18n";
import type { Recorder } from "./recorder";
import type { Report } from "./report";

function make<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  Object.assign(element, props);
  element.append(...children);
  return element;
}

/** A button whose name follows the language. */
function named(words: () => string, className = ""): HTMLButtonElement {
  const button = make("button", { className });
  say(button, words);
  return button;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** Finished recordings under the player: listen, adjust, download. They live while the page is open. */
export class Takes {
  private readonly unsaved = new Set<Recorder>();
  private count = 0;
  private slug = "";

  constructor(private readonly list: HTMLElement, private readonly page: {
    /** Playback of a recording started. */
    onListen: () => void;
    /** A difficult line or the key advice was clicked. */
    onSeek: (time: number) => void;
    onKey: (key: number) => void;
  }) {
    addEventListener("beforeunload", (event) => { if (this.unsaved.size) event.preventDefault(); });
  }

  /** Advice belongs to its own song: these buttons are disabled on other songs' recordings. */
  belong(slug: string): void {
    this.slug = slug;
    for (const card of this.list.children) {
      for (const button of card.querySelectorAll<HTMLButtonElement>(".review button")) {
        button.disabled = (card as HTMLElement).dataset.slug !== slug;
        say(button, button.disabled ? () => t("Open the song of this recording from the catalog") : "", "title");
      }
    }
  }

  /** Stops playback: an old recording must not get into a new one. */
  quiet(): void {
    for (const audio of this.list.querySelectorAll("audio")) audio.pause();
  }

  /** delay - the voice delay in seconds that the line was drawn with; slug - what was sung. */
  add(recorder: Recorder, song: string, delay: number, sung: { slug: string; report: Report }): void {
    const n = ++this.count, name = () => t("{song} (take {n})", { song, n }), audio = make("audio", { controls: true });
    const slider = (label: Key, min: number, max: number, step: number, value: number, unit: Key) => {
      // Limits before the value: otherwise the browser clamps it to the default 0-100.
      const input = make("input", { type: "range", min, max, step, value }), title = make("span"), shown = make("span"), show = () => say(shown, () => t(unit, { n: input.value }));
      say(title, () => t(label));
      show();
      input.addEventListener("input", show);
      // We build the file when the slider is released: on a long song it takes a fraction of a second.
      input.addEventListener("change", () => render());
      return { input, label: make("label", {}, title, input, shown) };
    };
    const loudness = slider("Voice volume", -12, 12, 1, 0, "{n} dB"), shift = slider("Voice delay", 0, 600, 5, Math.round(delay * 200) * 5, "{n} ms");
    const seconds = () => Number(shift.input.value) / 1000;
    let mixed: Blob;
    const render = () => {
      const at = audio.currentTime, playing = !audio.paused;
      URL.revokeObjectURL(audio.src);
      mixed = recorder.mix(seconds(), Number(loudness.input.value));
      this.unsaved.add(recorder);
      audio.addEventListener("loadedmetadata", () => { audio.currentTime = at; }, { once: true });
      audio.src = URL.createObjectURL(mixed);
      // Safari may not allow resuming without a click: then it is just a pause.
      if (playing) audio.play().catch(() => {});
    };
    const save = (label: Key, file: () => string, build: () => Blob) => {
      const button = named(() => t(label), "quiet");
      button.addEventListener("click", () => {
        const url = URL.createObjectURL(build());
        make("a", { href: url, download: `${file()}.wav`.replace(/[/\\:]/g, "-") }).click();
        // The browser reads the file only after the click.
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        this.unsaved.delete(recorder);
      });
      return button;
    };
    const listen = named(() => t("Listen|recording"), "listen");
    listen.addEventListener("click", () => { if (audio.paused) audio.play().catch(() => {}); else audio.pause(); });
    audio.addEventListener("play", () => say(listen, () => t("Stop")));
    audio.addEventListener("pause", () => say(listen, () => t("Listen|recording")));
    const remove = named(() => t("Delete"), "quiet"), title = make("strong");
    say(title, () => `${name()}, ${clock(recorder.duration)}`);
    const card = make("article", {},
      title, listen, audio, loudness.label, shift.label,
      save("Download with music", name, () => mixed),
      save("Download voice", () => t("{name} voice", { name: name() }), () => recorder.voice(seconds())), remove, this.review(sung.report));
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

  /** Singing review: score, advice and the lines worth repeating. */
  private review({ score, tips, key, lines }: Report): HTMLElement {
    const title = make("strong"), box = make("div", { className: "review" }, title);
    const line = (words: () => string) => { const p = make("p"); say(p, words); return p; };
    say(title, () => (score === null ? t("Review") : t("Review: in tune {n}%", { n: Math.round(score * 100) })));
    box.append(...tips.map((tip) => line(() => known(tip))));
    if (key !== null) {
      const button = named(() => t("Set key {key}", { key: `${key > 0 ? "+" : "−"}${Math.abs(key)}` }));
      button.addEventListener("click", () => this.page.onKey(key));
      box.append(button);
    }
    if (lines.length) {
      box.append(line(() => t("Repeat these lines:")), ...lines.map(({ start, text, score }) => {
        const button = make("button", { className: "quiet", textContent: `${clock(start)} ${text}, ${Math.round(score * 100)}%` });
        button.addEventListener("click", () => this.page.onSeek(start));
        return button;
      }));
    }
    return box;
  }
}
