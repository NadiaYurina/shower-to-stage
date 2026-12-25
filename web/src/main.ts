import { studio } from "./studio";
import { type Session, showAccount, signForm } from "./account";
import { AdminPage } from "./admin";
import { api, signedOut, type User } from "./api";
import { Catalog } from "./catalog";
import { english, known, say, t, trouble, type Key, type Words } from "./i18n";
import { KeyError, transpose } from "./key";
import { drawOverview, Lane, voiceColor, type Singer } from "./lane";
import { log } from "./log";
import { Mic } from "./mic";
import { Player } from "./player";
import { Recorder } from "./recorder";
import { review } from "./report";
import { MAX_KEY, noteName, pitchRange, SONG_FORMAT, type Song } from "./song";
import { Sung } from "./sung";
import { Take } from "./take";
import { Takes } from "./takes";
import { VoicePage } from "./voice";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const playButton = $<HTMLButtonElement>("play");
const overview = $<HTMLCanvasElement>("overview");

const micButton = $<HTMLButtonElement>("mic");
const delayInput = $<HTMLInputElement>("delay");

const player = new Player();
const mic = new Mic(player.ctx, player.output, onPitch, () => micChanged(() => t("The microphone was disconnected.")));
/** The song as it was recorded; song is the same one in the chosen key. */
let original: Song | null = null;
let song: Song | null = null;
let slug = "";
let lane: Lane | null = null;
let shownLine = -2;
let opening = 0;
let take: Take | null = null;
let voice = 0;
/** The last pitch heard and when it came. */
let live: { midi: number; at: number } | null = null;
let scoredAt = 0;
/** The voice delay was moved by hand: we no longer change it ourselves. */
let delayByHand = false;
let measuredBefore: number | null = null;
let loggedAt = 0;
const recordButton = $<HTMLButtonElement>("record");
const takes = new Takes($("takes"), {
  onListen: () => { player.pause(); showPlay(); },
  // A second before the line: there must be time to breathe in.
  onSeek: (time) => { if (song) void player.seek(Math.max(0, time - 1), true).catch(notPlaying); },
  onKey: (key) => { if (song && key !== player.key) setKey(key); },
});
/** The recording's notes for the review: each recording has its own, even if the next one was started right away. */
let sung: Sung | null = null;
/** Where the song started from and when, on the AudioContext clock. */
let started = { from: 0, at: 0 };
let recorder: Recorder | null = null;
/** Recordings that are finished while the last sounds of the voice are still on their way; the function saves what there is. */
const closing = new Map<Recorder, { sung: Sung; save: () => void }>();
/** How long we wait for the end of the voice if the browser stopped the sound. */
const CLOSE_MS = 3000;
/** "Stop singing" was clicked, and the microphone turns off as soon as the voice is fully recorded. */
let leaving = false;
/** The singer's voice volume before it was removed for singing to the backing track. */
let vocalsBefore: string | null = null;

const text = (words: { text: string }[] | undefined) => words?.map((w) => w.text).join(" ") ?? "";

/** The next line comes up slightly early, but not before the current one is sung to the end. */
function lineAt(lines: Song["lines"], now: number): number {
  let index = -1;
  for (let i = 0; i < lines.length; i++) {
    const start = lines[i]!.words[0]!.start;
    const previousEnd = lines[i - 1]?.words.at(-1)!.end ?? 0;
    if (now >= start || (now >= start - 0.8 && now >= previousEnd)) index = i;
  }
  return index;
}

function drawLyrics(now: number): void {
  if (!song) return;
  const index = lineAt(song.lines, now);
  const words = song.lines[index]?.words ?? [];
  if (index !== shownLine) {
    shownLine = index;
    $("line").replaceChildren(...words.flatMap((word) => {
      const span = document.createElement("span");
      span.textContent = word.text;
      span.style.setProperty("--singer", voiceColor(word.voices));
      return [span, " "];
    }));
    $("next").textContent = text(song.lines[index + 1]?.words);
  }
  $("line").querySelectorAll("span").forEach((span, i) => {
    const word = words[i]!;
    span.className = word.end < now ? "sung" : word.start <= now ? "now" : "";
  });
}

