// The CI workflow table docs/ci-workflows.md matches the workflow files one to one (scripts/checks/ci-workflows.mjs
// names every rule, the live settings and the source of the times). The first test checks the real repository; the
// others prove each rule with a document, an entry or a workflow that breaks it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';
import {
  BRANCHES,
  COLUMNS,
  DEFAULT_BRANCH,
  DEPLOY_JOBS,
  DISABLED,
  RETIRED,
  WORKFLOWS,
  checkEntry,
  checkTable,
  checkTimes,
  columnsOf,
  digestOf,
  expectedLabels,
  formatTime,
  formatTotal,
  isCanceller,
  isManualOnly,
  overLimits,
  parseStarts,
  readLines,
  renderLines,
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

test('docs/ci-workflows.md matches every workflow file of the repository', (t) => {
  const md = fs.readFileSync(new URL('docs/ci-workflows.md', root), 'utf8');
  const files = repoFiles();
  assert.ok(Object.keys(files).length > 0);
  assert.deepEqual(checkTable(md, files), []);
  for (const file of DISABLED) assert.ok(file in files, `${file} of DISABLED exists`);
  for (const file of Object.keys(DEPLOY_JOBS)) assert.ok(file in files, `${file} of DEPLOY_JOBS exists`);
  for (const file of Object.keys(files)) assert.match(WORKFLOWS[file].digest, /^[0-9a-f]{16}$/, file);
  assert.deepEqual(BRANCHES, ['main', 'staging', 'develop']);
  assert.deepEqual(COLUMNS, ['PR', 'develop', 'staging', 'main']);
  assert.equal(DEFAULT_BRANCH, 'develop');
  for (const line of overLimits()) t.diagnostic(`over the limit: ${line}`);
});

test('the retired workflows stay gone, and every workflow the Hub starts after Review 1 takes the input head', () => {
  const files = repoFiles();
  assert.deepEqual(retiredProblems(files), []);
  for (const file of Object.keys(RETIRED)) assert.ok(!(file in WORKFLOWS), file);
  assert.ok(
    Object.values(WORKFLOWS).some((entry) => entry.develop.includes('PR after Review 1')),
    'a light workflow starts after Review 1',
  );
});

test('the real manual-only, disabled and skip-only workflows start nowhere automatically', () => {
  for (const [file, doc] of Object.entries(repoFiles())) {
    if (!isManualOnly(doc) && !DISABLED.has(file) && !isCanceller(doc)) continue;
    assert.deepEqual(columnsOf(WORKFLOWS[file]), [], file);
  }
});

// A small repository: a push and release workflow, a gate, a deploy with a check, a manual one, a canceller, a disabled
// deploy (prd.yml is in DISABLED), and a GitHub-managed workflow.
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
  'ship.yml': {
    on: { push: { branches: ['staging'] } },
    jobs: { check: { steps: [{ run: 'npm run lint' }] }, ship: { steps: [{ run: 'publish' }, { uses: 'x@v1' }] } },
  },
  'hand.yaml': { on: { workflow_dispatch: { inputs: { x: { type: 'string' } } } }, jobs: { a: {} } },
  'cancel.yml': CANCELLER,
  'prd.yml': { on: { push: { branches: ['main'] } }, jobs: { d: { if: "github.ref == 'refs/heads/main'" } } },
};
const NO = { main: '', staging: '', develop: '' };
const ENTRIES = {
  'build.yml': {
    name: 'Build',
    main: 'push + release PR',
    staging: '',
    develop: 'push + PR after Review 1',
    times: { PR: { checks: 2.1, n: 3 }, develop: { checks: 1.1, n: 2 }, main: null },
  },
  'gate.yml': {
    name: 'Gate',
    note: 'seconds',
    ...NO,
    develop: 'PR after Review 1 + schedule',
    times: { PR: { checks: 0.2, n: null, unknown: 'the number of runs' }, develop: { checks: 0.2, n: 9 } },
  },
  'ship.yml': { name: 'Ship', ...NO, staging: 'push', times: { staging: { checks: 0.9, deploy: 4.1, n: 5 } } },
  'dynamic/q': { name: 'Q (GitHub-managed)', ...NO, develop: 'PR', times: { PR: null } },
  'hand.yaml': { name: 'Hand', ...NO },
  'cancel.yml': { name: 'Cancel', ...NO },
  'prd.yml': { name: 'PRD', ...NO },
};
const DEPLOYS = { 'ship.yml': ['ship'] };
const OPTS = {
  deployJobs: DEPLOYS,
  workflows: Object.fromEntries(
    Object.entries(ENTRIES).map(([f, e]) => [f, FILES[f] ? { ...e, digest: digestOf(FILES[f]) } : e]),
  ),
};
const MD = `| Workflow | PR | develop | staging | main |
| :-- | --- | --- | --- | --- |
| [Build](../.github/workflows/build.yml) | 2.1 min | 1.1 min | – | not measured |
| [Gate](../.github/workflows/gate.yml) (seconds) | 0.2 min | 0.2 min | – | – |
| [Ship](../.github/workflows/ship.yml) | – | – | 0.9 min (4.1 min) | – |
| Q (GitHub-managed) | not measured | – | – | – |
| Total | ≥ 2.3 min | 1.3 min | 0.9 min | not measured |

Starts nothing by itself: \`hand.yaml\`, \`cancel.yml\`, \`prd.yml\`.
`;
const check = (text = MD, files = FILES, opts = OPTS) => checkTable(text, files, opts);
const withEntry = (file, change) => ({
  ...OPTS,
  workflows: { ...OPTS.workflows, [file]: { ...OPTS.workflows[file], ...change } },
});
const has = (errors, part) =>
  assert.ok(
    errors.some((e) => e.includes(part)),
    `${part} in ${JSON.stringify(errors)}`,
  );
