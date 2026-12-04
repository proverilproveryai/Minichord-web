import './surface.css';
import './visuals/font.ts';
import { mountInstrument } from './instrument-ui.ts';
import { isLivePage } from './live-network.ts';
import { mountLiveLinkForm } from './live-link-ui.ts';
import { mountPerformanceVisual } from './visuals/performance-visual.ts';

const live = isLivePage();
const standalone = matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
const entry = document.querySelector<HTMLElement>('#entry')!;
const enter = document.querySelector<HTMLButtonElement>('#enter-fullscreen')!;
const template = document.querySelector<HTMLTemplateElement>('#instrument-template')!;
const root = document.documentElement;
let application: HTMLElement | undefined;
let instrument: ReturnType<typeof mountInstrument> | undefined;
let fullscreen: HTMLButtonElement | undefined;

function syncFullscreen(): void {
  if (fullscreen) fullscreen.hidden = standalone || !document.fullscreenEnabled || Boolean(document.fullscreenElement);
}

function requestFullscreen(): void {
  if (!standalone && document.fullscreenEnabled && !document.fullscreenElement) {
    void root.requestFullscreen().catch(syncFullscreen);
  }
}

function showInstrument(): void {
  root.dataset.playing = '';
  if (!application) {
    application = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    application.dataset.enter = '';
    document.body.append(application);
    instrument = mountInstrument(false, mountPerformanceVisual(application, 'atlas', true));
    application.querySelector('#back-to-launcher')!.addEventListener('click', leaveInstrument);
    fullscreen = application.querySelector<HTMLButtonElement>('#instrument-fullscreen')!;
    fullscreen.addEventListener('click', requestFullscreen);
    const sound = application.querySelector<HTMLButtonElement>('#audio')!;
    if (typeof AudioContext !== 'function') {
      sound.disabled = true;
      sound.textContent = 'Звук недоступен';
    }
  }
  entry.hidden = true;
  application.hidden = false;
  syncFullscreen();
  window.scrollTo(0, 0);
  if (!live) instrument?.openChords();
}

function leaveInstrument(): void {
  instrument?.silence();
  if (application) application.hidden = true;
  delete root.dataset.playing;
  entry.hidden = false;
  enter.focus({ preventScroll: true });
  if (document.fullscreenElement) void document.exitFullscreen().catch(syncFullscreen);
}

if (!live) {
  document.querySelector<HTMLElement>('#pages-welcome')!.hidden = false;
  document.querySelector<HTMLElement>('#download-live')!.hidden = false;
  document.querySelector<HTMLElement>('#live-help')!.hidden = false;
  mountLiveLinkForm(document.querySelector<HTMLElement>('#alternate-live-link')!);
}

enter.textContent = standalone && !live ? 'Играть автономно' : 'Открыть инструмент';
enter.addEventListener('click', () => {
  requestFullscreen();
  showInstrument();
});
document.addEventListener('fullscreenchange', syncFullscreen);
if (standalone && live) showInstrument();
