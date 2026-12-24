declare module "signalsmith-stretch" {
  export interface StretchNode extends AudioWorkletNode {
    configure(options: { blockMs?: number; intervalMs?: number; splitComputation?: boolean }): Promise<void>;
    latency(): Promise<number>;
    schedule(change: { active?: boolean; output?: number; semitones?: number; tonalityHz?: number; formantCompensation?: boolean; formantBaseHz?: number }): Promise<unknown>;
  }
  const create: ((ctx: BaseAudioContext, options?: AudioWorkletNodeOptions) => Promise<StretchNode>) & { moduleUrl?: string };
  export default create;
}
