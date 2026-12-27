'use strict';

// Run by e2e-stack/specs/test-runs.unit.spec.ts, so by the light checks of every pull request.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { gatesOf, linesOf, testsVerdict, unattributedOf, verdictsOf, main } = require('./job-runs');
const { DEFINITION } = require('./list');

const JOB_RUNS = path.join(__dirname, 'job-runs.js');
const RUNS = [
  { name: 'e2e/payment chain', files: ['buy-payment-chain.spec.ts', 'sell-payment-chain.spec.ts'] },
  { name: 'e2e/invoices and sepa', files: ['sepa-misc.spec.ts', 'shared/invoices.spec.ts'] },
  { name: 'e2e/kyc', files: ['kyc.spec.ts'] },
  { name: 'e2e/empty', files: [] },
  { name: 'e2e/by command', command: 'echo' },
  { name: 'visual/kyc', files: ['kyc-tax-residence.spec.ts'] },
  { name: 'visual/buy and sell', files: ['fiat-balance.spec.ts', 'buy-payment-chain.spec.ts'] },
  { name: 'jest/account', tests: ['account.'] },
];
const START = 1798300800.25; // 2026-12-26T16:00:00.250Z
const FILES = 'buy-payment-chain.spec.ts sell-payment-chain.spec.ts shared/invoices.spec.ts';

// A test of Playwright's json report: its status and the statuses of its results.
const result = (status) => ({ status });
const passed = { status: 'expected', results: [result('passed')] };
const failed = { status: 'unexpected', results: [result('failed')] };
const timedOut = { status: 'unexpected', results: [result('timedOut')] };
const skipped = { status: 'skipped', results: [result('skipped')] };
const interrupted = { status: 'skipped', results: [result('interrupted')] };
const notStarted = { status: 'skipped', results: [] };
const spec = (file, ...tests) => ({ title: file, file, tests });
// A report as the json reporter writes it: one suite per file, describe blocks as nested suites.
const reportOf = (specs, extra = {}) => ({
  suites: specs.map((one) => ({ title: one.file, file: one.file, suites: [{ title: 'a', specs: [one] }] })),
  errors: [],
  ...extra,
});
const ALL_PASSED = reportOf([
  spec('buy-payment-chain.spec.ts', passed),
  spec('sell-payment-chain.spec.ts', passed, skipped),
  spec('shared/invoices.spec.ts', passed),
]);
const ALL_GATES = 'pass buy-payment-chain.spec.ts\npass sell-payment-chain.spec.ts\npass shared/invoices.spec.ts\n';

// A checkout with runs.json, the report of a test step and the results of its route gate.
function checkout(t, report = ALL_PASSED, gates = ALL_GATES) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-job-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  fs.mkdirSync(path.join(root, path.dirname(DEFINITION)), { recursive: true });
  fs.writeFileSync(path.join(root, DEFINITION), JSON.stringify({ runs: RUNS }));
  fs.writeFileSync(path.join(root, 'results.json'), typeof report === 'string' ? report : JSON.stringify(report));
  fs.writeFileSync(path.join(root, 'route-gate.txt'), gates);
  return root;
}

const argsOf = (root, changes = {}) =>
  Object.entries({
    '--group': 'e2e',
    '--files': FILES,
    '--start': String(START),
    '--end': String(START + 125.5),
    '--cores': '4',
    '--outcome': 'success',
    '--report': path.join(root, 'results.json'),
    '--gates': path.join(root, 'route-gate.txt'),
    ...changes,
  })
    .filter(([, value]) => value !== undefined)
    .flat();

const call = (root, changes) => {
  const out = [];
  const code = main(argsOf(root, changes), { root, log: (line) => out.push(line) });
  return { code, out };
};

const PAYMENT_PASS = 'test-run 2026-12-26T16:00:00Z 125.500 4 pass e2e/payment chain';
const PAYMENT_FAIL = 'test-run 2026-12-26T16:00:00Z 125.500 4 fail e2e/payment chain';

test('a run whose files all ran gets one line in the form of start.js; a run that ran in part gets none', (t) => {
  assert.deepEqual(call(checkout(t)), {
    code: 0,
    out: [
      PAYMENT_PASS,
      'did not run completely, so no line: e2e/invoices and sepa (1 of 2 files)',
      '1 test runs ran completely in this job.',
    ],
  });
});

