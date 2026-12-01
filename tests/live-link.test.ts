import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLiveLink, readLiveToken } from '../src/live-link.ts';

const token = '0123456789abcdef0123456789abcdef';
const origin = 'http://192.168.1.4:8765';
const address = origin + '/#live=' + token;

test('launcher accepts the full Max URL on the local network', () => {
  assert.equal(parseLiveLink('  ' + address + '\n')?.href, address);
  assert.equal(readLiveToken(new URL(address).hash), token);
  assert.equal(parseLiveLink(address, origin)?.href, address);
  assert.equal(parseLiveLink('http://127.0.0.1:8765/#live=' + token)?.hostname, '127.0.0.1');
});

test('launcher rejects incomplete and non-local URLs and the local app requires its own origin', () => {
  const hash = '#live=' + token;
  for (const invalid of [
    origin,
    origin + '/#live=abcd',
    origin + '/?key=' + token + hash,
    origin + '/asset' + hash,
    'http://192.168.1.4.example.test:8765/' + hash,
    'http://192.168.1.4:password@192.168.1.4:8765/' + hash,
    'https://192.168.1.4:8765/' + hash,
    'http://172.32.0.1:8765/' + hash,
    'http://192.0.2.123:8765/' + hash,
  ]) assert.equal(parseLiveLink(invalid), undefined, invalid);
  assert.equal(parseLiveLink(address, 'http://192.168.1.5:8765'), undefined);
  assert.equal(parseLiveLink(address, 'http://192.168.1.4:9876'), undefined);
});
