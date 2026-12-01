import assert from 'node:assert/strict';
import test from 'node:test';
import { ARP_DIVISIONS, Arpeggiator, arpPitches } from '../src/arpeggiator.ts';
import { LiveTransport } from '../src/live-transport.ts';
import { InternalTransport } from '../src/transport.ts';
import type { NoteEvent, PlayingWindow } from '../src/instrument.ts';

const c = [48, 52, 55, 60];
const g = [55, 59, 62, 67];

function fixture() {
  const events: NoteEvent[] = [];
  const audio: Array<{ at: number; until: number; note: number; cancelled: boolean }> = [];
  const createArp = (slot: PlayingWindow) => new Arpeggiator(slot, {
    scheduleAudio(event, at, until) {
      const voice = { at, until, note: event.note, cancelled: false };
      audio.push(voice);
      return () => { voice.cancelled = true; };
    },
    playMidi(event) { events.push(event); },
  });
  return { createArp, audio, events };
}

test('internal tempo changes preserve phase and Start always resets the beat', () => {
  const transport = new InternalTransport();
  assert.deepEqual(transport.read(100), { state: 'stopped', bpm: 120, beat: 0, revision: 0 });
  transport.start(100);
  transport.setTempo(60, 350);
  assert.equal(transport.read(350).beat, 0.5);
  assert.equal(transport.read(850).beat, 1);
  transport.stop(850);
  assert.equal(transport.read(2500).beat, 1);
  transport.start(3000);
  assert.deepEqual(transport.read(3000), { state: 'playing', bpm: 60, beat: 0, revision: 2 });
});

test('direction, octave stacking and turnarounds use distinct pitches', () => {
  assert.deepEqual(arpPitches([48, 52, 58, 55], 1, 0), [48, 52, 55, 58]);
  assert.deepEqual(arpPitches(c, 2, 1), [72, 67, 64, 60, 55, 52, 48]);
  assert.deepEqual(arpPitches(c, 1, 2), [48, 52, 55, 60, 55, 52]);
});

test('each division and gate schedule audio independently of when MIDI becomes due', () => {
  for (const [division, beats] of ARP_DIVISIONS.entries()) {
    const { createArp, audio, events } = fixture();
    const clock = new InternalTransport();
    const arp = createArp('upper');
    arp.settings.division = division;
    arp.settings.gate = 60;
    arp.setArmed(true);
    clock.setTempo(60, 0);
    clock.start(0);
    const tick = (now: number) => arp.update(clock.read(now), now, c);
    tick(0);
    assert.deepEqual(events.map(event => [event.type, event.note]), [['noteOn', 48]]);
    const second = beats * 1000;
    tick(second - 35);
    assert.ok(Math.abs(audio[1].at - second) < 1e-8);
    assert.ok(Math.abs(audio[1].until - second * 1.6) < 1e-8);
    assert.deepEqual(events.map(event => event.type), ['noteOn', 'noteOff']);
    tick(second);
    tick(second + 1);
    assert.deepEqual(events.map(event => [event.type, event.note]), [['noteOn', 48], ['noteOff', 48], ['noteOn', 52]]);
  }
});

test('harmony changes rewrite a pending attack and keep the original note-off pitch', () => {
  const { createArp, events, audio } = fixture();
  const arp = createArp('lower');
  arp.setArmed(true);
  arp.settings.gate = 90;
  const tick = (now: number, chord: number[]) =>
    arp.update({ state: 'playing', bpm: 120, revision: 1, beat: now / 500 }, now, chord);
  tick(0, c);
  tick(220, c);
  tick(221, g);
  assert.equal(audio[1].note, 52);
  assert.equal(audio[1].cancelled, true);
  assert.equal(audio[2].note, 59);
  tick(250, g);
  assert.deepEqual(events.map(event => [event.type, event.note]), [
    ['noteOn', 48], ['noteOff', 48], ['noteOn', 59],
  ]);
});

test('Stop preserves the latch and swapping or losing transport cancels each window independently', () => {
  const { createArp, events, audio } = fixture();
  const upper = createArp('upper');
  const lower = createArp('lower');
  const clock = new InternalTransport();
  upper.setArmed(true);
  lower.setArmed(true);
  clock.start(0);
  const tick = (now: number) => {
    upper.update(clock.read(now), now, c);
    lower.update(clock.read(now), now, g);
  };
  tick(0);
  clock.stop(50);
  tick(50);
  assert.ok(upper.armed && lower.armed);
  assert.deepEqual(events.map(event => [event.window, event.type]), [
    ['upper', 'noteOn'], ['lower', 'noteOn'], ['upper', 'noteOff'], ['lower', 'noteOff'],
  ]);
  assert.ok(audio.every(voice => voice.cancelled));
  clock.start(500);
  tick(500);
  upper.setArmed(false);
  assert.equal(events.at(-1)?.window, 'upper');
  assert.equal(events.at(-1)?.type, 'noteOff');
  assert.equal(lower.armed, true);
  lower.update({ state: 'lost' }, 550, g);
  assert.equal(lower.armed, false);
  assert.equal(events.at(-1)?.window, 'lower');
  clock.start(800);
  tick(800);
  assert.equal(events.length, 8);
});

test('Live revision cancels a pre-scheduled attack while an ordinary tempo update keeps the grid', () => {
  const { createArp, events, audio } = fixture();
  const arp = createArp('upper');
  const clock = new LiveTransport();
  arp.setArmed(true);
  clock.update({ position: 4, tempo: 120, playing: true, at: 0 }, 0);
  arp.update(clock.read(0), 0, c);
  clock.update({ position: 4.2, tempo: 120, playing: true, at: 100 }, 100);
  const before = clock.read(220);
  arp.update(before, 220, c);
  assert.equal(audio[1].note, 52);

  clock.update({ position: 1.1, tempo: 60, playing: true, at: 225 }, 225);
  const after = clock.read(225);
  assert.ok(before.state === 'playing' && after.state === 'playing' && before.revision !== after.revision);
  arp.update(after, 225, c);
  assert.equal(audio[1].cancelled, true);
  assert.deepEqual(events.map(event => event.type), ['noteOn', 'noteOff']);
  arp.update(clock.read(625), 625, c);
  assert.deepEqual(events.map(event => event.note), [48, 48, 48]);
});

test('a clock stall skips expired steps without sending delayed MIDI bursts', () => {
  const { createArp, events } = fixture();
  const arp = createArp('lower');
  const transport = new InternalTransport();
  transport.start(0);
  arp.setArmed(true);
  const tick = (now: number) => arp.update(transport.read(now), now, c);
  tick(0);
  tick(220);
  tick(720);
  assert.deepEqual(events.map(event => event.type), ['noteOn', 'noteOff']);
  tick(750);
  assert.deepEqual(events.map(event => event.note), [48, 48, 60]);
});