test('two files requested but only one executed: no line for their run', (t) => {
  const report = reportOf([spec('buy-payment-chain.spec.ts', passed), spec('shared/invoices.spec.ts', passed)]);
  assert.deepEqual(call(checkout(t, report)).out, [
    'did not run completely, so no line: e2e/payment chain (1 of 2 files)',
    'did not run completely, so no line: e2e/invoices and sepa (1 of 2 files)',
    '0 test runs ran completely in this job.',
  ]);
});

test('a file that never started, was interrupted or ran no test withholds the line of its run', (t) => {
  for (const sell of [[notStarted], [passed, notStarted], [passed, interrupted], [skipped], []]) {
    const report = reportOf([spec('buy-payment-chain.spec.ts', passed), spec('sell-payment-chain.spec.ts', ...sell)]);
    assert.equal(
      call(checkout(t, report)).out[0],
      'did not run completely, so no line: e2e/payment chain (1 of 2 files)',
    );
  }
});

test('a red run turns no other run red, and a failed or timed out test of its own makes it fail', (t) => {
  const report = reportOf([
    spec('buy-payment-chain.spec.ts', passed),
    spec('sell-payment-chain.spec.ts', passed),
    spec('sepa-misc.spec.ts', passed, timedOut),
    spec('shared/invoices.spec.ts', passed),
    spec('kyc.spec.ts', failed),
  ]);
  const gates = `${ALL_GATES}pass sepa-misc.spec.ts\npass kyc.spec.ts\n`;
  const files = `${FILES} sepa-misc.spec.ts kyc.spec.ts`;
  assert.deepEqual(call(checkout(t, report, gates), { '--files': files, '--outcome': 'failure' }).out, [
    PAYMENT_PASS,
    'test-run 2026-12-26T16:00:00Z 125.500 4 fail e2e/invoices and sepa',
    'test-run 2026-12-26T16:00:00Z 125.500 4 fail e2e/kyc',
    '3 test runs ran completely in this job.',
  ]);
});

test('a failing route gate makes the run fail; a gate that did not run withholds its line', (t) => {
  const failing = 'pass buy-payment-chain.spec.ts\nfail sell-payment-chain.spec.ts\n';
  assert.equal(call(checkout(t, ALL_PASSED, failing)).out[0], PAYMENT_FAIL);
  const withheld = 'did not run completely, so no line: e2e/payment chain (1 of 2 files)';
  assert.equal(call(checkout(t, ALL_PASSED, 'pass buy-payment-chain.spec.ts\nok sell\n')).out[0], withheld);
  assert.equal(
    call(checkout(t), { '--gates': path.join(os.tmpdir(), 'no-such-gate-file') }).out[0],
    withheld.replace('1 of', '0 of'),
  );
});

test('a file Playwright could not load ran and failed, as start.js counts it', (t) => {
  const report = reportOf([spec('buy-payment-chain.spec.ts', passed)], {
    errors: [{ message: 'SyntaxError', location: { file: '/work/specs/sell-payment-chain.spec.ts', line: 3 } }],
  });
  assert.equal(call(checkout(t, report), { '--outcome': 'failure' }).out[0], PAYMENT_FAIL);
});

const KYC_PASS = 'test-run 2026-12-26T16:00:00Z 125.500 4 pass e2e/kyc';
const KYC_FAIL = 'test-run 2026-12-26T16:00:00Z 125.500 4 fail e2e/kyc';
const OUTSIDE = (why) => `The tests of this job failed through ${why}: no run of it gets a green line.`;
const ERROR_OUTSIDE = OUTSIDE('an error outside its spec files');

test('an error outside every file makes the only run of the job fail, although all its tests passed', (t) => {
  const report = reportOf([spec('kyc.spec.ts', passed, skipped)], { errors: [{ message: 'worker teardown' }] });
  assert.deepEqual(
    call(checkout(t, report, 'pass kyc.spec.ts\n'), { '--files': 'kyc.spec.ts', '--outcome': 'failure' }),
    {
      code: 0,
      out: [ERROR_OUTSIDE, KYC_FAIL, '1 test runs ran completely in this job.'],
    },
  );
});

