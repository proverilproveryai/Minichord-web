import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const root = fromRoot('./lab/');
const pages = ['index', 'atlas', 'score', 'raster', 'projection'];

export default defineConfig({
  root,
  base: './',
  publicDir: fromRoot('./public/'),
  server: { fs: { allow: [fromRoot('./')] } },
  build: {
    outDir: fromRoot('./dist-lab/'),
    emptyOutDir: true,
    rollupOptions: { input: pages.map(page => fromRoot('./lab/' + page + '.html')) },
  },
  plugins: [{
    name: 'lab-manifest',
    transformIndexHtml: {
      order: 'post',
      handler: () => [{ tag: 'link', attrs: { rel: 'manifest', href: './lab.webmanifest' }, injectTo: 'head' }],
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'lab.webmanifest',
        source: readFileSync(fromRoot('./lab/lab.webmanifest')),
      });
    },
  }],
});
