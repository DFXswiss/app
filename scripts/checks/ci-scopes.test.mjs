// The scripts of the Default CI budget (CONTRIBUTING.md, "Default CI budget"), run in bash on real git histories (a
// bare origin with develop, staging and main) and with stubs of `gh api` and `npx`:
// - scripts/checks/light-mode.sh: the Hub's dispatch (with base) is light, a dispatch without base and every other
//   event full; a push of main is light only with release evidence;
// - scripts/checks/release-evidence.sh: evidence only for a release merge whose tree equals its second parent on
//   staging, whose newest `release gate` status by GitHub Actions is success; every other case, an error included, none;
// - scripts/checks/type-check.sh: a type error outside test files fails, one in a test file does not (as in the app
//   build), and a failure of tsc without a file error fails.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const script = (name) => new URL(`scripts/checks/${name}`, root).pathname;

const git = (cwd, ...args) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
};
const commit = (dir, files, message) => {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
};

// Runs a script; returns its exit status, its outputs (key=value lines of GITHUB_OUTPUT) and its text.
function run(name, cwd, env) {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ci-out-')), 'output');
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
  return { status: result.status, outputs, text: result.stdout + result.stderr };
}

// A stub of `gh api` that prints `answer` (the result of its --jq filter), or fails when answer is null.
function api(answer) {
  const stub = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gh-')), 'gh-api');
  fs.writeFileSync(stub, answer === null ? '#!/bin/sh\nexit 1\n' : `#!/bin/sh\necho '${answer}'\n`, { mode: 0o755 });
  return stub;
}

// A release of staging into main as a checkout of main at depth 2, as the lint job makes it.
function release({ divergeTree = false, onStaging = true, merge = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-release-'));
  const bare = path.join(dir, 'origin.git');
  const seed = path.join(dir, 'seed');
  git(dir, 'init', '--quiet', '--bare', bare);
  git(dir, 'init', '--quiet', '-b', 'main', seed);
  git(seed, 'config', 'user.email', 'test@example.invalid');
  git(seed, 'config', 'user.name', 'test');
  commit(seed, { 'src/a.ts': 'export const a = 1;\n' }, 'base');
  git(seed, 'remote', 'add', 'origin', bare);
  git(seed, 'push', '--quiet', 'origin', 'main', 'main:staging');
  git(seed, 'checkout', '--quiet', '-b', 'staging');
  const staged = commit(seed, { 'src/a.ts': 'export const a = 5;\n' }, 'staged');
  if (onStaging) git(seed, 'push', '--quiet', 'origin', 'staging');
  git(seed, 'checkout', '--quiet', 'main');
  if (merge) git(seed, 'merge', '--quiet', '--no-ff', '-m', 'release', staged);
  else commit(seed, { 'src/a.ts': 'export const a = 5;\n' }, 'direct');
  if (divergeTree) {
    fs.writeFileSync(path.join(seed, 'src/extra.ts'), 'x\n');
    git(seed, 'add', '-A');
    git(seed, 'commit', '--quiet', '--amend', '-m', 'release with more');
  }
  const head = git(seed, 'rev-parse', 'HEAD');
  git(seed, 'push', '--quiet', 'origin', 'main');
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  git(work, 'init', '--quiet');
  git(work, 'remote', 'add', 'origin', `file://${bare}`);
  git(work, 'fetch', '--quiet', '--depth=2', 'origin', head);
  git(work, 'checkout', '--quiet', 'FETCH_HEAD');
  return work;
}
const evidence = (work, answer) => run('release-evidence.sh', work, { REPO: 'o/r', GH_API: api(answer) }).outputs;

test('release-evidence: a release merge of a staging commit whose release gate passed is evidence', () => {
  assert.equal(evidence(release(), 'success').evidence, 'true');
});

test('release-evidence: another state, a foreign or missing status, or an unreadable API is no evidence', () => {
  const work = release();
  for (const answer of ['pending', 'failure', 'error', 'foreign', 'none', '', null]) {
    assert.equal(evidence(work, answer).evidence, 'false', String(answer));
  }
});

test('release-evidence: another tree, a parent off staging or no merge is no evidence', () => {
  assert.equal(evidence(release({ divergeTree: true }), 'success').evidence, 'false');
  assert.equal(evidence(release({ onStaging: false }), 'success').evidence, 'false');
  assert.equal(evidence(release({ merge: false }), 'success').evidence, 'false');
});

test('light-mode: the Hub dispatch is light, a dispatch without base and other events are full', () => {
  const work = release();
  const mode = (env) => run('light-mode.sh', work, env).outputs;
  assert.deepEqual(mode({ EVENT_NAME: 'workflow_dispatch', BASE: 'develop' }), { full: 'false', evidence: 'false' });
  assert.deepEqual(mode({ EVENT_NAME: 'workflow_dispatch', BASE: '' }), { full: 'true', evidence: 'false' });
  assert.deepEqual(mode({ EVENT_NAME: 'push', REF: 'refs/heads/develop' }), { full: 'true', evidence: 'false' });
  assert.deepEqual(mode({ EVENT_NAME: 'schedule' }), { full: 'true', evidence: 'false' });
});

test('light-mode: a push of main is light only with release evidence', () => {
  const work = release();
  const push = (answer) =>
    run('light-mode.sh', work, { EVENT_NAME: 'push', REF: 'refs/heads/main', REPO: 'o/r', GH_API: api(answer) })
      .outputs;
  assert.deepEqual(push('success'), { full: 'false', evidence: 'true' });
  assert.deepEqual(push('pending'), { full: 'true', evidence: 'false' });
  assert.deepEqual(push(null), { full: 'true', evidence: 'false' });
});

// A stub of `npx` for type-check.sh that prints the given tsc output and exits with the given code.
function typeCheck(output, code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'npx-'));
  fs.writeFileSync(path.join(dir, 'tsc.out'), output);
  fs.writeFileSync(path.join(dir, 'npx'), `#!/bin/sh\ncat '${dir}/tsc.out'\nexit ${code}\n`, { mode: 0o755 });
  return run('type-check.sh', dir, { PATH: `${dir}:${process.env.PATH}` }).status;
}

test('type-check: errors only in test files pass, any other error or a failure without a file error fails', () => {
  assert.equal(typeCheck('', 0), 0);
  const inTests = [
    "src/util/__tests__/x.test.ts(1,1): error TS2304: Cannot find name 'expect'.",
    "src/a.spec.tsx(2,3): error TS2708: Cannot use namespace 'jest' as a value.",
    "src/setupTests.ts(4,1): error TS2304: Cannot find name 'jest'.",
  ].join('\n');
  assert.equal(typeCheck(`${inTests}\n`, 2), 0);
  assert.equal(typeCheck(`${inTests}\nsrc/app.tsx(9,9): error TS2322: Type 'string' is not assignable.\n`, 2), 1);
  assert.equal(typeCheck("src/testing/helper.ts(1,1): error TS2322: Type 'x' is not assignable.\n", 2), 1);
  assert.equal(typeCheck('error TS5058: The specified path does not exist.\n', 1), 1);
});
