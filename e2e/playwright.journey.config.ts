import { defineConfig } from '@playwright/test';
import { journeyEnv } from './journey/setup.js';

// The journey (S14b): runs against the journey stack (ops/compose.journey.yaml) in the CI `stack`
// job on every PR and on main. It never skips: a missing input fails the run and names it.
const { webUrl } = journeyEnv();

export default defineConfig({
  testDir: '.',
  testMatch: 'journey.spec.ts',
  timeout: 240_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: [['list']],
  use: { baseURL: webUrl, trace: 'retain-on-failure', actionTimeout: 20_000 },
  expect: { timeout: 15_000 },
  projects: [{ name: 'journey', use: { browserName: 'chromium' } }],
});
