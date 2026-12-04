import './font.ts';
import { initialState } from './graphics/state.ts';
import { isSceneId } from './graphics/scenes/index.ts';
import { heartbeat, openChannel, type ProjectionMessage } from './project-channel.ts';
import { fullscreenView, mountVisual } from './visual.ts';

const query = new URLSearchParams(location.search);
const id = query.get('scene');
const session = query.get('session');
const target = document.querySelector<HTMLElement>('#projection')!;
const button = target.querySelector<HTMLButtonElement>('[data-fullscreen]')!;
const status = target.querySelector<HTMLElement>('.projection-status')!;
fullscreenView(target, button);

if (isSceneId(id) && session && /^[0-9a-f]{32}$/.test(session)) {
  document.documentElement.dataset.scene = id;
  let state = initialState();
  const visual = mountVisual(id, () => state);
  target.prepend(visual.target);
  visual.tools.append(button);
  const channel = openChannel(session);
  status.textContent = channel ? 'Ожидание инструмента' : 'Связь с инструментом недоступна';
  let lastFrame: number | undefined;

  function disconnect(): void {
    lastFrame = undefined;
    state = initialState();
    status.hidden = false;
    status.textContent = 'Ожидание инструмента';
    visual.invalidate();
  }

  if (channel) {
    function requestFrame(): void {
      channel?.postMessage({ type: 'ready' } satisfies ProjectionMessage);
    }
    channel.onmessage = ({ data }: MessageEvent<ProjectionMessage>) => {
      if (data.type === 'closed') disconnect();
      if (data.type === 'frame') {
        state = data.state;
        status.hidden = true;
        lastFrame = performance.now();
        visual.invalidate();
      }
    };
    requestFrame();
    window.setInterval(() => {
      if (lastFrame !== undefined && performance.now() - lastFrame > heartbeat * 4) disconnect();
      if (lastFrame === undefined) requestFrame();
    }, heartbeat);
    window.addEventListener('pageshow', requestFrame);
  }
}
