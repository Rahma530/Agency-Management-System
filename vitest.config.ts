import path from 'path';
import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts on purpose: the dev/build config carries React + Tailwind plugins
// and dev-server-only settings (HMR toggle, ngrok host allowlist) that a test run has no use for
// and that would only add startup cost. Tests here target plain TypeScript logic modules under
// src/lib/ (no DOM rendering yet), so `environment: 'node'` is enough for now — move to 'jsdom'
// if/when component-level tests are added.
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
