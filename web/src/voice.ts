import { api, type VoiceTest } from "./api";
import type { Entry } from "./catalog";
import { Mic } from "./mic";
import type { HeardPoint } from "./pitch";
import type { Player } from "./player";
import { classify, match, VoiceMeter, type Match, type Profile } from "./range";
import { noteName } from "./song";

const FIRST = 36, LAST = 84, WIDTH = 24, HEIGHT = 110;
const isBlack = (midi: number) => [1, 3, 6, 8, 10].includes(midi % 12);
/** How long we wait for the browser to turn the sound on. */
const WAKE_MS = 4000;

const STEPS = [
  { title: "1 of 3. Comfortable note", help: "Hold “ah” at the pitch you usually speak at. Two seconds are enough.", button: "", missing: "" },
  { title: "2 of 3. Down", help: "Hold “ah” and slide down as low as you can, then stay at the bottom for a second. Breathe when you need to and go on from the same place.", button: "That's my lowest", missing: "I heard no notes below the comfortable one. Go down at least a couple of notes and stay there. If you can't, start again from a higher note." },
  { title: "3 of 3. Up", help: "Now slide up as high as you can and stay for a second. Don't shout: stop when it gets hard.", button: "That's my highest", missing: "I heard no high notes. Go up again and stay at the top for a second." },
];

/** The "Your voice" page: a check through the microphone, the range on a piano, the voice type and songs for it. */
export class VoicePage {
  private readonly mic: Mic;
  private meter = new VoiceMeter();
  /** -1 - no check is running. */
  private step = -1;
  /** "Start" was clicked, but the microphone is still connecting. */
  private connecting = false;
  /** Grows on every start and stop: an old start uses it to learn that it is no longer needed. */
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

  /** past - this person's previous checks, latest first. */
  constructor($: <T extends HTMLElement>(id: string) => T, player: Player, songs: () => Entry[], choose: (song: { slug: string; key: number; voice: number }) => void, past: VoiceTest[]) {
    this.$ = $;
    this.past = past;
    this.profile = past[0] ?? null;
    this.player = player;
    this.songs = songs;
    this.choose = choose;
    // Its own microphone: the check does not touch the singing settings of a song.
    this.mic = new Mic(player.ctx, player.output, (point) => this.hear(point), () => this.stop("The microphone was disconnected."));
    this.usual = this.drawPiano();
    $("voice-next").addEventListener("click", () => void this.next());
    $("voice-again").addEventListener("click", () => void this.start());
    $("voice-repeat").addEventListener("click", () => void this.start());
    this.showCard();
  }

  /** Someone signed in: their previous checks. */
  remember(past: VoiceTest[]): void {
    this.past = past;
    this.profile = past[0] ?? null;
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
      this.hint(`The result was not saved: ${(error as Error).message}`);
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
        this.hint("Allow access to the microphone.");
        if (!(await started) || attempt !== this.attempt) return;
      }
      // The sound may not have woken up while we waited for permission: without it the microphone is silent.
      await Promise.race([ctx.resume(), new Promise((done) => setTimeout(done, WAKE_MS))]);
      if (attempt !== this.attempt) return;
      if (ctx.state !== "running") throw new Error("The browser did not start the sound. Press Start again.");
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

  /** The prompt stays for a few seconds, even if the voice is already heard. */
  private warn(text: string): void {
    this.warnedAt = performance.now();
    this.hint(text);
  }

  private tick(): void {
    if (performance.now() - this.warnedAt < 6000) return;
    const silent = performance.now() - this.heardAt;
    if (silent > 1000) setText(this.$("voice-note"), "…");
    setText(this.$("voice-hint"), silent > 4000 ? "I can't hear you. Sing louder or closer to the laptop." : this.step === 0 && silent < 300 && this.meter.progress > 0 ? "I hear you, keep going." : "");
  }

