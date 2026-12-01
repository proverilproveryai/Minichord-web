import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, extname, join, relative, sep } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { controlName, deviceName, devicePatch } from '../max/device.mjs';
import { packMidiEffect } from './pack-amxd.mjs';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const out = fileURLToPath(new URL('../dist-max/', import.meta.url));
const assets = {};
const mime = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};
const require = createRequire(import.meta.url);

async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await collect(path);
    else if (mime[extname(path)]) {
      const extension = extname(path);
      const key = '/' + relative(root, path).split(sep).join('/');
      assets[key] = extension === '.png' || extension === '.wasm'
        ? { type: mime[extension], body: await readFile(path, 'base64'), encoding: 'base64' }
        : { type: mime[extension] + '; charset=utf-8', body: await readFile(path, 'utf8') };
    }
  }
}

await collect(root);
if (!assets['/index.html']) throw new Error('Missing built index.html');
assets['/index.html'].body = assets['/index.html'].body
  .replace('<head>', '<head>\n  <meta name="minichord-live" content="local">')
  .replace('<title>Minichord Web</title>', '<title>Minichord Live</title>');
const manifest = JSON.parse(assets['/minichord.webmanifest'].body);
manifest.name = manifest.short_name = 'Minichord Live';
assets['/minichord.webmanifest'].body = JSON.stringify(manifest);
assets['/'] = assets['/index.html'];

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
  banner: { js: '/*\n' + await readFile(new URL('../node_modules/ws/LICENSE', import.meta.url), 'utf8') + '\n*/' },
  write: false,
  plugins: [{
    name: 'minichord-web-assets',
    setup(context) {
      context.onResolve({ filter: /^minichord:web$/ }, args => ({ path: args.path, namespace: 'web' }));
      context.onLoad({ filter: /.*/, namespace: 'web' }, () => ({
        contents: JSON.stringify(assets), loader: 'json',
      }));
      // Resolve local files through Node, including under restricted parent directories on Windows.
      context.onResolve({ filter: /^\./ }, args => ({
        path: require.resolve(join(args.resolveDir, args.path)), namespace: 'local',
      }));
      context.onResolve({ filter: /^ws$/ }, () => ({ path: require.resolve('ws'), namespace: 'local' }));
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
