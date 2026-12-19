// The scope scripts of the Default CI budget (CONTRIBUTING.md, "Default CI budget"), run in bash on real git
// histories (a bare origin with develop, staging and main, cloned shallow as GitHub's checkout does):
// - scripts/checks/ci-tooling-scope.sh: PR CI runs the release gate tests and the PRD deploy test when the change touches
//   .github/, scripts/, package.json or package-lock.json, and whenever the change list cannot be read;
// - scripts/checks/push-test-scope.sh: a push of develop or staging runs the related Jest tests and the fs tests, and
//   the whole suite for a run by hand and whenever the change list cannot be read;
// - scripts/checks/main-tree-built.sh: a push of main skips its builds only for a merge whose tree equals its second
//   parent on staging with a successful check run `Build and test`; every other case builds.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const script = (name) => new URL(`scripts/checks/${name}`, root).pathname;
const ZERO = '0'.repeat(40);

const git = (cwd, ...args) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
};
const write = (dir, file, content) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), content);
};
const commit = (dir, files, message) => {
  for (const [file, content] of Object.entries(files)) write(dir, file, content);
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
};

// A bare origin whose develop holds a base commit, and a seed clone to make further commits.
function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-scopes-'));
  const bare = path.join(dir, 'origin.git');
  const seed = path.join(dir, 'seed');
  git(dir, 'init', '--quiet', '--bare', bare);
  git(dir, 'init', '--quiet', '-b', 'develop', seed);
  git(seed, 'config', 'user.email', 'test@example.invalid');
  git(seed, 'config', 'user.name', 'test');
  const base = commit(
    seed,
    {
      'src/a.ts': 'export const a = 1;\n',
      'docs/guide.md': '# guide\n',
      'scripts/checks/jest-fs-tests.txt': '# fs tests\n\nsrc/__tests__/reads.test.ts\n',
    },
    'base',
  );
  git(seed, 'remote', 'add', 'origin', bare);
  git(seed, 'push', '--quiet', 'origin', 'develop', 'develop:staging', 'develop:main');
  return { dir, bare, seed, base };
}
// A shallow checkout of a ref at depth 1, as actions/checkout makes it.
function checkout(r, ref) {
  const work = fs.mkdtempSync(path.join(r.dir, 'work-'));
  git(work, 'init', '--quiet');
  git(work, 'remote', 'add', 'origin', `file://${r.bare}`);
  git(work, 'fetch', '--quiet', '--depth=1', 'origin', ref);
  git(work, 'checkout', '--quiet', 'FETCH_HEAD');
  return work;
}
// Runs a script in a checkout; returns its outputs (key=value lines of GITHUB_OUTPUT) and stdout.
function run(name, cwd, env) {
  const out = path.join(cwd, '.github-output');
  fs.writeFileSync(out, '');
  const result = spawnSync('bash', [script(name)], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, GITHUB_OUTPUT: out, ...env },
  });
  const outputs = Object.fromEntries(
    fs
      .readFileSync(out, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
  return { status: result.status, outputs, stdout: result.stdout + result.stderr };
}
// A push of develop: one commit with the files, pushed; returns the checkout of the new head and the commit before.
function pushed(files) {
  const r = repo();
  const after = commit(r.seed, files, 'change');
  git(r.seed, 'push', '--quiet', 'origin', 'develop');
  return { r, work: checkout(r, after), before: r.base, after };
}

test('ci-tooling-scope: a push that touches only src/ or docs/ skips the long tooling tests', () => {
  const { work, before } = pushed({ 'src/a.ts': 'export const a = 2;\n', 'docs/guide.md': '# new\n' });
  const { status, outputs } = run('ci-tooling-scope.sh', work, { EVENT_NAME: 'push', BEFORE: before });
  assert.equal(status, 0);
  assert.equal(outputs.run, 'false');
});

for (const file of ['.github/workflows/pr.yml', 'scripts/release-ancestry.sh', 'package.json', 'package-lock.json']) {
  test(`ci-tooling-scope: a push that touches ${file} runs the tooling tests`, () => {
    const { work, before } = pushed({ 'src/a.ts': 'export const a = 2;\n', [file]: 'x\n' });
    assert.equal(run('ci-tooling-scope.sh', work, { EVENT_NAME: 'push', BEFORE: before }).outputs.run, 'true');
  });
}

test('ci-tooling-scope: an unreadable change list runs the tooling tests (fail closed)', () => {
  const { work } = pushed({ 'src/a.ts': 'export const a = 2;\n' });
  for (const before of ['', ZERO, 'not-a-sha', 'f'.repeat(40)]) {
    assert.equal(run('ci-tooling-scope.sh', work, { EVENT_NAME: 'push', BEFORE: before }).outputs.run, 'true', before);
  }
  assert.equal(run('ci-tooling-scope.sh', work, { EVENT_NAME: 'schedule' }).outputs.run, 'true');
});

test('ci-tooling-scope: a dispatch compares with its base and runs without a readable base', () => {
  const r = repo();
  git(r.seed, 'checkout', '--quiet', '-b', 'feature');
  const src = commit(r.seed, { 'src/a.ts': 'export const a = 3;\n' }, 'src');
  git(r.seed, 'push', '--quiet', 'origin', 'feature');
  const work = checkout(r, src);
  assert.equal(run('ci-tooling-scope.sh', work, { EVENT_NAME: 'workflow_dispatch', BASE: 'develop' }).outputs.run, 'false');
  for (const base of ['', 'missing-branch', 'bad base;']) {
    assert.equal(run('ci-tooling-scope.sh', work, { EVENT_NAME: 'workflow_dispatch', BASE: base }).outputs.run, 'true', base);
  }
  const tool = commit(r.seed, { 'scripts/checks/x.mjs': '// x\n' }, 'tool');
  git(r.seed, 'push', '--quiet', 'origin', 'feature');
  assert.equal(
    run('ci-tooling-scope.sh', checkout(r, tool), { EVENT_NAME: 'workflow_dispatch', BASE: 'develop' }).outputs.run,
    'true',
  );
});

test('push-test-scope: a push runs the tests related to its src/ and functions/ files and the fs tests', () => {
  const { work, before } = pushed({ 'src/a.ts': 'export const a = 2;\n', 'functions/f.js': 'x\n', 'docs/guide.md': '# x\n' });
  const { status, outputs } = run('push-test-scope.sh', work, { EVENT_NAME: 'push', BEFORE: before });
  assert.equal(status, 0);
  assert.equal(outputs.mode, 'changed');
  assert.deepEqual(outputs.files.split(' ').sort(), ['functions/f.js', 'src/__tests__/reads.test.ts', 'src/a.ts']);
});

test('push-test-scope: a push without source files still runs the fs tests', () => {
  const { work, before } = pushed({ 'package.json': '{}\n' });
  const { outputs } = run('push-test-scope.sh', work, { EVENT_NAME: 'push', BEFORE: before });
  assert.equal(outputs.mode, 'changed');
  assert.equal(outputs.files, 'src/__tests__/reads.test.ts');
});

test('push-test-scope: a run by hand, an unreadable change list and an unsafe path run the whole suite', () => {
  const { work, before } = pushed({ 'src/a.ts': 'export const a = 2;\n' });
  assert.equal(run('push-test-scope.sh', work, { EVENT_NAME: 'workflow_dispatch', BEFORE: before }).outputs.mode, 'full');
  for (const value of ['', ZERO, 'f'.repeat(40)]) {
    assert.equal(run('push-test-scope.sh', work, { EVENT_NAME: 'push', BEFORE: value }).outputs.mode, 'full', value);
  }
  const unsafe = pushed({ 'src/a b.ts': 'x\n' });
  assert.equal(
    run('push-test-scope.sh', unsafe.work, { EVENT_NAME: 'push', BEFORE: unsafe.before }).outputs.mode,
    'full',
  );
});

test('push-test-scope: an fs list without a test fails the step', () => {
  const { work, before } = pushed({ 'src/a.ts': 'export const a = 2;\n', 'scripts/checks/jest-fs-tests.txt': '# none\n' });
  assert.notEqual(run('push-test-scope.sh', work, { EVENT_NAME: 'push', BEFORE: before }).status, 0);
});

// The release merge of staging into main: main gets a merge commit whose second parent is staging's head.
function release({ divergeTree = false, onStaging = true } = {}) {
  const r = repo();
  git(r.seed, 'checkout', '--quiet', '-b', 'staging', 'origin/staging');
  const staged = commit(r.seed, { 'src/a.ts': 'export const a = 5;\n' }, 'staged');
  if (onStaging) git(r.seed, 'push', '--quiet', 'origin', 'staging');
  git(r.seed, 'checkout', '--quiet', '-b', 'main', 'origin/main');
  git(r.seed, 'merge', '--quiet', '--no-ff', '-m', 'release', staged);
  if (divergeTree) {
    write(r.seed, 'src/extra.ts', 'x\n');
    git(r.seed, 'add', '-A');
    git(r.seed, 'commit', '--quiet', '--amend', '-m', 'release with more');
  }
  const head = git(r.seed, 'rev-parse', 'HEAD');
  git(r.seed, 'push', '--quiet', 'origin', 'main');
  const work = fs.mkdtempSync(path.join(r.dir, 'main-'));
  git(work, 'init', '--quiet');
  git(work, 'remote', 'add', 'origin', `file://${r.bare}`);
  git(work, 'fetch', '--quiet', '--depth=2', 'origin', head);
  git(work, 'checkout', '--quiet', 'FETCH_HEAD');
  return { r, work, staged };
}
// A stub of `gh api` that answers the count of successful check runs, or fails.
function api(dir, answer) {
  const stub = path.join(dir, 'gh-api');
  fs.writeFileSync(stub, answer === null ? '#!/bin/sh\nexit 1\n' : `#!/bin/sh\necho '${answer}'\n`, { mode: 0o755 });
  return stub;
}

test('main-tree-built: a release merge of a staging commit with a successful Build and test skips the builds', () => {
  const { r, work } = release();
  const { status, outputs } = run('main-tree-built.sh', work, { REPO: 'o/r', GH_API: api(r.dir, '1') });
  assert.equal(status, 0);
  assert.equal(outputs.built, 'true');
});

test('main-tree-built: without a successful Build and test, or when it cannot be read, main builds', () => {
  const { r, work } = release();
  assert.equal(run('main-tree-built.sh', work, { REPO: 'o/r', GH_API: api(r.dir, '0') }).outputs.built, 'false');
  assert.equal(run('main-tree-built.sh', work, { REPO: 'o/r', GH_API: api(r.dir, null) }).outputs.built, 'false');
  assert.equal(run('main-tree-built.sh', work, { REPO: 'o/r', GH_API: api(r.dir, 'oops') }).outputs.built, 'false');
});

test('main-tree-built: another tree than staging, a parent off staging or no merge builds', () => {
  const diverged = release({ divergeTree: true });
  assert.equal(
    run('main-tree-built.sh', diverged.work, { REPO: 'o/r', GH_API: api(diverged.r.dir, '1') }).outputs.built,
    'false',
  );
  const off = release({ onStaging: false });
  assert.equal(run('main-tree-built.sh', off.work, { REPO: 'o/r', GH_API: api(off.r.dir, '1') }).outputs.built, 'false');
  const { work, r } = pushed({ 'src/a.ts': 'export const a = 2;\n' });
  assert.equal(run('main-tree-built.sh', work, { REPO: 'o/r', GH_API: api(r.dir, '1') }).outputs.built, 'false');
});
