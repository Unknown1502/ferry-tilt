import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tools/**/*.tune.ts'],
    testTimeout: 600_000,
  },
});
