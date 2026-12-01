import Max from 'max-api';
import { startReceiver } from './receiver.mjs';
import assets from 'minichord:web';

let receiver;
let operation = Promise.resolve();
const heartbeat = () => Max.outlet('heartbeat');
let ticker;

function queue(action) {
  operation = operation.then(action).catch(error => {
    Max.post(error.stack ?? error.message);
    Max.outlet('fault', error.code === 'EADDRINUSE'
      ? 'Port 8765 is already in use. Stop the other receiver, then press Start.'
      : 'Wi-Fi receiver error. Open Max Console for details.');
  });
}

Max.addHandlers({
  start: () => queue(async () => {
    if (!receiver) receiver = await startReceiver({ assets, emit: (...args) => Max.outlet(...args) });
    Max.outlet('url', receiver.urls.join('   '));
    Max.outlet('status', receiver.urls.length ? 'Waiting for browser' : 'No LAN IPv4 address. Connect the computer to the local network.');
    Max.outlet('server', 1);
    if (!ticker) ticker = setInterval(heartbeat, 500);
    heartbeat();
  }),
  stop: () => queue(async () => {
    if (receiver) {
      clearInterval(ticker);
      ticker = undefined;
      const current = receiver;
      receiver = undefined;
      await current.close();
    }
    Max.outlet('url', '');
    Max.outlet('server', 0);
  }),
  transport: (position, tempo, playing) => receiver?.transport(position, tempo, playing),
});

Max.outlet('ready', 1);

