import { PLAYING_WINDOWS, type NoteEvent, type PlayingWindow } from './instrument.ts';

import { connectFaust } from './faust-audio.ts';
import { FaustVoiceBank } from './faust-voices.ts';
import { EffectsBus } from './effects.ts';

export type SynthSlot = 'A' | 'B';

export class Synth {
  private context?: AudioContext;
  private mix?: DynamicsCompressorNode;
  private buses?: Record<PlayingWindow, GainNode>;
  private outputs?: Record<SynthSlot, GainNode>;
  private sends?: Record<PlayingWindow, Record<SynthSlot, GainNode>>;
  private voices?: Record<PlayingWindow, FaustVoiceBank>;
  private readonly levels: Record<PlayingWindow, number> = { upper: 0.55, lower: 0.8 };
  private readonly outputLevels: Record<SynthSlot, number> = { A: 1, B: 1 };
  private readonly routes: Record<PlayingWindow, SynthSlot> = { upper: 'A', lower: 'B' };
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
        const [upper, lower] = banks.value;
        this.voices = { upper: new FaustVoiceBank(upper), lower: new FaustVoiceBank(lower) };
      }
    } catch (error) {
      this.silence();
      this.context = undefined;
      this.voices = undefined;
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

  setOutputLevel(slot: SynthSlot, level: number): void {
    this.outputLevels[slot] = level;
    const output = this.outputs?.[slot];
    if (output && this.context) output.gain.setTargetAtTime(level, this.context.currentTime, 0.015);
  }

  setRoute(window: PlayingWindow, target: SynthSlot): void {
    if (this.routes[window] === target) return;
    this.routes[window] = target;
    const sends = this.sends?.[window];
    if (!sends || !this.context) return;
    const now = this.context.currentTime;
    sends.A.gain.setTargetAtTime(Number(target === 'A'), now, 0.015);
    sends.B.gain.setTargetAtTime(Number(target === 'B'), now, 0.015);
  }

  play(events: readonly NoteEvent[], delay = 0): void {
    const context = this.context;
    if (!this.voices || !context || !events.length) return;
    const now = context.currentTime;
    for (const window of PLAYING_WINDOWS) {
      this.voices[window].play(events.filter(event => event.window === window
        && (event.type === 'noteOff' || context.state === 'running')), now, delay);
    }
  }

  scheduleArpeggio(event: Extract<NoteEvent, { type: 'noteOn' }>, at: number, until: number): () => void {
    const context = this.context;
    if (!this.voices || !context || context.state !== 'running') return () => {};
    const now = context.currentTime;
    const onset = now + Math.max(0, at - performance.now()) / 1000;
    const cancel = this.voices[event.window].schedule(event, now, onset, onset + (until - at) / 1000);
    return () => cancel(context.currentTime);
  }

  silenceWindow(window: PlayingWindow): void {
    if (this.context) this.voices?.[window].silence(this.context.currentTime);
  }

  silence(): void {
    for (const window of PLAYING_WINDOWS) this.silenceWindow(window);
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
    for (const slot of ['A', 'B'] as const) {
      outputs[slot].gain.value = this.outputLevels[slot];
      outputs[slot].connect(limiter);
    }
    const buses = { upper: context.createGain(), lower: context.createGain() };
    const sends = {
      upper: { A: context.createGain(), B: context.createGain() },
      lower: { A: context.createGain(), B: context.createGain() },
    };
    for (const window of PLAYING_WINDOWS) {
      buses[window].gain.value = this.levels[window];
      for (const slot of ['A', 'B'] as const) {
        const send = sends[window][slot];
        send.gain.value = Number(this.routes[window] === slot);
        buses[window].connect(send);
        send.connect(outputs[slot]);
      }
    }
    this.outputs = outputs;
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
