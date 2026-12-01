import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FaustMonoWebAudioDsp, FaustWasmInstantiator } from '@grame/faustwasm/dist/esm/index.js';

test('the compiled effects bus starts with finite samples and produces crossed delay repeats', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'minichord-effects-test-'));
  try {
    const compiler = fileURLToPath(new URL('../node_modules/@grame/faustwasm/scripts/faust2wasm.js', import.meta.url));
    const source = fileURLToPath(new URL('../audio/effects.dsp', import.meta.url));
    execFileSync(process.execPath, [compiler, source, directory, '-no-template']);
    const json = await readFile(join(directory, 'dsp-meta.json'), 'utf8');
    const module = await WebAssembly.compile(await readFile(join(directory, 'dsp-module.wasm')));
    const instance = await FaustWasmInstantiator.createAsyncMonoDSPInstance({ module, json, soundfiles: {} });
    const sampleRate = 48000;
    const blockSize = 512;
    const dsp = new FaustMonoWebAudioDsp(instance, sampleRate, 4, blockSize, {});
    dsp.start();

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
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
