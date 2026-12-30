import * as path from 'path';
import { defineConfig, devices, type Project } from '@playwright/test';
import {
  checkEnvironmentSpecs,
  environmentCheckedSpecs,
  fileMatchers,
  loadAllowedRequests,
  loadRunTestEnvironments,
  selectedSpecs,
  writeNotices,
} from './specs/fixtures/test-environments';
import { waystoneDevOutputDir } from './specs/fixtures/waystone-dev-run';

/**
 * Which spec files this run (`ci`, the Docker test stack) takes: exactly those test-environments.json sets
 * `"ci": true`, and a spec file without its line there (ci only, with a notice on stderr naming it and the line to
 * add); a file with `"ci": false` is in no project. Loading this config checks that file against the spec files (only
 * a file of specs/shared/ may be true for dev, stg or prd), the list of allowed requests, and every spec file of
 * specs/shared/ or switched on for dev, stg or prd (no database, factories or seeding, the request guard of
 * fixtures/environment.ts), and stops on any error but a missing line, naming the file and the entry.
 * The light checks (step `Check route ownership`) also fail on a missing line (test-environments.unit.spec.ts). A run
 * on dev, stg or prd uses playwright.environments.config.ts; this config refuses to run with E2E_RUN_ENVIRONMENT set.
 */
if (process.env.E2E_RUN_ENVIRONMENT) {
  throw new Error(
    'E2E_RUN_ENVIRONMENT is set: a run on dev, stg or prd uses playwright.environments.config.ts, never this config of the test stack.',
  );
}
const SPECS_DIR = path.join(__dirname, 'specs');
const { entries: testEnvironments, notices } = loadRunTestEnvironments();
// Once per run: the workers load this config again.
if (process.env.TEST_WORKER_INDEX === undefined) writeNotices(notices);
loadAllowedRequests();
const environmentErrors = checkEnvironmentSpecs(environmentCheckedSpecs(testEnvironments));
if (environmentErrors.length > 0) {
  throw new Error(
    `A spec file of specs/shared/ or switched on for a real environment is not allowed to run there:\n- ${environmentErrors.join('\n- ')}`,
  );
}
const CI_SPECS = selectedSpecs(testEnvironments, 'ci');
const ciSpecs = (only: RegExp = /./): RegExp[] =>
  fileMatchers(
    SPECS_DIR,
    CI_SPECS.filter((spec) => only.test(spec)),
  );

/**
 * The opt-in Waystone acceptance on the live DEV service (specs/waystone-dev.acceptance.ts), never in a default run
 * or CI. Its only entry is scripts/waystone-dev-acceptance.mjs, which makes a fresh directory for the run, sets the
 * variables the guard reads and removes the directory when Playwright ends. The opt-in holds only for a directory that
 * script made for this run (the guard, specs/fixtures/waystone-dev-run.ts, tested in waystone-dev-run.unit.spec.ts).
 * Playwright's output goes to its subdirectory `output`, so Playwright clears nothing a caller named.
 */
const WAYSTONE_DEV_ACCEPTANCE = process.env.E2E_WAYSTONE_DEV_ACCEPTANCE === '1';

// No page snapshot of a failure (error-context.md): Playwright writes it for every test, and it would hold the recovery
// words or the key a test of the wallet has on its page (fixtures/no-recording.ts switches the rest off per file).
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';
const WAYSTONE_DEV_OUTPUT_DIR = WAYSTONE_DEV_ACCEPTANCE ? waystoneDevOutputDir(process.env) : './test-results';

const waystoneDevProjects: Project[] = WAYSTONE_DEV_ACCEPTANCE
  ? [
      {
        name: 'waystone-dev',
        testMatch: /waystone-dev\.acceptance\.ts$/,
        // Authenticated pages of the live DEV service: no trace, video or screenshot of them, real certificates
        // only, and the output (where Playwright also writes the page snapshot of a failure, error-context.md,
        // which it cannot be told to skip) goes to the run's own directory, which the script removes afterwards.
        use: {
          ...devices['Desktop Chrome'],
          baseURL: 'https://dev-app.dfx.swiss',
          trace: 'off',
          video: 'off',
          screenshot: 'off',
          ignoreHTTPSErrors: false,
        },
        outputDir: WAYSTONE_DEV_OUTPUT_DIR,
        // One run of two wallets on the public chain: no retry, no parallel worker, generous waits for blocks.
        retries: 0,
        timeout: 30 * 60_000,
      },
    ]
  : [];

