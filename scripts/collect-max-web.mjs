import { readFile, readdir } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';

export async function collectMaxWeb(root) {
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
    '.woff2': 'font/woff2',
  };

  async function collect(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (directory !== root || entry.name !== 'downloads') await collect(path);
      }
      else if (mime[extname(path)]) {
        const extension = extname(path);
        const key = '/' + relative(root, path).split(sep).join('/');
        assets[key] = ['.png', '.wasm', '.woff2'].includes(extension)
          ? { type: mime[extension], body: await readFile(path, 'base64'), encoding: 'base64' }
          : { type: mime[extension] + '; charset=utf-8', body: await readFile(path, 'utf8') };
      }
    }
  }

  await collect(root);
  if (!assets['/index.html']) throw new Error('Missing built index.html');
  const liveTitle = 'webchordus Live';
  assets['/index.html'].body = assets['/index.html'].body
    .replace('<head>', '<head>\n  <meta name="webchordus-live" content="local">\n  <meta name="apple-mobile-web-app-title" content="' + liveTitle + '">')
    .replace('<title>webchordus</title>', '<title>' + liveTitle + '</title>');
  assets['/'] = assets['/index.html'];
  const manifest = assets['/minichord.webmanifest'];
  manifest.body = JSON.stringify({ ...JSON.parse(manifest.body), name: liveTitle, short_name: liveTitle });
  return assets;
}
