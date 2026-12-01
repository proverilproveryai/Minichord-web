import './style.css';
import { mountInstrument } from './instrument-ui.ts';
import { isLivePage } from './live-network.ts';
import { currentLiveToken, mountLiveLinkForm } from './live-link-ui.ts';

const live = isLivePage();
if (live) window.addEventListener('hashchange', () => location.reload());
const standalone =
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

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
    instrument = mountInstrument(!standalone);
    if (standalone && !live) {
      const back = application.querySelector<HTMLButtonElement>('#back-to-launcher')!;
      back.hidden = false;
      back.addEventListener('click', leaveInstrument);
    }
  }
  entry.hidden = true;
  application.hidden = false;
  if (live && !currentLiveToken()) instrument?.openConnection();
  else instrument?.openChords();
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

if (standalone && live) {
  showInstrument();
} else if (standalone) {
  enter.textContent = 'Играть автономно';
  enter.addEventListener('click', showInstrument);
  mountLiveLinkForm(document.querySelector<HTMLElement>('#launch-live')!);
} else if (appleMobile) {
  enter.hidden = true;
  showMessage('Откройте меню «Поделиться» в Safari, выберите «На экран “Домой”» и включите «Открывать как веб-приложение». Затем запустите Minichord со значка.');
} else if (!document.fullscreenEnabled || typeof target.requestFullscreen !== 'function') {
  enter.hidden = true;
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
      leaveInstrument();
    }
  });
}
