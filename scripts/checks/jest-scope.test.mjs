// The test scope of the unit tests of PR CI (.github/workflows/pr.yml, step "Determine test scope") fails closed
// (https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#test-and-review-protocol, stage 1): a feature pull request runs every
// light Jest test its change touches. Jest `--findRelatedTests` covers the changed files under src/ and functions/;
// every other changed path runs the whole suite, unless it is one of the paths no Jest test reads (Markdown files at
// the root, docs/, e2e/, e2e-stack/). An empty change list, an infrastructure change, a deleted or renamed source file
// and an unsafe path name run the whole suite as well.
//
// The step's own script (scripts/checks/jest-scope.sh, called by every part of the unit tests) runs here in bash on real
// git histories (a bare origin with develop and main, and a feature branch with the change), so the tests prove what the
// workflow runs. MUTATIONS removes each rule from that script in turn and checks that a case below fails, so no rule can
// go without a test noticing.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';

const root = new URL('../../', import.meta.url);
const PR_YML = fs.readFileSync(new URL('.github/workflows/pr.yml', root), 'utf8');

const SCOPE_SCRIPT = fs.readFileSync(new URL('scripts/checks/jest-scope.sh', root), 'utf8');
export const scopeScript = () => SCOPE_SCRIPT;

test('every job of PR CI that runs Jest takes its scope from the script', () => {
  const jobs = Object.entries(parse(PR_YML).jobs).filter(([, { steps }]) =>
    steps.some(({ name, run }) => name === 'Run tests' || /jest-part\.mjs \d|\bnpm (?:test|t)\b/.test(String(run))),
  );
  assert.ok(jobs.length > 0, 'PR CI runs Jest');
  for (const [id, { steps }] of jobs) {
    assert.deepEqual(
      steps.find((step) => step.id === 'scope'),
      {
        name: 'Determine test scope',
        id: 'scope',
        env: {
          EVENT_NAME: '${{ github.event_name }}',
          BASE: '${{ github.base_ref || inputs.base }}',
          SINCE: '${{ steps.since.outputs.since }}',
        },
        run: 'bash scripts/checks/jest-scope.sh',
      },
      id,
    );
    const jest = steps.find((step) => step.name === 'Run tests');
    assert.deepEqual(Object.keys(jest), ['name', 'env', 'run'], `${id}: the tests run without a condition`);
    assert.deepEqual(
      jest.env,
      {
        CI: 'true',
        MODE: "${{ steps.mode.outputs.evidence != 'false' && 'none' || steps.scope.outputs.mode }}",
        FILES: '${{ steps.scope.outputs.files }}',
      },
      id,
    );
  }
});

// The paths no Jest test reads, as the scope step maps them. A file under src/ or functions/ that reads one of them
// (fs, a path join or __dirname) would make a change there invisible to the scope, so it fails the scan below.
export const NO_JEST_PATHS = ['docs/', 'e2e/', 'e2e-stack/', 'Markdown files at the root'];

// The files of the base branch every case starts from.
const BASE_FILES = {
  'src/a.ts': 'export const a = 1;\n',
  'src/b.ts': 'export const b = 2;\n',
  'src/__mocks__/m.ts': 'export default {};\n',
  'src/setupTests.ts': '// setup\n',
  'functions/f.ts': 'export const f = 3;\n',
  'public/_headers': '/*\n  X-Frame-Options: DENY\n',
  'public/index.html': '<html></html>\n',
  'README.md': '# app\n',
  'CONTRIBUTING.md': '# Contributing\n',
  'docs/guide.md': '# guide\n',
  'docs/image.png': 'png\n',
  'e2e/buy.spec.ts': '// e2e\n',
  'e2e-stack/specs/auth.spec.ts': '// e2e-stack\n',
  'e2e-stack/README.md': '# harness\n',
  'scripts/README.md': '# scripts\n',
  'scripts/build.sh': '#!/bin/sh\n',
  'scripts/checks/x.mjs': '// check\n',
  'tsconfig.json': '{}\n',
  'package.json': '{}\n',
  '.github/workflows/dev.yml': 'name: DEV CI/CD\n',
  '.github/workflows/pr.yml': 'name: PR CI\n',
  'src/__tests__/reads.test.ts': '// reads a file through fs\n',
  'scripts/checks/jest-fs-tests.txt': '# the tests that read files through fs\n\nsrc/__tests__/reads.test.ts\n',
};
// The tests of the fs list of BASE_FILES: every reduced run adds them.
const FS_TESTS = 'src/__tests__/reads.test.ts';

