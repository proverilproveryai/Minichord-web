import { PLAYING_WINDOWS, type NoteEvent, type PlayingWindow } from './instrument.ts';

export type MidiRoute = {
  id: string;
  channel: number;
  send: (bytes: number[]) => void;
};

type RoutedVoice = { window: PlayingWindow; route: MidiRoute; note: number; velocity: number };
const keyOf = ({ route, note }: RoutedVoice) => JSON.stringify([route.id, route.channel, note]);

export class MidiOutput {
  private routes: Partial<Record<PlayingWindow, MidiRoute>> = {};
  private voices = new Map<string, RoutedVoice>();
  private readonly onError: (id: string) => void;

  constructor(onError: (id: string) => void = () => {}) {
    this.onError = onError;
  }

  setRoute(window: PlayingWindow, route?: MidiRoute): void {
    this.setRoutes({ ...this.routes, [window]: route });
  }

  setRoutes(routes: Partial<Record<PlayingWindow, MidiRoute>>): void {
    const changed = PLAYING_WINDOWS.filter(window =>
      this.routes[window]?.id !== routes[window]?.id || this.routes[window]?.channel !== routes[window]?.channel);
    this.routes = { ...routes };
    if (!changed.length) return;
    const nextVoices = new Map(this.voices);
    for (const [voice, value] of nextVoices) {
      if (changed.includes(value.window)) nextVoices.delete(voice);
    }
    this.reconcile(nextVoices);
  }

  play(events: readonly NoteEvent[]): void {
    if (!events.length) return;
    const next = new Map(this.voices);
    for (const event of events) {
      const voice = event.window + ':' + event.voice;
      const route = this.routes[event.window];
      if (event.type === 'noteOff') {
        if (next.get(voice)?.note === event.note) next.delete(voice);
      } else if (route) {
        next.set(voice, { window: event.window, route, note: event.note, velocity: event.velocity });
      }
    }
    this.reconcile(next);
  }

  silence(): void {
    this.reconcile(new Map());
  }

  private reconcile(next: Map<string, RoutedVoice>): void {
    const before = this.byDestination(this.voices);
    const after = this.byDestination(next);
    const failed = new Set<string>();
    const active = new Map(before);
    const send = (voice: RoutedVoice, on: boolean) => {
      if (failed.has(voice.route.id)) return;
      const status = (on ? 0x90 : 0x80) + voice.route.channel - 1;
      try {
        voice.route.send([status, voice.note, on ? voice.velocity : 0]);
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
      for (const window of PLAYING_WINDOWS) {
        if (this.routes[window]?.id === id) this.routes[window] = undefined;
      }
      this.onError(id);
    }
  }

  private byDestination(voices: ReadonlyMap<string, RoutedVoice>): Map<string, RoutedVoice> {
    const destinations = new Map<string, RoutedVoice>();
    for (const voice of voices.values()) {
      const key = keyOf(voice);
      if (!destinations.has(key)) destinations.set(key, voice);
    }
    return destinations;
  }
}
