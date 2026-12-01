import type { NoteEvent, Part } from './instrument.ts';

export const PARTS = ['chord', 'harp'] as const;

export type MidiRoute = {
  id: string;
  channel: number;
  send: (bytes: number[]) => void;
};

type RoutedVoice = { part: Part; route: MidiRoute; note: number };
const keyOf = ({ route, note }: RoutedVoice) => JSON.stringify([route.id, route.channel, note]);

export class MidiOutput {
  private routes: Partial<Record<Part, MidiRoute>> = {};
  private voices = new Map<string, RoutedVoice>();
  private readonly onError: (id: string) => void;

  constructor(onError: (id: string) => void = () => {}) {
    this.onError = onError;
  }

  setRoute(part: Part, route?: MidiRoute): void {
    this.setRoutes({ ...this.routes, [part]: route });
  }

  setRoutes(routes: Partial<Record<Part, MidiRoute>>): void {
    const changed = PARTS.filter(part =>
      this.routes[part]?.id !== routes[part]?.id || this.routes[part]?.channel !== routes[part]?.channel);
    this.routes = { ...routes };
    if (!changed.length) return;
    const nextVoices = new Map(this.voices);
    for (const [voice, value] of nextVoices) {
      if (changed.includes(value.part)) nextVoices.delete(voice);
    }
    this.reconcile(nextVoices);
  }

  play(events: readonly NoteEvent[]): void {
    if (!events.length) return;
    const next = new Map(this.voices);
    for (const event of events) {
      const voice = event.part + ':' + event.voice;
      const route = this.routes[event.part];
      if (event.type === 'noteOff') {
        if (next.get(voice)?.note === event.note) next.delete(voice);
      } else if (route) {
        next.set(voice, { part: event.part, route, note: event.note });
      }
    }
    this.reconcile(next);
  }

  silence(): void {
    this.reconcile(new Map());
  }

  private reconcile(next: Map<string, RoutedVoice>): void {
    const before = new Map(Array.from(this.voices.values(), voice => [keyOf(voice), voice]));
    const after = new Map(Array.from(next.values(), voice => [keyOf(voice), voice]));
    const failed = new Set<string>();
    const active = new Map(before);
    const send = (voice: RoutedVoice, on: boolean) => {
      if (failed.has(voice.route.id)) return;
      const status = (on ? 0x90 : 0x80) + voice.route.channel - 1;
      try {
        voice.route.send([status, voice.note, on ? 90 : 0]);
        if (on) active.set(keyOf(voice), voice);
        else active.delete(keyOf(voice));
      } catch {
        failed.add(voice.route.id);
      }
    };
    for (const [key, voice] of before) {
      if (!after.has(key)) send(voice, false);
    }
    for (const [key, voice] of after) {
      if (!before.has(key)) send(voice, true);
    }
    this.voices = next;
    for (const id of failed) {
      for (const voice of active.values()) {
        if (voice.route.id !== id) continue;
        try {
          voice.route.send([0x80 + voice.route.channel - 1, voice.note, 0]);
        } catch {
          // A removed endpoint cannot receive releases.
        }
      }
      for (const [voice, value] of this.voices) {
        if (value.route.id === id) this.voices.delete(voice);
      }
      for (const part of PARTS) {
        if (this.routes[part]?.id === id) this.routes[part] = undefined;
      }
      this.onError(id);
    }
  }
}
