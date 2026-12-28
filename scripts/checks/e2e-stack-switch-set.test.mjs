// The switch set of a full-stack run (E2E_SWITCH_SET, CONTRIBUTING.md, "The switch set of a run") is refused where it
// cannot be built: by the app images and by e2e-stack/scripts/up.sh for another value than test or prd, and by "Resolve heads" of
// .github/workflows/full-stack-e2e.yml for an app commit from before it could be chosen. These tests run the real shell
// of both with a stand-in `gh`, so no image is built and nothing is asked of GitHub. The step "Check the front-api switch
// set of the full-stack harness" of .github/workflows/pr.yml runs them: its file e2e-stack-front-api-feature-env.test.mjs
// imports this one.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';

const root = new URL('../../', import.meta.url);
const read = (file) => fs.readFileSync(new URL(file, root), 'utf8');

for (const image of ['frontend', 'frontend-widget', 'frontend-pages']) {
  test(`the image ${image} builds the switch sets test and prd and refuses every other value`, () => {
    const lines = read(`e2e-stack/images/${image}/Dockerfile`).split('\n');
    const guards = lines.filter((line) => line.startsWith('RUN case "$E2E_SWITCH_SET" in '));
    assert.equal(guards.length, 1);
    // The guard stands between the argument, whose default is test, and the build's choice of the file.
    const at = lines.indexOf(guards[0]);
    assert.equal(lines[at - 1], 'ARG E2E_SWITCH_SET=test');
    assert.equal(lines[at + 1], 'ENV REACT_APP_FEATURE_ENV=${E2E_SWITCH_SET}');
    const build = (value) =>
      spawnSync('sh', ['-c', guards[0].slice('RUN '.length)], {
        env: { PATH: process.env.PATH, E2E_SWITCH_SET: value },
        encoding: 'utf8',
      });
    for (const value of ['test', 'prd']) assert.equal(build(value).status, 0, value);
    for (const value of ['', 'stg', 'dev', 'prd ', 'test|prd']) {
      const { status, stderr } = build(value);
      assert.equal(status, 1, JSON.stringify(value));
      assert.equal(stderr, `E2E_SWITCH_SET must be test or prd (got '${value}')\n`);
    }
  });
}

// Runs the choice at the top of up.sh, from its default to its exports, and prints what the later compose calls read.
function chooseSet(value) {
  const up = read('e2e-stack/scripts/up.sh');
  const start = up.indexOf('E2E_SWITCH_SET="${E2E_SWITCH_SET:-test}"\n');
  const end = up.indexOf('\n', up.indexOf('\nexport E2E_SWITCH_SET ', start) + 1);
  assert.ok(start >= 0 && end > start, 'up.sh chooses the switch set');
  const script = `set -euo pipefail
log_error() { echo "$1" >&2; }
${up.slice(start, end)}
env | grep -E '^E2E_(SWITCH_SET|WALLET_API_(LOC_PROFILE|RP_ID|ORIGIN|LOCAL_ORIGIN))=' | sort`;
  const env = { PATH: process.env.PATH, ...(value === undefined ? {} : { E2E_SWITCH_SET: value }) };
  return spawnSync('bash', ['-c', script], { env, encoding: 'utf8' });
}

test('up.sh runs wallet-api of the loc app without a profile for test, the default, and with the profile stg for prd', () => {
  const testSet = `E2E_SWITCH_SET=test
E2E_WALLET_API_LOCAL_ORIGIN=
E2E_WALLET_API_LOC_PROFILE=
E2E_WALLET_API_ORIGIN=http://localhost:3001
E2E_WALLET_API_RP_ID=localhost
`;
  const prdSet = `E2E_SWITCH_SET=prd
E2E_WALLET_API_LOCAL_ORIGIN=http://localhost:3001
E2E_WALLET_API_LOC_PROFILE=stg
E2E_WALLET_API_ORIGIN=https://stg-app.dfx.swiss
E2E_WALLET_API_RP_ID=stg-app.dfx.swiss
`;
  const lines = (text) => text.split('\n').filter(Boolean).sort();
  for (const [value, expected] of [
    [undefined, testSet],
    ['', testSet],
    ['test', testSet],
    ['prd', prdSet],
  ]) {
    const { status, stdout, stderr } = chooseSet(value);
    assert.equal(status, 0, stderr);
    assert.deepEqual(lines(stdout), lines(expected), String(value));
  }
});

test('up.sh stops at any other switch set', () => {
  for (const value of ['stg', 'dev', 'prd ', 'TEST']) {
    const { status, stdout, stderr } = chooseSet(value);
    assert.equal(status, 1, JSON.stringify(value));
    assert.equal(stdout, '');
    assert.equal(stderr, `E2E_SWITCH_SET must be test or prd (got '${value}').\n`);
  }
});

const STEP = parse(read('.github/workflows/full-stack-e2e.yml')).jobs.heads.steps.find(
  (step) => step.name === 'Check that the app commit builds the switch set prd',
);

// Runs the step for an app commit whose e2e-stack/scripts/up.sh is `up`; a `gh` that fails when `up` is undefined.
function runStep(up) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-switch-set-'));
  const args = path.join(dir, 'args');
  if (up !== undefined) fs.writeFileSync(path.join(dir, 'up.sh'), up);
  fs.writeFileSync(path.join(dir, 'gh'), '#!/bin/bash\nprintf "%s\\n" "$@" > "$DIR/args"\ncat "$DIR/up.sh"\n', {
    mode: 0o755,
  });
  const { status, stdout } = spawnSync('bash', ['-c', STEP.run], {
    env: { PATH: `${dir}:${process.env.PATH}`, DIR: dir, APP: 'a'.repeat(40) },
    encoding: 'utf8',
  });
  const asked = fs.existsSync(args) ? fs.readFileSync(args, 'utf8') : '';
  fs.rmSync(dir, { recursive: true, force: true });
  return { status, stdout, asked };
}

test('"Resolve heads" lets a run with prd go on for an app commit whose up.sh knows the switch set', () => {
  assert.equal(STEP.if, "inputs.switch_set == 'prd'");
  const { status, stdout, asked } = runStep(read('e2e-stack/scripts/up.sh'));
  assert.equal(status, 0, stdout);
  assert.equal(stdout, '');
  assert.ok(asked.includes(`repos/DFXswiss/app/contents/e2e-stack/scripts/up.sh?ref=${'a'.repeat(40)}\n`));
});

test('"Resolve heads" stops a run with prd for an app commit from before the switch set, and when GitHub does not answer', () => {
  const old = runStep('#!/usr/bin/env bash\necho up\n');
  assert.equal(old.status, 1);
  assert.equal(old.stdout, `::error::App commit ${'a'.repeat(40)} builds the switch set test only.\n`);
  assert.notEqual(runStep(undefined).status, 0);
});
