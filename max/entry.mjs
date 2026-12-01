import Max from 'max-api';
import { startReceiver } from './receiver.mjs';
import assets from 'minichord:web';

let receiver;
let operation = Promise.resolve();
const heartbeat = () => Max.outlet('heartbeat');
let ticker;

function queue(action) {
  operation = operation.then(action).catch(error => {
    Max.outlet('status', error.message);
  });
}

Max.addHandlers({
  start: () => queue(async () => {
    if (!receiver) receiver = await startReceiver({ assets, emit: (...args) => Max.outlet(...args) });
    Max.outlet('url', receiver.urls.join('   ') || 'No LAN IPv4 address');
    Max.outlet('status', 'Waiting for browser');
    Max.outlet('server', 1);
    if (!ticker) ticker = setInterval(heartbeat, 500);
    heartbeat();
  }),
  stop: role => queue(async () => {
    if (receiver) {
      clearInterval(ticker);
      ticker = undefined;
      const current = receiver;
      receiver = undefined;
      await current.close();
    }
    Max.outlet('server', 0);
    Max.outlet('url', '');
    Max.outlet('status', role === 'harp' ? 'Harp receiver ready' : 'Stopped');
  }),
  transport: (position, tempo, playing) => receiver?.transport(position, tempo, playing),
});

