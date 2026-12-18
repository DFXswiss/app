'use strict';

// End-to-end test of the handbook build (scripts/handbook/build.js) on a small
// fixture repository, with the real marked@15.0.7 the Dockerfile installs:
//   npm install --prefix ./_handbook-deps --no-save --no-audit --no-fund marked@15.0.7
//   NODE_PATH=./_handbook-deps/node_modules node --test scripts/handbook/build.node-test.cjs
// Regression of the Handbook Build Check of release #2236: a link from
// CONTRIBUTING.md to docs/ci-workflows.md failed the integrity check because the
// rendered page kept the .md target.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '../..');
const buildScript = path.join(__dirname, 'build.js');
const SCREENSHOTS = 170; // MIN_SCREENSHOTS of build.js

// The build needs marked; a missing install is a failure, never a skip.
require.resolve('marked');

function write(root, rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function fixture(contributing) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-build-'));
  const png = fs.readFileSync(path.join(repoRoot, 'public/logo.png'));
  for (let i = 0; i < SCREENSHOTS; i += 1) {
    write(root, `e2e/screenshots/baseline/shot-${String(i).padStart(3, '0')}.png`, png);
  }
  write(root, 'public/logo.png', png);
  fs.mkdirSync(path.join(root, 'src/static/assets'), { recursive: true });
  write(
    root,
    'tailwind.config.js',
    "module.exports = { theme: { colors: { ink: '#072440' }, fontSize: { base: '14px' } } };\n",
  );
  write(root, 'README.md', '# Readme\n\nSee [the rules](CONTRIBUTING.md#rules).\n');
  write(root, 'CONTRIBUTING.md', contributing);
  write(root, 'docs/ci-workflows.md', '# CI workflows\n\nBack to [CONTRIBUTING](../CONTRIBUTING.md).\n');
  write(root, 'docs/notes.md', '# Notes\n');
  return root;
}

function build(root) {
  const out = path.join(root, '_out');
  const res = spawnSync(process.execPath, [buildScript, out], {
    env: { ...process.env, HANDBOOK_REPO_ROOT: root, GIT_SHA: 'test' },
    encoding: 'utf8',
  });
  return { ...res, out };
}

const CONTRIBUTING =
  '# Rules\n\n[docs/ci-workflows.md](docs/ci-workflows.md) lists every workflow file.\n\n' +
  'Section: [notes](docs/notes.md#notes).\n';

test('links between documents open the rendered pages, on the full page and in the index preview', () => {
  const root = fixture(CONTRIBUTING);
  try {
    const res = build(root);
    assert.equal(res.status, 0, res.stderr);
    const page = fs.readFileSync(path.join(res.out, 'docs/CONTRIBUTING.html'), 'utf8');
    assert.match(page, /<a href="ci-workflows\.html">docs\/ci-workflows\.md<\/a> lists every workflow file\./);
    assert.match(page, /<a href="notes\.html#notes">notes<\/a>/);
    const back = fs.readFileSync(path.join(res.out, 'docs/ci-workflows.html'), 'utf8');
    assert.match(back, /<a href="CONTRIBUTING\.html">CONTRIBUTING<\/a>/);
    const readme = fs.readFileSync(path.join(res.out, 'docs/README.html'), 'utf8');
    assert.match(readme, /<a href="CONTRIBUTING\.html#rules">the rules<\/a>/);
    const index = fs.readFileSync(path.join(res.out, 'index.html'), 'utf8');
    assert.match(index, /<a href="docs\/ci-workflows\.html">docs\/ci-workflows\.md<\/a> lists every workflow file\./);
    assert.match(index, /<a href="docs\/CONTRIBUTING\.html">CONTRIBUTING<\/a>/);
    assert.doesNotMatch(page + index + back + readme, /href="[^"]*\.md[#"]/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a link to a missing document still fails the integrity check', () => {
  const root = fixture(CONTRIBUTING + '\n[gone](docs/missing-doc.md)\n');
  try {
    const res = build(root);
    assert.equal(res.status, 1);
    assert.match(
      res.stderr,
      /handbook integrity check failed \(docs\/CONTRIBUTING\.html\): missing docs\/missing-doc\.md/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
