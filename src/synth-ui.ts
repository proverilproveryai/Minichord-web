import type { Synth } from './audio.ts';
import { MODELS, OPEN_CUTOFF, type Modulation, type OscillatorModel, type SynthModel, type SynthSlot } from './synth-patch.ts';

const names = { classic: 'Классика', sine: 'Синус', triangle: 'Треугольник', guitar: 'Электрогитара' };
const cutoffAt = (percent: number) => Math.round(200 * (OPEN_CUTOFF / 200) ** (percent / 100));
const cutoffPosition = (hertz: number) => 100 * Math.log(hertz / 200) / Math.log(OPEN_CUTOFF / 200);
const percent = (value: number) => value + ' %';

function choice(labelText: string, values: readonly (readonly [string, string])[], host: HTMLElement): HTMLSelectElement {
  const label = document.createElement('label');
  label.textContent = labelText;
  const select = document.createElement('select');
  for (const [value, name] of values) select.add(new Option(name, value));
  label.append(select);
  host.append(label);
  return select;
}

function range(
  host: HTMLElement, name: string, min: number, max: number, step: number,
  read: () => number, write: (value: number) => void, format: (value: number) => string = String,
): () => void {
  const label = document.createElement('label');
  const caption = document.createElement('span');
  caption.className = 'synth-parameter-name';
  caption.textContent = name;
  const value = document.createElement('output');
  value.setAttribute('aria-hidden', 'true');
  caption.append(value);
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  label.append(caption, input);
  host.append(label);

  function refresh(): void {
    input.value = String(read());
    const text = format(input.valueAsNumber);
    value.value = text;
    input.setAttribute('aria-valuetext', text);
  }

  input.addEventListener('input', () => {
    write(input.valueAsNumber);
    refresh();
  });
  refresh();
  return refresh;
}

function parameters(host: HTMLElement): HTMLDivElement {
  const group = document.createElement('div');
  group.className = 'synth-parameters';
  host.append(group);
  return group;
}

export function mountSynthEditor(host: HTMLElement, synth: Synth, slot: SynthSlot, modelChanged: () => void): void {
  const patch = synth.patches[slot];
  const model = choice('Тембр', MODELS.map(id => [id, names[id]]), host);
  const message = document.createElement('p');
  message.className = 'synth-status';
  message.setAttribute('role', 'status');
  host.append(message);
  const envelope = parameters(host);
  const strings = parameters(host);
  const tone = parameters(host);

  let oscillator: OscillatorModel = patch.model === 'guitar' ? 'classic' : patch.model;
  const envelopeControls = [
    ['attack', 'Атака', 20], ['decay', 'Спад', 25], ['sustain', 'Сустейн', 0], ['release', 'Релиз', 20],
  ] as const;
  const refreshEnvelope = envelopeControls.map(([key, name, min]) => range(envelope, name, min, 400, 1,
    () => patch.envelopes[oscillator][key], value => { patch.envelopes[oscillator][key] = value; }, percent));

  const stringControls = [
    ['brightness', 'Яркость щипка', 1200, 8000, 50, (v: number) => v + ' Гц'],
    ['ring', 'Длительность звона', 0.2, 4, 0.05, (v: number) => v + ' с'],
    ['damping', 'Глушение', 25, 400, 5, (v: number) => v + ' мс'],
    ['drive', 'Перегруз', 0, 100, 1, percent],
  ] as const;
  for (const [key, name, min, max, step, format] of stringControls) {
    range(strings, name, min, max, step, () => patch.guitar[key], value => { patch.guitar[key] = value; }, format);
  }
  range(tone, 'Частота среза', 0, 100, 1, () => cutoffPosition(patch.tone.cutoff), value => {
    patch.tone.cutoff = cutoffAt(value);
    synth.updateTone(slot);
  }, value => cutoffAt(value) + ' Гц');
  range(tone, 'Резонанс', 0.707, 2.507, 0.1, () => patch.tone.resonance, value => {
    patch.tone.resonance = value;
    synth.updateTone(slot);
  }, value => value.toFixed(2));
  const destination = choice('Модуляция', [['chorus', 'Хорус'], ['filter', 'Фильтр']], tone);
  destination.value = patch.tone.modulation;
  destination.addEventListener('change', () => {
    patch.tone.modulation = destination.value as Modulation;
    synth.updateTone(slot);
  });
  range(tone, 'Скорость LFO', 0.1, 5, 0.1, () => patch.tone.rate, value => {
    patch.tone.rate = value;
    synth.updateTone(slot);
  }, value => value.toFixed(1) + ' Гц');
  range(tone, 'Глубина LFO', 0, 100, 1, () => patch.tone.depth, value => {
    patch.tone.depth = value;
    synth.updateTone(slot);
  }, percent);

  function refresh(): void {
    model.value = patch.model;
    envelope.hidden = patch.model === 'guitar';
    strings.hidden = patch.model !== 'guitar';
    if (patch.model !== 'guitar') {
      oscillator = patch.model;
      for (const update of refreshEnvelope) update();
    }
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
