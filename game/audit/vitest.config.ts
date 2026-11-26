import { defineConfig } from 'vitest/config';

// Intentionally separate from the release suite: these assert correct rules and currently fail.
export default defineConfig({ test: { include: ['audit/reproductions.ts'] } });
