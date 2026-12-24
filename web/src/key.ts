import SignalsmithStretch, { type StretchNode } from "signalsmith-stretch";
import workletUrl from "signalsmith-stretch?url&no-inline";
import type { Song } from "./song";

// Модуль грузим файлом, а не из текста функции: так его не испортит сжатие кода при сборке.
SignalsmithStretch.moduleUrl = workletUrl;

/** Столько тишины нужно узлу между старым и новым местом: его окно ещё около 60 мс подмешивает прошлый звук. */
export const SETTLE_SECONDS = 0.08;

/** Сдвиг высоты не работает; песню при этом можно играть в исходной тональности. */
export class KeyError extends Error {}

/** Узлы сдвига высоты для голоса и музыки. Темп не меняется, задержка у обоих одна. */
export class KeyShift {
  /** Затворы за узлами: после остановки в узле ещё лежит звук прошлого места, его слышать не должны. */
  private readonly gates: GainNode[];

  private constructor(private readonly nodes: [StretchNode, StretchNode], outputs: [AudioNode, AudioNode], /** Сколько звук идёт через узел, секунды. */ readonly latency: number) {
    this.gates = nodes.map((node, i) => {
      const gate = node.context.createGain();
      gate.gain.value = 0;
      node.connect(gate).connect(outputs[i]!);
      return gate;
    });
  }

  static async create(ctx: AudioContext, outputs: [AudioNode, AudioNode]): Promise<KeyShift> {
    const nodes = await Promise.all(outputs.map(() => SignalsmithStretch(ctx, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] }))) as [StretchNode, StretchNode];
    // Счёт размазан по времени: иначе раз в 30 мс он весь приходится на один блок и звук может щёлкнуть.
    await Promise.all(nodes.map((node) => node.configure({ blockMs: 120, intervalMs: 30, splitComputation: true })));
    const [latency] = await Promise.all(nodes.map((node) => node.latency()));
    return new KeyShift(nodes, outputs, latency!);
  }

  /** Куда подключать источник: 0 - голос певца, 1 - музыка. */
  input(channel: number): AudioNode {
    return this.nodes[channel]!;
  }

  /** Зовёт один раз, если узел сломался: после ошибки внутри он молчит навсегда. */
  onBroken(callback: () => void): void {
    for (const node of this.nodes) node.addEventListener("processorerror", callback, { once: true });
  }

  /** К мигу at остатка прошлого места в узле уже нет: перед новым звуком была пауза SETTLE_SECONDS. */
  open(at: number): void {
    for (const { gain } of this.gates) gain.setValueAtTime(1, at);
  }

  close(): void {
    for (const gate of this.gates) {
      const now = gate.context.currentTime;
      gate.gain.cancelScheduledValues(now);
      gate.gain.setValueAtTime(0, now);
    }
  }

  dispose(): void {
    for (const node of [...this.nodes, ...this.gates]) node.disconnect();
  }

  async set(semitones: number): Promise<void> {
    await Promise.all(this.nodes.map((node, i) => node.schedule({
      active: true,
      semitones,
      // Форманты - тембр самого горла: без поправки певец на другой высоте звучит как мультяшный.
      formantCompensation: i === 0,
    })));
  }
}

/** Та же песня в другой тональности: линия, ноты и подписи выше или ниже на столько полутонов. */
export function transpose(song: Song, semitones: number): Song {
  if (!semitones) return song;
  return {
    ...song,
    voices: song.voices.map((voice) => ({
      ...voice,
      pitch: voice.pitch.map((midi) => (midi === null ? null : midi + semitones)),
      notes: voice.notes.map((note) => ({ ...note, midi: note.midi + semitones })),
    })),
  };
}
