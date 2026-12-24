import FFT from "fft.js";

/** Окно сравнения не короче этого, новое каждые полокна: иначе опережение путается с задержкой. */
const WINDOW_SECONDS = 0.65;
/** Быстрее 5 мс звук из динамиков в программу не возвращается, там бывает только ложный пик.
    Дольше половины окна мерить нельзя: там сидят отрицательные сдвиги. */
const MIN_DELAY_SECONDS = 0.005, MAX_DELAY_SECONDS = 0.3;
/** Доля прошлого в накопленном сравнении: помним около двух секунд музыки, чтобы заметить смену устройства. */
const KEEP = 0.8;
/** Частота участвует, если музыка на ней не тише самой громкой больше чем на 50 дБ. */
const AUDIBLE = 1e-5;
/** Тише этого музыка не играет. */
const MUSIC_POWER = 1e-8;
/** Настоящий путь даёт один пик высотой 0,3-0,75, намного выше любого другого. Без музыки в микрофоне
    самый высокий пик не больше 0,04 и почти равен второму (замеры в tests/echo.mjs и tests/mic.mjs). */
const MIN_HEIGHT = 0.08, OVER_SECOND = 2.5;
/** Второй пик ищем дальше этого от первого: рядом лежит сам первый. */
const PEAK_SECONDS = 0.002;
/** Столько окон музыки подряд без подтверждения помним прежний сдвиг: в тихих местах мерить нечего. */
const TRUST_WINDOWS = 5;
/** После стольких окон музыки уже можно судить, есть ли она в микрофоне. */
const FIRST_WINDOWS = 4;

/** Измеряет, через сколько секунд музыка из динамиков возвращается в микрофон (взаимная корреляция GCC-PHAT). */
export class DelayMeter {
  private readonly fft: FFT;
  private readonly mic: Float64Array;
  private readonly music: Float64Array;
  private filled = 0;
  private readonly micSpectrum: Float64Array;
  private readonly musicSpectrum: Float64Array;
  /** Накопленное сравнение по частотам. */
  private readonly cross: Float64Array;
  private readonly sampleRate: number;
  private readonly size: number;
  private readonly hop: number;
  /** Последнее измерение, секунды; null - музыки в микрофоне не слышно. */
  delay: number | null = null;
  /** Последнее окно без проверок, для журнала: где пик, какой он высоты и во сколько раз выше второго. */
  latest = { at: 0, height: 0, over: 0 };
  private windows = 0;
  /** Сколько частот накоплено в cross, с тем же забыванием. */
  private weight = 0;
  private unconfirmed = 0;
  private readonly even: Float64Array;

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.size = 2 ** Math.ceil(Math.log2(WINDOW_SECONDS * sampleRate));
    this.hop = this.size / 2;
    this.fft = new FFT(this.size);
    this.mic = new Float64Array(this.size);
    this.music = new Float64Array(this.size);
    this.micSpectrum = new Float64Array(this.size * 2);
    this.musicSpectrum = new Float64Array(this.size * 2);
    this.cross = new Float64Array(this.size + 2);
    this.even = new Float64Array(this.size * 2);
  }

  /** Слышно ли музыку в микрофоне; null - ещё рано судить. */
  get leaks(): boolean | null {
    return this.delay !== null ? true : this.windows < FIRST_WINDOWS ? null : false;
  }

  push(mic: Float32Array, music: Float32Array): void {
    this.mic.set(mic, this.hop + this.filled);
    this.music.set(music, this.hop + this.filled);
    this.filled += mic.length;
    if (this.filled < this.hop) return;
    this.filled = 0;
    if (this.music.reduce((sum, v) => sum + v * v, 0) / this.size > MUSIC_POWER) this.measure();
    this.mic.copyWithin(0, this.hop);
    this.music.copyWithin(0, this.hop);
  }

  private measure(): void {
    const { micSpectrum: m, musicSpectrum: x, cross, even } = this;
    this.fft.realTransform(m, this.mic);
    this.fft.realTransform(x, this.music);
    even.fill(0);
    let loudest = 0;
    for (let k = 0; k <= this.hop; k++) loudest = Math.max(loudest, x[2 * k]! ** 2 + x[2 * k + 1]! ** 2);
    const floor = AUDIBLE * loudest;
    this.weight *= KEEP;
    for (let k = 0; k <= this.hop; k++) {
      const a = 2 * k, b = a + 1;
      cross[a]! *= KEEP;
      cross[b]! *= KEEP;
      // Частоты, где музыка молчит, дают только шум.
      if (x[a]! ** 2 + x[b]! ** 2 > floor) {
        // От каждого окна берём только фазу: громкое прошлое не должно перевешивать тихое настоящее.
        const re = m[a]! * x[a]! + m[b]! * x[b]!, im = m[b]! * x[a]! - m[a]! * x[b]!, size = Math.hypot(re, im) + 1e-12;
        cross[a]! += re / size;
        cross[b]! += im / size;
        this.weight++;
      }
      even[a] = cross[a]!;
      even[b] = cross[b]!;
    }
    this.fft.completeSpectrum(even);
    this.fft.inverseTransform(m, even);
    const first = Math.round(MIN_DELAY_SECONDS * this.sampleRate), last = Math.min(this.hop, Math.round(MAX_DELAY_SECONDS * this.sampleRate));
    // 1 - микрофон точно повторяет музыку на всех её частотах.
    const scale = this.size / (2 * this.weight + 1e-9), height = (i: number) => scale * Math.abs(m[2 * i]!);
    let peak = first, second = 0;
    for (let i = first; i < last; i++) if (height(i) > height(peak)) peak = i;
    const near = PEAK_SECONDS * this.sampleRate;
    for (let i = first; i < last; i++) if (Math.abs(i - peak) > near) second = Math.max(second, height(i));
    this.windows++;
    this.latest = { at: peak / this.sampleRate, height: height(peak), over: height(peak) / (second + 1e-9) };
    if (this.latest.height > MIN_HEIGHT && this.latest.over > OVER_SECOND) {
      this.delay = this.latest.at;
      this.unconfirmed = 0;
    } else if (++this.unconfirmed > TRUST_WINDOWS) this.delay = null;
  }
}
