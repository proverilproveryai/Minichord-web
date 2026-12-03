import { PLAYING_WINDOWS, type NoteEvent, type PlayingWindow } from './instrument.ts';

import { connectFaust, loadVoiceFactory, type FaustVoiceControls } from './faust-audio.ts';
import { FaustVoiceBank } from './faust-voices.ts';
import { EffectsBus } from './effects.ts';
import { SynthTone } from './synth-tone.ts';
import { SYNTH_SLOTS, createPatch, voiceShape, type SynthModel, type SynthSlot } from './synth-patch.ts';

type Banks = Record<PlayingWindow, FaustVoiceBank>;
type GuitarGraph = { context: AudioContext; ready: Promise<Banks>; banks?: Banks };
const voiceBanks = ([upper, lower]: FaustVoiceControls[]): Banks =>
  ({ upper: new FaustVoiceBank(upper), lower: new FaustVoiceBank(lower) });

export class Synth {
  private context?: AudioContext;
  private mix?: DynamicsCompressorNode;
  private buses?: Record<PlayingWindow, GainNode>;
  private outputs?: Record<SynthSlot, GainNode>;
  private sends?: Record<PlayingWindow, Record<SynthSlot, GainNode>>;
  private voices?: Banks;
  private tones?: Record<SynthSlot, SynthTone>;
  private guitarFactory?: ReturnType<typeof loadVoiceFactory>;
  private guitarGraph?: GuitarGraph;
  private readonly levels: Record<PlayingWindow, number> = { upper: 0.55, lower: 0.8 };
  private readonly outputLevels: Record<SynthSlot, number> = { A: 1, B: 1 };
  private readonly routes: Record<PlayingWindow, SynthSlot> = { upper: 'A', lower: 'B' };
  readonly patches = { A: createPatch(), B: createPatch() };
  readonly effects = new EffectsBus();

  onStateChange?: (state: AudioContextState) => void;

