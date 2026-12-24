import { api, type VoiceTest } from "./api";
import type { Entry } from "./catalog";
import { Mic } from "./mic";
import type { HeardPoint } from "./pitch";
import type { Player } from "./player";
import { classify, match, noteWords, VoiceMeter, type Match, type Profile } from "./range";
import { noteName } from "./song";

const FIRST = 36, LAST = 84, WIDTH = 24, HEIGHT = 110;
const isBlack = (midi: number) => [1, 3, 6, 8, 10].includes(midi % 12);
/** Столько ждём, пока браузер включит звук. */
const WAKE_MS = 4000;

const STEPS = [
  { title: "1 из 3. Удобная нота", help: "Тяните «а-а-а» на той высоте, на которой обычно говорите. Двух секунд хватит.", button: "", missing: "" },
  { title: "2 из 3. Вниз", help: "Тяните «а-а-а» и плавно спускайтесь как можно ниже, в самом низу задержитесь на секунду. Дышите, когда нужно, и продолжайте с того же места.", button: "Ниже не могу", missing: "Не услышал нот ниже удобной. Спуститесь хотя бы на пару нот и задержитесь внизу. Если не выходит, начните заново с ноты повыше." },
  { title: "3 из 3. Вверх", help: "Теперь плавно поднимайтесь как можно выше и на секунду задержитесь. Не кричите: остановитесь, когда станет трудно.", button: "Выше не могу", missing: "Не услышал высоких нот. Поднимитесь ещё и на секунду задержитесь наверху." },
];

/** Страница «Ваш голос»: проверка через микрофон, диапазон на пианино, тип голоса и песни под него. */
export class VoicePage {
  private readonly mic: Mic;
  private meter = new VoiceMeter();
  /** -1 - проверка не идёт. */
  private step = -1;
  /** Нажали «Начать», а микрофон ещё подключается. */
  private connecting = false;
  /** Растёт при каждом запуске и остановке: по нему старый запуск узнаёт, что он уже не нужен. */
  private attempt = 0;
  private heardAt = 0;
  private timer = 0;
  private warnedAt = -Infinity;
  private profile: Profile | null;
  private past: VoiceTest[];
  private readonly keys = new Map<number, SVGRectElement>();
  private readonly usual: SVGRectElement;
  private readonly $: <T extends HTMLElement>(id: string) => T;
  private readonly player: Player;
  private readonly songs: () => Entry[];
  private readonly choose: (song: { slug: string; key: number; voice: number }) => void;

  /** past - прошлые пробы этого человека, последняя первой. */
  constructor($: <T extends HTMLElement>(id: string) => T, player: Player, songs: () => Entry[], choose: (song: { slug: string; key: number; voice: number }) => void, past: VoiceTest[]) {
    this.$ = $;
    this.past = past;
    this.profile = past[0] ?? null;
    this.player = player;
    this.songs = songs;
    this.choose = choose;
    // Свой микрофон: настройки пения в песне проверка не трогает.
    this.mic = new Mic(player.ctx, player.output, (point) => this.hear(point), () => this.stop("Микрофон отключился."));
    this.usual = this.drawPiano();
    $("voice-next").addEventListener("click", () => void this.next());
    $("voice-again").addEventListener("click", () => void this.start());
    $("voice-repeat").addEventListener("click", () => void this.start());
    this.showCard();
  }

  enter(): void { this.show(); }

  leave(): void { if (this.step >= 0 || this.connecting || this.mic.state !== "off") this.stop(); }

  songsChanged(): void { if (this.step < 0 && !this.connecting) this.showSongs(); }

  private async next(): Promise<void> {
    if (this.connecting) return this.stop();
    if (this.step < 0) return this.start();
    if (!this.meter.measured) return this.warn(STEPS[this.step]!.missing);
    if (this.step === 1) { this.meter.next("up"); this.step = 2; return this.show(); }
    this.profile = this.meter.profile!;
    this.stop();
    this.showCard();
    try {
      this.past = (await api<{ voices: VoiceTest[] }>("POST", "me/voice", this.profile)).voices;
      this.showPast();
    } catch (error) {
      this.hint(`Результат не сохранился: ${(error as Error).message}`);
    }
  }

  private async start(): Promise<void> {
    if (this.connecting) return;
    const attempt = ++this.attempt, ctx = this.player.ctx;
    this.step = -1;
    this.connecting = true;
    this.meter = new VoiceMeter();
    this.show();
    try {
      if (this.mic.state === "off") {
        const started = this.mic.start();
        this.hint("Разрешите доступ к микрофону.");
        if (!(await started) || attempt !== this.attempt) return;
      }
      // Пока ждали разрешения, звук мог не проснуться: без него микрофон молчит.
      await Promise.race([ctx.resume(), new Promise((done) => setTimeout(done, WAKE_MS))]);
      if (attempt !== this.attempt) return;
      if (ctx.state !== "running") throw new Error("Браузер не включил звук. Нажмите «Начать» ещё раз.");
    } catch (error) {
      if (attempt === this.attempt) this.stop(error instanceof Error ? error.message : String(error));
      return;
    }
    this.connecting = false;
    this.step = 0;
    this.heardAt = performance.now();
    clearInterval(this.timer);
    this.timer = window.setInterval(() => this.tick(), 250);
    this.show();
  }

