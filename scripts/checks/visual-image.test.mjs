import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { WORKFLOWS, checkImages, main, runEntry } from './visual-image.mjs';

const DIGEST = 'a'.repeat(64);
const IMAGE = `image: mcr.microsoft.com/playwright:v1.57.0-noble@sha256:${DIGEST}`;

test('one pinned image of the lock version passes', () => {
  assert.deepEqual(checkImages({ lockVersion: '1.57.0', workflows: { a: IMAGE, b: IMAGE } }), []);
});

test('reports a missing, unpinned, wrong or second image', () => {
  const problems = checkImages({
    lockVersion: '1.58.0',
    workflows: { a: 'no image', b: 'image: mcr.microsoft.com/playwright:v1.57.0-noble', c: IMAGE },
  });
  assert.deepEqual(problems, [
    'a names no Playwright image',
    'b: v1.57.0-noble is not pinned by digest',
    'c: the image is Playwright 1.57.0, package-lock.json has 1.58.0',
    `the workflows name different images: v1.57.0-noble, v1.57.0-noble@sha256:${DIGEST}`,
  ]);
});

function repository(lockVersion) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-image-'));
  fs.mkdirSync(path.join(root, '.github/workflows'), { recursive: true });
  for (const file of WORKFLOWS) fs.writeFileSync(path.join(root, file), IMAGE);
  const packages = lockVersion ? { 'node_modules/@playwright/test': { version: lockVersion } } : undefined;
  fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({ packages }));
  return root;
}

test('main passes and fails on a repository', () => {
  const lines = [];
  assert.equal(main({ root: repository('1.57.0'), log: (line) => lines.push(line), error: assert.fail }), 0);
  assert.deepEqual(lines, ['Visual workflows use the pinned Playwright 1.57.0 image.']);
  const errors = [];
  assert.equal(main({ root: repository(undefined), log: assert.fail, error: (line) => errors.push(line) }), 1);
  assert.equal(errors.length, 2);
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
