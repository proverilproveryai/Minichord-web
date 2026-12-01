import './style.css';
import { mountInstrument } from './instrument-ui.ts';
import { hasNativeMidi } from './midi-panel.ts';
import { isLivePage } from './live-network.ts';

if (isLivePage()) window.addEventListener('hashchange', () => location.reload());

const entry = document.querySelector<HTMLElement>('#entry')!;
const enter = document.querySelector<HTMLButtonElement>('#enter-fullscreen')!;
const status = document.querySelector<HTMLElement>('#fullscreen-status')!;
const template = document.querySelector<HTMLTemplateElement>('#instrument-template')!;
const target = document.documentElement;
let application: HTMLElement | undefined;
let instrument: ReturnType<typeof mountInstrument> | undefined;
let requesting = false;

function showInstrument(): void {
  if (!application) {
    application = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    document.body.append(application);
    instrument = mountInstrument();
  }
  entry.hidden = true;
  application.hidden = false;
  instrument?.openChords();
}

function showMessage(message: string): void {
  status.textContent = message;
  status.hidden = !message;
}

function requestFailed(): void {
  requesting = false;
  enter.disabled = false;
  showMessage('Не удалось развернуть инструмент. Попробуйте ещё раз.');
  enter.focus();
}

if (hasNativeMidi()) {
  showInstrument();
} else if (!document.fullscreenEnabled || typeof target.requestFullscreen !== 'function') {
  enter.disabled = true;
  showMessage('В этом браузере для страницы недоступен полноэкранный режим.');
} else {
  enter.addEventListener('click', () => {
    if (requesting) return;
    requesting = true;
    enter.disabled = true;
    showMessage('');
    void target.requestFullscreen().catch(requestFailed);
  });

  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement === target && requesting) {
      requesting = false;
      enter.disabled = false;
      showInstrument();
    } else if (document.fullscreenElement !== target && application && !application.hidden) {
      instrument?.silence();
      application.hidden = true;
      entry.hidden = false;
      enter.focus();
    }
  });
}