  private stop(hint = ""): void {
    this.attempt++;
    this.connecting = false;
    this.mic.stop();
    this.step = -1;
    clearInterval(this.timer);
    this.show();
    this.hint(hint);
  }

  private hint(text: string): void {
    this.$("voice-hint").textContent = text;
    if (text) this.$("voice-test").hidden = false;
  }

  private hear({ time, midi, level }: HeardPoint): void {
    if (this.step < 0) return;
    const voice = this.meter.add(time, midi, level);
    if (voice) {
      this.heardAt = performance.now();
      setText(this.$("voice-note"), noteName(Math.round(midi!)));
    }
    if (this.step === 0 && this.meter.comfort !== null) { this.meter.next("down"); this.step = 1; this.show(); }
    this.paint(this.meter.profile, voice ? Math.round(midi!) : null);
  }

  /** Просьба держится несколько секунд, даже если голос уже слышно. */
  private warn(text: string): void {
    this.warnedAt = performance.now();
    this.hint(text);
  }

  private tick(): void {
    if (performance.now() - this.warnedAt < 6000) return;
    const silent = performance.now() - this.heardAt;
    if (silent > 1000) setText(this.$("voice-note"), "…");
    setText(this.$("voice-hint"), silent > 4000 ? "Вас не слышно. Пойте громче или ближе к ноутбуку." : this.step === 0 && silent < 300 && this.meter.progress > 0 ? "Слышу вас, тяните дальше." : "");
  }

  private show(): void {
    this.warnedAt = -Infinity;
    const testing = this.step >= 0, step = STEPS[this.step], $ = this.$, done = !testing && !this.connecting && this.profile !== null;
    $("voice-step").textContent = step?.title ?? (done ? "" : "Узнайте свой голос за минуту");
    $("voice-help").textContent = step?.help ?? (done ? "" : "Три шага: удобная нота, вниз и вверх. Лучше в тихой комнате и без музыки. Звук никуда не отправляется, в вашем профиле сохранятся только три ноты.");
    $("voice-test").hidden = $("voice-step").hidden = $("voice-help").hidden = done;
    $("voice-repeat").hidden = !done;
    $("voice-note").hidden = !testing;
    $("voice-note").textContent = "…";
    $("voice-hint").textContent = "";
    $("voice-next").hidden = done || this.step === 0;
    $("voice-next").textContent = step?.button || (this.connecting ? "Отмена" : "Начать");
    $("voice-again").hidden = !testing;
    $("voice-result").hidden = $("piano-usual").hidden = !done;
    this.paint(testing || this.connecting ? this.meter.profile : this.profile, null);
    this.usual.style.display = done ? "" : "none";
    if (done) this.showResult(this.profile!);
    this.showPast();
    this.showSongs();
  }

  private showResult(profile: Profile): void {
    const { type, near } = classify(profile), title = document.createElement("h2"), wide = profile.high - profile.low;
    title.textContent = near ? `Между типами «${type.name.toLowerCase()}» и «${near.name.toLowerCase()}»` : `Ближе всего ${type.name.toLowerCase()}`;
    const lines = [
      `${type.about} ${type.songs} Для примера послушайте ${type.example}.`,
      `${near ? `${near.name}: ${near.about.charAt(0).toLowerCase()}${near.about.slice(1)} ` : ""}Вы спели от «${noteWords(profile.low)}» до «${noteWords(profile.high)}». Это ${octaves(wide)}.`,
    ].map((text) => Object.assign(document.createElement("p"), { textContent: text }));
    const note = Object.assign(document.createElement("small"), { textContent: "Это прикидка по высоте сегодняшней пробы. Преподаватель слушает ещё тембр и то, где голосу удобно петь долго." });
    this.$("voice-result").replaceChildren(title, ...lines, note);
    this.$("piano-usual").textContent = `обычно для типа «${type.name.toLowerCase()}»`;
    const [from, to] = type.usual.map((midi) => this.keys.get(midi)!) as [SVGRectElement, SVGRectElement];
    this.usual.setAttribute("x", from.getAttribute("x")!);
    this.usual.setAttribute("width", String(Number(to.getAttribute("x")) + Number(to.getAttribute("width")) - Number(from.getAttribute("x"))));
  }

