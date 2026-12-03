import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import dns from 'dns-packet';
import { localHostname, publishLocalAddress, watchLocalAddress } from '../max/local-address.mjs';

class Socket extends EventEmitter {
  packets: { packet: ReturnType<typeof dns.decode>; port: number; host: string }[] = [];
  closed = false;
  bind(_port: number, done: () => void) { queueMicrotask(done); }
  close(done: () => void) { this.closed = true; done(); }
  addMembership() {}
  setMulticastInterface() {}
  setMulticastTTL() {}
  send(bytes: Buffer, port: number, host: string, done: () => void) {
    this.packets.push({ packet: dns.decode(bytes), port, host });
    queueMicrotask(done);
  }
  receive(packet: Parameters<typeof dns.encode>[0], port = 5353) {
    this.emit('message', dns.encode(packet), { port, address: '192.168.3.8' });
  }
}

test('probes before publishing the name, answers lookups and withdraws on stop', async t => {
  const socket = new Socket();
  const states = new EventEmitter();
  const close = publishLocalAddress('192.168.3.7', state => states.emit('change', state), () => socket);
  t.after(close);
  assert.deepEqual(await once(states, 'change'), ['ready']);
  assert.deepEqual(socket.packets.slice(0, 3).map(({ packet }) => [packet.type, packet.questions[0].name]),
    Array(3).fill(['query', localHostname]));
  const announced = socket.packets[3].packet.answers[0];
  assert.deepEqual([announced.data, announced.flush], ['192.168.3.7', true]);
  socket.receive({ type: 'query', id: 8, questions: [{ name: localHostname, type: 'A' }] }, 10008);
  const lookup = socket.packets.at(-1)!;
  assert.equal(lookup.port, 10008);
  assert.equal(lookup.packet.id, 8);
  assert.equal(lookup.packet.answers[0].data, '192.168.3.7');
  assert.equal(lookup.packet.answers[0].flush, false);
  await close();
  assert.equal(socket.packets.at(-1)!.packet.answers[0].ttl, 0);
  assert.ok(socket.closed);
});

test('reports an occupied name without announcing an address', async t => {
  const socket = new Socket();
  const states = new EventEmitter();
  const close = publishLocalAddress('192.168.3.7', state => states.emit('change', state), () => socket);
  t.after(close);
  const state = once(states, 'change');
  socket.receive({ type: 'response', answers: [{ name: localHostname, type: 'A', ttl: 120, data: '192.168.3.8' }] });
  assert.deepEqual(await state, ['conflict']);
  assert.equal(socket.packets.length, 0);
  assert.ok(socket.closed);
});

test('updates the address after an IP change and stops the current publication', async t => {
  let addresses = ['192.168.3.7', '10.10.0.1'];
  let lanAddress: string | undefined = '192.168.3.7';
  const events = new EventEmitter();
  const started: string[] = [];
  const stopped: string[] = [];
  const snapshots: unknown[][] = [];
  const close = watchLocalAddress(() => ({ addresses, lanAddress }), (addresses, state) => {
    snapshots.push([addresses, state]);
    events.emit(state);
  }, (address, report) => {
    started.push(address);
    report('ready');
    return async () => { stopped.push(address); };
  }, 8);
  t.after(close);
  await once(events, 'ready');
  addresses = ['192.168.3.9'];
  lanAddress = '192.168.3.9';
  await once(events, 'ready');
  assert.deepEqual(started, ['192.168.3.7', '192.168.3.9']);
  assert.deepEqual(stopped, ['192.168.3.7']);
  assert.deepEqual(snapshots.at(-1), [['192.168.3.9'], 'ready']);
  addresses = ['10.10.0.1'];
  lanAddress = undefined;
  await once(events, 'virtualOnly');
  assert.deepEqual(snapshots.at(-1), [['10.10.0.1'], 'virtualOnly']);
  assert.deepEqual(stopped, started);
  addresses = ['10.10.0.1', '192.168.3.10'];
  lanAddress = '192.168.3.10';
  await once(events, 'ready');
  assert.equal(started.at(-1), '192.168.3.10');
  await close();
  lanAddress = '192.168.3.11';
  await sleep(20);
  assert.deepEqual(stopped, started);
});
