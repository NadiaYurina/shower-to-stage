import type { Recorder } from "./recorder";
import type { Report } from "./report";

function make<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  Object.assign(element, props);
  element.append(...children);
  return element;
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
        button.title = button.disabled ? "Open the song of this recording from the catalog" : "";
      }
    }
  }

  /** Stops playback: an old recording must not get into a new one. */
  quiet(): void {
    for (const audio of this.list.querySelectorAll("audio")) audio.pause();
  }

  /** delay - the voice delay in seconds that the line was drawn with; slug - what was sung. */
  add(recorder: Recorder, song: string, delay: number, sung: { slug: string; report: Report }): void {
    const name = `${song} (take ${++this.count})`, audio = make("audio", { controls: true });
    const slider = (label: string, min: number, max: number, step: number, value: number, unit: string) => {
      // Limits before the value: otherwise the browser clamps it to the default 0-100.
      const input = make("input", { type: "range", min, max, step, value }), shown = make("span", { textContent: `${value} ${unit}` });
      input.addEventListener("input", () => { shown.textContent = `${input.value} ${unit}`; });
      // We build the file when the slider is released: on a long song it takes a fraction of a second.
      input.addEventListener("change", () => render());
      return { input, label: make("label", {}, label, input, shown) };
    };
    const loudness = slider("Voice volume", -12, 12, 1, 0, "dB"), shift = slider("Voice delay", 0, 600, 5, Math.round(delay * 200) * 5, "ms");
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
    const save = (label: string, suffix: string, build: () => Blob) => {
      const button = make("button", { className: "quiet", textContent: label });
      button.addEventListener("click", () => {
        const url = URL.createObjectURL(build());
        make("a", { href: url, download: `${name}${suffix}.wav`.replace(/[/\\:]/g, "-") }).click();
        // The browser reads the file only after the click.
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        this.unsaved.delete(recorder);
      });
      return button;
    };
    const listen = make("button", { className: "listen", textContent: "Listen" });
    listen.addEventListener("click", () => { if (audio.paused) audio.play().catch(() => {}); else audio.pause(); });
    audio.addEventListener("play", () => { listen.textContent = "Stop"; });
    audio.addEventListener("pause", () => { listen.textContent = "Listen"; });
    const remove = make("button", { className: "quiet", textContent: "Delete" });
    const card = make("article", {},
      make("strong", { textContent: `${name}, ${clock(recorder.duration)}` }), listen, audio, loudness.label, shift.label,
      save("Download with music", "", () => mixed),
      save("Download voice", " voice", () => recorder.voice(seconds())), remove, this.review(sung.report));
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
    const box = make("div", { className: "review" }, make("strong", { textContent: score === null ? "Review" : `Review: in tune ${Math.round(score * 100)}%` }));
    box.append(...tips.map((tip) => make("p", { textContent: tip })));
    if (key !== null) {
      const button = make("button", { textContent: `Set key ${key > 0 ? "+" : "−"}${Math.abs(key)}` });
      button.addEventListener("click", () => this.page.onKey(key));
      box.append(button);
    }
    if (lines.length) {
      box.append(make("p", { textContent: "Repeat these lines:" }), ...lines.map((line) => {
        const button = make("button", { className: "quiet", textContent: `${clock(line.start)} ${line.text}, ${Math.round(line.score * 100)}%` });
        button.addEventListener("click", () => this.page.onSeek(line.start));
        return button;
      }));
    }
    return box;
  }
}