  /** Прошлые пробы: видно, растёт ли диапазон. */
  private showPast(): void {
    const list = this.$("voice-past"), before = this.past.slice(1);
    list.hidden = this.step >= 0 || this.connecting || !before.length;
    list.querySelector("ul")!.replaceChildren(...before.map(({ low, high, created }) => Object.assign(document.createElement("li"), {
      textContent: `${new Date(created).toLocaleDateString("ru", { day: "numeric", month: "long", year: "numeric" })}: ${noteName(low)}–${noteName(high)}, ${octaves(high - low)}`,
    })));
  }

  private showSongs(): void {
    const profile = this.step < 0 && !this.connecting ? this.profile : null, list = this.$("voice-songs");
    list.hidden = this.$("voice-songs-title").hidden = this.$("voice-songs-note").hidden = !profile;
    if (!profile) return;
    const fits = this.songs().flatMap((song) => { const how = match(song.voices ?? [], profile); return how ? [{ song, how }] : []; });
    const effort = ({ how }: { how: Match }) => Math.abs(how.key) + (how.octave ? 1.5 : 0), ready = fits.filter((fit) => !effort(fit)).length;
    fits.sort((a, b) => effort(a) - effort(b));
    this.$("voice-songs-title").textContent = fits.length ? "Песни под ваш голос" : "Подходящих песен пока нет";
    this.$("voice-songs-note").textContent = fits.length ? `Как есть: ${ready}. С другой тональностью или октавой: ${fits.length - ready}. Сначала самые простые.` : "";
    list.replaceChildren(...fits.map(({ song, how }) => {
      const link = document.createElement("a"), name = document.createElement("strong"), by = document.createElement("span"), tip = document.createElement("em");
      link.href = `#${song.slug}`;
      name.textContent = song.title;
      by.textContent = song.artist;
      tip.textContent = advice(song, how);
      link.append(name, by, tip);
      link.addEventListener("click", () => this.choose({ slug: song.slug, key: how.key, voice: how.voice }));
      return link;
    }));
  }

  private showCard(): void {
    if (!this.profile) return;
    this.$("voice-title").textContent = `Ваш диапазон: ${noteName(this.profile.low)}–${noteName(this.profile.high)}, ближе всего ${classify(this.profile).type.name.toLowerCase()}`;
    this.$("voice-about").textContent = "Диапазон на пианино и песни, которые вам удобно петь.";
    this.$("voice-open").textContent = "Мои песни";
  }

  private paint(profile: Profile | null, live: number | null): void {
    for (const [midi, key] of this.keys) {
      key.classList.toggle("mine", profile !== null && midi >= profile.low && midi <= profile.high);
      key.classList.toggle("comfort", midi === profile?.comfort);
      key.classList.toggle("live", midi === live);
    }
  }

  private drawPiano(): SVGRectElement {
    const make = <K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number>) => {
      const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
      return element;
    };
    const white: SVGElement[] = [], black: SVGElement[] = [];
    let x = 0;
    for (let midi = FIRST; midi <= LAST; midi++) {
      const dark = isBlack(midi);
      const key = dark
        ? make("rect", { x: x - WIDTH * 0.3, y: 0, width: WIDTH * 0.6, height: HEIGHT * 0.62, rx: 2, class: "black" })
        : make("rect", { x, y: 0, width: WIDTH, height: HEIGHT, rx: 3, class: "white" });
      key.append(Object.assign(make("title", {}), { textContent: noteWords(midi) }));
      this.keys.set(midi, key);
      (dark ? black : white).push(key);
      if (midi % 12 === 0) white.push(Object.assign(make("text", { x: x + WIDTH / 2, y: HEIGHT + 24 }), { textContent: noteName(midi) }));
      if (!dark) x += WIDTH;
    }
    const usual = make("rect", { x: 0, y: HEIGHT + 5, width: 0, height: 5, rx: 2, class: "usual" });
    const svg = make("svg", { viewBox: `0 0 ${x} ${HEIGHT + 28}`, role: "img", "aria-label": "Диапазон голоса на клавиатуре пианино" });
    svg.append(...white, ...black, usual);
    this.$("piano").append(svg);
    return usual;
  }
}

function advice({ voices }: Entry, { voice, key, octave }: Match): string {
  const parts = [key ? `тональность ${key > 0 ? "+" : "−"}${Math.abs(key)}` : octave ? "тональность та же" : "петь как есть"];
  if (octave) parts.push(octave < 0 ? "октавой ниже певца" : "октавой выше певца");
  if (voices!.length > 1) parts.unshift(`партия: ${voices![voice]!.name}`);
  return parts.join(", ");
}

function octaves(semitones: number): string {
  const half = Math.round(semitones / 6) / 2;
  return half === 1 ? "примерно одна октава" : `примерно ${String(half).replace(".", ",")} октавы`;
}

const setText = (element: HTMLElement, value: string) => { if (element.textContent !== value) element.textContent = value; };
