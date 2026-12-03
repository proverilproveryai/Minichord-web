import type { VoiceParameters } from './faust-audio.ts';
import type { NoteEvent } from './instrument.ts';

export const MODELS = ['classic', 'sine', 'triangle', 'guitar'] as const;
export type SynthModel = (typeof MODELS)[number];
export type OscillatorModel = Exclude<SynthModel, 'guitar'>;
export type SynthSlot = 'A' | 'B';
export const SYNTH_SLOTS = ['A', 'B'] as const;

export const OPEN_CUTOFF = 16_000;
export const DEFAULT_RESONANCE = 0.707;
export type Modulation = 'chorus' | 'filter';

const defaultEnvelope = () => ({ attack: 100, decay: 100, sustain: 100, release: 100 });

export function createPatch() {
  return {
    model: 'classic' as SynthModel,
    envelopes: { classic: defaultEnvelope(), sine: defaultEnvelope(), triangle: defaultEnvelope() },
    guitar: { brightness: 3500, ring: 1.8, damping: 120, drive: 0 },
    tone: { cutoff: OPEN_CUTOFF, resonance: DEFAULT_RESONANCE, modulation: 'chorus' as Modulation, rate: 0.7, depth: 0 },
  };
}

export type SynthPatch = ReturnType<typeof createPatch>;
export type ToneSettings = SynthPatch['tone'];
export type VoiceShape = { parameters: VoiceParameters; tail: number; minimum: number };

export function voiceShape(patch: SynthPatch, attack: Pick<Extract<NoteEvent, { type: 'noteOn' }>, 'timbre' | 'note'>, fast: boolean): VoiceShape {
  const model = patch.model;
  if (model === 'guitar') {
    const { brightness, ring, damping, drive } = patch.guitar;
    const tail = Math.min(damping / 1000, fast ? 0.05 : Infinity);
    // Let the first excitation travel the length of the string even on a tap.
    const period = 1 / (440 * 2 ** ((attack.note - 69) / 12));
    return {
      parameters: { brightness, ring, damping: tail, drive: drive / 100 },
      minimum: period + 0.004,
      tail,
    };
  }
  const envelope = patch.envelopes[model];
  const plucked = model === 'triangle' || (model === 'classic' && attack.timbre === 'harp');
  return {
    parameters: {
      waveform: MODELS.indexOf(model),
      attackScale: envelope.attack / 100,
      decayScale: envelope.decay / 100,
      sustainScale: envelope.sustain / 100,
      releaseScale: envelope.release / 100,
    },
    minimum: fast ? 0 : plucked ? 0.024 : 0.035,
    tail: (fast ? 0.05 : 0.16) * envelope.release / 100,
  };
}
