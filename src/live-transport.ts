import type { TransportSnapshot, TransportSource } from './transport.ts';

type Meter = { numerator: number; denominator: number; offset: number };
type Transport = { position: number; tempo: number; playing: boolean; at: number; meter?: Meter };

export class LiveTransport implements TransportSource {
  private latest?: Transport & { receivedAt: number };
  private timing?: { rtt: number; offset: number; receivedAt: number };
  private revision = 0;

  pong(sentAt: number, at: number, now: number): void {
    const rtt = now - sentAt;
    if (!Number.isFinite(at) || !Number.isFinite(rtt) || rtt < 0 || rtt > 2000) return;
    if (!this.timing || rtt <= this.timing.rtt || now - this.timing.receivedAt > 15000) {
      this.timing = { rtt, offset: at - (sentAt + rtt / 2), receivedAt: now };
    }
  }

  update(sample: Transport, now: number): void {
    if (!Number.isFinite(sample.position) || !Number.isFinite(sample.at) ||
        !Number.isFinite(sample.tempo) || sample.tempo <= 0 || typeof sample.playing !== 'boolean') return;
    const previous = this.latest;
    if (previous && sample.at < previous.at) return;
    if (sample.playing && previous?.playing) {
      const expected = previous.position + (sample.at - previous.at) * previous.tempo / 60_000;
      // Max polls every 100 ms. Allow for one delayed poll and modest tempo changes.
      const tolerance = Math.max(0.125, 150 * previous.tempo / 60_000);
      if (sample.position < previous.position - 0.02 || Math.abs(sample.position - expected) > tolerance) {
        this.revision++;
      }
    } else if (sample.playing) {
      this.revision++;
    }
    this.latest = { ...sample, receivedAt: now };
  }

  read(now: number): TransportSnapshot {
    const sample = this.sample(now);
    if (!sample) return { state: 'waiting' };
    if (sample.state === 'lost') return { state: 'lost' };
    return { state: sample.state, bpm: sample.tempo, beat: sample.position, revision: this.revision };
  }

  sample(now: number) {
    const latest = this.latest;
    if (!latest) return undefined;
    const age = now - latest.receivedAt;
    if (age > 1500) return { state: 'lost' as const };
    const sourceAge = this.timing ? now + this.timing.offset - latest.at : age;
    const advance = latest.playing ? Math.max(0, Math.min(sourceAge, age + 500)) * latest.tempo / 60000 : 0;
    const position = latest.position + advance;
    const meter = latest.meter;
    return {
      state: latest.playing ? 'playing' as const : 'stopped' as const,
      position,
      phase: position - Math.floor(position),
      tempo: latest.tempo,
      rtt: this.timing?.rtt,
      ...(meter && { meter: { ...meter, offset: (meter.offset + advance * meter.denominator / 4) % meter.numerator } }),
    };
  }
}