const git = (cwd, ...args) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout;
};
const write = (dir, file, content) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), content);
};

const templates = new Map();
// A bare origin with develop and main holding the base files (BASE_FILES unless a case names others), made once each.
function origin(baseFiles = BASE_FILES) {
  if (templates.has(baseFiles)) return templates.get(baseFiles);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jest-scope-'));
  const bare = path.join(dir, 'origin.git');
  const seed = path.join(dir, 'seed');
  git(dir, 'init', '--quiet', '--bare', bare);
  git(dir, 'init', '--quiet', '-b', 'develop', seed);
  git(seed, 'config', 'user.email', 'test@example.invalid');
  git(seed, 'config', 'user.name', 'test');
  for (const [file, content] of Object.entries(baseFiles)) write(seed, file, content);
  git(seed, 'add', '-A');
  git(seed, 'commit', '--quiet', '-m', 'base');
  git(seed, 'remote', 'add', 'origin', bare);
  git(seed, 'push', '--quiet', 'origin', 'develop', 'develop:main');
  templates.set(baseFiles, bare);
  return bare;
}

// Runs the scope script for a feature branch made by `change(dir)` and returns { status, mode, files, out }.
export function runScope({
  change = () => {},
  event = 'pull_request',
  base = 'develop',
  baseFiles = BASE_FILES,
  isTestedBefore = false,
  script = scopeScript(),
}) {
  const bare = origin(baseFiles);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jest-scope-case-'));
  const work = path.join(dir, 'work');
  git(dir, 'clone', '--quiet', '-b', 'develop', bare, work);
  git(work, 'config', 'user.email', 'test@example.invalid');
  git(work, 'config', 'user.name', 'test');
  git(work, 'checkout', '--quiet', '-b', 'feature');
  change(work);
  git(work, 'add', '-A');
  git(work, 'commit', '--quiet', '--allow-empty', '-m', 'change');
  const output = path.join(dir, 'output');
  fs.writeFileSync(output, '');
  // The last tested commit of a push of develop (last-tested.sh): the one before the change.
  const since = isTestedBefore ? git(work, 'rev-parse', 'HEAD~1').trim() : '';
  const result = spawnSync('bash', ['-c', script], {
    cwd: work,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: dir, EVENT_NAME: event, BASE: base, SINCE: since, GITHUB_OUTPUT: output },
  });
  const values = Object.fromEntries(
    fs
      .readFileSync(output, 'utf8')
      .split('\n')
      .filter((line) => line.includes('='))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
  fs.rmSync(dir, { recursive: true, force: true });
  return { status: result.status, mode: values.mode, files: values.files, out: result.stdout + result.stderr };
}

const edit =
  (file, content = 'changed\n') =>
  (dir) =>
    write(dir, file, content);
const remove = (file) => (dir) => fs.rmSync(path.join(dir, file));
const both =
  (...changes) =>
  (dir) =>
    changes.forEach((change) => change(dir));
const rename = (from, to) => (dir) => {
  fs.mkdirSync(path.dirname(path.join(dir, to)), { recursive: true });
  git(dir, 'mv', from, to);
};

