// Поём голосом самого певца с известной задержкой: линия должна лечь на ноты.
// node tests/mic.mjs [webkit|chromium]   (нужен npm run dev -- --port 5178)
import * as playwright from "playwright";
import { fakeMic } from "./fake-mic.mjs";
import { DUET, catalogReady, openSong } from "./open-song.mjs";

const DELAY = 180, engine = process.argv[2] ?? "webkit";
const browser = await playwright[engine].launch();
const results = [];
const check = (name, ok, details) => { results.push(ok); console.log(ok ? "ОК " : "НЕТ", name, JSON.stringify(details)); };

async function open() {
  const page = await browser.newPage({ viewport: { width: 1400, height: 700 } });
  page.on("pageerror", (e) => console.log("ошибка страницы:", e.message));
  await page.addInitScript(fakeMic, DELAY);
  await page.goto(process.env.PAGE ?? "http://localhost:5178/");
  // Песня всегда одна и та же, какие бы ни стояли в каталоге первыми.
  await catalogReady(page);
  await openSong(page, "code-monkey");
  await page.waitForFunction(() => title.textContent === "Code Monkey" && !document.getElementById("play").disabled);
  return page;
}
const state = (page) => page.evaluate(() => ({ score: parseInt(score.textContent.match(/\d+/)?.[0] ?? 0), hint: hint.textContent, mic: mic.textContent, off: mic.disabled,
  vocals: vocals.value, live: window.streams.filter((s) => s.getTracks().some((t) => t.readyState === "live")).length }));
const scoreAt = async (page, ms) => {
  await page.evaluate((ms) => { const d = document.getElementById("delay"); d.value = ms; d.dispatchEvent(new Event("input")); }, ms);
  await page.waitForTimeout(600);
  return (await state(page)).score;
};

async function singing() {
  const page = await open();
  await page.evaluate(() => { window.denyMic = true; });
  await page.click("#mic", { delay: 100 });
  await page.waitForTimeout(200);
  let s = await state(page);
  check("отказ в доступе объяснён", /Нет доступа/.test(s.hint) && s.mic === "Петь", s);
  await page.evaluate(() => { window.denyMic = false; });
  await page.click("#mic", { delay: 100 });
  await page.waitForFunction(() => mic.textContent === "Не петь");
  s = await state(page);
  check("микрофон включился, голос певца убран", s.vocals === "0" && s.live === 1, s);
  await page.click("#play", { delay: 100 });
  await page.waitForTimeout(8000);
  await page.screenshot({ path: process.env.SHOT ?? "/dev/null", type: "png" });
  await page.click("#play", { delay: 100 });
  await page.waitForTimeout(500);
  // Песня стоит, поэтому все сдвиги сравниваются на одном и том же пении.
  const scores = {};
  for (const ms of [DELAY, 210, 240, 270, 600]) scores[ms] = await scoreAt(page, ms);
  const best = Math.max(...Object.values(scores));
  check("свой голос попадает в ноты", best >= 90, scores);
  check("неверный сдвиг портит оценку", scores[600] < best - 15, scores[600]);
  await page.click("#mic", { delay: 100 });
  s = await state(page);
  check("голос певца вернулся, микрофон отпущен", s.vocals === "1" && s.mic === "Петь" && s.live === 0, s);
}

/** Микрофон включили посреди песни: музыка не должна замолчать. */
async function midway() {
  const page = await open(), loud = () => page.evaluate(() => window.loudness());
  await page.click("#play", { delay: 100 });
  await page.waitForTimeout(4000);
  const before = await loud();
  await page.click("#mic", { delay: 100 });
  await page.waitForFunction(() => mic.textContent === "Не петь");
  await page.waitForTimeout(2500);
  const singing = await loud();
  await page.click("#mic", { delay: 100 });
  await page.waitForTimeout(2500);
  const after = await loud();
  check("музыка играет до, во время и после пения", [before, singing, after].every(([left, right]) => left > 20 && right > 20), { before, singing, after });
  check("во время пения моно, потом снова стерео", before[2] > 3 && singing[2] === 0 && after[2] > 3, { before, singing, after });
}

