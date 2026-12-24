import { KeyError, KeyShift, SETTLE_SECONDS } from "./key";
import { log } from "./log";

const NO_SOUND = "Браузер не включил звук. Проверьте, что для этой страницы разрешён звук, и обновите её.";

/** Сколько раз пробуем вернуть прерванный звук. */
const RECOVERIES = 3;

/** Ждёт обещание не дольше ms, потом бросает понятную ошибку. */
async function within<T>(ms: number, promise: Promise<T>, text: string): Promise<T> {
  let timer = 0;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => { timer = window.setTimeout(() => reject(new Error(text)), ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Голос и музыка играют с одних часов AudioContext, поэтому не расходятся между собой. */
export class Player {
  /** Все окна разбора голоса подобраны под 48 кГц, даже если звуковая карта работает на 96. */
  readonly ctx = new AudioContext({ sampleRate: 48000 });
  /** Всё, что страница играет, с учётом громкостей: это же вычитается из микрофона. */
  readonly output: GainNode;
  private readonly stereo: GainNode;
  private readonly mono: GainNode;
  private readonly gains: [GainNode, GainNode];
  private buffers: AudioBuffer[] = [];
  private sources: AudioBufferSourceNode[] = [];
  private startedAt = 0;
  private offset = 0;
  /** Растёт при каждом play/pause: по нему старт, ждавший resume(), узнаёт, что его отменили. */
  private command = 0;
  private loading = 0;
  /** Команда, для которой сейчас возвращаем звук; 0 - ни для какой. */
  private recovering = 0;
  private shift: KeyShift | null = null;
  /** На сколько полутонов сдвинута песня; меняется, пока она стоит, и действует со следующего запуска. */
  key = 0;
  /** Чего хочет пользователь; звук может появиться чуть позже. */
  playing = false;
  /** Песня пошла с места from в миг startedAt по часам AudioContext. */
  onStart: (from: number, startedAt: number) => void = () => {};
  /** Песня замолчала на месте at в миг stoppedAt по часам AudioContext. */
  onStop: (at: number, stoppedAt: number) => void = () => {};

  /** Сдвиг высоты сломался посреди песни. */
  onKeyBroken: () => void = () => {};

  /** Звук прервал браузер или система, а не человек. */
  onInterrupted: () => void = () => {};

  constructor() {
    this.gains = [this.ctx.createGain(), this.ctx.createGain()];
    this.output = this.ctx.createGain();
    this.stereo = this.ctx.createGain();
    this.output.connect(this.stereo).connect(this.ctx.destination);
    // Стерео и моно готовы заранее, меняется только громкость: если сменить число каналов во время игры,
    // Safari навсегда глушит узел, без ошибки.
    const downmix = this.ctx.createGain();
    downmix.channelCount = 1;
    downmix.channelCountMode = "explicit";
    this.mono = this.ctx.createGain();
    this.mono.gain.value = 0;
    this.output.connect(downmix).connect(this.mono).connect(this.ctx.destination);
    for (const gain of this.gains) gain.connect(this.output);
    this.ctx.addEventListener("statechange", () => {
      log("state", () => this.snapshot());
      if (this.sources.length && this.ctx.state !== "running") void this.recover();
    });
  }

  /** Возвращает false, если за время загрузки открыли другую песню. */
  async load(vocals: string, music: string): Promise<boolean> {
    const id = ++this.loading;
    this.pause();
    this.offset = 0;
    this.buffers = [];
    const buffers = await within(60_000, Promise.all(
      [vocals, music].map(async (url) => {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`${url}: ${response.status}`);
        return this.ctx.decodeAudioData(await response.arrayBuffer());
      }),
    ), "звук не загрузился за минуту, обновите страницу");
    if (id !== this.loading) return false;
    this.buffers = buffers;
    return true;
  }

  get duration(): number {
    return this.buffers[0]?.duration ?? 0;
  }

  /** Часы вывода есть не везде и могут сломаться: тогда работает запасной расчёт в heard. */
  private get stamp(): AudioTimestamp {
    try {
      return this.ctx.getOutputTimestamp?.() ?? {};
    } catch {
      return {};
    }
  }

  /** Момент AudioContext, который слышен прямо сейчас, а не только отправлен на вывод. */
  private get heard(): number {
    const { contextTime, performanceTime } = this.stamp;
    if (contextTime && performanceTime) {
      const heard = contextTime + (performance.now() - performanceTime) / 1000;
      // Сразу после запуска пара бывает устаревшей.
      if (heard <= this.ctx.currentTime && this.ctx.currentTime - heard < 1) return heard;
    }
    return this.ctx.currentTime - (this.ctx.baseLatency || 0) - (this.ctx.outputLatency || 0);
  }

  /** Миг, когда песня зазвучала или вот-вот зазвучит, по часам AudioContext; null - стоит или ещё готовится. */
  get since(): number | null {
    return this.sources.length ? this.startedAt : null;
  }

  get time(): number {
    if (!this.sources.length) return this.offset;
    return Math.min(this.duration, this.offset + Math.max(0, this.heard - this.startedAt));
  }

  /** Сколько звук идёт от программы до наушников, секунды. */
  get outputDelay(): number {
    return Math.max(0, this.ctx.currentTime - this.heard);
  }

  /** Safari и система прерывают звук сами (микрофон, звонок, сон). Часы при этом стоят, и песня может
      продолжиться с того же места. Не вышло - честная пауза: следующий клик должен быть «Играть». */
  private async recover(): Promise<void> {
    const id = this.command;
    // Прерывания приходят пачкой: на одну команду человека хватает одного восстановления.
    if (this.recovering === id) return;
    this.recovering = id;
    for (let attempt = 0; attempt < RECOVERIES; attempt++) {
      try {
        await within(1000, this.ctx.resume(), NO_SOUND);
      } catch (error) {
        log("not recovered", () => ({ error: String(error), attempt }));
      }
      // «running» ещё не значит, что звук пошёл: смотрим, идут ли часы.
      const before = this.ctx.currentTime;
      await new Promise((resolve) => setTimeout(resolve, 300));
      if (id !== this.command) return;
      if (this.ctx.state === "running" && this.ctx.currentTime > before) {
        this.recovering = 0;
        return;
      }
    }
    try {
      this.pause();
    } finally {
      this.onInterrupted();
    }
  }

  /** Состояние звука для журнала. */
  snapshot(): object {
    const { state, currentTime, sampleRate, baseLatency, outputLatency } = this.ctx;
    const { contextTime, performanceTime } = this.stamp;
    return { state, currentTime, sampleRate, baseLatency, outputLatency, contextTime, performanceTime, playing: this.playing, sources: this.sources.length, buffers: this.buffers.length, offset: this.offset };
  }

  /** В моно оба динамика играют одно и то же, и музыку можно точно вычесть из микрофона. */
  setMono(mono: boolean): void {
    this.stereo.gain.setTargetAtTime(mono ? 0 : 1, this.ctx.currentTime, 0.01);
    this.mono.gain.setTargetAtTime(mono ? 1 : 0, this.ctx.currentTime, 0.01);
  }

  setVolume(channel: 0 | 1, value: number): void {
    this.gains[channel].gain.setTargetAtTime(value, this.ctx.currentTime, 0.01);
  }

  async play(): Promise<void> {
    if (this.playing || !this.buffers.length) return;
    this.playing = true;
    const id = ++this.command;
    try {
      // Если звук недоступен, resume() может не завершиться никогда.
      log("play", () => this.snapshot());
      await within(3000, this.ctx.resume(), NO_SOUND);
      log("resumed", () => this.snapshot());
      if (id !== this.command) return;
      const shift = this.key ? await this.shifted(id) : null;
      if (id !== this.command) return;
      if (this.offset >= this.duration - 0.05) this.offset = 0;
      // Через сдвиг высоты звук идёт дольше: источник запускаем раньше, чтобы часы песни показывали слышимое.
      const start = this.ctx.currentTime + 0.03 + (shift ? SETTLE_SECONDS : 0);
      this.startedAt = start + (shift?.latency ?? 0);
      for (const [i, buffer] of this.buffers.entries()) {
        const source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(shift?.input(i) ?? this.gains[i]!);
        source.start(start, this.offset);
        this.sources.push(source);
      }
      shift?.open(this.startedAt);
      this.onStart(this.offset, this.startedAt);
      // resume() бывает успешным, а часы стоят: звука при этом нет.
      await new Promise((resolve) => setTimeout(resolve, 1000));
      log("second", () => ({ ...this.snapshot(), current: id === this.command }));
      if (id === this.command && this.ctx.currentTime <= this.startedAt) throw new Error(NO_SOUND);
    } catch (error) {
      log("failed", () => ({ ...this.snapshot(), error: String(error), current: id === this.command }));
      if (id !== this.command) return;
      this.pause();
      throw error;
    }
  }

  /** Узлы сдвига готовятся при первой надобности; сломались - в следующий раз делаем новые. */
  private async shifted(id: number): Promise<KeyShift | null> {
    try {
      const shift = this.shift ?? await this.prepare();
      if (id !== this.command) return null;
      try {
        await within(3000, shift.set(this.key), "модуль не отвечает");
      } catch (error) {
        // Узлы общие: если их уже взяла следующая команда, она сама решит, исправны ли они.
        if (id === this.command) this.drop(shift);
        throw error;
      }
      return shift;
    } catch (error) {
      log("key failed", () => ({ error: String(error) }));
      throw new KeyError();
    }
  }

  private async prepare(): Promise<KeyShift> {
    const creating = KeyShift.create(this.ctx, this.gains);
    let made: KeyShift;
    try {
      made = await within(10_000, creating, "модуль не загрузился");
    } catch (error) {
      // Узлы могут появиться и после срока: тогда они уже никому не нужны.
      creating.then((late) => late.dispose(), () => {});
      throw error;
    }
    // Пока готовили, то же самое успела другая команда.
    if (this.shift) {
      made.dispose();
      return this.shift;
    }
    made.onBroken(() => {
      if (!this.drop(made) || !this.key) return;
      this.pause();
      this.onKeyBroken();
    });
    return (this.shift = made);
  }

  /** Убирает сломанные узлы; false - это были старые узлы, и на песню они уже не влияют. */
  private drop(shift: KeyShift): boolean {
    shift.dispose();
    if (this.shift !== shift) return false;
    this.shift = null;
    return true;
  }

  pause(): void {
    this.command++;
    this.playing = false;
    const sources = this.sources;
    try {
      this.offset = this.time;
    } finally {
      this.sources = [];
      this.shift?.close();
      for (const source of sources) {
        source.stop();
        source.disconnect();
      }
      if (sources.length) this.onStop(this.offset, this.ctx.currentTime);
    }
  }

  /** resume - играть ли с нового места. Одной командой: следующая пауза её точно отменит. */
  async seek(time: number, resume = this.playing): Promise<void> {
    this.pause();
    this.offset = Math.max(0, Math.min(this.duration, time));
    if (resume) await this.play();
  }
}