const entry = (file, cells, doc = FILES[file]) => checkEntry(file, doc, { ...cells, digest: digestOf(doc) });

test('a correct document passes, also with padded cells', () => {
  assert.deepEqual(check(), []);
  assert.deepEqual(check(MD.replace('| 2.1 min |', '|   2.1 min     |')), []);
});

test('a document that does not show one table fails: indented, with a blank line, without a pipe or the line between', () => {
  has(check(MD.replace(/^\|/gm, '    |')), 'missing line: | Workflow | PR | develop | staging | main |');
  has(check(MD.replace('| [Gate]', '    | [Gate]')), 'unexpected line:     | [Gate]');
  has(check(MD.replace(/^\| (.*) \|$/gm, '$1')), 'unexpected line: Workflow | PR | develop | staging | main');
  has(check(MD.replace('| :-- |', '|\u00a0:-- |')), 'unexpected line: | \u00a0:-- |');
  has(check(MD.replace('| [Gate]', '\n| [Gate]')), 'a line repeats or is out of order');
  has(check(MD.replace('\n\nStarts', '\nStarts')), 'missing line: ');
  has(check(MD.replace('\n\nStarts', '\n\n    Starts')), 'unexpected line:     Starts');
  has(check(`\n${MD}`), 'a line repeats or is out of order');
  has(check(MD.replace('| not measured |\n| [Gate]', '| not measured\n| [Gate]')), 'unexpected line: | [Build]');
});

test('a changed time, bracket, total, name, link, header or order, a missing row and added text fail', () => {
  for (const [from, to] of [
    ['| 2.1 min |', '| 2.0 min |'],
    ['(4.1 min)', '4.1 min'],
    ['| 2.1 min |', '| (2.1 min) |'],
    ['≥ 2.3 min', '2.3 min'],
    ['| 1.3 min | 0.9 min |', '| 1.3 min | 5.0 min |'],
    ['[Build](', '[Other]('],
    ['workflows/build.yml', 'workflows/gone.yml'],
    ['| staging | main |', '| main | staging |'],
    ['| [Gate](../.github/workflows/gate.yml) (seconds) | 0.2 min | 0.2 min | – | – |\n', ''],
    [', `cancel.yml`', ''],
  ]) {
    assert.ok(MD.includes(from), from);
    assert.notDeepEqual(check(MD.replace(from, to)), [], `${from} -> ${to}`);
  }
  has(check(`# CI workflows\n\n${MD}`), 'unexpected line: # CI workflows');
  has(check(''), 'missing line: | Workflow | PR | develop | staging | main |');
  const row = '| Q (GitHub-managed) | not measured | – | – | – |\n';
  has(check(MD.replace(row, row + row)), 'a line repeats or is out of order');
});

test('a workflow file without an entry, or an entry without a file, fails', () => {
  has(check(MD, { ...FILES, 'new.yml': FILES['hand.yaml'] }), 'WORKFLOWS has no entry for new.yml');
  const { 'hand.yaml': _, ...rest } = FILES;
  has(check(MD, rest), 'WORKFLOWS entry hand.yaml has no file');
});

