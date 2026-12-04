export function createStereoChorus(context: AudioContext) {
  const input = context.createChannelSplitter(2);
  // Upmix a mono source before splitting. A stereo insert keeps its channels.
  const stereo = context.createGain();
  stereo.channelCount = 2;
  stereo.channelCountMode = 'explicit';
  stereo.connect(input);
  const output = context.createChannelMerger(2);
  const lfo = context.createOscillator();
  const depths = ([0, 1] as const).map(channel => {
    const delay = context.createDelay(0.02);
    const depth = context.createGain();
    delay.delayTime.value = 0.007;
    depth.gain.value = 0;
    lfo.connect(depth).connect(delay.delayTime);
    input.connect(delay, channel).connect(output, 0, channel);
    return depth;
  });
  lfo.start();

  return {
    input: stereo,
    output,
    update(rate: number, amount: number) {
      const now = context.currentTime;
      lfo.frequency.setTargetAtTime(rate, now, 0.02);
      depths[0].gain.setTargetAtTime(amount * 0.003, now, 0.02);
      depths[1].gain.setTargetAtTime(amount * -0.003, now, 0.02);
    },
    dispose() { lfo.stop(); },
  };
}
