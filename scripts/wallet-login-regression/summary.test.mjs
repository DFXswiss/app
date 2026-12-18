// Tests of the verdict of summary.mjs with fake Playwright reports. Run:
//   node --test --experimental-test-coverage --test-coverage-lines=100 --test-coverage-branches=100 \
//     --test-coverage-functions=100 --test-coverage-include='scripts/wallet-login-regression/summary.mjs' \
//     scripts/wallet-login-regression/summary.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { KNOWN, OK, UNEXPECTED, casesOf, judge, main, verdict } from './summary.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'summary.mjs');

function result(status, message) {
  return { status, errors: message ? [{ message }] : [] };
}

function spec(title, { project = 'controls', outcome = 'expected', results = [result('passed')] } = {}) {
  return { title, tests: [{ projectName: project, status: outcome, results }] };
}

function report(specs, extra = {}) {
  return JSON.stringify({ suites: [{ file: 'x.spec.ts', specs: [], suites: [{ title: 'group', specs }] }], ...extra });
}

const KNOWN_F1A = spec('@strict #2225-F1a one Rabby shows no picker', {
  project: 'strict',
  outcome: 'unexpected',
  results: [result('failed', '\u001b[31mError: #2225-F1a: one Rabby is offered as ["Rabby Wallet","Rabby"]\u001b[39m')],
});

test('every case passed: 0', () => {
  const { code, lines } = verdict(report([spec('control: a'), spec('control: b')]));
  assert.equal(code, OK);
  assert.match(lines.at(-1), /2 cases, 2 passed, 0 known/);
});

test('only strict cases with their own diagnostic failed: 2', () => {
  const { code, lines } = verdict(report([spec('control: a'), KNOWN_F1A]));
  assert.equal(code, KNOWN);
  assert.ok(lines.some((l) => l.startsWith('known') && l.includes('#2225-F1a: one Rabby is offered')));
});

test('a known finding next to a failed control: 1', () => {
  const failedControl = spec('control: a', { outcome: 'unexpected', results: [result('failed', 'Error: boom')] });
  assert.equal(verdict(report([failedControl, KNOWN_F1A])).code, UNEXPECTED);
});

test('a strict case that failed with another message (the server went away): 1', () => {
  const crashed = spec('@strict #2225-F3 one record', {
    project: 'strict',
    outcome: 'unexpected',
    results: [result('failed', 'Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3101/login')],
  });
  const { code, lines } = verdict(report([crashed]));
  assert.equal(code, UNEXPECTED);
  assert.ok(lines.some((l) => l.includes('without its #2225-F3 diagnostic: Error: page.goto')));
});

test('a failed guard whose code frame shows the finding further down is no known finding: 1', () => {
  // the shape of Playwright 1.57's JSON report: the message ends with the code frame of the failing line
  const guard = spec('@strict #2225-F1b each wallet once', {
    project: 'strict',
    outcome: 'unexpected',
    results: [
      result(
        'failed',
        [
          'Error: two wallets show the wallet picker',
          '',
          'expect(received).toBeDefined()',
          '',
          'Received: undefined',
          '',
          '  70 |     const picker = await decided(page, wallets);',
          "> 71 |     expect(picker, 'two wallets show the wallet picker').toBeDefined();",
          '     |                                                         ^',
          '  72 |     expect(',
          '  73 |       picker,',
          '  74 |       `#2225-F1b: the picker of two wallets is ${JSON.stringify(picker)}`,',
        ].join('\n'),
      ),
    ],
  });
  const { code, lines } = verdict(report([guard]));
  assert.equal(code, UNEXPECTED);
  assert.ok(
    lines.some((l) => l.includes('without its #2225-F1b diagnostic: Error: two wallets show the wallet picker')),
  );

  // the same finding with its own first line and a code frame below still counts as known
  const own = spec('@strict #2225-F1b each wallet once', {
    project: 'strict',
    outcome: 'unexpected',
    results: [
      result(
        'failed',
        'Error: #2225-F1b: the picker is ["Rabby Wallet","MetaMask","Rabby"]\n\n> 74 |   `#2225-F1b: …`',
      ),
    ],
  });
  assert.equal(verdict(report([own])).code, KNOWN);
});

test('a strict case with the diagnostic of another finding: 1', () => {
  const wrong = spec('@strict #2225-F2 no second request', {
    project: 'strict',
    outcome: 'unexpected',
    results: [result('failed', 'Error: #2225-F3: one login sent two records')],
  });
  assert.equal(verdict(report([wrong])).code, UNEXPECTED);
});