test('changed startup logic (trigger, branch, path, cron, input or job condition) fails', () => {
  const drift = (doc) => check(MD, { ...FILES, 'build.yml': doc });
  const build = FILES['build.yml'];
  has(drift({ ...build, on: { ...build.on, push: { branches: ['develop'] } } }), 'build.yml: triggers or job');
  has(drift({ ...build, on: { ...build.on, push: { branches: ['develop', 'main'], paths: ['a'] } } }), 'digest');
  has(drift({ ...build, on: { ...build.on, schedule: [{ cron: '1 * * * *' }] } }), 'digest');
  has(drift({ ...build, on: { ...build.on, workflow_dispatch: null } }), 'digest');
  has(drift({ ...build, jobs: { ...build.jobs, b: { if: "github.ref == 'refs/heads/main'" } } }), 'digest');
  has(drift({ ...build, jobs: { a: build.jobs.a } }), 'digest');
  has(check(MD, { ...FILES, 'cancel.yml': { ...CANCELLER, jobs: { cancel: { if: 'true' } } } }), 'cancel.yml');
});

test('manual-only, disabled and skip-only workflows marked as automatic fail', () => {
  has(entry('hand.yaml', { ...NO, develop: 'push' }), 'hand.yaml develop: the YAML gives ""');
  has(entry('prd.yml', { ...NO, main: 'push' }), 'prd.yml main: the YAML gives ""');
  has(entry('cancel.yml', { ...NO, staging: 'push + PR' }), 'cancel.yml staging: the YAML gives ""');
  has(entry('hand.yaml', { ...NO, main: 'manual' }), 'unknown label "manual"');
});

test('starts that contradict the YAML fail', () => {
  const build = ENTRIES['build.yml'];
  assert.deepEqual(entry('build.yml', build), []);
  assert.deepEqual(entry('gate.yml', ENTRIES['gate.yml']), []);
  has(entry('build.yml', { ...build, main: 'push + PR' }), 'build.yml main: the YAML gives');
  has(entry('build.yml', { ...build, develop: 'push' }), 'build.yml develop');
  has(entry('build.yml', { ...build, staging: 'push' }), 'build.yml staging: the YAML gives ""');
  has(entry('gate.yml', { ...ENTRIES['gate.yml'], develop: 'comment + schedule' }), 'gate.yml develop');
  has(entry('gate.yml', { ...ENTRIES['gate.yml'], main: 'schedule' }), 'gate.yml main');
  has(entry('build.yml', { ...build, main: 'push + push' }), 'a label repeats');
});

test('every place a workflow runs in has a time, and no other', () => {
  has(check(MD, FILES, withEntry('build.yml', { times: { PR: { checks: 2.1, n: 3 } } })), 'build.yml develop: no time');
  has(check(MD, FILES, withEntry('hand.yaml', { times: { main: null } })), 'hand.yaml main: a time, but nothing');
  has(check(MD, FILES, withEntry('dynamic/q', { times: undefined })), 'dynamic/q PR: no time');
});

test('a time is a positive number of minutes with one decimal, and has its number of runs or why it is unknown', () => {
  const times = (PR) => checkTimes('gate.yml', FILES['gate.yml'], { ...NO, develop: 'PR', times: { PR } });
  assert.deepEqual(times({ checks: 0.3, n: 4 }), []);
  for (const bad of [{}, { checks: 0 }, { checks: -1 }, { checks: 1.25 }, { checks: '1' + 'x' }]) {
    has(times(bad), 'a time is a number of minutes');
  }
  assert.deepEqual(times({ checks: 1, n: null, unknown: 'the number of runs' }), []);
  for (const n of [undefined, null, 0, 1.5]) has(times({ checks: 1, n }), 'a time needs its number of runs');
  has(times({ checks: 1, unknown: 'the number of runs' }), 'a time needs its number of runs');
  for (const unknown of ['', '   ', true]) {
    has(times({ checks: 1, n: null, unknown }), 'a time needs its number of runs');
  }
});

