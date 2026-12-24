import { PitchDetector } from "pitchy";

const MIN_HZ = 65, MAX_HZ = 1100;
/** Насколько звук похож на ноту: ниже - шум, дыхание, шипящие. */
const MIN_CLARITY = 0.75;
/** Тише этого (около -56 дБ) - тишина в комнате. */
const MIN_LEVEL = 0.0015;
const SHORT = 1024, LONG = 2048;
/** Ниже этого в короткое окно помещается слишком мало периодов: верим длинному. */
const LOW_HZ = 150;
const JUMP_SEMITONES = 7;
/** Сколько времени помним последнюю ноту, чтобы отличить скачок на октаву от новой фразы. */
const MEMORY_SECONDS = 0.2;

export interface PitchPoint {
  /** Время середины короткого окна по часам, в которых пришли отсчёты, секунды.
      Длинное окно на 10 мс старше, но общая сетка важнее: время точек только растёт. */
  time: number;
  /** Высота в полутонах MIDI; null - голоса нет. */
  midi: number | null;
}

/** Точка вместе с громкостью того же короткого окна. */
export interface HeardPoint extends PitchPoint { level: number }

/** Высота одного голоса по потоку коротких блоков. */
export class PitchTracker {
  private readonly buffer = new Float32Array(LONG);
  private readonly short = PitchDetector.forFloat32Array(SHORT);
  private readonly long = PitchDetector.forFloat32Array(LONG);
  private readonly recent: HeardPoint[] = [];
  private last: { time: number; midi: number } | null = null;

  private readonly sampleRate: number;

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
  }

  /** Принимает следующий блок; отдаёт точку с опозданием на один блок: он нужен, чтобы убрать щелчки. */
  push(block: Float32Array, firstFrame: number): HeardPoint | null {
    this.buffer.copyWithin(0, block.length);
    this.buffer.set(block, LONG - block.length);
    const end = (firstFrame + block.length) / this.sampleRate;
    const level = loudness(this.buffer.subarray(LONG - SHORT)), midi = level < MIN_LEVEL ? null : this.detect(end);
    const time = end - SHORT / 2 / this.sampleRate;
    if (midi !== null) this.last = { time, midi };
    this.recent.push({ time, midi, level });
    if (this.recent.length < 3) return null;
    const [before, middle, after] = this.recent as [HeardPoint, HeardPoint, HeardPoint];
    this.recent.shift();
    return { time: middle.time, midi: smooth(before.midi, middle.midi, after.midi), level: middle.level };
  }

  private detect(end: number): number | null {
    const tail = this.buffer.subarray(LONG - SHORT);
    const quick = this.find(this.short, tail);
    const known = this.last && end - this.last.time < MEMORY_SECONDS ? this.last.midi : null;
    const suspicious = quick === null || quick < toMidi(LOW_HZ) || (known !== null && Math.abs(quick - known) > JUMP_SEMITONES);
    if (!suspicious) return quick;
    const careful = this.find(this.long, this.buffer);
    if (careful === null) return quick;
    return quick === null || known === null || Math.abs(careful - known) <= Math.abs(quick - known) ? careful : quick;
  }

  private find(detector: PitchDetector<Float32Array>, samples: Float32Array): number | null {
    const [hz, clarity] = detector.findPitch(samples, this.sampleRate);
    return clarity >= MIN_CLARITY && hz >= MIN_HZ && hz <= MAX_HZ ? toMidi(hz) : null;
  }
}

function loudness(samples: Float32Array): number {
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  return Math.sqrt(energy / samples.length);
}

const toMidi = (hz: number) => 69 + 12 * Math.log2(hz / 440);

/** Медиана трёх соседних точек; одиночная точка среди тишины - щелчок. */
function smooth(before: number | null, middle: number | null, after: number | null): number | null {
  if (middle === null || (before === null && after === null)) return null;
  if (before === null || after === null) return middle;
  return Math.max(Math.min(before, middle), Math.min(Math.max(before, middle), after));
}
