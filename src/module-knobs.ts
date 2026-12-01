type KnobSpec<Key> = {
  key: Key;
  label: string;
  min: number;
  max: number;
  labels?: readonly string[];
};

export function renderKnobs<Key extends string>(
  host: HTMLElement,
  settings: Record<Key, number>,
  specs: readonly KnobSpec<NoInfer<Key>>[],
  onChange: () => void,
): () => void {
  const knobs = specs.map(({ key, label, min, max, labels }) =>
    knob(label, min, max, settings[key], labels, value => {
      settings[key] = value;
      onChange();
    }));
  host.replaceChildren(...knobs.map(({ element }) => element));
  return () => { for (const control of knobs) control.cancelDrag(); };
}

function knob(
  name: string,
  min: number,
  max: number,
  initial: number,
  labels: readonly string[] | undefined,
  onChange: (value: number) => void,
) {
  const label = document.createElement('label');
  label.className = 'knob';
  const title = document.createElement('span');
  title.className = 'knob-label';
  title.textContent = name;
  const control = document.createElement('span');
  control.className = 'knob-control';
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = '1';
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
    const text = labels?.[value - min] ?? String(value);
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
  const pixelsPerStep = Math.min(120 / (max - min), 16);
  let drag: { pointer: number; y: number; value: number } | undefined;
  control.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    input.focus({ preventScroll: true });
    control.setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, y: event.clientY, value: input.valueAsNumber };
  });
  control.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.pointer) return;
    const steps = Math.round((drag.y - event.clientY) / pixelsPerStep);
    const value = Math.max(min, Math.min(max, drag.value + steps));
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
    cancelDrag() {
      if (!drag) return;
      const { pointer } = drag;
      drag = undefined;
      if (control.hasPointerCapture(pointer)) control.releasePointerCapture(pointer);
    },
  };
}
