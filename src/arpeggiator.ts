import { DEFAULT_VELOCITY, type NoteEvent, type PlayingWindow } from './instrument.ts';
import type { TransportSnapshot } from './transport.ts';

export const ARP_DIVISIONS = [1, 0.5, 0.25, 1 / 3] as const;
const LOOKAHEAD_MS = 40;
const GRID_EPSILON = 1e-8;

type Attack = Extract<NoteEvent, { type: 'noteOn' }>;
type Release = Extract<NoteEvent, { type: 'noteOff' }>;
type Step = { index: number; at: number; until: number; attack: Attack; release: Release; cancelAudio: () => void };
type ArpOutput = {
  scheduleAudio: (event: Attack, at: number, until: number) => () => void;
  playMidi: (event: NoteEvent) => void;
};

export function arpPitches(chord: readonly number[], octaves: number, direction: number): number[] {
  const pitched = Array.from({ length: octaves }, (_, octave) => chord.map(note => note + octave * 12)).flat();
  const notes = [...new Set(pitched)].sort((a, b) => a - b);
  if (direction === 1) return notes.reverse();
  if (direction === 2) return notes.concat(notes.slice(1, -1).reverse());
  return notes;
}

export class Arpeggiator {
  readonly settings = { direction: 0, octaves: 1, division: 1, gate: 50 };
  private enabled = false;
  private readonly slot: PlayingWindow;
  private readonly output: ArpOutput;
  private revision?: number;
  private division?: number;
  private firstStep?: number;
  private lastStep?: number;
  private serial = 0;
  private pending?: Step;
  private active?: Step;

  constructor(slot: PlayingWindow, output: ArpOutput) {
    this.slot = slot;
    this.output = output;
  }

  get armed(): boolean { return this.enabled; }

  setArmed(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.stop();
  }

  stop(): void {
    this.cancelPending();
    if (this.active) {
      this.active.cancelAudio();
      this.output.playMidi(this.active.release);
      this.active = undefined;
    }
    this.firstStep = this.lastStep = this.revision = this.division = undefined;
  }

  update(transport: TransportSnapshot, now: number, chord: readonly number[]): number | undefined {
    if (transport.state === 'lost') this.setArmed(false);
    if (!this.armed || transport.state !== 'playing') {
      this.stop();
      return;
    }

    const division = ARP_DIVISIONS[this.settings.division];
    if (transport.revision !== this.revision || division !== this.division) {
      this.stop();
      this.revision = transport.revision;
      this.division = division;
    }

    this.sendDue(now);
    const stepAtOrAfterBeat = Math.ceil(transport.beat / division - GRID_EPSILON);
    const index = Math.max(stepAtOrAfterBeat, (this.lastStep ?? -Infinity) + 1);
    const msPerBeat = 60_000 / transport.bpm;
    const at = now + Math.max(0, (index * division - transport.beat) * msPerBeat);
    if (at - now <= LOOKAHEAD_MS) {
      const firstStep = this.firstStep ?? index;
      const pitches = arpPitches(chord, this.settings.octaves, this.settings.direction);
      const note = pitches[(index - firstStep) % pitches.length];
      const duration = division * msPerBeat * this.settings.gate / 100;
      this.prepare(index, note, at, duration);
      this.sendDue(now);
    } else {
      this.cancelPending();
    }

    return Math.min(this.pending?.at ?? Infinity, this.active?.until ?? Infinity);
  }

  private prepare(index: number, note: number, at: number, duration: number): void {
    const pending = this.pending;
    if (pending && pending.index === index && pending.attack.note === note
        && Math.abs(pending.at - at) < 3 && Math.abs(pending.until - at - duration) < 3) return;
    this.cancelPending();
    const voice = 'arp:' + this.serial++;
    const attack: Attack = { type: 'noteOn', window: this.slot, voice, note, timbre: 'harp', velocity: DEFAULT_VELOCITY };
    const release: Release = { type: 'noteOff', window: this.slot, voice, note };
    const until = at + duration;
    this.pending = { index, at, until, attack, release, cancelAudio: this.output.scheduleAudio(attack, at, until) };
  }

  private sendDue(now: number): void {
    const step = this.pending;
    if (this.active && (this.active.until <= now || (step && step.at <= now))) {
      this.output.playMidi(this.active.release);
      this.active = undefined;
    }
    if (!step || step.at > now) return;
    this.pending = undefined;
    this.lastStep = step.index;
    if (step.until <= now) return;
    this.firstStep ??= step.index;
    this.output.playMidi(step.attack);
    this.active = step;
  }

  private cancelPending(): void {
    this.pending?.cancelAudio();
    this.pending = undefined;
  }
}
