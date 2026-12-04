export type MixMode = 'crossfade' | 'additive';

export function effectGains(mode: MixMode, percent: number) {
  const amount = Math.max(0, Math.min(1, percent / 100));
  return mode === 'additive' ? { dry: 1, wet: amount * 0.6 } : { dry: 1 - amount, wet: amount };
}

export function createTailLimiter(context: AudioContext): DynamicsCompressorNode {
  // Contain the wet return before it reaches the instrument's master limiter.
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -16;
  limiter.knee.value = 10;
  limiter.ratio.value = 8;
  limiter.attack.value = 0.008;
  limiter.release.value = 0.18;
  return limiter;
}
