import { LiveTransport } from './live-transport.ts';
import { MidiOutput, type MidiRoute } from './midi.ts';
import { setupMidiRouting } from './midi-routing.ts';
import type { TransportSource } from './transport.ts';
import { rememberLiveToken } from './live-link-ui.ts';

export function isLivePage(): boolean {
  return document.querySelector('meta[name="minichord-live"][content="local"]') !== null;
}

export function showLiveSession(state: 'waiting' | 'connecting' | 'connected' | 'disconnected' | 'error'): void {
  const status = document.querySelector<HTMLElement>('#live-session')!;
  const labels = {
    waiting: 'Ожидание ссылки Ableton Live',
    connecting: 'Подключение к Ableton Live…',
    connected: 'Подключено к Ableton Live',
    disconnected: 'Связь с Ableton Live прервана',
    error: 'Ошибка подключения к Ableton Live',
  };
  status.hidden = false;
  status.dataset.state = state;
  status.textContent = labels[state];
}

export function setupLiveNetwork(
  token: string,
  silence: (keepArpsArmed?: boolean) => void,
  transportChanged: () => void,
): { midi: MidiOutput; transport: TransportSource } {
  const button = document.querySelector<HTMLButtonElement>('#midi-enable')!;
  const status = document.querySelector('#midi-status')!;
  const monitor = document.querySelector<HTMLElement>('#clock-monitor')!;
  const state = document.querySelector('#clock-state')!;
  const phase = document.querySelector<HTMLProgressElement>('#clock-phase')!;
  const stats = document.querySelector('#clock-stats')!;
  const midi = new MidiOutput(() => socket?.close());
  let socket: WebSocket | undefined;
  let clock = new LiveTransport();
  let active = false;
  let released = false;
  let shared = false;
  let lastMessage = 0;
  let lastPing = 0;
  let timer: number | undefined;

  function applyRoutes(): void {
    const connection = socket;
    if (!active || !connection) return;
    const route = (part: 'chord' | 'harp'): MidiRoute => ({
      id: 'live:' + part,
      channel: 1,
      send(bytes) {
        if (connection.readyState !== WebSocket.OPEN || connection.bufferedAmount > 8192) {
          connection.close();
          throw new Error('Live connection unavailable');
        }
        connection.send(JSON.stringify({ type: 'note', part, note: bytes[1], velocity: bytes[2] }));
      },
    });
    const upper = route('chord');
    midi.setRoutes({ upper, lower: shared ? upper : route('harp') });
    status.textContent = shared
      ? 'Обе партии идут на дорожку Chords / Server.'
      : 'Верхнее окно идёт в Chords / Server, нижнее — в Harp / Receiver.';
  }

  function tick(): void {
    const now = performance.now();
    const sample = clock.sample(now);
    if (sample?.state === 'lost') transportChanged();
    phase.value = sample?.state === 'playing' ? sample.phase : 0;
    stats.textContent = sample?.rtt === undefined ? '' : 'Отклик Wi-Fi ' + sample.rtt.toFixed(0) + ' мс';
    if (!sample) state.textContent = 'Ожидание транспорта Live';
    else if (sample.state === 'lost') state.textContent = 'Сигнал транспорта Live потерян';
    else {
      state.textContent = (sample.state === 'playing' ? 'Live играет' : 'Live остановлен')
        + ' · ' + sample.tempo.toFixed(1) + ' BPM · Доля ' + (Math.floor(sample.position) + 1);
    }
    if (!active) return;
    if (now - lastMessage > 4500) socket?.close();
    else if (now - lastPing >= 1000 && socket?.readyState === WebSocket.OPEN) {
      lastPing = now;
      socket.send(JSON.stringify({ type: 'ping', sentAt: now }));
    }
  }

  function connect(): void {
    if (socket) return;
    button.disabled = true;
    monitor.hidden = false;
    showLiveSession('connecting');
    status.textContent = '';
    clock = new LiveTransport();
    released = false;
    tick();
    const connection = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/live?key=' + token);
    socket = connection;
    const handshake = window.setTimeout(() => { if (!active) connection.close(); }, 4000);

    connection.addEventListener('message', event => {
      const now = performance.now();
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      lastMessage = now;
      switch (message?.type) {
        case 'hello':
          active = true;
          showLiveSession('connected');
          button.hidden = true;
          rememberLiveToken(token);
          lastPing = -Infinity;
          applyRoutes();
          timer = window.setInterval(tick, 50);
          tick();
          break;
        case 'pong':
          clock.pong(message.sentAt, message.at, now);
          break;
        case 'transport':
          clock.update(message, now);
          released = false;
          transportChanged();
          break;
        case 'release':
          released = true;
          silence(true);
          break;
      }
    });
    connection.addEventListener('close', () => {
      const wasConnected = active;
      window.clearTimeout(handshake);
      window.clearInterval(timer);
      socket = undefined;
      active = false;
      midi.setRoutes({});
      silence();
      clock = new LiveTransport();
      tick();
      showLiveSession(wasConnected ? 'disconnected' : 'error');
      button.hidden = false;
      button.disabled = false;
      button.textContent = 'Переподключиться к Live';
      status.textContent = wasConnected
        ? 'Проверьте Wi-Fi. Если Max перезапускался, вставьте свежую ссылку.'
        : 'Вставьте свежую ссылку из Max и закройте другие приложения Minichord, подключённые к Live.';
    });
  }

  button.textContent = 'Подключиться к Live';
  setupMidiRouting(value => {
    shared = value;
    applyRoutes();
  });
  button.addEventListener('click', connect);
  window.addEventListener('pagehide', () => socket?.close());
  window.addEventListener('pageshow', event => { if (event.persisted) connect(); });
  connect();
  return {
    midi,
    transport: {
      read(now) {
        const snapshot = clock.read(now);
        return released && snapshot.state === 'playing' ? { ...snapshot, state: 'stopped' } : snapshot;
      },
    },
  };
}