// Each case: the change, the event and base, and the mode (and files) the scope must choose.
export const CASES = [
  {
    name: 'a change under src/ runs its related tests and the tests that read files through fs',
    change: edit('src/a.ts'),
    mode: 'changed',
    files: `src/a.ts ${FS_TESTS}`,
  },
  {
    name: 'changes under src/ and functions/ run their related tests',
    change: both(edit('src/a.ts'), edit('functions/f.ts')),
    mode: 'changed',
    files: `functions/f.ts src/a.ts ${FS_TESTS}`,
  },
  {
    name: 'a source change with Markdown, docs and e2e changes runs the related tests of the source',
    change: both(edit('src/b.ts'), edit('README.md'), edit('docs/guide.md'), edit('e2e/buy.spec.ts')),
    mode: 'changed',
    files: `src/b.ts ${FS_TESTS}`,
  },
  {
    name: 'a reduced run takes every test of the fs list',
    change: edit('src/a.ts'),
    baseFiles: {
      ...BASE_FILES,
      'scripts/checks/jest-fs-tests.txt': '# list\nsrc/__tests__/one.test.ts\n# between\nsrc/x/two.test.tsx\n',
    },
    mode: 'changed',
    files: 'src/a.ts src/__tests__/one.test.ts src/x/two.test.tsx',
  },
  {
    name: 'a missing fs list fails the step',
    change: edit('src/a.ts'),
    baseFiles: Object.fromEntries(Object.entries(BASE_FILES).filter(([file]) => !file.endsWith('jest-fs-tests.txt'))),
    fails: true,
  },
  {
    name: 'an fs list without a test fails the step',
    change: edit('src/a.ts'),
    baseFiles: { ...BASE_FILES, 'scripts/checks/jest-fs-tests.txt': '# only a comment\n\n' },
    fails: true,
  },
  {
    name: 'an fs list with an unsafe path fails the step',
    change: edit('src/a.ts'),
    baseFiles: { ...BASE_FILES, 'scripts/checks/jest-fs-tests.txt': 'src/__tests__/a.test.ts;rm -rf /\n' },
    fails: true,
  },
  {
    name: 'an fs list with a path outside src/ fails the step',
    change: edit('src/a.ts'),
    baseFiles: { ...BASE_FILES, 'scripts/checks/jest-fs-tests.txt': 'scripts/checks/x.mjs\n' },
    fails: true,
  },
  {
    name: 'a change of the fs list itself runs the whole suite',
    change: edit('scripts/checks/jest-fs-tests.txt', 'src/__tests__/reads.test.ts\n'),
    mode: 'full',
  },
  {
    name: 'tsconfig.json alone runs the whole suite (no longer mode none)',
    change: edit('tsconfig.json'),
    mode: 'full',
  },
  {
    name: 'tsconfig.json with a source change runs the whole suite',
    change: both(edit('src/a.ts'), edit('tsconfig.json')),
    mode: 'full',
  },
  {
    name: 'a file under public/ (read by Jest tests) runs the whole suite',
    change: edit('public/_headers'),
    mode: 'full',
  },
  { name: 'a new file at an unmapped path runs the whole suite', change: edit('new-config.js'), mode: 'full' },
  { name: 'a script under scripts/ runs the whole suite', change: edit('scripts/checks/x.mjs'), mode: 'full' },
  {
    name: 'a Markdown file outside the root and docs/ runs the whole suite',
    change: edit('scripts/README.md'),
    mode: 'full',
  },
  { name: 'a workflow runs the whole suite', change: edit('.github/workflows/dev.yml'), mode: 'full' },
  { name: 'pr.yml runs the whole suite', change: edit('.github/workflows/pr.yml'), mode: 'full' },
  { name: 'package.json runs the whole suite', change: edit('package.json'), mode: 'full' },
  { name: 'a build script runs the whole suite', change: edit('scripts/build.sh'), mode: 'full' },
  { name: 'src/setupTests.ts runs the whole suite', change: edit('src/setupTests.ts'), mode: 'full' },
  {
    name: 'a shared Jest mock under src/__mocks__/ runs the whole suite',
    change: edit('src/__mocks__/m.ts'),
    mode: 'full',
  },
  { name: 'a deleted source file runs the whole suite', change: remove('src/b.ts'), mode: 'full' },
  { name: 'a renamed source file runs the whole suite', change: rename('src/b.ts', 'src/c.ts'), mode: 'full' },
  {
    name: 'a file renamed from an unmapped path into docs/ runs the whole suite',
    change: rename('public/index.html', 'docs/index.html'),
    mode: 'full',
  },
  { name: 'a deleted file at an unmapped path runs the whole suite', change: remove('public/_headers'), mode: 'full' },
  { name: 'an unsafe path name runs the whole suite', change: edit('src/a b.ts'), mode: 'full' },
  { name: 'an empty change list runs the whole suite', change: () => {}, mode: 'full' },
  { name: 'a root Markdown file alone runs no Jest test', change: edit('CONTRIBUTING.md'), mode: 'none' },
  {
    name: 'docs/, e2e/ and e2e-stack/ alone run no Jest test',
    change: both(edit('docs/image.png'), edit('e2e/buy.spec.ts'), edit('e2e-stack/specs/auth.spec.ts')),
    mode: 'none',
  },
  { name: 'a deleted docs file alone runs no Jest test', change: remove('docs/guide.md'), mode: 'none' },
  {
    name: 'a path that only starts like e2e-stack/ runs the whole suite',
    change: edit('e2e-stackx/a.ts'),
    mode: 'full',
  },
  {
    name: 'a push without a tested commit before it runs the whole suite',
    change: edit('src/a.ts'),
    event: 'push',
    base: '',
    mode: 'full',
  },
  {
    name: 'a push runs the tests related to what changed since the last tested commit',
    change: edit('src/a.ts'),
    event: 'push',
    base: '',
    isTestedBefore: true,
    mode: 'changed',
    files: `src/a.ts ${FS_TESTS}`,
  },
  {
    name: 'a push with an unmapped path since the last tested commit runs the whole suite',
    change: edit('tsconfig.json'),
    event: 'push',
    base: '',
    isTestedBefore: true,
    mode: 'full',
  },
  {
    name: 'a dispatch without base runs the whole suite',
    change: edit('src/a.ts'),
    event: 'workflow_dispatch',
    base: '',
    mode: 'full',
  },
  {
    name: 'a dispatch with base runs the related tests',
    change: edit('src/a.ts'),
    event: 'workflow_dispatch',
    base: 'develop',
    mode: 'changed',
    files: `src/a.ts ${FS_TESTS}`,
  },
  { name: 'a pull request into main runs the whole suite', change: edit('src/a.ts'), base: 'main', mode: 'full' },
];

