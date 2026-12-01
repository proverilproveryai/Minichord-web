import { DEFAULT_VELOCITY, type NoteEvent } from './instrument.ts';
import { FAUST_VOICES, type FaustVoiceControls } from './faust-audio.ts';

type NoteOn = Extract<NoteEvent, { type: 'noteOn' }>;
type Voice = {
  index: number;
  id: string;
  startedAt: number;
  releaseAt: number;
  freeAt: number;
  minDuration: number;
  fast: boolean;
};

export class FaustVoiceBank {
  private readonly controls: FaustVoiceControls;
  private readonly slots = new Array<Voice | undefined>(FAUST_VOICES).fill(undefined);
  private readonly held = new Map<string, Voice>();
  private stamp = 0;

  constructor(controls: FaustVoiceControls) {
    this.controls = controls;
  }

  play(events: readonly NoteEvent[], now: number, delay: number): void {
    for (const event of events) {
      if (event.type === 'noteOn') {
        const current = this.held.get(event.voice);
        if (current) this.cancel(current, now);
        this.held.set(event.voice, this.start(event, now, now + delay, false));
      } else {
        const voice = this.held.get(event.voice);
        if (!voice) continue;
        this.held.delete(event.voice);
        this.release(voice, now);
      }
    }
  }

  schedule(event: NoteOn, now: number, at: number, until: number): (at: number) => void {
    const voice = this.start(event, now, at, true);
    this.release(voice, until);
    return cancelledAt => this.cancel(voice, cancelledAt);
  }

  silence(now: number): void {
    for (const voice of this.slots) {
      if (voice) this.cancel(voice, now);
    }
  }

  private start(event: NoteOn, now: number, at: number, fast: boolean): Voice {
    const index = this.chooseSlot(now);
    const previous = this.slots[index];
    if (previous) this.cancel(previous, now);
    const harp = event.timbre === 'harp';
    this.stamp = (this.stamp % 1048575) + 1;
    const voice = {
      index, id: event.voice, startedAt: at, releaseAt: Infinity, freeAt: Infinity, fast,
      minDuration: fast ? 0 : harp ? 0.024 : 0.035,
    };
    this.slots[index] = voice;
    this.controls.write(index, {
      frequency: 440 * 2 ** ((event.note - 69) / 12),
      level: event.velocity / DEFAULT_VELOCITY,
      harp: Number(harp), fast: Number(fast), stamp: this.stamp, gate: 1,
    }, at);
    return voice;
  }

  private release(voice: Voice, requested: number): void {
    const minDuration = Math.max(voice.minDuration, this.controls.blockDuration);
    voice.releaseAt = Math.max(requested, voice.startedAt + minDuration);
    voice.freeAt = voice.releaseAt + (voice.fast ? 0.05 : 0.16) + this.controls.blockDuration;
    this.controls.write(voice.index, { gate: 0 }, voice.releaseAt);
    this.controls.write(voice.index, { level: 0 }, voice.freeAt - this.controls.blockDuration);
  }

  private chooseSlot(now: number): number {
    const free = this.slots.findIndex(voice => !voice || voice.freeAt <= now);
    if (free >= 0) return free;
    let oldest = this.slots[0]!;
    let releasing: Voice | undefined;
    for (const voice of this.slots) {
      if (!voice) continue;
      if (voice.startedAt < oldest.startedAt) oldest = voice;
      if (voice.releaseAt <= now && (!releasing || voice.releaseAt < releasing.releaseAt)) releasing = voice;
    }
    return (releasing ?? oldest).index;
  }

  private cancel(voice: Voice, at: number): void {
    if (this.slots[voice.index] !== voice) return;
    this.slots[voice.index] = undefined;
    if (this.held.get(voice.id) === voice) this.held.delete(voice.id);
    this.controls.cancel(voice.index, at);
  }
}
