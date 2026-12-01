import './style.css';
import { mountInstrument } from './instrument-ui.ts';
import { isLivePage } from './live-network.ts';

const live = isLivePage();
if (live) window.addEventListener('hashchange', () => location.reload());
const standalone = !live && (
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true
);

const entry = document.querySelector<HTMLElement>('#entry')!;
const enter = document.querySelector<HTMLButtonElement>('#enter-fullscreen')!;
const status = document.querySelector<HTMLElement>('#fullscreen-status')!;
const template = document.querySelector<HTMLTemplateElement>('#instrument-template')!;
const target = document.documentElement;
let application: HTMLElement | undefined;
let instrument: ReturnType<typeof mountInstrument> | undefined;
let requesting = false;

function showInstrument(): void {
  target.dataset.performance = '';
  if (!application) {
    application = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    document.body.append(application);
    instrument = mountInstrument();
  }
  entry.hidden = true;
  application.hidden = false;
  instrument?.openChords();
}

function leaveInstrument(): void {
  instrument?.silence();
  if (application) application.hidden = true;
  delete target.dataset.performance;
  entry.hidden = false;
  enter.focus();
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

if (standalone) {
  showInstrument();
} else if (!document.fullscreenEnabled || typeof target.requestFullscreen !== 'function') {
  enter.hidden = true;
  showMessage(live
    ? 'Откройте ссылку Live на iPad или Android с поддержкой полноэкранного режима.'
    : 'На iPhone откройте страницу в Safari. В меню «Поделиться» выберите «На экран “Домой”», включите «Открывать как веб-приложение» и запустите Minichord с экрана «Домой».');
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
      leaveInstrument();
    }
  });
}
