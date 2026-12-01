import { parseLiveLink, readLiveToken } from './live-link.ts';

const SESSION_KEY = 'minichord-live-session';

export function currentLiveToken(): string | undefined {
  if (location.hash) return readLiveToken(location.hash);
  try {
    const token = localStorage.getItem(SESSION_KEY);
    if (token) return readLiveToken('#live=' + token);
  } catch {
    // The full address still works if browser storage is unavailable.
  }
}

export function rememberLiveToken(token: string): void {
  try {
    localStorage.setItem(SESSION_KEY, token);
  } catch {
    // The current connection does not rely on browser storage.
  }
}

export function mountLiveLinkForm(host: HTMLElement, local = false): void {
  const template = document.querySelector<HTMLTemplateElement>('#live-link-template')!;
  host.append(template.content.cloneNode(true));
  const form = host.querySelector('form')!;
  const input = form.querySelector('input')!;
  const status = form.querySelector<HTMLElement>('[role="status"]')!;
  form.hidden = false;
  host.hidden = false;
  input.addEventListener('input', () => { status.textContent = ''; });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const link = parseLiveLink(input.value, local ? location.origin : undefined);
    if (!link) {
      status.textContent = local
        ? 'Вставьте полную ссылку Max для адреса, с которого добавлен этот значок.'
        : 'Вставьте полный локальный адрес из Minichord Wi-Fi, включая #live=…';
      return;
    }
    input.value = '';
    if (!local) {
      link.searchParams.set('from', 'pages');
      location.assign(link.href);
      return;
    }
    if (location.hash === link.hash) location.reload();
    else location.hash = link.hash;
  });
}
