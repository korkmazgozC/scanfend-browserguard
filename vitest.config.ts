import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts', 'apps/*/test/**/*.test.tsx', 'scripts/**/*.test.ts', 'test/contract/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', 'apps/*/test/e2e/**'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['packages/detectors-tr/src/**'],
      thresholds: { 'packages/detectors-tr/src/**': { branches: 100, lines: 100, functions: 100, statements: 100 } },
    },
  },
});
