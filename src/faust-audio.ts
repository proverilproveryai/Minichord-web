import type { FaustMonoAudioWorkletNode, FaustMonoScriptProcessorNode } from '@grame/faustwasm';

export const FAUST_VOICES = 16;
export const FAUST_BLOCK_SIZE = 512;

const parameters = ['frequency', 'level', 'harp', 'fast', 'stamp', 'gate', 'cut'] as const;
type Parameter = (typeof parameters)[number];
export type VoiceParameters = Partial<Record<Parameter, number>>;
const path = (parameter: Parameter, voice: number) => '/minichord/' + parameter + voice;

export interface FaustVoiceControls {
  readonly blockDuration: number;
  write(voice: number, values: VoiceParameters, at: number): void;
  cancel(voice: number, at: number): void;
}

type Write = { voice: number; values: VoiceParameters; at: number };

export class BlockParameterQueue {
  private queue: Write[] = [];

  add(event: Write): void {
    const index = this.queue.findIndex(entry => entry.at > event.at);
    if (index < 0) this.queue.push(event);
    else this.queue.splice(index, 0, event);
  }

  cancel(voice: number): void {
    this.queue = this.queue.filter(event => event.voice !== voice);
  }

  flush(at: number, apply: (event: Write) => void): void {
    // Use playbackTime, which describes the output block rather than the time of this callback.
    while (this.queue.length && this.queue[0].at <= at + 1e-7) apply(this.queue.shift()!);
  }
}

function scriptControls(node: FaustMonoScriptProcessorNode, sampleRate: number): FaustVoiceControls {
  const events = new BlockParameterQueue();
  const process = node.onaudioprocess!;
  const apply = ({ voice, values }: Write) => {
    for (const parameter of parameters) {
      const value = values[parameter];
      if (value !== undefined) node.setParamValue(path(parameter, voice), value);
    }
  };
  node.onaudioprocess = event => {
    events.flush(event.playbackTime, apply);
    process.call(node, event);
  };
  return {
    blockDuration: FAUST_BLOCK_SIZE / sampleRate,
    write: (voice, values, at) => events.add({ voice, values, at }),
    cancel(voice, at) {
      events.cancel(voice);
      events.add({ voice, at, values: { gate: 0, cut: 1 } });
    },
  };
}

function workletControls(node: FaustMonoAudioWorkletNode): FaustVoiceControls {
  const voices = Array.from({ length: FAUST_VOICES }, (_, voice) =>
    Object.fromEntries(parameters.map(parameter => {
      const control = node.parameters.get(path(parameter, voice));
      if (!control) throw new Error('Missing Faust parameter ' + path(parameter, voice));
      return [parameter, control];
    })) as Record<Parameter, AudioParam>);
  return {
    blockDuration: 0,
    write(voice, values, at) {
      for (const parameter of parameters) {
        const value = values[parameter];
        if (value !== undefined) voices[voice][parameter].setValueAtTime(value, at);
      }
    },
    cancel(voice, at) {
      const controls = voices[voice];
      for (const parameter of parameters) controls[parameter].cancelScheduledValues(at);
      controls.gate.setValueAtTime(0, at);
      controls.cut.setValueAtTime(1, at);
    },
  };
}

async function loadFaust(prefix: 'dsp' | 'effects') {
  const base = new URL('faust/', document.baseURI);
  const abort = new AbortController();
  async function load(name: string): Promise<Response> {
    const response = await fetch(new URL(name, base), { signal: abort.signal });
    if (!response.ok) throw new Error('Faust resource unavailable: ' + name);
    return response;
  }
  const runtime = new URL('faustwasm.js', base).href;
  const timeout = window.setTimeout(() => abort.abort(), 8000);
  const [{ FaustMonoDspGenerator }, json, module] = await Promise.all([
    import(/* @vite-ignore */ runtime) as Promise<typeof import('@grame/faustwasm')>,
    load(prefix + '-meta.json').then(response => response.text()),
    load(prefix + '-module.wasm').then(async response => WebAssembly.compile(await response.arrayBuffer())),
  ]).finally(() => window.clearTimeout(timeout));
  const generator = new FaustMonoDspGenerator();
  const factory = { module, json, soundfiles: {} };
  return { generator, factory };
}

export async function connectFaust(
  context: AudioContext, outputs: readonly GainNode[],
): Promise<FaustVoiceControls[]> {
  const { generator, factory } = await loadFaust('dsp');
  const controls: FaustVoiceControls[] = [];
  // The first Worklet node registers the processor for this context.
  for (const output of outputs) {
    if (context.audioWorklet) {
      const node = await generator.createNode(context, 'minichord', factory);
      if (!node) throw new Error('Faust AudioWorklet initialization failed');
      controls.push(workletControls(node));
      node.connect(output);
    } else {
      const node = await generator.createNode(context, 'minichord', factory, true, FAUST_BLOCK_SIZE);
      if (!node) throw new Error('Faust ScriptProcessor initialization failed');
      controls.push(scriptControls(node, context.sampleRate));
      node.connect(output);
    }
  }
  return controls;
}

export async function createFaustEffects(context: AudioContext) {
  const { generator, factory } = await loadFaust('effects');
  const node = await generator.createNode(context, 'minichord-fx', factory, !context.audioWorklet, FAUST_BLOCK_SIZE);
  if (!node) throw new Error('Faust effects initialization failed');
  return node;
}
