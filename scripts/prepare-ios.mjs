import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { Script } from 'node:vm';

const output = new URL('../dist/', import.meta.url);
const bundle = new URL('../ios/Minichord/Web/', import.meta.url);
let html = await readFile(new URL('index.html', output), 'utf8');

const script = html.match(/<script type="module"[^>]* src="(\.\/assets\/[^"]+\.js)"><\/script>/);
const stylesheet = html.match(/<link rel="stylesheet"[^>]* href="(\.\/assets\/[^"]+\.css)">/);
assert(script && stylesheet, 'Expected a single Vite entry script and stylesheet');

const js = await readFile(new URL(script[1], output), 'utf8');
const css = await readFile(new URL(stylesheet[1], output), 'utf8');
const entry = '"use strict";\n' + js.replace(/<\/script/gi, '<\\/script');
new Script(entry, { filename: script[1] });

html = html.replace(script[0], () => '<script defer src="instrument.js"></script>');
html = html.replace(stylesheet[0], () => '<style>' + css + '</style>');

await mkdir(bundle, { recursive: true });
await Promise.all([
  writeFile(new URL('index.html', bundle), html),
  writeFile(new URL('instrument.js', bundle), entry),
]);
