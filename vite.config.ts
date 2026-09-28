// Vitest configuration for TypeScript suites under vitest/.

import { defineConfig } from 'vitest/config';

export default defineConfig({
  cacheDir: '.cache/vitest',
  envDir: false,
  // matterbridge is npm-linked for development; keep its symlinked path so its test utilities resolve this repo's vitest.
  resolve: { preserveSymlinks: true },
  test: {
    include: ['**/vitest/**/*.{spec,test}.{ts,mts,cts}'],
    exclude: [
      '**/.cache/',
      '**/apps/',
      '**/build/',
      '**/chip/',
      '**/coverage/',
      '**/dist/',
      '**/node_modules/',
      '**/screenshots/',
      '**/scripts/',
      '**/src/mock/',
      '**/temp/',
      '**/vendor/',
    ],
    globals: true,
    server: { deps: { inline: [/@matterbridge\/test-utils/, /matterbridge\/dist\/test-utils/] } },
    clearMocks: false,
    restoreMocks: false,
    environment: 'node',
    maxWorkers: '100%',
    coverage: {
      provider: 'v8',
      reportsDirectory: 'coverage/vitest',
      reporter: ['lcov', 'text', 'json'],
      include: ['**/src/**/*.{ts,mts,cts}'],
      exclude: [
        '**/.cache/',
        '**/apps/',
        '**/build/',
        '**/chip/',
        '**/coverage/',
        '**/dist/',
        '**/node_modules/',
        '**/screenshots/',
        '**/scripts/',
        '**/src/mock/',
        '**/temp/',
        '**/vendor/',
        '**/vitest/**',
        '**/src/**/*.d.ts',
      ],
    },
  },
});
