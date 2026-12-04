import assert from 'node:assert/strict';
import test from 'node:test';
import { euclideanHit, EuclideanPulse, PULSE_RINGS } from '../src/euclidean-pulse.ts';
import { InternalTransport } from '../src/transport.ts';
import { LiveTransport } from '../src/live-transport.ts';
import type { NoteEvent } from '../src/instrument.ts';
import type { NoteAttack } from '../src/step-sequencer.ts';

function fixture() {
  const midi: NoteEvent[] = [];
  const scheduled: { note: NoteAttack; at: number; until: number; cancelled: boolean }[] = [];
  const pulse = new EuclideanPulse('lower', {
    scheduleAudio(note, at, until) {
      const entry = { note, at, until, cancelled: false };
      scheduled.push(entry);
      return () => { entry.cancelled = true; };
    },
    playMidi(event) { midi.push(event); },
  });
  const transport = new InternalTransport();
  transport.start(0);
  pulse.setHarmony([43, 52, 55]);
  pulse.setArmed(true);
  return { pulse, transport, midi, scheduled, update: (now: number) => pulse.update(transport.read(now), now) };
}

test('Euclidean patterns have balanced spacing, exact counts and independent rotations', () => {
  const ring = (count: number, rotation = 0) => Array.from({ length: 8 }, (_, step) =>
    Number(euclideanHit(step, 8, count, rotation))).join('');
  assert.equal(ring(3), '10010010');
  assert.equal(ring(3, 1), '01001001');
  assert.equal(ring(0), '00000000');
  assert.equal(ring(16), '11111111');
  assert.equal(euclideanHit(-1, 8, 3, 1), true);
});

test('three rings can play together and Stop releases their original notes and cancels upcoming audio', () => {
  const { pulse, transport, midi, scheduled, update } = fixture();
  for (const key of ['bass', 'middle', 'top'] as const) pulse.settings[key] = 8;
  update(0);
  assert.deepEqual(midi.map(event => [event.type, event.note, event.window]),
    [['noteOn', 43, 'lower'], ['noteOn', 52, 'lower'], ['noteOn', 55, 'lower']]);
  assert.equal(scheduled[0].until, 125);
  update(225);
  assert.equal(scheduled.length, 6);
  assert.equal(scheduled[3].at, 250);
  transport.stop(230);
  update(230);
  assert.ok(scheduled.slice(3).every(entry => entry.cancelled));
  assert.deepEqual(midi.filter(event => event.type === 'noteOff').map(event => event.note), [43, 52, 55]);
});

test('harmony, mute and tempo changes refresh pending hits without shifting the grid', () => {
  const { pulse, transport, scheduled, midi, update } = fixture();
  pulse.settings.bass = pulse.settings.middle = 8;
  update(0);
  pulse.toggleRing('bass');
  assert.deepEqual(midi.filter(event => event.type === 'noteOff').map(event => event.note), [43]);
  update(225);
  pulse.setHarmony([41, 50, 53]);
  update(225);
  assert.equal(scheduled.find(entry => entry.at === 250 && entry.note.note === 52)?.cancelled, true);
  assert.ok(scheduled.some(entry => entry.at === 250 && entry.note.note === 50 && !entry.cancelled));
  transport.setTempo(60, 225);
  update(225);
  assert.ok(scheduled.every(entry => entry.at !== 250 || entry.cancelled));
  update(250);
  update(275);
  assert.deepEqual(midi.filter(event => event.type === 'noteOn').map(event => event.note), [43, 52, 50, 53]);
  assert.equal(pulse.currentStep, 1);
});

test('octave updates future hits and releases the active notes at their original pitch', () => {
  const { pulse, scheduled, midi, update } = fixture();
  for (const ring of PULSE_RINGS) pulse.settings[ring] = 8;
  update(0);
  update(220);
  pulse.setOctave(1);
  update(220);
  assert.ok(scheduled.slice(3, 6).every(note => note.cancelled));
  assert.deepEqual(scheduled.slice(6).map(entry => [entry.at, entry.note.note]), [[250, 55], [250, 64], [250, 67]]);
  update(250);
  assert.deepEqual(midi.filter(event => event.type === 'noteOff').map(event => event.note), [43, 52, 55]);
  assert.deepEqual(midi.slice(-3).map(event => event.note), [55, 64, 67]);
  assert.equal(pulse.currentStep, 1);
});

test('a Live loop uses its new position and a lost clock disarms the rhythm', () => {
  const { pulse, midi, scheduled, update } = fixture();
  pulse.settings.bass = 8;
  update(0);
  update(225);
  pulse.update({ state: 'playing', beat: 4, bpm: 120, revision: 15 }, 230);
  assert.equal(scheduled.find(entry => entry.at === 250)?.cancelled, true);
  assert.equal(pulse.currentStep, 8);
  assert.equal(midi.at(-1)?.type, 'noteOn');
  pulse.update({ state: 'lost' }, 250);
  assert.equal(pulse.armed, false);
  assert.equal(midi.at(-1)?.type, 'noteOff');
});

