import Max from 'max-api';
import { execFile } from 'node:child_process';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { startReceiver } from './receiver.mjs';
import assets from 'minichord:web';

let receiver;
let operation = Promise.resolve();
const heartbeat = () => Max.outlet('heartbeat');
let ticker;

async function localName() {
  if (platform() !== 'darwin') return;
  try {
    const { stdout } = await promisify(execFile)('/usr/sbin/scutil', ['--get', 'LocalHostName'], { timeout: 1000 });
    const label = stdout.trim().toLowerCase();
    if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) return label + '.local';
  } catch {
    // The local IPv4 addresses remain available.
  }
}

function pairingFile() {
  const home = homedir();
  const directory = platform() === 'win32' ? process.env.LOCALAPPDATA || join(home, 'AppData', 'Local')
    : platform() === 'darwin' ? join(home, 'Library', 'Application Support')
    : process.env.XDG_CONFIG_HOME || join(home, '.config');
  return join(directory, 'Minichord', 'live-pairing');
}

function sendToMax(type, ...values) {
  if (type !== 'pairing_error') return Max.outlet(type, ...values);
  Max.post(values.join(' '));
  Max.outlet('status', 'Could not save pairing. See Max Console.');
}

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
    if (!receiver) receiver = await startReceiver({
      assets, emit: sendToMax, localName: await localName(), pairingFile: pairingFile(),
    });
    Max.outlet('url', receiver.urls.join('\n'));
    Max.outlet('status', receiver.urls.length ? 'Waiting for browser' : 'No LAN IPv4 address. Connect the computer to the local network.');
    Max.outlet('server', 1);
    if (!ticker) ticker = setInterval(heartbeat, 500);
    heartbeat();
  }),
  allow: () => queue(() => {
    if (receiver && !receiver.approvePairing()) Max.outlet('status', 'No request to approve. Click Connect on the iPad first.');
  }),
  reset_pairing: () => queue(async () => {
    try {
      await receiver?.resetPairing();
    } catch (error) {
      sendToMax('pairing_error', error.message);
    }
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

