// The scripts of the Default CI budget (CONTRIBUTING.md, "Default CI budget"), run in bash on real git histories (a
// bare origin with staging and main) and with stubs of `gh api` and `npx`:
// - scripts/checks/light-mode.sh: the Hub's dispatch (with base) and a push of develop are tested, a push of main only
//   with evidence; anything else, a dispatch without base included, is evidence=missing (the job then fails);
// - scripts/checks/release-evidence.sh: evidence for a release merge whose tree equals its second parent on staging that
//   has a passing release gate (newest status by GitHub Actions); every other case, an error included, none, also when
//   the commit has a run of PR CI by hand;
// - scripts/checks/last-tested.sh: the newest earlier commit of develop whose Build and test passed, else none;
// - scripts/checks/type-check.sh: a type error outside test files fails, one in a test file does not (as in the app
//   build), a failure of tsc without a file error fails, and so does a tsc that did not finish (a signal, a heap
//   abort, an uncaught exception).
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

// A stub of `gh api`: for the statuses of a commit it prints `gate` (the newest state of `release gate`, or fails when
// gate is null). Every other question answers 1, as a passed run would: the scripts must not take it for evidence.
function api(gate) {
  const stub = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gh-')), 'gh-api');
  const statuses = gate === null ? '    exit 1 ;;' : `    echo '${gate}' ;;`;
  fs.writeFileSync(stub, `#!/bin/sh\ncase "$1" in\n  */statuses*)\n${statuses}\n  *)\n    echo 1 ;;\nesac\n`, {
    mode: 0o755,
  });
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
  return { cwd: work, head, staged };
}
const evidence = (work, gate) => run('release-evidence.sh', work.cwd, { REPO: 'o/r', GH_API: api(gate) }).outputs;

test('release-evidence: a release merge of a staging commit whose release gate passed is evidence', () => {
  assert.equal(evidence(release(), 'success').evidence, 'true');
});

test('release-evidence: another gate state, a foreign or missing status, or an unreadable API is no evidence', () => {
  const work = release();
  for (const gate of ['pending', 'failure', 'error', 'foreign', 'none', '', null]) {
    assert.equal(evidence(work, gate).evidence, 'false', String(gate));
  }
});

test('release-evidence: another tree, a parent off staging or no merge is no evidence', () => {
  assert.equal(evidence(release({ divergeTree: true }), 'success').evidence, 'false');
  assert.equal(evidence(release({ onStaging: false }), 'success').evidence, 'false');
  assert.equal(evidence(release({ merge: false }), 'success').evidence, 'false');
  const work = release();
  assert.equal(
    run('release-evidence.sh', work.cwd, { REPO: 'bad repo', GH_API: api('success') }).outputs.evidence,
    'false',
  );
});

test('light-mode: the Hub dispatch and a push of develop are tested; a dispatch without base is no full run', () => {
  const work = release();
  const mode = (env) => run('light-mode.sh', work.cwd, env).outputs;
  assert.deepEqual(mode({ EVENT_NAME: 'workflow_dispatch', BASE: 'develop' }), { evidence: 'false' });
  assert.deepEqual(mode({ EVENT_NAME: 'workflow_dispatch', BASE: '' }), { evidence: 'missing' });
  // Any other push but one of main proves nothing.
  assert.deepEqual(mode({ EVENT_NAME: 'push', REF: 'refs/heads/develop' }), { evidence: 'false' });
  assert.deepEqual(mode({ EVENT_NAME: 'push', REF: 'refs/heads/staging' }), { evidence: 'missing' });
  assert.deepEqual(mode({ EVENT_NAME: 'schedule' }), { evidence: 'missing' });
});

test('light-mode: a push of main needs evidence; without it the message names the release gate, no run', () => {
  const work = release();
  const push = (gate) =>
    run('light-mode.sh', work.cwd, { EVENT_NAME: 'push', REF: 'refs/heads/main', REPO: 'o/r', GH_API: api(gate) });
  assert.deepEqual(push('success').outputs, { evidence: 'true' });
  assert.deepEqual(push('pending').outputs, { evidence: 'missing' });
  assert.deepEqual(push(null).outputs, { evidence: 'missing' });
  assert.match(push('pending').text, /merge the next release pull request into main with a green release gate/);
  assert.doesNotMatch(push('pending').text, /gh workflow run/);
});

// The commit last-tested.sh finds on develop with `count` commits, whose stub of `gh api` answers what `passed` names for
// each (1, 2, ... from the oldest): a number of passed checks, or null for a call that fails.
function lastTested(count, passed, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'last-tested-'));
  git(dir, 'init', '--quiet', '-b', 'develop');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'user.name', 'test');
  const commits = Array.from({ length: count }, (_, i) => commit(dir, { 'a.txt': `${i}\n` }, `commit ${i + 1}`));
  const answers = commits.map((sha, i) => {
    const answer = passed[i + 1] === undefined ? 0 : passed[i + 1];
    return `  */commits/${sha}/check-runs*) ${answer === null ? 'exit 1' : `echo '${answer}'`} ;;\n`;
  });
  const stub = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gh-')), 'gh-api');
  fs.writeFileSync(stub, `#!/bin/sh\ncase "$1" in\n${answers.join('')}  *) exit 1 ;;\nesac\n`, { mode: 0o755 });
  const { status, outputs } = run('last-tested.sh', dir, { REPO: 'o/r', GH_API: stub, ...env });
  assert.equal(status, 0);
  return outputs.since === '' ? '' : commits.indexOf(outputs.since) + 1;
}

test('last-tested: the newest earlier commit that passed, past the ones that were cancelled or red', () => {
  assert.equal(lastTested(4, { 3: 1 }), 3);
  assert.equal(lastTested(5, { 1: 1, 2: 2 }), 2);
  // The pushed commit itself is never its own base.
  assert.equal(lastTested(3, { 2: 1, 3: 1 }), 2);
});

test('last-tested: no passed commit in reach or an API that cannot be read runs the whole suite', () => {
  assert.equal(lastTested(1, { 1: 1 }), '');
  assert.equal(lastTested(3, {}), '');
  assert.equal(lastTested(22, { 2: 1 }), 2);
  assert.equal(lastTested(22, { 1: 1 }), '');
  assert.equal(lastTested(3, { 1: 1, 2: null }), '');
  assert.equal(lastTested(3, { 1: 1, 2: 'none' }), '');
  assert.equal(lastTested(3, { 2: 1 }, { REPO: 'bad repo' }), '');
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
  // An error without a file among the test-file errors still fails (tsc exits 2 for the test files anyway).
  assert.equal(typeCheck(`${inTests}\nerror TS2688: Cannot find type definition file for 'node'.\n`, 2), 1);
});

test('type-check: a tsc that did not finish fails, also after errors only in test files', () => {
  const inTests = "src/util/__tests__/x.test.ts(1,1): error TS2304: Cannot find name 'expect'.\n";
  for (const code of [137, 139, 134, 3]) {
    assert.equal(typeCheck(inTests, code), 1, String(code));
    assert.equal(typeCheck('', code), 1, String(code));
  }
  const heap = 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n';
  assert.equal(typeCheck(`${inTests}${heap}`, 134), 1);
  const uncaught =
    'Error: Debug Failure.\n    at Object.f (/x/node_modules/typescript/lib/_tsc.js:1:2)\n\nNode.js v24.0.0\n';
  assert.equal(typeCheck(`${inTests}${uncaught}`, 1), 1);
  assert.equal(typeCheck(`${inTests}${uncaught}`, 2), 1);
});
