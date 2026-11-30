export type ClockPacket = { at: number; bytes: readonly number[] };

const TICKS_PER_QUARTER = 24;
const TIMING_WINDOW = 24;

export class MidiClock {
  private intervals: number[] = [];
  private previousTick?: number;
  private lastSignal?: number;
  private positionBytes?: number[];
  private nextTick = 0;
  private currentTick = 0;
  private receivedTicks = 0;
  private longGaps = 0;
  private playing = false;
  private lost = false;

  receive(packets: readonly ClockPacket[], receivedAt: number): void {
    const first = packets[0]?.at;
    const last = packets.at(-1)?.at;
    const span = first !== undefined && last !== undefined ? last - first : 0;
    this.expire(receivedAt - (Number.isFinite(span) ? Math.max(0, span) : 0));
    for (const packet of packets) {
      if (!Number.isFinite(packet.at)) continue;
      for (const byte of packet.bytes) {
        switch (byte) {
          case 0xf8:
            this.tick(packet.at, receivedAt);
            break;
          case 0xfa:
            this.nextTick = this.currentTick = 0;
            this.start(receivedAt);
            break;
          case 0xfb:
            this.start(receivedAt);
            break;
          case 0xfc:
            this.playing = false;
            break;
          default:
            if (byte === 0xf2) this.positionBytes = [];
            else if (byte < 0x80 && this.positionBytes) this.songPosition(byte);
            else if (byte >= 0x80 && byte < 0xf8) this.positionBytes = undefined;
        }
      }
    }
  }

  snapshot(now: number) {
    this.expire(now);
    const mean = this.intervals.length >= 3
      ? this.intervals.reduce((sum, interval) => sum + interval, 0) / this.intervals.length
      : undefined;
    const jitter = mean === undefined ? null : Math.sqrt(
      this.intervals.reduce((sum, interval) => sum + (interval - mean) ** 2, 0) / this.intervals.length,
    );
    return {
      bpm: mean === undefined ? null : 60_000 / (TICKS_PER_QUARTER * mean),
      phase: this.currentTick % TICKS_PER_QUARTER / TICKS_PER_QUARTER,
      quarter: Math.floor(this.currentTick / TICKS_PER_QUARTER) + 1,
      status: this.lost ? 'lost' : this.playing ? 'playing' : this.lastSignal === undefined ? 'waiting' : 'stopped',
      receivedTicks: this.receivedTicks,
      longGaps: this.longGaps,
      jitter,
    } as const;
  }

  private songPosition(byte: number): void {
    const bytes = this.positionBytes!;
    bytes.push(byte);
    if (bytes.length === 2) {
      this.nextTick = this.currentTick = (bytes[0] + bytes[1] * 128) * 6;
      this.positionBytes = undefined;
    }
  }

  private start(receivedAt: number): void {
    this.playing = true;
    this.lost = false;
    this.lastSignal ??= receivedAt;
  }

  private tick(at: number, receivedAt: number): void {
    const previous = this.previousTick;
    if (previous !== undefined && at > previous) {
      const interval = at - previous;
      if (this.intervals.length >= 6) {
        const ordered = [...this.intervals].sort((a, b) => a - b);
        const median = ordered[Math.floor(ordered.length / 2)];
        if (interval > median * 1.75) this.longGaps++;
      }
      this.intervals.push(interval);
      if (this.intervals.length > TIMING_WINDOW) this.intervals.shift();
    }
    if (previous === undefined || at >= previous) this.previousTick = at;
    this.lastSignal = receivedAt;
    this.lost = false;
    this.receivedTicks++;
    if (this.playing) this.currentTick = this.nextTick++;
  }

  private expire(now: number): void {
    if (this.lastSignal === undefined || now - this.lastSignal <= 500) return;
    this.lost = true;
    this.playing = false;
    this.previousTick = this.lastSignal = undefined;
    this.positionBytes = undefined;
    this.currentTick = this.nextTick = 0;
    this.intervals = [];
  }
}
