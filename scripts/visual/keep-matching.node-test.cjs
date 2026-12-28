'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LINUX, keepMatching } = require('./keep-matching.cjs');

function dirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-keep-'));
  const committedDir = path.join(root, 'committed');
  const renderedDir = path.join(root, 'rendered');
  const snapshotDir = path.join(root, 'snapshots');
  fs.mkdirSync(committedDir);
  fs.mkdirSync(renderedDir);
  fs.mkdirSync(snapshotDir);
  fs.writeFileSync(path.join(snapshotDir, 'stale.png'), 'stale');
  return { committedDir, renderedDir, snapshotDir };
}

const A = 'a.spec.ts-one-chromium-linux.png';
const B = 'b.spec.ts-two-chromium-linux.png';
const C = 'c.spec.ts-new-chromium-linux.png';

test('keepMatching puts the committed bytes back on a match and keeps a real difference and a new file', () => {
  const options = dirs();
  fs.writeFileSync(path.join(options.committedDir, A), 'committed a');
  fs.writeFileSync(path.join(options.renderedDir, A), 'noise a');
  fs.writeFileSync(path.join(options.committedDir, B), 'committed b');
  fs.writeFileSync(path.join(options.renderedDir, B), 'changed b');
  fs.writeFileSync(path.join(options.renderedDir, C), 'new c');
  fs.writeFileSync(path.join(options.renderedDir, 'a.spec.ts-one-chromium-darwin.png'), 'mac');
  const asked = [];
  const result = keepMatching({
    ...options,
    matches: (rendered, snapshot) => {
      // The committed file waits under the snapshot name for Playwright's comparator.
      asked.push([rendered.toString(), fs.readFileSync(path.join(options.snapshotDir, snapshot), 'utf8')]);
      return rendered.toString() === 'noise a';
    },
  });
  assert.deepEqual(result, { kept: [A], changed: [B] });
  assert.deepEqual(asked, [
    ['noise a', 'committed a'],
    ['changed b', 'committed b'],
  ]);
  assert.equal(fs.readFileSync(path.join(options.renderedDir, A), 'utf8'), 'committed a');
  assert.equal(fs.readFileSync(path.join(options.renderedDir, B), 'utf8'), 'changed b');
  assert.equal(fs.readFileSync(path.join(options.renderedDir, C), 'utf8'), 'new c');
  assert.equal(fs.existsSync(path.join(options.snapshotDir, 'stale.png')), false);
});

test('keepMatching refuses a missing directory', () => {
  const options = dirs();
  const matches = () => true;
  assert.throws(
    () => keepMatching({ ...options, committedDir: path.join(options.committedDir, 'gone'), matches }),
    /COMMITTED_DIR does not exist: .*gone/,
  );
  assert.throws(() => keepMatching({ ...options, renderedDir: '', matches }), /RENDERED_DIR does not exist: $/);
});

test('LINUX matches only the gate baselines', () => {
  assert.equal(LINUX.test(A), true);
  assert.equal(LINUX.test('a.spec.ts-one-chromium-darwin.png'), false);
});
