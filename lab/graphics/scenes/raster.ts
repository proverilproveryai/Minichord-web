import { pitchEnergy } from '../state.ts';
import { chordRoot, phaseOf, pitchClass, type Scene } from './types.ts';

export const raster: Scene = {
  title: 'Растр',
  legend: '12 полос · плотность атаки',
  background: 1,
  draw(d, { width, height, beat, state, motion, now }) {
    const energy = pitchEnergy(state);
    const root = chordRoot(state.harmony);
    const chord = state.harmony.chord.map(pitchClass);
    const step = state.arp;
    const scan = phaseOf(beat);
    const unit = Math.max(3, Math.floor(height / 48));
    const gap = Math.max(2, unit);
    const band = height / 12;
    const columns = Math.min(42, Math.max(15, Math.floor(width / (4 * unit))));
    const cell = width / columns;

    for (let pitch = 0; pitch < 12; pitch++) {
      const y = Math.floor(pitch * band);
      const accent = chord.includes(pitch);
      const active = energy[pitch];
      const attack = state.attack;
      const decay = motion && attack && pitchClass(attack.note) === pitch
        ? Math.max(0, 1 - (now - attack.at) / 280) * attack.velocity / 127 : 0;
      const force = Math.max(active, decay);
      d.rect(0, y, width, 1, 0, 0.45);
      for (let col = 0; col < columns; col++) {
        const index = col + root + (step?.index ?? 0);
        const shape = (index * (pitch + 3) + state.harmony.mask * 3 + pitch * 7) % 17;
        const hx = Math.floor(col * cell);
        const tall = Math.max(2, Math.floor((band - 2) * (shape % 3 + 1) / 3));
        const hxWidth = Math.max(1, Math.floor(cell) - gap);
        if (shape < 4 || (accent && shape < 12)) {
          d.rect(hx, y + 1, hxWidth, tall, accent ? 2 : 0, accent ? 0.52 : 0.72);
        }
        if (force && shape < 15) d.rect(hx, y + 1, hxWidth, band - 2, 2, 0.25 + force * 0.75);
        if (step && pitchClass(step.note) === pitch && col % 4 === step.index % 4) {
          d.rect(hx, y + band - unit, hxWidth, unit - 1, 2);
        }
      }
      if (accent) d.rect(0, y + 1, unit * 2, band - 2, 2);
    }

    const cursor = Math.floor(scan * columns) * cell;
    if ('beat' in state.clock.snapshot) {
      d.rect(cursor, 0, 2, height, 2, 0.76);
      d.rect(cursor, 0, cell, unit, 2);
      d.rect(cursor, height - unit, cell, unit, 2);
    }
  },
};
