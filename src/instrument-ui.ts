import { MODES, PLAYING_WINDOWS, SharedHarmony, nameOfPitch, type NoteEvent, type ScaleMode } from './instrument.ts';
import { Synth } from './audio.ts';
import { SYNTH_SLOTS, type SynthSlot } from './synth-patch.ts';
import { mountSynthEditor } from './synth-ui.ts';
import type { Effect } from './effects.ts';
import { setupMidiPanel } from './midi-panel.ts';
import { isLivePage } from './live-network.ts';
import type { LiveSessionChanged } from './live-session.ts';
import { mountPlayingWindow } from './performance-ui.ts';
import { Arpeggiator } from './arpeggiator.ts';
import { InternalTransport } from './transport.ts';

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

export function mountInstrument(suspendOnBlur: boolean): {
  silence: () => void;
  openChords: () => void;
} {
  const audioButton = element<HTMLButtonElement>('audio');
  const application = audioButton.closest<HTMLElement>('.instrument')!;
  const live = isLivePage();
  const liveGuide = element('live-start-guide');
  const liveWarning = element('live-warning');
  if (live) {
    application.dataset.awaitingLive = '';
    liveGuide.hidden = false;
  }
  const sessionChanged: LiveSessionChanged = (state, label) => {
    if ('awaitingLive' in application.dataset) {
      if (state === 'connected') {
        delete application.dataset.awaitingLive;
        liveGuide.hidden = true;
        openChords();
      }
      return;
    }
    liveWarning.hidden = state === 'connected';
    liveWarning.textContent = label;
  };
  const harmony = new SharedHarmony();
  const synth = new Synth();
  const { midi, transport } = setupMidiPanel(silence, runArps, sessionChanged);
  if (transport instanceof InternalTransport) application.dataset.clock = 'internal';
  const arpOutput = {
    scheduleAudio: synth.scheduleArpeggio.bind(synth),
    playMidi: (event: NoteEvent) => midi.play([event]),
  };
  const arp = new Arpeggiator('upper', arpOutput);
  arp.setHarmony(harmony.current.chord, harmony.roots);
  const windows = {
    upper: mountPlayingWindow(element('upper-window'), 'upper', 'harp', harmony, play, refreshHarmony,
      arp, runArps, () => synth.silenceWindow('upper')),
    lower: mountPlayingWindow(element('lower-window'), 'lower', 'chord', harmony, play, refreshHarmony,
      undefined, runArps, () => synth.silenceWindow('lower')),
  };
  const { upper, lower } = windows;
  let arpTimer: number | undefined;

  function runArps(now = performance.now()): void {
    window.clearTimeout(arpTimer);
    const snapshot = transport.read(now);
    if ('bpm' in snapshot) synth.effects.setTempo(snapshot.bpm);
    if (application.dataset.transport !== snapshot.state) application.dataset.transport = snapshot.state;
    const wasArmed = arp.armed;
    const nextDue = arp.update(snapshot, now) ?? Infinity;
    if (arp.armed !== wasArmed) upper.refresh();
    if (snapshot.state === 'playing' && arp.armed) {
      const delay = Math.max(1, Math.min(12, nextDue - performance.now()));
      arpTimer = window.setTimeout(() => runArps(), delay);
    }
  }

  function play(events: readonly NoteEvent[], audioDelay?: number): void {
    synth.play(events, audioDelay);
    midi.play(events);
  }

  function refreshHarmony(): void {
    arp.setHarmony(harmony.current.chord, harmony.roots);
    upper.refresh();
    lower.refresh();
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

  if (live) {
    openSection(2);
    liveWarning.addEventListener('click', () => openSection(2, true));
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

  function refreshArpSound(): void {
    const now = performance.now();
    arp.refreshPendingAudio(now);
    runArps(now);
  }

  function applySynthRoutes(): void {
    const split = activeChoice(synthMode) === 'two';
    element('synth-B-settings').hidden = !split;
    for (const slot of PLAYING_WINDOWS) {
      windowTargets[slot].hidden = !split;
      const target = split && activeChoice(windowTargets[slot]) === 'B' ? 'B' : 'A';
      if (synth.setRoute(slot, target) && slot === 'upper') refreshArpSound();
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
  for (const slot of SYNTH_SLOTS) {
    const slider = element<HTMLInputElement>('synth-' + slot + '-volume');
    slider.addEventListener('input', () => synth.setOutputLevel(slot, slider.valueAsNumber / 100));
    mountSynthEditor(element('synth-' + slot + '-editor'), synth, slot, () => {
      if (synth.getRoute('upper') === slot) refreshArpSound();
    });
  }
  for (const slider of document.querySelectorAll<HTMLInputElement>('input[data-fx][data-slot]')) {
    slider.addEventListener('input', () =>
      synth.effects.setLevel(slider.dataset.fx as Effect, slider.dataset.slot as SynthSlot, slider.valueAsNumber / 100));
  }
  const division = element<HTMLSelectElement>('delay-division');
  division.addEventListener('change', () => synth.effects.setDivision(Number(division.value)));
  const feedback = element<HTMLInputElement>('delay-feedback');
  feedback.addEventListener('input', () => synth.effects.setFeedback(feedback.valueAsNumber / 100));
  const tail = element<HTMLInputElement>('reverb-tail');
  tail.addEventListener('input', () => synth.effects.setTail(tail.valueAsNumber));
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
  return { silence, openChords };
}
