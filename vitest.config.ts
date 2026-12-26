import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@glassreef/core': path.resolve(rootDir, 'packages/glassreef-core/src'),
      '@glassreef/ui': path.resolve(rootDir, 'packages/glassreef-ui/src'),
      '@glassreef/relay': path.resolve(rootDir, 'packages/glassreef-relay/src'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    include: [
      'tests/**/*.test.{ts,tsx}',
      'packages/**/*.test.{ts,tsx}',
      'apps/**/*.test.{ts,tsx}',
    ],
    exclude: ['node_modules', 'dist', 'dist-glassreef', 'dist-server', 'e2e/**'],
    env: {
      NODE_ENV: 'development',
    },
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
