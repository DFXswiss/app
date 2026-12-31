import { defineConfig, devices } from '@playwright/test';
import { gateSpecs } from './scripts/visual/gate.cjs';

const GATE = gateSpecs().map((file) => `**/e2e/${file}`);

// The API address of the dev server: REACT_APP_API_URL when set, the closed port in CI, else .env decides.
function gateApiUrl(): { REACT_APP_API_URL?: string } {
  if (process.env.REACT_APP_API_URL) return { REACT_APP_API_URL: process.env.REACT_APP_API_URL };
  return process.env.CI ? { REACT_APP_API_URL: 'http://127.0.0.1:9' } : {};
}

// The app's own address: REACT_APP_PUBLIC_URL when set, the dev server in CI (as in .env.sample), else .env decides.
// url() of src/util/utils.ts builds the app's links on it, among them the QR code of a payment link with a quote,
// which cannot render without it.
function gatePublicUrl(): { REACT_APP_PUBLIC_URL?: string } {
  if (process.env.REACT_APP_PUBLIC_URL) return { REACT_APP_PUBLIC_URL: process.env.REACT_APP_PUBLIC_URL };
  return process.env.CI ? { REACT_APP_PUBLIC_URL: 'http://localhost:3001' } : {};
}

// Visual regression suite (see CONTRIBUTING.md, "Visual regression tests (Playwright)").
//
// Project `chromium` is the gate: every spec that renders against mocked network answers. Its
// baselines (`*-chromium-linux.png`) are made (scripts/visual/render.mjs) and compared (scripts/test-runs/runs.json)
// only in the pinned Playwright image of scripts/visual/image.json, outside the CI; a run anywhere else (macOS, another image)
// has no baselines to compare with. Everything that makes a screenshot depend on the machine is fixed
// here: browser build (the image), viewport and device scale, locale, time zone, colour scheme,
// animations (disabled in every screenshot), caret, and the network (every request outside localhost
// that a spec does not answer itself fails at once, so no deployed environment is ever reached).
// prefers-reduced-motion is not forced for the whole gate: several specs wait for the app's transitions.
// A spec that needs it sets it itself (page.emulateMedia or contextOptions.reducedMotion).
//
// Project `local` holds every other spec: the screenshot specs listed in e2e/visual/live-backend-specs.json,
// which need a running DFX API (`REACT_APP_API_URL=http://localhost:3000`), and the specs that take no
// screenshot. It is not part of the gate and runs only by hand (scripts/visual/gate.cjs decides the split).

const BLOCK_EXTERNAL_NETWORK = {
  // A proxy that refuses every connection. Localhost is never proxied, and requests a spec answers
  // with page.route never reach the network.
  server: 'http://127.0.0.1:9',
  bypass: 'localhost,127.0.0.1',
};

const DETERMINISTIC = {
  ...devices['Desktop Chrome'],
  viewport: { width: 1280, height: 720 },
  deviceScaleFactor: 1,
  locale: 'en-US',
  timezoneId: 'Europe/Zurich',
  colorScheme: 'light' as const,
};

export default defineConfig({
  testDir: './e2e',
  snapshotDir: './e2e/screenshots/baseline',
  snapshotPathTemplate: '{snapshotDir}/{testFileName}-{arg}-{projectName}-{platform}{ext}',
  outputDir: './e2e/test-results',
  preserveOutput: 'always',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // A visual difference is never retried away: the first run decides.
  retries: 0,
  workers: process.env.CI ? 3 : 1,
  // In CI every failure is also an annotation of the run, which anyone can read without signing in.
  reporter: [
    ...(process.env.CI ? [['github'] as const] : []),
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
  ],
  timeout: 60000,
  expect: {
    // The 4-core CI runner serves the dev server and three workers: a redirect or a load there can take
    // longer than Playwright's 5 s default (link-merged-redirect timed out in a label run). Waiting
    // longer changes no screenshot.
    timeout: process.env.CI ? 15000 : 5000,
    // threshold: Playwright's default per-pixel colour distance (YIQ), written out because it is the only
    // tolerance of the gate: it absorbs anti-aliasing noise; a pixel beyond it fails. Gate specs cannot
    // change it (scripts/visual/gate.cjs). stylePath hides what differs between runner machines although the
    // page is the same (e2e/visual/screenshot.css says what and why).
    toHaveScreenshot: {
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
      threshold: 0.2,
      stylePath: './e2e/visual/screenshot.css',
    },
  },
  use: {
    baseURL: 'http://localhost:3001',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },

  projects: [
    {
      name: 'chromium',
      testMatch: GATE,
      use: { ...DETERMINISTIC, proxy: BLOCK_EXTERNAL_NETWORK },
    },
    {
      name: 'local',
      // e2e/wallet-login/ has its own configuration (playwright.wallet-login.config.ts): its own dev server with a
      // closed API address and the API double of its fixtures, and a project for strict cases of open findings
      testIgnore: ['**/e2e/synpress/**', '**/e2e/wallet-login/**', ...GATE],
      // The live-backend baselines keep the names they had before the gate existed (`*-chromium-darwin.png`).
      snapshotPathTemplate: '{snapshotDir}/{testFileName}-{arg}-chromium-{platform}{ext}',
      use: { ...devices['Desktop Chrome'], trace: 'on', screenshot: 'on', video: 'on' },
    },
  ],

  webServer: {
    command: 'npm start',
    url: 'http://localhost:3001',
    reuseExistingServer: !process.env.CI,
    timeout: 240000,
    // Without a .env file (as in CI) the dev server would pick port 3000, and the default heap is too small
    // for this app. In CI (the gate) the API address is a closed local port: the specs answer every API
    // call themselves (`page.route('**/v1/**')` matches any host), and a call they do not answer fails at
    // once. A run by hand keeps the API address of REACT_APP_API_URL or of .env (project `local`).
    // The feature switches are the tests' own set (src/config/features/test.json, every switch on), never the file
    // of an environment, so switching a feature in dev.json, stg.json, prd.json or loc.json changes no shot.
    env: {
      REACT_APP_FEATURE_ENV: 'test',
      PORT: '3001',
      BROWSER: 'none',
      NODE_OPTIONS: '--max-old-space-size=6144',
      ...gateApiUrl(),
      ...gatePublicUrl(),
    },
  },
});
