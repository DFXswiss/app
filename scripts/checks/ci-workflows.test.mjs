// The CI workflow table docs/ci-workflows.md matches the workflow files one to one (scripts/checks/ci-workflows.mjs
// names every rule, the live settings, the sample sizes and the measurement method). The first test checks the real
// repository; the others prove each rule with a table or a workflow that breaks it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';
import {
  BRANCHES,
  DEFAULT_BRANCH,
  DISABLED,
  DYNAMIC,
  HEADER,
  MEASUREMENTS,
  RETIRED,
  WORKFLOWS,
  checkEntry,
  checkTable,
  digestOf,
  expectedLabels,
  formatMean,
  isCanceller,
  isManualOnly,
  parseCell,
  parseTable,
  retiredProblems,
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
  assert.deepEqual(BRANCHES, ['main', 'staging', 'develop']);
  assert.equal(DEFAULT_BRANCH, 'develop');
});

test('the retired workflows stay gone, and every workflow the Hub starts after Review 1 takes the input head', () => {
  const files = repoFiles();
  assert.deepEqual(retiredProblems(files), []);
  for (const file of Object.keys(RETIRED)) assert.ok(!(file in WORKFLOWS) && !(file in MEASUREMENTS), file);
  assert.ok(
    Object.values(WORKFLOWS).some((cells) => cells.develop.includes('PR after Review 1')),
    'a light workflow starts after Review 1',
  );
});

test('the real manual-only, disabled and skip-only workflows start nowhere automatically', () => {
  const files = repoFiles();
  for (const [file, doc] of Object.entries(files)) {
    if (!isManualOnly(doc) && !DISABLED.has(file) && !isCanceller(doc)) continue;
    for (const branch of BRANCHES) assert.equal(WORKFLOWS[file][branch], '—', `${file} ${branch}`);
  }
});

// A small repository: a push and release workflow, a gate, a manual one, two cancellers, a disabled deploy (prd.yml
// is in DISABLED), and a GitHub-managed workflow.
const CANCELLER = {
  on: { push: null, pull_request: { types: ['closed'] } },
  jobs: { cancel: { if: "github.event_name != 'push' && github.event_name != 'pull_request'" } },
};
const FILES = {
  'build.yml': {
    on: {
      push: { branches: ['develop', 'main'] },
      pull_request: { branches: ['main'] },
      workflow_dispatch: { inputs: { head: { type: 'string' } } },
    },
    jobs: { a: { if: "github.base_ref == 'main' && github.head_ref == 'staging'" }, b: {} },
  },
  'gate.yml': {
    on: { issue_comment: { types: ['created'] }, schedule: [{ cron: '1 * * * *' }], workflow_dispatch: null },
    jobs: { a: { if: "contains(github.event.comment.body, 'First review with ')" } },
  },
  'hand.yaml': { on: { workflow_dispatch: { inputs: { x: { type: 'string' } } } }, jobs: { a: {} } },
  'cancel-a.yml': CANCELLER,
  'cancel-b.yml': CANCELLER,
  'prd.yml': { on: { push: { branches: ['main'] } }, jobs: { d: { if: "github.ref == 'refs/heads/main'" } } },
};
const NO = { main: '—', staging: '—', develop: '—' };
const CELLS = {
  'build.yml': { main: 'push + release PR', staging: '—', develop: 'push + PR after Review 1' },
  'gate.yml': { main: '—', staging: '—', develop: 'PR after Review 1 + schedule' },
  'hand.yaml': NO,
  'cancel-a.yml': NO,
  'cancel-b.yml': NO,
  'prd.yml': NO,
};
const OPTS = {
  measurements: {
    'build.yml': { mean: 59.5, n: 3 },
    'gate.yml': { mean: 2, n: 2 },
    'hand.yaml': { mean: 0.4, n: 1 },
    'prd.yml': { mean: 3600, n: 1 },
    'dynamic/q': { mean: 1, n: 2 },
  },
  dynamic: { 'dynamic/q': { name: 'Q (GitHub-managed)', main: '—', staging: '—', develop: 'PR' } },
  workflows: Object.fromEntries(Object.entries(CELLS).map(([f, c]) => [f, { ...c, digest: digestOf(FILES[f]) }])),
};
const ROW = {
  build: '| [Build](../.github/workflows/build.yml) | push + release PR | — | push + PR after Review 1 | 01:00 |',
  gate: '| [Gate](../.github/workflows/gate.yml) | — | — | PR after Review 1 + schedule | 00:02 |',
  hand: '| [Hand](../.github/workflows/hand.yaml) | — | — | — | 00:00 |',
  cancel: '| Cancel: [a](../.github/workflows/cancel-a.yml), [b](../.github/workflows/cancel-b.yml) | — | — | — | — |',
  prd: '| [PRD](../.github/workflows/prd.yml) | — | — | — | 60:00 |',
  dyn: '| Q (GitHub-managed) | — | — | PR | 00:01 |',
};
const md = (rows = Object.values(ROW)) =>
  [`| ${HEADER.join(' | ')} |`, '| --- | --- | --- | --- | --- |', ...rows, ''].join('\n');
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
const entry = (file, cells, doc = FILES[file]) => checkEntry(file, doc, { ...cells, digest: digestOf(doc) });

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

