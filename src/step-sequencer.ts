import type { NoteEvent } from './instrument.ts';
import type { TransportSnapshot } from './transport.ts';

export const LOOKAHEAD_MS = 40;

export type NoteAttack = Extract<NoteEvent, { type: 'noteOn' }>;
export type NoteRelease = Extract<NoteEvent, { type: 'noteOff' }>;
export type SequenceOutput = {
  scheduleAudio: (event: NoteAttack, at: number, until: number) => () => void;
  playMidi: (event: NoteEvent) => void;
};

export function nextGridStep(
  transport: Extract<TransportSnapshot, { bpm: number }>,
  division: number, now: number, lastStep = -Infinity,
) {
  const msPerBeat = 60_000 / transport.bpm;
  const index = Math.max(Math.ceil(transport.beat / division - 1e-8), lastStep + 1);
  return { index, at: now + Math.max(0, (index * division - transport.beat) * msPerBeat), msPerBeat };
}
