import { parseLiveLink } from './live-link.ts';

export function mountLiveLinkForm(host: HTMLElement): void {
  const template = document.querySelector<HTMLTemplateElement>('#live-link-template')!;
  host.append(template.content.cloneNode(true));
  const form = host.querySelector('form')!;
  const input = form.querySelector('input')!;
  const status = form.querySelector<HTMLElement>('[role="status"]')!;
  input.addEventListener('input', () => { status.textContent = ''; });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const link = parseLiveLink(input.value);
    if (!link) {
      status.textContent = 'Введите локальный адрес, показанный в webchordus Wi-Fi.';
      return;
    }
    input.value = '';
    link.searchParams.set('from', 'pages');
    location.assign(link.href);
  });
}