test('a swapped, missing or changed branch cell fails', () => {
  const swapped =
    '| [Build](../.github/workflows/build.yml) | push + PR after Review 1 | — | push + release PR | 01:00 |';
  const errors = check(md([swapped, ...others('build')]));
  has(errors, 'main of build.yml must be: push + release PR');
  has(errors, 'develop of build.yml must be: push + PR after Review 1');
  has(check(replaced('build', '| push + release PR | — |', '| push + release PR | push |')), 'staging of build.yml');
  has(check(replaced('build', '| push + PR after Review 1 |', '| — |')), 'develop of build.yml must be');
  has(check(replaced('dyn', '| PR |', '| — |')), 'develop of dynamic/q must be: PR');
  const workflows = { ...OPTS.workflows, 'cancel-b.yml': { ...OPTS.workflows['cancel-b.yml'], main: 'push' } };
  has(check(md(), FILES, { ...OPTS, workflows }), 'main of cancel-b.yml must be: push');
});

test('a workflow file without a WORKFLOWS entry, or an entry without a file, fails', () => {
  const { 'hand.yaml': _, ...rest } = OPTS.workflows;
  has(check(md(), FILES, { ...OPTS, workflows: rest }), 'WORKFLOWS has no entry for hand.yaml');
  const extra = { ...OPTS.workflows, 'gone.yml': { ...NO, digest: '' } };
  has(check(md(), FILES, { ...OPTS, workflows: extra }), 'WORKFLOWS entry gone.yml has no file');
});

test('changed startup logic (trigger, branch, path, cron, input or job condition) fails', () => {
  const drift = (doc) => check(md(), { ...FILES, 'build.yml': doc });
  const build = FILES['build.yml'];
  has(drift({ ...build, on: { ...build.on, push: { branches: ['develop'] } } }), 'build.yml: triggers or job');
  has(drift({ ...build, on: { ...build.on, push: { branches: ['develop', 'main'], paths: ['a'] } } }), 'digest');
  has(drift({ ...build, on: { ...build.on, schedule: [{ cron: '1 * * * *' }] } }), 'digest');
  has(drift({ ...build, on: { ...build.on, workflow_dispatch: null } }), 'digest');
  has(drift({ ...build, jobs: { ...build.jobs, b: { if: "github.ref == 'refs/heads/main'" } } }), 'digest');
  has(drift({ ...build, jobs: { a: build.jobs.a } }), 'digest');
  has(check(md(), { ...FILES, 'cancel-b.yml': { ...CANCELLER, jobs: { cancel: { if: 'true' } } } }), 'cancel-b.yml');
});

test('manual-only, disabled and skip-only workflows marked as automatic fail', () => {
  has(entry('hand.yaml', { ...NO, develop: 'push' }), 'hand.yaml develop: the YAML gives "—"');
  has(entry('prd.yml', { ...NO, main: 'push' }), 'prd.yml main: the YAML gives "—"');
  has(entry('cancel-a.yml', { ...NO, staging: 'push + PR' }), 'cancel-a.yml staging: the YAML gives "—"');
  has(entry('hand.yaml', { ...NO, main: 'manual' }), 'unknown label "manual"');
  has(entry('prd.yml', { ...NO, main: 'disabled' }), 'unknown label "disabled"');
});

test('branch cells that contradict the YAML fail', () => {
  assert.deepEqual(entry('build.yml', CELLS['build.yml']), []);
  assert.deepEqual(entry('gate.yml', CELLS['gate.yml']), []);
  has(entry('build.yml', { ...CELLS['build.yml'], main: 'push + PR' }), 'build.yml main: the YAML gives');
  has(entry('build.yml', { ...CELLS['build.yml'], develop: 'push' }), 'build.yml develop');
  has(entry('build.yml', { ...CELLS['build.yml'], staging: 'push' }), 'build.yml staging: the YAML gives "—"');
  has(entry('gate.yml', { ...CELLS['gate.yml'], develop: 'comment + schedule' }), 'gate.yml develop');
  has(entry('gate.yml', { ...CELLS['gate.yml'], main: 'schedule' }), 'gate.yml main');
  has(entry('build.yml', { ...CELLS['build.yml'], main: 'push + push' }), 'a label repeats');
});

