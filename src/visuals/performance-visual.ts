import { createPerformanceState } from './graphics/state.ts';
import type { SceneId } from './graphics/scenes/types.ts';
import { heartbeat, openChannel, type ProjectionMessage } from './project-channel.ts';
import { fullscreenView, mountVisual, viewButton } from './visual.ts';

export function mountPerformanceVisual(instrument: HTMLElement, id: SceneId, collapsible = false) {
  const state = createPerformanceState();
  const visual = mountVisual(id, state.read);
  instrument.append(visual.target);

  state.subscribe(visual.invalidate);

  const full = viewButton('На весь экран');
  visual.tools.append(full);
  fullscreenView(visual.target, full);

  const projection = viewButton('Вынести проекцию');
  projection.classList.add('open-projection');
  visual.tools.append(projection);
  const session = Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16).padStart(8, '0')).join('');
  let channel: BroadcastChannel | undefined;
  let popup: Window | null = null;
  let pending: number | undefined;
  let timer: number | undefined;

  function sendFrame(): void {
    if (popup?.closed) {
      window.clearInterval(timer);
      timer = undefined;
      popup = null;
      return;
    }
    if (popup) channel?.postMessage({ type: 'frame', state: state.read() } satisfies ProjectionMessage);
  }

  projection.addEventListener('click', () => {
    if (popup && !popup.closed) {
      popup.focus();
      return;
    }
    channel ??= openChannel(session);
    if (!channel) { full.click(); return; }
    const url = new URL('./projection.html', location.href);
    url.searchParams.set('scene', id);
    url.searchParams.set('session', session);
    popup = window.open(url, 'webchordus-' + session, 'popup,width=1000,height=660');
    if (!popup) { full.click(); return; }
    popup.opener = null;
    channel.onmessage = ({ data }: MessageEvent<ProjectionMessage>) => {
      if (data.type === 'ready') sendFrame();
    };
    window.clearInterval(timer);
    timer = window.setInterval(sendFrame, heartbeat);
    sendFrame();
  });

  state.subscribe(() => {
    if (popup && pending === undefined) {
      pending = requestAnimationFrame(() => {
        pending = undefined;
        sendFrame();
      });
    }
  });
  window.addEventListener('pagehide', () => {
    channel?.postMessage({ type: 'closed' } satisfies ProjectionMessage);
    window.clearInterval(timer);
    timer = undefined;
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && popup && !popup.closed && timer === undefined) {
      timer = window.setInterval(sendFrame, heartbeat);
      sendFrame();
    }
  });


  if (collapsible) {
    const button = viewButton('Свернуть Atlas');
    button.classList.add('collapse-visual');
    const media = matchMedia('(max-width: 550px) and (orientation: portrait)');
    const setCollapsed = (value: boolean) => {
      visual.target.toggleAttribute('data-collapsed', value);
      button.setAttribute('aria-expanded', String(!value));
      button.textContent = value ? 'Развернуть Atlas' : 'Свернуть Atlas';
      visual.invalidate();
    };
    setCollapsed(media.matches);
    media.addEventListener('change', event => setCollapsed(event.matches));
    button.addEventListener('click', () => setCollapsed(!visual.target.hasAttribute('data-collapsed')));
    visual.tools.prepend(button);
  }

  return state.accept;
}
