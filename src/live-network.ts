import { LiveTransport } from './live-transport.ts';
import { MidiOutput, type MidiRoute } from './midi.ts';
import { setupMidiRouting } from './midi-routing.ts';
import type { TransportSource } from './transport.ts';
import { setupLiveSession, type LiveSessionChanged } from './live-session.ts';

export function isLivePage(): boolean {
  return document.querySelector('meta[name="webchordus-live"][content="local"]') !== null;
}

export function setupLiveNetwork(
  silence: (keepArpsArmed?: boolean) => void,
  transportChanged: () => void,
  sessionChanged: LiveSessionChanged,
): { midi: MidiOutput; transport: TransportSource } {
  const upperRoute = document.querySelector<HTMLOutputElement>('#upper-live-route')!;
  const lowerRoute = document.querySelector<HTMLOutputElement>('#lower-live-route')!;
  const latency = document.querySelector<HTMLElement>('#live-latency')!;
  const counter = document.querySelector<HTMLElement>('#live-beat-counter')!;
  const bpm = document.querySelector<HTMLOutputElement>('#live-bpm')!;
  const circle = document.querySelector<HTMLElement>('#live-beat-circle')!;
  counter.hidden = false;
  const midi = new MidiOutput(() => socket?.close());
  let socket: WebSocket | undefined;
  let clock = new LiveTransport();
  let active = false;
  let released = false;
  let shared = false;
  let lastMessage = 0;
  let lastPing = 0;
  let timer: number | undefined;
  let beatFrame: number | undefined;

  function drawCounter(now: number): void {
    const sample = active ? clock.sample(now) : undefined;
    const current = sample?.state === 'lost' ? undefined : sample;
    const text = current ? Number(current.tempo.toFixed(1)) + ' BPM' : '— BPM';
    if (bpm.value !== text) bpm.value = text;
    const meter = current?.meter;
    circle.hidden = !meter;
    const playing = current?.state === 'playing' && !released;
    if (meter) {
      circle.style.setProperty('--sector', (360 / meter.numerator) + 'deg');
      circle.style.setProperty('--fill', (playing ? meter.offset / meter.numerator * 360 : 0) + 'deg');
      circle.title = meter.numerator + '/' + meter.denominator;
    }
    if (meter && playing && beatFrame === undefined) {
      beatFrame = window.requestAnimationFrame(time => {
        beatFrame = undefined;
        drawCounter(time);
      });
    } else if ((!meter || !playing) && beatFrame !== undefined) {
      window.cancelAnimationFrame(beatFrame);
      beatFrame = undefined;
    }
  }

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
    upperRoute.value = 'Chords / Server';
    lowerRoute.value = shared ? upperRoute.value : 'Harp / Receiver';
    upperRoute.hidden = lowerRoute.hidden = false;
  }

  function tick(): void {
    const now = performance.now();
    drawCounter(now);
    const sample = clock.sample(now);
    if (sample?.state === 'lost') transportChanged();
    const rtt = sample?.state === 'lost' ? undefined : sample?.rtt;
    latency.hidden = rtt === undefined;
    if (rtt !== undefined) latency.textContent = 'Отклик Wi-Fi ' + rtt.toFixed(0) + ' мс';
    if (!active) return;
    if (now - lastMessage > 4500) socket?.close();
    else if (now - lastPing >= 1000 && socket?.readyState === WebSocket.OPEN) {
      lastPing = now;
      socket.send(JSON.stringify({ type: 'ping', sentAt: now }));
    }
  }

  function connect(): void {
    if (socket) return;
    clock = new LiveTransport();
    released = false;
    tick();
    const connection = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/live');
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
          session.connected();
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
          drawCounter(now);
          transportChanged();
          break;
        case 'release':
          released = true;
          drawCounter(now);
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
      upperRoute.hidden = lowerRoute.hidden = true;
      clock = new LiveTransport();
      silence();
      tick();
      session.disconnected(wasConnected);
    });
  }

  setupMidiRouting(value => {
    shared = value;
    applyRoutes();
  });
  const session = setupLiveSession(connect, sessionChanged);
  window.addEventListener('pagehide', () => {
    session.pause();
    socket?.close();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) session.resume(); });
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