function onPitch(point: { time: number; midi: number | null }): void {
  // If the page could not keep up, an old point is no longer a hint, but it still counts as sung.
  if (point.midi !== null && player.ctx.currentTime - point.time < 0.15) live = { midi: point.midi, at: performance.now() };
  take?.add(point);
  sung?.add(point);
  for (const done of closing.values()) done.sung.add(point);
}

/** What to show about the person's voice in this frame. */
function singerNow(now: number): Singer | null {
  if (!take || !lane) return null;
  if (mic.state !== "on" && take.empty) return null;
  const line = take.between(lane.visible(now)[0], now);
  const heard = mic.state === "on" && live && performance.now() - live.at < 150 ? live.midi : null;
  const last = line.at(-1);
  return { voice, line, midi: heard === null ? null : take.fold(heard), off: player.playing ? last?.off ?? null : null };
}

function showScore(): void {
  if (performance.now() - scoredAt < 500) return;
  scoredAt = performance.now();
  tuneDelay();
  const score = take?.score() ?? null;
  say($("score"), score === null ? "" : () => t("In tune {n}%", { n: Math.round(score * 100) }));
}

function frame(): void {
  if (song && lane) {
    const now = player.time;
    if (player.playing && now >= player.duration) player.pause();
    lane.draw(now, singerNow(now));
    showScore();
    drawOverview(overview, song, now);
    drawLyrics(now);
    setText($("clock"), `${Math.floor(now / 60)}:${String(Math.floor(now % 60)).padStart(2, "0")}`);
    showPlay();
    if (recorder) say($("record-time"), player.playing || recorder.duration ? `${Math.floor(recorder.duration / 60)}:${String(Math.floor(recorder.duration % 60)).padStart(2, "0")}` : () => t("starts with the song"));
  }
}

/** Does not touch the element if the text is the same. Safari loses a click when the button's text is rewritten
    while it is held down, even with the same text. */
function setText(element: HTMLElement, value: string): void {
  if (element.textContent !== value) element.textContent = value;
}

function showPlay(): void {
  if (song) say(playButton, () => t(player.playing ? "Pause" : "Play|song"));
}

/** An error in one frame must not stop the whole page. */
function loop(): void {
  requestAnimationFrame(loop);
  try {
    frame();
  } catch (error) {
    original = song = take = null;
    player.pause();
    playButton.disabled = true;
    fail(error);
  }
}

/** Removes the song from the page; the number tells a new load from a late old one. */
function clear(): number {
  stopRecording();
  takes.quiet();
  slug = "";
  takes.belong("");
  playButton.disabled = true;
  say(playButton, () => t("Loading"));
  original = song = take = null;
  showMic();
  player.pause();
  showKey();
  say($("title"), () => t("Loading…"));
  $("artist").textContent = "";
  say($("credit"), "");
  return ++opening;
}

async function open(chosen: string): Promise<void> {
  const id = clear(), advice = wish?.slug === chosen ? wish : null;
  // The advice applies only to this opening, even if it fails.
  wish = null;
  try {
    const loaded: Song = await fetchSong(chosen);
    // Another song may have been chosen while this one was loading.
    if (id !== opening) return;
    if (loaded.format !== SONG_FORMAT) throw new Error(english("it was prepared by an old version, run prepare.sh again"));
    const current = await player.load(`/songs/${chosen}/vocals.${loaded.audio ?? "flac"}`, `/songs/${chosen}/instrumental.${loaded.audio ?? "flac"}`);
    if (!current || id !== opening) return;
    slug = chosen;
    takes.belong(slug);
    original = song = loaded;
    voice = advice?.voice ?? 0;
    setKey(advice?.key ?? savedKey());
  } catch (error) {
    if (id === opening) fail(error);
    return;
  }
  document.title = song.title;
  say($("title"), song.title);
  $("artist").textContent = song.artist;
  const duet = song.voices.length > 1;
  $("line").classList.toggle("duet", duet);
  $("singers").replaceChildren(...(duet ? song.voices : []).map(({ name }, n) => {
    const item = document.createElement("button");
    item.textContent = name;
    say(item, () => t("Sing this voice"), "title");
    item.style.setProperty("--singer", voiceColor([n]));
    item.addEventListener("click", () => follow(n));
    return item;
  }));
  follow(voice);
  say($("credit"), song.credit);
  playButton.disabled = false;
  showMic();
}

