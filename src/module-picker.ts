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

  function position(): void {
    if (options.hidden) return;
    const rect = toggle.getBoundingClientRect();
    const availableBelow = window.innerHeight - rect.bottom;
    const availableAbove = rect.top;
    const margin = 8;
    const openAbove = options.scrollHeight + margin > availableBelow && availableAbove > availableBelow;
    options.style.width = rect.width + 'px';
    options.style.left = rect.left + 'px';
    options.style.maxHeight = Math.max(0, (openAbove ? availableAbove : availableBelow) - margin) + 'px';
    options.style.top = openAbove ? 'auto' : rect.bottom + 'px';
    options.style.bottom = openAbove ? window.innerHeight - rect.top + 'px' : 'auto';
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

  picker.addEventListener('keydown', event => {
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
  });
  picker.addEventListener('focusout', event => {
    if (event.relatedTarget instanceof Node && !picker.contains(event.relatedTarget)) close();
  });
  document.addEventListener('pointerdown', event => {
    if (event.target instanceof Node && !picker.contains(event.target)) close();
  });
  document.addEventListener('scroll', position, true);
  window.addEventListener('resize', position);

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
