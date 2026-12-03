import { createSocket } from 'node:dgram';
import dns from 'dns-packet';

export const localHostname = 'webchordus.local';
const multicast = '224.0.0.251';
const port = 5353;
const ttl = 120;

const ownName = name => name.toLowerCase().replace(/\.$/, '') === localHostname;

export function publishLocalAddress(address, report, makeSocket = createSocket) {
  const socket = makeSocket({ type: 'udp4', reuseAddr: true });
  const record = { name: localHostname, type: 'A', data: address, ttl };
  const addressBytes = value => Buffer.from(value.split('.').map(Number));
  let timer;
  let listening = false;
  let published = false;
  let closed = false;
  let closing;
  let lastMulticast = -Infinity;

  function send(packet, destination = multicast, destinationPort = port, done = () => {}) {
    socket.send(dns.encode(packet), destinationPort, destination, done);
  }

  function response(question = {}, lifetime = ttl, done) {
    const { destination, destinationPort, id, questions } = question;
    if (!destination) lastMulticast = performance.now();
    send({
      type: 'response', flags: dns.AUTHORITATIVE_ANSWER, id, questions,
      answers: [{ ...record, ttl: destination ? Math.min(lifetime, 10) : lifetime, flush: !destination }],
    }, destination, destinationPort, done);
  }

  function close(withdraw = true) {
    if (closed) return closing;
    closed = true;
    clearTimeout(timer);
    closing = new Promise(resolve => {
      const finish = () => socket.close(resolve);
      if (withdraw && published && listening) response({}, 0, finish);
      else finish();
    });
    return closing;
  }

  function failed(reason) {
    if (closed) return;
    void close(false);
    report(reason);
  }

  socket.on('error', () => failed('unavailable'));
  socket.on('message', (message, remote) => {
    if (closed || message.length > 9000) return;
    let packet;
    try {
      packet = dns.decode(message);
    } catch {
      return;
    }
    const conflicts = records => records.find(entry => entry.type === 'A' && ownName(entry.name) &&
      entry.ttl > 0 && entry.data !== address);
    if (packet.type === 'response') {
      if (conflicts([...packet.answers, ...packet.additionals])) failed('conflict');
      return;
    }
    if (!published) {
      const other = conflicts(packet.authorities);
      if (other && Buffer.compare(addressBytes(address), addressBytes(other.data)) < 0) failed('conflict');
      return;
    }
    const questions = packet.questions.filter(entry => ownName(entry.name) &&
      (entry.type === 'A' || entry.type === 'ANY'));
    if (!questions.length || packet.answers.some(answer => answer.type === 'A' && ownName(answer.name) &&
      answer.data === address && answer.ttl >= ttl / 2)) return;
    if (remote.port !== port) {
      response({ destination: remote.address, destinationPort: remote.port, id: packet.id, questions });
    } else if (conflicts(packet.authorities) || performance.now() - lastMulticast >= 1000) {
      response();
    }
  });

  function probe(remaining) {
    if (!remaining) {
      published = true;
      response({}, ttl, error => {
        if (error) failed('unavailable');
        else if (!closed) report('ready');
      });
      timer = setTimeout(() => { if (!closed) response(); }, 1000);
      return;
    }
    send({ type: 'query', questions: [{ name: localHostname, type: 'ANY' }], authorities: [record] },
      multicast, port, error => { if (error) failed('unavailable'); });
    timer = setTimeout(() => probe(remaining - 1), 250);
  }

  socket.bind(port, () => {
    if (closed) return;
    try {
      socket.addMembership(multicast, address);
      socket.setMulticastInterface(address);
      socket.setMulticastTTL(255);
      listening = true;
      timer = setTimeout(() => probe(3), Math.floor(Math.random() * 250));
    } catch {
      failed('unavailable');
    }
  });
  return close;
}

export function watchLocalAddress(getNetwork, report, publish = publishLocalAddress, interval = 2000) {
  let addresses = [];
  let lanAddress;
  let stopPublishing;
  let state;
  let revision = 0;
  let closed = false;
  let stopping = Promise.resolve();

  function snapshot() {
    report(addresses, state);
  }

  function refresh() {
    const { addresses: next, lanAddress: nextLanAddress } = getNetwork();
    const previous = lanAddress;
    const changed = !state || previous !== nextLanAddress || addresses.join(',') !== next.join(',');
    if (!changed) return;
    addresses = next;
    lanAddress = nextLanAddress;
    if (state && previous === lanAddress && lanAddress) {
      snapshot();
      return;
    }
    const current = ++revision;
    if (stopPublishing) {
      stopping = stopPublishing();
      stopPublishing = undefined;
    }
    state = lanAddress ? 'publishing' : next.length ? 'virtualOnly' : 'offline';
    snapshot();
    if (!nextLanAddress) return;
    void stopping.then(() => {
      if (closed || current !== revision) return;
      stopPublishing = publish(nextLanAddress, result => {
        if (closed || current !== revision) return;
        state = result;
        snapshot();
      });
    });
  }

  refresh();
  const timer = setInterval(refresh, interval);
  return async () => {
    closed = true;
    clearInterval(timer);
    await (stopPublishing?.() ?? stopping);
  };
}