test('a strict case without an id in its title, or that failed without a message: 1', () => {
  const noId = spec('@strict something', { outcome: 'unexpected', results: [result('failed', 'Error: x')] });
  const noMessage = spec('@strict #2225-F4 offline', { outcome: 'unexpected', results: [result('failed')] });
  assert.match(judge(casesOf(JSON.parse(report([noId])))[0]).reason, /without a #2225-F… id/);
  assert.equal(verdict(report([noMessage])).code, UNEXPECTED);
});

test('timed out, interrupted, skipped, flaky, missing and unknown statuses are never known or green', () => {
  const diagnostic = 'Error: #2225-F1a: x';
  const variants = [
    { outcome: 'unexpected', results: [result('timedOut', diagnostic)], reason: 'timed out' },
    { outcome: 'unexpected', results: [result('interrupted', diagnostic)], reason: 'interrupted' },
    { outcome: 'skipped', results: [result('skipped')], reason: 'skipped' },
    { outcome: 'skipped', results: [], reason: 'skipped' },
    { outcome: 'flaky', results: [result('failed', diagnostic), result('passed')], reason: 'flaky' },
    { outcome: 'unexpected', results: [], reason: 'status missing' },
    { outcome: 'unexpected', results: [result('passed')], reason: 'status passed' },
  ];
  for (const { reason, ...variant } of variants) {
    const c = casesOf(JSON.parse(report([spec('@strict #2225-F1a x', { project: 'strict', ...variant })])))[0];
    assert.equal(judge(c).kind, 'unexpected', reason);
    assert.match(judge(c).reason, new RegExp(reason.split(' ')[0]));
  }
});

test('a run error (a web server that did not start) is never known or green', () => {
  const text = report([KNOWN_F1A], { errors: [{ message: 'Error: Process from config.webServer exited early.' }] });
  const { code, lines } = verdict(text);
  assert.equal(code, UNEXPECTED);
  assert.ok(lines.includes('ERROR   run: Error: Process from config.webServer exited early.'));
  assert.equal(verdict(JSON.stringify({ suites: [], errors: ['plain text error'] })).code, UNEXPECTED);
});

test('a missing, empty, unreadable or non-object report, or one without cases: 1', () => {
  assert.equal(verdict(undefined).code, UNEXPECTED);
  assert.equal(verdict('  \n').code, UNEXPECTED);
  assert.match(verdict('{"suites": [').lines[0], /^unreadable report/);
  assert.equal(verdict('null').code, UNEXPECTED);
  assert.equal(verdict('42').code, UNEXPECTED);
  const empty = verdict(JSON.stringify({ suites: [] }));
  assert.equal(empty.code, UNEXPECTED);
  assert.equal(empty.lines.at(-1), 'no case ran');
  assert.equal(verdict(JSON.stringify({})).code, UNEXPECTED);
});

test('cases keep their file, and a spec without file or title still counts', () => {
  const cases = casesOf({ suites: [{ specs: [{ title: 't', tests: [{ status: 'expected', results: [] }] }] }] });
  assert.deepEqual(
    cases.map((c) => [c.title, c.project, c.status]),
    [['?: t', '', 'missing']],
  );
  const legacyError = casesOf({
    suites: [{ title: 'f', specs: [{ title: 'u', tests: [{ results: [{ status: 'failed', error: {} }] }] }] }],
  });
  assert.deepEqual(legacyError[0].errors, ['']);
  const nested = casesOf({
    suites: [
      {
        suites: [
          {
            file: 'a.spec.ts',
            specs: [{ title: 'in a file', tests: [{ results: [{ status: 'failed', errors: [null] }] }] }],
          },
          { title: 'b', specs: [{ title: 'in a titled suite', tests: [{ results: [] }] }, { title: 'no tests' }] },
        ],
      },
    ],
  });
  assert.deepEqual(
    nested.map((c) => [c.title, c.errors]),
    [
      ['a.spec.ts: in a file', ['']],
      ['b: in a titled suite', []],
    ],
  );
});

test('the summary goes to the console unless another printer is given', () => {
  const log = console.log;
  const printed = [];
  console.log = (text) => printed.push(text);
  try {
    assert.equal(main(undefined), UNEXPECTED);
  } finally {
    console.log = log;
  }
  assert.match(printed[0], /no report/);
});

test('the command line prints the summary and exits with the verdict', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wallet-login-summary-'));
  try {
    const file = path.join(dir, 'report.json');
    fs.writeFileSync(file, report([spec('control: a'), KNOWN_F1A]));
    const printed = [];
    assert.equal(
      main(file, (text) => printed.push(text)),
      KNOWN,
    );
    assert.match(printed[0], /known #2225 findings/);
    assert.equal(
      main(undefined, () => undefined),
      UNEXPECTED,
    );

    const known = spawnSync(process.execPath, [SCRIPT, file], { encoding: 'utf8' });
    assert.equal(known.status, KNOWN);
    assert.match(known.stdout, /1 known #2225 findings/);

    const missing = spawnSync(process.execPath, [SCRIPT, path.join(dir, 'none.json')], { encoding: 'utf8' });
    assert.equal(missing.status, UNEXPECTED);
    assert.match(missing.stdout, /no report/);

    const noArgument = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
    assert.equal(noArgument.status, UNEXPECTED);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
