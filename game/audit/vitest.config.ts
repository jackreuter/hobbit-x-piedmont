import { defineConfig } from 'vitest/config';

// Compatibility command for the original audit reproductions; also included in the release suite.
export default defineConfig({ test: { include: ['audit/reproductions.ts'] } });
