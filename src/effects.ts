import { createFaustEffects } from './faust-audio.ts';
import { SYNTH_SLOTS, type SynthSlot } from './synth-patch.ts';

export const EFFECTS = ['delay', 'reverb'] as const;
export type Effect = (typeof EFFECTS)[number];
const returnLevel = 0.6;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
export const delaySeconds = (division: number, bpm: number) => clamp(60 * division / bpm, 0.005, 3);

export class EffectsBus {
  private tempo = 120;
  private division = 0.75;
  private feedback = 0.35;
  private tail = 1.8;
  private readonly levels = { delay: { A: 0, B: 0 }, reverb: { A: 0, B: 0 } };
  private graph?: {
    context: AudioContext;
    node: Awaited<ReturnType<typeof createFaustEffects>>;
    sends: Record<Effect, Record<SynthSlot, GainNode>>;
    started: boolean;
  };

  setLevel(effect: Effect, slot: SynthSlot, level: number): void {
    this.levels[effect][slot] = clamp(level, 0, 1);
    const graph = this.graph;
    if (!graph) return;
    if (level > 0) this.start();
    graph.sends[effect][slot].gain.setTargetAtTime(this.levels[effect][slot], graph.context.currentTime, 0.015);
  }

  getLevel(effect: Effect, slot: SynthSlot): number {
    return this.levels[effect][slot];
  }

  setTempo(bpm: number): void {
    if (!Number.isFinite(bpm) || bpm <= 0 || this.tempo === bpm) return;
    this.tempo = bpm;
    this.write('delayTime', delaySeconds(this.division, this.tempo));
  }

  setDivision(beats: number): void {
    this.division = beats;
    this.write('delayTime', delaySeconds(this.division, this.tempo));
  }

  setFeedback(feedback: number): void {
    this.feedback = clamp(feedback, 0, 0.75);
    this.write('feedback', this.feedback);
  }

  getFeedback(): number { return this.feedback; }

  setTail(seconds: number): void {
    this.tail = clamp(seconds, 0.5, 6);
    this.write('tail', this.tail);
  }

  getTail(): number { return this.tail; }

  async connect(context: AudioContext, slots: Record<SynthSlot, GainNode>, mix: AudioNode): Promise<void> {
    const node = await createFaustEffects(context);
    const merger = context.createChannelMerger(4);
    const sends = {
      delay: { A: context.createGain(), B: context.createGain() },
      reverb: { A: context.createGain(), B: context.createGain() },
    };
    EFFECTS.forEach((effect, index) => {
      const stereo = context.createGain();
      stereo.channelCount = 2;
      stereo.channelCountMode = 'explicit';
      const splitter = context.createChannelSplitter(2);
      for (const slot of SYNTH_SLOTS) {
        const send = sends[effect][slot];
        send.gain.value = this.levels[effect][slot];
        slots[slot].connect(send);
        send.connect(stereo);
      }
      stereo.connect(splitter);
      splitter.connect(merger, 0, index * 2);
      splitter.connect(merger, 1, index * 2 + 1);
    });
    const wet = context.createGain();
    wet.gain.value = returnLevel;
    merger.connect(node);
    node.connect(wet);
    wet.connect(mix);
    this.graph = { context, node, sends, started: false };
    node.stop();
    this.write('delayTime', delaySeconds(this.division, this.tempo));
    this.write('feedback', this.feedback);
    this.write('tail', this.tail);
    if (EFFECTS.some(effect => SYNTH_SLOTS.some(slot => this.levels[effect][slot] > 0))) this.start();
  }

  resetGraph(): void {
    this.graph = undefined;
  }

  private write(parameter: 'delayTime' | 'feedback' | 'tail', value: number): void {
    this.graph?.node.setParamValue('/minichord-fx/' + parameter, value);
  }

  private start(): void {
    const graph = this.graph;
    if (!graph || graph.started) return;
    graph.started = true;
    graph.node.start();
  }
}
