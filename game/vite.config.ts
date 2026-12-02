import preact from '@preact/preset-vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [preact()],
  // The game lives at /play/ on the site; the cube site's pages sit at the root (scripts/site.mjs copies them in).
  base: '/play/',
  build: { outDir: 'dist/play', target: 'es2022' },
  // In dev, send API and websocket traffic to the local worker (npm run worker).
  server: { proxy: { '/api': { target: 'http://localhost:8787', ws: true } } },
});
