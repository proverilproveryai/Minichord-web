import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MidiClock } from '../src/clock.ts';

const send = (clock: MidiClock, time: number, ...bytes: number[]) =>
  clock.receive([{ at: time, bytes }], time);
const ticks = (clock: MidiClock, start: number, bpm: number, count: number) => {
  const interval = 60_000 / (24 * bpm);
  const packets = Array.from({ length: count }, (_, i) => ({ at: start + interval * i, bytes: [0xf8] }));
  const arrival = packets.at(-1)!.at;
  clock.receive(packets, arrival);
  return clock.snapshot(arrival);
};

test('timestamped bursts recover 60, 120 and 180 BPM independently of delivery', () => {
  for (const bpm of [60, 120, 180]) {
    const clock = new MidiClock();
    send(clock, 0, 0xfa);
    const state = ticks(clock, 10, bpm, 25);
    assert.ok(Math.abs(state.bpm! - bpm) < 0.001);
    assert.equal(state.quarter, 2);
    assert.equal(state.phase, 0);
    assert.equal(state.receivedTicks, 25);
    assert.equal(state.status, 'playing');
  }
});

test('tempo follows changes and gaps are visible in diagnostics', () => {
  const clock = new MidiClock();
  ticks(clock, 0, 120, 30);
  const changed = ticks(clock, 750, 180, 30);
  assert.ok(Math.abs(changed.bpm! - 180) < 0.001);
  assert.ok(changed.longGaps > 0);
});

test('Stop retains the position while pulses continue and Continue advances it', () => {
  const clock = new MidiClock();
  send(clock, 0, 0xfa);
  ticks(clock, 10, 120, 4);
  send(clock, 80, 0xfc);
  assert.equal(ticks(clock, 100, 120, 6).phase, 3 / 24);
  assert.equal(clock.snapshot(210).status, 'stopped');
  send(clock, 220, 0xfb, 0xf8);
  assert.equal(clock.snapshot(220).phase, 4 / 24);
});

test('Song Position Pointer accepts interleaved clocks and Continue uses its position', () => {
  const clock = new MidiClock();
  send(clock, 1, 0xf2, 0x05, 0xf8);
  send(clock, 20, 0x01, 0xfb);
  send(clock, 30, 0xf8);
  const position = (5 + 128) * 6;
  assert.equal(clock.snapshot(30).quarter, Math.floor(position / 24) + 1);
  assert.equal(clock.snapshot(30).phase, (position % 24) / 24);
  assert.equal(clock.snapshot(30).receivedTicks, 2);
});

test('loss resets sync; ticks alone update the signal but do not restart transport', () => {
  const clock = new MidiClock();
  send(clock, 0, 0xfa);
  assert.equal(clock.snapshot(501).status, 'lost');
  assert.equal(ticks(clock, 510, 120, 6).status, 'stopped');
  send(clock, 650, 0xfa, 0xf8);
  assert.equal(clock.snapshot(650).status, 'playing');
  assert.equal(clock.snapshot(1200).status, 'lost');
  assert.equal(clock.snapshot(1200).bpm, null);
});
