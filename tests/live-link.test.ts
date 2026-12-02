import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLiveLink, readLiveToken } from '../src/live-link.ts';

const token = '0123456789abcdef0123456789abcdef';
const origin = 'http://192.168.1.4:8765';
const address = origin + '/#live=' + token;

test('launcher accepts Bonjour, local IPs and links from older Max devices', () => {
  assert.equal(parseLiveLink('MacBook-Pro.local')?.href, 'http://macbook-pro.local:8765/');
  assert.equal(parseLiveLink('http://macbook-pro.local:8765/')?.hostname, 'macbook-pro.local');
  assert.equal(parseLiveLink(origin)?.href, origin + '/');
  assert.equal(parseLiveLink('  ' + address + '\n')?.href, address);
  assert.equal(readLiveToken(new URL(address).hash), token);
  assert.equal(parseLiveLink('http://127.0.0.1:8765/#live=' + token)?.hostname, '127.0.0.1');
});

test('launcher rejects malformed and non-local URLs', () => {
  const hash = '#live=' + token;
  for (const invalid of [
    origin + '/#live=abcd',
    origin + '/?key=' + token + hash,
    origin + '/asset' + hash,
    'http://192.168.1.4.example.test:8765/' + hash,
    'http://macbook-pro.local.example.test:8765/',
    'http://192.168.1.4:password@192.168.1.4:8765/' + hash,
    'https://192.168.1.4:8765/' + hash,
    'http://172.32.0.1:8765/' + hash,
    'http://192.0.2.123:8765/' + hash,
  ]) assert.equal(parseLiveLink(invalid), undefined, invalid);
});