  private show(): void {
    this.warnedAt = -Infinity;
    const testing = this.step >= 0, step = STEPS[this.step], $ = this.$, done = !testing && !this.connecting && this.profile !== null;
    $("voice-step").textContent = step?.title ?? (done ? "" : "Get to know your voice in a minute");
    $("voice-help").textContent = step?.help ?? (done ? "" : "Three steps: a comfortable note, down and up. A quiet room without music is best. No sound is sent anywhere, only three notes are saved in your profile.");
    $("voice-test").hidden = $("voice-step").hidden = $("voice-help").hidden = done;
    $("voice-repeat").hidden = !done;
    $("voice-note").hidden = !testing;
    $("voice-note").textContent = "…";
    $("voice-hint").textContent = "";
    $("voice-next").hidden = done || this.step === 0;
    $("voice-next").textContent = step?.button || (this.connecting ? "Cancel" : "Start");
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
    title.textContent = near ? `Between ${type.name.toLowerCase()} and ${near.name.toLowerCase()}` : `Closest to ${type.name.toLowerCase()}`;
    const lines = [
      `${type.about} ${type.songs} For example, listen to ${type.example}.`,
      `${near ? `${near.name}: ${near.about.charAt(0).toLowerCase()}${near.about.slice(1)} ` : ""}You sang from ${noteName(profile.low)} to ${noteName(profile.high)}. That is ${octaves(wide)}.`,
    ].map((text) => Object.assign(document.createElement("p"), { textContent: text }));
    const note = Object.assign(document.createElement("small"), { textContent: "This is an estimate from the pitch of today's test. A teacher also listens to the timbre and to where your voice stays comfortable for long." });
    this.$("voice-result").replaceChildren(title, ...lines, note);
    this.$("piano-usual").textContent = `usual for ${type.name.toLowerCase()}`;
    const [from, to] = type.usual.map((midi) => this.keys.get(midi)!) as [SVGRectElement, SVGRectElement];
    this.usual.setAttribute("x", from.getAttribute("x")!);
    this.usual.setAttribute("width", String(Number(to.getAttribute("x")) + Number(to.getAttribute("width")) - Number(from.getAttribute("x"))));
  }

  /** Previous checks: they show whether the range is growing. */
  private showPast(): void {
    const list = this.$("voice-past"), before = this.past.slice(1);
    list.hidden = this.step >= 0 || this.connecting || !before.length;
    list.querySelector("ul")!.replaceChildren(...before.map(({ low, high, created }) => Object.assign(document.createElement("li"), {
      textContent: `${new Date(created).toLocaleDateString("en", { day: "numeric", month: "long", year: "numeric" })}: ${noteName(low)}–${noteName(high)}, ${octaves(high - low)}`,
    })));
  }

  private showSongs(): void {
    const profile = this.step < 0 && !this.connecting ? this.profile : null, list = this.$("voice-songs");
    list.hidden = this.$("voice-songs-title").hidden = this.$("voice-songs-note").hidden = !profile;
    if (!profile) return;
    const fits = this.songs().flatMap((song) => { const how = match(song.voices ?? [], profile); return how ? [{ song, how }] : []; });
    const effort = ({ how }: { how: Match }) => Math.abs(how.key) + (how.octave ? 1.5 : 0), ready = fits.filter((fit) => !effort(fit)).length;
    fits.sort((a, b) => effort(a) - effort(b));
    this.$("voice-songs-title").textContent = fits.length ? "Songs for your voice" : "No matching songs yet";
    this.$("voice-songs-note").textContent = fits.length ? `As is: ${ready}. In another key or octave: ${fits.length - ready}. Easiest first.` : "";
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
    this.$("voice-title").textContent = `Your range: ${noteName(this.profile.low)}–${noteName(this.profile.high)}, closest to ${classify(this.profile).type.name.toLowerCase()}`;
    this.$("voice-about").textContent = "Your range on a piano and songs that are comfortable for you.";
    this.$("voice-open").textContent = "My songs";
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
      key.append(Object.assign(make("title", {}), { textContent: noteName(midi) }));
      this.keys.set(midi, key);
      (dark ? black : white).push(key);
      if (midi % 12 === 0) white.push(Object.assign(make("text", { x: x + WIDTH / 2, y: HEIGHT + 24 }), { textContent: noteName(midi) }));
      if (!dark) x += WIDTH;
    }
    const usual = make("rect", { x: 0, y: HEIGHT + 5, width: 0, height: 5, rx: 2, class: "usual" });
    const svg = make("svg", { viewBox: `0 0 ${x} ${HEIGHT + 28}`, role: "img", "aria-label": "Voice range on a piano keyboard" });
    svg.append(...white, ...black, usual);
    this.$("piano").append(svg);
    return usual;
  }
}

function advice({ voices }: Entry, { voice, key, octave }: Match): string {
  const parts = [key ? `key ${key > 0 ? "+" : "−"}${Math.abs(key)}` : octave ? "same key" : "sing as is"];
  if (octave) parts.push(octave < 0 ? "an octave below the singer" : "an octave above the singer");
  if (voices!.length > 1) parts.unshift(`part: ${voices![voice]!.name}`);
  return parts.join(", ");
}

function octaves(semitones: number): string {
  const half = Math.round(semitones / 6) / 2;
  return half === 1 ? "about one octave" : `about ${half} octaves`;
}

const setText = (element: HTMLElement, value: string) => { if (element.textContent !== value) element.textContent = value; };
