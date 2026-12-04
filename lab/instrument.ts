import '../src/visuals/font.ts';
import instrumentMarkup from '../index.html?raw';
import { mountInstrument } from '../src/instrument-ui.ts';
import { isSceneId, scenes } from '../src/visuals/graphics/scenes/index.ts';
import { mountPerformanceVisual } from '../src/visuals/performance-visual.ts';

const id = document.documentElement.dataset.scene;
if (!isSceneId(id)) throw new Error('Unknown instrument surface');
const scene = scenes[id];
const source = new DOMParser().parseFromString(instrumentMarkup, 'text/html');
for (const node of source.querySelectorAll('template, #module-menu-layer')) {
  document.body.append(document.importNode(node, true));
}
const template = document.getElementById('instrument-template') as HTMLTemplateElement;
const shell = template.content.cloneNode(true) as DocumentFragment;
const instrument = shell.querySelector<HTMLElement>('.instrument')!;
instrument.dataset.enter = '';
instrument.querySelector('.screen-actions')?.remove();
instrument.querySelector<HTMLElement>('#upper-window')!.tabIndex = -1;
const brand = instrument.querySelector('h1')!;
const heading = document.createElement('span');
heading.textContent = scene.title;
heading.className = 'surface-name';
brand.append(heading);

const masthead = instrument.querySelector('.masthead')!;
const selector = document.createElement('a');
selector.className = 'surface-selector';
selector.href = './index.html';
selector.textContent = 'Все версии';
masthead.append(selector);

document.body.append(shell);
mountInstrument(false, mountPerformanceVisual(instrument, scene));
if (typeof AudioContext !== 'function') {
  const sound = document.querySelector<HTMLButtonElement>('#audio')!;
  sound.disabled = true;
  sound.textContent = 'Звук недоступен';
}
