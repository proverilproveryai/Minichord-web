import { pitchEnergy } from '../state.ts';
import { pixelText } from '../glyphs.ts';
import { chordRoot, phaseOf, pitchClass, type Scene } from './types.ts';

export const atlas: Scene = {
  title: 'Атлас',
  legend: '12 ступеней · связь интервалов',
  background: 2,
  draw(d, { width, height, beat, state, motion, now }) {
    const { harmony, arp, attack } = state;
    const energy = pitchEnergy(state);
    const radius = Math.min(width * 0.35, height * 0.38);
    const x = width / 2;
    const y = height / 2;
    const chord = [...new Set(harmony.chord.map(pitchClass))].sort((a, b) => a - b);
    const root = chordRoot(harmony);
    const nodes = Array.from({ length: 12 }, (_, pitch) => {
      const angle = pitch * Math.PI / 6 - Math.PI / 2;
      return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius] as const;
    });
    const grid = Math.max(7, Math.floor(radius / 9));

    for (let gx = Math.round(x % grid); gx < width; gx += grid) {
      for (let gy = Math.round(y % grid); gy < height; gy += grid) {
        d.rect(gx, gy, 1, 1, 1);
      }
    }

    d.disk(x, y, radius, 2);
    d.disk(x, y, radius * 0.83, 1, 0.16);
    d.ring(x, y, radius, 0);
    d.ring(x, y, radius * 0.63, 1, 0.38);
    const [rootX, rootY] = nodes[root];
    d.line(x, y, rootX, rootY, Math.max(2, radius * 0.045), 1);

    for (let i = 0; i < chord.length; i++) {
      const [ax, ay] = nodes[chord[i]];
      const [bx, by] = nodes[chord[(i + 1) % chord.length]];
      d.line(ax, ay, bx, by, Math.max(2, radius * 0.045), 1);
      d.line(x, y, ax, ay, Math.max(1, radius * 0.02), 0, 0.35);
    }
    d.disk(x, y, radius * 0.22, 1);
    d.rect(x - radius * 0.075, y - radius * 0.075, radius * 0.15, radius * 0.15, 2);
    if (state.clock.snapshot.state === 'playing') {
      const pulse = motion ? phaseOf(beat) : 0;
      d.ring(x, y, radius * (1.1 + 0.13 * pulse), 1, 0.45 * (1 - 0.65 * pulse));
    }
    if (attack && motion && now - attack.at < 280) {
      const [ax, ay] = nodes[pitchClass(attack.note)];
      d.ring(ax, ay, radius * (0.13 + (now - attack.at) / 2200), 1, 0.5);
    }
    nodes.forEach(([nx, ny], pitch) => {
      const unit = Math.max(2, radius * 0.047);
      const size = unit * (pitch === root ? 2.2 : 1.5) + energy[pitch] * unit * 2;
      d.disk(nx, ny, size + 2, 2);
      if (chord.includes(pitch)) d.disk(nx, ny, size, pitch === root ? 1 : 0);
      else d.ring(nx, ny, size, 1, 0.75);
      if (energy[pitch]) d.disk(nx, ny, size, 1);
      if (arp && pitchClass(arp.note) === pitch) {
        d.rect(nx - size * 0.45, ny - size * 0.45, size * 0.9, size * 0.9, 2);
        d.ring(nx, ny, size + unit, 1);
      }
      const label = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][pitch];
      const labelScale = radius >= 105 ? 2 : 1;
      const labelX = x + (nx - x) * 1.24;
      const labelY = y + (ny - y) * 1.24;
      pixelText(d, label, labelX - (label.length * 4 - 1) * labelScale / 2, labelY - 2 * labelScale,
        labelScale, chord.includes(pitch) ? 0 : 1);
    });
  },
};