  async enable(): Promise<void> {
    const context = this.context ?? this.createContext();
    let timeout: number | undefined;
    try {
      await Promise.race([
        context.resume(),
        new Promise<never>((_, reject) => {
          timeout = window.setTimeout(() => reject(new Error('AudioContext timed out')), 1500);
        }),
      ]);
      if (context.state !== 'running') throw new Error('AudioContext did not start');
      window.clearTimeout(timeout);
      if (!this.voices) {
        const [banks, effects] = await Promise.allSettled([
          connectFaust(context, [this.buses!.upper, this.buses!.lower]),
          this.effects.connect(context, this.outputs!, this.mix!),
        ]);
        if (banks.status === 'rejected') throw banks.reason;
        if (effects.status === 'rejected') throw effects.reason;
        if (context.state !== 'running') throw new Error('AudioContext interrupted during initialization');
        if (SYNTH_SLOTS.some(slot => this.patches[slot].model === 'guitar')) {
          await this.connectGuitar(context);
          if (context.state !== 'running') throw new Error('AudioContext interrupted during initialization');
        }
        this.voices = voiceBanks(banks.value);
      }
    } catch (error) {
      this.silence();
      this.context = undefined;
      this.voices = undefined;
      this.tones = undefined;
      this.guitarGraph = undefined;
      this.effects.resetGraph();
      void context.close().catch(() => {});
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  get state(): AudioContextState | undefined {
    return this.context?.state;
  }

  setVolume(window: PlayingWindow, volume: number): void {
    this.levels[window] = volume;
    const bus = this.buses?.[window];
    if (bus && this.context) bus.gain.setTargetAtTime(volume, this.context.currentTime, 0.015);
  }

  getVolume(window: PlayingWindow): number {
    return this.levels[window];
  }

  setOutputLevel(slot: SynthSlot, level: number): void {
    this.outputLevels[slot] = level;
    const output = this.outputs?.[slot];
    if (output && this.context) output.gain.setTargetAtTime(level, this.context.currentTime, 0.015);
  }

  getOutputLevel(slot: SynthSlot): number {
    return this.outputLevels[slot];
  }

  async selectModel(slot: SynthSlot, model: SynthModel): Promise<void> {
    if (model === 'guitar') {
      await this.prepareGuitar();
      const context = this.context;
      if (context) await this.connectGuitar(context);
    }
    this.patches[slot].model = model;
  }

  updateTone(slot: SynthSlot): void {
    this.tones?.[slot].update(this.patches[slot].tone);
  }

  getRoute(window: PlayingWindow): SynthSlot {
    return this.routes[window];
  }

  setRoute(window: PlayingWindow, target: SynthSlot): boolean {
    if (this.routes[window] === target) return false;
    this.routes[window] = target;
    const sends = this.sends?.[window];
    if (sends && this.context) {
      const now = this.context.currentTime;
      sends.A.gain.setTargetAtTime(Number(target === 'A'), now, 0.015);
      sends.B.gain.setTargetAtTime(Number(target === 'B'), now, 0.015);
    }
    return true;
  }

  play(events: readonly NoteEvent[], delay = 0): void {
    const context = this.context;
    if (!this.voices || !context || !events.length) return;
    const now = context.currentTime;
    for (const event of events) {
      const classic = this.voices[event.window];
      const guitar = this.guitarGraph?.banks?.[event.window];
      if (event.type === 'noteOff') {
        classic.releaseHeld(event.voice, now);
        guitar?.releaseHeld(event.voice, now);
      } else if (context.state === 'running') {
        const patch = this.patches[this.routes[event.window]];
        if (patch.model === 'guitar' && guitar) {
          classic.releaseHeld(event.voice, now);
          guitar.attack(event, now, delay, voiceShape(patch, event, false));
        } else {
          guitar?.releaseHeld(event.voice, now);
          classic.attack(event, now, delay, voiceShape(patch, event, false));
        }
      }
    }
  }

  scheduleArpeggio(event: Extract<NoteEvent, { type: 'noteOn' }>, at: number, until: number): () => void {
    const context = this.context;
    if (!this.voices || !context || context.state !== 'running') return () => {};
    const now = context.currentTime;
    const onset = now + Math.max(0, at - performance.now()) / 1000;
    const patch = this.patches[this.routes[event.window]];
    const bank = patch.model === 'guitar' ? this.guitarGraph?.banks?.[event.window] : this.voices[event.window];
    if (!bank) return () => {};
    const cancel = bank.schedule(event, now, onset, onset + (until - at) / 1000, voiceShape(patch, event, true));
    return () => cancel(context.currentTime);
  }

  silenceWindow(window: PlayingWindow): void {
    if (!this.context) return;
    const now = this.context.currentTime;
    this.voices?.[window].silence(now);
    this.guitarGraph?.banks?.[window].silence(now);
  }

  silence(): void {
    for (const window of PLAYING_WINDOWS) this.silenceWindow(window);
  }

  private prepareGuitar(): ReturnType<typeof loadVoiceFactory> {
    return this.guitarFactory ??= loadVoiceFactory('guitar').catch(error => {
      this.guitarFactory = undefined;
      throw error;
    });
  }

  private connectGuitar(context: AudioContext): Promise<Banks> {
    if (this.guitarGraph?.context === context) return this.guitarGraph.ready;
    const outputs = [this.buses!.upper, this.buses!.lower];
    const ready = this.prepareGuitar().then(connect => connect(context, outputs)).then(voiceBanks);
    const graph: GuitarGraph = { context, ready };
    this.guitarGraph = graph;
    void ready.then(banks => { graph.banks = banks; }, () => {
      if (this.guitarGraph === graph) this.guitarGraph = undefined;
    });
    return ready;
  }

  private createContext(): AudioContext {
    const context = new AudioContext({ latencyHint: 'interactive' });
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -14;
    const ceiling = context.createWaveShaper();
    ceiling.curve = Float32Array.from({ length: 2049 }, (_, index) => {
      const sample = index / 1024 - 1;
      const amplitude = Math.abs(sample);
      const knee = 0.72;
      const headroom = 0.17;
      return amplitude <= knee ? sample
        : Math.sign(sample) * (knee + headroom * Math.tanh((amplitude - knee) / headroom));
    });
    limiter.connect(ceiling);
    ceiling.connect(context.destination);
    const outputs = { A: context.createGain(), B: context.createGain() };
    for (const slot of SYNTH_SLOTS) {
      outputs[slot].gain.value = this.outputLevels[slot];
      outputs[slot].connect(limiter);
    }
    const tones = {
      A: new SynthTone(context, outputs.A, this.patches.A.tone),
      B: new SynthTone(context, outputs.B, this.patches.B.tone),
    };
    const buses = { upper: context.createGain(), lower: context.createGain() };
    const sends = {
      upper: { A: context.createGain(), B: context.createGain() },
      lower: { A: context.createGain(), B: context.createGain() },
    };
    for (const window of PLAYING_WINDOWS) {
      buses[window].gain.value = this.levels[window];
      for (const slot of SYNTH_SLOTS) {
        const send = sends[window][slot];
        send.gain.value = Number(this.routes[window] === slot);
        buses[window].connect(send);
        send.connect(tones[slot].input);
      }
    }
    this.outputs = outputs;
    this.tones = tones;
    this.mix = limiter;
    this.buses = buses;
    this.sends = sends;
    this.context = context;
    context.addEventListener('statechange', () => {
      if (this.context === context) this.onStateChange?.(context.state);
    });
    return context;
  }
}
