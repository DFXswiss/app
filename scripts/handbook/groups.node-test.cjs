'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  SCREENSHOT_DIRS,
  candidateKeyFromFilename,
  comparisonBaseFromFilename,
  listPngFiles,
  parseBadges,
  resolveGroupKeys,
  screenshotNames,
  sortStrings,
} = require('./groups.js');

test('badges: MetaMask macOS, macOS, CI linux, none', () => {
  assert.deepEqual(parseBadges('a.spec.ts-x-chromium-metamask-darwin.png'), {
    project: 'chromium-metamask',
    platform: 'darwin',
  });
  assert.deepEqual(parseBadges('a.spec.ts-x-chromium-darwin.png'), { project: 'chromium', platform: 'darwin' });
  assert.deepEqual(parseBadges('a.spec.ts-x-chromium-linux.PNG'), { project: 'chromium', platform: 'linux' });
  assert.deepEqual(parseBadges('manual.png'), { project: null, platform: null });
});

test('candidate keys: spec prefix, numbered step, first dash, whole name', () => {
  assert.equal(candidateKeyFromFilename('buy.spec.ts-buy-01-chromium-darwin.png'), 'buy');
  assert.equal(candidateKeyFromFilename('kyc-flow-02-start.png'), 'kyc-flow');
  assert.equal(candidateKeyFromFilename('kyc-flow-3.png'), 'kyc-flow');
  assert.equal(candidateKeyFromFilename('wallet-overview.png'), 'wallet');
  assert.equal(candidateKeyFromFilename('overview.png'), 'overview');
  assert.equal(candidateKeyFromFilename('-leading.png'), '-leading');
});

test('comparison base: spec prefix or the whole name', () => {
  assert.equal(comparisonBaseFromFilename('buy.spec.ts-buy-01-chromium-darwin.png'), 'buy');
  assert.equal(comparisonBaseFromFilename('wallet-overview.png'), 'wallet-overview');
});

test('groups take the longest matching candidate, alphabetical on a tie', () => {
  const groups = resolveGroupKeys([
    'buy.spec.ts-a-chromium-darwin.png',
    'buy-info.spec.ts-a-chromium-darwin.png',
    'buy-info-extra.png',
    'abc-1.png',
    'abd-1.png',
    'wallet-overview.png',
    'wallet-1.png',
  ]);
  assert.deepEqual(Object.fromEntries(groups), {
    'buy.spec.ts-a-chromium-darwin.png': 'buy',
    'buy-info.spec.ts-a-chromium-darwin.png': 'buy-info',
    'buy-info-extra.png': 'buy-info',
    'abc-1.png': 'abc',
    'abd-1.png': 'abd',
    'wallet-overview.png': 'wallet',
    'wallet-1.png': 'wallet',
  });
});

test('sortStrings compares in the English locale', () => {
  assert.deepEqual(['b', 'a', 'C'].sort(sortStrings), ['a', 'b', 'C']);
});

test('listPngFiles lists the PNG files of one directory only, sorted', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-groups-'));
  try {
    assert.deepEqual(listPngFiles(path.join(root, 'missing')), []);
    const [baseline, top] = SCREENSHOT_DIRS.map((dir) => path.join(root, dir));
    fs.mkdirSync(baseline, { recursive: true });
    fs.writeFileSync(path.join(baseline, 'b.spec.ts-x-chromium-darwin.png'), '');
    fs.writeFileSync(path.join(baseline, 'a.spec.ts-x-chromium-darwin.PNG'), '');
    fs.writeFileSync(path.join(top, 'manual-1.png'), '');
    fs.writeFileSync(path.join(top, 'notes.txt'), '');
    fs.mkdirSync(path.join(top, 'debug.png'));
    assert.deepEqual(listPngFiles(top), ['manual-1.png']);
    assert.deepEqual(screenshotNames(root), [
      'a.spec.ts-x-chromium-darwin.PNG',
      'b.spec.ts-x-chromium-darwin.png',
      'manual-1.png',
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
