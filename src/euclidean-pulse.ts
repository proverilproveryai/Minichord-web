import { DEFAULT_VELOCITY, type PlayingWindow } from './instrument.ts';
import { LOOKAHEAD_MS, nextGridStep, type NoteAttack, type NoteRelease, type SequenceOutput } from './step-sequencer.ts';
import type { BarTiming, TransportSnapshot } from './transport.ts';

export const PULSE_RINGS = ['bass', 'middle', 'top'] as const;
export type PulseRing = (typeof PULSE_RINGS)[number];
export const PULSE_DEFAULTS = { steps: 8, bass: 3, middle: 2, top: 5 };
export const PULSE_AUTO_BARS = 4;
const DIVISION = 0.5;
const EPSILON = 1e-7;
const DEFAULT_ROTATIONS = { bass: 0, middle: 1, top: 2 };

const modulo = (value: number, divisor: number) => (value % divisor + divisor) % divisor;

export function euclideanHit(step: number, steps: number, pulses: number, rotation = 0): boolean {
  const count = Math.min(steps, pulses);
  return modulo(step - rotation, steps) * count % steps < count;
}

type PulseNote = { ring: PulseRing; attack: NoteAttack; release: NoteRelease; cancel: () => void };
type Pattern = { counts: Record<PulseRing, number>; rotations: Record<PulseRing, number> };
type Step = { index: number; at: number; until: number; notes: PulseNote[]; pattern?: Pattern; playedBeat: number };
type AutoClock = { revision: number; length: number; signature: string; due: number };

export class EuclideanPulse {
  readonly settings = { ...PULSE_DEFAULTS };
  private readonly rotations = { ...DEFAULT_ROTATIONS };
  private autoClock?: AutoClock;
  private autoPattern?: Pattern;
  private automatic = false;
  private interval = PULSE_AUTO_BARS;
  private octaveShift = 0;
  private playbackRevision?: number;
  patternRevision = 0;
  private readonly muted = new Set<PulseRing>();
  private enabled = false;
  private pitches: readonly (number | undefined)[] = [];
  private pending?: Step;
  private active?: Step;
  private revision?: number;
  private serial = 0;
  currentStep?: number;
  currentHits: readonly PulseRing[] = [];

  private readonly window: PlayingWindow;
  private readonly output: SequenceOutput;
  private readonly random: () => number;

  constructor(window: PlayingWindow, output: SequenceOutput, random = Math.random) {
    this.window = window;
    this.output = output;
    this.random = random;
  }

  get armed(): boolean { return this.enabled; }
  isMuted(ring: PulseRing): boolean { return this.muted.has(ring); }
  pitch(ring: PulseRing): number | undefined {
    const pitch = this.pitches[PULSE_RINGS.indexOf(ring)];
    return pitch === undefined ? undefined : pitch + this.octaveShift * 12;
  }

  get octave(): number { return this.octaveShift; }

  setOctave(value: number): void {
    const octave = Math.max(-2, Math.min(2, Math.round(value)));
    if (!Number.isFinite(octave) || this.octaveShift === octave) return;
    this.octaveShift = octave;
    this.invalidate();
  }

  get auto(): boolean { return this.automatic; }
  get everyBars(): number { return this.interval; }

  setAuto(enabled: boolean): void {
    if (enabled === this.automatic) return;
    this.automatic = enabled;
    this.resetAuto();
    this.invalidate();
  }

  setEveryBars(interval: number): void {
    if (!Number.isInteger(interval) || interval < 1 || interval > 16 || interval === this.interval) return;
    this.interval = interval;
    this.resetAuto();
    this.invalidate();
  }

  setSteps(steps: number): void {
    this.settings.steps = steps;
    for (const ring of PULSE_RINGS) this.settings[ring] = Math.min(steps, this.settings[ring]);
    this.autoPattern = undefined;
    this.invalidate();
  }

  generate(): void {
    this.applyPattern(this.randomPattern());
    this.autoPattern = undefined;
    this.invalidate();
  }

  hasHit(ring: PulseRing, step: number): boolean {
    return euclideanHit(step, this.settings.steps, this.settings[ring], this.rotations[ring]);
  }

  private randomPattern(): Pattern {
    const { steps } = this.settings;
    const counts = { bass: 0, middle: 0, top: 0 };
    const rotations = { ...DEFAULT_ROTATIONS };
    for (const ring of PULSE_RINGS) {
      counts[ring] = 1 + Math.floor(this.random() * (steps - 1));
      rotations[ring] = Math.floor(this.random() * steps);
    }
    const repeats = PULSE_RINGS.every(ring => Array.from({ length: steps }, (_, step) => step)
      .every(step => this.hasHit(ring, step) === euclideanHit(step, steps, counts[ring], rotations[ring])));
    if (repeats) rotations.bass = (rotations.bass + 1) % steps;
    return { counts, rotations };
  }

  private applyPattern(pattern: Pattern): void {
    Object.assign(this.settings, pattern.counts);
    Object.assign(this.rotations, pattern.rotations);
    this.patternRevision++;
  }

  setHarmony(chord: readonly number[]): void {
    const upper = [...new Set(chord.slice(1))].sort((a, b) => a - b);
    const pitches = [chord[0], upper.length > 1 ? upper[0] : undefined, upper.at(-1)];
    if (pitches.every((pitch, index) => this.pitches[index] === pitch)) return;
    this.pitches = pitches;
    this.invalidate();
  }

  setArmed(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.stop();
  }

