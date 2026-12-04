'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LIVE_BACKEND_FILE, gateSpecs, liveBackendSpecs } = require('./gate.cjs');

function specDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-gate-'));
  for (const [name, source] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), source);
  fs.mkdirSync(path.join(dir, 'nested.spec.ts'));
  return dir;
}

const GATE = "import { expect, test } from './visual/fixtures';\nawait expect(page).toHaveScreenshot('a.png');";

test('the gate is every screenshot spec that is not live-backend', () => {
  const dir = specDir({
    'b.spec.ts': GATE,
    'a.spec.ts': GATE.replace('toHaveScreenshot', 'toMatchSnapshot'),
    'live.spec.ts': "import { test } from '@playwright/test';\nexpect(page).toHaveScreenshot('x.png');",
    'plain.spec.ts': "import { test } from '@playwright/test';\ntest('no screenshot', () => {});",
    'helper.ts': GATE,
  });
  assert.deepEqual(gateSpecs(dir, [{ file: 'live.spec.ts', reason: 'API' }]), ['a.spec.ts', 'b.spec.ts']);
});

test('a gate spec that takes test from @playwright/test is refused', () => {
  const dir = specDir({
    'ok.spec.ts': GATE,
    'bad.spec.ts':
      "import { expect, test, type Page } from '@playwright/test';\nexpect(page).toHaveScreenshot('x.png');",
  });
  assert.throws(() => gateSpecs(dir, []), /not '@playwright\/test': bad\.spec\.ts$/);
});

test('a gate spec that sets a screenshot tolerance is refused', () => {
  for (const option of ['maxDiffPixels: 1000', 'maxDiffPixelRatio: 0.01']) {
    const dir = specDir({ 'loose.spec.ts': `${GATE}\nawait expect(page).toHaveScreenshot('b.png', { ${option} });` });
    assert.throws(() => gateSpecs(dir, []), /set no screenshot tolerance .*: loose\.spec\.ts$/);
  }
});

test('the repository list and gate load with their defaults', () => {
  const live = liveBackendSpecs();
  assert.ok(live.every((spec) => typeof spec.file === 'string' && spec.reason.trim() !== ''));
  assert.deepEqual(liveBackendSpecs(LIVE_BACKEND_FILE), live);
  const gate = gateSpecs();
  assert.ok(gate.includes('passkey-wallet-states.spec.ts'));
  assert.ok(gate.every((file) => !live.some((spec) => spec.file === file)));
});