async function fetchSong(chosen: string): Promise<Song> {
  const response = await fetch(`/songs/${encodeURIComponent(chosen)}/song.json`);
  if (response.status === 401) {
    // The answer may be late: the guest is already back in the catalog or in another song.
    if (!me && location.hash === `#${chosen}`) askToSignIn("Sign in to open this song.", chosen);
    throw new Error(me ? signedOut() : english("sign in first"));
  }
  if (!response.ok) throw new Error(english("there is no such song, go back to the catalog"));
  return response.json();
}

function savedKey(): number {
  try {
    const key = Number(localStorage.getItem(`key:${slug}`));
    return Number.isInteger(key) && Math.abs(key) <= MAX_KEY ? key : 0;
  } catch {
    return 0;
  }
}

/** Changes the key of the music, the line and the notes. What was sung in the previous key has nothing to be compared with any more. */
function setKey(key: number): void {
  if (!original) return;
  // Two keys in one file make no sense: the recording ends, and a new one can be started right away.
  stopRecording();
  const playing = player.playing;
  player.pause();
  player.key = key;
  song = transpose(original, key);
  lane = new Lane($<HTMLCanvasElement>("lane"), song);
  take = new Take(song, voice);
  take.setDelay(Number(delayInput.value) / 1000);
  shownLine = -2;
  try {
    if (key) localStorage.setItem(`key:${slug}`, String(key)); else localStorage.removeItem(`key:${slug}`);
  } catch { /* in private mode there is nowhere to remember it */ }
  showKey();
  if (playing) void toggle();
}

/** Without the pitch shift the song must still play as recorded. */
function keyBroken(): void {
  setKey(0);
  showPlay();
  say($("credit"), () => t("Could not change the key, so the original one is kept. Press Play."));
}

function showKey(): void {
  const key = player.key;
  setText($("key-value"), key > 0 ? `+${key}` : String(key).replace("-", "−"));
  $<HTMLButtonElement>("key-down").disabled = !song || key <= -MAX_KEY;
  $<HTMLButtonElement>("key-up").disabled = !song || key >= MAX_KEY;
  $<HTMLButtonElement>("key-reset").hidden = !key;
  if (!song) return setText($("key-range"), "");
  const [low, high] = pitchRange(song);
  // The scale's margin above and below is not part of the song.
  setText($("key-range"), `${noteName(Math.round(low + 2))}–${noteName(Math.round(high - 3))}`);
}

function showRecord(): void {
  recordButton.hidden = mic.state !== "on";
  recordButton.disabled = leaving || !song;
  say(recordButton, () => t(recorder ? "Stop recording" : "Record"));
  recordButton.setAttribute("aria-pressed", String(recorder !== null));
}

/** One button: the first click starts the recording together with the song, the second stops both, and the recording can be played. */
function toggleRecording(): void {
  if (!recorder) {
    takes.quiet();
    startRecording();
    if (!player.playing) void toggle();
    return;
  }
  player.pause();
  showPlay();
  stopRecording();
}

