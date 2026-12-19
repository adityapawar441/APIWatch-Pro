import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: { REDIS_URL: '', MONGODB_URI: '' },
    environment: 'node',
    globals: false,
    testTimeout: 30_000,
    hookTimeout: 45_000,
    include: ['tests/**/*.test.ts'],
    fileParallelism: false,
  },
});
