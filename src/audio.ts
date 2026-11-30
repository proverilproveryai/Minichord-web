import type { NoteEvent, Part } from './instrument.ts';

type Voice = { oscillator: OscillatorNode; releaseGain: GainNode; startedAt: number };
export type SynthSlot = 'A' | 'B';

export class Synth {
  private context?: AudioContext;
  private buses?: Record<Part, GainNode>;
  private outputs?: Record<SynthSlot, GainNode>;
  private sends?: Record<Part, Record<SynthSlot, GainNode>>;
  private voices = new Map<string, Voice>();
  private sounding = new Set<Voice>();
  private readonly levels: Record<Part, number> = { chord: 0.55, harp: 0.8 };
  private readonly outputLevels: Record<SynthSlot, number> = { A: 1, B: 1 };
  private readonly routes: Record<Part, SynthSlot> = { chord: 'A', harp: 'A' };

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
    } catch (error) {
      this.silence();
      this.context = undefined;
      void context.close().catch(() => {});
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  get state(): AudioContextState | undefined {
    return this.context?.state;
  }

  setVolume(part: Part, volume: number): void {
    this.levels[part] = volume;
    const bus = this.buses?.[part];
    if (bus && this.context) bus.gain.setTargetAtTime(volume, this.context.currentTime, 0.015);
  }

  setOutputLevel(slot: SynthSlot, level: number): void {
    this.outputLevels[slot] = level;
    const output = this.outputs?.[slot];
    if (output && this.context) output.gain.setTargetAtTime(level, this.context.currentTime, 0.015);
  }

  setRoute(part: Part, target: SynthSlot): void {
    if (this.routes[part] === target) return;
    this.routes[part] = target;
    const sends = this.sends?.[part];
    if (!sends || !this.context) return;
    const now = this.context.currentTime;
    sends.A.gain.setTargetAtTime(Number(target === 'A'), now, 0.015);
    sends.B.gain.setTargetAtTime(Number(target === 'B'), now, 0.015);
  }

  play(events: readonly NoteEvent[], delay = 0): void {
    if (!this.context) return;
    for (const event of events) {
      if (event.type === 'noteOff') this.release(event);
      else if (this.context.state === 'running') this.start(event, delay);
    }
  }

  silence(): void {
    for (const voice of this.sounding) this.end(voice, true);
    this.sounding.clear();
    this.voices.clear();
  }

  private createContext(): AudioContext {
    const context = new AudioContext({ latencyHint: 'interactive' });
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.connect(context.destination);
    const outputs = { A: context.createGain(), B: context.createGain() };
    for (const slot of ['A', 'B'] as const) {
      outputs[slot].gain.value = this.outputLevels[slot];
      outputs[slot].connect(limiter);
    }
    const buses = { chord: context.createGain(), harp: context.createGain() };
    const sends = {
      chord: { A: context.createGain(), B: context.createGain() },
      harp: { A: context.createGain(), B: context.createGain() },
    };
    for (const part of ['chord', 'harp'] as const) {
      buses[part].gain.value = this.levels[part];
      for (const slot of ['A', 'B'] as const) {
        const send = sends[part][slot];
        send.gain.value = Number(this.routes[part] === slot);
        buses[part].connect(send);
        send.connect(outputs[slot]);
      }
    }
    this.outputs = outputs;
    this.buses = buses;
    this.sends = sends;
    this.context = context;
    context.addEventListener('statechange', () => {
      if (this.context === context) this.onStateChange?.(context.state);
    });
    return context;
  }

  private start(event: NoteEvent, delay: number): void {
    const context = this.context!;
    const id = event.part + ':' + event.voice;
    const existing = this.voices.get(id);
    if (existing) this.end(existing, true);
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const releaseGain = context.createGain();
    const onset = context.currentTime + delay;
    const harp = event.part === 'harp';
    oscillator.type = harp ? 'sine' : 'triangle';
    oscillator.frequency.value = 440 * 2 ** ((event.note - 69) / 12);
    gain.gain.setValueAtTime(0, onset);
    gain.gain.linearRampToValueAtTime(harp ? 0.22 : 0.11, onset + (harp ? 0.007 : 0.045));
    if (harp) gain.gain.setTargetAtTime(0.045, onset + 0.007, 0.16);
    oscillator.connect(gain);
    gain.connect(releaseGain);
    releaseGain.connect(this.buses![event.part]);
    const voice = { oscillator, releaseGain, startedAt: onset };
    oscillator.onended = () => {
      this.sounding.delete(voice);
      oscillator.disconnect();
      gain.disconnect();
      releaseGain.disconnect();
    };
    oscillator.start(onset);
    this.sounding.add(voice);
    this.voices.set(id, voice);
  }

  private release(event: NoteEvent): void {
    const id = event.part + ':' + event.voice;
    const voice = this.voices.get(id);
    if (!voice) return;
    this.voices.delete(id);
    this.end(voice, false, event.part === 'harp' ? 0.024 : 0.035);
  }

  private end(voice: Voice, immediate: boolean, minDuration = 0): void {
    if (!this.context) return;
    const now = this.context.currentTime;
    if (immediate || this.context.state !== 'running') {
      this.sounding.delete(voice);
      voice.releaseGain.disconnect();
      voice.oscillator.stop(now);
      return;
    }
    const releaseAt = Math.max(now, voice.startedAt + minDuration);
    voice.releaseGain.gain.setTargetAtTime(0, releaseAt, 0.025);
    voice.oscillator.stop(releaseAt + 0.16);
  }
}
