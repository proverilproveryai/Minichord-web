import { mountRenderer } from './graphics/renderer.ts';
import { scenes } from './graphics/scenes/index.ts';
import type { SceneId } from './graphics/scenes/types.ts';
import type { GraphicsState } from './graphics/state.ts';
import { glyphs } from './graphics/glyphs.ts';

function updateDigits(host: HTMLElement, value: string): void {
  if (host.dataset.value === value) return;
  host.dataset.value = value;
  const fragment = document.createDocumentFragment();
  for (const char of value) {
    const glyph = document.createElement('span');
    glyph.className = 'glyph';
    for (const bit of glyphs[char] ?? glyphs['—']) {
      const pixel = document.createElement('i');
      pixel.className = bit === '1' ? 'lit' : '';
      glyph.append(pixel);
    }
    fragment.append(glyph);
  }
  host.replaceChildren(fragment);
}

const transportLabels = { stopped: 'Стоп', playing: 'Ход', waiting: 'Ожидание', lost: 'Связь потеряна' };

export function mountVisual(id: SceneId, read: () => GraphicsState) {
  const target = document.createElement('section');
  target.className = 'visual';
  target.dataset.visual = '';
  target.setAttribute('aria-label', 'Музыкальная визуализация');
  target.innerHTML = `
    <div class="visual-head">
      <span class="visual-legend"></span>
      <span class="visual-tools"></span>
    </div>
    <div class="graphic" aria-hidden="true"></div>
    <div class="visual-readout">
      <output class="graphic-chord" aria-label="Аккорд" aria-live="off"></output>
      <div class="visual-meter">
        <div class="metric">
          <span>BPM</span><span class="pixel tempo-digits" aria-hidden="true"></span>
          <output class="sr-only graphic-tempo" aria-label="Темп" aria-live="off"></output>
        </div>
        <div class="metric">
          <span>Шаг</span><span class="pixel step-digits" aria-hidden="true"></span>
          <output class="sr-only graphic-step" aria-label="Шаг арпеджиатора" aria-live="off"></output>
        </div>
        <div class="metric">
          <span>Транспорт</span><output class="graphic-transport" aria-live="off"></output>
        </div>
      </div>
    </div>`;
  const scene = scenes[id];
  const element = <T extends HTMLElement>(name: string) => target.querySelector<T>('.' + name)!;
  element('visual-legend').textContent = scene.legend;
  const graphic = element('graphic');
  const tools = element('visual-tools');
  const chord = element<HTMLOutputElement>('graphic-chord');
  const tempo = element<HTMLOutputElement>('graphic-tempo');
  const step = element<HTMLOutputElement>('graphic-step');
  const transport = element<HTMLOutputElement>('graphic-transport');
  const tempoDigits = element('tempo-digits');
  const stepDigits = element('step-digits');
  const render = mountRenderer(graphic, scene, read);

  let pending = false;
  function refresh(): void {
    pending = false;
    const state = read();
    const clock = state.clock.snapshot;
    chord.value = state.harmony.label;
    chord.toggleAttribute('data-long', chord.value.length > 5);
    tempo.value = 'bpm' in clock ? String(Number(clock.bpm.toFixed(1))) : '—';
    step.value = state.arp ? String(state.arp.index + 1) : '—';
    transport.value = transportLabels[clock.state];
    target.dataset.transport = clock.state;
    target.dataset.voices = String(state.voices.length);
    updateDigits(tempoDigits, tempo.value);
    updateDigits(stepDigits, step.value);
    render.invalidate();
  }

  const pause = viewButton('Приостановить движение');
  pause.classList.add('pause-visual');
  pause.setAttribute('aria-pressed', 'false');
  pause.addEventListener('click', () => {
    const paused = pause.getAttribute('aria-pressed') !== 'true';
    pause.setAttribute('aria-pressed', String(paused));
    pause.textContent = paused ? 'Возобновить движение' : 'Приостановить движение';
    render.pause(paused);
  });
  tools.append(pause);
  refresh();
  return {
    target,
    tools,
    invalidate() {
      if (!pending) {
        pending = true;
        requestAnimationFrame(refresh);
      }
    },
  };
}

export function viewButton(text: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.className = 'view-button';
  button.type = 'button';
  button.textContent = text;
  return button;
}

export function fullscreenView(target: HTMLElement, button: HTMLButtonElement): void {
  const inertSiblings: HTMLElement[] = [];

  function sync(): void {
    const immersive = document.fullscreenElement === target || target.classList.contains('immersive');
    button.textContent = immersive ? 'Выйти из проекции' : 'На весь экран';
    button.setAttribute('aria-pressed', String(immersive));
    target.classList.toggle('view-fullscreen', immersive);
  }
  function exitFallback(): void {
    target.classList.remove('immersive');
    for (const element of inertSiblings.splice(0)) element.inert = false;
    sync();
    button.focus({ preventScroll: true });
  }
  button.addEventListener('click', async () => {
    if (target.classList.contains('immersive')) {
      exitFallback();
    } else if (document.fullscreenElement === target) {
      await document.exitFullscreen();
    } else {
      try {
        if (!document.fullscreenEnabled || !target.requestFullscreen) throw new Error('Fullscreen unavailable');
        await target.requestFullscreen();
      } catch {
        target.classList.add('immersive');
        for (let branch: HTMLElement | null = target; branch && branch !== document.body; branch = branch.parentElement) {
          for (const element of branch.parentElement?.children ?? []) {
            if (element === branch || !(element instanceof HTMLElement) || element.inert) continue;
            element.inert = true;
            inertSiblings.push(element);
          }
        }
        button.focus({ preventScroll: true });
      }
    }
    sync();
  });
  document.addEventListener('fullscreenchange', sync);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && target.classList.contains('immersive')) exitFallback();
  });
  sync();
}
