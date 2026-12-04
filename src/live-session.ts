const labels = {
  waiting: 'webchordus ещё не привязан',
  pending: 'Ожидание подтверждения в Max',
  connecting: 'Подключение к Ableton Live…',
  connected: 'Подключено к Ableton Live',
  disconnected: 'Связь с Ableton Live прервана',
  error: 'Ошибка подключения к Ableton Live',
};

type SessionState = keyof typeof labels;
export type LiveSessionChanged = (state: SessionState, label: string) => void;

export function setupLiveSession(openSocket: () => void, sessionChanged: LiveSessionChanged) {
  const button = document.querySelector<HTMLButtonElement>('#live-pair')!;
  const indicator = document.querySelector<HTMLElement>('#live-session')!;
  const details = document.querySelector<HTMLElement>('#live-pair-status')!;
  let ticket: string | undefined;
  let timer: number | undefined;
  let request: AbortController | undefined;
  let suspended = false;

  function display(state: SessionState, hint: string, action?: string): void {
    indicator.hidden = false;
    indicator.dataset.state = state;
    indicator.textContent = labels[state];
    details.textContent = hint;
    button.hidden = !action;
    if (action) button.textContent = action;
    sessionChanged(state, labels[state]);
  }

  type Action = 'check' | 'pair' | 'poll';

  function retry(action: Action, delay: number): void {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { void run(action); }, delay);
  }

  async function run(action: Action): Promise<void> {
    if (suspended || request) return;
    window.clearTimeout(timer);
    if (action === 'pair' && ticket) action = 'poll';
    const controller = new AbortController();
    request = controller;
    button.disabled = true;
    const timeout = window.setTimeout(() => controller.abort(), 4000);
    try {
      const path = action === 'check' ? '/live/session'
        : action === 'pair' ? '/live/pair' : '/live/pair/' + ticket;
      const response = await fetch(path, {
        method: action === 'check' ? 'GET' : 'POST',
        signal: controller.signal,
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('Live session unavailable');
      const result = await response.json();
      if (suspended || request !== controller) return;
      switch (result.state) {
        case 'ready':
        case 'approved':
          ticket = undefined;
          display('connecting', '');
          openSocket();
          break;
        case 'pending':
          ticket = result.ticket ?? ticket;
          display('pending', 'Нажмите Allow в устройстве webchordus Wi-Fi в Ableton.');
          retry('poll', 500);
          break;
        case 'unpaired':
        case 'expired':
          ticket = undefined;
          display('waiting', result.state === 'expired'
            ? 'Время подтверждения истекло. Попробуйте ещё раз.'
            : 'Нажмите «Подключить», затем подтвердите запрос кнопкой Allow в Max.', 'Подключить');
          break;
        case 'occupied':
          display('pending', 'Другой запрос уже ждёт подтверждения в Max.', 'Повторить');
          break;
        case 'pairedElsewhere':
          display('waiting', 'Max уже запомнил другое приложение. Для смены устройства нажмите Reset pairing в Max.', 'Подключить');
          break;
        case 'busy':
          display('disconnected', 'Закройте другую вкладку webchordus, подключённую к Live.');
          retry('check', 2000);
          break;
        default:
          throw new Error('Unexpected Live session state');
      }
    } catch {
      if (suspended || request !== controller) return;
      display('disconnected', 'Проверьте Wi-Fi и нажмите Start в webchordus Wi-Fi.');
      retry(action === 'poll' ? 'poll' : 'check', 2000);
    } finally {
      window.clearTimeout(timeout);
      if (request === controller) {
        request = undefined;
        button.disabled = false;
      }
    }
  }

  button.addEventListener('click', () => { void run('pair'); });
  display('connecting', '');
  void run('check');
  return {
    connected: () => display('connected', ''),
    disconnected(wasConnected: boolean) {
      if (suspended) return;
      display(wasConnected ? 'disconnected' : 'error', 'Переподключение к Live…');
      retry('check', 2000);
    },
    pause() {
      suspended = true;
      window.clearTimeout(timer);
      request?.abort();
      request = undefined;
    },
    resume() {
      suspended = false;
      void run(ticket ? 'poll' : 'check');
    },
  };
}
