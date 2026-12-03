import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FaustMonoWebAudioDsp, FaustWasmInstantiator } from '@grame/faustwasm/dist/esm/index.js';

const sampleRate = 48000;
const blockSize = 512;

async function compile(source: string) {
  const directory = await mkdtemp(join(tmpdir(), 'webchordus-dsp-test-'));
  try {
    const compiler = fileURLToPath(new URL('../node_modules/@grame/faustwasm/scripts/faust2wasm.js', import.meta.url));
    const input = fileURLToPath(new URL('../audio/' + source + '.dsp', import.meta.url));
    execFileSync(process.execPath, [compiler, input, directory, '-no-template']);
    const json = await readFile(join(directory, 'dsp-meta.json'), 'utf8');
    const module = await WebAssembly.compile(await readFile(join(directory, 'dsp-module.wasm')));
    const instance = await FaustWasmInstantiator.createAsyncMonoDSPInstance({ module, json, soundfiles: {} });
    const dsp = new FaustMonoWebAudioDsp(instance, sampleRate, 4, blockSize, {});
    dsp.start();
    return dsp;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test('the compiled effects bus starts with finite samples and produces crossed delay repeats', async () => {
  const dsp = await compile('effects');
  const input = Array.from({ length: 4 }, () => new Float32Array(blockSize));
  const output = Array.from({ length: 2 }, () => new Float32Array(blockSize));
  const peaks = output.map(() => ({ frame: 0, magnitude: 0 }));
  input[0][0] = 1;
  for (let frame = 0; frame < sampleRate; frame += blockSize) {
    dsp.compute(input, output);
    input[0][0] = 0;
    output.forEach((samples, channel) => {
      assert.ok(samples.every(Number.isFinite), 'Non-finite return in block starting at frame ' + frame);
      const peak = peaks[channel];
      samples.forEach((sample, index) => {
        if (Math.abs(sample) > peak.magnitude) {
          peak.magnitude = Math.abs(sample);
          peak.frame = frame + index;
        }
      });
    });
  }
  assert.ok(peaks[0].magnitude > 0.1);
  assert.ok(peaks[1].magnitude > 0.01);
  assert.ok(Math.abs(peaks[0].frame / sampleRate - 0.375) < 0.001);
  assert.ok(Math.abs(peaks[1].frame / sampleRate - 0.750) < 0.001);
});

const rms = (values: Float32Array) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);

test('the guitar re-tunes a reused voice, damps on release and cuts without a discontinuity', async () => {
  const dsp = await compile('guitar');
  const output = [new Float32Array(blockSize)];
  const set = (values: Record<string, number>) => {
    for (const [parameter, value] of Object.entries(values)) dsp.setParamValue('/webchordus-guitar/' + parameter + '0', value);
  };
  function render(blocks: number): Float32Array {
    const samples = new Float32Array(blocks * blockSize);
    for (let block = 0; block < blocks; block++) {
      dsp.compute([], output);
      assert.ok(output[0].every(Number.isFinite));
      samples.set(output[0], block * blockSize);
    }
    return samples;
  }
  function correlation(samples: Float32Array, period: number): number {
    const previous = samples.slice(0, -period);
    const next = samples.slice(period);
    return previous.reduce((total, sample, index) => total + sample * next[index], 0)
      / (previous.length * rms(previous) * rms(next));
  }

  for (const [index, note] of [36, 57, 81].entries()) {
    const frequency = 440 * 2 ** ((note - 69) / 12);
    set({ frequency, level: 1, stamp: index + 1, gate: 1, damping: 0.12 });
    const sample = render(21).slice(2500, 7800);
    assert.ok(rms(sample) > 0.002, 'The string rings after the pick transient');
    assert.ok(correlation(sample, Math.round(sampleRate / frequency)) > 0.9, 'The string follows the new pitch');
  }
  set({ gate: 0 });
  const release = render(16);
  assert.ok(rms(release.slice(0, 2000)) > 0.001);
  assert.ok(release.slice(Math.ceil(0.12 * sampleRate) + 1).every(sample => sample === 0));

  set({ frequency: 220, stamp: 4, gate: 1 });
  const before = render(7);
  set({ gate: 0, cut: 1 });
  const cut = render(1);
  assert.ok(rms(before) > 0.002);
  assert.ok(Math.abs(cut[0] - before.at(-1)!) < 0.045);
  assert.ok(cut.slice(242).every(sample => sample === 0));
});
