import type { GraphicsState } from './graphics/state.ts';

export const heartbeat = 900;
export const channelName = (session: string) => 'webchordus:projection:' + session;
export type ProjectionMessage =
  | { type: 'ready' | 'closed' }
  | { type: 'frame'; state: GraphicsState };

export function openChannel(session: string): BroadcastChannel | undefined {
  try { return new BroadcastChannel(channelName(session)); }
  catch { return undefined; }
}
