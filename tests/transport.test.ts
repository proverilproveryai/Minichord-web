import assert from 'node:assert/strict';
import test from 'node:test';
import { ARP_DIVISIONS, Arpeggiator, arpPitches, arpStartPitches } from '../src/arpeggiator.ts';
import { LiveTransport } from '../src/live-transport.ts';
import { InternalTransport, type TransportSnapshot } from '../src/transport.ts';
import type { ArpStep } from '../src/performance-events.ts';
import { scaleRoots, type NoteEvent, type PlayingWindow } from '../src/instrument.ts';

const c = [48, 52, 55, 60];
const g = [55, 59, 62, 67];
const cMajor = scaleRoots(0, 'ionian');

function tickArp(arp: Arpeggiator, snapshot: TransportSnapshot, now: number, chord: number[]): void {
  arp.setHarmony(chord, cMajor);
  arp.update(snapshot, now);
}

function fixture(onStep?: (step: ArpStep) => void) {
  const events: NoteEvent[] = [];
  const audio: Array<{ at: number; until: number; note: number; cancelled: boolean }> = [];
  const createArp = (slot: PlayingWindow) => new Arpeggiator(slot, {
    scheduleAudio(event, at, until) {
      const voice = { at, until, note: event.note, cancelled: false };
      audio.push(voice);
      return () => { voice.cancelled = true; };
    },
    playMidi(event) { events.push(event); },
  }, onStep);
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
    const tick = (now: number) => tickArp(arp, clock.read(now), now, c);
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
    tickArp(arp, { state: 'playing', bpm: 120, revision: 1, beat: now / 500 }, now, chord);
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

test('a timbre change only rebuilds a future arpeggio attack on the same beat', () => {
  const { createArp, audio, events } = fixture();
  const arp = createArp('upper');
  arp.settings.gate = 95;
  arp.setArmed(true);
  const tick = (now: number) => tickArp(arp, { state: 'playing', bpm: 120, revision: 1, beat: now / 500 }, now, c);
  tick(0);
  tick(220);
  arp.refreshPendingAudio(221);
  tick(221);
  assert.equal(audio[0].cancelled, false);
  assert.equal(audio[1].cancelled, true);
  assert.equal(audio[1].at, audio[2].at);
  assert.equal(audio[1].note, audio[2].note);
  assert.deepEqual(events.map(event => event.type), ['noteOn']);
  tick(250);
  assert.deepEqual(events.map(event => [event.type, event.note]), [['noteOn', 48], ['noteOff', 48], ['noteOn', 52]]);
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
    tickArp(upper, clock.read(now), now, c);
    tickArp(lower, clock.read(now), now, g);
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
  lower.update({ state: 'lost' }, 550);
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
  tickArp(arp, clock.read(0), 0, c);
  clock.update({ position: 4.2, tempo: 120, playing: true, at: 100 }, 100);
  const before = clock.read(220);
  arp.update(before, 220);
  assert.equal(audio[1].note, 52);

  clock.update({ position: 1.1, tempo: 60, playing: true, at: 225 }, 225);
  const after = clock.read(225);
  assert.ok(before.state === 'playing' && after.state === 'playing' && before.revision !== after.revision);
  arp.update(after, 225);
  assert.equal(audio[1].cancelled, true);
  assert.deepEqual(events.map(event => event.type), ['noteOn', 'noteOff']);
  arp.update(clock.read(625), 625);
  assert.deepEqual(events.map(event => event.note), [48, 48, 48]);
});

test('a clock stall skips expired steps without sending delayed MIDI bursts', () => {
  const steps: ArpStep[] = [];
  const { createArp, events } = fixture(step => steps.push(step));
  const arp = createArp('lower');
  const transport = new InternalTransport();
  transport.start(0);
  arp.setArmed(true);
  const tick = (now: number) => tickArp(arp, transport.read(now), now, c);
  tick(0);
  tick(220);
  assert.deepEqual(steps.map(step => ({ ...step, index: step.index + 1 })),
    [{ index: 1, division: 0.5, note: 48, at: 0 }]);
  tick(720);
  assert.deepEqual(events.map(event => event.type), ['noteOn', 'noteOff']);
  assert.equal(steps.length, 1);
  tick(750);
  assert.deepEqual(events.map(event => event.note), [48, 48, 60]);
  assert.deepEqual(steps[1], { index: 3, division: 0.5, note: 60, at: 750 });
});

test('start pads omit duplicate pitch classes and notes outside the common mode', () => {
  const dMajor = [50, 54, 57, 62];
  assert.deepEqual(arpStartPitches(dMajor, cMajor), [2, 9]);
  assert.deepEqual(arpPitches(dMajor, 1, 0, 9), [57, 62, 50, 54]);
  assert.deepEqual(arpStartPitches([67, 60, 55, 52], cMajor), [4, 7, 0]);
  assert.deepEqual(arpStartPitches([49, 54, 56], cMajor), []);
});

test('chosen first pitch uses the direction-dependent register and keeps the cyclic pattern', () => {
  assert.deepEqual(arpPitches(c, 2, 0, 4), [52, 55, 60, 64, 67, 72, 48]);
  assert.deepEqual(arpPitches(c, 2, 1, 4), [64, 60, 55, 52, 48, 72, 67]);
  assert.deepEqual(arpPitches(c, 1, 2, 4), [52, 55, 60, 55, 52, 48]);
  assert.deepEqual(arpPitches(c, 1, 0, 3), arpPitches(c, 1, 0));
});

test('a different pad replaces a queued step on the same grid and leaves the active gate intact', () => {
  const { createArp, audio, events } = fixture();
  const arp = createArp('upper');
  const clock = new InternalTransport();
  arp.settings.gate = 90;
  arp.setHarmony(c, cMajor);
  arp.setArmed(true);
  clock.start(0);
  arp.update(clock.read(0), 0);
  arp.update(clock.read(215), 215);
  assert.equal(audio[1].note, 52);
  arp.selectStart(7);
  arp.update(clock.read(220), 220);
  assert.equal(audio[0].cancelled, false);
  assert.equal(audio[1].cancelled, true);
  assert.equal(audio[2].note, 55);
  assert.equal(audio[2].at, 250);
  assert.equal(events.length, 1);

  arp.update(clock.read(225), 225);
  arp.update(clock.read(250), 250);
  assert.deepEqual(events.map(event => [event.type, event.note]), [['noteOn', 48], ['noteOff', 48], ['noteOn', 55]]);
  arp.update(clock.read(470), 470);
  arp.update(clock.read(500), 500);
  assert.equal(events.at(-1)?.note, 60);
  arp.selectStart(7);
  arp.update(clock.read(720), 720);
  arp.update(clock.read(750), 750);
  assert.equal(events.at(-1)?.note, 55);
});

test('two windows retain independent starts through a shared chord and fall back only when unavailable', () => {
  const { createArp, events } = fixture();
  const clock = new InternalTransport();
  const upper = createArp('upper');
  const lower = createArp('lower');
  for (const arp of [upper, lower]) {
    arp.setHarmony(c, cMajor);
    arp.setArmed(true);
  }
  upper.selectStart(7);
  lower.selectStart(4);
  clock.start(0);
  for (const arp of [upper, lower]) arp.update(clock.read(0), 0);

  const firstAttacks = () => events.filter(event => event.type === 'noteOn').map(event => [event.window, event.note]);
  assert.deepEqual(firstAttacks(), [['upper', 55], ['lower', 52]]);
  const next = [59, 62, 67, 71];
  for (const arp of [upper, lower]) {
    arp.setHarmony(next, cMajor);
    arp.update(clock.read(220), 220);
    arp.update(clock.read(250), 250);
  }
  assert.equal(upper.startPitch, 7);
  assert.equal(lower.startPitch, undefined);
  assert.deepEqual(firstAttacks().slice(2), [['upper', 67], ['lower', 59]]);

  upper.setHarmony(next, scaleRoots(1, 'ionian'));
  assert.equal(upper.startPitch, undefined);
  assert.deepEqual(upper.availableStarts, []);
});
