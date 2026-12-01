import { MODES, PLAYING_WINDOWS, SharedHarmony, nameOfPitch, type NoteEvent, type ScaleMode } from './instrument.ts';
import { Synth } from './audio.ts';
import { setupMidiPanel } from './midi-panel.ts';
import { mountPlayingWindow } from './performance-ui.ts';
import { Arpeggiator } from './arpeggiator.ts';
import { InternalTransport } from './transport.ts';

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

export function mountInstrument(suspendOnBlur: boolean): {
  silence: () => void;
  openChords: () => void;
  openConnection: () => void;
} {
  const audioButton = element<HTMLButtonElement>('audio');
  const application = audioButton.closest<HTMLElement>('.instrument')!;
  const harmony = new SharedHarmony();
  const synth = new Synth();
  const { midi, transport } = setupMidiPanel(silence, runArps);
  if (transport instanceof InternalTransport) application.dataset.clock = 'internal';
  const arpOutput = {
    scheduleAudio: synth.scheduleArpeggio.bind(synth),
    playMidi: (event: NoteEvent) => midi.play([event]),
  };
  const arps = { upper: new Arpeggiator('upper', arpOutput), lower: new Arpeggiator('lower', arpOutput) };
  for (const slot of PLAYING_WINDOWS) arps[slot].setHarmony(harmony.current.chord, harmony.roots);
  const windows = {
    upper: mountPlayingWindow(element('upper-window'), 'upper', 'chord', harmony, play, refreshHarmony,
      arps.upper, runArps, () => synth.silenceWindow('upper')),
    lower: mountPlayingWindow(element('lower-window'), 'lower', 'harp', harmony, play, refreshHarmony,
      arps.lower, runArps, () => synth.silenceWindow('lower')),
  };
  const { upper, lower } = windows;
  let arpTimer: number | undefined;

  function runArps(now = performance.now()): void {
    window.clearTimeout(arpTimer);
    const snapshot = transport.read(now);
    if (application.dataset.transport !== snapshot.state) application.dataset.transport = snapshot.state;
    let nextDue = Infinity;
    for (const slot of PLAYING_WINDOWS) {
      const arp = arps[slot];
      const wasArmed = arp.armed;
      nextDue = Math.min(nextDue, arp.update(snapshot, now) ?? Infinity);
      if (arp.armed !== wasArmed) windows[slot].refresh();
    }
    if (snapshot.state === 'playing' && (arps.upper.armed || arps.lower.armed)) {
      const delay = Math.max(1, Math.min(12, nextDue - performance.now()));
      arpTimer = window.setTimeout(() => runArps(), delay);
    }
  }

  function play(events: readonly NoteEvent[], audioDelay?: number): void {
    synth.play(events, audioDelay);
    midi.play(events);
  }

  function refreshHarmony(): void {
    for (const slot of PLAYING_WINDOWS) {
      arps[slot].setHarmony(harmony.current.chord, harmony.roots);
      windows[slot].refresh();
    }
    runArps();
  }

  const tonic = element<HTMLSelectElement>('scale-tonic');
  const mode = element<HTMLSelectElement>('scale-mode');
  for (let note = 0; note < 12; note++) tonic.add(new Option(nameOfPitch(note), String(note)));
  for (const [id, { label }] of Object.entries(MODES)) mode.add(new Option(label, id));
  for (const control of [tonic, mode]) {
    control.addEventListener('change', () => {
      harmony.setScale(Number(tonic.value), mode.value as ScaleMode);
      refreshHarmony();
    });
  }

  function silence(keepArpsArmed = false): void {
    upper.silence(keepArpsArmed);
    lower.silence(keepArpsArmed);
    synth.silence();
    midi.silence();
    runArps();
  }

  const sections = ['chords', 'synths', 'connection'] as const;
  const tabs = sections.map(section => element<HTMLButtonElement>('tab-' + section));
  const panels = sections.map(section => element('panel-' + section));
  let selected = 0;

  function openSection(index: number, focus = false): void {
    if (selected === 0 && index !== 0) upper.releaseInputs();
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

  const suspend = () => silence();
  document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); });
  window.addEventListener('pagehide', suspend);
  if (suspendOnBlur) window.addEventListener('blur', suspend);
  window.screen.orientation?.addEventListener('change', suspend);
  window.matchMedia('(orientation: landscape)').addEventListener('change', suspend);

  const synthMode = element('synth-mode');
  const windowTargets = { upper: element('upper-synth'), lower: element('lower-synth') };
  const activeChoice = (group: HTMLElement) =>
    group.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.dataset.value;

  function applySynthRoutes(): void {
    const split = activeChoice(synthMode) === 'two';
    element('synth-B-settings').hidden = !split;
    for (const slot of PLAYING_WINDOWS) {
      windowTargets[slot].hidden = !split;
      const target = split && activeChoice(windowTargets[slot]) === 'B' ? 'B' : 'A';
      synth.setRoute(slot, target);
    }
  }
  for (const group of [synthMode, windowTargets.upper, windowTargets.lower]) {
    const choices = group.querySelectorAll('button');
    for (const choice of choices) {
      choice.addEventListener('click', () => {
        for (const button of choices) button.setAttribute('aria-pressed', String(button === choice));
        applySynthRoutes();
      });
    }
  }
  for (const slot of PLAYING_WINDOWS) {
    const slider = element<HTMLInputElement>(slot + '-volume');
    slider.addEventListener('input', () => synth.setVolume(slot, slider.valueAsNumber / 100));
  }
  for (const slot of ['A', 'B'] as const) {
    const slider = element<HTMLInputElement>('synth-' + slot + '-volume');
    slider.addEventListener('input', () => synth.setOutputLevel(slot, slider.valueAsNumber / 100));
  }
  applySynthRoutes();

  let enablingAudio = false;
  synth.onStateChange = state => {
    if (state !== 'running') silence();
    if (enablingAudio) return;
    audioButton.disabled = state === 'running';
    audioButton.textContent = state === 'running' ? 'Звук включён' : 'Восстановить звук';
  };
  audioButton.addEventListener('click', async () => {
    if (enablingAudio) return;
    enablingAudio = true;
    audioButton.disabled = true;
    audioButton.textContent = 'Запуск звука…';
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

  runArps();
  return { silence, openChords, openConnection: () => openSection(2, true) };
}
