// The CI workflow table docs/ci-workflows.md matches the workflow files one to one (scripts/checks/ci-workflows.mjs
// names every rule, the live settings and the measurement method). The first test checks the real repository; the
// others prove each rule with a table that breaks it.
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
  checkTable,
  formatMean,
  isCanceller,
  parseTable,
  renderTriggers,
  requiredFacts,
} from './ci-workflows.mjs';

const root = new URL('../../', import.meta.url);
const WORKFLOWS = new URL('.github/workflows/', root);

function repoFiles() {
  const files = {};
  for (const name of fs.readdirSync(WORKFLOWS).sort()) {
    if (/\.ya?ml$/.test(name)) files[name] = parse(fs.readFileSync(new URL(name, WORKFLOWS), 'utf8'));
  }
  return files;
}

test('docs/ci-workflows.md matches every workflow file of the repository', () => {
  const md = fs.readFileSync(new URL('docs/ci-workflows.md', root), 'utf8');
  const files = repoFiles();
  assert.ok(Object.keys(files).length > 0);
  assert.deepEqual(checkTable(md, files), []);
  for (const file of DISABLED) assert.ok(file in files, `${file} of DISABLED exists`);
  assert.equal(DEFAULT_BRANCH, 'develop');
});

// A small repository: a push workflow, a canceller, a disabled deploy, and a GitHub-managed workflow.
const FILES = {
  'build.yml': {
    on: { push: { branches: ['develop'] }, workflow_dispatch: null },
    jobs: { a: { if: "github.ref == 'refs/heads/develop'" }, b: {} },
  },
  'cancel.yml': {
    on: { push: null, pull_request: { types: ['closed'] } },
    concurrency: { group: 'heavy:x:${{ github.ref_name }}' },
    jobs: { cancel: { if: "github.event_name != 'push' && github.event_name != 'pull_request'" } },
  },
  'prd.yml': { on: { push: { branches: ['main'] } }, jobs: { d: { if: "github.ref == 'refs/heads/main'" } } },
};
const OPTS = {
  measurements: { 'build.yml': { mean: 59.5, n: 3 }, 'prd.yml': { mean: 3600, n: 1 }, 'dynamic/q': { mean: 1, n: 2 } },
  dynamic: { 'dynamic/q': 'GitHub-managed, no YAML' },
};
const ROW = {
  build:
    '| [`build.yml`](../.github/workflows/build.yml) | `push: develop`<br>`workflow_dispatch` | on `develop` | 01:00 | 3 |',
  cancel:
    '| [`cancel.yml`](../.github/workflows/cancel.yml) | `push: all branches`<br>`pull_request [closed] into all branches` | never: job always skipped; cancels `heavy:x:<branch>` | skipped | 0 |',
  prd: '| [`prd.yml`](../.github/workflows/prd.yml) | `push: main` | never: disabled on GitHub (`main`) | 60:00 | 1 |',
  dyn: '| `dynamic/q` | `GitHub-managed, no YAML` | pull request refs | 00:01 | 2 |',
};
const table = (rows) => [
  '# CI workflows',
  '',
  `| ${HEADER.join(' | ')} |`,
  '| --- | --- | --- | --- | --- |',
  ...rows,
  '',
];
const md = (rows = Object.values(ROW)) => table(rows).join('\n');
const check = (text, files = FILES) => checkTable(text, files, OPTS);
const has = (errors, part) =>
  assert.ok(
    errors.some((e) => e.includes(part)),
    `${part} in ${JSON.stringify(errors)}`,
  );

test('a correct table passes', () => {
  assert.deepEqual(check(md()), []);
});

test('a workflow file without a row fails', () => {
  has(check(md([ROW.cancel, ROW.prd, ROW.dyn])), 'missing row for build.yml');
});

test('a row without a workflow file fails', () => {
  const extra = ROW.build.replaceAll('build.yml', 'gone.yml');
  has(check(md([...Object.values(ROW), extra])), 'gone.yml is no file under .github/workflows');
});

test('a second row of the same file fails', () => {
  has(check(md([...Object.values(ROW), ROW.build])), 'duplicate row for build.yml');
});

