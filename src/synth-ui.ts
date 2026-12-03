import type { Synth } from './audio.ts';
import { percent, type PerformanceKnobs } from './performance-knobs.ts';
import { MODELS, OPEN_CUTOFF, type Modulation, type SynthModel, type SynthSlot } from './synth-patch.ts';

const names = { classic: 'Классика', sine: 'Синус', triangle: 'Треугольник', guitar: 'Электрогитара' };
const cutoffAt = (percent: number) => Math.round(200 * (OPEN_CUTOFF / 200) ** (percent / 100));
const cutoffPosition = (hertz: number) => 100 * Math.log(hertz / 200) / Math.log(OPEN_CUTOFF / 200);

function choice(labelText: string, values: readonly (readonly [string, string])[], host: HTMLElement): HTMLSelectElement {
  const label = document.createElement('label');
  label.textContent = labelText;
  const select = document.createElement('select');
  for (const [value, name] of values) select.add(new Option(name, value));
  label.append(select);
  host.append(label);
  return select;
}

function parameters(host: HTMLElement): HTMLDivElement {
  const group = document.createElement('div');
  group.className = 'synth-parameters';
  host.append(group);
  return group;
}

export function mountSynthEditor(
  host: HTMLElement, synth: Synth, slot: SynthSlot, knobs: PerformanceKnobs, modelChanged: () => void,
): void {
  const patch = synth.patches[slot];
  const model = choice('Тембр', MODELS.map(id => [id, names[id]]), host);
  const message = document.createElement('p');
  message.className = 'synth-status';
  message.setAttribute('role', 'status');
  host.append(message);
  const groups = new Map<SynthModel, HTMLElement>();
  const envelopeControls = [
    ['attack', 'Атака', 20], ['decay', 'Спад', 25], ['sustain', 'Сустейн', 0], ['release', 'Релиз', 20],
  ] as const;

  for (const id of ['classic', 'sine', 'triangle'] as const) {
    const group = parameters(host);
    groups.set(id, group);
    for (const [key, label, min] of envelopeControls) {
      knobs.add(group, {
        id: slot + '.' + id + '.' + key, label, name: label + ' ' + slot, model: names[id],
        min, max: 400, format: percent, active: () => patch.model === id,
        read: () => patch.envelopes[id][key],
        write: value => { patch.envelopes[id][key] = value; },
      });
    }
  }

  const strings = parameters(host);
  groups.set('guitar', strings);
  const stringControls = [
    ['brightness', 'Яркость щипка', 1200, 8000, 50, (v: number) => v + ' Гц'],
    ['ring', 'Длительность звона', 0.2, 4, 0.05, (v: number) => v + ' с'],
    ['damping', 'Глушение', 25, 400, 5, (v: number) => v + ' мс'],
    ['drive', 'Перегруз', 0, 100, 1, percent],
  ] as const;
  for (const [key, label, min, max, step, format] of stringControls) {
    knobs.add(strings, {
      id: slot + '.guitar.' + key, label, name: label + ' ' + slot, model: names.guitar,
      min, max, step, format, active: () => patch.model === 'guitar',
      read: () => patch.guitar[key], write: value => { patch.guitar[key] = value; },
    });
  }

  const tone = parameters(host);
  knobs.add(tone, {
    id: slot + '.cutoff', label: 'Частота среза', name: 'Срез ' + slot, min: 0, max: 100,
    read: () => cutoffPosition(patch.tone.cutoff),
    write: value => {
      patch.tone.cutoff = cutoffAt(value);
      synth.updateTone(slot);
    },
    format: value => cutoffAt(value) + ' Гц',
  });
  const toneControls = [
    ['resonance', 'Резонанс', 0.707, 2.507, 0.1, (v: number) => v.toFixed(2)],
    ['rate', 'Скорость LFO', 0.1, 5, 0.1, (v: number) => v.toFixed(1) + ' Гц'],
    ['depth', 'Глубина LFO', 0, 100, 1, percent],
  ] as const;
  for (const [key, label, min, max, step, format] of toneControls) {
    knobs.add(tone, {
      id: slot + '.' + key, label, name: label + ' ' + slot, min, max, step, format,
      read: () => patch.tone[key], write: value => {
        patch.tone[key] = value;
        synth.updateTone(slot);
      },
    });
  }

  const destination = choice('Модуляция', [['chorus', 'Хорус'], ['filter', 'Фильтр']], host);
  destination.value = patch.tone.modulation;
  destination.addEventListener('change', () => {
    patch.tone.modulation = destination.value as Modulation;
    synth.updateTone(slot);
  });

  function refresh(): void {
    model.value = patch.model;
    for (const [id, group] of groups) group.hidden = id !== patch.model;
    knobs.refresh();
  }

  model.addEventListener('change', async () => {
    const next = model.value as SynthModel;
    model.disabled = true;
    message.textContent = next === 'guitar' ? 'Загрузка электрогитары…' : '';
    try {
      await synth.selectModel(slot, next);
      modelChanged();
      message.textContent = '';
    } catch {
      message.textContent = 'Не удалось загрузить электрогитару. Попробуйте выбрать её ещё раз.';
    } finally {
      model.disabled = false;
      refresh();
    }
  });
  refresh();
}
