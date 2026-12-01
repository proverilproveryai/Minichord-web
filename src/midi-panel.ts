import { MidiClock } from './clock.ts';
import { MidiOutput, type MidiRoute } from './midi.ts';
import { PLAYING_WINDOWS, type PlayingWindow } from './instrument.ts';
import { isLivePage, setupLiveNetwork } from './live-network.ts';
import { setupMidiRouting } from './midi-routing.ts';
import { InternalTransport, type TransportSource } from './transport.ts';
import { currentLiveToken, mountLiveLinkForm } from './live-link-ui.ts';

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const selected = <P extends MIDIPort>(ports: ReadonlyMap<string, P> | undefined, id: string) => {
  const port = ports?.get(id);
  return port?.state === 'connected' ? port : undefined;
};

export function setupMidiPanel(
  silence: (keepArpsArmed?: boolean) => void,
  transportChanged: (now?: number) => void,
): { midi: MidiOutput; transport: TransportSource } {
  const button = get<HTMLButtonElement>('midi-enable');
  const status = get('midi-status');
  if (isLivePage()) {
    mountLiveLinkForm(get('local-live-link'), true);
    get('back-to-standalone').hidden = new URLSearchParams(location.search).get('from') !== 'pages';
    const liveToken = currentLiveToken();
    if (liveToken) return setupLiveNetwork(liveToken, silence, transportChanged);
    button.hidden = true;
    status.textContent = 'Нажмите Start в Minichord Wi-Fi и вставьте полную ссылку сюда.';
    return { midi: new MidiOutput(), transport: { read: () => ({ state: 'waiting' }) } };
  }
  const transport = setupInternalTransport(transportChanged);
  get('live-help').hidden = false;
  const routes = get('midi-routes');
  const lowerRoute = get('midi-lower-route');
  const primaryLabel = get('midi-primary-label');
  const clockInput = get('clock-input');
  const clockPort = get<HTMLSelectElement>('clock-port');
  const clockMonitor = get('clock-monitor');
  const clockState = get('clock-state');
  const clockPhase = get<HTMLProgressElement>('clock-phase');
  const clockStats = get('clock-stats');
  const ports = { upper: get<HTMLSelectElement>('upper-port'), lower: get<HTMLSelectElement>('lower-port') };
  const channels = { upper: get<HTMLSelectElement>('upper-channel'), lower: get<HTMLSelectElement>('lower-channel') };
  let access: MIDIAccess | undefined;
  let source: MIDIInput | undefined;
  let shared = false;
  let clock = new MidiClock();
  let monitorTimer: number | undefined;

  const midi = new MidiOutput(id => {
    for (const slot of PLAYING_WINDOWS) {
      if (ports[slot].value === id) ports[slot].value = '';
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

  function routeFor(slot: PlayingWindow): MidiRoute | undefined {
    const port = selected(access?.outputs, ports[slot].value);
    if (port) return { id: port.id, channel: Number(channels[slot].value), send: bytes => port.send(bytes) };
  }

  function applyRoutes(): void {
    const upper = routeFor('upper');
    lowerRoute.hidden = shared;
    primaryLabel.textContent = shared ? 'Оба окна' : 'Верхнее окно';
    midi.setRoutes({ upper, lower: shared ? upper : routeFor('lower') });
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
    for (const slot of PLAYING_WINDOWS) {
      populate(ports[slot], outputs, initial && outputs.length === 1 ? outputs[0].id : undefined);
    }
    populate(clockPort, inputs);
    selectInput(clockPort.value);
    status.textContent = outputs.length ? '' : 'MIDI-выходы не найдены.';
    applyRoutes();
  }

  for (const slot of PLAYING_WINDOWS) {
    for (let channel = 1; channel <= 16; channel++) channels[slot].add(new Option(String(channel), String(channel)));
    channels[slot].value = slot === 'upper' ? '1' : '2';
    channels[slot].addEventListener('change', applyRoutes);
    ports[slot].addEventListener('change', applyRoutes);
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
  return { midi, transport };
}

function setupInternalTransport(transportChanged: (now?: number) => void): InternalTransport {
  const transport = new InternalTransport();
  const bpm = get<HTMLInputElement>('transport-bpm');
  const toggle = get<HTMLButtonElement>('transport-toggle');
  get('internal-transport').hidden = false;
  bpm.addEventListener('change', () => {
    const now = performance.now();
    if (bpm.checkValidity()) transport.setTempo(bpm.valueAsNumber, now);
    else bpm.value = String(transport.read(now).bpm);
    transportChanged(now);
  });
  toggle.addEventListener('click', () => {
    const now = performance.now();
    const start = transport.read(now).state === 'stopped';
    if (start) transport.start(now);
    else transport.stop(now);
    toggle.textContent = start ? 'Stop' : 'Start';
    transportChanged(now);
  });
  return transport;
}
