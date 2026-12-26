/**
 * Playwright configuration of the MetaMask driver proof (e2e/synpress/metamask-driver.spec.ts):
 * real MetaMask 11.9.1 in Chrome 126 against a local anvil chain and a local page, no app server.
 *
 * Prerequisites: npm run synpress:setup, and anvil of Foundry on the PATH or in ANVIL_PATH.
 * Run: npm run test:e2e:metamask-driver (on Linux under xvfb-run, because the extension needs a headed Chrome)
 */

import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e/synpress',
  testMatch: 'metamask-driver.spec.ts',
  outputDir: './e2e/metamask-driver-results',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // One worker: the proof owns the anvil port and the page port.
  workers: 1,
  reporter: [['list']],
  timeout: 240_000,
  // No trace: the fixtures start their own persistent Chrome, which Playwright's tracing does not own.
  use: {
    trace: 'off',
    screenshot: 'only-on-failure',
  },
});
