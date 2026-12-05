import { createStereoChorus } from './chorus.ts';
import { createStereoPhaser } from './phaser.ts';
import { createTailLimiter, effectGains } from './effect-mix.ts';
import type { loadFaustEffect } from './faust-audio.ts';

export const INSERT_EFFECTS = {
  bypass: 'Обход',
  overdrive: 'Overdrive',
  chorus: 'Chorus',
  phaser: 'Stereo Phaser',
  shimmer: 'Shimmer',
  saturator: 'Saturator',
};
export type InsertEffect = keyof typeof INSERT_EFFECTS;
export type InsertStatus = 'ready' | 'loading' | 'error';

export const INSERT_DEFAULTS = {
  overdrive: { drive: 35, mix: 75 },
  chorus: { rate: 0.7, depth: 35, mix: 30 },
  phaser: { rate: 0.22, depth: 55, mix: 40 },
  shimmer: { feedback: 35, level: 25 },
  saturator: { drive: 25, mix: 50 },
};

export function createInsertSettings() {
  return { type: 'bypass' as InsertEffect, ...structuredClone(INSERT_DEFAULTS) };
}

export type InsertSettings = ReturnType<typeof createInsertSettings>;
type EffectFactory = Awaited<ReturnType<typeof loadFaustEffect>>;
export type CreateShimmerNode = () => ReturnType<EffectFactory>;

type Processor = {
  input: AudioNode;
  output: AudioNode;
  update(settings: InsertSettings): number;
  dispose?(): void;
};

const FADE = 0.015;
const SETTLE_MS = 140;

function createDrive(context: AudioContext, kind: 'overdrive' | 'saturator'): Processor {
  const input = context.createGain();
  const shaper = context.createWaveShaper();
  const output = context.createGain();
  const saturator = kind === 'saturator';
  shaper.oversample = '2x';
  shaper.curve = Float32Array.from({ length: 2049 }, (_, index) => {
    const sample = 2 * (index / 1024 - 1);
    if (!saturator) return Math.tanh(sample);
    const amplitude = Math.abs(sample);
    const knee = 0.42;
    return amplitude < knee ? sample
      : Math.sign(sample) * (knee + (1 - knee) * Math.tanh((amplitude - knee) / (1 - knee)));
  });
  input.connect(shaper).connect(output);

  return {
    input, output,
    update(settings) {
      const { drive, mix } = settings[kind];
      const now = context.currentTime;
      const boost = 1 + 1.6 * drive / 100;
      input.gain.setTargetAtTime(saturator ? boost / 2 : 0.5 + drive / 25, now, FADE);
      output.gain.setTargetAtTime(saturator ? 1 / boost : 0.75, now, FADE);
      return mix;
    },
  };
}

function createChorus(context: AudioContext): Processor {
  const effect = createStereoChorus(context);
  return {
    ...effect,
    update({ chorus }) {
      effect.update(chorus.rate, chorus.depth / 100);
      return chorus.mix;
    },
  };
}

function createShimmer(
  context: AudioContext, node: Awaited<ReturnType<CreateShimmerNode>>,
): Processor {
  const input = context.createGain();
  input.channelCount = 2;
  input.channelCountMode = 'explicit';
  const output = createTailLimiter(context);
  input.connect(node).connect(output);
  let started = false;
  return {
    input, output,
    update({ shimmer }) {
      node.setParamValue('/webchordus-shimmer/feedback', shimmer.feedback / 100);
      if (shimmer.level > 0 && !started) {
        node.start();
        started = true;
      }
      return shimmer.level;
    },
    dispose() {
      node.disconnect();
      node.destroy();
    },
  };
}

export function createInsertStage(
  context: AudioContext, input: AudioNode, createShimmerNode: CreateShimmerNode, stateChanged: () => void,
) {
  const output = context.createGain();
  const dry = context.createGain();
  input.connect(dry).connect(output);
  let current: { processor: Processor; wet: GainNode } | undefined;
  let kind: InsertEffect = 'bypass';
  let status: InsertStatus = 'ready';
  let revision = 0;
  let settings = createInsertSettings();

  function setStatus(next: InsertStatus): void {
    if (status === next) return;
    status = next;
    stateChanged();
  }

  function updateMix(): void {
    const now = context.currentTime;
    const percent = current?.processor.update(settings) ?? 0;
    const gains = effectGains(kind === 'shimmer' ? 'additive' : 'crossfade', percent);
    current?.wet.gain.setTargetAtTime(gains.wet, now, FADE);
    dry.gain.setTargetAtTime(gains.dry, now, FADE);
  }

  function attach(processor: Processor): void {
    const wet = context.createGain();
    wet.gain.value = 0;
    input.connect(processor.input);
    processor.output.connect(wet).connect(output);
    current = { processor, wet };
    updateMix();
  }

  function detach(): void {
    const previous = current;
    if (!previous) return;
    current = undefined;
    previous.wet.gain.setTargetAtTime(0, context.currentTime, FADE);
    window.setTimeout(() => {
      input.disconnect(previous.processor.input);
      previous.processor.output.disconnect(previous.wet);
      previous.wet.disconnect();
      previous.processor.dispose?.();
    }, SETTLE_MS);
  }

  async function loadShimmer(request: number): Promise<void> {
    setStatus('loading');
    try {
      const node = await createShimmerNode();
      if (request !== revision || context.state === 'closed') {
        node.destroy();
        return;
      }
      attach(createShimmer(context, node));
      setStatus('ready');
    } catch {
      if (request === revision && context.state !== 'closed') setStatus('error');
    }
  }

  return {
    output,
    get status(): InsertStatus { return status; },
    update(next: InsertSettings) {
      settings = next;
      if (kind === next.type) {
        updateMix();
        return;
      }
      kind = next.type;
      revision++;
      detach();
      switch (kind) {
        case 'shimmer':
          updateMix();
          void loadShimmer(revision);
          return;
        case 'chorus':
          attach(createChorus(context));
          break;
        case 'phaser': {
          const effect = createStereoPhaser(context);
          attach({
            ...effect,
            update({ phaser }) {
              effect.update(phaser.rate, phaser.depth / 100);
              return phaser.mix;
            },
          });
          break;
        }
        case 'overdrive':
        case 'saturator':
          attach(createDrive(context, kind));
          break;
        case 'bypass':
          updateMix();
          break;
      }
      setStatus('ready');
    },
  };
}
