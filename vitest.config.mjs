import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['frontend/tests/**/*.test.{js,mjs}'],
    setupFiles: ['frontend/tests/setup.js'],
    coverage: {
      provider: 'v8',
      include: ['frontend/js/**/*.js'],
      reporter: ['text', 'html', 'lcov'],
      reportsDirectory: 'coverage/frontend',
      all: true,
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
