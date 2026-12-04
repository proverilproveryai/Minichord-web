import {
  FILTER_DEFAULTS, FILTER_MAX, FILTER_MIN, LFO_BEATS, LFO_WAVES, filterResponse, filterSweep, lfoSample,
  type FilterSettings,
} from './filter.ts';
import { createKnob } from './module-knobs.ts';

const floor = -42;
const ceiling = 21;
const frequencies = Array.from({ length: 193 }, (_, i) => FILTER_MIN * (FILTER_MAX / FILTER_MIN) ** (i / 192));

export function mountFilterEditor(
  host: HTMLElement, read: () => FilterSettings, update: () => void, sampleRate: () => number,
) {
  host.classList.add('filter-editor');
  host.innerHTML = `
    <div class="filter-response">
      <canvas width="640" height="196" role="img" aria-label="Амплитудно-частотная характеристика"></canvas>
      <div class="filter-scale" aria-hidden="true"><span>20 Гц</span><span>200</span><span>2 кГц</span><span>18 кГц</span></div>
    </div>
    <div class="filter-controls">
      <label>Тип <select aria-label="Тип фильтра">
        <option value="bypass">Bypass</option><option value="lowpass">LP</option><option value="highpass">HP</option>
      </select></label>
      <div class="filter-knobs"></div>
    </div>
    <details class="filter-lfo">
      <summary>LFO среза</summary>
      <canvas width="240" height="60" role="img" aria-label="Форма LFO"></canvas>
      <label>Волна <select aria-label="Форма волны LFO"></select></label>
      <label>Скорость <select aria-label="Синхронизация LFO"></select></label>
      <div class="lfo-knobs"></div>
    </details>`;
  const [response, wave] = host.querySelectorAll('canvas');
  const [type, shape, clock] = host.querySelectorAll('select');
  const waveLabels = ['Синус', 'Треугольник', 'Пила', 'Прямоугольник'];
  LFO_WAVES.forEach((value, i) => shape.add(new Option(waveLabels[i], value)));
  clock.add(new Option('Гц', '0'));
  for (const beats of LFO_BEATS) clock.add(new Option(beats < 1 ? '1/' + (1 / beats) + ' доли' : beats + ' дол.', String(beats)));
  const handle = (change: (settings: FilterSettings) => void) => {
    change(read());
    update();
    draw();
  };
  const displayFrequency = (value: number) => Math.round(FILTER_MIN * (FILTER_MAX / FILTER_MIN) ** (value / 100));
  const knobPosition = (frequency: number) => Math.log(frequency / FILTER_MIN) / Math.log(FILTER_MAX / FILTER_MIN) * 100;
  const cutoff = createKnob({
    label: 'Срез', min: 0, max: 100, step: 0.01, reset: knobPosition(FILTER_DEFAULTS.frequency),
    format: value => displayFrequency(value) + ' Гц',
  }, 0, value => handle(settings => { settings.frequency = displayFrequency(value); }));
  const resonance = createKnob({
    label: 'Резонанс', min: -3, max: 18, step: 0.5, reset: FILTER_DEFAULTS.resonance,
    format: value => value + ' дБ',
  }, 0, value => handle(settings => { settings.resonance = value; }));
  const depth = createKnob({
    label: 'Глубина', min: 0, max: 2400, step: 25, reset: 0, format: value => value + ' ¢',
  }, 0, value => handle(settings => { settings.depth = value; }));
  const rate = createKnob({
    label: 'Скорость LFO', min: 0.05, max: 15, step: 0.05, reset: 1, format: value => value.toFixed(2) + ' Гц',
  }, 1, value => handle(settings => { settings.rate = value; }));
  host.querySelector('.filter-knobs')!.append(cutoff.element, resonance.element);
  host.querySelector('.lfo-knobs')!.append(depth.element, rate.element);
  type.addEventListener('change', () => handle(settings => { settings.type = type.value as FilterSettings['type']; }));
  shape.addEventListener('change', () => handle(settings => { settings.wave = shape.value as FilterSettings['wave']; }));
  clock.addEventListener('change', () => {
    handle(settings => { settings.beats = Number(clock.value); });
    rate.setValue(read().rate, Boolean(read().beats));
  });

  function draw(): void {
    const settings = read();
    const ctx = response.getContext('2d');
    const ink = '#000000';
    const blue = '#002fa7';
    const paper = '#f5f1e8';
    if (ctx) {
      const { width, height } = response;
      const x = (freq: number) => knobPosition(freq) / 100 * (width - 2) + 1;
      const y = (db: number) => height - 8 - (Math.min(ceiling, Math.max(floor, db)) - floor) / (ceiling - floor) * (height - 16);
      ctx.fillStyle = paper;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = ink;
      for (const value of [-36, -24, -12, 0, 12]) {
        for (let i = 0; i < width; i += 5) ctx.fillRect(i, Math.round(y(value)), value === 0 ? 3 : 1, 1);
      }
      for (const freq of [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 18000]) {
        for (let j = 0; j < height; j += 5) ctx.fillRect(Math.round(x(freq)), j, 1, 1);
      }
      const fs = sampleRate();
      if (settings.type !== 'bypass') {
        const span = filterSweep(settings, fs);
        ctx.fillStyle = blue;
        for (let i = Math.round(x(span.min)); i <= x(span.max); i += 4) {
          for (let j = i % 3; j < height; j += 6) ctx.fillRect(i, j, 1, 1);
        }
        ctx.fillRect(Math.round(x(span.center)), 0, 1, height);
      }
      ctx.strokeStyle = settings.type === 'bypass' ? ink : blue;
      ctx.lineWidth = 3;
      ctx.beginPath();
      filterResponse(settings, frequencies, fs).forEach((db, i) => {
        if (i) ctx.lineTo(x(frequencies[i]), y(db));
        else ctx.moveTo(1, y(db));
      });
      ctx.stroke();
    }
    const lfo = wave.getContext('2d');
    if (lfo) {
      lfo.fillStyle = paper;
      lfo.fillRect(0, 0, wave.width, wave.height);
      lfo.strokeStyle = blue;
      lfo.lineWidth = 2;
      lfo.beginPath();
      for (let x = 0; x < wave.width; x++) {
        const y = wave.height / 2 - lfoSample(settings.wave, x / wave.width) * wave.height * 0.36;
        if (x) lfo.lineTo(x, y);
        else lfo.moveTo(x, y);
      }
      lfo.stroke();
    }
  }

  return () => {
    const settings = read();
    for (const knob of [cutoff, resonance, depth, rate]) knob.cancelDrag();
    type.value = settings.type;
    shape.value = settings.wave;
    clock.value = String(settings.beats);
    cutoff.setValue(knobPosition(settings.frequency));
    resonance.setValue(settings.resonance);
    depth.setValue(settings.depth);
    rate.setValue(settings.rate, Boolean(settings.beats));
    draw();
  };
}
