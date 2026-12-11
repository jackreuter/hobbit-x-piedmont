import preact from '@preact/preset-vite';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

/** In dev, the rest of the site as the Worker serves it (scripts/site.mjs): the app at /, and the Hobbit cube's pages. */
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES: Record<string, string> = { '.html': 'text/html', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png' };
const site: Plugin = {
  name: 'site-pages',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const path = (req.url ?? '').split('?')[0];
      if (path === '/') { req.url = `/play/${req.url!.slice(1)}`; return next(); }
      if (!/^\/(hobbit\.html|cube\.html|draft\.html|cards\.json|(art|data)\/[\w. -]+)$/.test(path)) return next();
      const file = join(ROOT, path);
      if (!existsSync(file) || !statSync(file).isFile()) return next();
      res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
      createReadStream(file).pipe(res);
    });
  },
};

export default defineConfig({
  plugins: [preact(), site],
  // The app's files live under /play/; its page is also the site's front page (scripts/site.mjs).
  base: '/play/',
  build: { outDir: 'dist/play', target: 'es2022' },
  // In dev, send API and websocket traffic to the local worker (npm run worker).
  server: { proxy: { '/api': { target: 'http://localhost:8787', ws: true } } },
});
