import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Instrument, SharedHarmony, scaleRoots, type ChordMask, type NoteEvent, type RowMask } from '../src/instrument.ts';

const rootOffsets = [5, 0, 7, 2, 9, 4, 11];
const expected = [
  [1, [0, 4, 7, 12]], [2, [0, 3, 7, 12]], [4, [0, 4, 10, 7]],
  [5, [0, 4, 11, 7]], [6, [0, 3, 10, 7]], [3, [0, 3, 6, 12]],
  [7, [0, 4, 8, 12]],
] as const;

const down = (instrument: Instrument, id: string, column: number, row: RowMask = 1) =>
  instrument.dispatch({ type: 'down', id, control: { kind: 'chord', column, row } });
const sharp = (instrument: Instrument) =>
  instrument.dispatch({ type: 'down', id: 'sharp', control: { kind: 'sharp' } });
const up = (instrument: Instrument, id: string) => instrument.dispatch({ type: 'up', id });

test('all 98 root, voicing and sharp combinations produce the reference chord and harp patterns', () => {
  rootOffsets.forEach((root, column) => {
    for (const [mask, offsets] of expected) {
      for (const raised of [false, true]) {
        const instrument = new Instrument('upper');
        if (raised) assert.deepEqual(sharp(instrument), []);
        for (const row of [1, 2, 4] as const) {
          if (mask & row) down(instrument, String(row), column, row);
        }
        const name = 'column=' + column + ' mask=' + mask + ' sharp=' + raised;
        const base = root + Number(raised);
        assert.equal(instrument.harmony.mask, mask as ChordMask, name);
        assert.deepEqual(instrument.harmony.chord, offsets.map(offset => 48 + base + offset), name);
        const strings = [0, 12, 24, 36].flatMap(octave =>
          offsets.slice(0, 3).map(offset => 60 + base + octave + offset));
        assert.deepEqual(instrument.harmony.harp, strings, name);
      }
    }
  });
});

test('starting harp plays C while the chord is silent', () => {
  const instrument = new Instrument('upper');
  assert.equal(instrument.harmony.label, 'C');
  assert.deepEqual(instrument.dispatch({ type: 'silence' }), []);
  assert.deepEqual(instrument.dispatch({ type: 'string', id: 'finger', string: 0 }), [
    { type: 'noteOn', window: 'upper', voice: 'finger', note: 60, timbre: 'harp', velocity: 90 },
  ]);
});

test('slash replaces the first position, and sharp raises both chord and slash note', () => {
  const instrument = new Instrument('upper');
  down(instrument, 'A', 4, 2);
  down(instrument, 'E', 5);
  assert.equal(instrument.harmony.label, 'Am/E');
  assert.deepEqual(instrument.harmony.chord, [52, 60, 64, 69]);
  assert.deepEqual(instrument.harmony.harp.slice(0, 3), [64, 72, 76]);
  sharp(instrument);
  assert.equal(instrument.harmony.label, 'A♯m/F');
  assert.deepEqual(instrument.harmony.chord, [53, 61, 65, 70]);
  assert.deepEqual(up(instrument, 'sharp'), []);
  assert.equal(instrument.harmony.label, 'A♯m/F');
});

test('multiple slash buttons use matrix order, and a released root can be replaced', () => {
  const instrument = new Instrument('upper');
  down(instrument, 'C', 1);
  down(instrument, 'B', 6);
  down(instrument, 'G', 2);
  assert.equal(instrument.harmony.label, 'C/B');
  assert.deepEqual(up(instrument, 'C'), []);
  assert.deepEqual(up(instrument, 'B'), []);
  down(instrument, 'D', 3);
  assert.equal(instrument.harmony.label, 'D/G');
});

test('releases keep the last harmony and the last matrix release stops the chord', () => {
  const instrument = new Instrument('upper');
  down(instrument, 'root', 1);
  const changes = down(instrument, 'seventh', 1, 4);
  assert.deepEqual(changes.map(({ type, note }) => [type, note]), [
    ['noteOff', 55], ['noteOff', 60], ['noteOn', 59], ['noteOn', 55],
  ]);
  assert.deepEqual(up(instrument, 'seventh'), []);
  assert.equal(instrument.harmony.label, 'Cmaj7');
  assert.equal(up(instrument, 'root').length, 4);
  assert.equal(instrument.harmony.label, 'Cmaj7');
});

