export function createStereoPhaser(context: BaseAudioContext) {
  const input = context.createGain();
  input.channelCount = 2;
  input.channelCountMode = 'explicit';
  const splitter = context.createChannelSplitter(2);
  const output = context.createChannelMerger(2);
  const lfo = context.createOscillator();
  input.connect(splitter);

  const modulation = ([0, 1] as const).map(channel => {
    const depth = context.createGain();
    depth.gain.value = 0;
    lfo.connect(depth);
    const stages = [330, 510, 780, 1210].map(frequency => {
      const filter = context.createBiquadFilter();
      filter.type = 'allpass';
      filter.frequency.value = frequency;
      filter.Q.value = 0.7;
      depth.connect(filter.detune);
      return filter;
    });
    splitter.connect(stages[0], channel);
    for (let stage = 1; stage < stages.length; stage++) stages[stage - 1].connect(stages[stage]);
    stages[stages.length - 1].connect(output, 0, channel);
    return depth.gain;
  });
  lfo.start();

  return {
    input, output,
    update(rate: number, depth: number) {
      const now = context.currentTime;
      lfo.frequency.setTargetAtTime(rate, now, 0.015);
      modulation[0].setTargetAtTime(2200 * depth, now, 0.015);
      modulation[1].setTargetAtTime(-2200 * depth, now, 0.015);
    },
    dispose() { lfo.stop(); },
  };
}
