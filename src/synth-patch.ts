import type { VoiceParameters } from './faust-audio.ts';

export const MODELS = ['classic', 'sine', 'triangle', 'guitar', 'harpsichord'] as const;
export type SynthModel = (typeof MODELS)[number];
export type SynthSlot = 'A' | 'B';
export const SYNTH_SLOTS = ['A', 'B'] as const;

export type Envelope = { attack: number; decay: number; sustain: number; release: number };

export const SYNTH_ENVELOPES = {
  classic: { attack: 12, decay: 120, sustain: 60, release: 160 },
  sine: { attack: 12, decay: 120, sustain: 75, release: 180 },
  triangle: { attack: 8, decay: 140, sustain: 55, release: 180 },
  guitar: { attack: 7, decay: 220, sustain: 38, release: 500 },
  harpsichord: { attack: 3, decay: 280, sustain: 18, release: 110 },
} satisfies Record<SynthModel, Envelope>;

export const SYNTH_MODULATION = {
  classic: { vibrato: 0, chorus: 0 },
  sine: { vibrato: 0, chorus: 0 },
  triangle: { vibrato: 0, chorus: 0 },
  guitar: { vibrato: 0, drive: 60 },
  harpsichord: { octaveRegister: 30, pluck: 45 },
};

export function createPatch() {
  return {
    model: 'classic' as SynthModel,
    pitch: 0,
    envelopes: structuredClone(SYNTH_ENVELOPES),
    modulation: structuredClone(SYNTH_MODULATION),
  };
}

export type SynthPatch = ReturnType<typeof createPatch>;
export type VoiceShape = { parameters: VoiceParameters; envelope: Envelope; tail: number; minimum: number };

export function voiceShape(patch: SynthPatch): VoiceShape {
  const { model } = patch;
  const envelope = { ...patch.envelopes[model] };
  const attack = envelope.attack / 1000;
  const decay = envelope.decay / 1000;
  const release = envelope.release / 1000;
  return {
    parameters: {
      waveform: MODELS.indexOf(model),
      attack, decay, release,
      sustain: envelope.sustain / 100,
      ...(model === 'harpsichord'
        ? {
          octaveRegister: patch.modulation.harpsichord.octaveRegister / 100,
          pluck: patch.modulation.harpsichord.pluck / 100,
        }
        : { vibrato: patch.modulation[model].vibrato / 100 }),
    },
    envelope,
    minimum: attack + decay,
    tail: release,
  };
}