test('expectedLabels reads pushes, pull requests by target, release conditions and default-branch events', () => {
  const doc = {
    on: {
      push: { 'branches-ignore': ['main'] },
      pull_request: null,
      issue_comment: null,
      workflow_run: { workflows: ['PR CI'] },
    },
    jobs: { a: {} },
  };
  assert.deepEqual([...expectedLabels('x.yml', doc, 'main')], ['PR']);
  assert.deepEqual([...expectedLabels('x.yml', doc, 'staging')], ['push', 'PR']);
  assert.deepEqual([...expectedLabels('x.yml', doc, 'develop')], ['push', 'PR', 'comment', 'CI run']);
  assert.deepEqual([...expectedLabels('x.yml', { on: 'push' }, 'main')], ['push']);
  assert.deepEqual([...expectedLabels('x.yml', { on: ['workflow_dispatch'] }, 'develop')], []);
  assert.deepEqual([...expectedLabels('prd.yml', FILES['prd.yml'], 'main')], []);
  assert.deepEqual([...expectedLabels('c.yml', CANCELLER, 'develop')], []);
  assert.deepEqual([...expectedLabels('x.yml', {}, 'develop')], []);
});

test('parseCell reads labels or —', () => {
  assert.deepEqual([...parseCell('—').labels], []);
  assert.deepEqual([...parseCell('push + PR').labels], ['push', 'PR']);
  assert.match(parseCell('push, PR').error, /unknown label "push, PR"/);
  assert.match(parseCell('').error, /unknown label ""/);
});

test('a canceller shows — and has no measurement; every other file shows its measured mean', () => {
  has(check(replaced('cancel', '| — | — | — | — |', '| — | — | — | 00:01 |')), 'cancel-a.yml has only skipped jobs: —');
  has(check(replaced('build', '01:00', '—')), 'build.yml must show 01:00 as measured, not —');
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
  has(check(md().replace('| main | staging |', '| staging | main |')), 'table header');
  has(check(md().replace('| Ø mm:ss |', '| Ø mm:ss | n |')), 'table header');
  has(check(''), 'table header');
  has(check(replaced('build', '01:00 |', '01:00 | 3 |')), '6 cells, expected 5');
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

test('isManualOnly and isCanceller read the YAML', () => {
  assert.equal(isManualOnly(FILES['hand.yaml']), true);
  assert.equal(isManualOnly({ on: 'workflow_dispatch' }), true);
  assert.equal(isManualOnly({ on: ['workflow_dispatch', 'push'] }), false);
  assert.equal(isManualOnly({}), false);
  assert.equal(isCanceller(CANCELLER), true);
  assert.equal(isCanceller({ jobs: { a: { if: false } } }), true);
  assert.equal(isCanceller({ jobs: {} }), false);
  assert.equal(isCanceller({}), false);
  assert.equal(isCanceller(FILES['build.yml']), false);
});

test('parseTable returns the rows of the table', () => {
  const { rows, errors } = parseTable(md());
  assert.deepEqual(errors, []);
  assert.equal(rows.length, 6);
  assert.equal(rows[0].cells[4], '01:00');
});

test('a retired file, name or workflow_run source, or a light workflow without the input head, fails', () => {
  const light = { on: { workflow_dispatch: { inputs: { head: { required: true } } } }, jobs: {} };
  const workflows = { 'pr.yml': { ...NO, develop: 'PR after Review 1' } };
  assert.deepEqual(retiredProblems({ 'pr.yml': light }, workflows), []);
  has(retiredProblems({ 'a38-guard.yml': { name: 'x' } }, workflows), 'a38-guard.yml is retired');
  has(retiredProblems({ 'x.yml': { name: 'A38 PR Event' } }, workflows), 'retired workflow name a38 pr event');
  const chained = { name: 'y', on: { workflow_run: { workflows: ['PR CI', 'dfx pr guard'] } } };
  has(retiredProblems({ 'y.yml': chained }, workflows), 'workflow_run lists the retired dfx pr guard');
  const comment = { name: 'z', on: { workflow_run: { workflows: 'ci after review 1' } } };
  has(retiredProblems({ 'z.yml': comment }, workflows), 'workflow_run lists the retired ci after review 1');
  const noHead = { on: { workflow_dispatch: { inputs: { pr: { type: 'string' } } } }, jobs: {} };
  has(retiredProblems({ 'pr.yml': noHead }, workflows), 'pr.yml: the Hub starts it after Review 1');
  has(retiredProblems({ 'pr.yml': { on: { push: null } } }, workflows), 'keeps workflow_dispatch with the input head');
  has(retiredProblems({ 'pr.yml': { on: { workflow_dispatch: null } } }, workflows), 'with the input head');
});
