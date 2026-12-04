import { pixelText } from '../glyphs.ts';
import { pitchEnergy } from '../state.ts';
import { chordRoot, phaseOf, pitchClass, type Scene } from './types.ts';

const pitches = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const turn = Math.PI * 2;

export const performanceAtlas: Scene = {
  title: 'Atlas',
  legend: 'Интервалы',
  background: 2,
  draw(d, { width, height, beat, state, motion, now }) {
    const centerX = width / 2;
    const centerY = height / 2;
    const radius = Math.min(width, height) * 0.36;
    const point = (fraction: number, distance = radius) => {
      const angle = fraction * turn - Math.PI / 2;
      return [centerX + Math.cos(angle) * distance, centerY + Math.sin(angle) * distance] as const;
    };
    const nodes = pitches.map((_, pitch) => point(pitch / 12));
    const tones = [...new Set(state.harmony.chord.map(pitchClass))].sort((a, b) => a - b);
    const root = chordRoot(state.harmony);
    const energy = pitchEnergy(state);
    const showLabels = radius >= 31;
    const stroke = radius >= 85 ? 2 : 1.4;
    const orbit = radius * 1.15;

    const tickCount = showLabels ? 48 : 12;
    for (let tick = 0; tick < tickCount; tick++) {
      const step = tick / tickCount;
      const marker = tick % (tickCount / 4) === 0;
      d.line(...point(step, orbit), ...point(step, orbit - (marker ? 4 : 2)), 1, 0, marker ? 1 : 0.55);
      d.line(...point(step, radius * 0.97), ...point((tick + 1) / tickCount, radius * 0.97), 1, 0, 0.35);
    }

    const { state: transport } = state.clock.snapshot;
    if (transport === 'playing' || transport === 'stopped') {
      const phase = phaseOf(beat);
      const tail = Math.min(phase, 0.17);
      const segments = Math.ceil(tail * 72);
      for (let segment = 0; segment < segments; segment++) {
        const from = phase - tail + tail * segment / segments;
        const to = phase - tail + tail * (segment + 1) / segments;
        d.line(...point(from, orbit), ...point(to, orbit), stroke + 1, 1, 0.25 + 0.75 * (segment + 1) / segments);
      }
      d.disk(...point(phase, orbit), stroke + 0.8, 1);
    }

    tones.forEach((pitch, index) => {
      d.line(...nodes[pitch], ...nodes[tones[(index + 1) % tones.length]], stroke, 1);
    });

    nodes.forEach(([x, y], pitch) => {
      const isRoot = pitch === root;
      const isTone = tones.includes(pitch);
      const size = stroke + (isRoot ? 2 : isTone ? 1 : 0) + energy[pitch] * 2;
      const attack = state.attack;
      const age = attack && now - attack.at;
      if (motion && attack && pitchClass(attack.note) === pitch && age !== undefined && age >= 0 && age < 240) {
        const progress = age / 240;
        const growth = (1 - (1 - progress) ** 2) * (2 + 5 * attack.velocity / 127);
        d.ring(x, y, size + 2 + growth, 1, (1 - progress) * 0.6);
      }
      d.disk(x, y, size + 1, 2);
      d.disk(x, y, size, isRoot || energy[pitch] ? 1 : 0, isTone || energy[pitch] ? 1 : 0.75);
      if (state.arp && pitchClass(state.arp.note) === pitch) {
        const [mx, my] = point(pitch / 12, radius * 0.83);
        d.rect(mx - 2, my - 2, 4, 4, 1);
      }
      if (showLabels) {
        const label = pitches[pitch];
        const scale = radius >= 104 ? 2 : 1;
        const [lx, ly] = point(pitch / 12, radius * 1.26);
        pixelText(d, label, lx - (label.length * 4 - 1) * scale / 2, ly - 2 * scale, scale, isRoot ? 1 : 0);
      }
    });
  },
};
