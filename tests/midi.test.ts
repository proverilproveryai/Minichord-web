import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MidiOutput } from '../src/midi.ts';
import type { NoteEvent, Part } from '../src/instrument.ts';

const note = (type: NoteEvent['type'], part: Part, voice: string, pitch = 60): NoteEvent =>
  ({ type, voice, part, note: pitch });

const sink = (id: string, messages: number[][], channel = 1) =>
  ({ id, channel, send: (bytes: number[]) => messages.push(bytes) });

test('a shared port, channel and note stay active until both parties release', () => {
  const output = new MidiOutput();
  const messages: number[][] = [];
  output.setRoute('chord', sink('shared', messages));
  output.setRoute('harp', sink('shared', messages));
  output.play([note('noteOn', 'chord', '1'), note('noteOn', 'harp', 'a'), note('noteOn', 'harp', 'b')]);
  output.play([note('noteOff', 'harp', 'a'), note('noteOff', 'chord', '1')]);
  assert.deepEqual(messages, [[0x90, 60, 90]]);
  output.play([note('noteOff', 'harp', 'b')]);
  assert.deepEqual(messages, [[0x90, 60, 90], [0x80, 60, 0]]);
});

test('separate ports both use channel 1 and channels can also be split on one port', () => {
  const output = new MidiOutput();
  const chords: number[][] = [];
  const harp: number[][] = [];
  output.setRoute('chord', sink('a', chords));
  output.setRoute('harp', sink('b', harp));
  output.play([note('noteOn', 'chord', '0'), note('noteOn', 'harp', '0')]);
  assert.deepEqual(chords, [[0x90, 60, 90]]);
  assert.deepEqual(harp, [[0x90, 60, 90]]);

  output.setRoute('harp', sink('a', chords, 16));
  output.play([note('noteOn', 'harp', '1')]);
  assert.deepEqual(chords, [[0x90, 60, 90], [0x9F, 60, 90]]);
  assert.deepEqual(harp, [[0x90, 60, 90], [0x80, 60, 0]]);
  output.silence();
  assert.deepEqual(chords.slice(2), [[0x80, 60, 0], [0x8F, 60, 0]]);
});

test('chord voicing sends disappeared notes off before new notes on', () => {
  const output = new MidiOutput();
  const messages: number[][] = [];
  output.setRoute('chord', sink('a', messages));
  output.play([note('noteOn', 'chord', '0', 48), note('noteOn', 'chord', '2', 55)]);
  messages.length = 0;
  output.play([
    note('noteOff', 'chord', '2', 55), note('noteOff', 'chord', '0', 48),
    note('noteOn', 'chord', '0', 55), note('noteOn', 'chord', '2', 58),
  ]);
  assert.deepEqual(messages, [[0x80, 48, 0], [0x90, 58, 90]]);
});

test('changing one shared route releases only its unshared notes on the previous port', () => {
  const output = new MidiOutput();
  const a: number[][] = [];
  const b: number[][] = [];
  output.setRoute('chord', sink('a', a));
  output.setRoute('harp', sink('a', a));
  output.play([note('noteOn', 'chord', '1'), note('noteOn', 'harp', '1'), note('noteOn', 'chord', '2', 64)]);
  output.setRoute('chord', sink('b', b));
  output.play([note('noteOff', 'chord', '1'), note('noteOff', 'chord', '2', 64)]);
  assert.deepEqual(a, [[0x90, 60, 90], [0x90, 64, 90], [0x80, 64, 0]]);
  assert.deepEqual(b, []);
  output.play([note('noteOn', 'chord', '1'), note('noteOff', 'harp', '1')]);
  assert.deepEqual(b, [[0x90, 60, 90]]);
  assert.deepEqual(a.at(-1), [0x80, 60, 0]);
});

test('one disconnected destination does not interrupt another', () => {
  const failed: string[] = [];
  const output = new MidiOutput(id => failed.push(id));
  const harp: number[][] = [];
  output.setRoute('chord', { id: 'bad', channel: 1, send: () => { throw new Error('disconnected'); } });
  output.setRoute('harp', sink('harp', harp));
  output.play([note('noteOn', 'chord', '1'), note('noteOn', 'harp', '1')]);
  output.play([note('noteOn', 'chord', '2'), note('noteOff', 'harp', '1')]);
  assert.deepEqual(failed, ['bad']);
  assert.deepEqual(harp, [[0x90, 60, 90], [0x80, 60, 0]]);
});

test('switching between separate and shared routes releases only redirected voices', () => {
  const output = new MidiOutput();
  const shared: number[][] = [];
  const separate: number[][] = [];
  const chord = sink('chord', shared);
  const harp = sink('harp', separate);
  output.setRoutes({ chord, harp });
  output.play([note('noteOn', 'chord', 'held'), note('noteOn', 'harp', 'first')]);

  output.setRoutes({ chord, harp: chord });
  output.play([note('noteOff', 'harp', 'first'), note('noteOn', 'harp', 'second')]);
  assert.deepEqual(shared, [[0x90, 60, 90]]);
  assert.deepEqual(separate, [[0x90, 60, 90], [0x80, 60, 0]]);

  output.setRoutes({ chord, harp });
  output.play([note('noteOff', 'harp', 'second'), note('noteOff', 'chord', 'held')]);
  assert.deepEqual(shared, [[0x90, 60, 90], [0x80, 60, 0]]);
  output.play([note('noteOn', 'harp', 'third')]);
  assert.deepEqual(separate.at(-1), [0x90, 60, 90]);
});
