import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts so the Devvit build plugin is not loaded for tests.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    testTimeout: 30_000,
  },
});
