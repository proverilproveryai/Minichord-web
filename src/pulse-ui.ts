import { PULSE_DEFAULTS, PULSE_RINGS, type EuclideanPulse, type PulseRing } from './euclidean-pulse.ts';
import { nameOfPitch } from './instrument.ts';
import { createKnob } from './module-knobs.ts';

const labels: Record<PulseRing, string> = { bass: 'Бас', middle: 'Середина', top: 'Верх' };
const shortLabels: Record<PulseRing, string> = { bass: 'Бас', middle: 'Сер.', top: 'Верх' };
const radii = [46, 33, 20];
const defaultColors = ['#f4ab79', '#9ad9c9', '#c4b5ef'];

export function mountPulse(host: HTMLElement, knobs: HTMLElement, pulse: EuclideanPulse, sync: () => void) {
  const style = getComputedStyle(host);
  const colors = PULSE_RINGS.map((ring, index) =>
    style.getPropertyValue('--instrument-ring-' + ring).trim() || defaultColors[index]);
  const axis = style.getPropertyValue('--instrument-graph-axis').trim() || '#675366';
  const active = style.getPropertyValue('--instrument-graph-active').trim() || '#fff2e2';
  const panel = document.createElement('div');
  panel.className = 'pulse';
  const display = document.createElement('canvas');
  display.width = display.height = 240;
  display.className = 'pulse-rings';
  display.setAttribute('role', 'img');
  display.setAttribute('aria-label', 'Три кольца евклидова ритма');
  const controls = document.createElement('div');
  controls.className = 'pulse-controls';
  const play = document.createElement('button');
  play.type = 'button';
  play.className = 'arp-toggle';
  play.textContent = 'Играть';
  const layers = document.createElement('div');
  layers.className = 'pulse-layers';
  const buttons = PULSE_RINGS.map((ring, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.style.setProperty('--ring-color', colors[index]);
    button.addEventListener('click', () => toggle(ring));
    layers.append(button);
    return button;
  });
  const hint = document.createElement('span');
  hint.className = 'arp-clock-hint';
  hint.textContent = 'Запустите Clock';
  const playback = document.createElement('div');
  playback.className = 'pulse-playback';
  playback.append(play, layers);

  const randomControls = document.createElement('div');
  randomControls.className = 'pulse-random';
  const generate = document.createElement('button');
  generate.type = 'button';
  generate.className = 'pulse-generate';
  generate.setAttribute('aria-label', 'Сгенерировать паттерн');
  const full = document.createElement('span');
  full.textContent = 'Сгенерировать паттерн';
  const short = document.createElement('span');
  short.className = 'pulse-generate-short';
  short.textContent = '⚄';
  generate.append(full, short);
  generate.addEventListener('click', () => {
    pulse.generate();
    sync();
    refresh();
  });

  const autoLabel = document.createElement('label');
  const auto = document.createElement('input');
  auto.type = 'checkbox';
  auto.checked = pulse.auto;
  autoLabel.append(auto, 'Auto');
  const bars = document.createElement('select');
  bars.setAttribute('aria-label', 'Интервал автогенерации в тактах');
  for (let count = 1; count <= 16; count++) {
    const unit = count === 1 ? 'такт' : count < 5 ? 'такта' : 'тактов';
    bars.add(new Option(count + ' ' + unit, String(count)));
  }
  bars.value = String(pulse.everyBars);
  bars.hidden = !pulse.auto;
  auto.addEventListener('change', () => {
    pulse.setAuto(auto.checked);
    bars.hidden = !auto.checked;
    sync();
  });
  bars.addEventListener('change', () => {
    pulse.setEveryBars(Number(bars.value));
    sync();
  });
  randomControls.append(generate, autoLabel, bars);
  controls.append(playback, randomControls, hint);
  panel.append(display, controls);
  host.replaceChildren(panel);

  const density = PULSE_RINGS.map(ring => createKnob({
    label: labels[ring], compactLabel: shortLabels[ring], reset: PULSE_DEFAULTS[ring], min: 0, max: 16,
  }, pulse.settings[ring], value => {
    pulse.settings[ring] = Math.min(value, pulse.settings.steps);
    if (value !== pulse.settings[ring]) density[PULSE_RINGS.indexOf(ring)].setValue(pulse.settings[ring]);
    changed();
  }));
  const steps = createKnob({
    label: 'Шаги', min: 3, max: 16, reset: PULSE_DEFAULTS.steps,
  }, pulse.settings.steps, value => {
    pulse.setSteps(value);
    changed();
  });
  steps.element.classList.add('pulse-steps');
  knobs.replaceChildren(...density.map(knob => knob.element), steps.element);

  function changed(): void {
    pulse.invalidate();
    sync();
    refresh();
  }

  function toggle(ring: PulseRing): void {
    pulse.toggleRing(ring);
    sync();
    refresh();
  }

  play.addEventListener('click', () => {
    pulse.setArmed(!pulse.armed);
    sync();
    refresh();
  });

  display.addEventListener('click', event => {
    const bounds = display.getBoundingClientRect();
    const scale = Math.min(bounds.width, bounds.height);
    if (!scale) return;
    const distance = Math.hypot(event.clientX - bounds.left - bounds.width / 2,
      event.clientY - bounds.top - bounds.height / 2) * 112 / scale;
    const index = radii.findIndex(radius => Math.abs(radius - distance) <= 6.5);
    if (index >= 0) toggle(PULSE_RINGS[index]);
  });

  function refresh(): void {
    play.setAttribute('aria-pressed', String(pulse.armed));
    PULSE_RINGS.forEach((ring, index) => {
      const button = buttons[index];
      if (density[index].value !== pulse.settings[ring]) density[index].setValue(pulse.settings[ring]);
      const pitch = pulse.pitch(ring);
      const note = pitch === undefined ? '—' : nameOfPitch(pitch % 12);
      if (button.textContent !== note) button.textContent = note;
      button.setAttribute('aria-label', labels[ring] + ', ' + note);
      button.setAttribute('aria-pressed', String(!pulse.isMuted(ring)));
    });
    const ctx = display.getContext('2d');
    if (!ctx) return;
    const size = display.width;
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.scale(size / 112, size / 112);
    ctx.translate(56, 56);
    const count = pulse.settings.steps;
    const playhead = pulse.currentStep === undefined ? -1 : (pulse.currentStep % count + count) % count;
    PULSE_RINGS.forEach((ring, index) => {
      const radius = radii[index];
      const muted = pulse.isMuted(ring);
      ctx.beginPath();
      ctx.strokeStyle = axis;
      ctx.lineWidth = 0.75;
      ctx.arc(0, 0, radius, 0, 2 * Math.PI);
      ctx.stroke();
      for (let step = 0; step < count; step++) {
        const angle = 2 * Math.PI * step / count - Math.PI / 2;
        const hit = pulse.hasHit(ring, step) && !muted;
        const playing = playhead === step && pulse.currentHits.includes(ring);
        ctx.beginPath();
        ctx.arc(Math.cos(angle) * radius, Math.sin(angle) * radius, playing ? 4.8 : hit ? 3.3 : 1.8, 0, 2 * Math.PI);
        ctx.fillStyle = playing ? active : hit ? colors[index] : axis;
        ctx.fill();
        if (playhead === step && !playing) {
          ctx.strokeStyle = active;
          ctx.stroke();
        }
      }
    });
    ctx.restore();
  }

  refresh();
  return { refresh, releaseInputs: () => { for (const knob of [steps, ...density]) knob.cancelDrag(); } };
}
