import type { ModuleKind, PlayingWindow } from './instrument.ts';

export function setupModulePicker(
  host: HTMLElement, slot: PlayingWindow, onSelect: (kind: ModuleKind) => void,
): { showCurrent: (kind: ModuleKind) => void; close: () => void } {
  const picker = host.querySelector<HTMLElement>('.module-picker')!;
  const toggle = picker.querySelector<HTMLButtonElement>('.module-choice')!;
  const options = picker.querySelector<HTMLElement>('.module-options')!;
  const choices = [...options.querySelectorAll<HTMLButtonElement>('button[data-kind]')];
  const label = 'Модуль — ' + host.getAttribute('aria-label');
  options.id = slot + '-module-options';
  toggle.setAttribute('aria-controls', options.id);
  document.getElementById('module-menu-layer')!.append(options);
  const viewport = window.visualViewport;

  function position(): void {
    if (options.hidden) return;
    const rect = toggle.getBoundingClientRect();
    const margin = 8;
    const left = (viewport?.offsetLeft ?? 0) + margin;
    const top = (viewport?.offsetTop ?? 0) + margin;
    const right = left + (viewport?.width ?? window.innerWidth) - margin * 2;
    const bottom = top + (viewport?.height ?? window.innerHeight) - margin * 2;
    const width = Math.min(Math.max(rect.width, 144), Math.max(0, right - left));
    options.style.width = width + 'px';
    options.style.left = Math.max(left, Math.min(rect.left, right - width)) + 'px';
    const below = Math.max(0, bottom - Math.max(top, rect.bottom));
    const above = Math.max(0, Math.min(rect.top, bottom) - top);
    const fullHeight = options.scrollHeight + 2;
    const aboveAnchor = fullHeight > below && above > below;
    const height = Math.min(fullHeight, aboveAnchor ? above : below);
    options.style.maxHeight = height + 'px';
    options.style.top = (aboveAnchor ? Math.min(rect.top, bottom) - height : Math.max(top, rect.bottom)) + 'px';
  }

  function close(): void {
    options.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
  }

  function open(focus: boolean): void {
    options.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    position();
    if (focus) (choices.find(choice => choice.getAttribute('aria-pressed') === 'true') ?? choices[0]).focus();
  }

  toggle.addEventListener('click', event => {
    if (options.hidden) open(event.detail === 0);
    else close();
  });
  for (const choice of choices) {
    choice.addEventListener('click', event => {
      close();
      onSelect(choice.dataset.kind as ModuleKind);
      if (event.detail === 0) toggle.focus();
    });
  }

  function navigate(event: KeyboardEvent): void {
    if (event.key === 'Escape' && !options.hidden) {
      event.preventDefault();
      close();
      toggle.focus();
      return;
    }
    const direction = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!direction) return;
    event.preventDefault();
    if (options.hidden) open(true);
    else {
      const current = choices.findIndex(choice => choice === document.activeElement);
      choices[(Math.max(0, current) + direction + choices.length) % choices.length].focus();
    }
  }
  const contains = (node: Node) => picker.contains(node) || options.contains(node);
  for (const element of [picker, options]) {
    element.addEventListener('keydown', navigate);
    element.addEventListener('focusout', event => {
      if (event.relatedTarget instanceof Node && !contains(event.relatedTarget)) close();
    });
  }
  document.addEventListener('pointerdown', event => {
    if (event.target instanceof Node && !contains(event.target)) close();
  });
  document.addEventListener('scroll', position, true);
  window.addEventListener('resize', position);
  viewport?.addEventListener('resize', position);
  viewport?.addEventListener('scroll', position);

  return {
    close,
    showCurrent(kind) {
      for (const choice of choices) {
        const selected = choice.dataset.kind === kind;
        choice.setAttribute('aria-pressed', String(selected));
        if (selected) {
          toggle.textContent = choice.textContent;
          toggle.setAttribute('aria-label', label + ', ' + choice.textContent);
        }
      }
    },
  };
}
