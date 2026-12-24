import { showAccount, signIn } from "./account";
import { AdminPage } from "./admin";
import { Catalog } from "./catalog";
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
const mic = new Mic(player.ctx, player.output, onPitch, () => micChanged("Микрофон отключился."));
/** Песня, как она записана; song - она же в выбранной тональности. */
let original: Song | null = null;
let song: Song | null = null;
let slug = "";
let lane: Lane | null = null;
let shownLine = -2;
let opening = 0;
let take: Take | null = null;
let voice = 0;
/** Последняя услышанная высота и когда она пришла. */
let live: { midi: number; at: number } | null = null;
let scoredAt = 0;
/** Сдвиг голоса подвинули рукой: сами его больше не меняем. */
let delayByHand = false;
let measuredBefore: number | null = null;
let loggedAt = 0;
const recordButton = $<HTMLButtonElement>("record");
const takes = new Takes($("takes"), {
  onListen: () => { player.pause(); showPlay(); },
  // За секунду до строки: нужно успеть вдохнуть.
  onSeek: (time) => { if (song) void player.seek(Math.max(0, time - 1), true).catch(notPlaying); },
  onKey: (key) => { if (song && key !== player.key) setKey(key); },
});
/** Ноты записи для разбора: у каждой записи свои, даже если следующую начали сразу. */
let sung: Sung | null = null;
/** Откуда и когда по часам AudioContext пошла песня. */
let started = { from: 0, at: 0 };
let recorder: Recorder | null = null;
/** Записи закончены, но последние звуки голоса ещё в пути; функция сохраняет, что есть. */
const closing = new Map<Recorder, { sung: Sung; save: () => void }>();
/** Столько ждём конец голоса, если браузер остановил звук. */
const CLOSE_MS = 3000;
/** Нажали «Не петь», и микрофон выключится, как только допишется голос. */
let leaving = false;
/** Громкость голоса певца до того, как его убрали ради пения под минус. */
let vocalsBefore: string | null = null;

const text = (words: { text: string }[] | undefined) => words?.map((w) => w.text).join(" ") ?? "";

/** Следующая строка выходит чуть заранее, но не раньше, чем допета текущая. */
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
  // Если страница не успевала, старая точка - уже не подсказка, но в спетое она идёт.
  if (point.midi !== null && player.ctx.currentTime - point.time < 0.15) live = { midi: point.midi, at: performance.now() };
  take?.add(point);
  sung?.add(point);
  for (const done of closing.values()) done.sung.add(point);
}

/** Что показать про голос человека в этом кадре. */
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
  setText($("score"), score === null ? "" : `В ноту ${Math.round(score * 100)}%`);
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
    if (recorder) setText($("record-time"), player.playing || recorder.duration ? `${Math.floor(recorder.duration / 60)}:${String(Math.floor(recorder.duration % 60)).padStart(2, "0")}` : "начнётся с песней");
  }
}

/** Не трогает элемент, если надпись та же. Safari теряет клик, когда текст кнопки переписан,
    пока её держат нажатой, даже на то же самое. */
function setText(element: HTMLElement, value: string): void {
  if (element.textContent !== value) element.textContent = value;
}

function showPlay(): void {
  if (song) setText(playButton, player.playing ? "Пауза" : "Играть");
}

/** Ошибка в одном кадре не должна останавливать всю страницу. */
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

/** Убирает песню со страницы; номер отличает новую загрузку от опоздавшей старой. */
function clear(): number {
  stopRecording();
  takes.quiet();
  slug = "";
  takes.belong("");
  playButton.disabled = true;
  playButton.textContent = "Загрузка";
  original = song = take = null;
  showMic();
  player.pause();
  showKey();
  $("title").textContent = "Загрузка…";
  $("artist").textContent = $("credit").textContent = "";
  return ++opening;
}

