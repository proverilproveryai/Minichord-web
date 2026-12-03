import type { Synth } from './audio.ts';
import { EFFECTS } from './effects.ts';
import { PLAYING_WINDOWS } from './instrument.ts';
import { PerformanceKnobs, percent } from './performance-knobs.ts';
import { SYNTH_SLOTS } from './synth-patch.ts';
import { mountSynthEditor } from './synth-ui.ts';

const element = (id: string) => document.getElementById(id)!;
const activeChoice = (group: HTMLElement) =>
  group.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.dataset.value;

function bindSegments(group: HTMLElement, onChange: () => void): void {
  const choices = group.querySelectorAll('button');
  for (const choice of choices) {
    choice.addEventListener('click', () => {
      for (const button of choices) button.setAttribute('aria-pressed', String(button === choice));
      onChange();
    });
  }
}

export function mountSoundSettings(synth: Synth, refreshArpSound: () => void): void {
  const knobs = new PerformanceKnobs(element('performance-knobs'));
  const synthMode = element('synth-mode');
  const windowTargets = { upper: element('upper-synth'), lower: element('lower-synth') };
  const editor = element('synth-edit-slot');

  function applyRoutes(): void {
    const split = activeChoice(synthMode) === 'two';
    for (const window of PLAYING_WINDOWS) {
      windowTargets[window].hidden = !split;
      const target = split && activeChoice(windowTargets[window]) === 'B' ? 'B' : 'A';
      if (synth.setRoute(window, target) && window === 'lower') refreshArpSound();
    }
  }

  for (const group of [synthMode, windowTargets.upper, windowTargets.lower]) bindSegments(group, applyRoutes);
  bindSegments(editor, () => {
    for (const slot of SYNTH_SLOTS) element('synth-' + slot + '-settings').hidden = activeChoice(editor) !== slot;
  });

  for (const window of PLAYING_WINDOWS) {
    knobs.add(element(window + '-volume'), {
      id: window + '.level', label: 'Громкость', name: window === 'upper' ? 'Верхнее окно' : 'Нижнее окно',
      min: 0, max: 100, format: percent,
      read: () => synth.getVolume(window) * 100, write: value => synth.setVolume(window, value / 100),
    });
  }
  for (const slot of SYNTH_SLOTS) {
    knobs.add(element('synth-' + slot + '-volume'), {
      id: slot + '.level', label: 'Уровень выхода', name: 'Уровень ' + slot,
      min: 0, max: 100, format: percent,
      read: () => synth.getOutputLevel(slot) * 100, write: value => synth.setOutputLevel(slot, value / 100),
    });
    mountSynthEditor(element('synth-' + slot + '-editor'), synth, slot, knobs, () => {
      if (synth.getRoute('lower') === slot) refreshArpSound();
    });
  }
  for (const effect of EFFECTS) {
    for (const slot of SYNTH_SLOTS) {
      knobs.add(element(effect + '-knobs'), {
        id: effect + '.' + slot, label: 'Посылка ' + slot,
        name: (effect === 'delay' ? 'Delay' : 'Reverb') + ' ' + slot,
        min: 0, max: 100, format: percent,
        read: () => synth.effects.getLevel(effect, slot) * 100,
        write: value => synth.effects.setLevel(effect, slot, value / 100),
      });
    }
  }
  const division = document.querySelector<HTMLSelectElement>('#delay-division')!;
  division.addEventListener('change', () => synth.effects.setDivision(Number(division.value)));
  knobs.add(element('delay-knobs'), {
    id: 'delay.feedback', label: 'Feedback', min: 0, max: 75, format: percent,
    read: () => synth.effects.getFeedback() * 100, write: value => synth.effects.setFeedback(value / 100),
  });
  knobs.add(element('reverb-knobs'), {
    id: 'reverb.tail', label: 'Хвост реверберации', min: 0.5, max: 6, step: 0.1, format: value => value.toFixed(1) + ' с',
    read: () => synth.effects.getTail(), write: value => synth.effects.setTail(value),
  });
  knobs.render();
  applyRoutes();
}
