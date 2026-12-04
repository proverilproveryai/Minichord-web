import type { Harmony, NoteEvent } from './instrument.ts';
import type { TransportSnapshot } from './transport.ts';

export type ArpStep = { index: number; division: number; note: number; at: number };

export type PerformanceEvent =
  | { type: 'chord'; at: number; harmony: Harmony }
  | { type: 'notes'; at: number; notes: readonly NoteEvent[] }
  | { type: 'transport'; at: number; snapshot: TransportSnapshot; arpArmed: boolean }
  | ({ type: 'arp' } & ArpStep)
  | { type: 'silence'; at: number };
