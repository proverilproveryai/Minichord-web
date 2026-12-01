type Transport = { position: number; tempo: number; playing: boolean; at: number };

export class LiveTransport {
  private latest?: Transport & { receivedAt: number };
  private timing?: { rtt: number; offset: number; receivedAt: number };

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
    this.latest = { ...sample, receivedAt: now };
  }

  sample(now: number) {
    const latest = this.latest;
    if (!latest) return undefined;
    const age = now - latest.receivedAt;
    if (age > 1500) return { state: 'lost' as const };
    const sourceAge = this.timing ? now + this.timing.offset - latest.at : age;
    const position = latest.position + (latest.playing ? Math.max(0, Math.min(sourceAge, age + 500)) * latest.tempo / 60000 : 0);
    return {
      state: latest.playing ? 'playing' as const : 'stopped' as const,
      position,
      phase: position - Math.floor(position),
      tempo: latest.tempo,
      rtt: this.timing?.rtt,
    };
  }
}
