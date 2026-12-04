import assert from 'node:assert/strict';
import test from 'node:test';
import { FILTER_DEFAULTS, filterRate, filterResponse, filterSweep } from '../src/filter.ts';

test('Filter shows bypass, passbands and resonant peaks', () => {
  const values = [100, 1000, 10000];
  assert.deepEqual(filterResponse({ ...FILTER_DEFAULTS }, values), [0, 0, 0]);
  const lp = filterResponse({ ...FILTER_DEFAULTS, type: 'lowpass' }, values);
  const hp = filterResponse({ ...FILTER_DEFAULTS, type: 'highpass' }, values);
  assert.ok(lp[0] > -1 && lp[2] < -34);
  assert.ok(hp[2] > -1 && hp[0] < -34);
  const resonant = filterResponse({ ...FILTER_DEFAULTS, type: 'lowpass', resonance: 12 }, values);
  assert.ok(Math.abs(resonant[1] - 12) < 0.001);
  assert.ok(resonant[1] > lp[1]);
});

test('LFO tracks BPM and its modulation stays inside the usable cutoff range', () => {
  const settings = { ...FILTER_DEFAULTS, depth: 2400, rate: 1.65 };
  assert.equal(filterRate(settings, 110), 1.65);
  assert.equal(filterRate({ ...settings, beats: 0.5 }, 120), 4);
  const normal = filterSweep(settings, 48000);
  assert.equal(normal.min, 250);
  assert.equal(normal.max, 4000);
  const nearLimit = filterSweep({ ...settings, frequency: 14000 }, 32000);
  assert.ok(nearLimit.max <= 14400.000001 && nearLimit.depth < settings.depth);
});