test('a GitHub-managed row must be listed, and a listed one must have a row', () => {
  has(check(md([...Object.values(ROW), ROW.dyn.replaceAll('dynamic/q', 'dynamic/old')])), 'dynamic/old is no GitHub');
  has(check(md([ROW.build, ROW.cancel, ROW.prd])), 'missing row for dynamic/q');
});

test('a link whose text and target differ, or a workflow cell without a link, fails', () => {
  has(check(md([ROW.build.replace('workflows/build.yml', 'workflows/other.yml'), ROW.cancel])), 'link target');
  has(check(md([ROW.build.replace('[`build.yml`](../.github/workflows/build.yml)', 'build.yml')])), 'workflow cell');
});

test('trigger drift fails: a changed branch, a missing or an extra trigger', () => {
  has(check(md([ROW.build.replace('push: develop', 'push: main'), ROW.cancel, ROW.prd, ROW.dyn])), 'drifted');
  has(check(md([ROW.build.replace('<br>`workflow_dispatch`', ''), ROW.cancel, ROW.prd, ROW.dyn])), 'drifted');
  const files = { ...FILES, 'build.yml': { ...FILES['build.yml'], on: { push: { branches: ['develop', 'main'] } } } };
  has(check(md(), files), 'triggers of build.yml drifted');
  has(check(md([ROW.build, ROW.cancel, ROW.prd, ROW.dyn.replace('no YAML', 'YAML')])), 'triggers of dynamic/q');
});

test('a condition cell without a fact of the job conditions fails', () => {
  has(check(md([ROW.build.replace('on `develop`', 'always'), ROW.cancel, ROW.prd, ROW.dyn])), '"develop"');
  has(check(md([ROW.build, ROW.cancel, ROW.prd.replace('disabled on GitHub', 'off'), ROW.dyn])), 'disabled on GitHub');
  has(check(md([ROW.build, ROW.cancel.replace('heavy:x:', 'x'), ROW.prd, ROW.dyn])), '"heavy:x:"');
});

test('a canceller shows skipped | 0, and has no measurement', () => {
  has(check(md([ROW.build, ROW.cancel.replace('skipped | 0', '00:01 | 1'), ROW.prd, ROW.dyn])), 'only skipped jobs');
  const opts = { ...OPTS, measurements: { ...OPTS.measurements, 'cancel.yml': { mean: 1, n: 1 } } };
  assert.ok(checkTable(md(), FILES, opts).some((e) => e.includes('cancel.yml, whose jobs only skip')));
});

test('an invalid duration or n fails', () => {
  for (const [mean, n] of [
    ['1:00', '3'],
    ['01:60', '3'],
    ['1m', '3'],
    ['01:00', '0'],
    ['01:00', '-3'],
    ['01:00', '3.5'],
    ['', '3'],
    ['skipped', '0'],
  ]) {
    has(
      check(md([ROW.build.replace('01:00 | 3', `${mean} | ${n}`), ROW.cancel, ROW.prd, ROW.dyn])),
      'invalid duration',
    );
  }
});

test('a duration or n that differs from the measurement fails', () => {
  has(check(md([ROW.build.replace('01:00 | 3', '00:59 | 3'), ROW.cancel, ROW.prd, ROW.dyn])), 'must show 01:00 | 3');
  has(check(md([ROW.build.replace('01:00 | 3', '01:00 | 4'), ROW.cancel, ROW.prd, ROW.dyn])), 'must show 01:00 | 3');
  const opts = { ...OPTS, measurements: { 'prd.yml': { mean: 3600, n: 1 }, 'dynamic/q': { mean: 1, n: 2 } } };
  assert.ok(checkTable(md(), FILES, opts).some((e) => e.includes('no measurement for build.yml')));
  const extra = { ...OPTS, measurements: { ...OPTS.measurements, 'gone.yml': { mean: 1, n: 1 } } };
  assert.ok(checkTable(md(), FILES, extra).some((e) => e.includes('measurement for gone.yml, which is no workflow')));
});

test('prose, a wrong header or a row with another number of cells fails', () => {
  has(check(`${md()}\nSome prose.\n`), 'only one heading and one table');
  has(check(md().replace('# CI workflows', 'Intro')), 'only one heading and one table');
  has(check(md().replace('| Mean (mm:ss) |', '| Mean |')), 'table header');
  has(check('# CI workflows\n'), 'table header');
  has(check(md([ROW.build.replace(' 3 |', ' 3 | x |'), ROW.cancel, ROW.prd, ROW.dyn])), '6 cells');
  const open = md().replace(ROW.dyn, ROW.dyn.slice(0, -2));
  assert.deepEqual(check(open), []);
});

