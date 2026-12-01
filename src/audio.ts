import { DEFAULT_VELOCITY, PLAYING_WINDOWS, type NoteEvent, type PlayingWindow } from './instrument.ts';

type Voice = { oscillator: OscillatorNode; releaseGain: GainNode; startedAt: number; minDuration: number };
export type SynthSlot = 'A' | 'B';

export class Synth {
  private context?: AudioContext;
  private buses?: Record<PlayingWindow, GainNode>;
  private outputs?: Record<SynthSlot, GainNode>;
  private sends?: Record<PlayingWindow, Record<SynthSlot, GainNode>>;
  private voices = new Map<string, Voice>();
  private sounding = new Set<Voice>();
  private readonly levels: Record<PlayingWindow, number> = { upper: 0.55, lower: 0.8 };
  private readonly outputLevels: Record<SynthSlot, number> = { A: 1, B: 1 };
  private readonly routes: Record<PlayingWindow, SynthSlot> = { upper: 'A', lower: 'B' };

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
    if (!this.context) return;
    for (const event of events) {
      if (event.type === 'noteOff') this.release(event);
      else if (this.context.state === 'running') {
        const id = event.window + ':' + event.voice;
        const existing = this.voices.get(id);
        if (existing) this.end(existing, true);
        this.voices.set(id, this.start(event, this.context.currentTime + delay));
      }
    }
  }

  scheduleArpeggio(event: Extract<NoteEvent, { type: 'noteOn' }>, at: number, until: number): () => void {
    const context = this.context;
    if (!context || context.state !== 'running') return () => {};
    const now = performance.now();
    const audioNow = context.currentTime;
    const onset = audioNow + Math.max(0, at - now) / 1000;
    const releaseAt = onset + (until - at) / 1000;
    const voice = this.start(event, onset);
    voice.releaseGain.gain.setTargetAtTime(0, releaseAt, 0.008);
    voice.oscillator.stop(releaseAt + 0.05);
    return () => { if (this.sounding.has(voice)) this.end(voice, true); };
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
    this.buses = buses;
    this.sends = sends;
    this.context = context;
    context.addEventListener('statechange', () => {
      if (this.context === context) this.onStateChange?.(context.state);
    });
    return context;
  }

  private start(event: Extract<NoteEvent, { type: 'noteOn' }>, onset: number): Voice {
    const context = this.context!;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const releaseGain = context.createGain();
    const harp = event.timbre === 'harp';
    const velocity = event.velocity / DEFAULT_VELOCITY;
    oscillator.type = harp ? 'sine' : 'triangle';
    oscillator.frequency.value = 440 * 2 ** ((event.note - 69) / 12);
    gain.gain.setValueAtTime(0, onset);
    gain.gain.linearRampToValueAtTime(velocity * (harp ? 0.22 : 0.11), onset + (harp ? 0.007 : 0.045));
    if (harp) gain.gain.setTargetAtTime(velocity * 0.045, onset + 0.007, 0.16);
    oscillator.connect(gain);
    gain.connect(releaseGain);
    releaseGain.connect(this.buses![event.window]);
    const voice = { oscillator, releaseGain, startedAt: onset, minDuration: harp ? 0.024 : 0.035 };
    oscillator.onended = () => {
      this.sounding.delete(voice);
      oscillator.disconnect();
      gain.disconnect();
      releaseGain.disconnect();
    };
    oscillator.start(onset);
    this.sounding.add(voice);
    return voice;
  }

  private release(event: NoteEvent): void {
    const id = event.window + ':' + event.voice;
    const voice = this.voices.get(id);
    if (!voice) return;
    this.voices.delete(id);
    this.end(voice, false, voice.minDuration);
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
