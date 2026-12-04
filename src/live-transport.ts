import type { PlaybackLoop, TransportSnapshot, TransportSource } from './transport.ts';

type Meter = { numerator: number; denominator: number; offset: number };
type Transport = { position: number; tempo: number; playing: boolean; at: number; meter?: Meter; loop?: PlaybackLoop };

function inside(position: number, loop: PlaybackLoop): boolean {
  return position >= loop.start && position < loop.start + loop.length;
}

export class LiveTransport implements TransportSource {
  private latest?: Transport & { receivedAt: number };
  private timing?: { rtt: number; offset: number; receivedAt: number };
  private revision = 0;
  private barRevision = 0;
  private loopOffset = 0;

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
      const loop = sample.loop;
      const wrapped = loop && previous.loop?.start === loop.start && previous.loop.length === loop.length
        && inside(previous.position, loop) && inside(sample.position, loop)
        ? Math.round((expected - sample.position) / loop.length) : 0;
      if (loop && wrapped > 0 && Math.abs(sample.position + wrapped * loop.length - expected) <= tolerance) {
        this.revision += wrapped;
        this.loopOffset += wrapped * loop.length;
      } else if (sample.position < previous.position - 0.02 || Math.abs(sample.position - expected) > tolerance) {
        this.revision++;
        this.barRevision++;
        this.loopOffset = 0;
      }
    } else if (sample.playing) {
      this.revision++;
      this.barRevision++;
      this.loopOffset = 0;
    }
    this.latest = { ...sample, receivedAt: now };
  }

  read(now: number): TransportSnapshot {
    const sample = this.project(now);
    if (!sample) return { state: 'waiting' };
    if (sample.state === 'lost') return { state: 'lost' };
    const { meter, position } = sample;
    const length = meter ? meter.numerator * 4 / meter.denominator : 4;
    const offset = meter ? meter.offset * 4 / meter.denominator : ((position % length) + length) % length;
    return {
      state: sample.state, bpm: sample.tempo, beat: position, revision: this.revision + sample.wraps,
      bars: {
        beat: sample.playedBeat, revision: this.barRevision, length, offset,
        signature: meter ? meter.numerator + '/' + meter.denominator : '4/4',
      },
      ...(sample.loop && { loop: sample.loop }),
    };
  }

  sample(now: number) {
    const sample = this.project(now);
    if (!sample || sample.state === 'lost') return sample;
    const { playedBeat: _playedBeat, wraps: _wraps, loop: _loop, ...display } = sample;
    return display;
  }

  private project(now: number) {
    const latest = this.latest;
    if (!latest) return undefined;
    const age = now - latest.receivedAt;
    if (age > 1500) return { state: 'lost' as const };
    const sourceAge = this.timing ? now + this.timing.offset - latest.at : age;
    const advance = latest.playing ? Math.max(0, Math.min(sourceAge, age + 500)) * latest.tempo / 60000 : 0;
    const playedBeat = latest.position + advance + this.loopOffset;
    const loop = latest.playing && latest.loop && inside(latest.position, latest.loop) ? latest.loop : undefined;
    const wraps = loop ? Math.floor((latest.position + advance - loop.start) / loop.length) : 0;
    const position = latest.position + advance - (loop ? wraps * loop.length : 0);
    const meter = latest.meter;
    return {
      state: latest.playing ? 'playing' as const : 'stopped' as const,
      position,
      playedBeat,
      wraps,
      loop,
      phase: position - Math.floor(position),
      tempo: latest.tempo,
      rtt: this.timing?.rtt,
      ...(meter && { meter: { ...meter, offset: ((meter.offset + (position - latest.position) * meter.denominator / 4) % meter.numerator + meter.numerator) % meter.numerator } }),
    };
  }
}
