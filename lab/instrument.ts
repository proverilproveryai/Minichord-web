import './font.ts';
import instrumentMarkup from '../index.html?raw';
import { mountInstrument } from '../src/instrument-ui.ts';
import { createPerformanceState } from './graphics/state.ts';
import { isSceneId, scenes } from './graphics/scenes/index.ts';
import { heartbeat, openChannel, type ProjectionMessage } from './project-channel.ts';
import { fullscreenView, mountVisual, viewButton } from './visual.ts';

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

const state = createPerformanceState();
const visual = mountVisual(id, state.read);
instrument.append(visual.target);
document.body.append(shell);
state.subscribe(visual.invalidate);

const full = viewButton('На весь экран');
visual.tools.append(full);
fullscreenView(visual.target, full);

const projection = viewButton('Вынести проекцию');
projection.classList.add('open-projection');
visual.tools.append(projection);
const session = Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16).padStart(8, '0')).join('');
let channel: BroadcastChannel | undefined;
let popup: Window | null = null;
let pending: number | undefined;
let timer: number | undefined;

function sendFrame(): void {
  if (popup?.closed) {
    window.clearInterval(timer);
    timer = undefined;
    popup = null;
    return;
  }
  if (popup) channel?.postMessage({ type: 'frame', state: state.read() } satisfies ProjectionMessage);
}

projection.addEventListener('click', () => {
  if (popup && !popup.closed) {
    popup.focus();
    return;
  }
  channel ??= openChannel(session);
  if (!channel) { full.click(); return; }
  const url = new URL('./projection.html', location.href);
  url.searchParams.set('scene', id);
  url.searchParams.set('session', session);
  popup = window.open(url, 'webchordus-' + session, 'popup,width=1000,height=660');
  if (!popup) { full.click(); return; }
  popup.opener = null;
  channel.onmessage = ({ data }: MessageEvent<ProjectionMessage>) => {
    if (data.type === 'ready') sendFrame();
  };
  window.clearInterval(timer);
  timer = window.setInterval(sendFrame, heartbeat);
  sendFrame();
});

state.subscribe(() => {
  if (popup && pending === undefined) {
    pending = requestAnimationFrame(() => {
      pending = undefined;
      sendFrame();
    });
  }
});
window.addEventListener('pagehide', () => {
  channel?.postMessage({ type: 'closed' } satisfies ProjectionMessage);
  window.clearInterval(timer);
  timer = undefined;
});
window.addEventListener('pageshow', event => {
  if (event.persisted && popup && !popup.closed && timer === undefined) {
    timer = window.setInterval(sendFrame, heartbeat);
    sendFrame();
  }
});

// Window focus can move to a projector. Hidden documents still release voices.
mountInstrument(false, state.accept);
if (typeof AudioContext !== 'function') {
  const sound = document.querySelector<HTMLButtonElement>('#audio')!;
  sound.disabled = true;
  sound.textContent = 'Звук недоступен';
}