test('held harp voices keep original notes while new touches use the new harmony', () => {
  const instrument = new Instrument('upper');
  const harp = (id: string, string: number) => instrument.dispatch({ type: 'string', id, string });
  assert.equal(harp('first', 0)[0].note, 60);
  down(instrument, 'G', 2);
  assert.deepEqual(harp('first', 0), []);
  assert.equal(harp('second', 0)[0].note, 67);
  assert.deepEqual(up(instrument, 'first'), [
    { type: 'noteOff', window: 'upper', voice: 'first', note: 60 },
  ]);
  assert.deepEqual(harp('second', 1).map(({ type, note }) => [type, note]), [
    ['noteOff', 67], ['noteOn', 71],
  ]);
});

test('hold preserves the chord until disabled and silence clears all active voices', () => {
  const instrument = new Instrument('upper');
  instrument.dispatch({ type: 'hold', enabled: true });
  down(instrument, 'C', 1);
  assert.deepEqual(up(instrument, 'C'), []);
  down(instrument, 'D', 3, 2);
  assert.deepEqual(up(instrument, 'D'), []);
  const release = instrument.dispatch({ type: 'hold', enabled: false });
  assert.deepEqual(release.map(event => event.note), [50, 53, 57, 62]);
  assert.ok(release.every(event => event.type === 'noteOff'));
  const started: NoteEvent[] = [
    ...down(instrument, 'C', 1),
    ...instrument.dispatch({ type: 'string', id: 'finger', string: 0 }),
  ];
  assert.deepEqual(instrument.dispatch({ type: 'silence' }),
    started.map(({ window, voice, note }) => ({ type: 'noteOff', window, voice, note })));
  assert.deepEqual(up(instrument, 'finger'), []);
  assert.equal(down(instrument, 'F', 0).length, 4);
});

test('switching hold off while a chord button is stuck clears the chord but leaves the harp', () => {
  const instrument = new Instrument('upper');
  instrument.dispatch({ type: 'hold', enabled: true });
  down(instrument, 'stale', 1);
  instrument.dispatch({ type: 'string', id: 'finger', string: 0 });
  assert.deepEqual(instrument.dispatch({ type: 'hold', enabled: false }).map(event => event.note), [
    48, 52, 55, 60,
  ]);
  assert.deepEqual(up(instrument, 'stale'), []);
  assert.equal(down(instrument, 'next', 2).length, 4);
  assert.equal(instrument.harmony.label, 'G');
  assert.deepEqual(up(instrument, 'finger'), [{ type: 'noteOff', window: 'upper', voice: 'finger', note: 60 }]);
  assert.equal(up(instrument, 'next').length, 4);
});

test('panic resets hold and remains safe across rapid switching', () => {
  const instrument = new Instrument('upper');
  const hold = (enabled: boolean) => instrument.dispatch({ type: 'hold', enabled });
  assert.deepEqual(hold(true), []);
  assert.deepEqual(hold(false), []);
  assert.deepEqual(hold(true), []);
  down(instrument, 'C', 1);
  up(instrument, 'C');
  assert.equal(instrument.dispatch({ type: 'silence' }).length, 4);
  assert.equal(instrument.hold, false);
  assert.deepEqual(instrument.dispatch({ type: 'silence' }), []);
  assert.equal(down(instrument, 'C', 1).length, 4);
  assert.equal(up(instrument, 'C').length, 4);
});

test('two matrices share the most recent harmony and keep independent held voices', () => {
  const shared = new SharedHarmony();
  const upper = new Instrument('upper', shared);
  const lower = new Instrument('lower', shared);
  upper.dispatch({ type: 'hold', enabled: true });
  assert.equal(down(upper, 'same-input', 1).length, 4);
  assert.deepEqual(up(upper, 'same-input'), []);
  assert.equal(down(lower, 'same-input', 2).length, 4);
  assert.equal(upper.harmony.label, 'G');
  assert.equal(lower.harmony.label, 'G');
  assert.deepEqual(upper.dispatch({ type: 'silence' }).map(event => [event.window, event.note]), [
    ['upper', 48], ['upper', 52], ['upper', 55], ['upper', 60],
  ]);
  assert.equal(upper.hold, false);
  assert.deepEqual(up(lower, 'same-input').map(event => [event.window, event.note]), [
    ['lower', 55], ['lower', 59], ['lower', 62], ['lower', 67],
  ]);
  assert.equal(upper.harmony.label, 'G');
});