/** Без наушников: микрофон слышит и голос, и музыку вровень с ним. */
async function speakers() {
  const page = await open();
  await page.evaluate(() => { window.speakers = true; });
  await page.click("#mic", { delay: 100 });
  await page.waitForFunction(() => mic.textContent === "Не петь");
  await page.evaluate(() => { document.getElementById("vocals").value = 0; });
  await page.click("#play", { delay: 100 });
  await page.waitForTimeout(14000);
  await page.click("#play", { delay: 100 });
  await page.waitForTimeout(600);
  const s = await state(page), measured = await page.evaluate(() => Number(document.getElementById("delay").value));
  check("без наушников музыка не мешает", s.score >= 80, s.score);
  check("сдвиг голоса измерен сам", measured >= DELAY + 10 && measured <= DELAY + 60, measured);
  // Выключили и включили вычитание: измеряем заново, а не по старой памяти.
  await page.click("#cancel", { delay: 100 });
  await page.click("#cancel", { delay: 100 });
  await page.click("#play", { delay: 100 });
  await page.waitForTimeout(6000);
  await page.click("#play", { delay: 100 });
  const again = await page.evaluate(() => Number(document.getElementById("delay").value));
  check("после выключателя сдвиг тот же", Math.abs(again - measured) <= 10, [measured, again]);
  check("вычитание можно выключить", await page.evaluate(() => !document.getElementById("cancel-label").hidden && document.getElementById("cancel").checked), true);
  const scores = {};
  for (const ms of [measured - 60, measured, measured + 60]) scores[ms] = await scoreAt(page, ms);
  check("измеренный сдвиг лучше соседних", scores[measured] >= Math.max(...Object.values(scores)), scores);
}

async function races() {
  const page = await open();
  await page.evaluate(() => { window.holdMic = true; });
  await page.click("#mic", { delay: 100 });
  await openSong(page, DUET);
  await page.waitForFunction(() => !document.getElementById("play").disabled);
  await page.click("#mic", { delay: 100 });
  await page.click("#mic", { delay: 100 });
  await page.waitForTimeout(200);
  await page.evaluate(() => { window.asks[1](); });
  await page.waitForFunction(() => mic.textContent === "Не петь");
  await page.evaluate(() => { window.asks[0](); });
  await page.waitForTimeout(300);
  let s = await state(page);
  check("запоздалое разрешение не держит микрофон", s.live === 1 && s.mic === "Не петь", s);
  await page.route("**/code-monkey/song.json", (route) => route.fulfill({ body: "не json" }));
  await openSong(page, "code-monkey");
  await page.waitForFunction(() => title.textContent.startsWith("Не удалось"));
  s = await state(page);
  check("песня не открылась, но микрофон можно выключить", !s.off && s.mic === "Не петь", s);
  await page.click("#mic", { delay: 100 });
  s = await state(page);
  check("микрофон выключен, громкость вернулась", s.live === 0 && s.vocals === "1" && s.mic === "Петь", s);
}

async function cancel() {
  const page = await open();
  // Разрешение выдано, но модуль захвата завис.
  await page.evaluate(() => { AudioWorklet.prototype.addModule = () => new Promise(() => {}); });
  await page.click("#mic", { delay: 100 });
  await page.waitForFunction(() => window.streams.length === 1);
  const before = await state(page);
  await page.click("#mic", { delay: 100 });
  const s = await state(page);
  check("отмена сразу отпускает микрофон", before.live === 1 && before.mic === "Отмена" && s.live === 0 && s.mic === "Петь", s);
}

