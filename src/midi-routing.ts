export function setupMidiRouting(onChange: (shared: boolean) => void): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>('#midi-routing button');
  for (const choice of buttons) {
    choice.addEventListener('click', () => {
      if (choice.getAttribute('aria-pressed') === 'true') return;
      for (const button of buttons) button.setAttribute('aria-pressed', String(button === choice));
      onChange(choice.dataset.value === 'shared');
    });
  }
  document.querySelector<HTMLElement>('#midi-mode')!.hidden = false;
}