test('harp settings and harmony affect new attacks and preserve the original release pitch', () => {
  const shared = new SharedHarmony();
  const upper = new Instrument('upper', shared);
  const lower = new Instrument('lower', shared);
  const attack = (id: string, string: number) => lower.dispatch({ type: 'string', id, string });
  assert.equal(attack('held', 0)[0].note, 60);
  lower.harpSettings.octave = -1;
  lower.harpSettings.velocity = 45;
  lower.harpSettings.octaves = 1;
  lower.harpSettings.order = 1;
  down(upper, 'G', 2);
  assert.deepEqual(attack('new', 0), [
    { type: 'noteOn', window: 'lower', voice: 'new', note: 62, timbre: 'harp', velocity: 45 },
  ]);
  assert.deepEqual(attack('outside', 3), []);
  assert.deepEqual(up(lower, 'held'), [{ type: 'noteOff', window: 'lower', voice: 'held', note: 60 }]);
});

test('chord knobs apply octave, inversion, spread, and velocity to the window attack', () => {
  const instrument = new Instrument('lower');
  Object.assign(instrument.chordSettings, { octave: 1, inversion: 1, spread: 1, velocity: 127 });
  const events = down(instrument, 'C7', 1, 4);
  assert.deepEqual(events.map(event => event.note), [64, 67, 70, 84]);
  assert.ok(events.every(event => event.type === 'noteOn' && event.window === 'lower'
    && event.timbre === 'chord' && event.velocity === 127));
  instrument.chordSettings.octave = -1;
  assert.deepEqual(up(instrument, 'C7').map(event => event.note), [64, 67, 70, 84]);
});

test('diatonic modes keep the original column order and wrap transposed pitch classes', () => {
  assert.deepEqual(scaleRoots(0, 'ionian'), [5, 0, 7, 2, 9, 4, 11]);
  assert.deepEqual(scaleRoots(0, 'dorian'), [5, 0, 7, 2, 9, 3, 10]);
  assert.deepEqual(scaleRoots(0, 'phrygian'), [5, 0, 7, 1, 8, 3, 10]);
  assert.deepEqual(scaleRoots(0, 'lydian'), [6, 0, 7, 2, 9, 4, 11]);
  assert.deepEqual(scaleRoots(0, 'mixolydian'), [5, 0, 7, 2, 9, 4, 10]);
  assert.deepEqual(scaleRoots(0, 'aeolian'), [5, 0, 7, 2, 8, 3, 10]);
  assert.deepEqual(scaleRoots(0, 'locrian'), [5, 0, 6, 1, 8, 3, 10]);
  assert.deepEqual(scaleRoots(11, 'ionian'), [4, 11, 6, 1, 8, 3, 10]);
});

test('both windows use the current scale for roots, manual chord quality, sharp and slash bass', () => {
  const shared = new SharedHarmony();
  const upper = new Instrument('upper', shared);
  const lower = new Instrument('lower', shared);
  shared.setScale(2, 'dorian');
  assert.deepEqual(upper.roots, [7, 2, 9, 4, 11, 5, 0]);
  assert.deepEqual(lower.roots, upper.roots);
  down(upper, 'main', 5, 2);
  down(upper, 'bass', 0);
  sharp(upper);
  assert.equal(lower.harmony.label, 'F♯m/G♯');
  assert.deepEqual(lower.harmony.chord, [56, 57, 61, 66]);
  assert.deepEqual(lower.harmony.harp.slice(0, 3), [68, 69, 73]);
});

test('scale changes preserve held note releases and apply to new chord and harp attacks', () => {
  const shared = new SharedHarmony();
  const upper = new Instrument('upper', shared);
  const lower = new Instrument('lower', shared);
  const chord = down(upper, 'first', 5);
  const held = lower.dispatch({ type: 'string', id: 'held', string: 0 });
  assert.equal(held[0].note, 64);
  shared.setScale(2, 'dorian');
  assert.equal(shared.current.label, 'F');
  assert.deepEqual(up(upper, 'first').map(event => [event.type, event.note]), chord.map(event => ['noteOff', event.note]));
  assert.equal(up(lower, 'held')[0].note, 64);
  assert.equal(lower.dispatch({ type: 'string', id: 'new', string: 0 })[0].note, 65);
  assert.deepEqual(down(upper, 'next', 5).map(event => event.note), [53, 57, 60, 65]);
});