async function rules() {
  const page = await open();
  const r = await page.evaluate(async () => {
    const { Take } = await import("/src/take.ts");
    const { PitchTracker } = await import("/src/pitch.ts");
    const line = Array.from({ length: 1000 }, (_, i) => 57 + (i % 200 < 100 ? 0 : 3));
    const voice = (pitch) => ({ name: "", notes: [], sure: pitch.map(() => 1), pitch });
    const song = { frame: 0.016, firstFrame: 0, voices: [voice(line), voice(line.map((m) => m + 12))] };
    const D = 0.24, percent = (t) => (t.score() === null ? null : Math.round(t.score() * 100));
    // clock - часы AudioContext в миг запуска: они идут вперёд, даже когда песню отматывают назад.
    const sing = (up, from = 0, to = 16, take = new Take(song, 0), clock = 0) => {
      take.setDelay(D);
      take.start(from, clock);
      for (let t = from; t < to + D; t += 0.008) {
        const frame = Math.round((t - D) / 0.016);
        take.add({ time: clock + t - from, midi: line[frame] === undefined ? null : line[frame] + up });
      }
      take.finish(to, clock + to - from);
      return take;
    };
    const times = (points) => points.filter(Boolean).map((p) => p.time);
    const sorted = (list) => list.every((t, i) => !i || t > list[i - 1]);

    const switched = sing(0);
    switched.follow(1);
    const rewound = sing(0);
    sing(0, 5, 10, rewound, 100);
    const seam = times(rewound.between(4.9, 5.1));
    // Песню остановили на 10-й секунде, последние слова ещё в пути.
    const tail = new Take(song, 0);
    tail.setDelay(D);
    tail.start(0, 0);
    for (let t = 0; t < 10.5; t += 0.008) { if (t >= 10 && t < 10.008) tail.finish(10, 10); tail.add({ time: t, midi: 57 }); }
    // То же, но песню сразу перемотали на 12-ю секунду; потом пауза на минуту с включённым микрофоном.
    const hop = new Take(song, 0);
    hop.setDelay(D);
    hop.start(0, 0);
    for (let t = 0; t < 5; t += 0.008) hop.add({ time: t, midi: 57 });
    hop.finish(5, 5);
    hop.start(12, 5.03);
    for (let t = 5; t < 7; t += 0.008) hop.add({ time: t, midi: 57 });
    const hopped = [times(hop.between(4, 6)).at(-1), times(hop.between(11, 15))[0]].map((t) => +t.toFixed(2));
    hop.finish(13.9, 7);
    const folded = hop.fold(57);
    for (let t = 8.5; t < 68; t += 0.008) hop.add({ time: t, midi: 45 });
    const idle = hop.fold(57) === folded;
    const late = new Take(song, 0);
    late.start(0, 0);
    for (let t = 0; t < 16; t += 0.008) late.add({ time: t, midi: (line[Math.round((t - D) / 0.016)] ?? 57) - 12 });
    late.setDelay(D);
    // Переход на октаву вверх без ошибок.
    const leap = { frame: 0.016, firstFrame: 0, voices: [voice(Array.from({ length: 600 }, (_, i) => (i < 300 ? 60 : 72)))] };
    const jumper = new Take(leap, 0);
    jumper.start(0, 0);
    for (let i = 0; i < 600; i++) jumper.add({ time: i * 0.016, midi: i < 300 ? 60 : 72 });

    const rate = 48000, tracker = new PitchTracker(rate), stamps = [];
    let phase = 0;
    for (let i = 0; i < rate * 1.5; i += 384) {
      const block = Float32Array.from({ length: 384 }, (_, k) => {
        const t = (i + k) / rate;
        phase += (2 * Math.PI * (t < 0.5 || t > 1 ? 220 : 100)) / rate;
        return Math.sin(phase) * 0.3;
      });
      const point = tracker.push(block, i);
      if (point) stamps.push(point.time);
    }
    const long = { frame: 0.016, firstFrame: 0, voices: [voice(Array.from({ length: 26500 }, (_, i) => 57 + ((i >> 6) % 5)))] };
    const big = new Take(long, 0);
    big.start(0, 0);
    for (let i = 0; i < 52500; i++) big.add({ time: i * 0.008, midi: 45 + (((i / 2) >> 6) % 5) });
    let t0 = performance.now();
    big.setDelay(0.1);
    big.score();
    const slider = performance.now() - t0;
    t0 = performance.now();
    for (let i = 0; i < 1000; i++) big.score();
    return {
      вровень: percent(sing(0)), октавой_ниже: percent(sing(-12)), двумя_ниже: percent(sing(-24)), мимо_на_4: percent(sing(4)),
      другой_певец: percent(switched), сдвиг_потом: percent(late), шов: seam.length, шов_по_порядку: sorted(times(rewound.between(0, 16))),
      конец: +times(tail.between(9, 11)).at(-1).toFixed(2), скачок_мимо: jumper.between(0, 10).filter((p) => p && Math.abs(p.off) > 1).length,
      хвост_при_перемотке: hopped, пауза_не_копит: idle, метки_растут: sorted(stamps), ползунок_мс: Math.round(slider), тысяча_оценок_мс: Math.round(performance.now() - t0),
    };
  });
  check("октава прощается", [r.вровень, r.октавой_ниже, r.двумя_ниже, r.другой_певец, r.сдвиг_потом].every((x) => x >= 97), r);
  check("фальшь видна", r.мимо_на_4 <= 10, r.мимо_на_4);
  check("перемотка не путает точки", r.шов >= 23 && r.шов <= 27 && r.шов_по_порядку && r.метки_растут, [r.шов, r.шов_по_порядку, r.метки_растут]);
  check("последнее слово не теряется", r.конец >= 9.97 && r.конец <= 10, r.конец);
  check("хвост цел и при быстрой перемотке", r.хвост_при_перемотке[0] >= 4.97 && r.хвост_при_перемотке[0] <= 5 && r.хвост_при_перемотке[1] >= 12 && r.хвост_при_перемотке[1] < 12.05 && r.пауза_не_копит, [r.хвост_при_перемотке, r.пауза_не_копит]);
  check("чистый скачок на октаву не ошибка", r.скачок_мимо === 0, r.скачок_мимо);
  check("семь минут пения не тормозят", r.ползунок_мс < 150 && r.тысяча_оценок_мс < 50, [r.ползунок_мс, r.тысяча_оценок_мс]);
}

await Promise.all([singing(), speakers(), midway(), races(), cancel(), rules()]);
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);
