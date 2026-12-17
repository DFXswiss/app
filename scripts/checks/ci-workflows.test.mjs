// The CI workflow table docs/ci-workflows.md matches the workflow files one to one (scripts/checks/ci-workflows.mjs
// names every rule, the live settings, the sample sizes and the measurement method). The first test checks the real
// repository; the others prove each rule with a table or a workflow that breaks it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';
import {
  DEFAULT_BRANCH,
  DISABLED,
  DYNAMIC,
  HEADER,
  MEASUREMENTS,
  WORKFLOWS,
  checkEntry,
  checkTable,
  digestOf,
  formatMean,
  isCanceller,
  isManualOnly,
  parseTable,
  pushBranches,
} from './ci-workflows.mjs';

const root = new URL('../../', import.meta.url);
const DIR = new URL('.github/workflows/', root);

function repoFiles() {
  const files = {};
  for (const name of fs.readdirSync(DIR).sort()) {
    if (/\.ya?ml$/.test(name)) files[name] = parse(fs.readFileSync(new URL(name, DIR), 'utf8'));
  }
  return files;
}

test('docs/ci-workflows.md matches every workflow file of the repository', () => {
  const md = fs.readFileSync(new URL('docs/ci-workflows.md', root), 'utf8');
  const files = repoFiles();
  assert.ok(Object.keys(files).length > 0);
  assert.deepEqual(checkTable(md, files), []);
  for (const file of DISABLED) assert.ok(file in files, `${file} of DISABLED exists`);
  for (const file of Object.keys(DYNAMIC)) assert.ok(file in MEASUREMENTS, file);
  for (const [file, { digest }] of Object.entries(WORKFLOWS)) assert.match(digest, /^[0-9a-f]{16}$/, file);
  assert.equal(DEFAULT_BRANCH, 'develop');
});

// A small repository: a push workflow, a manual one, two cancellers, a disabled deploy (prd.yml is in DISABLED), and a
// GitHub-managed workflow.
const CANCELLER = {
  on: { push: null, pull_request: { types: ['closed'] } },
  jobs: { cancel: { if: "github.event_name != 'push' && github.event_name != 'pull_request'" } },
};
const FILES = {
  'build.yml': {
    on: { push: { branches: ['develop'] }, pull_request: { branches: ['main'] }, workflow_dispatch: null },
    jobs: { a: { if: "github.base_ref == 'main' && github.head_ref == 'staging'" }, b: {} },
  },
  'hand.yaml': { on: { workflow_dispatch: { inputs: { x: { type: 'string' } } } }, jobs: { a: {} } },
  'cancel-a.yml': CANCELLER,
  'cancel-b.yml': CANCELLER,
  'prd.yml': { on: { push: { branches: ['main'] } }, jobs: { d: { if: "github.ref == 'refs/heads/main'" } } },
};
const AUTO = {
  'build.yml': 'push develop; PR staging → main',
  'hand.yaml': 'manual',
  'cancel-a.yml': 'push, PR closed',
  'cancel-b.yml': 'push, PR closed',
  'prd.yml': 'disabled (push main)',
};
const OPTS = {
  measurements: {
    'build.yml': { mean: 59.5, n: 3 },
    'hand.yaml': { mean: 0.4, n: 1 },
    'prd.yml': { mean: 3600, n: 1 },
    'dynamic/q': { mean: 1, n: 2 },
  },
  dynamic: { 'dynamic/q': { name: 'Q (GitHub-managed)', auto: 'PR' } },
  workflows: Object.fromEntries(Object.entries(AUTO).map(([f, auto]) => [f, { auto, digest: digestOf(FILES[f]) }])),
};
const ROW = {
  build: '| [Build](../.github/workflows/build.yml) | push develop; PR staging → main | 01:00 |',
  hand: '| [Hand](../.github/workflows/hand.yaml) | manual | 00:00 |',
  cancel:
    '| Cancel: [a](../.github/workflows/cancel-a.yml), [b](../.github/workflows/cancel-b.yml) | push, PR closed | skipped |',
  prd: '| [PRD](../.github/workflows/prd.yml) | disabled (push main) | 60:00 |',
  dyn: '| Q (GitHub-managed) | PR | 00:01 |',
};
const md = (rows = Object.values(ROW)) => [`| ${HEADER.join(' | ')} |`, '| --- | --- | --- |', ...rows, ''].join('\n');
const others = (name) =>
  Object.entries(ROW)
    .filter(([k]) => k !== name)
    .map(([, r]) => r);
