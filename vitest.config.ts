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
          // Measured on the dev machine: unloaded, the slowest tests take 10-14 s (20-pair races;
          // 3 concurrent full-schema migrations 11.7 s) and gateway/judgment tests 1-5 s each. With
          // 16 busy loops on 16 cores the same tests exceeded 30 s (hooks 60 s): a 10-20x slowdown.
          testTimeout: 120_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
