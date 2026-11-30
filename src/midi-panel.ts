import { MidiClock, type ClockPacket } from './clock.ts';
import { PARTS, MidiOutput, type MidiRoute } from './midi.ts';
import type { Part } from './instrument.ts';

type NativeMessage = { kind: 'connect' } | { kind: 'send'; bytes: number[]; session: number };
type NativeWindow = Window & {
  webkit?: { messageHandlers?: { minichord?: { postMessage(message: NativeMessage): void } } };
  minichordMidiStatus?: (name: string | null, session: number, hasClock: boolean) => void;
  minichordClock?: (session: number, packets: ClockPacket[]) => void;
  minichordSuspend?: () => void;
};

export function hasNativeMidi(): boolean {
  return Boolean((window as NativeWindow).webkit?.messageHandlers?.minichord);
}

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const selected = <P extends MIDIPort>(ports: ReadonlyMap<string, P> | undefined, id: string) => {
  const port = ports?.get(id);
  return port?.state === 'connected' ? port : undefined;
};

export function setupMidiPanel(silence: () => void): MidiOutput {
  const button = get<HTMLButtonElement>('midi-enable');
  const status = get('midi-status');
  const routes = get('midi-routes');
  const clockInput = get('clock-input');
  const clockPort = get<HTMLSelectElement>('clock-port');
  const clockMonitor = get('clock-monitor');
  const clockState = get('clock-state');
  const clockPhase = get<HTMLProgressElement>('clock-phase');
  const clockStats = get('clock-stats');
  const ports = { chord: get<HTMLSelectElement>('chord-port'), harp: get<HTMLSelectElement>('harp-port') };
  const channels = { chord: get<HTMLSelectElement>('chord-channel'), harp: get<HTMLSelectElement>('harp-channel') };
  const nativeWindow = window as NativeWindow;
  const native = nativeWindow.webkit?.messageHandlers?.minichord;
  let access: MIDIAccess | undefined;
  let source: MIDIInput | undefined;
  let nativeRoute: Omit<MidiRoute, 'channel'> | undefined;
  let nativeSession: number | undefined;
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
    if (enabled) renderClock();
  }

  function feedClock(packet: readonly ClockPacket[]): void {
    clock.receive(packet, performance.now());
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
        if (event.data) feedClock([{ at: event.timeStamp, bytes: Array.from(event.data) }]);
      };
    }
  }

  function applyRoute(part: Part): void {
    const port = selected(access?.outputs, ports[part].value);
    const route = nativeRoute ?? (port ? { id: port.id, send: (bytes: number[]) => port.send(bytes) } : undefined);
    midi.setRoute(part, route && { ...route, channel: Number(channels[part].value) });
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
      applyRoute(part);
    }
    populate(clockPort, inputs);
    selectInput(clockPort.value);
    status.textContent = outputs.length ? 'Выберите выход и канал каждой партии.' : 'MIDI-выходы не найдены.';
  }

  for (const part of PARTS) {
    for (let channel = 1; channel <= 16; channel++) channels[part].add(new Option(String(channel), String(channel)));
    channels[part].value = part === 'chord' ? '1' : '2';
    channels[part].addEventListener('change', () => applyRoute(part));
    ports[part].addEventListener('change', () => applyRoute(part));
  }
  clockPort.addEventListener('change', () => selectInput(clockPort.value));

  if (native) {
    routes.hidden = false;
    for (const part of PARTS) get(part + '-destination').hidden = true;
    nativeWindow.minichordSuspend = silence;
    nativeWindow.minichordMidiStatus = (name, session, hasClock) => {
      nativeSession = session;
      nativeRoute = name ? { id: 'native:' + session, send: bytes => native.postMessage({ kind: 'send', session, bytes }) } : undefined;
      for (const part of PARTS) applyRoute(part);
      status.textContent = name ?? 'Объявите устройство по BLE MIDI или выберите локальный выход.';
      showClock(hasClock);
    };
    nativeWindow.minichordClock = (session, packets) => {
      if (session === nativeSession && !clockMonitor.hidden) feedClock(packets);
    };
  } else if (typeof navigator.requestMIDIAccess !== 'function') {
    button.hidden = true;
    status.textContent = 'Web MIDI недоступен. Для BLE MIDI на iPhone или iPad используйте оболочку Minichord Web.';
  }

  button.addEventListener('click', async () => {
    if (native) {
      native.postMessage({ kind: 'connect' });
      return;
    }
    button.disabled = true;
    try {
      access = await navigator.requestMIDIAccess();
      access.addEventListener('statechange', () => updatePorts());
      routes.hidden = clockInput.hidden = false;
      button.hidden = true;
      updatePorts(true);
    } catch {
      status.textContent = 'Не удалось получить доступ к MIDI.';
      button.disabled = false;
    }
  });
  return midi;
}
