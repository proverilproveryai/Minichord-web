import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { controlName, deviceName, devicePatch } from '../max/device.mjs';
import { collectMaxWeb } from './collect-max-web.mjs';
import { packMidiEffect } from './pack-amxd.mjs';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const out = fileURLToPath(new URL('../dist-max/', import.meta.url));
const require = createRequire(import.meta.url);
const assets = await collectMaxWeb(root);

const licenses = await Promise.all(['ws', 'dns-packet', '@leichtgewicht/ip-codec'].map(name =>
  readFile(join(root, '..', 'node_modules', name, 'LICENSE'), 'utf8')));

const bundle = await build({
  stdin: {
    contents: await readFile(new URL('../max/entry.mjs', import.meta.url), 'utf8'),
    resolveDir: fileURLToPath(new URL('../max/', import.meta.url)),
    sourcefile: 'entry.mjs',
  },
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  external: ['max-api'],
  banner: { js: '/*\n' + licenses.join('\n\n') + '\n*/' },
  write: false,
  plugins: [{
    name: 'webchordus-web-assets',
    setup(context) {
      context.onResolve({ filter: /^webchordus:web$/ }, args => ({ path: args.path, namespace: 'web' }));
      context.onLoad({ filter: /.*/, namespace: 'web' }, () => ({
        contents: JSON.stringify(assets), loader: 'json',
      }));
      // Resolve local files through Node, including under restricted parent directories on Windows.
      context.onResolve({ filter: /^\./ }, args => ({
        path: require.resolve(join(args.resolveDir, args.path)), namespace: 'local',
      }));
      context.onResolve({ filter: /^(ws|dns-packet|@leichtgewicht\/ip-codec)$/ }, args =>
        ({ path: require.resolve(args.path, { paths: [args.resolveDir] }), namespace: 'local' }));
      context.onResolve({ filter: /^(bufferutil|utf-8-validate)$/ }, args => ({ path: args.path, external: true }));
      context.onLoad({ filter: /.*/, namespace: 'local' }, async ({ path }) => ({
        contents: await readFile(path, 'utf8'), resolveDir: dirname(path),
      }));
    },
  }],
});

const script = bundle.outputFiles[0].contents;
const patch = Buffer.from(JSON.stringify(devicePatch(new TextDecoder().decode(script)), null, 2));
const scripts = [
  [controlName, await readFile(new URL('../max/' + controlName, import.meta.url))],
];
await mkdir(out, { recursive: true });
await writeFile(join(out, deviceName), packMidiEffect(deviceName, patch, scripts));
console.log('Created dist-max/' + deviceName);