/** Starts a recording; only what sounds while the song is playing is recorded. */
function startRecording(): void {
  if (!song) return;
  recorder = new Recorder(player.ctx.sampleRate);
  sung = new Sung(song, voice);
  if (player.since !== null) {
    const now = Math.max(player.since, player.ctx.currentTime);
    recorder.start(now);
    sung.start(started.from, started.at, now);
  }
  showRecord();
}

function stopRecording(): void {
  const done = recorder, notes = sung;
  recorder = sung = null;
  showRecord();
  say($("record-time"), "");
  if (!done || !notes || !song) return;
  const now = player.ctx.currentTime;
  done.finish(now);
  notes.finish(now);
  if (done.duration < 1) return;
  const key = player.key ? ` ${player.key > 0 ? "+" : ""}${player.key}` : "";
  const name = `${song.artist} - ${song.title}${key}`, delay = Number(delayInput.value) / 1000;
  const about = { slug, key: player.key, song, voice };
  const save = () => {
    clearTimeout(timer);
    if (!closing.delete(done)) return;
    takes.add(done, name, delay, { ...about, report: review(about.song, about.voice, about.key, notes.compare(about.voice, delay)) });
    if (leaving && !closing.size) micOff();
  };
  const timer = setTimeout(save, CLOSE_MS);
  closing.set(done, { sung: notes, save });
}

function follow(n: number): void {
  voice = n;
  take?.follow(n);
  $("singers").querySelectorAll("button").forEach((item, i) => item.setAttribute("aria-pressed", String(i === n)));
}

function setDelay(ms: number): void {
  delayInput.value = String(ms);
  say($("delay-value"), () => t("{n} ms", { n: delayInput.value }));
  take?.setDelay(Number(delayInput.value) / 1000);
}

/** Without headphones the delay is known exactly: it is how long the music takes from the speakers to the microphone. */
function tuneDelay(): void {
  if (mic.state !== "on" || !player.playing) return;
  const measured = mic.measuredDelay;
  if (performance.now() - loggedAt > 5000) {
    loggedAt = performance.now();
    log("mic", () => mic.snapshot());
  }
  const steady = measured !== null && measuredBefore !== null && Math.abs(measured - measuredBefore) < 0.003;
  measuredBefore = measured;
  if (steady && !delayByHand && Math.abs(measured * 1000 - Number(delayInput.value)) > 5) setDelay(Math.round(measured * 200) * 5);
}

