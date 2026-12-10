import { defineConfig } from '@playwright/test';

// Runs against a live stack (postgres, web, worker, ui). The journey has its own config (playwright.journey.config.ts).
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  testIgnore: 'journey.spec.ts',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: process.env.KOINOS_E2E_URL ?? 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
