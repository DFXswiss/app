/**
 * Playwright configuration of the wallet login regression suite of #2225 (docs/wallet-login-regression.md).
 * Start it with scripts/wallet-login-regression/run.sh, which checks the prerequisites and picks the browser.
 *
 * Projects:
 * - `controls`: behaviour that holds today; a failure is a regression or a fault of the harness.
 * - `strict`: the expectations of an open finding (tests tagged @strict); they fail on develop until the product is
 *   fixed. Empty since the findings F1 to F4 of #2225 were fixed: their cases are controls now.
 * - `extensions`: the real Rabby and MetaMask extensions, opt-in, by hand only.
 *
 * The app runs from its dev server with the tests' own switch set (src/config/features/test.json) and a closed API
 * address; every API request is answered by the double of e2e/wallet-login/fixtures.ts, and every other host is
 * blocked by the proxy, so a run sends nothing to a real service.
 */
import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.WALLET_LOGIN_PORT ?? 3101);
const baseURL = `http://localhost:${port}`;
const outputDir = process.env.WALLET_LOGIN_RESULTS ?? './e2e/wallet-login/test-results';

// every host but this machine goes to a closed port
const NO_OTHER_HOST = { server: 'http://127.0.0.1:9', bypass: 'localhost,127.0.0.1' };

export default defineConfig({
  testDir: './e2e/wallet-login',
  outputDir: `${outputDir}/artifacts`,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // one dev server and one browser at a time; the cases count requests and must not share them
  workers: 1,
  timeout: 120_000,
  reporter: [['list'], ['json', { outputFile: `${outputDir}/report.json` }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL,
    locale: 'en-US',
    launchOptions: { executablePath: process.env.WALLET_LOGIN_CHROMIUM || undefined },
    // opt-in: writing the trace of a failed case did not finish on the arm64 work VM (Chrome for Testing 159) and held
    // the run; the screenshot and the error context of a failed case are always kept
    trace: process.env.WALLET_LOGIN_TRACE === '1' ? 'retain-on-failure' : 'off',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    { name: 'controls', grepInvert: /@strict/, testIgnore: /real-extensions\.spec\.ts/, use: { proxy: NO_OTHER_HOST } },
    { name: 'strict', grep: /@strict/, testIgnore: /real-extensions\.spec\.ts/, use: { proxy: NO_OTHER_HOST } },
    // no proxy here: the test runner hands it to every launch, and a persistent context with extensions then cannot reach
    // localhost; those cases block every other host by resolver rules instead (real-extensions.spec.ts)
    { name: 'extensions', testMatch: /real-extensions\.spec\.ts/ },
  ],
  webServer: {
    command: 'npm start',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 420_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      REACT_APP_FEATURE_ENV: 'test',
      PORT: String(port),
      BROWSER: 'none',
      NODE_OPTIONS: '--max-old-space-size=6144',
      // a closed local port: an API request the double does not answer fails at once instead of leaving the machine
      REACT_APP_API_URL: 'http://127.0.0.1:9',
      REACT_APP_PUBLIC_URL: baseURL,
      // lint is a job of PR CI; the dev server only serves the app here
      DISABLE_ESLINT_PLUGIN: 'true',
    },
  },
});