// The outcome of a case, compared with what it expects.
const outcome = (c, script) => {
  const { change, event, base, baseFiles, isTestedBefore } = c;
  const got = runScope({ change, event, base, baseFiles, isTestedBefore, script });
  if (c.fails) return { got, ok: got.status !== 0 && got.mode === undefined };
  return {
    got,
    ok: got.status === 0 && got.mode === c.mode && (c.files === undefined || got.files === c.files),
  };
};

for (const c of CASES) {
  test(`scope: ${c.name}`, () => {
    const { got, ok } = outcome(c);
    assert.ok(
      ok,
      `expected ${c.fails ? 'a failed step' : `mode ${c.mode}${c.files ? ` with ${c.files}` : ''}`}, got ${JSON.stringify(got)}`,
    );
  });
}

test('scope: a base that cannot be fetched fails the step (no scope, no silent none)', () => {
  const got = runScope({ change: edit('src/a.ts'), base: 'no-such-branch' });
  assert.notEqual(got.status, 0);
  assert.equal(got.mode, undefined);
});

// Each mutation removes or narrows one rule of the scope script; at least one case must fail on it.
export const MUTATIONS = [
  ['the empty change list', 'if [[ -z "$diff_all" ]]; then', 'if false; then'],
  [
    'the infrastructure list',
    "if (( rc == 0 )); then\n  echo 'Full run: the PR touches test infrastructure:'",
    "if false; then\n  echo 'Full run: the PR touches test infrastructure:'",
  ],
  ['the shared mocks in the infrastructure list', '|src/__mocks__/.*', ''],
  [
    'the unmapped paths',
    "if (( rc == 0 )); then\n  echo 'Full run: the PR changes paths that no rule of the test scope maps:'",
    "if false; then\n  echo 'Full run: the PR changes paths that no rule of the test scope maps:'",
  ],
  ['a wider no-Jest list (public/)', "|e2e-stack/|[^/]+\\.md$)'", "|e2e-stack/|public/|[^/]+\\.md$)'"],
  ['a wider no-Jest list (any Markdown file)', "|e2e-stack/|[^/]+\\.md$)'", "|e2e-stack/|.*\\.md$)'"],
  ['a no-Jest prefix without its slash', "|e2e-stack/|[^/]+\\.md$)'", "|e2e-stack|[^/]+\\.md$)'"],
  [
    'the deleted source files',
    "if (( rc == 0 )); then\n  echo 'Full run: the PR deletes source files",
    "if false; then\n  echo 'Full run: the PR deletes source files",
  ],
  [
    'the unsafe path names',
    "if (( rc == 0 )); then\n  echo 'Full run: a changed path contains characters",
    "if false; then\n  echo 'Full run: a changed path contains characters",
  ],
  [
    'the rename split of the change list',
    'diff_all=$(git diff --no-renames --name-only',
    'diff_all=$(git diff -M --name-only',
  ],
  ['the base main', 'if [[ "$BASE" == \'main\' ]]; then', 'if false; then'],
  ['the events other than a pull request', 'if [[ "$EVENT_NAME" != \'pull_request\' ]]; then', 'if false; then'],
  ['the scope of a push', 'if [[ "$EVENT_NAME" == \'push\' && -n "${SINCE:-}" ]]; then', 'if false; then'],
  ['the last tested commit', 'from=$SINCE', 'from=HEAD'],
  ['the tests of the fs list', 'finish_scope changed "$files $fs_tests"', 'finish_scope changed "$files"'],
  ['an fs list without a test', 'if [[ -z "$fs_tests" ]]; then', 'if false; then'],
  ['the safe paths of the fs list', 'if ! [[ "$fs_test" =~ ^src/[A-Za-z0-9._/-]+$ ]]; then', 'if false; then'],
  ['the fs list under src/ only', '=~ ^src/[A-Za-z0-9._/-]+$ ]]', '=~ ^[A-Za-z0-9._/-]+$ ]]'],
];

