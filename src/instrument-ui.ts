import { Instrument, ROOTS, ROWS, STRING_COUNT, nameOfPitch } from './instrument.ts';
import { Synth } from './audio.ts';
import { setupMidiPanel } from './midi-panel.ts';

type Input = Parameters<Instrument['dispatch']>[0];
type Action = (id: string) => Input;

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

export function mountInstrument(): { silence: () => void; openChords: () => void } {
  const matrix = element('matrix');
  const harp = element('harp');
  const playingArea = element('panel-chords');
  const sharp = element<HTMLButtonElement>('sharp');
  const hold = element<HTMLButtonElement>('hold');
  const harmony = element<HTMLOutputElement>('harmony');
  const audioButton = element<HTMLButtonElement>('audio');
  const instrument = new Instrument();
  const synth = new Synth();
  const midi = setupMidiPanel(silence);
  const activeControls = new Map<string, HTMLButtonElement>();
  const activeStrings = new Map<number, number>();
  const keys: { button: HTMLButtonElement; column: number; row: number }[] = [];
  const strings: HTMLButtonElement[] = [];
  let virtualPress = 0;

  function dispatch(input: Input, audioDelay = 0): void {
    const events = instrument.dispatch(input);
    synth.play(events, audioDelay);
    midi.play(events);

    if (harmony.value !== instrument.harmony.label) {
      harmony.value = instrument.harmony.label;
    }
    if (input.type === 'down') updateHarmonyDisplay();
  }

  function updateHarmonyDisplay(): void {
    const current = instrument.harmony;
    for (const { button, column, row } of keys) {
      const selected = (current.column === column && Boolean(current.mask & row)) || current.slash === column;
      button.classList.toggle('selected', selected);
    }
    strings.forEach((button, index) => {
      button.setAttribute('aria-label', 'Струна ' + (index + 1) + ', ' + nameOfPitch(current.harp[index]));
    });
  }

  function markButton(button: HTMLButtonElement): void {
    const string = strings.indexOf(button);
    const pressed = [...activeControls.values()].includes(button)
      || (string >= 0 && [...activeStrings.values()].includes(string));
    button.classList.toggle('active', pressed);
    if (button === sharp) button.setAttribute('aria-pressed', String(pressed));
  }

  function press(button: HTMLButtonElement, id: string, action: Action): void {
    if (activeControls.has(id)) return;
    activeControls.set(id, button);
    dispatch(action(id));
    markButton(button);
  }

  function release(id: string): void {
    const button = activeControls.get(id);
    if (!button) return;
    activeControls.delete(id);
    dispatch({ type: 'up', id });
    markButton(button);
  }

  function bindButton(button: HTMLButtonElement, action: Action, handlePointer = true): void {
    if (handlePointer) {
      button.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        if (event.pointerType !== 'mouse') event.preventDefault();
        button.setPointerCapture(event.pointerId);
        press(button, 'p' + event.pointerId, action);
      });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
        button.addEventListener(type, event => release('p' + event.pointerId));
      }
    }

    const isPlayKey = (event: KeyboardEvent) => event.code === 'Space' || event.key === 'Enter';
    button.addEventListener('keydown', event => {
      if (!isPlayKey(event)) return;
      event.preventDefault();
      if (!event.repeat) press(button, 'k:' + event.code, action);
    });
    button.addEventListener('keyup', event => release('k:' + event.code));
    button.addEventListener('blur', () => {
      for (const [id, owner] of activeControls) {
        if (owner === button && id.startsWith('k:')) release(id);
      }
    });
    button.addEventListener('click', event => {
      if (event.detail !== 0) return;
      const id = 'virtual:' + virtualPress++;
      press(button, id, action);
      window.setTimeout(() => release(id), 180);
    });
  }

  for (const { label, mask } of ROWS) {
    ROOTS.forEach((root, column) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'key';
      button.id = 'chord-' + mask + '-' + column;
      button.dataset.row = String(mask);
      button.textContent = root.name + (label === 'Maj' ? '' : label === 'Min' ? 'm' : '7');
      matrix.append(button);
      keys.push({ button, row: mask, column });
      bindButton(button, id => ({ type: 'down', id, control: { kind: 'chord', row: mask, column } }));
    });
  }
  bindButton(sharp, id => ({ type: 'down', id, control: { kind: 'sharp' } }));

  for (let string = 0; string < STRING_COUNT; string++) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'string';
    button.id = 'string-' + string;
    harp.append(button);
    strings.push(button);
    bindButton(button, id => ({ type: 'string', id, string }), false);
  }
  updateHarmonyDisplay();

  const wide = window.matchMedia('(min-width: 640px)');
  const touchCapable = window.matchMedia('(any-pointer: coarse)');

  function updateHarpAxis(): void {
    playingArea.dataset.harpAxis = wide.matches && !touchCapable.matches ? 'vertical' : 'horizontal';
  }
  updateHarpAxis();

  function stringIndex(event: PointerEvent): number {
    const rect = harp.getBoundingClientRect();
    const vertical = playingArea.dataset.harpAxis === 'vertical';
    const outside = vertical
      ? event.clientX < rect.left || event.clientX >= rect.right
      : event.clientY < rect.top || event.clientY >= rect.bottom;
    if (outside) return -2;
    const extent = vertical ? rect.height : rect.width;
    if (!extent) return -2;
    const distance = vertical ? event.clientY - rect.top : event.clientX - rect.left;
    return Math.max(-1, Math.min(STRING_COUNT, Math.floor(distance * STRING_COUNT / extent)));
  }

  function paintStrings(): void {
    const pointerStrings = new Set(activeStrings.values());
    strings.forEach((button, index) => {
      button.classList.toggle('active', pointerStrings.has(index) || [...activeControls.values()].includes(button));
    });
  }

  function moveHarp(event: PointerEvent): void {
    const previous = activeStrings.get(event.pointerId);
    if (previous === undefined) return;
    const next = stringIndex(event);
    if (previous === next) return;
    const id = 'p' + event.pointerId;

    if (next === -2) {
      dispatch({ type: 'up', id });
    } else if (previous < 0 || previous >= STRING_COUNT) {
      dispatch({ type: 'string', id, string: next });
    } else {
      const step = Math.sign(next - previous);
      for (let index = previous + step; index !== next + step; index += step) {
        // Browser input can skip several strings in one move. Space their attacks audibly.
        const delay = (Math.abs(index - previous) - 1) * 0.003;
        dispatch({ type: 'string', id, string: index }, delay);
      }
    }
    activeStrings.set(event.pointerId, next);
    paintStrings();
  }

  harp.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    if (event.pointerType !== 'mouse') event.preventDefault();
    harp.setPointerCapture(event.pointerId);
    activeStrings.set(event.pointerId, -2);
    moveHarp(event);
  });
  harp.addEventListener('pointermove', moveHarp);
  harp.addEventListener('touchmove', event => {
    if (event.cancelable) event.preventDefault();
  }, { passive: false });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    harp.addEventListener(type, event => {
      if (!activeStrings.delete(event.pointerId)) return;
      dispatch({ type: 'up', id: 'p' + event.pointerId });
      paintStrings();
    });
  }

  function silence(): void {
    dispatch({ type: 'silence' });
    synth.silence();
    midi.silence();
    const buttons = new Set(activeControls.values());
    activeControls.clear();
    activeStrings.clear();
    for (const button of buttons) markButton(button);
    paintStrings();
    hold.setAttribute('aria-pressed', String(instrument.hold));
  }

  function releasePerformanceInputs(): void {
    for (const id of activeControls.keys()) release(id);
    for (const pointerId of activeStrings.keys()) dispatch({ type: 'up', id: 'p' + pointerId });
    activeStrings.clear();
    paintStrings();
  }

  const sections = ['chords', 'synths', 'connection'] as const;
  const tabs = sections.map(section => element<HTMLButtonElement>('tab-' + section));
  const panels = sections.map(section => element('panel-' + section));
  let selected = 0;

  function openSection(index: number, focus = false): void {
    if (selected === 0 && index !== 0) releasePerformanceInputs();
    selected = index;
    tabs.forEach((tab, position) => {
      const current = position === index;
      tab.tabIndex = current ? 0 : -1;
      tab.setAttribute('aria-selected', String(current));
      panels[position].hidden = !current;
    });
    if (focus) tabs[index].focus();
  }

  function openChords(): void {
    openSection(0, true);
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => openSection(index));
    tab.addEventListener('keydown', event => {
      const last = tabs.length - 1;
      let next: number;
      switch (event.key) {
        case 'ArrowRight': next = index === last ? 0 : index + 1; break;
        case 'ArrowLeft': next = index === 0 ? last : index - 1; break;
        case 'Home': next = 0; break;
        case 'End': next = last; break;
        default: return;
      }
      event.preventDefault();
      openSection(next, true);
    });
  });

  document.addEventListener('visibilitychange', () => { if (document.hidden) silence(); });
  window.addEventListener('pagehide', silence);
  window.addEventListener('blur', silence);
  window.screen.orientation?.addEventListener('change', silence);
  window.matchMedia('(orientation: landscape)').addEventListener('change', silence);
  for (const media of [wide, touchCapable]) {
    media.addEventListener('change', () => {
      updateHarpAxis();
      silence();
    });
  }

  hold.addEventListener('click', () => {
    if (instrument.hold) silence();
    else dispatch({ type: 'hold', enabled: true });
    hold.setAttribute('aria-pressed', String(instrument.hold));
  });

  const synthMode = element('synth-mode');
  const partTargets = {
    chord: element('chord-synth'),
    harp: element('harp-synth'),
  };
  const activeChoice = (group: HTMLElement) =>
    group.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.dataset.value;

  function applySynthRoutes(): void {
    const split = activeChoice(synthMode) === 'two';
    element('synth-B-settings').hidden = !split;
    for (const part of ['chord', 'harp'] as const) {
      partTargets[part].hidden = !split;
      const target = split && activeChoice(partTargets[part]) === 'B' ? 'B' : 'A';
      synth.setRoute(part, target);
    }
  }
  for (const group of [synthMode, partTargets.chord, partTargets.harp]) {
    const choices = group.querySelectorAll('button');
    for (const choice of choices) {
      choice.addEventListener('click', () => {
        for (const button of choices) button.setAttribute('aria-pressed', String(button === choice));
        applySynthRoutes();
      });
    }
  }
  for (const part of ['chord', 'harp'] as const) {
    const slider = element<HTMLInputElement>(part + '-volume');
    slider.addEventListener('input', () => synth.setVolume(part, slider.valueAsNumber / 100));
  }
  for (const slot of ['A', 'B'] as const) {
    const slider = element<HTMLInputElement>('synth-' + slot + '-volume');
    slider.addEventListener('input', () => synth.setOutputLevel(slot, slider.valueAsNumber / 100));
  }
  applySynthRoutes();

  let enablingAudio = false;
  synth.onStateChange = state => {
    if (state !== 'running') silence();
    audioButton.disabled = enablingAudio || state === 'running';
    audioButton.textContent = state === 'running' ? 'Звук включён' : 'Восстановить звук';
  };
  audioButton.addEventListener('click', async () => {
    if (enablingAudio) return;
    enablingAudio = true;
    audioButton.disabled = true;
    try {
      await synth.enable();
      audioButton.disabled = true;
      audioButton.textContent = 'Звук включён';
    } catch {
      audioButton.disabled = false;
      audioButton.textContent = 'Повторить запуск звука';
    } finally {
      enablingAudio = false;
    }
  });

  return { silence, openChords };
}
