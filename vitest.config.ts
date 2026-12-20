import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@onebag/tokens': path.resolve(__dirname, 'packages/tokens/src'),
      '@onebag/core': path.resolve(__dirname, 'packages/core/src'),
      '@onebag/ui': path.resolve(__dirname, 'packages/ui/src'),
    },
  },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.ts'],
    globals: false,
  },
});