test('mutation proof: removing or narrowing any rule of the scope makes a case fail', () => {
  const script = scopeScript();
  const survived = [];
  for (const [name, from, to] of MUTATIONS) {
    assert.equal(script.split(from).length, 2, `the mutation "${name}" finds its text exactly once`);
    const mutated = script.replace(from, to);
    if (CASES.every((c) => outcome(c, mutated).ok)) survived.push(name);
  }
  assert.deepEqual(survived, [], 'every mutation is caught by a case');
});

// The paths the scope maps to "no Jest test" must stay unread by Jest: a file under src/ or functions/ whose line reads
// a file (fs, a path join, __dirname, ROOT) and names e2e/, e2e-stack/, docs/ or a Markdown file fails.
const READ_LINE =
  /readFileSync|readdirSync|existsSync|statSync|copyFileSync|createReadStream|__dirname|\bROOT\b|path\.join|\bjoin\(/;
const NO_JEST_NAME = /['"`/](?:e2e|e2e-stack|docs)['"`/]|\.md['"`]/;
export function readsNoJestPath(text) {
  return text
    .split('\n')
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => !/^\s*(\/\/|\*|\/\*)/.test(line) && READ_LINE.test(line) && NO_JEST_NAME.test(line))
    .map(({ line, index }) => `${index + 1}: ${line.trim()}`);
}

test('no file under src/ or functions/ reads a path the scope maps to no Jest test', () => {
  const found = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(?:[cm]?[jt]sx?)$/.test(entry.name)) {
        for (const hit of readsNoJestPath(fs.readFileSync(full, 'utf8')))
          found.push(`${path.relative(root.pathname, full)}:${hit}`);
      }
    }
  };
  for (const dir of ['src', 'functions']) {
    const full = new URL(`${dir}/`, root).pathname;
    if (fs.existsSync(full)) walk(full);
  }
  assert.deepEqual(found, []);
});

test('the scan finds a read of a no-Jest path', () => {
  assert.equal(readsNoJestPath("const t = readFileSync(join(__dirname, '../../e2e-stack/x.json'));").length, 1);
  assert.equal(readsNoJestPath("const t = fs.readFileSync(path.join(ROOT, 'CONTRIBUTING.md'), 'utf8');").length, 1);
  assert.equal(readsNoJestPath("const t = readFileSync(join(ROOT, 'docs', 'a.txt'));").length, 1);
  assert.equal(readsNoJestPath('// see e2e-stack/specs/auth.spec.ts, read with readFileSync').length, 0);
  assert.equal(readsNoJestPath("const t = readFileSync(join(__dirname, '../../public/index.html'));").length, 0);
});

// The tests that read files through fs are not in Jest's module graph, so --findRelatedTests cannot find them for a
// change of a file they read (a source file below src/ or functions/ among them); the scope step runs every test of
// scripts/checks/jest-fs-tests.txt with each reduced run. The list must be complete and exact: every file under src/
// or functions/ that uses fs (an import or require of fs, fs/promises or node:fs, jest.requireActual of it, or a
// dynamic import) is a test and on the list, and every listed file exists and uses fs.
const FS_USE =
  /\bfrom\s+['"](?:node:)?fs(?:\/promises)?['"]|\brequire(?:Actual)?\(\s*['"](?:node:)?fs(?:\/promises)?['"]|\bimport\(\s*['"](?:node:)?fs(?:\/promises)?['"]/;
export const usesFs = (text) => FS_USE.test(text);
const isTest = (file) => /(^|\/)__tests__\/|\.test\.[cm]?[jt]sx?$/.test(file);
export const listedFsTests = (text) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
export function fsListProblems(files, listText) {
  const listed = new Set(listedFsTests(listText));
  const problems = [];
  for (const { file, text } of files) {
    if (!usesFs(text)) continue;
    if (!isTest(file)) problems.push(`${file} uses fs but is no test`);
    else if (!listed.has(file)) problems.push(`${file} reads files through fs and is not on jest-fs-tests.txt`);
  }
  const byName = new Map(files.map(({ file, text }) => [file, text]));
  for (const file of listed) {
    if (!byName.has(file)) problems.push(`jest-fs-tests.txt lists ${file}, which does not exist`);
    else if (!usesFs(byName.get(file))) problems.push(`jest-fs-tests.txt lists ${file}, which uses no fs`);
  }
  return problems;
}

const sourceFiles = () => {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(?:[cm]?[jt]sx?)$/.test(entry.name)) {
        files.push({ file: path.relative(root.pathname, full), text: fs.readFileSync(full, 'utf8') });
      }
    }
  };
  for (const dir of ['src', 'functions']) {
    const full = new URL(`${dir}/`, root).pathname;
    if (fs.existsSync(full)) walk(full);
  }
  return files;
};

test('every file under src/ or functions/ that reads through fs is a test on jest-fs-tests.txt, and the list is exact', () => {
  const list = fs.readFileSync(new URL('scripts/checks/jest-fs-tests.txt', root), 'utf8');
  assert.deepEqual(fsListProblems(sourceFiles(), list), []);
  assert.ok(listedFsTests(list).length > 0, 'the list names tests');
});

test('the fs scan finds a test that is not listed, fs outside a test and a stale entry', () => {
  const read = (file, text) => ({ file, text });
  assert.deepEqual(
    fsListProblems(
      [
        read('src/__tests__/a.test.ts', "import fs from 'fs';"),
        read('src/__tests__/b.test.tsx', "const { readFileSync } = require('node:fs');"),
        read('src/__tests__/c.test.ts', "jest.requireActual('fs')"),
        read('src/__tests__/d.test.ts', "const fs = await import('fs/promises');"),
        read('src/util/files.ts', "import { readFileSync } from 'node:fs';"),
        read('src/__tests__/e.test.ts', "import x from './fs';"),
      ],
      '# list\nsrc/__tests__/a.test.ts\nsrc/__tests__/e.test.ts\nsrc/__tests__/gone.test.ts\n',
    ),
    [
      'src/__tests__/b.test.tsx reads files through fs and is not on jest-fs-tests.txt',
      'src/__tests__/c.test.ts reads files through fs and is not on jest-fs-tests.txt',
      'src/__tests__/d.test.ts reads files through fs and is not on jest-fs-tests.txt',
      'src/util/files.ts uses fs but is no test',
      'jest-fs-tests.txt lists src/__tests__/e.test.ts, which uses no fs',
      'jest-fs-tests.txt lists src/__tests__/gone.test.ts, which does not exist',
    ],
  );
});