function setVocals(value: string): void {
  const input = $<HTMLInputElement>("vocals");
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

/** The button can always turn the microphone off, even while the song is loading or failed to open. */
function showMic(): void {
  const names: Record<Mic["state"], Key> = { off: "Sing", pending: "Cancel", on: "Stop singing" };
  say(micButton, () => t(names[mic.state]));
  micButton.setAttribute("aria-pressed", String(mic.state === "on"));
  micButton.disabled = leaving || (mic.state === "off" && !song);
  $("delay-label").hidden = $("cancel-label").hidden = mic.state !== "on";
  showRecord();
}

/** The microphone turned on or off: the singer's voice gives way to the person and comes back. */
function micChanged(hint: Words = ""): void {
  player.setMono(mic.state === "on");
  const vocals = $<HTMLInputElement>("vocals");
  if (mic.state === "on") {
    vocalsBefore ??= vocals.value;
    setVocals("0");
  } else if (mic.state === "off") {
    leaving = false;
    stopRecording();
    // The microphone is gone, there is nothing to wait for.
    for (const { save } of closing.values()) save();
    live = null;
    if (vocalsBefore !== null && vocals.value === "0") setVocals(vocalsBefore);
    vocalsBefore = null;
  }
  say($("hint"), hint);
  showMic();
}

function micOff(): void {
  mic.stop();
  micChanged();
}

async function toggleMic(): Promise<void> {
  if (mic.state === "on") stopRecording();
  if (mic.state === "on" && closing.size) {
    leaving = true;
    return showMic();
  }
  if (mic.state !== "off") return micOff();
  try {
    const started = mic.start();
    micChanged(() => t("Allow access to the microphone."));
    if (!(await started)) return;
  } catch (error) {
    return micChanged(trouble(error));
  }
  delayByHand = false;
  measuredBefore = null;
  setDelay(Math.round((player.outputDelay + mic.delay) * 200) * 5);
  const advice: Key = mic.processed
    ? "The browser processes the microphone as for a call, so the line may drop out."
    : "Headphones are optional: the music is removed from the microphone. It takes a few seconds to get used to the room.";
  micChanged(() => t(advice));
}
micButton.addEventListener("click", () => void toggleMic());
$<HTMLInputElement>("cancel").addEventListener("change", (event) => {
  mic.setCancel((event.target as HTMLInputElement).checked);
  measuredBefore = null;
});
delayInput.addEventListener("input", () => {
  delayByHand = true;
  setDelay(Number(delayInput.value));
});
player.onStart = (from, startedAt) => {
  started = { from, at: startedAt };
  // Playback over the song would get into the microphone.
  takes.quiet();
  take?.start(from, startedAt);
  recorder?.start(startedAt);
  sung?.start(from, startedAt);
};
player.onStop = (at, stoppedAt) => {
  take?.finish(at, stoppedAt);
  recorder?.finish(stoppedAt);
  sung?.finish(stoppedAt);
  if (at >= player.duration - 0.05) stopRecording();
};
mic.onSound = (block) => {
  recorder?.add(block);
  for (const [done, { save }] of closing) {
    done.add(block);
    if (done.complete) save();
  }
};
addEventListener("beforeunload", (event) => { if (recorder?.duration || closing.size) event.preventDefault(); });
recordButton.addEventListener("click", toggleRecording);
$("key-down").addEventListener("click", () => setKey(player.key - 1));
$("key-up").addEventListener("click", () => setKey(player.key + 1));
$("key-reset").addEventListener("click", () => setKey(0));

player.onKeyBroken = keyBroken;
player.onInterrupted = () => { showPlay(); say($("credit"), () => t("The browser interrupted the sound. Press Play again.")); };

async function toggle(): Promise<void> {
  log("click", () => player.snapshot());
  say($("credit"), song?.credit ?? "");
  // We change the text right away: Safari does not draw frames when covered by another window.
  if (player.playing) {
    player.pause();
    return showPlay();
  }
  try {
    const playing = player.play();
    showPlay();
    await playing;
  } catch (error) {
    notPlaying(error);
  }
}

function notPlaying(error: unknown): void {
  if (error instanceof KeyError) return keyBroken();
  say($("credit"), trouble(error));
  showPlay();
}

const seek = (time: number) => song && void player.seek(time).catch(notPlaying);
playButton.addEventListener("click", () => void toggle());
overview.addEventListener("click", (event) => {
  const box = overview.getBoundingClientRect();
  seek(((event.clientX - box.left) / box.width) * player.duration);
});
addEventListener("keydown", (event) => {
  if ($("page").hidden || (event.target instanceof HTMLElement && event.target.matches("button, select, input"))) return;
  if (event.code === "Space") { event.preventDefault(); if (!playButton.disabled) void toggle(); }
  if (event.code === "ArrowLeft") seek(player.time - 5);
  if (event.code === "ArrowRight") seek(player.time + 5);
});
for (const [id, channel] of [["vocals", 0], ["music", 1]] as const) {
  const input = $<HTMLInputElement>(id);
  const apply = () => player.setVolume(channel, Number(input.value));
  input.addEventListener("input", apply);
  apply();
}

function fail(error: unknown): void {
  const why = error instanceof Error ? error.message : String(error);
  say($("title"), () => t("Could not open the song: {why}", { why: known(why) }));
  say(playButton, () => t("Play|song"));
}
const catalog = new Catalog($<HTMLInputElement>("search"), $("list"), $("found"), $("favorites"));
/** The song was opened from the voice matching: which key to sing in and whose part. */
let wish: { slug: string; key: number; voice: number } | null = null;
const refresh = () => catalog.refresh().catch((error) => catalog.fail(error));
const session = await api<Session>("GET", "me").catch((error) => { say($("fatal"), trouble(error)); throw error; });
/** Who is signed in. A guest sees the catalog and sings open songs; what is kept on the server needs an account. */
let me: User | null = null, adminPage: AdminPage | null = null;
/** What the guest was doing when asked to sign in: they go on from there. */
let after: { why: Key | ""; address: string; star?: string; favorites?: boolean } = { why: "", address: "" };
const voicePage = new VoicePage($, player, () => catalog.songs, (chosen) => { wish = chosen; }, []);
const showSign = signForm($, session, (user) => {
  welcome(user);
  const { address, star, favorites } = after;
  if (favorites) catalog.filter(true);
  if (star) void setFavorite(star, true);
  location.replace(`#${address}`);
});
if (session.user) welcome(session.user);

function welcome(user: User): void {
  me = user;
  showAccount($, user);
  voicePage.remember(user.voices);
  catalog.setFavorites(user.favorites);
  if (user.role === "admin") adminPage = new AdminPage($, user, refresh);
}

function askToSignIn(why: Key | "", address: string, then: { star?: string; favorites?: boolean } = {}): void {
  after = { why, address, ...then };
  location.replace("#/sign");
}

async function setFavorite(chosen: string, on: boolean): Promise<void> {
  try {
    catalog.setFavorites((await api<{ favorites: string[] }>("POST", "me/favorites", { slug: chosen, on })).favorites);
  } catch (error) {
    say($("found"), trouble(error));
  }
}
catalog.onStar = (chosen, on) => { if (me) void setFavorite(chosen, on); else askToSignIn("Sign in to keep favorites.", "", { star: chosen }); };
catalog.onFavorites = () => { if (!me) askToSignIn("Sign in to keep favorites.", "", { favorites: true }); return me !== null; };
catalog.onChange = () => { voicePage.songsChanged(); adminPage?.showSongs(catalog.songs); };

/** Shows what is in the address: #slug - a song, empty - the catalog. */
function route(): void {
  const chosen = location.hash.slice(1);
  const inStudio = studio(chosen);
  const signing = !me && chosen === "/sign";
  if (!me && chosen === "/voice") return askToSignIn("Sign in to test your voice: the result is kept in your profile.", chosen);
  if (!me && chosen === "/admin") return askToSignIn("", chosen);
  const testing = chosen === "/voice", managing = chosen === "/admin" && adminPage !== null, service = signing || chosen.startsWith("/");
  // An unknown or outdated service address leads to the catalog.
  if (service && !inStudio && !testing && !managing && !signing) return location.replace("#");
  $("sign").hidden = !signing;
  $("catalog").hidden = chosen !== "" && !inStudio;
  $("admin").hidden = !managing;
  $("voice").hidden = !testing;
  $("page").hidden = chosen === "" || service;
  voicePage.leave();
  if (chosen && !service) return void open(chosen);
  wish = null;
  // There is nothing to sing in the catalog: the microphone must not stay on.
  if (mic.state !== "off") void toggleMic();
  clear();
  document.title = testing ? t("Your voice") : managing ? t("Songs and people") : signing ? t("Sign in|title") : "Shower to Stage";
  if (signing) return showSign(after.why);
  // Back in the catalog, the reason to sign in is forgotten.
  after = { why: "", address: "" };
  if (testing) voicePage.enter(); else if (managing) adminPage!.enter(catalog.songs); else if (!inStudio) $("search").focus({ preventScroll: true });
}
addEventListener("hashchange", route);
if (session.setup) location.replace("#/sign");
route();
requestAnimationFrame(loop);

void refresh();
// The catalog may fail to answer for a moment: we will ask next time.
setInterval(() => void refresh(), 10_000);
