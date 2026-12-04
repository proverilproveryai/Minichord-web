import { loadFaustEffect } from './faust-audio.ts';
import { createTailLimiter, effectGains, type MixMode } from './effect-mix.ts';
import { createInsertSettings, createInsertStage, type CreateShimmerNode } from './insert-effects.ts';
import { SYNTH_SLOTS, type SynthSlot } from './synth-patch.ts';

export const INSERT_SLOTS = ['FX1', 'FX2', 'FX3'] as const;
export type InsertSlot = (typeof INSERT_SLOTS)[number];
export const FX_DEFAULTS = {
  filter: 0,
  delay: { mix: 0, division: 0.75, feedback: 35 },
  reverb: { level: 0, tail: 1.8 },
};
const createSettings = () => ({
  filter: FX_DEFAULTS.filter,
  inserts: { FX1: createInsertSettings(), FX2: createInsertSettings(), FX3: createInsertSettings() },
  delay: { ...FX_DEFAULTS.delay },
  reverb: { ...FX_DEFAULTS.reverb },
});
type Settings = ReturnType<typeof createSettings>;
type EffectFactory = Awaited<ReturnType<typeof loadFaustEffect>>;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
export const delaySeconds = (division: number, bpm: number) => clamp(60 * division / bpm, 0.005, 3);

export function filterSetting(value: number) {
  if (value === 0) return { type: 'bypass', frequency: 0 } as const;
  return value < 0
    ? { type: 'lowpass', frequency: Math.round(16000 * (200 / 16000) ** (-value / 100)) } as const
    : { type: 'highpass', frequency: Math.round(25 * (4000 / 25) ** (value / 100)) } as const;
}

function createFilter(context: AudioContext, input: AudioNode) {
  const output = context.createGain();
  const dry = context.createGain();
  input.connect(dry).connect(output);
  function branch(type: BiquadFilterType) {
    const node = context.createBiquadFilter();
    const mix = context.createGain();
    node.type = type;
    node.Q.value = -3;
    mix.gain.value = 0;
    input.connect(node).connect(mix).connect(output);
    return { node, mix };
  }
  const filters = { lowpass: branch('lowpass'), highpass: branch('highpass') };
  let previous: ReturnType<typeof filterSetting>['type'] = 'bypass';
  return {
    output,
    update(value: number) {
      const { type, frequency } = filterSetting(value);
      const now = context.currentTime;
      if (type !== 'bypass') {
        const cutoff = Math.min(frequency, context.sampleRate * 0.45);
        const param = filters[type].node.frequency;
        if (type === previous) param.setTargetAtTime(cutoff, now, 0.015);
        else param.setValueAtTime(cutoff, now);
      }
      if (type !== previous) {
        dry.gain.setTargetAtTime(Number(type === 'bypass'), now, 0.015);
        filters.lowpass.mix.gain.setTargetAtTime(Number(type === 'lowpass'), now, 0.015);
        filters.highpass.mix.gain.setTargetAtTime(Number(type === 'highpass'), now, 0.015);
        previous = type;
      }
    },
  };
}

async function createAmbience(context: AudioContext, input: AudioNode, factory: EffectFactory, mode: MixMode) {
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
  if (mode === 'additive') node.connect(createTailLimiter(context)).connect(wet);
  else node.connect(wet);
  let started = false;
  return {
    output,
    setLevel(value: number) {
      if (value > 0 && !started) {
        node.start();
        started = true;
      }
      const now = context.currentTime;
      const gains = effectGains(mode, value);
      wet.gain.setTargetAtTime(gains.wet, now, 0.015);
      dry.gain.setTargetAtTime(gains.dry, now, 0.015);
    },
    setParam: (name: string, value: number) => node.setParamValue(name, value),
  };
}

async function createChain(
  context: AudioContext, input: AudioNode, output: AudioNode, delayFactory: EffectFactory, reverbFactory: EffectFactory,
  createShimmerNode: CreateShimmerNode, onInsertStatus: (insert: InsertSlot) => void,
) {
  const filter = createFilter(context, input);
  const FX1 = createInsertStage(context, filter.output, createShimmerNode, () => onInsertStatus('FX1'));
  const FX2 = createInsertStage(context, FX1.output, createShimmerNode, () => onInsertStatus('FX2'));
  const FX3 = createInsertStage(context, FX2.output, createShimmerNode, () => onInsertStatus('FX3'));
  const delay = await createAmbience(context, FX3.output, delayFactory, 'crossfade');
  const reverb = await createAmbience(context, delay.output, reverbFactory, 'additive');
  reverb.output.connect(output);
  return { filter, inserts: { FX1, FX2, FX3 }, delay, reverb };
}

export class EffectsBus {
  readonly settings = { A: createSettings(), B: createSettings() };
  onInsertStatus?: (slot: SynthSlot, insert: InsertSlot) => void;
  private tempo = 120;
  private shimmerFactory?: ReturnType<typeof loadFaustEffect>;
  private chains: Partial<Record<SynthSlot, Awaited<ReturnType<typeof createChain>>>> = {};

  async connect(context: AudioContext, slots: Record<SynthSlot, GainNode>, mix: AudioNode): Promise<void> {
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
      });
      for (const section of ['filter', ...INSERT_SLOTS, 'delay', 'reverb'] as const) this.update(slot, section);
    }
  }

  resetGraph(): void {
    this.chains = {};
  }

  setTempo(bpm: number): void {
    if (!Number.isFinite(bpm) || bpm <= 0 || this.tempo === bpm) return;
    this.tempo = bpm;
    for (const slot of SYNTH_SLOTS) this.updateDelayTime(slot);
  }

  insertStatus(slot: SynthSlot, insert: InsertSlot) {
    return this.chains[slot]?.inserts[insert].status ?? 'ready';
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
        chain.filter.update(settings.filter);
        break;
      case 'delay':
        this.updateDelayTime(slot);
        chain.delay.setParam('/webchordus-delay/feedback', settings.delay.feedback / 100);
        chain.delay.setLevel(settings.delay.mix);
        break;
      case 'reverb':
        chain.reverb.setParam('/webchordus-reverb/tail', settings.reverb.tail);
        chain.reverb.setLevel(settings.reverb.level);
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