const replaced = (name, from, to) => md([ROW[name].replace(from, to), ...others(name)]);
const check = (text, files = FILES, opts = OPTS) => checkTable(text, files, opts);
const has = (errors, part) =>
  assert.ok(
    errors.some((e) => e.includes(part)),
    `${part} in ${JSON.stringify(errors)}`,
  );

test('a correct table passes, also without the closing pipe', () => {
  assert.deepEqual(check(md()), []);
  assert.deepEqual(check(replaced('dyn', '00:01 |', '00:01')), []);
});

test('a workflow file in no row fails, also one of a combined row', () => {
  has(check(md(others('build'))), 'missing row for build.yml');
  has(check(replaced('cancel', ', [b](../.github/workflows/cancel-b.yml)', '')), 'missing row for cancel-b.yml');
});

test('a link to no workflow file, or a row that links nothing and is no GitHub-managed workflow, fails', () => {
  has(check(md([...Object.values(ROW), ROW.build.replaceAll('build.yml', 'gone.yml')])), 'gone.yml is no file');
  has(check(replaced('build', '../.github/workflows/build.yml', 'build.yml')), 'link build.yml is not');
  has(check(replaced('build', '.github/workflows/build.yml', '.github/workflows/build.json')), 'is not');
  has(check(replaced('dyn', 'Q (GitHub-managed)', 'Old')), '"Old" links no workflow file');
  has(check(md(others('dyn'))), 'missing row for dynamic/q');
});

test('a file in two rows fails', () => {
  has(check(md([...Object.values(ROW), ROW.build])), 'build.yml is in two rows');
  has(check(md([...Object.values(ROW), ROW.dyn])), 'dynamic/q is in two rows');
});

test('an "Automatic on" cell that is not the text of each linked file fails', () => {
  has(check(replaced('build', 'push develop; PR', 'push develop, PR')), '"Automatic on" of build.yml must be');
  has(check(replaced('dyn', '| PR |', '| push |')), '"Automatic on" of dynamic/q must be');
  const workflows = { ...OPTS.workflows, 'cancel-b.yml': { ...OPTS.workflows['cancel-b.yml'], auto: 'push' } };
  has(check(md(), FILES, { ...OPTS, workflows }), '"Automatic on" of cancel-b.yml must be: push');
});

test('a workflow file without a WORKFLOWS entry, or an entry without a file, fails', () => {
  const { 'hand.yaml': _, ...rest } = OPTS.workflows;
  has(check(md(), FILES, { ...OPTS, workflows: rest }), 'WORKFLOWS has no entry for hand.yaml');
  const extra = { ...OPTS.workflows, 'gone.yml': { auto: 'manual', digest: '' } };
  has(check(md(), FILES, { ...OPTS, workflows: extra }), 'WORKFLOWS entry gone.yml has no file');
});

test('changed startup logic (trigger, branch, path, cron, input or job condition) fails', () => {
  const drift = (doc) => check(md(), { ...FILES, 'build.yml': doc });
  const build = FILES['build.yml'];
  has(drift({ ...build, on: { ...build.on, push: { branches: ['develop', 'x'] } } }), 'build.yml: triggers or job');
  has(drift({ ...build, on: { ...build.on, push: { branches: ['develop'], paths: ['a'] } } }), 'digest');
  has(drift({ ...build, on: { ...build.on, schedule: [{ cron: '1 * * * *' }] } }), 'digest');
  has(drift({ ...build, on: { ...build.on, workflow_dispatch: { inputs: { y: {} } } } }), 'digest');
  has(drift({ ...build, jobs: { ...build.jobs, b: { if: "github.ref == 'refs/heads/main'" } } }), 'digest');
  has(drift({ ...build, jobs: { a: build.jobs.a } }), 'digest');
  has(check(md(), { ...FILES, 'cancel-b.yml': { ...CANCELLER, jobs: { cancel: { if: 'true' } } } }), 'cancel-b.yml');
});

test('an "Automatic on" text that contradicts the YAML fails', () => {
  const entry = (auto, file = 'build.yml') => checkEntry(file, FILES[file], { auto, digest: digestOf(FILES[file]) });
  assert.deepEqual(entry(AUTO['build.yml']), []);
  has(entry('push; PR staging → main'), 'must name the push branch "develop"');
  has(entry('disabled (push develop)'), 'disabled on GitHub');
  has(entry('push main', 'prd.yml'), 'disabled on GitHub');
  has(entry('manual'), 'starts only by hand');
  has(entry('by hand', 'hand.yaml'), 'starts only by hand');
});