test('an error outside every file withholds each green line of several runs; a run red by its own file stays fail', (t) => {
  const report = reportOf(
    [
      spec('buy-payment-chain.spec.ts', passed),
      spec('sell-payment-chain.spec.ts', passed),
      spec('kyc.spec.ts', failed),
    ],
    { errors: [{ message: 'global teardown', location: { file: '/work/global-teardown.ts', line: 9 } }] },
  );
  const gates = `${ALL_GATES}pass kyc.spec.ts\n`;
  const files = 'buy-payment-chain.spec.ts sell-payment-chain.spec.ts kyc.spec.ts';
  assert.deepEqual(call(checkout(t, report, gates), { '--files': files, '--outcome': 'failure' }).out, [
    ERROR_OUTSIDE,
    KYC_FAIL,
    'the failure outside its files may be its own, so no line: e2e/payment chain',
    '1 test runs ran completely in this job.',
  ]);
});

test('an error in one file concerns only its own run, and the other run of the job stays pass', (t) => {
  const report = reportOf(
    [
      spec('buy-payment-chain.spec.ts', passed),
      spec('sell-payment-chain.spec.ts', passed),
      spec('kyc.spec.ts', passed),
    ],
    { errors: [{ message: 'afterAll', location: { file: '/work/specs/kyc.spec.ts', line: 40 } }] },
  );
  const gates = `${ALL_GATES}pass kyc.spec.ts\n`;
  const files = 'buy-payment-chain.spec.ts sell-payment-chain.spec.ts kyc.spec.ts';
  assert.deepEqual(call(checkout(t, report, gates), { '--files': files, '--outcome': 'failure' }).out, [
    PAYMENT_PASS,
    KYC_FAIL,
    '2 test runs ran completely in this job.',
  ]);
});

test('a failed test step without a failed file leaves no green line', (t) => {
  const step = OUTSIDE('a failed test step without a failed file');
  assert.deepEqual(call(checkout(t), { '--outcome': 'failure' }).out, [
    step,
    'did not run completely, so no line: e2e/invoices and sepa (1 of 2 files)',
    'the failure outside its files may be its own, so no line: e2e/payment chain',
    '0 test runs ran completely in this job.',
  ]);
  const report = reportOf([spec('kyc.spec.ts', passed)]);
  const root = checkout(t, report, 'pass kyc.spec.ts\n');
  assert.deepEqual(call(root, { '--files': 'kyc.spec.ts', '--outcome': 'failure' }).out[1], KYC_FAIL);
  assert.deepEqual(call(root, { '--files': 'kyc.spec.ts' }).out[0], KYC_PASS);
});

test('a failure lies outside the files when its error has no place in one of them or the stats count more', () => {
  const files = ['kyc.spec.ts'];
  const pass = new Map([['kyc.spec.ts', 'pass']]);
  const fail = new Map([['kyc.spec.ts', 'fail']]);
  const judge = (report, verdicts = pass, outcome = 'success') =>
    unattributedOf(files, { report, dir: 'specs', verdicts, outcome });
  assert.equal(judge({}), null);
  assert.equal(judge(reportOf([spec('kyc.spec.ts', passed)], { stats: { unexpected: 0 } })), null);
  assert.equal(judge({ errors: [{ location: { line: 1 } }] }), 'an error outside its spec files');
  assert.equal(
    judge({ errors: [{ location: { file: '/work/specs/other.spec.ts' } }] }),
    'an error outside its spec files',
  );
  assert.equal(judge({ errors: [{ location: { file: '/work/e2e/kyc.spec.ts' } }] }), 'an error outside its spec files');
  assert.equal(judge({ errors: [{ location: { file: '/work/specs/kyc.spec.ts' } }] }, fail, 'failure'), null);
  const counted = reportOf([spec('kyc.spec.ts', failed)], { stats: { unexpected: 2 } });
  assert.equal(judge(counted, fail, 'failure'), 'a failed test outside its spec files');
  assert.equal(judge({ ...counted, stats: { unexpected: 1 } }, fail, 'failure'), null);
  assert.equal(judge({}, pass, 'failure'), 'a failed test step without a failed file');
});

