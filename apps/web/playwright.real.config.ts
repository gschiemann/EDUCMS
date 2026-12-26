/**
 * The one browser run that mocks nothing: a customer's first day against a real
 * API, database and player page on this machine. `scripts/rehearsal.sh` starts
 * the private copy and calls this config; it starts no server by itself, and it
 * refuses any address that is not this machine (tests/real/first-customer.spec.ts).
 */
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/real',
  workers: 1,
  retries: 0,
  timeout: 300_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  outputDir: 'test-results/real',
  use: {
    baseURL: process.env.REHEARSAL_WEB || 'http://localhost:3210',
    actionTimeout: 30_000,
    screenshot: 'only-on-failure',
    // The owner's window in Safari.
    viewport: { width: 1325, height: 758 },
  },
  projects: [{ name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1325, height: 758 } } }],
});