  toggleRing(ring: PulseRing): void {
    if (this.muted.delete(ring)) {
      this.invalidate();
      return;
    }
    this.muted.add(ring);
    this.invalidate();
    const active = this.active;
    if (!active) return;
    for (const note of active.notes.filter(note => note.ring === ring)) {
      note.cancel();
      this.output.playMidi(note.release);
    }
    active.notes = active.notes.filter(note => note.ring !== ring);
    this.currentHits = this.currentHits.filter(hit => hit !== ring);
  }

  invalidate(): void {
    for (const note of this.pending?.notes ?? []) note.cancel();
    this.pending = undefined;
  }

  refreshPendingAudio(now: number): void {
    if (this.pending && this.pending.at > now) this.invalidate();
  }

  stop(): void {
    this.resetGrid();
    this.resetAuto();
    this.playbackRevision = undefined;
  }

  private resetGrid(): void {
    this.invalidate();
    this.finishActive(true);
    this.revision = this.currentStep = undefined;
    this.currentHits = [];
  }

  private resetAuto(): void {
    this.autoClock = undefined;
    this.autoPattern = undefined;
  }

  private alignAuto(bars: BarTiming, bpm: number): void {
    if (!this.auto || (this.autoClock?.revision === bars.revision && this.autoClock.signature === bars.signature)) return;
    // A transport packet at the bar line may already be a few milliseconds
    // old by the time the browser sees it.
    const edge = Math.min(bars.length / 16, LOOKAHEAD_MS * bpm / 60_000);
    const wait = bars.offset <= edge ? -bars.offset : bars.length - bars.offset;
    this.autoClock = { revision: bars.revision, length: bars.length, signature: bars.signature, due: bars.beat + wait + this.interval * bars.length };
    this.autoPattern = undefined;
    this.invalidate();
  }

  update(transport: TransportSnapshot, now: number): number | undefined {
    if (transport.state === 'lost') this.setArmed(false);
    if (!this.armed || transport.state !== 'playing') {
      this.stop();
      return;
    }
    const bars = transport.bars ?? {
      beat: transport.beat, revision: transport.revision, offset: modulo(transport.beat, 4), length: 4, signature: '4/4',
    };
    const wrapped = this.revision !== undefined && transport.revision !== this.revision
      && this.playbackRevision === bars.revision && transport.loop;
    if (this.revision !== transport.revision) {
      this.resetGrid();
      this.revision = transport.revision;
      this.playbackRevision = bars.revision;
    }
    this.alignAuto(bars, transport.bpm);
    this.sendDue(now);
    let { index, at, msPerBeat } = nextGridStep(transport, DIVISION, now, this.currentStep);
    if (wrapped) {
      const firstStep = Math.ceil(wrapped.start / DIVISION - EPSILON);
      if (firstStep < index && (transport.beat - firstStep * DIVISION) * msPerBeat <= LOOKAHEAD_MS) {
        index = firstStep;
        at = now;
      }
    }
    const stepBeat = index * DIVISION;
    const until = at + msPerBeat * DIVISION * 0.50;
    if (at - now > LOOKAHEAD_MS || (transport.loop && stepBeat >= transport.loop.start + transport.loop.length - EPSILON)) {
      this.invalidate();
    } else {
      this.prepare(index, at, until, bars.beat + stepBeat - transport.beat);
      this.sendDue(now);
    }
    return Math.min(this.pending?.at ?? Infinity, this.active?.until ?? Infinity);
  }

  private prepare(index: number, at: number, until: number, playedBeat: number): void {
    if (this.pending?.index === index && Math.abs(this.pending.at - at) < 3
        && Math.abs(this.pending.until - until) < 3) return;
    const pattern = this.autoClock && playedBeat >= this.autoClock.due - EPSILON
      ? this.autoPattern ??= this.randomPattern() : undefined;
    this.invalidate();
    const notes: PulseNote[] = [];
    for (const ring of PULSE_RINGS) {
      const note = this.pitch(ring);
      const hit = pattern ? euclideanHit(index, this.settings.steps, pattern.counts[ring], pattern.rotations[ring])
        : this.hasHit(ring, index);
      if (note === undefined || this.isMuted(ring) || !hit) continue;
      const voice = 'pulse:' + this.serial++;
      const attack: NoteAttack = { type: 'noteOn', window: this.window, voice, note, velocity: DEFAULT_VELOCITY, timbre: 'harp' };
      const release: NoteRelease = { type: 'noteOff', window: this.window, voice, note };
      notes.push({ ring, attack, release, cancel: this.output.scheduleAudio(attack, at, until) });
    }
    this.pending = { index, at, until, notes, pattern, playedBeat };
  }

  private sendDue(now: number): void {
    if (this.active && this.active.until <= now) this.finishActive(false);
    const step = this.pending;
    if (!step || step.at > now) return;
    this.pending = undefined;
    this.currentStep = step.index;
    this.currentHits = [];
    if (step.pattern && this.autoClock) {
      this.applyPattern(step.pattern);
      this.autoPattern = undefined;
      const interval = this.interval * this.autoClock.length;
      const periods = Math.max(1, Math.floor((step.playedBeat - this.autoClock.due + EPSILON) / interval) + 1);
      this.autoClock.due += interval * periods;
    }
    if (step.until <= now) {
      for (const note of step.notes) note.cancel();
      return;
    }
    this.finishActive(false);
    for (const note of step.notes) this.output.playMidi(note.attack);
    this.currentHits = step.notes.map(note => note.ring);
    if (step.notes.length) this.active = step;
  }

  private finishActive(cancelAudio: boolean): void {
    for (const note of this.active?.notes ?? []) {
      if (cancelAudio) note.cancel();
      this.output.playMidi(note.release);
    }
    this.active = undefined;
  }
}