test('brackets belong to deployment jobs alone, and a deployment job checks nothing', () => {
  const ship = (jobs, time, ids = ['ship']) =>
    checkTimes('ship.yml', { jobs }, { ...NO, staging: 'push', times: { staging: time && { n: 1, ...time } } }, ids);
  const { check: lint, ship: publish } = FILES['ship.yml'].jobs;
  assert.deepEqual(ship({ lint, ship: publish }, { checks: 1, deploy: 2 }), []);
  assert.deepEqual(ship({ ship: publish }, { deploy: 2 }), []);
  assert.deepEqual(ship({ ship: {} }, null), []);
  has(ship({ lint }, { deploy: 2 }, []), 'brackets, but no deployment job');
  has(ship({ ship: publish }, { checks: 1, deploy: 2 }), 'every job is a deployment job');
  has(ship({ lint, ship: publish }, { deploy: 2 }), 'only a time in brackets, but a job that is no deployment job');
  has(ship({ lint }, { deploy: 2 }), 'the deployment job ship does not exist');
  for (const run of [
    'npm run lint',
    'npm run -s lint',
    'npm run format:md:check',
    'npm test',
    'npx eslint .',
    'npx tsc --noEmit',
    'npx playwright test e2e',
    'npx prettier . --check',
    'node --experimental-test-coverage --test x.mjs',
    'bash x/type-check.sh',
  ]) {
    has(ship({ ship: { steps: [{ run }] } }, { deploy: 2 }), 'so it is no deployment job');
  }
  for (const name of ['Smoke test', 'Verify the deployment', 'Lint', 'Check the links']) {
    has(ship({ ship: { steps: [{ name, run: 'x' }] } }, { deploy: 2 }), 'so it is no deployment job');
  }
  const plain = [{ name: 'Checkout', uses: 'x@v1' }, { run: 'npm ci' }, { run: 'npm run build:dev' }];
  assert.deepEqual(ship({ ship: { steps: plain } }, { deploy: 2 }), []);
  assert.deepEqual(checkTimes('none.yml', undefined, { ...NO }), []);
});

test('the total adds what counts, leaves brackets out and says when a time is missing', () => {
  assert.equal(formatTotal([{ checks: 0.1 }, { checks: 0.2 }, undefined]), '0.3 min');
  assert.equal(formatTotal([{ checks: 1, deploy: 5.8 }, { deploy: 9 }]), '1.0 min');
  assert.equal(formatTotal([{ checks: 1 }, null]), '≥ 1.0 min');
  assert.equal(formatTotal([null, { deploy: 2 }]), 'not measured');
  assert.equal(formatTotal([undefined, { deploy: 2 }]), '–');
});

test('overLimits names each run over 3 and each column over 10 minutes, brackets left out', () => {
  const at = (name, checks, deploy) => ({ name, times: { PR: { checks, deploy }, main: null } });
  assert.deepEqual(overLimits({ a: at('A', 3), b: at('B', 3), c: at('C', 3), d: at('D', 1, 9), e: { name: 'E' } }), []);
  assert.deepEqual(overLimits({ a: at('A', 3.1), b: at('B', 7) }), [
    'A, PR: 3.1 min, at most 3',
    'B, PR: 7.0 min, at most 3',
    'Total, PR: 10.1 min, at most 10',
  ]);
});

test('a cell shows its time, a deployment in brackets, a missing time or a dash', () => {
  assert.equal(formatTime({ checks: 6.6 }), '6.6 min');
  assert.equal(formatTime({ deploy: 5.8 }), '(5.8 min)');
  assert.equal(formatTime({ checks: 1, deploy: 5.8 }), '1.0 min (5.8 min)');
  assert.equal(formatTime(null), 'not measured');
  assert.equal(formatTime(undefined), '–');
});

test('renderLines leaves the line below the table out when every workflow starts by itself', () => {
  assert.equal(renderLines({ 'build.yml': ENTRIES['build.yml'] }).length, 4);
  assert.deepEqual(readLines(MD), renderLines(OPTS.workflows));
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

test('parseStarts reads labels or nothing, and columnsOf places them in the table', () => {
  assert.deepEqual([...parseStarts('').labels], []);
  assert.deepEqual([...parseStarts('push + PR').labels], ['push', 'PR']);
  assert.match(parseStarts('push, PR').error, /unknown label "push, PR"/);
  assert.deepEqual(columnsOf(ENTRIES['build.yml']), ['PR', 'develop', 'main']);
  assert.deepEqual(columnsOf({ ...NO, staging: 'release PR' }), ['staging']);
  assert.deepEqual(columnsOf({ ...NO, staging: 'nonsense' }), []);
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
