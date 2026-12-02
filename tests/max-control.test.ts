import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../max/webchordus-wifi-control.js', import.meta.url), 'utf8');

function controller() {
  const outputs: unknown[][] = [];
  let pending: (() => void) | undefined;
  const max = {
    outlet: (...event: unknown[]) => outputs.push(event),
    post() {},
    Task: class {
      private readonly callback: () => void;
      constructor(callback: () => void) { this.callback = callback; }
      schedule() { pending = this.callback; }
      cancel() { pending = undefined; }
    },
    start: () => {},
    stop: () => {},
    allow: () => {},
    reset_pairing: () => {},
    role: (_value: number) => {},
    ready: () => {},
    lifecycle: (_phase: string, _result: string) => {},
    server: (_value: number) => {},
    fault: (_text: string) => {},
  };
  runInNewContext(source, max);
  return {
    max, outputs,
    commands: () => outputs.filter(event => event[0] === 0),
    expire: () => { const task = pending; pending = undefined; task?.(); },
  };
}

test('Start waits for the script to load and Stop permits a fresh session', () => {
  const control = controller();
  const { max } = control;
  max.start();
  max.start();
  max.lifecycle('start', 'success');
  max.lifecycle('loadend', 'success');
  assert.deepEqual(control.commands(), [[0, 'script', 'start']]);
  max.ready();
  max.ready();
  max.server(1);
  max.stop();
  max.server(0);
  assert.deepEqual(control.commands(), [[0, 'script', 'start'], [0, 'start'], [0, 'stop'], [0, 'script', 'stop']]);
  assert.ok(control.outputs.some(event => event[0] === 2 && event[1] === 1));
  max.lifecycle('terminated', 'success');
  max.start();
  assert.deepEqual(control.commands().at(-1), [0, 'script', 'start']);
});

test('pairing commands go only to a running server track', () => {
  const { max, commands } = controller();
  max.allow();
  max.reset_pairing();
  assert.deepEqual(commands(), []);
  max.start();
  max.ready();
  max.server(1);
  max.allow();
  max.reset_pairing();
  assert.deepEqual(commands().slice(-2), [[0, 'allow'], [0, 'reset_pairing']]);
  max.role(1);
  max.allow();
  max.reset_pairing();
  assert.deepEqual(commands().at(-1), [0, 'stop']);
});

test('harp never starts Node and an unresponsive startup reports failure', () => {
  const control = controller();
  const { max } = control;
  max.role(1);
  max.start();
  assert.deepEqual(control.commands(), []);
  max.role(0);
  max.start();
  control.expire();
  assert.deepEqual(control.commands().at(-1), [0, 'script', 'stop']);
  assert.ok(control.outputs.some(event => String(event[2]).includes('did not respond')));
});

test('a bind failure is visible and does not flush the active harp track', () => {
  const { max, outputs } = controller();
  max.start();
  max.ready();
  max.fault('Port 8765 is already in use');
  max.lifecycle('terminated', 'success');
  assert.deepEqual(outputs.filter(event => event[0] === 2), [[2, 0]]);
  assert.deepEqual(outputs.filter(event => event[0] === 1).at(-1), [1, 'set', 'Port 8765 is already in use']);
});
