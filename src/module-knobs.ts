export type KnobScale = {
  label: string;
  compactLabel?: string;
  min: number;
  max: number;
  step?: number;
  labels?: readonly string[];
  format?: (value: number) => string;
};

export function renderKnobs<Key extends string>(
  host: HTMLElement,
  settings: Record<Key, number>,
  specs: readonly (KnobScale & { key: NoInfer<Key> })[],
  onChange: () => void,
): () => void {
  const knobs = specs.map(({ key, ...scale }) =>
    createKnob(scale, settings[key], value => {
      settings[key] = value;
      onChange();
    }));
  host.replaceChildren(...knobs.map(({ element }) => element));
  return () => { for (const control of knobs) control.cancelDrag(); };
}

export function createKnob(
  { label: name, compactLabel, min, max, step = 1, labels, format }: KnobScale,
  initial: number,
  onChange: (value: number) => void,
) {
  const label = document.createElement('label');
  label.className = 'knob';
  const title = document.createElement('span');
  title.className = 'knob-label';
  title.textContent = name;
  if (compactLabel) {
    title.classList.add('has-compact-label');
    const short = document.createElement('span');
    short.className = 'knob-label knob-label-compact';
    short.textContent = compactLabel;
    short.setAttribute('aria-hidden', 'true');
    label.append(short);
  }
  const control = document.createElement('span');
  control.className = 'knob-control';
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(initial);
  input.setAttribute('aria-label', name);
  const dial = document.createElement('span');
  dial.className = 'knob-dial';
  dial.setAttribute('aria-hidden', 'true');
  const readout = document.createElement('span');
  readout.className = 'knob-value';
  readout.setAttribute('aria-hidden', 'true');

  function update(): void {
    const value = input.valueAsNumber;
    const text = format?.(value) ?? labels?.[(value - min) / step] ?? String(value);
    readout.textContent = text;
    input.setAttribute('aria-valuetext', text);
    dial.style.setProperty('--angle', (-135 + 270 * (value - min) / (max - min)) + 'deg');
  }
  update();
  input.addEventListener('input', () => {
    update();
    onChange(input.valueAsNumber);
  });

  // Keep the native slider for keyboard and assistive technology. A dial moves with a vertical drag.
  const pixelsPerStep = Math.min(120 * step / (max - min), 16);
  let drag: { pointer: number; y: number; value: number } | undefined;
  control.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag || input.disabled) return;
    event.preventDefault();
    control.setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, y: event.clientY, value: input.valueAsNumber };
  });
  control.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.pointer) return;
    const steps = Math.round((drag.y - event.clientY) / pixelsPerStep);
    const value = Number(Math.max(min, Math.min(max, drag.value + steps * step)).toPrecision(12));
    if (value === input.valueAsNumber) return;
    input.valueAsNumber = value;
    input.dispatchEvent(new Event('input'));
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    control.addEventListener(type, event => {
      if (event.pointerId === drag?.pointer) drag = undefined;
    });
  }
  control.append(input, dial);
  label.append(title, control, readout);
  return {
    element: label,
    setValue(value: number, disabled = false) {
      input.value = String(value);
      input.disabled = disabled;
      update();
    },
    cancelDrag() {
      if (!drag) return;
      const { pointer } = drag;
      drag = undefined;
      if (control.hasPointerCapture(pointer)) control.releasePointerCapture(pointer);
    },
  };
}
