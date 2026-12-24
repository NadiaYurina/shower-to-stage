import SignalsmithStretch, { type StretchNode } from "signalsmith-stretch";
import workletUrl from "signalsmith-stretch?url&no-inline";
import type { Song } from "./song";

// We load the module as a file, not from a function's text: this way minification during the build cannot break it.
SignalsmithStretch.moduleUrl = workletUrl;

/** How much silence the node needs between the old and the new position: its window mixes in past sound for about 60 ms more. */
export const SETTLE_SECONDS = 0.08;

/** The pitch shift does not work; the song can still be played in the original key. */
export class KeyError extends Error {}

/** Pitch shift nodes for the voice and the music. The tempo does not change, and both have the same latency. */
export class KeyShift {
  /** Gates after the nodes: after a stop a node still holds sound from the previous position, and it must not be heard. */
  private readonly gates: GainNode[];

  private constructor(private readonly nodes: [StretchNode, StretchNode], outputs: [AudioNode, AudioNode], /** How long the sound takes to pass through the node, seconds. */ readonly latency: number) {
    this.gates = nodes.map((node, i) => {
      const gate = node.context.createGain();
      gate.gain.value = 0;
      node.connect(gate).connect(outputs[i]!);
      return gate;
    });
  }

  static async create(ctx: AudioContext, outputs: [AudioNode, AudioNode]): Promise<KeyShift> {
    const nodes = await Promise.all(outputs.map(() => SignalsmithStretch(ctx, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] }))) as [StretchNode, StretchNode];
    // The computation is spread over time: otherwise every 30 ms it all lands on one block and the sound may click.
    await Promise.all(nodes.map((node) => node.configure({ blockMs: 120, intervalMs: 30, splitComputation: true })));
    const [latency] = await Promise.all(nodes.map((node) => node.latency()));
    return new KeyShift(nodes, outputs, latency!);
  }

  /** Where to connect a source: 0 - the singer's voice, 1 - the music. */
  input(channel: number): AudioNode {
    return this.nodes[channel]!;
  }

  /** Called once if the node broke: after an internal error it stays silent forever. */
  onBroken(callback: () => void): void {
    for (const node of this.nodes) node.addEventListener("processorerror", callback, { once: true });
  }

  /** By moment `at` the node holds nothing left from the previous position: there was a SETTLE_SECONDS pause before the new sound. */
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
      // Formants are the timbre of the throat itself: without the correction the singer at another pitch sounds like a cartoon.
      formantCompensation: i === 0,
    })));
  }
}

/** The same song in another key: the line, notes and labels are higher or lower by this many semitones. */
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
