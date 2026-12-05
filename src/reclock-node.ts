/// <reference types="vite/client" />

import processorUrl from './reclock-processor.ts?worker&url';
import { createReclock } from './reclock.ts';

const registrations = new WeakMap<AudioContext, Promise<void>>();

export async function createReclockNode(context: AudioContext) {
  if (context.audioWorklet) {
    if (!registrations.has(context)) {
      registrations.set(context, context.audioWorklet.addModule(processorUrl).catch(error => {
        registrations.delete(context);
        throw error;
      }));
    }
    await registrations.get(context);
    const node = new AudioWorkletNode(context, 'webchordus-reclock', {
      outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit',
    });
    return {
      node,
      configure: (clock: number, decay: number) => node.port.postMessage({ clock, decay }),
    };
  }

  const reverb = createReclock(context.sampleRate);
  const node = context.createScriptProcessor(512, 2, 2);
  node.onaudioprocess = ({ inputBuffer, outputBuffer }) => {
    reverb.process(inputBuffer.getChannelData(0), inputBuffer.getChannelData(1),
      outputBuffer.getChannelData(0), outputBuffer.getChannelData(1));
  };
  return { node, configure: reverb.configure };
}
