'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LIVE_BACKEND_FILE, gateSpecs, liveBackendSpecs, screenshotOptions, setsTolerance } = require('./gate.cjs');

test('a threshold counts only where it sets how a screenshot is compared', () => {
  // Fixture data may have a `threshold` field; a screenshot option may not.
  const data =
    "const ALERT = { threshold: 0.2 };\nconst shot = { fullPage: true };\nexpect(page).toHaveScreenshot('a.png', shot);";
  assert.equal(setsTolerance(data), false);
  assert.equal(setsTolerance("expect(page).toHaveScreenshot('a.png', { threshold: 1 });"), true);
  assert.equal(setsTolerance("const shot = { 'threshold': 1 };\nexpect(page).toHaveScreenshot('a.png', shot);"), true);
  assert.equal(setsTolerance("let $o = { threshold: 0 };\nexpect(el).toMatchSnapshot('a.png', $o);"), true);
  assert.equal(setsTolerance("test.use({ expect: { toHaveScreenshot: { animations: 'allow' } } });"), true);
  assert.equal(setsTolerance('const o = { "maxDiffPixels": 1 };'), true);
  assert.equal(setsTolerance("expect(page).toHaveScreenshot('only-a-name.png');"), false);
});

test('screenshotOptions reads nested and unclosed calls', () => {
  assert.equal(screenshotOptions("expect(p).toHaveScreenshot('a.png', { clip: f(1) });"), "'a.png', { clip: f(1) }");
  assert.equal(screenshotOptions('const o = { a: { b: 1 } };\nexpect(p).toHaveScreenshot(o)'), 'o\n a: { b: 1 } ');
  assert.equal(screenshotOptions('expect(p).toHaveScreenshot(o, { x: 1'), 'o, { x: 1');
  assert.equal(
    screenshotOptions('const o = { open\nexpect(p).toHaveScreenshot(o)'),
    'o\n open\nexpect(p).toHaveScreenshot(o)',
  );
});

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
  for (const option of ['maxDiffPixels: 1000', 'maxDiffPixelRatio: 0.01', 'threshold: 1']) {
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
