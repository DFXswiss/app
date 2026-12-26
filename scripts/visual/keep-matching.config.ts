import { defineConfig } from '@playwright/test';

// Step of the render job of .github/workflows/visual-update.yml (see keep-matching.spec.ts). No browser, no
// dev server: it only compares PNG files with Playwright's comparator, at the gate's threshold.
export default defineConfig({
  testDir: __dirname,
  testMatch: 'keep-matching.spec.ts',
  outputDir: '/tmp/visual-keep-results',
  snapshotPathTemplate: '{snapshotDir}/{arg}{ext}',
  snapshotDir: process.env.KEEP_SNAPSHOT_DIR ?? '/tmp/visual-keep-snapshots',
  updateSnapshots: 'none',
  retries: 0,
  workers: 1,
  reporter: 'list',
  // The same tolerance as the gate (playwright.config.ts): a baseline the gate accepts is kept.
  expect: { toMatchSnapshot: { threshold: 0.2 } },
});
