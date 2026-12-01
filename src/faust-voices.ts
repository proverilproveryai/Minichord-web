import { DEFAULT_VELOCITY, type NoteEvent } from './instrument.ts';
import { FAUST_VOICES, type FaustVoiceControls } from './faust-audio.ts';

type NoteOn = Extract<NoteEvent, { type: 'noteOn' }>;
const FADE_SECONDS = 0.005;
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
  private readonly reusableAt = new Array<number>(FAUST_VOICES).fill(0);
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
    const index = this.chooseSlot(now, at);
    const previous = this.slots[index];
    if (previous) this.cancel(previous, now);
    const startedAt = Math.max(at, this.reusableAt[index]);
    const harp = event.timbre === 'harp';
    this.stamp = (this.stamp % 1048575) + 1;
    const voice = {
      index, id: event.voice, startedAt, releaseAt: Infinity, freeAt: Infinity, fast,
      minDuration: fast ? 0 : harp ? 0.024 : 0.035,
    };
    this.slots[index] = voice;
    this.controls.write(index, {
      frequency: 440 * 2 ** ((event.note - 69) / 12),
      level: event.velocity / DEFAULT_VELOCITY,
      harp: Number(harp), fast: Number(fast), stamp: this.stamp, gate: 1, cut: 0,
    }, startedAt);
    return voice;
  }

  private release(voice: Voice, requested: number): void {
    const minDuration = Math.max(voice.minDuration, this.controls.blockDuration);
    voice.releaseAt = Math.max(requested, voice.startedAt + minDuration);
    const tailEnd = voice.releaseAt + (voice.fast ? 0.05 : 0.16);
    voice.freeAt = tailEnd + FADE_SECONDS + this.controls.blockDuration;
    this.controls.write(voice.index, { gate: 0 }, voice.releaseAt);
    this.controls.write(voice.index, { cut: 1 }, tailEnd);
  }

  private chooseSlot(now: number, at: number): number {
    const free = this.slots.findIndex((voice, index) => this.reusableAt[index] <= at && (!voice || voice.freeAt <= now));
    if (free >= 0) return free;
    let cooling = -1;
    let oldest: Voice | undefined;
    let releasing: Voice | undefined;
    for (const [index, voice] of this.slots.entries()) {
      if (!voice) {
        if (cooling < 0 || this.reusableAt[index] < this.reusableAt[cooling]) cooling = index;
        continue;
      }
      if (!oldest || voice.startedAt < oldest.startedAt) oldest = voice;
      if (voice.releaseAt <= now && (!releasing || voice.releaseAt < releasing.releaseAt)) releasing = voice;
    }
    return cooling >= 0 ? cooling : (releasing ?? oldest)!.index;
  }

  private cancel(voice: Voice, at: number): void {
    if (this.slots[voice.index] !== voice) return;
    this.slots[voice.index] = undefined;
    const block = this.controls.blockDuration;
    if (voice.startedAt <= at + block && voice.freeAt > at) {
      this.reusableAt[voice.index] = at + FADE_SECONDS + block;
    }
    if (this.held.get(voice.id) === voice) this.held.delete(voice.id);
    this.controls.cancel(voice.index, at);
  }
}
