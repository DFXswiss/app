// The scripts of the Default CI budget (CONTRIBUTING.md, "Default CI budget"), run in bash on real git histories (a
// bare origin with staging and main) and with stubs of `gh api` and `npx`:
// - scripts/checks/light-mode.sh: the Hub's dispatch (with base) is light, only a dispatch without base is full, a
//   push of main is never full: evidence=true with evidence, else evidence=missing (the job then fails);
// - scripts/checks/release-evidence.sh: evidence for a successful `PR CI full` run on HEAD, or for a release merge
//   whose tree equals its second parent on staging that has a passing release gate (newest status by GitHub Actions)
//   or a successful `PR CI full` run; every other case, an error included, none;
// - scripts/checks/last-tested.sh: the newest earlier commit of develop whose Build and test passed, else none;
// - scripts/checks/type-check.sh: a type error outside test files fails, one in a test file does not (as in the app
//   build), a failure of tsc without a file error fails, and so does a tsc that did not finish (a signal, a heap
//   abort, an uncaught exception);
// - the step "Check the lists of the release gate" of pr.yml, with the real check.js of both lists: due rows a change did
//   not bring pass, on develop and on a pull request, and what it brings itself fails.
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
// gate is null); for the PR CI full runs of a commit it prints 1 when that commit is in `full`, else 0 (or fails when
// full is null).
function api(gate, full = []) {
  const stub = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gh-')), 'gh-api');
  const runs =
    full === null
      ? '    exit 1 ;;'
      : `    for sha in ${full.join(' ')}; do case "$1" in *head_sha=$sha*) echo 1; exit 0 ;; esac; done\n    echo 0 ;;`;
  const statuses = gate === null ? '    exit 1 ;;' : `    echo '${gate}' ;;`;
  fs.writeFileSync(
    stub,
    `#!/bin/sh\ncase "$1" in\n  */statuses*)\n${statuses}\n  */runs*)\n${runs}\n  *)\n    exit 1 ;;\nesac\n`,
    {
      mode: 0o755,
    },
  );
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
const evidence = (work, gate, full) =>
  run('release-evidence.sh', work.cwd, { REPO: 'o/r', GH_API: api(gate, full) }).outputs;

test('release-evidence: a release merge of a staging commit whose release gate passed is evidence', () => {
  assert.equal(evidence(release(), 'success').evidence, 'true');
});

test('release-evidence: a successful PR CI full run on the staging parent or on HEAD itself is evidence', () => {
  const work = release();
  assert.equal(evidence(work, 'pending', [work.staged]).evidence, 'true');
  assert.equal(evidence(work, null, [work.head]).evidence, 'true');
  // The first release, or a push of main that is no release merge: a full run by hand on that commit proves it.
  const direct = release({ merge: false });
  assert.equal(evidence(direct, 'success', [direct.head]).evidence, 'true');
});

test('release-evidence: another gate state, a foreign or missing status, or an unreadable API is no evidence', () => {
  const work = release();
  for (const gate of ['pending', 'failure', 'error', 'foreign', 'none', '', null]) {
    assert.equal(evidence(work, gate).evidence, 'false', String(gate));
    assert.equal(evidence(work, gate, null).evidence, 'false', String(gate));
  }
});

test('release-evidence: another tree, a parent off staging or no merge is no evidence without a full run on HEAD', () => {
  const diverged = release({ divergeTree: true });
  assert.equal(evidence(diverged, 'success', [diverged.staged]).evidence, 'false');
  const off = release({ onStaging: false });
  assert.equal(evidence(off, 'success', [off.staged]).evidence, 'false');
  assert.equal(evidence(release({ merge: false }), 'success').evidence, 'false');
  assert.equal(evidence(release(), 'success', []).evidence, 'true');
  const work = release();
  assert.equal(
    run('release-evidence.sh', work.cwd, { REPO: 'bad repo', GH_API: api('success') }).outputs.evidence,
    'false',
  );
});

test('light-mode: the Hub dispatch is light, only a dispatch without base is full', () => {
  const work = release();
  const mode = (env) => run('light-mode.sh', work.cwd, env).outputs;
  assert.deepEqual(mode({ EVENT_NAME: 'workflow_dispatch', BASE: 'develop' }), { full: 'false', evidence: 'false' });
  assert.deepEqual(mode({ EVENT_NAME: 'workflow_dispatch', BASE: '' }), { full: 'true', evidence: 'false' });
  // A push of develop is light as well; any other push but one of main proves nothing.
  assert.deepEqual(mode({ EVENT_NAME: 'push', REF: 'refs/heads/develop' }), { full: 'false', evidence: 'false' });
  assert.deepEqual(mode({ EVENT_NAME: 'push', REF: 'refs/heads/staging' }), { full: 'false', evidence: 'missing' });
  assert.deepEqual(mode({ EVENT_NAME: 'schedule' }), { full: 'false', evidence: 'missing' });
});

test('light-mode: a push of main is never full; without evidence it is missing', () => {
  const work = release();
  const push = (gate, full) =>
    run('light-mode.sh', work.cwd, { EVENT_NAME: 'push', REF: 'refs/heads/main', REPO: 'o/r', GH_API: api(gate, full) })
      .outputs;
  assert.deepEqual(push('success'), { full: 'false', evidence: 'true' });
  assert.deepEqual(push('pending', [work.head]), { full: 'false', evidence: 'true' });
  assert.deepEqual(push('pending'), { full: 'false', evidence: 'missing' });
  assert.deepEqual(push(null, null), { full: 'false', evidence: 'missing' });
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

// The step of pr.yml that judges both lists, as its text and as the script it runs.
const prCi = fs.readFileSync(new URL('.github/workflows/pr.yml', root), 'utf8');
const listsStep = /\n {6}- name: Check the lists of the release gate\n(?: {8}.*\n)+/.exec(prCi)[0];
const listsScript = listsStep.split('\n        run: |\n')[1].replace(/^ {10}/gm, '');

const LONG_AGO = '2020-01-01T00:00:00';
const TEST_RUNS = 'docs/test-results.csv';
const PAGES = 'docs/response-times.csv';
const testRuns = (...rows) => `test,last_run,duration_seconds,cpu_cores,result,ignored_until\n${rows.join('\n')}\n`;
const pages = (...rows) => `endpoint,duration_ms,measured_at,ignored_until\n${rows.join('\n')}\n`;
const definition = (...names) => JSON.stringify({ runs: names.map((name) => ({ name })) });
const router = (...paths) =>
  `export const Routes = [${paths.map((page) => `{ path: '${page}', element: <A /> }`).join(', ')}];\n`;
// Both lists hold a row that is due for the release: an old one and one without any result.
const DUE = {
  'scripts/test-runs/runs.json': definition('old', 'never'),
  'src/App.tsx': router('/old', '/never'),
  [TEST_RUNS]: testRuns(`old,${LONG_AGO}Z,1.000,4,pass,`, 'never,0,0,0,,'),
  [PAGES]: pages(`/old,45.0,${LONG_AGO}.000Z,`, '/never,0,0,'),
};

// Runs the step for a change of these commits, each the files it writes, on a develop with the rows of DUE: `on` is a
// push to develop that merged them, or their pull request. The checkout has depth 2, as in the lint job; a run with a
// base has fetched the whole history by then.
function judgeLists(on, ...changes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-lists-'));
  const bare = path.join(dir, 'origin.git');
  const seed = path.join(dir, 'seed');
  git(dir, 'init', '--quiet', '--bare', bare);
  git(dir, 'init', '--quiet', '-b', 'develop', seed);
  git(seed, 'config', 'user.email', 'test@example.invalid');
  git(seed, 'config', 'user.name', 'test');
  for (const folder of ['scripts/test-runs', 'scripts/response-times'])
    fs.cpSync(new URL(folder, root).pathname, path.join(seed, folder), { recursive: true });
  commit(seed, { ...DUE, 'src/a.ts': 'export const a = 1;\n' }, 'base');
  git(seed, 'checkout', '--quiet', '-b', 'change');
  changes.forEach((files, index) => commit(seed, files, `change ${index + 1}`));
  git(seed, 'checkout', '--quiet', 'develop');
  // Another pull request merged since the fork.
  commit(seed, { 'src/b.ts': 'export const b = 1;\n' }, 'other');
  if (on !== 'pull request') git(seed, 'merge', '--quiet', '--no-ff', '-m', 'merge', 'change');
  git(seed, 'remote', 'add', 'origin', bare);
  git(seed, 'push', '--quiet', 'origin', 'develop', 'change');

  const work = path.join(dir, 'work');
  const branch = on === 'pull request' ? 'change' : 'develop';
  git(dir, 'clone', '--quiet', '--depth=2', '--branch', branch, `file://${bare}`, work);
  const base = on === 'push' ? '' : 'develop';
  if (base) git(work, 'fetch', '--quiet', '--unshallow', 'origin', '+refs/heads/develop:refs/remotes/origin/develop');
  // As GitHub runs a step without `shell`.
  const { status, stdout, stderr } = spawnSync('bash', ['-e', '-c', listsScript], {
    cwd: work,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_PATH: new URL('node_modules', root).pathname,
      BASE: base,
      REF: `refs/heads/${branch}`,
    },
  });
  fs.rmSync(dir, { recursive: true });
  return { status, text: stdout + stderr };
}
const CODE = { 'src/a.ts': 'export const a = 2;\n' };
const EVENTS = ['push', 'dispatch on develop', 'pull request'];

test('lists: the step runs on a pull request into develop and on develop, and is told which of the two it is', () => {
  assert.match(
    listsStep,
    /\n {8}if: inputs\.base == 'develop' \|\| github\.event_name == 'push' && github\.ref == 'refs\/heads\/develop'\n/,
  );
  assert.match(listsStep, /\n {10}BASE: \$\{\{ inputs\.base \}\}\n {10}REF: \$\{\{ github\.ref \}\}\n/);
  assert.doesNotMatch(listsStep, /continue-on-error/);
});

test('lists: rows that are due already hold neither develop nor a pull request, and are named', () => {
  for (const on of EVENTS) {
    const { status, text } = judgeLists(on, CODE);
    assert.equal(status, 0, `${on}: ${text}`);
    assert.match(text, /^2 test runs: 1 never run, 1 older than 72 h, 0 ignored$/m);
    assert.match(text, /^2 pages: 1 not measured, 1 older than 72 h; /m);
    assert.equal(text.match(/^Nothing of this comes from this change/gm).length, 2);
  }
});

test('lists: a change that leaves its own row out or breaks one is red, on develop and on its pull request', () => {
  for (const [what, files, brought] of [
    ['a new test run', { 'scripts/test-runs/runs.json': definition('old', 'never', 'new') }, '- new: missing'],
    ['a new page', { 'src/App.tsx': router('/old', '/never', '/new') }, '- /new: missing'],
    ['a removed row of a run', { [TEST_RUNS]: testRuns('never,0,0,0,,') }, '- old: missing'],
    ['a removed row of a page', { [PAGES]: pages('/never,0,0,') }, '- /old: missing'],
  ]) {
    for (const on of EVENTS) {
      // Not in the last commit of the change: all of it counts.
      const { status, text } = judgeLists(on, files, CODE);
      assert.equal(status, 1, `${what}, ${on}: ${text}`);
      assert.ok(text.includes(`## Brought by this change\n\n${brought}\n`), `${what}, ${on}: ${text}`);
    }
  }
});
