export function mountPitchBend(host: HTMLElement, label: string, onChange: (value: number) => void): () => void {
  const title = document.createElement('span');
  title.className = 'bend-label';
  title.textContent = 'Bend';
  const track = document.createElement('span');
  track.className = 'bend-track';
  const input = document.createElement('input');
  input.type = 'range';
  input.min = '-100';
  input.max = '100';
  input.value = '0';
  input.setAttribute('aria-label', label);
  input.setAttribute('aria-orientation', 'vertical');
  const rail = document.createElement('span');
  rail.className = 'bend-rail';
  rail.setAttribute('aria-hidden', 'true');
  track.append(input, rail);
  const output = document.createElement('span');
  output.className = 'bend-value';
  output.setAttribute('aria-hidden', 'true');
  host.append(title, track, output);

  function render(): void {
    const cents = input.valueAsNumber;
    const value = (cents > 0 ? '+' : '') + cents + ' ¢';
    rail.style.setProperty('--bend', (50 + cents / 2) + '%');
    output.textContent = value;
    input.setAttribute('aria-valuetext', cents + ' центов');
  }

  function set(value: number): void {
    const next = Math.min(100, Math.max(-100, Math.round(value)));
    if (next === input.valueAsNumber) return;
    input.valueAsNumber = next;
    render();
    onChange(next / 100);
  }
  input.addEventListener('input', () => {
    render();
    onChange(input.valueAsNumber / 100);
  });
  render();

  let drag: { pointer: number; y: number; travel: number } | undefined;

  function reset(): void {
    const previous = drag;
    drag = undefined;
    if (previous && track.hasPointerCapture(previous.pointer)) track.releasePointerCapture(previous.pointer);
    set(0);
  }

  track.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    drag = { pointer: event.pointerId, y: event.clientY, travel: Math.max(12, rail.clientHeight / 2) };
    track.setPointerCapture(event.pointerId);
  });
  track.addEventListener('pointermove', event => {
    if (drag && event.pointerId === drag.pointer) set(100 * (drag.y - event.clientY) / drag.travel);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    track.addEventListener(type, event => {
      if (event.pointerId === drag?.pointer) reset();
    });
  }
  input.addEventListener('keyup', reset);
  input.addEventListener('blur', reset);
  return reset;
}
