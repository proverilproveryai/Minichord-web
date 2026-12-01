import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { WebSocket } from 'ws';
import { receiverAddresses, startReceiver } from '../max/receiver.mjs';
import { LiveTransport } from '../src/live-transport.ts';

function session(url: URL, origin = url.origin) {
  return new WebSocket('ws://' + url.host + '/live?key=' + url.hash.slice(6), { origin });
}
const message = async (socket: WebSocket) => JSON.parse((await once(socket, 'message'))[0].toString());
const send = (socket: WebSocket, note: number, part: string, velocity: number) =>
  socket.send(JSON.stringify({ type: 'note', note, part, velocity }));
const eventually = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok(condition(), 'Timed out waiting for the receiver');
};

test('prefers local network links over VPN and self-assigned addresses', () => {
  const ipv4 = (address: string, internal = false) => ({ address, family: 'IPv4', internal });
  assert.deepEqual(receiverAddresses({
    'throne-tun': [ipv4('172.19.0.1')],
    'ZeroTier One': [ipv4('10.50.60.210')],
    'Ethernet': [ipv4('169.254.0.5')],
    'Wi-Fi': [ipv4('192.168.0.12'), ipv4('192.168.0.12')],
    'Loopback': [ipv4('127.0.0.1', true)],
  }), ['192.168.0.12', '172.19.0.1', '10.50.60.210', '169.254.0.5']);
});

test('serves the instrument and accepts just one browser with the session key and origin', async t => {
  const receiver = await startReceiver({
    assets: {
      '/': { type: 'text/html', body: 'Minichord' },
      '/icon.png': { type: 'image/png', body: 'iVBORw0KGgo=', encoding: 'base64' },
    },
    emit() {},
    host: '127.0.0.1',
    port: 0,
  });
  t.after(() => receiver.close());
  const url = new URL(receiver.urls[0]);
  assert.equal(await (await fetch(url)).text(), 'Minichord');
  const icon = await fetch(new URL('/icon.png', url));
  assert.equal(icon.headers.get('Content-Type'), 'image/png');
  assert.deepEqual(Buffer.from(await icon.arrayBuffer()), Buffer.from('89504e470d0a1a0a', 'hex'));
  assert.equal((await fetch(new URL('/missing', url))).status, 404);
  await assert.rejects(once(session(url, 'https://other.invalid'), 'open'), /403/);
  const wrongKey = new URL(url);
  wrongKey.hash = 'live=wrong';
  await assert.rejects(once(session(wrongKey), 'open'), /403/);
  const socket = session(url);
  assert.deepEqual(await message(socket), { type: 'hello' });
  await assert.rejects(once(session(url), 'open'), /409/);
});

test('routes notes per part and releases held notes on Live stop and on disconnect', async t => {
  const events: unknown[][] = [];
  const receiver = await startReceiver({
    assets: {},
    emit: (...event: unknown[]) => { if (event[0] === 'note') events.push(event.slice(1)); },
    host: '127.0.0.1',
    port: 0,
    heartbeat: 50,
  });
  t.after(() => receiver.close());
  const url = new URL(receiver.urls[0]);
  let socket = session(url);
  await message(socket);

  send(socket, 60, 'chord', 90);
  send(socket, 60, 'chord', 90);
  send(socket, 60, 'harp', 84);
  send(socket, 128, 'harp', 90);
  await eventually(() => events.length === 2);
  assert.deepEqual(events, [['chord', 60, 90], ['harp', 60, 84]]);

  const pong = message(socket);
  socket.send(JSON.stringify({ type: 'ping', sentAt: 12 }));
  assert.match(JSON.stringify(await pong), /"type":"pong","sentAt":12/);
  const playing = message(socket);
  receiver.transport(8.5, 120, 1);
  assert.equal((await playing).position, 8.5);
  const released = message(socket);
  receiver.transport(8.75, 120, 0);
  assert.equal((await released).type, 'release');
  assert.deepEqual(events.slice(2), [['chord', 60, 0], ['harp', 60, 0]]);

  send(socket, 62, 'chord', 90);
  await eventually(() => events.length === 5);
  socket.close();
  await eventually(() => events.length === 6);
  assert.deepEqual(events.at(-1), ['chord', 62, 0]);

  socket = session(url);
  await message(socket);
  send(socket, 60, 'chord', 90);
  send(socket, 60, 'chord', 0);
  await eventually(() => events.length === 8);
  assert.deepEqual(events.slice(6), [['chord', 60, 90], ['chord', 60, 0]]);
});

test('unresponsive browser releases its notes', async t => {
  const notes: number[] = [];
  const receiver = await startReceiver({
    assets: {},
    emit: (type: string, _part: string, _note: number, velocity: number) => {
      if (type === 'note') notes.push(velocity);
    },
    host: '127.0.0.1',
    port: 0,
    heartbeat: 40,
  });
  t.after(() => receiver.close());
  const url = new URL(receiver.urls[0]);
  const socket = new WebSocket('ws://' + url.host + '/live?key=' + url.hash.slice(6),
    { origin: url.origin, autoPong: false });
  await message(socket);
  send(socket, 67, 'harp', 90);
  await once(socket, 'close');
  await eventually(() => notes.length === 2);
  assert.deepEqual(notes, [90, 0]);
});

test('follows tempo and position, applies a loop or seek, and stops extrapolating on loss', () => {
  const clock = new LiveTransport();
  clock.pong(100, 5100, 120);
  clock.update({ position: 9, tempo: 120, playing: true, at: 5190 }, 210);
  assert.deepEqual(clock.sample(450), { state: 'playing', position: 9.5, phase: 0.5, tempo: 120, rtt: 20 });
  clock.update({ position: 2, tempo: 60, playing: true, at: 5490 }, 510);
  assert.equal(clock.sample(600)?.position, 2.1);
  clock.update({ position: 2.25, tempo: 60, playing: false, at: 5590 }, 610);
  assert.equal(clock.sample(900)?.position, 2.25);
  assert.equal(clock.sample(2200)?.state, 'lost');
});
