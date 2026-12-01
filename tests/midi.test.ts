import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MidiOutput } from '../src/midi.ts';
import type { NoteEvent, PlayingWindow } from '../src/instrument.ts';

const note = (type: NoteEvent['type'], window: PlayingWindow, voice: string, pitch = 60, velocity = 90): NoteEvent =>
  type === 'noteOn' ? { type, window, voice, note: pitch, timbre: 'chord', velocity } : { type, window, voice, note: pitch };

const sink = (id: string, messages: number[][], channel = 1) =>
  ({ id, channel, send: (bytes: number[]) => messages.push(bytes) });

test('a shared port, channel and note stay active until both parties release', () => {
  const output = new MidiOutput();
  const messages: number[][] = [];
  output.setRoute('upper', sink('shared', messages));
  output.setRoute('lower', sink('shared', messages));
  output.play([note('noteOn', 'upper', '1', 60, 33), note('noteOn', 'lower', 'a', 60, 127), note('noteOn', 'lower', 'b')]);
  output.play([note('noteOff', 'lower', 'a'), note('noteOff', 'upper', '1')]);
  assert.deepEqual(messages, [[0x90, 60, 33]]);
  output.play([note('noteOff', 'lower', 'b')]);
  assert.deepEqual(messages, [[0x90, 60, 33], [0x80, 60, 0]]);
});

test('separate ports both use channel 1 and channels can also be split on one port', () => {
  const output = new MidiOutput();
  const chords: number[][] = [];
  const harp: number[][] = [];
  output.setRoute('upper', sink('a', chords));
  output.setRoute('lower', sink('b', harp));
  output.play([note('noteOn', 'upper', '0'), note('noteOn', 'lower', '0')]);
  assert.deepEqual(chords, [[0x90, 60, 90]]);
  assert.deepEqual(harp, [[0x90, 60, 90]]);

  output.setRoute('lower', sink('a', chords, 16));
  output.play([note('noteOn', 'lower', '1')]);
  assert.deepEqual(chords, [[0x90, 60, 90], [0x9F, 60, 90]]);
  assert.deepEqual(harp, [[0x90, 60, 90], [0x80, 60, 0]]);
  output.silence();
  assert.deepEqual(chords.slice(2), [[0x80, 60, 0], [0x8F, 60, 0]]);
});

test('chord voicing sends disappeared notes off before new notes on', () => {
  const output = new MidiOutput();
  const messages: number[][] = [];
  output.setRoute('upper', sink('a', messages));
  output.play([note('noteOn', 'upper', '0', 48), note('noteOn', 'upper', '2', 55)]);
  messages.length = 0;
  output.play([
    note('noteOff', 'upper', '2', 55), note('noteOff', 'upper', '0', 48),
    note('noteOn', 'upper', '0', 55), note('noteOn', 'upper', '2', 58),
  ]);
  assert.deepEqual(messages, [[0x80, 48, 0], [0x90, 58, 90]]);
});

test('changing one shared route releases only its unshared notes on the previous port', () => {
  const output = new MidiOutput();
  const a: number[][] = [];
  const b: number[][] = [];
  output.setRoute('upper', sink('a', a));
  output.setRoute('lower', sink('a', a));
  output.play([note('noteOn', 'upper', '1'), note('noteOn', 'lower', '1'), note('noteOn', 'upper', '2', 64)]);
  output.setRoute('upper', sink('b', b));
  output.play([note('noteOff', 'upper', '1'), note('noteOff', 'upper', '2', 64)]);
  assert.deepEqual(a, [[0x90, 60, 90], [0x90, 64, 90], [0x80, 64, 0]]);
  assert.deepEqual(b, []);
  output.play([note('noteOn', 'upper', '1'), note('noteOff', 'lower', '1')]);
  assert.deepEqual(b, [[0x90, 60, 90]]);
  assert.deepEqual(a.at(-1), [0x80, 60, 0]);
});

test('one disconnected destination does not interrupt another', () => {
  const failed: string[] = [];
  const output = new MidiOutput(id => failed.push(id));
  const harp: number[][] = [];
  output.setRoute('upper', { id: 'bad', channel: 1, send: () => { throw new Error('disconnected'); } });
  output.setRoute('lower', sink('lower', harp));
  output.play([note('noteOn', 'upper', '1'), note('noteOn', 'lower', '1')]);
  output.play([note('noteOn', 'upper', '2'), note('noteOff', 'lower', '1')]);
  assert.deepEqual(failed, ['bad']);
  assert.deepEqual(harp, [[0x90, 60, 90], [0x80, 60, 0]]);
});

test('switching between separate and shared routes releases only redirected voices', () => {
  const output = new MidiOutput();
  const shared: number[][] = [];
  const separate: number[][] = [];
  const upper = sink('upper', shared);
  const lower = sink('lower', separate);
  output.setRoutes({ upper, lower });
  output.play([note('noteOn', 'upper', 'held'), note('noteOn', 'lower', 'first')]);

  output.setRoutes({ upper, lower: upper });
  output.play([note('noteOff', 'lower', 'first'), note('noteOn', 'lower', 'second')]);
  assert.deepEqual(shared, [[0x90, 60, 90]]);
  assert.deepEqual(separate, [[0x90, 60, 90], [0x80, 60, 0]]);

  output.setRoutes({ upper, lower });
  output.play([note('noteOff', 'lower', 'second'), note('noteOff', 'upper', 'held')]);
  assert.deepEqual(shared, [[0x90, 60, 90], [0x80, 60, 0]]);
  output.play([note('noteOn', 'lower', 'third')]);
  assert.deepEqual(separate.at(-1), [0x90, 60, 90]);
});
