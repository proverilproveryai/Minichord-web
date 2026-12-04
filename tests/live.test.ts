import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { receiverHosts, receiverNetwork, startReceiver } from '../max/receiver.mjs';
import { LiveTransport } from '../src/live-transport.ts';

function session(url: URL, cookie: string, origin = url.origin, autoPong = true) {
  return new WebSocket('ws://' + url.host + '/live', { origin, headers: { Cookie: cookie }, autoPong });
}
type Receiver = Awaited<ReturnType<typeof startReceiver>>;
const check = (url: URL, cookie: string) => fetch(new URL('/live/session', url), { headers: { Cookie: cookie } });
const pair = (url: URL, ticket?: string, origin = url.origin) =>
  fetch(new URL(ticket ? '/live/pair/' + ticket : '/live/pair', url), { method: 'POST', headers: { Origin: origin } });
async function approve(receiver: Receiver, url: URL) {
  const { state, ticket } = await (await pair(url)).json();
  assert.equal(state, 'pending');
  assert.equal((await (await pair(url, ticket)).json()).state, 'pending');
  assert.equal(receiver.approvePairing(), true);
  const response = await pair(url, ticket);
  assert.equal((await response.json()).state, 'approved');
  const cookie = response.headers.get('Set-Cookie')!;
  assert.match(cookie, /Path=\/live; HttpOnly; SameSite=Strict/);
  return cookie.split(';')[0];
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

test('advertises Wi-Fi over macOS virtual interfaces and keeps their IPs as fallbacks', () => {
  const ipv4 = (address: string, internal = false) => ({ address, family: 'IPv4', internal });
  const virtual = {
    feth3099: [ipv4('10.50.60.205')],
    utun8: [ipv4('198.18.0.1')],
    'throne-tun': [ipv4('172.19.0.1')],
    'ZeroTier One': [ipv4('10.50.60.210')],
  };
  assert.deepEqual(receiverNetwork({
    ...virtual,
    'Ethernet': [ipv4('169.254.0.5')],
    en0: [ipv4('10.180.81.101'), ipv4('10.180.81.101')],
    'Loopback': [ipv4('127.0.0.1', true)],
  }), {
    addresses: ['10.180.81.101', '169.254.0.5', '10.50.60.205', '198.18.0.1', '172.19.0.1', '10.50.60.210'],
    lanAddress: '10.180.81.101',
  });
  assert.deepEqual(receiverNetwork(virtual), {
    addresses: ['10.50.60.205', '198.18.0.1', '172.19.0.1', '10.50.60.210'],
    lanAddress: undefined,
  });
});

test('prefers the Wi-Fi address over Windows tunnels and puts it before mDNS', () => {
  const ip = (address: string) => [{ family: 'IPv4', internal: false, address }];
  const { addresses, lanAddress } = receiverNetwork({
    'happ-xray': ip('172.19.0.1'),
    'Other adapter': ip('10.0.42.1'),
    'ZeroTier One': ip('10.50.60.210'),
    'Беспроводная сеть 2': ip('192.168.0.12'),
  });
  assert.equal(lanAddress, '192.168.0.12');
  assert.equal(addresses[0], lanAddress);
  assert.deepEqual(receiverHosts(addresses, 'ready').slice(0, 2), [lanAddress, 'webchordus.local']);
  assert.deepEqual(receiverHosts(addresses, 'unavailable'), addresses);
  assert.equal(receiverNetwork({ 'happ-xray': ip('172.19.0.1') }).lanAddress, undefined);
});

test('serves the instrument and accepts just one approved browser with the matching origin', async t => {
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
  assert.equal(url.hash, '');
  assert.equal((await pair(url, undefined, 'https://other.invalid')).status, 403);
  assert.equal((await (await check(url, '')).json()).state, 'unpaired');
  assert.equal(receiver.approvePairing(), false);
  await assert.rejects(once(session(url, ''), 'open'), /403/);
  const cookie = await approve(receiver, url);
  await assert.rejects(once(session(url, cookie, 'https://other.invalid'), 'open'), /403/);
  await assert.rejects(once(session(url, 'minichord_pair=' + 'f'.repeat(64)), 'open'), /403/);
  assert.equal((await (await check(url, '')).json()).state, 'pairedElsewhere');
  const socket = session(url, cookie);
  assert.deepEqual(await message(socket), { type: 'hello' });
  assert.equal((await (await check(url, cookie)).json()).state, 'busy');
  await assert.rejects(once(session(url, cookie), 'open'), /409/);
});

test('an unanswered pairing request expires and cannot be approved or claimed', async t => {
  const events: unknown[][] = [];
  const receiver = await startReceiver({ assets: {}, emit: (...event: unknown[]) => events.push(event),
    host: '127.0.0.1', port: 0, pairingLifetime: 90 });
  t.after(() => receiver.close());
  const url = new URL(receiver.urls[0]);
  const ticket = (await (await pair(url)).json()).ticket;
  assert.equal((await (await pair(url)).json()).state, 'occupied');
  await eventually(() => events.some(([, status]) => typeof status === 'string' && status.includes('expired')));
  assert.equal(receiver.approvePairing(), false);
  assert.equal((await (await pair(url, ticket)).json()).state, 'expired');
  assert.equal((await (await check(url, '')).json()).state, 'unpaired');
});

test('approval survives a receiver restart and reset revokes it and releases held notes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'minichord-pairing-test-'));
  const pairingFile = join(directory, 'pairing');
  t.after(() => rm(directory, { recursive: true, force: true }));
  const notes: unknown[][] = [];
  const options = { assets: {}, emit: (type: string, ...event: unknown[]) => {
    if (type === 'note') notes.push(event);
  }, host: '127.0.0.1', port: 0, pairingFile };
  const initial = await startReceiver(options);
  let credential: string;
  try {
    credential = await approve(initial, new URL(initial.urls[0]));
    const stored = await readFile(pairingFile, 'utf8');
    assert.match(stored, /^[a-f0-9]{64}\n$/);
    assert.ok(!credential.includes(stored.trim()));
  } finally {
    await initial.close();
  }
  const receiver = await startReceiver(options);
  t.after(() => receiver.close());
  const url = new URL(receiver.urls[0]);
  assert.equal((await (await check(url, credential)).json()).state, 'ready');
  const socket = session(url, credential);
  await message(socket);
  send(socket, 62, 'chord', 90);
  await eventually(() => notes.length === 1);
  const closed = once(socket, 'close');
  await receiver.resetPairing();
  await closed;
  assert.deepEqual(notes, [['chord', 62, 90], ['chord', 62, 0]]);
  assert.equal((await (await check(url, credential)).json()).state, 'unpaired');
  await assert.rejects(once(session(url, credential), 'open'), /403/);
  assert.notEqual(await approve(receiver, url), credential);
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
  const credential = await approve(receiver, url);
  let socket = session(url, credential);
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
  receiver.transport(8.5, 120, 1, 7, 8, 3, 120, 480, 1, 7, 3.5);
  const sample = await playing;
  assert.equal(sample.position, 8.5);
  assert.deepEqual(sample.meter, { numerator: 7, denominator: 8, offset: 2.5 });
  assert.deepEqual(sample.loop, { start: 7, length: 3.5 });
  const released = message(socket);
  receiver.transport(8.75, 120, 0);
  assert.equal((await released).type, 'release');
  assert.deepEqual(events.slice(2), [['chord', 60, 0], ['harp', 60, 0]]);

  send(socket, 62, 'chord', 90);
  await eventually(() => events.length === 5);
  socket.close();
  await eventually(() => events.length === 6);
  assert.deepEqual(events.at(-1), ['chord', 62, 0]);

  socket = session(url, credential);
  await message(socket);
  send(socket, 60, 'chord', 90);
  send(socket, 60, 'chord', 0);
  await eventually(() => events.length === 8);
  assert.deepEqual(events.slice(6), [['chord', 60, 90], ['chord', 60, 0]]);
});

test('extrapolates the meter without changing the quarter-note transport grid', () => {
  const clock = new LiveTransport();
  clock.update({ position: 13.25, tempo: 120, playing: true, at: 0,
    meter: { numerator: 7, denominator: 8, offset: 6.5 } }, 0);
  assert.ok(Math.abs((clock.sample(200)?.meter?.offset ?? NaN) - 0.3) < 1e-9);
  assert.equal(clock.read(200).beat, 13.65);
  clock.update({ position: 21, tempo: 120, playing: true, at: 300,
    meter: { numerator: 3, denominator: 4, offset: 0 } }, 300);
  assert.deepEqual(clock.sample(550)?.meter, { numerator: 3, denominator: 4, offset: 0.5 });
  clock.update({ position: 21.5, tempo: 120, playing: false, at: 600 }, 600);
  assert.equal(clock.sample(700)?.meter, undefined);
  assert.equal(clock.sample(2200)?.state, 'lost');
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
  const socket = session(url, await approve(receiver, url), url.origin, false);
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
