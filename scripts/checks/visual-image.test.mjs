import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { IMAGE_FILE, main, problemOf, runEntry } from './visual-image.mjs';

const DIGEST = `sha256:${'a'.repeat(64)}`;
const IMAGE = `mcr.microsoft.com/playwright:v1.57.0-noble@${DIGEST}`;

test('the pinned image of the lock version passes', () => {
  assert.equal(problemOf(IMAGE, '1.57.0'), null);
});

test('reports a missing, unpinned, foreign or wrong image', () => {
  for (const image of [undefined, IMAGE.split('@')[0], `example.org/playwright:v1.57.0-noble@${DIGEST}`]) {
    assert.equal(problemOf(image, '1.57.0'), `${IMAGE_FILE}: ${image} is no Playwright image pinned by digest`);
  }
  assert.equal(
    problemOf(IMAGE, '1.58.0'),
    `${IMAGE_FILE}: the image is Playwright 1.57.0, package-lock.json has 1.58.0`,
  );
});

function repository(lockVersion) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-image-'));
  fs.mkdirSync(path.dirname(path.join(root, IMAGE_FILE)), { recursive: true });
  fs.writeFileSync(path.join(root, IMAGE_FILE), JSON.stringify({ image: IMAGE }));
  const packages = lockVersion ? { 'node_modules/@playwright/test': { version: lockVersion } } : undefined;
  fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({ packages }));
  return root;
}

test('main passes and fails on a repository', () => {
  const lines = [];
  assert.equal(main({ root: repository('1.57.0'), log: (line) => lines.push(line), error: assert.fail }), 0);
  assert.deepEqual(lines, ['The visual baselines use the pinned Playwright 1.57.0 image.']);
  const errors = [];
  assert.equal(main({ root: repository(undefined), log: assert.fail, error: (line) => errors.push(line) }), 1);
  assert.equal(errors.length, 1);
});

test('main defaults to this repository', () => {
  assert.equal(main({ log: () => undefined, error: () => undefined }), 0);
});

test('runEntry runs only as the entry point', () => {
  const processRef = { exitCode: undefined };
  assert.equal(
    runEntry(undefined, () => 0, processRef),
    null,
  );
  assert.equal(
    runEntry('/elsewhere.mjs', () => 0, processRef),
    null,
  );
  const self = new URL('./visual-image.mjs', import.meta.url).pathname;
  assert.equal(
    runEntry(self, () => 1, processRef),
    1,
  );
  assert.equal(processRef.exitCode, 1);
});
