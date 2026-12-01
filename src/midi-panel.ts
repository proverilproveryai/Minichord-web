import { MidiClock } from './clock.ts';
import { PARTS, MidiOutput, type MidiRoute } from './midi.ts';
import type { Part } from './instrument.ts';
import { isLivePage, setupLiveNetwork } from './live-network.ts';
import { setupMidiRouting } from './midi-routing.ts';

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const selected = <P extends MIDIPort>(ports: ReadonlyMap<string, P> | undefined, id: string) => {
  const port = ports?.get(id);
  return port?.state === 'connected' ? port : undefined;
};

export function setupMidiPanel(silence: () => void): MidiOutput {
  const button = get<HTMLButtonElement>('midi-enable');
  const status = get('midi-status');
  if (isLivePage()) {
    const liveToken = /^#live=([a-f0-9]{32})$/.exec(location.hash)?.[1];
    if (liveToken) return setupLiveNetwork(liveToken, silence);
    button.hidden = true;
    status.textContent = 'Для подключения откройте полный адрес из Minichord Wi-Fi в Ableton Live, включая часть #live=…';
    return new MidiOutput();
  }
  get('live-help').hidden = false;
  const routes = get('midi-routes');
  const harpRoute = get('midi-harp-route');
  const primaryLabel = get('midi-primary-label');
  const clockInput = get('clock-input');
  const clockPort = get<HTMLSelectElement>('clock-port');
  const clockMonitor = get('clock-monitor');
  const clockState = get('clock-state');
  const clockPhase = get<HTMLProgressElement>('clock-phase');
  const clockStats = get('clock-stats');
  const ports = { chord: get<HTMLSelectElement>('chord-port'), harp: get<HTMLSelectElement>('harp-port') };
  const channels = { chord: get<HTMLSelectElement>('chord-channel'), harp: get<HTMLSelectElement>('harp-channel') };
  let access: MIDIAccess | undefined;
  let source: MIDIInput | undefined;
  let shared = false;
  let clock = new MidiClock();
  let monitorTimer: number | undefined;

  const midi = new MidiOutput(id => {
    for (const part of PARTS) {
      if (ports[part].value === id) ports[part].value = '';
    }
    status.textContent = 'Связь с MIDI-выходом прервана.';
  });

  function renderClock(): void {
    const sample = clock.snapshot(performance.now());
    const labels = { waiting: 'Ожидание Clock', playing: 'Воспроизведение', stopped: 'Остановлено', lost: 'Сигнал Clock потерян' };
    clockState.textContent = labels[sample.status] + (sample.bpm === null ? '' : ' · ' + sample.bpm.toFixed(1) + ' BPM')
      + (sample.status === 'playing' ? ' · Доля ' + sample.quarter : '');
    clockPhase.value = sample.status === 'playing' ? sample.phase : 0;
    clockStats.textContent = sample.receivedTicks === 0 ? ''
      : 'Импульсы ' + sample.receivedTicks + ' · Длинные интервалы ' + sample.longGaps
        + (sample.jitter === null ? '' : ' · Разброс ' + sample.jitter.toFixed(1) + ' мс');
  }

  function showClock(enabled: boolean): void {
    clock = new MidiClock();
    clockMonitor.hidden = !enabled;
    window.clearInterval(monitorTimer);
    monitorTimer = enabled ? window.setInterval(renderClock, 100) : undefined;
    renderClock();
  }

  function selectInput(id: string): void {
    const next = selected(access?.inputs, id);
    if (source === next) return;
    if (source) source.onmidimessage = null;
    source = next;
    showClock(Boolean(source));
    if (source) {
      source.onmidimessage = event => {
        if (!event.data) return;
        clock.receive([{ at: event.timeStamp, bytes: Array.from(event.data) }], performance.now());
        renderClock();
      };
    }
  }

  function routeFor(part: Part): MidiRoute | undefined {
    const port = selected(access?.outputs, ports[part].value);
    if (port) return { id: port.id, channel: Number(channels[part].value), send: bytes => port.send(bytes) };
  }

  function applyRoutes(): void {
    const chord = routeFor('chord');
    harpRoute.hidden = shared;
    primaryLabel.textContent = shared ? 'Аккорды и арфа' : 'Аккорды';
    midi.setRoutes({ chord, harp: shared ? chord : routeFor('harp') });
  }

  function populate<P extends MIDIPort>(dropdown: HTMLSelectElement, values: readonly P[], initial?: string): void {
    const id = dropdown.value;
    dropdown.replaceChildren(new Option('Не выбран', ''));
    for (const port of values) dropdown.add(new Option(port.name || port.id, port.id));
    dropdown.value = values.some(port => port.id === id) ? id : initial ?? '';
  }

  function updatePorts(initial = false): void {
    const outputs = Array.from(access?.outputs.values() ?? []).filter(port => port.state === 'connected');
    const inputs = Array.from(access?.inputs.values() ?? []).filter(port => port.state === 'connected');
    for (const part of PARTS) {
      populate(ports[part], outputs, initial && outputs.length === 1 ? outputs[0].id : undefined);
    }
    populate(clockPort, inputs);
    selectInput(clockPort.value);
    status.textContent = outputs.length ? '' : 'MIDI-выходы не найдены.';
    applyRoutes();
  }

  for (const part of PARTS) {
    for (let channel = 1; channel <= 16; channel++) channels[part].add(new Option(String(channel), String(channel)));
    channels[part].value = part === 'chord' ? '1' : '2';
    channels[part].addEventListener('change', applyRoutes);
    ports[part].addEventListener('change', applyRoutes);
  }
  clockPort.addEventListener('change', () => selectInput(clockPort.value));

  if (typeof navigator.requestMIDIAccess !== 'function') {
    button.hidden = true;
    status.textContent = 'В этом браузере доступна игра со встроенным звуком.';
  }

  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      access = await navigator.requestMIDIAccess();
      access.addEventListener('statechange', () => updatePorts());
      routes.hidden = clockInput.hidden = false;
      setupMidiRouting(value => {
        shared = value;
        applyRoutes();
      });
      button.hidden = true;
      updatePorts(true);
    } catch {
      status.textContent = 'Не удалось получить доступ к MIDI.';
      button.disabled = false;
    }
  });
  return midi;
}