async function open(chosen: string): Promise<void> {
  const id = clear(), advice = wish?.slug === chosen ? wish : null;
  // Совет относится только к этому открытию, даже если оно не удастся.
  wish = null;
  try {
    const loaded: Song = await fetchSong(chosen);
    // Пока грузилось, могли выбрать другую песню.
    if (id !== opening) return;
    if (loaded.format !== SONG_FORMAT) throw new Error("она разобрана старой версией, запустите analyze.py ещё раз");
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
  $("title").textContent = document.title = song.title;
  $("artist").textContent = song.artist;
  const duet = song.voices.length > 1;
  $("line").classList.toggle("duet", duet);
  $("singers").replaceChildren(...(duet ? song.voices : []).map(({ name }, n) => {
    const item = document.createElement("button");
    item.textContent = name;
    item.title = "Петь за этот голос";
    item.style.setProperty("--singer", voiceColor([n]));
    item.addEventListener("click", () => follow(n));
    return item;
  }));
  follow(voice);
  $("credit").textContent = song.credit;
  playButton.disabled = false;
  showMic();
}

async function fetchSong(chosen: string): Promise<Song> {
  const response = await fetch(`/songs/${encodeURIComponent(chosen)}/song.json`);
  if (response.status === 401) throw new Error("вход истёк, обновите страницу");
  if (!response.ok) throw new Error("такой песни нет, вернитесь в каталог");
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

/** Меняет тональность музыки, линии и нот. Спетое в прежней тональности сравнивать уже не с чем. */
function setKey(key: number): void {
  if (!original) return;
  // В одном файле две тональности ни к чему: запись кончается, новую можно начать сразу.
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
  } catch { /* в закрытом режиме запоминать негде */ }
  showKey();
  if (playing) void toggle();
}

/** Без сдвига высоты песня всё равно должна играть, как записана. */
function keyBroken(): void {
  setKey(0);
  showPlay();
  $("credit").textContent = "Тональность сменить не вышло, осталась исходная. Нажмите «Играть».";
}

function showKey(): void {
  const key = player.key;
  setText($("key-value"), key > 0 ? `+${key}` : String(key).replace("-", "−"));
  $<HTMLButtonElement>("key-down").disabled = !song || key <= -MAX_KEY;
  $<HTMLButtonElement>("key-up").disabled = !song || key >= MAX_KEY;
  $<HTMLButtonElement>("key-reset").hidden = !key;
  if (!song) return setText($("key-range"), "");
  const [low, high] = pitchRange(song);
  // Запас шкалы сверху и снизу к песне не относится.
  setText($("key-range"), `${noteName(Math.round(low + 2))}–${noteName(Math.round(high - 3))}`);
}

function showRecord(): void {
  recordButton.hidden = mic.state !== "on";
  recordButton.disabled = leaving || !song;
  setText(recordButton, recorder ? "Остановить запись" : "Записать");
  recordButton.setAttribute("aria-pressed", String(recorder !== null));
}

/** Одна кнопка: первое нажатие включает запись вместе с песней, второе останавливает обе, и запись можно слушать. */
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

/** Начинает запись; пишется только то, что звучит, пока песня играет. */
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
  setText($("record-time"), "");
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
  $("delay-value").textContent = `${delayInput.value} мс`;
  take?.setDelay(Number(delayInput.value) / 1000);
}

/** Без наушников сдвиг известен точно: столько музыка идёт из динамиков в микрофон. */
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

/** Кнопка всегда может выключить микрофон, даже пока песня грузится или не открылась. */
function showMic(): void {
  micButton.textContent = { off: "Петь", pending: "Отмена", on: "Не петь" }[mic.state];
  micButton.setAttribute("aria-pressed", String(mic.state === "on"));
  micButton.disabled = leaving || (mic.state === "off" && !song);
  $("delay-label").hidden = $("cancel-label").hidden = mic.state !== "on";
  showRecord();
}

