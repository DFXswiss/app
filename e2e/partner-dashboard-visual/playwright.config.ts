import { defineConfig, devices } from '@playwright/test';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');
const port = Number(process.env.PARTNER_DASHBOARD_VISUAL_PORT ?? '4173');
const referenceDir = resolve(root, process.env.PARTNER_DASHBOARD_VISUAL_REFERENCE_DIR ?? '.visual-reference');

if (process.argv.some((argument) => argument.startsWith('--update-snapshots'))) {
  throw new Error(
    'Reference updates are disabled. Use PARTNER_DASHBOARD_VISUAL_REGENERATE=1 with a separate PARTNER_DASHBOARD_VISUAL_OUTPUT_DIR.',
  );
}

export default defineConfig({
  testDir: '..',
  testMatch: 'partner-dashboard-visual.spec.ts',
  snapshotDir: referenceDir,
  snapshotPathTemplate: '{snapshotDir}/{arg}',
  outputDir: resolve(tmpdir(), `partner-dashboard-visual-results-${process.pid}`),
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: [['list']],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    browserName: 'chromium',
    deviceScaleFactor: 1,
    locale: 'de-CH',
    timezoneId: 'Europe/Zurich',
    reducedMotion: 'reduce',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], deviceScaleFactor: 1 },
    },
  ],
  webServer: {
    command: 'node e2e/partner-dashboard-visual/serve.mjs',
    cwd: root,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
