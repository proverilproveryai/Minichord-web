export const FILTER_TYPES = ['bypass', 'lowpass', 'highpass'] as const;
export const LFO_WAVES = ['sine', 'triangle', 'sawtooth', 'square'] as const;
export const LFO_BEATS = [0.25, 0.5, 1, 2, 4, 8] as const;
export const FILTER_MIN = 20;
export const FILTER_MAX = 18_000;

export type FilterSettings = {
  type: typeof FILTER_TYPES[number];
  frequency: number;
  resonance: number;
  wave: typeof LFO_WAVES[number];
  depth: number;
  rate: number;
  beats: number;
};

export const FILTER_DEFAULTS: Readonly<FilterSettings> = {
  type: 'bypass', frequency: 1_000, resonance: -3, wave: 'sine', depth: 0, rate: 1, beats: 0,
};

export const cutoffLimit = (sampleRate: number) => Math.min(FILTER_MAX, sampleRate * 0.45);
export const filterRate = (settings: FilterSettings, bpm: number) =>
  settings.beats ? bpm / (60 * settings.beats) : settings.rate;

export function filterSweep(settings: FilterSettings, sampleRate: number) {
  const max = cutoffLimit(sampleRate);
  const center = Math.min(max, Math.max(FILTER_MIN, settings.frequency));
  const depth = Math.min(settings.depth, 1200 * Math.log2(Math.min(center / FILTER_MIN, max / center)));
  return { center, depth, min: center * 2 ** (-depth / 1200), max: center * 2 ** (depth / 1200) };
}

export function createFilter(context: BaseAudioContext, input: AudioNode) {
  const output = context.createGain();
  const dry = context.createGain();
  input.connect(dry).connect(output);
  function branch(type: BiquadFilterType) {
    const node = context.createBiquadFilter();
    const mix = context.createGain();
    node.type = type;
    node.Q.value = FILTER_DEFAULTS.resonance;
    mix.gain.value = 0;
    input.connect(node).connect(mix).connect(output);
    return { node, mix };
  }
  const filters = { lowpass: branch('lowpass'), highpass: branch('highpass') };
  let previous: FilterSettings['type'] = 'bypass';
  let oscillator: OscillatorNode | undefined;
  let amount: GainNode | undefined;

  function setRate(settings: FilterSettings, bpm: number): void {
    oscillator?.frequency.setValueAtTime(filterRate(settings, bpm), context.currentTime);
  }

  return {
    output, setRate,
    update(settings: FilterSettings, bpm: number) {
      const now = context.currentTime;
      const { type } = settings;
      const { center, depth } = filterSweep(settings, context.sampleRate);
      if (type !== 'bypass') {
        const { node } = filters[type];
        if (previous !== type) {
          node.frequency.setValueAtTime(center, now);
          node.Q.setValueAtTime(settings.resonance, now);
        } else {
          node.frequency.setTargetAtTime(center, now, 0.015);
          node.Q.setTargetAtTime(settings.resonance, now, 0.015);
        }
      }
      if (type !== previous) {
        dry.gain.setTargetAtTime(Number(type === 'bypass'), now, 0.015);
        filters.lowpass.mix.gain.setTargetAtTime(Number(type === 'lowpass'), now, 0.015);
        filters.highpass.mix.gain.setTargetAtTime(Number(type === 'highpass'), now, 0.015);
        previous = type;
      }

      if (!oscillator && type !== 'bypass' && depth > 0) {
        oscillator = context.createOscillator();
        amount = context.createGain();
        amount.gain.value = 0;
        oscillator.connect(amount);
        amount.connect(filters.lowpass.node.detune);
        amount.connect(filters.highpass.node.detune);
        oscillator.start(now);
      }
      if (oscillator && amount) {
        oscillator.type = settings.wave;
        setRate(settings, bpm);
        amount.gain.setTargetAtTime(type === 'bypass' ? 0 : depth, now, 0.015);
      }
    },
  };
}

export function filterResponse(settings: FilterSettings, frequencies: readonly number[], sampleRate = 48_000): number[] {
  if (settings.type === 'bypass') return frequencies.map(() => 0);
  const { center } = filterSweep(settings, sampleRate);
  const angle = 2 * Math.PI * center / sampleRate;
  const cos = Math.cos(angle);
  const alpha = Math.sin(angle) / (2 * 10 ** (settings.resonance / 20));
  const low = settings.type === 'lowpass';
  const b0 = (1 + (low ? -cos : cos)) / 2;
  const b1 = (low ? 2 : -2) * b0;
  return frequencies.map(hz => {
    const w = 2 * Math.PI * hz / sampleRate;
    const c = Math.cos(w);
    const numerator = Math.abs(2 * b0 * c + b1);
    const denominator = Math.hypot(2 * c - 2 * cos, 2 * alpha * Math.sin(w));
    return 20 * Math.log10(Math.max(1e-6, numerator / denominator));
  });
}

export function lfoSample(wave: FilterSettings['wave'], phase: number): number {
  switch (wave) {
    case 'sine': return Math.sin(2 * Math.PI * phase);
    case 'triangle': return 2 / Math.PI * Math.asin(Math.sin(2 * Math.PI * phase));
    case 'square': return phase < 0.5 ? 1 : -1;
    case 'sawtooth': return phase < 0.5 ? 2 * phase : 2 * phase - 2;
  }
}
