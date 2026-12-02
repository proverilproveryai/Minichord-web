import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const cookieName = 'minichord_pair';
const hexKey = /^[a-f0-9]{64}$/;
const secret = () => randomBytes(32).toString('hex');
const hash = key => createHash('sha256').update(key).digest('hex');
const cookie = key => cookieName + '=' + key + '; Path=/live; HttpOnly; SameSite=Strict; Max-Age=31536000';

export async function createPairing(file, emit, lifetime = 60_000) {
  let trusted;
  if (file) {
    try {
      const digest = (await readFile(file, 'utf8')).trim();
      if (hexKey.test(digest)) trusted = digest;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  let pending;
  let deadline;
  let operation = Promise.resolve();

  function serialize(action) {
    const result = operation.then(action);
    operation = result.catch(() => {});
    return result;
  }

  function clearPending() {
    clearTimeout(deadline);
    pending = undefined;
  }

  function setDeadline() {
    clearTimeout(deadline);
    deadline = setTimeout(() => {
      clearPending();
      if (!trusted) emit('status', 'Pairing expired. Retry from webchordus.');
    }, lifetime);
    deadline.unref();
  }

  function credential(request) {
    const field = request.headers.cookie?.split(';').map(value => value.trim())
      .find(value => value.startsWith(cookieName + '='));
    const key = field?.slice(cookieName.length + 1);
    return key && hexKey.test(key) && hash(key) === trusted ? key : undefined;
  }

  function state(request, active) {
    if (credential(request)) return active ? 'busy' : 'ready';
    return trusted ? 'pairedElsewhere' : pending ? 'occupied' : 'unpaired';
  }

  return {
    credential,
    handle(request, response, path, active) {
      function reply(state, key, ticket) {
        response.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          ...(key && { 'Set-Cookie': cookie(key) }),
        }).end(JSON.stringify({ state, ticket }));
      }

      if (path === '/live/session' && request.method === 'GET') {
        reply(state(request, active), credential(request));
      } else if (request.method !== 'POST' || request.headers.origin !== 'http://' + request.headers.host) {
        response.writeHead(403).end();
      } else if (path === '/live/pair') {
        const current = state(request, active);
        if (current !== 'unpaired') {
          reply(current);
          return;
        }
        pending = { id: secret(), host: request.headers.host, approved: false };
        setDeadline();
        emit('status', 'Pairing requested. Click Allow in this device.');
        reply('pending', undefined, pending.id);
      } else {
        void serialize(async () => {
          const approval = pending;
          if (!approval || approval.host !== request.headers.host || path !== '/live/pair/' + approval.id) {
            reply('expired');
            return;
          }
          if (!approval.approved) {
            reply('pending');
            return;
          }
          if (!approval.key) {
            clearTimeout(deadline);
            const key = secret();
            const digest = hash(key);
            try {
              if (file) await saveDigest(file, digest);
              trusted = digest;
              approval.key = key;
            } finally {
              setDeadline();
            }
            emit('status', 'Device paired. Waiting for browser');
          }
          reply('approved', approval.key);
        }).catch(error => {
          emit('pairing_error', error.message);
          response.writeHead(500).end();
        });
      }
    },
    approve() {
      if (!pending || pending.approved) return false;
      pending.approved = true;
      setDeadline();
      emit('status', 'Pairing approved. Waiting for device');
      return true;
    },
    reset() {
      return serialize(async () => {
        if (file) await rm(file, { force: true });
        trusted = undefined;
        clearPending();
      });
    },
    close() {
      return serialize(clearPending);
    },
  };
}

async function saveDigest(file, digest) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = file + '.' + secret();
  try {
    await writeFile(temporary, digest + '\n', { mode: 0o600, flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}
