import './style.css';
import { mountInstrument } from './instrument-ui.ts';
import { isLivePage } from './live-network.ts';

const live = isLivePage();
const standalone =
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const mobile = appleMobile || /Android|Mobile/.test(navigator.userAgent);
const portrait = window.matchMedia('(orientation: portrait)');
const rotation = document.querySelector<HTMLElement>('#rotate-screen')!;
const entry = document.querySelector<HTMLElement>('#entry')!;
const enter = document.querySelector<HTMLButtonElement>('#enter-fullscreen')!;
const status = document.querySelector<HTMLElement>('#fullscreen-status')!;
const template = document.querySelector<HTMLTemplateElement>('#instrument-template')!;
const target = document.documentElement;
const blocked = () => mobile && portrait.matches;
let application: HTMLElement | undefined;
let instrument: ReturnType<typeof mountInstrument> | undefined;
let requesting = false;
let resumeAfterRotation = false;

function showInstrument(): void {
  if (blocked()) return;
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
  rotation.hidden = true;
  application.hidden = false;
  if (!live && !resumeAfterRotation) instrument?.openChords();
  resumeAfterRotation = false;
}

function hideInstrument(): void {
  if (application && !application.hidden) {
    instrument?.silence();
    application.hidden = true;
  }
  delete target.dataset.performance;
}

function showMessage(message: string): void {
  status.textContent = message;
  status.hidden = !message;
}

function showLauncher(): void {
  entry.hidden = false;
  enter.hidden = false;
  showMessage('');
  if (standalone) enter.textContent = 'Играть автономно';
  else if (appleMobile) {
    enter.hidden = true;
    const name = live ? 'webchordus Live' : 'webchordus';
    showMessage('В Chrome нажмите «Поделиться» рядом с адресной строкой, выберите «На экран “Домой”» и нажмите «Добавить». Затем запустите ' + name + ' со значка.');
  } else if (!document.fullscreenEnabled || typeof target.requestFullscreen !== 'function') {
    enter.hidden = true;
    showMessage('В этом браузере для страницы недоступен полноэкранный режим.');
  }
}

function leaveInstrument(): void {
  if (blocked()) {
    updateOrientation();
    return;
  }
  hideInstrument();
  showLauncher();
  if (!enter.hidden) enter.focus();
}

function updateOrientation(): void {
  const needsRotation = blocked();
  rotation.hidden = !needsRotation;
  if (needsRotation) {
    if (application && !application.hidden) resumeAfterRotation = true;
    hideInstrument();
    entry.hidden = true;
  } else if ((standalone && live) || (resumeAfterRotation && (standalone || document.fullscreenElement === target))) {
    showInstrument();
  } else if (!application || application.hidden) {
    showLauncher();
  }
}

if (!live) {
  document.querySelector<HTMLElement>('#pages-welcome')!.hidden = false;
  document.querySelector<HTMLElement>('#download-live')!.hidden = false;
}

enter.addEventListener('click', () => {
  if (blocked() || requesting) return;
  if (standalone) {
    showInstrument();
    return;
  }
  requesting = true;
  enter.disabled = true;
  showMessage('');
  void target.requestFullscreen().catch(() => {
    requesting = false;
    enter.disabled = false;
    if (!blocked()) {
      showMessage('Не удалось развернуть инструмент. Попробуйте ещё раз.');
      enter.focus();
    }
  });
});

document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement === target && requesting) {
    requesting = false;
    enter.disabled = false;
    showInstrument();
  } else if (document.fullscreenElement !== target && application && !application.hidden && !standalone) {
    leaveInstrument();
  }
});
if (mobile) portrait.addEventListener('change', updateOrientation);
updateOrientation();
