import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { performance } from 'node:perf_hooks';
import { WebSocket, WebSocketServer } from 'ws';
import { createPairing } from './pairing.mjs';
import { localHostname, watchLocalAddress } from './local-address.mjs';

export function receiverNetwork(interfaces = networkInterfaces()) {
  const virtual = /vpn|wireguard|tailscale|zerotier|virtual|hyper-v|vethernet|vmware|vbox|docker|wsl|xray|^(?:feth|utun)\d+$|(?:^|[-_ ])(?:wintun|tun|tap)\d*(?:$|[-_ ])/i;
  const physical = /wi-?fi|wlan|wireless|ethernet|беспроводн|^en[opxs]?\d|^eth\d/i;
  const candidates = Object.entries(interfaces).flatMap(([name, entries]) => {
    const tunnel = virtual.test(name);
    return (entries ?? []).filter(entry => entry.family === 'IPv4' && !entry.internal)
      .map(({ address }) => {
        const priority = tunnel ? 3 : address.startsWith('169.254.') ? 2 : physical.test(name) ? 0 : 1;
        return { address, tunnel, priority };
      });
  });
  candidates.sort((a, b) => a.priority - b.priority);
  return {
    addresses: [...new Set(candidates.map(({ address }) => address))],
    lanAddress: candidates.find(candidate => !candidate.tunnel)?.address,
  };
}

export function receiverHosts(addresses, state) {
  return state === 'ready' ? [...addresses.slice(0, 1), localHostname, ...addresses.slice(1)] : addresses;
}

export async function startReceiver({
  assets, emit, host = '0.0.0.0', port = 8765, heartbeat = 1000, advertise = false, pairingFile, pairingLifetime,
}) {
  const pairing = await createPairing(pairingFile, emit, pairingLifetime);
  const held = { chord: new Set(), harp: new Set() };
  const clients = new WebSocketServer({ noServer: true, maxPayload: 512 });
  let allowedHosts = new Set();
  let active;
  let snapshot;
  let closing = false;

  function release() {
    for (const [part, notes] of Object.entries(held)) {
      for (const note of notes) emit('note', part, note, 0);
      notes.clear();
    }
  }

  const server = createServer((request, response) => {
    const path = request.url.split('?')[0];
    if (path === '/live/session' || path === '/live/pair' || path.startsWith('/live/pair/')) {
      if (closing || !allowedHosts.has(request.headers.host?.toLowerCase())) {
        response.writeHead(403).end();
      } else {
        pairing.handle(request, response, path, Boolean(active));
      }
      return;
    }
    const asset = Object.hasOwn(assets, path) && assets[path];
    if (!asset || !['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': asset.type,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    }).end(request.method === 'HEAD' ? undefined : asset.body, asset.encoding);
  });

  server.on('upgrade', (request, socket, head) => {
    const authorized = !closing && request.url === '/live' && allowedHosts.has(request.headers.host?.toLowerCase()) &&
      request.headers.origin === 'http://' + request.headers.host && pairing.credential(request);
    if (!authorized || active) {
      socket.end('HTTP/1.1 ' + (authorized ? '409 Conflict' : '403 Forbidden') + '\r\nConnection: close\r\n\r\n');
      return;
    }
    clients.handleUpgrade(request, socket, head, client => {
      active = client;
      let alive = true;
      const timer = setInterval(() => {
        if (!alive) {
          client.terminate();
          return;
        }
        alive = false;
        client.ping();
      }, heartbeat);
      client.on('pong', () => { alive = true; });
      client.on('error', () => client.terminate());
      client.on('close', () => {
        clearInterval(timer);
        release();
        active = undefined;
        if (!closing) emit('status', 'Waiting for browser');
      });
      client.on('message', (raw, binary) => {
        if (binary) return;
        let message;
        try { message = JSON.parse(raw.toString()); } catch { return; }
        if (message?.type === 'ping' && Number.isFinite(message.sentAt)) {
          send({ type: 'pong', sentAt: message.sentAt, at: performance.now() });
          return;
        }
        if (message?.type !== 'note' || (message.part !== 'chord' && message.part !== 'harp')) return;
        const { part, note, velocity } = message;
        if (![note, velocity].every(value => Number.isInteger(value) && value >= 0 && value <= 127)) return;
        const notes = held[part];
        if (velocity === 0 ? !notes.delete(note) : notes.has(note)) return;
        if (velocity > 0) notes.add(note);
        emit('note', part, note, velocity);
      });
      send({ type: 'hello' });
      if (snapshot) send(snapshot);
      emit('status', 'Browser connected');
    });
  });

  function send(message) {
    if (active?.readyState === WebSocket.OPEN) active.send(JSON.stringify(message));
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const boundPort = server.address().port;
  const labels = {
    publishing: 'Publishing webchordus.local…',
    ready: 'Wi-Fi / Ethernet IP first. webchordus.local is also advertised.',
    conflict: 'webchordus.local is already in use. Open an IP address below.',
    unavailable: 'Could not publish webchordus.local. Open an IP address below.',
    virtualOnly: 'No Wi-Fi or Ethernet for webchordus.local. Use an IP below.',
    offline: 'No LAN IPv4 address. Connect to Wi-Fi or Ethernet.',
  };
  let urls;

  function updateAddresses(current, state) {
    const hosts = receiverHosts(current, state);
    urls = hosts.map(address => 'http://' + address + ':' + boundPort + '/');
    allowedHosts = new Set([...hosts, '127.0.0.1', 'localhost'].map(address => address + ':' + boundPort));
    if (state) {
      emit('url', urls.join('\n'));
      emit('address', labels[state]);
    }
  }

  let stopAdvertising;
  if (advertise && host === '0.0.0.0') stopAdvertising = watchLocalAddress(receiverNetwork, updateAddresses);
  else updateAddresses(host === '0.0.0.0' ? receiverNetwork().addresses : [host]);

  return {
    get urls() { return urls; },
    approvePairing: pairing.approve,
    async resetPairing() {
      await pairing.reset();
      release();
      active?.terminate();
      emit('status', 'Pairing reset. Waiting for browser');
    },
    transport(position, tempo, playing, numerator, denominator, beat, units, ppq, looping, loopStart, loopLength) {
      if (!Number.isFinite(position) || !Number.isFinite(tempo) || tempo <= 0 ||
          (playing !== 0 && playing !== 1)) return;
      if (snapshot?.playing && !playing) {
        release();
        send({ type: 'release' });
      }
      const unitsPerBeat = ppq * 4 / denominator;
      const validMeter = Number.isInteger(numerator) && numerator > 0 && numerator <= 128 &&
        Number.isInteger(denominator) && denominator > 0 && denominator <= 64 &&
        Number.isInteger(beat) && beat >= 1 && beat <= numerator &&
        Number.isFinite(unitsPerBeat) && Number.isFinite(units) && units >= 0 && units < unitsPerBeat;
      const meter = validMeter ? { numerator, denominator, offset: beat - 1 + units / unitsPerBeat } : undefined;
      const loop = looping === 1 && Number.isFinite(loopStart) && Number.isFinite(loopLength)
        && loopLength > 0 && Number.isFinite(loopStart + loopLength) ? { start: loopStart, length: loopLength } : undefined;
      snapshot = { type: 'transport', position, tempo, playing: playing === 1, at: performance.now(), meter, loop };
      send(snapshot);
    },
    async close() {
      closing = true;
      release();
      active?.terminate();
      clients.close();
      const closed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      server.closeAllConnections();
      await Promise.all([closed, pairing.close(), stopAdvertising?.()]);
    },
  };
}
