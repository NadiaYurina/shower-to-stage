import workletUrl from "./capture.worklet.js?url&no-inline";
import { DelayMeter } from "./delay";
import { EchoCanceller } from "./echo";
import { PitchTracker, type HeardPoint } from "./pitch";
import type { SoundBlock } from "./recorder";

const REASONS: Record<string, string> = {
  NotAllowedError: "Нет доступа к микрофону. Разрешите его для этой страницы в настройках браузера.",
  NotFoundError: "Микрофон не найден. Подключите его и попробуйте ещё раз.",
  NotReadableError: "Микрофон занят другой программой.",
};

const release = (stream: MediaStream) => { for (const track of stream.getTracks()) track.stop(); };

/** Микрофон на часах того же AudioContext, что и песня. */
export class Mic {
  state: "off" | "pending" | "on" = "off";
  private stream: MediaStream | null = null;
  private nodes: AudioNode[] = [];
  private meter: DelayMeter | null = null;
  private canceller: EchoCanceller | null = null;
  private level = 0;
  private nextFrame = 0;
  private cancelMusic = true;
  private tracker: PitchTracker | null = null;
  /** Растёт при каждом start и stop: по нему запоздалое разрешение узнаёт, что оно уже не нужно. */
  private request = 0;

  /** Каждый услышанный блок: голос уже без музыки и то, что в этот миг играла страница. */
  onSound: (block: SoundBlock) => void = () => {};

  private readonly ctx: AudioContext;
  private readonly music: AudioNode;
  private readonly onPitch: (point: HeardPoint) => void;
  private readonly onEnd: () => void;

  /** music - то, что играет страница: её вычитаем из микрофона. onEnd зовётся, если микрофон отключился сам. */
  constructor(ctx: AudioContext, music: AudioNode, onPitch: (point: HeardPoint) => void, onEnd: () => void) {
    this.ctx = ctx;
    this.music = music;
    this.onPitch = onPitch;
    this.onEnd = onEnd;
  }

  /** Сколько звук идёт от микрофона до нас; браузер знает это не всегда. */
  get delay(): number {
    const settings = this.stream?.getAudioTracks()[0]?.getSettings() as { latency?: number } | undefined;
    return settings?.latency || 0.01;
  }

  /** Измеренный путь от программы через динамики обратно в программу; null - музыки в микрофоне не слышно. */
  get measuredDelay(): number | null {
    return this.cancelMusic ? this.meter?.delay ?? null : null;
  }

  /** Как идёт вычитание музыки, для журнала. */
  snapshot(): object {
    const settings = this.stream?.getAudioTracks()[0]?.getSettings();
    return { level: this.level, benefit: this.canceller?.benefit, delay: this.meter?.delay, ...this.meter?.latest, cancel: this.cancelMusic, processed: this.processed, rate: settings?.sampleRate };
  }

  /** Обработка для звонков портит пение; true, если браузер её не отключил. */
  get processed(): boolean {
    const settings = this.stream?.getAudioTracks()[0]?.getSettings();
    return Boolean(settings?.echoCancellation || settings?.noiseSuppression);
  }

  /** Возвращает false, если за время ожидания микрофон успели выключить. */
  async start(): Promise<boolean> {
    if (this.state !== "off") return false;
    if (!navigator.mediaDevices) throw new Error("Браузер даёт микрофон только страницам с https или localhost.");
    const request = ++this.request;
    this.state = "pending";
    let stream: MediaStream | null = null;
    try {
      // Песню может остановить отказ в звуке, но об этом скажет кнопка «Играть».
      this.ctx.resume().catch(() => {});
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      });
      if (request !== this.request) {
        release(stream);
        return false;
      }
      // С этого мига микрофон включён, и stop() обязан его видеть, даже если модуль ещё грузится.
      this.stream = stream;
      await this.ctx.audioWorklet.addModule(workletUrl);
      if (request !== this.request) return false;
      this.connect(stream, request);
      this.state = "on";
      return true;
    } catch (error) {
      if (stream) release(stream);
      if (request !== this.request) return false;
      this.stop();
      throw new Error(REASONS[(error as Error).name] ?? `Микрофон не включился: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private connect(stream: MediaStream, request: number): void {
    const track = stream.getAudioTracks()[0];
    if (track?.readyState !== "live") throw new Error("он отключился");
    const source = this.ctx.createMediaStreamSource(stream);
    const capture = new AudioWorkletNode(this.ctx, "capture", { numberOfInputs: 2, channelCount: 2, channelCountMode: "explicit" });
    // Без пути к выходу браузер может не запускать узел; громкость ноль, себя певец не слышит.
    const silent = this.ctx.createGain();
    silent.gain.value = 0;
    source.connect(capture).connect(silent).connect(this.ctx.destination);
    this.music.connect(capture, 0, 1);
    this.nodes = [source, capture, silent];
    this.reset();
    capture.port.onmessage = ({ data }: MessageEvent<{ mic: Float32Array; left: Float32Array; right: Float32Array; firstFrame: number }>) => {
      if (request !== this.request) return;
      this.level = Math.hypot(...data.mic) / Math.sqrt(data.mic.length);
      // Звук прервался: прошлые блоки больше не соседи новым, модель комнаты строим заново.
      if (this.nextFrame && data.firstFrame !== this.nextFrame) this.reset();
      this.nextFrame = data.firstFrame + data.mic.length;
      const canceller = this.canceller!, meter = this.meter!;
      let clean = data.mic;
      if (this.cancelMusic) {
        // С микрофоном страница играет в моно: из динамиков звучит именно эта смесь.
        const music = data.left.map((v, i) => (v + data.right[i]!) / 2);
        meter.push(data.mic, music);
        clean = canceller.process(data.mic, music, meter.leaks);
      }
      this.onSound({ voice: clean, left: data.left, right: data.right, firstFrame: data.firstFrame });
      // Получив этот блок, страница могла выключить микрофон.
      const point = this.tracker?.push(clean, data.firstFrame);
      if (point) this.onPitch(point);
    };
    track.addEventListener("ended", () => {
      if (request !== this.request) return;
      this.stop();
      this.onEnd();
    });
  }

  /** Вычитать ли музыку страницы; в наушниках можно выключить. Пока было выключено, модель комнаты устарела. */
  setCancel(on: boolean): void {
    if (on && !this.cancelMusic && this.canceller) this.reset();
    this.cancelMusic = on;
  }

  /** Начинает слушать с чистого листа. */
  private reset(): void {
    this.tracker = new PitchTracker(this.ctx.sampleRate);
    this.canceller = new EchoCanceller(this.ctx.sampleRate);
    this.meter = new DelayMeter(this.ctx.sampleRate);
  }

  stop(): void {
    this.request++;
    this.state = "off";
    const capture = this.nodes[1] as AudioWorkletNode | undefined;
    if (capture) {
      this.music.disconnect(capture);
      capture.port.onmessage = null;
      capture.port.close();
    }
    this.nextFrame = 0;
    for (const node of this.nodes) node.disconnect();
    this.meter = this.canceller = this.tracker = null;
    if (this.stream) release(this.stream);
    this.nodes = [];
    this.stream = null;
  }
}
