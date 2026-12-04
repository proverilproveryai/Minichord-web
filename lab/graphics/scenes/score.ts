import { pixelText } from '../glyphs.ts';
import { chordRoot, phaseOf, pitchClass, type Scene } from './types.ts';

export const score: Scene = {
  title: 'Партитура',
  legend: 'Высота × время · 8 долей',
  background: 0,
  draw(d, { width, height, beat, state }) {
    const left = Math.max(12, width * 0.05);
    const right = width - left;
    const top = height * 0.12;
    const bottom = height * 0.88;
    const visible = state.notes.filter(note => (note.to ?? beat) >= beat - 8 && note.from <= beat + 0.12);
    const pitches = [...state.harmony.chord, ...visible.map(note => note.note)];
    const lowest = Math.floor(Math.min(...pitches) / 12) * 12;
    const highest = Math.max(lowest + 36, Math.ceil((Math.max(...pitches) + 1) / 12) * 12);
    const lane = (bottom - top) / (highest - lowest);
    const playhead = right - (right - left) * 0.19;
    const spacing = (playhead - left) / 8;
    const x = (time: number) => playhead + (time - beat) * spacing;
    const y = (note: number) => bottom - (note - lowest) * lane;
    const harmony = new Set(state.harmony.chord.map(pitchClass));

    const rootPitch = chordRoot(state.harmony);
    for (let pitch = lowest; pitch <= highest; pitch++) {
      const yy = y(pitch);
      const pitchType = pitchClass(pitch);
      const root = pitchType === rootPitch;
      d.rect(left, yy, right - left, root ? 2 : 1, 2, root ? 0.50 : 0.15);
      if (harmony.has(pitchType)) d.rect(Math.max(8, left * 0.61), yy - 1, left * 0.37, 3, 1);
      if (pitchType === 0) pixelText(d, 'C' + (pitch / 12 - 1), left * 0.13, yy - 2, 1, 2);
    }
    for (let tick = Math.floor(beat - 8); tick < beat + 3; tick++) {
      const xx = x(tick);
      if (xx >= left && xx < right) d.rect(xx, top, tick % 4 === 0 ? 2 : 1, bottom - top, 2, tick % 4 === 0 ? 0.70 : 0.22);
    }

    const rulerY = top * 0.54;
    d.rect(left, rulerY, right - left, 1, 2, 0.58);
    for (let mark = 0; mark < 40; mark++) {
      const step = (Math.floor(beat) - 8) + mark / 4;
      const xx = x(step);
      if (xx >= left && xx < right) d.rect(xx, rulerY - (mark % 4 === 0 ? 4 : 2), 1, 6, 2, 0.7);
    }

    d.rect(playhead, top, 2, bottom - top + lane, 2, 0.8);
    if (state.clock.snapshot.state === 'playing') {
      d.rect(playhead - 5, rulerY - 5, 11, 11, 2, 1 - 0.5 * phaseOf(beat));
    }

    for (const note of visible) {
      const end = note.to ?? beat;
      const from = Math.max(left, x(note.from) - 2);
      const to = Math.max(from + 4, x(end));
      const thickness = Math.max(2, lane * (0.5 + note.velocity / 90));
      const yy = y(note.note) - thickness / 2;
      d.rect(from, yy, Math.min(to, right) - from, thickness, note.window === 'upper' ? 1 : 2);
      d.rect(from, yy, Math.min(to, right) - from, thickness, 2, note.window === 'upper' ? 0.35 : 0.12);
      if (note.to === undefined) d.rect(playhead - 1, yy - 1, 7, thickness + 2, 2);
    }

    const step = state.arp;
    if (step) {
      const xx = Math.max(left, x(step.index * step.division));
      if (xx <= right) {
        d.rect(xx, top, 2, bottom - top, 1, 0.72);
        d.rect(xx - 3, y(step.note) - 3, 7, 7, 2);
      }
    }
  },
};
