import FFT from "fft.js";

/** Длина блока в отсчётах: столько же собирает capture.worklet.js. */
export const BLOCK = 512;
/** Сколько прошлого музыки помним: задержка динамиков и микрофона плюс отзвук комнаты, секунды. */
const MEMORY_SECONDS = 0.4;
/** Как быстро модель комнаты забывает старое: ближе к 1 - стабильнее, дальше - быстрее привыкает к новому. */
const FORGET = 0.9995;
const NEAR_SMOOTHING = 0.8;
/** Помогает ли вычитание, судим примерно по последним трём секундам музыки. */
const BENEFIT_SMOOTHING = 0.996;
/** Быстрая проверка, около 0,1 с: в комнате что-то резко поменялось, и вычитание стало добавлять звук. */
const HARM_SMOOTHING = 0.9;
/** Тише этого музыка не играет. */
const MUSIC_POWER = 1e-8;
const SIZE = BLOCK * 2, BINS = BLOCK + 1;

/**
 * Вычитает из микрофона музыку, которую играет сама страница.
 *
 * Адаптивный фильтр Калмана по частотам (Enzner, Vary, 2006), разбитый на блоки: он сам узнаёт, как музыка
 * доходит от динамиков до микрофона, и продолжает учиться, пока человек поёт поверх неё.
 */
export class EchoCanceller {
  private readonly fft = new FFT(SIZE);
  private readonly parts: number;
  /** Спектры последних блоков музыки по кругу, модель комнаты и её неуверенность. */
  private readonly music: Float64Array[];
  private readonly room: Float64Array[];
  private readonly doubt: Float64Array[];
  private readonly near = new Float64Array(BINS);
  private readonly history = new Float64Array(SIZE);
  private head = 0;
  private turn = 0;
  /** Средняя мощность микрофона до и после вычитания. */
  private before = 0;
  private after = 0;
  private lateBefore = 0;
  private lateAfter = 0;
  /** Доля очищенного звука на выходе: меняется плавно, без щелчка. */
  private wet = 0;
  private readonly error = new Float64Array(BINS * 2);
  private readonly total = new Float64Array(BINS);
  private readonly time = new Float64Array(SIZE);
  private readonly spectrum = new Float64Array(SIZE * 2);
  private readonly wave = new Float64Array(SIZE * 2);

  constructor(sampleRate: number) {
    this.parts = Math.ceil((MEMORY_SECONDS * sampleRate) / BLOCK);
    const make = (length: number, value = 0) => Array.from({ length: this.parts }, () => new Float64Array(length).fill(value));
    this.music = make(BINS * 2);
    this.room = make(BINS * 2);
    this.doubt = make(BINS, 1);
  }

  /** На сколько децибел тише стал микрофон без музыки за последние секунды; около нуля - вычитать нечего. */
  get benefit(): number {
    return 10 * Math.log10((this.before + 1e-12) / (this.after + 1e-12));
  }

  /** mic и music - один и тот же отрезок времени; возвращает микрофон без музыки.
      leaks - слышно ли музыку в микрофоне по независимому замеру; null - ещё неизвестно. */
  process(mic: Float32Array, music: Float32Array, leaks: boolean | null): Float32Array {
    const { parts, near, error, total } = this;
    this.history.copyWithin(0, BLOCK);
    this.history.set(music, BLOCK);
    this.head = (this.head + parts - 1) % parts;
    this.forward(this.history, this.music[this.head]!);

    const sum = this.spectrum.fill(0);
    for (let p = 0; p < parts; p++) {
      const x = this.music[(this.head + p) % parts]!, w = this.room[p]!;
      for (let i = 0; i < BINS * 2; i += 2) {
        sum[i]! += x[i]! * w[i]! - x[i + 1]! * w[i + 1]!;
        sum[i + 1]! += x[i]! * w[i + 1]! + x[i + 1]! * w[i]!;
      }
    }
    this.inverse(sum);
    const voice = new Float32Array(BLOCK);
    this.time.fill(0);
    for (let i = 0; i < BLOCK; i++) {
      voice[i] = mic[i]! - this.wave[(BLOCK + i) * 2]!;
      this.time[BLOCK + i] = voice[i]!;
    }

    this.forward(this.time, error);
    total.fill(0);
    for (let p = 0; p < parts; p++) {
      const x = this.music[(this.head + p) % parts]!, d = this.doubt[p]!;
      for (let k = 0; k < BINS; k++) total[k]! += (x[2 * k]! ** 2 + x[2 * k + 1]! ** 2) * d[k]!;
    }
    for (let k = 0; k < BINS; k++) {
      near[k] = NEAR_SMOOTHING * near[k]! + (1 - NEAR_SMOOTHING) * (error[2 * k]! ** 2 + error[2 * k + 1]! ** 2);
      total[k] = 1 / (total[k]! + 2 * near[k]! + 1e-9);
    }
    for (let p = 0; p < parts; p++) {
      const x = this.music[(this.head + p) % parts]!, w = this.room[p]!, d = this.doubt[p]!;
      for (let k = 0; k < BINS; k++) {
        const a = 2 * k, b = a + 1, gain = d[k]! * total[k]!;
        w[a]! += gain * (x[a]! * error[a]! + x[b]! * error[b]!);
        w[b]! += gain * (x[a]! * error[b]! - x[b]! * error[a]!);
        const power = x[a]! ** 2 + x[b]! ** 2;
        d[k] = FORGET ** 2 * (1 - 0.5 * gain * power) * d[k]! + (1 - FORGET ** 2) * (w[a]! ** 2 + w[b]! ** 2);
      }
    }
    // Каждая часть модели отвечает только за свой отрезок времени; по одной за блок, чтобы не тратить счёт.
    for (let n = 0; n < 4; n++) {
      this.constrain(this.room[this.turn]!);
      this.turn = (this.turn + 1) % parts;
    }
    if (power(music) > MUSIC_POWER) {
      const before = power(mic), after = power(voice);
      this.before = BENEFIT_SMOOTHING * this.before + before;
      this.after = BENEFIT_SMOOTHING * this.after + after;
      this.lateBefore = HARM_SMOOTHING * this.lateBefore + before;
      this.lateAfter = HARM_SMOOTHING * this.lateAfter + after;
    }
    // Стало тише - ещё не доказательство: фильтр умеет вычесть и сам голос, если он поёт в унисон с музыкой.
    // Поэтому, когда замер говорит, что музыки в микрофоне нет (наушники), отдаём звук как есть.
    const useful = leaks !== false && this.after < this.before && this.lateAfter < 1.1 * this.lateBefore;
    const from = this.wet, to = (this.wet = useful ? 1 : 0);
    if (from + to < 2) for (let i = 0; i < BLOCK; i++) {
      const share = from + ((to - from) * (i + 1)) / BLOCK;
      voice[i] = share * voice[i]! + (1 - share) * mic[i]!;
    }
    return voice;
  }

  private constrain(part: Float64Array): void {
    this.spectrum.fill(0);
    this.spectrum.set(part);
    this.inverse(this.spectrum);
    for (let i = 0; i < SIZE; i++) this.time[i] = i < BLOCK ? this.wave[i * 2]! : 0;
    this.forward(this.time, part);
  }

  private forward(time: Float64Array, out: Float64Array): void {
    this.fft.realTransform(this.wave, time);
    out.set(this.wave.subarray(0, BINS * 2));
  }

  private inverse(half: Float64Array): void {
    this.fft.completeSpectrum(half);
    this.fft.inverseTransform(this.wave, half);
  }
}

const power = (block: Float32Array) => block.reduce((sum, v) => sum + v * v, 0) / block.length;
