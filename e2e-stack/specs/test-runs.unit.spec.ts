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
// light-checks.js reads a workflow with the package yaml of the repository root, which the last job of
// full-stack-e2e.yml does not install; the lint job of the PR workflow has it.
const hasRootPackages = fs.existsSync(path.join(__dirname, '../../node_modules/yaml'));
const TESTED = [
  'entries',
  'fold',
  'list',
  'check',
  'start',
  'touched',
  'specs',
  'job-runs',
  ...(hasRootPackages ? ['light-checks'] : []),
];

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
      ...TESTED.map((name) => `--test-coverage-include=${path.join(SCRIPTS, `${name}.js`)}`),
      ...[...TESTED, 'route-gate', 'healthy'].map((name) => path.join(SCRIPTS, `${name}.test.js`)),
    ],
    { encoding: 'utf8' },
  );
  expect(status, stdout + stderr).toBe(0);
});
