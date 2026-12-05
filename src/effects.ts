import { createFilter, FILTER_DEFAULTS } from './filter.ts';
import { loadFaustEffect } from './faust-audio.ts';
import { effectGains } from './effect-mix.ts';
import { createInsertSettings, createInsertStage, type CreateShimmerNode } from './insert-effects.ts';
import { SYNTH_SLOTS, type SynthSlot } from './synth-patch.ts';
import { createReverb, createReverbSettings } from './reverb.ts';

export const INSERT_SLOTS = ['FX1', 'FX2', 'FX3'] as const;
export type InsertSlot = (typeof INSERT_SLOTS)[number];
export const FX_DEFAULTS = {
  filter: FILTER_DEFAULTS,
  delay: { mix: 0, division: 0.75, feedback: 35 },
};
const createSettings = () => ({
  filter: { ...FX_DEFAULTS.filter },
  inserts: { FX1: createInsertSettings(), FX2: createInsertSettings(), FX3: createInsertSettings() },
  delay: { ...FX_DEFAULTS.delay },
  reverb: createReverbSettings(),
});
type Settings = ReturnType<typeof createSettings>;
type EffectFactory = Awaited<ReturnType<typeof loadFaustEffect>>;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
export const delaySeconds = (division: number, bpm: number) => clamp(60 * division / bpm, 0.005, 3);

async function createDelay(context: AudioContext, input: AudioNode, factory: EffectFactory) {
  const output = context.createGain();
  const dry = context.createGain();
  const wet = context.createGain();
  wet.gain.value = 0;
  const node = await factory(context);
  const stereo = context.createGain();
  stereo.channelCount = 2;
  stereo.channelCountMode = 'explicit';
  stereo.connect(node);
  input.connect(dry).connect(output);
  input.connect(stereo);
  wet.connect(output);
  node.connect(wet);
  let started = false;
  return {
    output,
    setLevel(value: number) {
      if (value > 0 && !started) {
        node.start();
        started = true;
      }
      const now = context.currentTime;
      const gains = effectGains('crossfade', value);
      wet.gain.setTargetAtTime(gains.wet, now, 0.015);
      dry.gain.setTargetAtTime(gains.dry, now, 0.015);
    },
    setParam: (name: string, value: number) => node.setParamValue(name, value),
  };
}

async function createChain(
  context: AudioContext, input: AudioNode, output: AudioNode, delayFactory: EffectFactory, reverbFactory: EffectFactory,
  createShimmerNode: CreateShimmerNode, onInsertStatus: (insert: InsertSlot) => void, onReverbStatus: () => void,
) {
  const filter = createFilter(context, input);
  const FX1 = createInsertStage(context, filter.output, createShimmerNode, () => onInsertStatus('FX1'));
  const FX2 = createInsertStage(context, FX1.output, createShimmerNode, () => onInsertStatus('FX2'));
  const FX3 = createInsertStage(context, FX2.output, createShimmerNode, () => onInsertStatus('FX3'));
  const delay = await createDelay(context, FX3.output, delayFactory);
  const reverb = await createReverb(context, delay.output, reverbFactory, onReverbStatus);
  reverb.output.connect(output);
  return { filter, inserts: { FX1, FX2, FX3 }, delay, reverb };
}

export class EffectsBus {
  readonly settings = { A: createSettings(), B: createSettings() };
  onInsertStatus?: (slot: SynthSlot, insert: InsertSlot) => void;
  onReverbStatus?: (slot: SynthSlot) => void;
  private tempo = 120;
  sampleRate = 48_000;
  private shimmerFactory?: ReturnType<typeof loadFaustEffect>;
  private chains: Partial<Record<SynthSlot, Awaited<ReturnType<typeof createChain>>>> = {};

  async connect(context: AudioContext, slots: Record<SynthSlot, GainNode>, mix: AudioNode): Promise<void> {
    this.sampleRate = context.sampleRate;
    const [delay, reverb] = await Promise.all([loadFaustEffect('delay'), loadFaustEffect('reverb')]);
    // The generator registers its AudioWorklet processor on first use.
    // Serialize creation so simultaneous Shimmer selections share registration.
    let pending = Promise.resolve();
    const createShimmerNode = () => {
      const node = pending.then(async () => (await this.prepareShimmer())(context));
      pending = node.then(() => {}, () => {});
      return node;
    };
    for (const slot of SYNTH_SLOTS) {
      this.chains[slot] = await createChain(context, slots[slot], mix, delay, reverb, createShimmerNode, insert => {
        this.onInsertStatus?.(slot, insert);
      }, () => this.onReverbStatus?.(slot));
      for (const section of ['filter', ...INSERT_SLOTS, 'delay', 'reverb'] as const) this.update(slot, section);
      this.onReverbStatus?.(slot);
    }
  }

  resetGraph(): void {
    this.chains = {};
  }

  setTempo(bpm: number): void {
    if (!Number.isFinite(bpm) || bpm <= 0 || this.tempo === bpm) return;
    this.tempo = bpm;
    for (const slot of SYNTH_SLOTS) {
      this.updateDelayTime(slot);
      this.chains[slot]?.filter.setRate(this.settings[slot].filter, bpm);
    }
  }

  insertStatus(slot: SynthSlot, insert: InsertSlot) {
    return this.chains[slot]?.inserts[insert].status ?? 'ready';
  }

  reverbStatus(slot: SynthSlot) {
    return this.chains[slot]?.reverb.status ?? 'ready';
  }

  update(slot: SynthSlot, section: Exclude<keyof Settings, 'inserts'> | InsertSlot): void {
    const chain = this.chains[slot];
    const settings = this.settings[slot];
    if (!chain) {
      if (section in settings.inserts && settings.inserts[section as InsertSlot].type === 'shimmer') {
        void this.prepareShimmer().catch(() => {});
      }
      return;
    }
    switch (section) {
      case 'filter':
        chain.filter.update(settings.filter, this.tempo);
        break;
      case 'delay':
        this.updateDelayTime(slot);
        chain.delay.setParam('/webchordus-delay/feedback', settings.delay.feedback / 100);
        chain.delay.setLevel(settings.delay.mix);
        break;
      case 'reverb':
        chain.reverb.update(settings.reverb);
        break;
      default:
        chain.inserts[section].update(settings.inserts[section]);
    }
  }

  private prepareShimmer(): ReturnType<typeof loadFaustEffect> {
    return this.shimmerFactory ??= loadFaustEffect('shimmer').catch(error => {
      this.shimmerFactory = undefined;
      throw error;
    });
  }

  private updateDelayTime(slot: SynthSlot): void {
    const seconds = delaySeconds(this.settings[slot].delay.division, this.tempo);
    this.chains[slot]?.delay.setParam('/webchordus-delay/delayTime', seconds);
  }
}