/**
 * Full-stack E2E harness config. The Docker stack (compose.yml) is already running;
 * Playwright must not start servers itself (no webServer).
 *
 * The route-coverage gate (route-coverage.spec.ts, tagged "@coverage-gate") runs by default
 * together with the rest of the suite: a bare `docker compose run --rm tests` runs every
 * project, gate included — images/playwright/Dockerfile has no default CMD args anymore. The
 * gate WAS excluded by default early on, while the functional suites were still being written
 * and most routes were unclaimed, via the Dockerfile's then-default CMD
 * (`["--grep-invert=@coverage-gate"]`). That default is gone now that the claim set is
 * complete: letting the gate run by default is the point of having it — a route added to the
 * app without a matching test now fails the run, instead of some unrelated assertion.
 * IMPORTANT (kept from when the exclusion existed, still true if it is ever reintroduced): it
 * was never done via a config-level `grepInvert` here, because Playwright ANDs config-level
 * grep/grepInvert with any CLI --grep/--grep-invert — a CLI --grep can never override a
 * config-level grepInvert, it only narrows it further (verified empirically: with a
 * config-level `grepInvert: /@coverage-gate/`, `playwright test --grep @coverage-gate` still
 * finds zero tests). To run ONLY the gate on demand:
 *   docker compose -p dfx-e2e-stack -f e2e-stack/compose.yml -f e2e-stack/compose.tests.yml \
 *     run --rm tests --grep @coverage-gate
 * The gate also lives in its own `coverage-gate` project (see below) so it never runs twice.
 */
export default defineConfig({
  testDir: './specs',
  outputDir: './test-results',
  // All specs share ONE database and ONE API instance (see e2e-stack/compose.yml) — there is no
  // per-test or per-file isolation. Running tests in parallel would let concurrent tests stomp on
  // each other's rows/wallets/state, so this harness runs everything serially. If you are tempted
  // to raise `workers` "for speed", you are giving up that isolation guarantee; do not do it
  // without first giving every spec file its own database/schema or equivalent isolation.
  fullyParallel: false,
  workers: 1,
  // No retries, in CI either. With one shared database and no per-test isolation (see above), the
  // failure this suite is most likely to produce is an order- or state-dependent one — and that is
  // exactly the failure a retry hides, because the second attempt runs against the state the first
  // one left behind. A flake here is a report about the harness that has to stay visible.
  retries: 0,
  // A committed test.only would silently shrink the suite — and with it the coverage-gate
  // project — to a fraction of its claims while the run still reports green. This harness is a
  // gate and must not be self-disableable.
  forbidOnly: true,
  timeout: 60000,
  expect: { timeout: 15000 },
  // The opt-in Waystone acceptance on the live DEV service writes no HTML report (it would keep the failure details of
  // authenticated pages); the list reporter prints only the results and the public transaction IDs the spec names.
  reporter: WAYSTONE_DEV_ACCEPTANCE
    ? [['list']]
    : [['list'], ['html', { open: 'never', outputFolder: './playwright-report' }]],
  use: {
    baseURL: process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'setup',
      testMatch: /global\.setup\.ts/,
    },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['setup'],
      // The spec files with "ci": true in test-environments.json.
      testMatch: ciSpecs(),
      // route-coverage.spec.ts and the unit tests of the harness's own fixtures (*.unit.spec.ts)
      // belong to the project below, not to chromium, so the default run (which selects every
      // project) does not attempt them twice.
      testIgnore: /route-coverage\.spec\.ts|\.unit\.spec\.ts/,
    },
    // The Waystone acceptance with two real wallets on DEV (specs/waystone-dev.acceptance.ts): it runs outside the
    // harness against the public DEV service, so it is no spec of the harness (*.spec.ts, which every project and the
    // route-coverage listing take) and only this project, which exists only on explicit opt-in and never in a default
    // run or a CI job, matches its name. It is started only by scripts/waystone-dev-acceptance.mjs
    // (`npm run e2e:waystone-dev` from the repository root).
    ...waystoneDevProjects,
    {
      name: 'coverage-gate',
      // Depends on chromium because the gate is no longer purely static: it also reads back which
      // routes the browser actually navigated to during the run, so it has to go last. The lint job
      // of the PR workflow runs this project alone with `--no-deps` (route ownership only, no stack
      // and no browser), so its tests must not need a page, the database or the API. The unit tests
      // of the harness's fixtures (*.unit.spec.ts) need none of them either and run here, so the
      // light checks run them on every pull request.
      dependencies: ['chromium'],
      // The same files as before, among those with "ci": true in test-environments.json.
      testMatch: ciSpecs(/(^|\/)route-coverage\.spec\.ts$|\.unit\.spec\.ts$/),
    },
  ],
});
