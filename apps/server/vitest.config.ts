import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    environment: 'node',
    // Password hashing uses production-strength scrypt, which takes a moment per login.
    testTimeout: 30_000,
  },
});
