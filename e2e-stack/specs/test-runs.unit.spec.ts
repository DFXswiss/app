/**
 * The list of the heavy test runs (docs/test-results.csv) agrees with its definition and with the code: runs the tests
 * of scripts/test-runs/ (node:test). No stack and no browser.
 *
 * Runs in the coverage-gate project, so the light checks run it on every pull request (step `Check route ownership`),
 * also on one that only adds a spec file. The tests image holds neither the script nor the list, so it is skipped there.
 */

import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { expect, test } from '@playwright/test';

const SCRIPTS = path.join(__dirname, '../../scripts/test-runs');

test('every heavy test has its run, and every run its row in docs/test-results.csv', () => {
  test.skip(!fs.existsSync(SCRIPTS), 'the tests image holds no scripts/test-runs');
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [
      '--test',
      '--experimental-test-coverage',
      '--test-coverage-lines=100',
      '--test-coverage-branches=100',
      '--test-coverage-functions=100',
      ...['list.js', 'start.js'].map((file) => `--test-coverage-include=${path.join(SCRIPTS, file)}`),
      ...['list.test.js', 'start.test.js'].map((file) => path.join(SCRIPTS, file)),
    ],
    { encoding: 'utf8' },
  );
  expect(status, stdout + stderr).toBe(0);
});
