import { configDefaults, defineConfig } from 'vitest/config';

// Local runs read TEST_DATABASE_URL from .env; CI exports it. Existing variables win.
try {
  process.loadEnvFile('.env');
} catch {
  // no .env file
}

// The `source` condition makes workspace packages resolve to src/, so tests need no prior build (02).
const conditions = ['source', 'module', 'node', 'development|production'];
const resolve = { conditions };
const ssr = { resolve: { conditions, externalConditions: conditions } };
const exclude = [...configDefaults.exclude, '.claude/**', 'research/**', 'docs/**', '**/dist/**'];

export default defineConfig({
  test: {
    projects: [
      {
        resolve,
        ssr,
        test: {
          name: 'unit',
          include: ['**/*.test.ts'],
          exclude: [...exclude, '**/*.int.test.ts'],
        },
      },
      {
        resolve,
        ssr,
        test: {
          name: 'integration',
          include: ['**/*.int.test.ts'],
          exclude,
          globalSetup: ['./packages/db/src/testing/global-setup.ts'],
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
