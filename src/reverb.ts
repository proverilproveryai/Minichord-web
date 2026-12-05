import { createTailLimiter, effectGains } from './effect-mix.ts';
import type { loadFaustEffect } from './faust-audio.ts';
import { RECLOCK_DEFAULTS } from './reclock.ts';
import type { createReclockNode } from './reclock-node.ts';

export type ReverbMode = 'room' | 'reclock';
export const ROOM_DEFAULTS = { level: 0, tail: 1.8 };
export const createReverbSettings = () => ({
  mode: 'room' as ReverbMode,
  room: { ...ROOM_DEFAULTS },
  reclock: { ...RECLOCK_DEFAULTS },
});
type ReverbSettings = ReturnType<typeof createReverbSettings>;
type ReverbStatus = 'ready' | 'loading' | 'error';

export async function createReverb(context: AudioContext, input: AudioNode,
  createRoom: Awaited<ReturnType<typeof loadFaustEffect>>, statusChanged: () => void) {
  const output = context.createGain();
  const dry = context.createGain();
  const stereo = context.createGain();
  stereo.channelCount = 2;
  stereo.channelCountMode = 'explicit';
  input.connect(dry).connect(output);
  input.connect(stereo);

  function wetReturn(node: AudioNode) {
    const wet = context.createGain();
    wet.gain.value = 0;
    node.connect(createTailLimiter(context)).connect(wet).connect(output);
    return wet.gain;
  }

  const room = await createRoom(context);
  stereo.connect(room);
  const roomGain = wetReturn(room);
  let roomStarted = false;
  let reclock: { processor: Awaited<ReturnType<typeof createReclockNode>>; send: AudioParam; wet: AudioParam } | undefined;
  let status: ReverbStatus = 'ready';
  let settings = createReverbSettings();

  function setStatus(next: ReverbStatus): void {
    status = next;
    statusChanged();
  }

  async function loadReclock(): Promise<void> {
    setStatus('loading');
    const closed = () => context.state === 'closed';
    try {
      const { createReclockNode } = await import('./reclock-node.ts');
      if (closed()) return;
      const processor = await createReclockNode(context);
      if (closed()) return;
      const send = context.createGain();
      send.gain.value = 0;
      stereo.connect(send).connect(processor.node);
      const dcBlock = context.createBiquadFilter();
      dcBlock.type = 'highpass';
      dcBlock.frequency.value = 24;
      processor.node.connect(dcBlock);
      reclock = { processor, send: send.gain, wet: wetReturn(dcBlock) };
      setStatus('ready');
      apply();
    } catch {
      if (!closed()) setStatus('error');
    }
  }

  function apply(): void {
    const now = context.currentTime;
    const smooth = (param: AudioParam, value: number) => param.setTargetAtTime(value, now, 0.015);
    const roomLevel = settings.mode === 'room' ? settings.room.level : 0;
    const reclockMix = settings.mode === 'reclock' && reclock ? settings.reclock.mix : 0;
    const gains = effectGains('crossfade', reclockMix);
    room.setParamValue('/webchordus-reverb/tail', settings.room.tail);
    if (roomLevel > 0 && !roomStarted) {
      room.start();
      roomStarted = true;
    }
    smooth(roomGain, effectGains('additive', roomLevel).wet);
    smooth(dry.gain, gains.dry);
    if (reclock) {
      reclock.processor.configure(settings.reclock.clock, settings.reclock.decay);
      smooth(reclock.send, Number(reclockMix > 0));
      smooth(reclock.wet, gains.wet);
    }
  }

  return {
    output,
    get status(): ReverbStatus { return settings.mode === 'room' ? 'ready' : status; },
    update(next: ReverbSettings): void {
      settings = next;
      apply();
      if (next.mode === 'reclock' && next.reclock.mix > 0 && !reclock && status !== 'loading') {
        void loadReclock();
      }
    },
  };
}
