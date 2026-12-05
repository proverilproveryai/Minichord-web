import { createReclock } from './reclock.ts';

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

class ReclockProcessor extends AudioWorkletProcessor {
  private readonly reverb = createReclock(sampleRate);

  constructor() {
    super();
    this.port.onmessage = ({ data: { clock, decay } }: MessageEvent<{ clock: number; decay: number }>) => {
      this.reverb.configure(clock, decay);
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const [leftIn, rightIn] = inputs[0];
    const [leftOut, rightOut] = outputs[0];
    this.reverb.process(leftIn, rightIn, leftOut, rightOut);
    return true;
  }
}

registerProcessor('webchordus-reclock', ReclockProcessor);
