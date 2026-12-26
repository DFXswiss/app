'use strict';

// Run by e2e-stack/specs/test-runs.unit.spec.ts, so by the light checks of every pull request.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { linesOf, main } = require('./job-runs');
const { DEFINITION } = require('./list');

const JOB_RUNS = path.join(__dirname, 'job-runs.js');
const RUNS = [
  { name: 'e2e/payment chain', files: ['buy-payment-chain.spec.ts', 'sell-payment-chain.spec.ts'] },
  { name: 'e2e/invoices and sepa', files: ['sepa-misc.spec.ts', 'shared/invoices.spec.ts'] },
  { name: 'e2e/empty', files: [] },
  { name: 'e2e/by command', command: 'echo' },
  { name: 'visual/kyc', files: ['kyc-tax-residence.spec.ts'] },
  { name: 'visual/buy and sell', files: ['fiat-balance.spec.ts', 'buy-payment-chain.spec.ts'] },
  { name: 'jest/account', tests: ['account.'] },
];
const START = 1798300800.25; // 2026-12-26T16:00:00.250Z
const RAN = '\n  2 passed (1.2m)\n';

// A checkout with runs.json and the output of a test step.
function checkout(t, output = RAN) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-job-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  fs.mkdirSync(path.join(root, path.dirname(DEFINITION)), { recursive: true });
  fs.writeFileSync(path.join(root, DEFINITION), JSON.stringify({ runs: RUNS }));
  fs.writeFileSync(path.join(root, 'tests.log'), output);
  return root;
}

const argsOf = (root, changes = {}) =>
  Object.entries({
    '--group': 'e2e',
    '--files': 'buy-payment-chain.spec.ts sell-payment-chain.spec.ts shared/invoices.spec.ts',
    '--start': String(START),
    '--end': String(START + 125.5),
    '--cores': '4',
    '--outcome': 'success',
    '--log': path.join(root, 'tests.log'),
    ...changes,
  }).flat();

const call = (root, changes) => {
  const out = [];
  const code = main(argsOf(root, changes), { root, log: (line) => out.push(line) });
  return { code, out };
};

test('a run whose files all ran gets one line in the form of start.js; a run that ran in part gets none', (t) => {
  const root = checkout(t);
  assert.deepEqual(call(root), {
    code: 0,
    out: [
      'test-run 2026-12-26T16:00:00Z 125.500 4 pass e2e/payment chain',
      'ran only in part, so no line: e2e/invoices and sepa (1 of 2 files)',
      '1 test runs ran completely in this job.',
    ],
  });
  assert.deepEqual(call(root, { '--outcome': 'failure', '--files': 'sepa-misc.spec.ts shared/invoices.spec.ts' }), {
    code: 0,
    out: [
      'test-run 2026-12-26T16:00:00Z 125.500 4 fail e2e/invoices and sepa',
      '1 test runs ran completely in this job.',
    ],
  });
});

test('only the runs of the group of the job count, and a run without files never does', () => {
  const at = new Date(START * 1000);
  const job = { files: ['kyc-tax-residence.spec.ts', 'buy-payment-chain.spec.ts'], start: at, seconds: 1, cores: '2' };
  assert.deepEqual(linesOf(RUNS, { ...job, group: 'visual', isPassed: true }), {
    lines: ['test-run 2026-12-26T16:00:00Z 1.000 2 pass visual/kyc'],
    partly: ['visual/buy and sell (1 of 2 files)'],
  });
  assert.deepEqual(linesOf(RUNS, { ...job, group: 'e2e', isPassed: false }), {
    lines: [],
    partly: ['e2e/payment chain (1 of 2 files)'],
  });
  assert.deepEqual(linesOf(RUNS, { ...job, files: [], group: 'e2e', isPassed: true }), { lines: [], partly: [] });
});

test('a step that was cancelled, skipped or did not start names no run', (t) => {
  const root = checkout(t);
  for (const outcome of ['cancelled', 'skipped', '']) {
    assert.deepEqual(call(root, { '--outcome': outcome, '--start': '', '--end': '' }), {
      code: 0,
      out: [`The tests of this job did not end (${JSON.stringify(outcome)}): no test run is named.`],
    });
  }
});

test('an output without a test that ran, or no output at all, names no run, also after a failure', (t) => {
  const none = ['The output of the tests shows no test that ran: no test run is named.'];
  const root = checkout(t, 'Error: the stack did not come up\n');
  for (const outcome of ['success', 'failure'])
    assert.deepEqual(call(root, { '--outcome': outcome }), { code: 0, out: none });
  assert.deepEqual(call(root, { '--log': path.join(root, 'gone.log') }), { code: 0, out: none });
  const unreadable = checkout(t, '   at /work/specs/buy.spec.ts:12\n');
  assert.equal(
    call(unreadable, { '--outcome': 'failure' }).out[0],
    'test-run 2026-12-26T16:00:00Z 125.500 4 fail e2e/payment chain',
  );
});

test('refuses a wrong call', (t) => {
  const root = checkout(t);
  const usage = [
    'usage: job-runs.js --group <group> --files <files> --start <start> --end <end> --cores <cores> --outcome <outcome> --log <log>',
  ];
  for (const changes of [{ '--group': 'jest' }, { '--group': 'other' }, { '--log': undefined }]) {
    const args = argsOf(root, changes).filter((value) => value !== undefined);
    const out = [];
    assert.equal(main(args, { root, log: (line) => out.push(line) }), 2);
    assert.deepEqual(out, usage);
  }
  const out = [];
  assert.equal(main([...argsOf(root), '--more', 'x'], { root, log: (line) => out.push(line) }), 2);
  assert.deepEqual(out, usage);
  const times = ['usage: --start and --end are times in seconds since 1970, the end not before the start'];
  for (const changes of [{ '--start': 'now' }, { '--end': '1e9' }, { '--end': String(START - 1) }, { '--start': '' }]) {
    assert.deepEqual(call(root, changes), { code: 2, out: times });
  }
  for (const cores of ['0', '', 'four', '2.5']) {
    assert.deepEqual(call(root, { '--cores': cores }), {
      code: 2,
      out: ['usage: --cores is the number of cores of the machine (nproc)'],
    });
  }
});

test('started as a program it reads runs.json beside it and ends with the code of the call', (t) => {
  const root = checkout(t);
  const good = spawnSync(process.execPath, [JOB_RUNS, ...argsOf(root, { '--files': 'no-run.spec.ts' })], {
    encoding: 'utf8',
  });
  assert.equal(good.status, 0);
  assert.equal(good.stdout, '0 test runs ran completely in this job.\n');
  assert.equal(spawnSync(process.execPath, [JOB_RUNS]).status, 2);
});
