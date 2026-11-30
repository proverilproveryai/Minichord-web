export const ROOTS = [
  { name: 'F', semitone: 5 }, { name: 'C', semitone: 0 },
  { name: 'G', semitone: 7 }, { name: 'D', semitone: 2 },
  { name: 'A', semitone: 9 }, { name: 'E', semitone: 4 },
  { name: 'B', semitone: 11 },
] as const;

export const ROWS = [
  { label: 'Maj', mask: 1 },
  { label: 'Min', mask: 2 },
  { label: '7', mask: 4 },
] as const;

export const CHORDS = {
  1: { suffix: '', offsets: [0, 4, 7, 12] },
  2: { suffix: 'm', offsets: [0, 3, 7, 12] },
  3: { suffix: 'dim', offsets: [0, 3, 6, 12] },
  4: { suffix: '7', offsets: [0, 4, 10, 7] },
  5: { suffix: 'maj7', offsets: [0, 4, 11, 7] },
  6: { suffix: 'm7', offsets: [0, 3, 10, 7] },
  7: { suffix: 'aug', offsets: [0, 4, 8, 12] },
} as const;

const PITCH_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

export const STRING_COUNT = 12;
export const nameOfPitch = (note: number) => PITCH_NAMES[note % 12];

export type ChordMask = keyof typeof CHORDS;
export type RowMask = (typeof ROWS)[number]['mask'];
export type Part = 'chord' | 'harp';
export type NoteEvent = {
  type: 'noteOn' | 'noteOff';
  voice: string;
  part: Part;
  note: number;
};

export type Harmony = {
  column: number;
  mask: ChordMask;
  sharp: boolean;
  slash: number | null;
  label: string;
  chord: readonly number[];
  harp: readonly number[];
};

type Control = { kind: 'chord'; column: number; row: RowMask } | { kind: 'sharp' };
type StringVoice = { string: number; note: number };
type Input =
  | { type: 'down'; id: string; control: Control }
  | { type: 'string'; id: string; string: number }
  | { type: 'up'; id: string }
  | { type: 'hold'; enabled: boolean }
  | { type: 'silence' };

export function resolveHarmony(column: number, mask: ChordMask, sharp: boolean, slash: number | null): Harmony {
  const root = ROOTS[column].semitone + Number(sharp);
  const bass = slash === null ? root : ROOTS[slash].semitone + Number(sharp);
  const { suffix, offsets } = CHORDS[mask];
  const relative = [bass, ...offsets.slice(1).map(offset => root + offset)];
  const chord = relative.map(note => 48 + note);
  const harp = Array.from({ length: STRING_COUNT }, (_, index) =>
    60 + relative[index % 3] + Math.floor(index / 3) * 12);
  const label = nameOfPitch(root) + suffix + (slash === null ? '' : '/' + nameOfPitch(bass));
  return { column, mask, sharp, slash, label, chord, harp };
}

export class Instrument {
  harmony = resolveHarmony(1, 1, false, null);
  hold = false;
  private controls = new Map<string, Control>();
  private strings = new Map<string, StringVoice>();
  private chord: readonly number[] = [];
  private rootColumn: number | null = null;

  dispatch(input: Input): NoteEvent[] {
    const events: NoteEvent[] = [];
    switch (input.type) {
      case 'down':
        if (this.controls.has(input.id) || this.strings.has(input.id)) break;
        this.controls.set(input.id, input.control);
        if (input.control.kind === 'chord' && this.rootColumn === null) {
          this.rootColumn = input.control.column;
        }
        this.applyHarmony(events);
        break;
      case 'string': {
        const previous = this.strings.get(input.id);
        if (this.controls.has(input.id) || previous?.string === input.string) break;
        this.releaseString(input.id, events);
        const note = this.harmony.harp[input.string];
        if (note === undefined) break;
        this.strings.set(input.id, { string: input.string, note });
        events.push({ type: 'noteOn', voice: input.id, part: 'harp', note });
        break;
      }
      case 'up':
        this.releaseString(input.id, events);
        if (!this.controls.delete(input.id)) break;
        if (!this.hasChordButton(this.rootColumn)) this.rootColumn = null;
        if (!this.hold && !this.hasChordButton()) this.setChord([], events);
        break;
      case 'hold':
        this.hold = input.enabled;
        if (!this.hold) {
          for (const [id, control] of this.controls) {
            if (control.kind === 'chord') this.controls.delete(id);
          }
          this.rootColumn = null;
          this.setChord([], events);
        }
        break;
      case 'silence':
        this.hold = false;
        this.controls.clear();
        this.rootColumn = null;
        this.setChord([], events);
        for (const id of this.strings.keys()) this.releaseString(id, events);
        break;
    }
    return events;
  }

  private hasChordButton(column?: number | null): boolean {
    for (const control of this.controls.values()) {
      if (control.kind === 'chord' && (column === undefined || control.column === column)) return true;
    }
    return false;
  }

  private applyHarmony(events: NoteEvent[]): void {
    if (this.rootColumn === null) return;
    let mask = 0;
    let sharp = false;
    let slash: number | null = null;
    for (const control of this.controls.values()) {
      if (control.kind === 'sharp') sharp = true;
      else if (control.column === this.rootColumn) mask |= control.row;
      else if (slash === null || control.column > slash) slash = control.column;
    }
    if (!mask) return;
    this.harmony = resolveHarmony(this.rootColumn, mask as ChordMask, sharp, slash);
    this.setChord(this.harmony.chord, events);
  }

  private setChord(next: readonly number[], events: NoteEvent[]): void {
    this.chord.forEach((note, slot) => {
      if (next[slot] !== note) events.push({ type: 'noteOff', voice: String(slot), part: 'chord', note });
    });
    next.forEach((note, slot) => {
      if (this.chord[slot] !== note) events.push({ type: 'noteOn', voice: String(slot), part: 'chord', note });
    });
    this.chord = next;
  }

  private releaseString(id: string, events: NoteEvent[]): void {
    const voice = this.strings.get(id);
    if (!voice) return;
    this.strings.delete(id);
    events.push({ type: 'noteOff', voice: id, part: 'harp', note: voice.note });
  }
}
