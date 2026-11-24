import preact from '@preact/preset-vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [preact()],
  base: './',
  build: { outDir: 'dist', target: 'es2022' },
  // In dev, send API and websocket traffic to the local worker (npm run worker).
  server: { proxy: { '/api': { target: 'http://localhost:8787', ws: true } } },
});
