import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@ruiding/shared': path.join(import.meta.dirname, 'shared/src/index.ts'),
      vue: path.join(import.meta.dirname, 'web/node_modules/vue'),
      pinia: path.join(import.meta.dirname, 'web/node_modules/pinia'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
    reporters: ['default'],
  },
});
