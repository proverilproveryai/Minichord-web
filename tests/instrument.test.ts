import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Instrument, type ChordMask, type NoteEvent, type RowMask } from '../src/instrument.ts';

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
        const instrument = new Instrument();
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
  const instrument = new Instrument();
  assert.equal(instrument.harmony.label, 'C');
  assert.deepEqual(instrument.dispatch({ type: 'silence' }), []);
  assert.deepEqual(instrument.dispatch({ type: 'string', id: 'finger', string: 0 }), [
    { type: 'noteOn', voice: 'finger', part: 'harp', note: 60 },
  ]);
});

test('slash replaces the first position, and sharp raises both chord and slash note', () => {
  const instrument = new Instrument();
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
  const instrument = new Instrument();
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
  const instrument = new Instrument();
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
  const instrument = new Instrument();
  const harp = (id: string, string: number) => instrument.dispatch({ type: 'string', id, string });
  assert.equal(harp('first', 0)[0].note, 60);
  down(instrument, 'G', 2);
  assert.deepEqual(harp('first', 0), []);
  assert.equal(harp('second', 0)[0].note, 67);
  assert.deepEqual(up(instrument, 'first'), [
    { type: 'noteOff', voice: 'first', part: 'harp', note: 60 },
  ]);
  assert.deepEqual(harp('second', 1).map(({ type, note }) => [type, note]), [
    ['noteOff', 67], ['noteOn', 71],
  ]);
});

test('hold preserves the chord until disabled and silence clears all active voices', () => {
  const instrument = new Instrument();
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
    started.map(event => ({ ...event, type: 'noteOff' })));
  assert.deepEqual(up(instrument, 'finger'), []);
  assert.equal(down(instrument, 'F', 0).length, 4);
});

test('switching hold off while a chord button is stuck clears the chord but leaves the harp', () => {
  const instrument = new Instrument();
  instrument.dispatch({ type: 'hold', enabled: true });
  down(instrument, 'stale', 1);
  instrument.dispatch({ type: 'string', id: 'finger', string: 0 });
  assert.deepEqual(instrument.dispatch({ type: 'hold', enabled: false }).map(event => [event.part, event.note]), [
    ['chord', 48], ['chord', 52], ['chord', 55], ['chord', 60],
  ]);
  assert.deepEqual(up(instrument, 'stale'), []);
  assert.equal(down(instrument, 'next', 2).length, 4);
  assert.equal(instrument.harmony.label, 'G');
  assert.deepEqual(up(instrument, 'finger'), [{ type: 'noteOff', voice: 'finger', part: 'harp', note: 60 }]);
  assert.equal(up(instrument, 'next').length, 4);
});

test('panic resets hold and remains safe across rapid switching', () => {
  const instrument = new Instrument();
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