test('a canceller shows skipped and has no measurement; every other file shows its measured mean', () => {
  has(check(replaced('cancel', '| skipped |', '| 00:01 |')), 'cancel-a.yml has only skipped jobs: skipped');
  has(check(replaced('build', '01:00', 'skipped')), 'build.yml must show 01:00 as measured, not skipped');
  has(check(replaced('build', '01:00', '00:59')), 'must show 01:00 as measured');
  has(check(replaced('build', '01:00', '1:00')), 'must show 01:00 as measured');
  has(check(replaced('build', '01:00', '01:00 (3)')), 'must show 01:00 as measured');
  const measurements = { ...OPTS.measurements, 'cancel-a.yml': { mean: 1, n: 1 } };
  has(check(md(), FILES, { ...OPTS, measurements }), 'cancel-a.yml, whose jobs only skip');
});

test('a missing, unknown or invalid measurement fails', () => {
  const { 'build.yml': _, ...rest } = OPTS.measurements;
  has(check(md(), FILES, { ...OPTS, measurements: rest }), 'no measurement for build.yml');
  const extra = { ...OPTS.measurements, 'gone.yml': { mean: 1, n: 1 } };
  has(check(md(), FILES, { ...OPTS, measurements: extra }), 'measurement for gone.yml, which is no workflow');
  for (const bad of [
    { mean: 0, n: 1 },
    { mean: 1, n: 0 },
    { mean: 1, n: 1.5 },
    { mean: -1, n: 2 },
  ]) {
    const measurements = { ...OPTS.measurements, 'hand.yaml': bad };
    has(check(md(), FILES, { ...OPTS, measurements }), 'invalid measurement for hand.yaml');
  }
});

test('a heading, prose, a wrong header or a row with another number of cells fails', () => {
  has(check(`# CI workflows\n\n${md()}`), 'the file holds only the table');
  has(check(`${md()}\nSome prose.\n`), 'the file holds only the table');
  has(check(md().replace('| Ø mm:ss |', '| Mean |')), 'table header');
  has(check(md().replace('| Ø mm:ss |', '| Ø mm:ss | n |')), 'table header');
  has(check(''), 'table header');
  has(check(replaced('build', '01:00 |', '01:00 | 3 |')), '4 cells, expected 3');
});

test('formatMean rounds to the nearest second, half up, as mm:ss', () => {
  assert.equal(formatMean(3.6), '00:04');
  assert.equal(formatMean(45.5), '00:46');
  assert.equal(formatMean(59.5), '01:00');
  assert.equal(formatMean(2040.2), '34:00');
  assert.equal(formatMean(6000), '100:00');
});

test('digestOf covers on and every job condition, and nothing else', () => {
  const doc = { name: 'x', on: { push: { branches: ['a'] } }, jobs: { j: { if: 'x', steps: [1] } } };
  assert.match(digestOf(doc), /^[0-9a-f]{16}$/);
  assert.equal(digestOf(doc), digestOf({ ...doc, name: 'y', jobs: { j: { if: 'x', steps: [2] } } }));
  assert.equal(digestOf({ on: { b: 1, a: 2 } }), digestOf({ on: { a: 2, b: 1 } }));
  assert.notEqual(digestOf(doc), digestOf({ ...doc, jobs: { j: {} } }));
  assert.notEqual(digestOf({ on: 'push' }), digestOf({ on: ['push'] }));
  assert.equal(digestOf({}), digestOf({ on: null, jobs: {} }));
});

test('isManualOnly, isCanceller and pushBranches read the YAML', () => {
  assert.equal(isManualOnly(FILES['hand.yaml']), true);
  assert.equal(isManualOnly({ on: 'workflow_dispatch' }), true);
  assert.equal(isManualOnly({ on: ['workflow_dispatch', 'push'] }), false);
  assert.equal(isManualOnly({}), false);
  assert.equal(isCanceller(CANCELLER), true);
  assert.equal(isCanceller({ jobs: { a: { if: false } } }), true);
  assert.equal(isCanceller({ jobs: {} }), false);
  assert.equal(isCanceller({}), false);
  assert.equal(isCanceller(FILES['build.yml']), false);
  assert.deepEqual(pushBranches({ on: { push: { branches: ['a', 'b'] }, pull_request: { branches: ['c'] } } }), [
    'a',
    'b',
  ]);
  assert.deepEqual(pushBranches({ on: { push: null } }), []);
  assert.deepEqual(pushBranches({ on: 'push' }), []);
});

test('parseTable returns the rows of the table', () => {
  const { rows, errors } = parseTable(md());
  assert.deepEqual(errors, []);
  assert.equal(rows.length, 5);
  assert.equal(rows[0].cells[2], '01:00');
});
