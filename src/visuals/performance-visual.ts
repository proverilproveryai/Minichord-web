import { createPerformanceState } from './graphics/state.ts';
import type { Scene } from './graphics/scenes/types.ts';
import { mountVisual, viewButton } from './visual.ts';

export function mountPerformanceVisual(instrument: HTMLElement, scene: Scene, collapsible = false) {
  const state = createPerformanceState();
  const visual = mountVisual(scene, state.read);
  instrument.append(visual.target);
  state.subscribe(visual.invalidate);

  if (collapsible) {
    const button = viewButton('Свернуть Atlas');
    button.classList.add('collapse-visual');
    const media = matchMedia('(max-width: 550px), (max-height: 640px)');
    const setCollapsed = (value: boolean) => {
      visual.target.toggleAttribute('data-collapsed', value);
      button.setAttribute('aria-expanded', String(!value));
      button.textContent = value ? 'Развернуть Atlas' : 'Свернуть Atlas';
      visual.invalidate();
    };
    setCollapsed(media.matches);
    media.addEventListener('change', event => setCollapsed(event.matches));
    button.addEventListener('click', () => setCollapsed(!visual.target.hasAttribute('data-collapsed')));
    visual.tools.prepend(button);
  }

  return state.accept;
}