test('only the runs of the group of the job count, and a run without files never does', () => {
  const at = new Date(START * 1000);
  const job = { start: at, seconds: 1, cores: '2' };
  const verdicts = new Map([
    ['kyc-tax-residence.spec.ts', 'pass'],
    ['buy-payment-chain.spec.ts', 'pass'],
  ]);
  assert.deepEqual(linesOf(RUNS, { ...job, group: 'visual', verdicts }), {
    lines: ['test-run 2026-12-26T16:00:00Z 1.000 2 pass visual/kyc'],
    partly: ['visual/buy and sell (1 of 2 files)'],
    withheld: [],
  });
  assert.deepEqual(linesOf(RUNS, { ...job, group: 'e2e', verdicts }), {
    lines: [],
    partly: ['e2e/payment chain (1 of 2 files)'],
    withheld: [],
  });
  assert.deepEqual(linesOf(RUNS, { ...job, group: 'e2e', verdicts: new Map() }), {
    lines: [],
    partly: [],
    withheld: [],
  });
});

test('the verdict of a file comes from its own tests, and of the visual group without a route gate', () => {
  assert.equal(testsVerdict([passed, skipped]), 'pass');
  assert.equal(testsVerdict([{ status: 'flaky', results: [result('failed'), result('passed')] }]), 'pass');
  assert.equal(testsVerdict([{ status: 'expected' }]), null);
  assert.equal(testsVerdict([]), null);
  // Two describe blocks of one file at the top level of its suite: the tests of both count for the file.
  const report = {
    suites: [
      { title: 'x', specs: [spec('kyc-tax-residence.spec.ts', passed), spec('kyc-tax-residence.spec.ts', failed)] },
    ],
  };
  assert.deepEqual(
    verdictsOf(['kyc-tax-residence.spec.ts', 'gone.spec.ts'], { report, dir: 'e2e', gates: null }),
    new Map([
      ['kyc-tax-residence.spec.ts', 'fail'],
      ['gone.spec.ts', null],
    ]),
  );
  assert.deepEqual(verdictsOf(['a.spec.ts'], { report: {}, dir: 'e2e', gates: null }), new Map([['a.spec.ts', null]]));
  assert.deepEqual(
    gatesOf('pass a.spec.ts\n\nfail b.spec.ts\npass\n'),
    new Map([
      ['a.spec.ts', 'pass'],
      ['b.spec.ts', 'fail'],
    ]),
  );
});

test('the visual group judges its files by the report alone and takes no --gates', (t) => {
  const report = reportOf([spec('kyc-tax-residence.spec.ts', passed), spec('fiat-balance.spec.ts', failed)]);
  const root = checkout(t, report);
  const files = 'kyc-tax-residence.spec.ts fiat-balance.spec.ts buy-payment-chain.spec.ts';
  assert.deepEqual(call(root, { '--group': 'visual', '--files': files, '--gates': undefined }).out, [
    'test-run 2026-12-26T16:00:00Z 125.500 4 pass visual/kyc',
    'did not run completely, so no line: visual/buy and sell (1 of 2 files)',
    '1 test runs ran completely in this job.',
  ]);
});

test('a step that was cancelled, skipped or did not start names no run', (t) => {
  const root = checkout(t);
  for (const outcome of ['cancelled', 'skipped', '', 'toString']) {
    assert.deepEqual(call(root, { '--outcome': outcome, '--start': '', '--end': '' }), {
      code: 0,
      out: [`The tests of this job did not end (${JSON.stringify(outcome)}): no test run is named.`],
    });
  }
});

test('no report, or one that cannot be read, names no run, also after a failure', (t) => {
  const none = ['The tests wrote no readable report of Playwright: no test run is named.'];
  for (const report of ['{"suites": [', 'null', '7']) {
    for (const outcome of ['success', 'failure']) {
      assert.deepEqual(call(checkout(t, report), { '--outcome': outcome }), { code: 0, out: none });
    }
  }
  const root = checkout(t);
  assert.deepEqual(call(root, { '--report': path.join(root, 'gone.json') }), { code: 0, out: none });
});

test('refuses a wrong call', (t) => {
  const root = checkout(t);
  const usage = [
    'usage: job-runs.js --group <group> --files <files> --start <start> --end <end> --cores <cores> --outcome <outcome> --report <report> [--gates <gates>, for the group e2e and there required]',
  ];
  const wrong = [
    { '--group': 'jest' },
    { '--group': 'other' },
    { '--group': 'toString' },
    { '--report': undefined },
    { '--gates': undefined },
    { '--group': 'visual' },
  ];
  for (const changes of wrong) {
    const out = [];
    assert.equal(main(argsOf(root, changes), { root, log: (line) => out.push(line) }), 2);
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
