import { DEFAULT_RESONANCE, OPEN_CUTOFF, type ToneSettings } from './synth-patch.ts';

export class SynthTone {
  readonly input: GainNode;
  private readonly body: GainNode;
  private readonly dry: GainNode;
  private readonly bypass: GainNode;
  private readonly filtered: GainNode;
  private readonly filter: BiquadFilterNode;
  private modulation?: { lfo: OscillatorNode; sweep: GainNode };
  private chorus?: { wet: GainNode; depths: readonly [GainNode, GainNode] };

  constructor(private readonly context: AudioContext, private readonly output: GainNode, settings: ToneSettings) {
    this.input = context.createGain();
    this.body = context.createGain();
    this.dry = context.createGain();
    this.bypass = context.createGain();
    this.filtered = context.createGain();
    this.filter = context.createBiquadFilter();
    this.input.connect(this.bypass).connect(this.body);
    this.input.connect(this.filter).connect(this.filtered).connect(this.body);
    this.body.connect(this.dry).connect(output);
    this.update(settings, true);
  }

  update(settings: ToneSettings, immediate = false): void {
    const { cutoff, resonance, modulation, rate, depth } = settings;
    const wet = modulation === 'chorus' ? depth / 100 : 0;
    const sweep = modulation === 'filter' ? depth / 100 : 0;
    const filterOn = cutoff < OPEN_CUTOFF || resonance !== DEFAULT_RESONANCE || sweep > 0;
    const now = this.context.currentTime;
    const set = (param: AudioParam, value: number) => {
      if (immediate) param.value = value;
      else param.setTargetAtTime(value, now, 0.02);
    };
    set(this.filter.frequency, Math.min(cutoff, this.context.sampleRate * 0.45));
    set(this.filter.Q, 20 * Math.log10(resonance));
    set(this.bypass.gain, Number(!filterOn));
    set(this.filtered.gain, Number(filterOn));

    if (depth > 0 && !this.modulation) this.startModulation();
    if (wet > 0 && !this.chorus) this.startChorus();
    if (this.modulation) {
      set(this.modulation.lfo.frequency, rate);
      set(this.modulation.sweep.gain, sweep * 1200);
    }
    if (this.chorus) {
      set(this.chorus.wet.gain, wet * 0.5);
      set(this.chorus.depths[0].gain, wet * 0.003);
      set(this.chorus.depths[1].gain, wet * -0.003);
    }
    set(this.dry.gain, 1 - wet * 0.25);
  }

  private startModulation(): void {
    const lfo = this.context.createOscillator();
    const sweep = this.context.createGain();
    sweep.gain.value = 0;
    lfo.connect(sweep).connect(this.filter.detune);
    lfo.start();
    this.modulation = { lfo, sweep };
  }

  private startChorus(): void {
    const stereo = this.context.createChannelMerger(2);
    const wet = this.context.createGain();
    wet.gain.value = 0;
    stereo.connect(wet).connect(this.output);
    const depths = ([0, 1] as const).map(channel => {
      const delay = this.context.createDelay(0.02);
      const depth = this.context.createGain();
      delay.delayTime.value = 0.007;
      depth.gain.value = 0;
      this.modulation!.lfo.connect(depth).connect(delay.delayTime);
      this.body.connect(delay).connect(stereo, 0, channel);
      return depth;
    });
    this.chorus = { wet, depths: [depths[0], depths[1]] };
  }
}