test('manual generation honors the current length and leaves Auto and mutes alone', () => {
  const { pulse, transport, update } = fixture();
  transport.stop(0);
  pulse.setSteps(5);
  pulse.toggleRing('bass');
  pulse.setAuto(true);
  pulse.setEveryBars(2);
  const old = PULSE_RINGS.map(ring => Array.from({ length: 5 }, (_, step) => pulse.hasHit(ring, step)));
  pulse.generate();
  update(1000);
  assert.equal(pulse.patternRevision, 1);
  assert.equal(pulse.settings.steps, 5);
  assert.equal(pulse.isMuted('bass'), true);
  assert.equal(pulse.auto, true);
  assert.equal(pulse.everyBars, 2);
  assert.notDeepEqual(PULSE_RINGS.map(ring => Array.from({ length: 5 }, (_, step) => pulse.hasHit(ring, step))), old);
  for (const ring of PULSE_RINGS) assert.ok(pulse.settings[ring] > 0 && pulse.settings[ring] < 5);
});

test('Auto waits for full bars and a manual generation does not reset its interval', () => {
  const { pulse, update } = fixture();
  pulse.setAuto(true);
  pulse.setEveryBars(2);
  update(750); // 1.5 beats into bar 1, so count from beat 4.
  pulse.generate();
  update(5975); // Lookahead schedules the new pattern for beat 12.
  assert.equal(pulse.patternRevision, 1);
  update(6000);
  assert.equal(pulse.patternRevision, 2);
  update(6005);
  assert.equal(pulse.patternRevision, 2);
  pulse.setAuto(false);
  update(10000);
  assert.equal(pulse.patternRevision, 2);
});

test('Auto follows 7/8 and resets after a seek instead of catching up missed patterns', () => {
  const { pulse } = fixture();
  pulse.setAuto(true);
  pulse.setEveryBars(2);
  const play = (beat: number, at: number, revision = 1) => pulse.update({
    state: 'playing', beat, bpm: 120, revision,
    bars: { beat, revision, length: 3.5, offset: beat % 3.5, signature: '7/8' },
  }, at);
  play(0, 0);
  play(6.96, 3480);
  assert.equal(pulse.patternRevision, 0);
  play(7, 3500);
  assert.equal(pulse.patternRevision, 1);
  play(35, 3600, 2);
  assert.equal(pulse.patternRevision, 1);
  play(42, 7100, 2);
  assert.equal(pulse.patternRevision, 2);
});

test('Auto counts four iterations of a one-bar Ableton loop and skips the old grid at the wrap', () => {
  const { pulse, scheduled } = fixture();
  pulse.setAuto(true);
  const clock = new LiveTransport();
  const loop = { start: 8, length: 4 };
  for (let now = 0; now <= 8000; now += 10) {
    if (now % 100 === 0) {
      const offset = (now / 500) % 4;
      clock.update({ position: loop.start + offset, tempo: 120, playing: true, at: now, loop,
        meter: { numerator: 4, denominator: 4, offset } }, now);
    }
    pulse.update(clock.read(now), now);
    if (now < 8000) assert.equal(pulse.patternRevision, 0);
  }
  assert.equal(pulse.patternRevision, 1);
  assert.equal(pulse.currentStep, 16);
  assert.ok(scheduled.every(note => note.at !== 8000 || !note.cancelled));
});

test('loop projection keeps the bar clock moving and seeks reset it', () => {
  const clock = new LiveTransport();
  const loop = { start: 8, length: 4 };
  clock.update({ position: 11.8, tempo: 120, playing: true, at: 0, loop }, 0);
  const projected = clock.read(125);
  assert.ok('bars' in projected && Math.abs(projected.beat - 8.05) < 1e-8);
  assert.ok('bars' in projected && Math.abs((projected.bars?.beat ?? 0) - 12.05) < 1e-8);
  clock.update({ position: 8.1, tempo: 120, playing: true, at: 150, loop }, 150);
  const wrapped = clock.read(150);
  assert.ok('bars' in wrapped && 'bars' in projected && wrapped.bars?.revision === projected.bars?.revision);
  assert.ok('revision' in wrapped && 'revision' in projected && wrapped.revision === projected.revision);
  clock.update({ position: 60, tempo: 120, playing: true, at: 250, loop }, 250);
  const sought = clock.read(250);
  assert.ok('bars' in sought && sought.bars?.beat === 60);
  assert.ok('bars' in sought && 'bars' in wrapped && sought.bars?.revision !== wrapped.bars?.revision);
});