/** Микрофон включился или выключился: голос певца уступает место человеку и возвращается обратно. */
function micChanged(hint = ""): void {
  player.setMono(mic.state === "on");
  const vocals = $<HTMLInputElement>("vocals");
  if (mic.state === "on") {
    vocalsBefore ??= vocals.value;
    setVocals("0");
  } else if (mic.state === "off") {
    leaving = false;
    stopRecording();
    // Микрофона больше нет, ждать нечего.
    for (const { save } of closing.values()) save();
    live = null;
    if (vocalsBefore !== null && vocals.value === "0") setVocals(vocalsBefore);
    vocalsBefore = null;
  }
  $("hint").textContent = hint;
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
    micChanged("Разрешите доступ к микрофону.");
    if (!(await started)) return;
  } catch (error) {
    return micChanged(message(error));
  }
  delayByHand = false;
  measuredBefore = null;
  setDelay(Math.round((player.outputDelay + mic.delay) * 200) * 5);
  micChanged(mic.processed
    ? "Браузер обрабатывает звук микрофона как для звонка, поэтому линия может пропадать."
    : "Наушники не обязательны: музыка вычитается из микрофона. Первые секунды программа привыкает к комнате.");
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
  // Прослушивание поверх песни попало бы в микрофон.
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
player.onInterrupted = () => { showPlay(); $("credit").textContent = "Браузер прервал звук. Нажмите «Играть» ещё раз."; };

async function toggle(): Promise<void> {
  log("click", () => player.snapshot());
  $("credit").textContent = song?.credit ?? "";
  // Надпись меняем сразу: в закрытом другим окном Safari кадры не рисуются.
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
  $("credit").textContent = message(error);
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

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function fail(error: unknown): void {
  $("title").textContent = `Не удалось открыть песню: ${message(error)}`;
  playButton.textContent = "Играть";
}
const catalog = new Catalog($<HTMLInputElement>("search"), $("list"), $("found"));
/** Песню открыли из подбора под голос: в какой тональности и за кого петь. */
let wish: { slug: string; key: number; voice: number } | null = null;
const refresh = () => catalog.refresh().catch((error) => catalog.fail(error));
// До входа показывать нечего: песни, проверка голоса и раздел админа принадлежат человеку.
const me = await signIn($).catch((error) => { $("fatal").textContent = message(error); throw error; });
showAccount($, me);
const voicePage = new VoicePage($, player, () => catalog.songs, (chosen) => { wish = chosen; }, me.voices);
const adminPage = me.role === "admin" ? new AdminPage($, me, refresh) : null;
catalog.onChange = () => { voicePage.songsChanged(); adminPage?.showSongs(catalog.songs); };

/** Показывает то, что в адресе: #slug - песня, пусто - каталог. */
function route(): void {
  const chosen = location.hash.slice(1);
  const testing = chosen === "/voice", managing = chosen === "/admin" && adminPage !== null, service = chosen.startsWith("/");
  // Чужой или устаревший служебный адрес ведёт в каталог.
  if ((service && !testing && !managing) || chosen.startsWith("invite=")) return location.replace("#");
  $("catalog").hidden = chosen !== "";
  $("admin").hidden = !managing;
  $("voice").hidden = !testing;
  $("page").hidden = chosen === "" || service;
  voicePage.leave();
  if (chosen && !service) return void open(chosen);
  wish = null;
  // Из каталога петь нечего: микрофон не должен оставаться включённым.
  if (mic.state !== "off") void toggleMic();
  clear();
  document.title = testing ? "Ваш голос" : managing ? "Песни и люди" : "Караоке";
  if (testing) voicePage.enter(); else if (managing) adminPage!.enter(catalog.songs); else $("search").focus();
}
addEventListener("hashchange", route);
route();
requestAnimationFrame(loop);

void refresh();
// Каталог может на миг не ответить: спросим в следующий раз.
setInterval(() => void refresh(), 10_000);
