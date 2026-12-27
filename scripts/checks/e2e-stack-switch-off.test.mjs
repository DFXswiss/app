// The build `off` of the full-stack harness (e2e-stack/images/frontend-pages/build-all.sh) is the switch set of the run
// with one switch off. These tests run the real e2e-stack/images/frontend-pages/switch-off.mjs on feature files of their
// own, so no build runs here. The step "Check the front-api switch set of the full-stack harness" of
// .github/workflows/pr.yml runs them: its file e2e-stack-front-api-feature-env.test.mjs imports this one.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const SCRIPT = new URL('../../e2e-stack/images/frontend-pages/switch-off.mjs', import.meta.url).pathname;

// Runs switch-off.mjs for the switch `one` of a feature file with the given name and content.
function switchOff(name, switches) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-switch-off-'));
  const file = path.join(dir, name);
  const before = JSON.stringify(switches);
  fs.writeFileSync(file, before);
  const { status, stderr } = spawnSync(process.execPath, [SCRIPT, file, 'one'], { encoding: 'utf8' });
  const text = fs.readFileSync(file, 'utf8');
  fs.rmSync(dir, { recursive: true, force: true });
  return { status, stderr, unchanged: text === before, switches: JSON.parse(text) };
}

test('switch-off.mjs switches the one switch off and keeps every other one, in both switch sets of a run', () => {
  for (const name of ['test.json', 'prd.json']) {
    const result = switchOff(name, { one: true, two: true, three: false });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.switches, { one: false, two: true, three: false });
  }
});

test('switch-off.mjs keeps a switch off that prd.json holds off already', () => {
  const result = switchOff('prd.json', { one: false, two: true });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.switches, { one: false, two: true });
});

test('switch-off.mjs refuses a switch that is off already in another set, and a switch no set holds', () => {
  for (const [name, switches] of [
    ['test.json', { one: false }],
    ['test.json', { two: true }],
    ['prd.json', { two: true }],
    ['prd.json', { one: 'off' }],
  ]) {
    const result = switchOff(name, switches);
    assert.notEqual(result.status, 0, `${name} ${JSON.stringify(switches)}`);
    assert.match(result.stderr, /the switch one is .*, not true/);
    assert.ok(result.unchanged);
  }
});

test('switch-off.mjs needs a feature file and a switch', () => {
  const { status, stderr } = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.notEqual(status, 0);
  assert.match(stderr, /usage: switch-off\.mjs/);
});
