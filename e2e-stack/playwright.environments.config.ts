import { randomUUID } from 'crypto';
import * as path from 'path';
import { defineConfig, devices } from '@playwright/test';
import {
  newRunId,
  RUN_ID_ENV,
  RUN_STARTED_AT_ENV,
  runId,
  runOutputDir,
  runStartedAt,
} from './specs/fixtures/run-wallet';
import {
  checkEnvironmentSpecs,
  environmentCheckedSpecs,
  fileMatchers,
  loadAllowedRequests,
  loadRunTestEnvironments,
  NOTHING_SWITCHED_ON_EXIT_CODE,
  removeOldRunOutputs,
  resolveEnvironmentRun,
  writeNotices,
} from './specs/fixtures/test-environments';

/**
 * A run on a real environment: exactly the spec files test-environments.json sets true for it, against the
 * addresses scripts/build.sh builds that environment's app with, with the feature switches of its own file in
 * src/config/features. No setup project, so no seeding, no database and no test data; the specs that run here are
 * checked for that (checkEnvironmentSpecs). Start it from e2e-stack/ with the environment named, there is no default:
 *
 *   E2E_RUN_ENVIRONMENT=stg npx playwright test -c playwright.environments.config.ts
 *
 * A missing or unknown name stops the run before anything is sent. When no spec file is true for the environment, the
 * run says so on stderr, writes its run line with the result `nothing_switched_on` and ends with exit code 3
 * (NOTHING_SWITCHED_ON_EXIT_CODE): no test ran, so it is no passed check.
 *
 * Every request is checked against the environment's list in allowed-requests.json (fixtures/environment.ts) and the
 * log of the run is JSON lines on stdout (fixtures/environment-reporter.ts). A test-only stand-in
 * (E2E_ENVIRONMENT_TEST_CONFIG, loopback addresses only, never dev, stg or prd) proves the run mode in the light
 * checks (test-environments.unit.spec.ts, environment-run.spec.ts).
 */

const run = resolveEnvironmentRun(process.env);
// The workers read the same run (fixtures/environment.ts); the harness config refuses a run that sets it.
process.env.E2E_ENVIRONMENT_CONFIG = '1';
// The start of the run, set once by the runner and inherited by every worker, also one Playwright starts again after
// a failed test: the registration budget of the run's wallet follows its 5-minute slot (fixtures/run-wallet.ts). A
// value set from outside (a stand-in run that proves the budget) is kept, and checked here before any test.
if (process.env[RUN_STARTED_AT_ENV] === undefined) process.env[RUN_STARTED_AT_ENV] = String(Date.now());
runStartedAt(process.env);
// The ID of the run: new in every runner, whatever the variable held, and inherited by its workers. By it a run knows
// its own one sign-in of the test customer (fixtures/test-customer.ts) and its output directory, also while another run is
// under way.
if (process.env.TEST_WORKER_INDEX === undefined) process.env[RUN_ID_ENV] = newRunId(Date.now(), randomUUID());
// The run's own output directory: Playwright empties it at the start, so a run never touches what another run under way
// keeps (its evidence, its temporary files, the marker of its wallet).
const outputDir = runOutputDir(run.outputDir, runId(process.env));
if (process.env.TEST_WORKER_INDEX === undefined) removeOldRunOutputs(run.outputDir);
// ws (in Playwright and in node_modules) tries the optional native modules bufferutil and utf-8-validate when it loads;
// Node finds them in any node_modules above e2e-stack (the repository root installs them), and loading one is a
// process.dlopen the Node guard refuses. ws's own switches skip both; the workers inherit them before ws loads there.
process.env.WS_NO_BUFFER_UTIL = '1';
process.env.WS_NO_UTF_8_VALIDATE = '1';
// The Node half of the guard (fixtures/node-guard.cjs) holds this runner from here on, before it loads any spec file,
// and every process it forks (the workers) from their first module on.
const NODE_GUARD = path.join(__dirname, 'specs', 'fixtures', 'node-guard.cjs');
if (!(process.env.NODE_OPTIONS ?? '').includes(NODE_GUARD)) {
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --require ${JSON.stringify(NODE_GUARD)}`.trim();
}
require(NODE_GUARD);

// The versioned files are checked on every run, also on a stand-in. A spec file without its line stays off for dev,
// stg and prd; the notice naming it goes to stderr, once per run, so stdout keeps the JSON-lines log only.
const { entries, notices } = loadRunTestEnvironments();
if (process.env.TEST_WORKER_INDEX === undefined) writeNotices(notices);
loadAllowedRequests();
const importErrors = checkEnvironmentSpecs(environmentCheckedSpecs(entries));
if (importErrors.length > 0) {
  throw new Error(
    `A spec file of specs/shared/ or switched on for a real environment is not allowed to run there:\n- ${importErrors.join('\n- ')}`,
  );
}

if (run.specs.length === 0) {
  process.stderr.write(
    `Nothing is switched on for ${run.name}: no spec file in e2e-stack/test-environments.json sets "${run.name}": true. ` +
      `No test ran (exit code ${NOTHING_SWITCHED_ON_EXIT_CODE}).\n`,
  );
  const now = new Date().toISOString();
  process.stdout.write(
    `${JSON.stringify({ run: randomUUID(), type: 'run', environment: run.name, start: now, end: now, duration_ms: 0, result: 'nothing_switched_on', app_version: null, api_version: null, tests: {}, problems: [] })}\n`,
  );
  process.exit(NOTHING_SWITCHED_ON_EXIT_CODE);
}

export default defineConfig({
  testDir: run.specsDir,
  testMatch: fileMatchers(run.specsDir, run.specs),
  outputDir,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  // The whole run (RUN_LIMIT_MS; 0 is none, for a stand-in that names none): Playwright stops the test under way and
  // starts no other one, and the run fails naming what did not run (fixtures/environment-reporter.ts).
  globalTimeout: run.runLimitMs ?? 0,
  timeout: 60000,
  expect: { timeout: 15000 },
  reporter: [['./specs/fixtures/environment-reporter.ts']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: run.appUrl,
    // No step waits without a limit of its own: a click, fill or other action, and a navigation or waitForLoadState,
    // fail with Playwright's message naming the step and its locator, not only with the test timeout of 60 s (an
    // expect has its own 15 s above). Playwright's default for both is no limit.
    actionTimeout: 15000,
    navigationTimeout: 30000,
    // A new context per test starts without cookies, cache or storage; service workers stay blocked, so no worker
    // answers a request from its own state and every request passes the guard.
    serviceWorkers: 'block',
    ignoreHTTPSErrors: false,
    // No trace: with its recording on, a page on dev stopped answering after a navigation (2 of 201 runs of a test,
    // none of 223 without it, none of 390 in a plain script with and without a route like the guard's); not proven to be
    // the cause, but the run does without it, as DFXswiss/agent does. A failure keeps its screenshot, and the request
    // log names every request with its times.
    trace: 'off',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [{ name: run.name }],
});