test('formatMean rounds to the nearest second, half up, as mm:ss', () => {
  assert.equal(formatMean(3.6), '00:04');
  assert.equal(formatMean(45.5), '00:46');
  assert.equal(formatMean(59.5), '01:00');
  assert.equal(formatMean(2040.2), '34:00');
  assert.equal(formatMean(6000), '100:00');
});

test('renderTriggers writes every trigger form and refuses an unknown key', () => {
  assert.deepEqual(renderTriggers({ on: 'push' }), ['push: all branches']);
  assert.deepEqual(renderTriggers({ on: ['workflow_dispatch', 'workflow_call'] }), [
    'workflow_dispatch',
    'workflow_call',
  ]);
  assert.deepEqual(renderTriggers({}), []);
  assert.deepEqual(
    renderTriggers({
      on: {
        push: { 'branches-ignore': ['main'], paths: ['a/**', 'b'] },
        pull_request: { types: ['opened'], branches: ['develop'] },
        pull_request_target: { types: ['closed'] },
        issue_comment: { types: ['created'] },
        workflow_run: { workflows: ['PR CI'], types: ['completed'] },
        schedule: [{ cron: '1 * * * *' }, { cron: '2 * * * *' }],
        workflow_dispatch: { inputs: { pr: { type: 'string' } } },
      },
    }),
    [
      'push: all branches except main; paths: a/**, b',
      'pull_request [opened] into develop',
      'pull_request_target [closed]',
      'issue_comment [created] from develop',
      'workflow_run [completed] of PR CI from develop',
      'schedule 1 * * * * from develop',
      'schedule 2 * * * * from develop',
      'workflow_dispatch',
    ],
  );
  assert.deepEqual(renderTriggers({ on: { schedule: [{ cron: '0 0 * * *' }] } }, 'main'), [
    'schedule 0 0 * * * from main',
  ]);
  assert.throws(() => renderTriggers({ on: { push: { tags: ['v*'] } } }), /unsupported trigger key tags/);
});

test('requiredFacts reads head and base pairs, branches, markers, labels, disabled and cancellers', () => {
  const doc = {
    jobs: {
      a: { if: "github.base_ref == 'main' && github.head_ref == 'staging'" },
      b: {
        if: "github.event.workflow_run.head_branch == 'develop' && github.event.workflow_run.pull_requests[0].base.ref == 'staging'",
      },
      c: { if: "contains(github.event.comment.body, '<!-- A38-REVIEW:v1 -->') && github.ref == 'refs/heads/x'" },
      d: { if: "contains(github.event.pull_request.labels.*.name, 'ci')" },
      e: {},
    },
  };
  assert.deepEqual(requiredFacts(doc, 'any.yml'), [
    'staging -> main',
    'develop -> staging',
    'x',
    'A38-REVIEW',
    'label',
  ]);
  assert.deepEqual(requiredFacts({ jobs: {} }, 'prd.yml'), ['disabled on GitHub']);
  assert.deepEqual(requiredFacts({}, 'none.yml'), []);
  assert.deepEqual(requiredFacts({ jobs: { a: { if: false } } }, 'c.yml'), ['job always skipped']);
});

test('isCanceller: every job skipped on every trigger', () => {
  assert.equal(isCanceller(FILES['cancel.yml']), true);
  assert.equal(isCanceller({ jobs: { a: { if: false } } }), true);
  assert.equal(isCanceller({ jobs: {} }), false);
  assert.equal(isCanceller(FILES['build.yml']), false);
});

test('parseTable returns the rows of the table', () => {
  const { rows, errors } = parseTable(md());
  assert.deepEqual(errors, []);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].cells[4], '3');
});

test('the measurements and GitHub-managed workflows are well formed', () => {
  for (const [file, { mean, n }] of Object.entries(MEASUREMENTS)) {
    assert.ok(mean > 0 && Number.isInteger(n) && n > 0, file);
  }
  for (const file of Object.keys(DYNAMIC)) assert.ok(file in MEASUREMENTS, file);
});
