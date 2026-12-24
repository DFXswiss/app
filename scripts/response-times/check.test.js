'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { describe, test } = require('node:test');
const { MAX_AGE_HOURS, main } = require('./check');

const NOW = Date.parse('2026-01-31T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;
const hoursAgo = (hours) => new Date(NOW - hours * HOUR_MS).toISOString();
const HEADER = 'endpoint,duration_ms,measured_at';
const csv = (...rows) => `${[HEADER, ...rows].join('\n')}\n`;
const ROUTER = "export const Routes = [{ path: '/a', element: <A /> }, { path: '/b/:id', element: <B /> }];\n";
const A = `/a,12.3,${hoursAgo(1)}`;

// Judges a router and a file (none: no such file) in a directory of their own.
function run({ text, router = ROUTER, args }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'response-times-check-'));
  try {
    fs.mkdirSync(path.join(root, 'src'));
    fs.mkdirSync(path.join(root, 'docs'));
    if (router !== undefined) fs.writeFileSync(path.join(root, 'src', 'App.tsx'), router);
    if (text !== undefined) fs.writeFileSync(path.join(root, 'docs', 'response-times.csv'), text);
    const output = [];
    const code = main(args ?? ['--root', root], { log: (line) => output.push(line), now: NOW });
    return { code, verdict: output[0], report: output.join('\n') };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe('the verdict on the file', () => {
  test('passes when every page has a measurement within the limit, and names until when', () => {
    const { code, verdict } = run({ text: csv(A, `/b/{id},45.0,${hoursAgo(2)}`) });

    assert.equal(code, 0);
    assert.equal(verdict, 'All 2 pages measured within 72 h, 0 over 100 ms; valid until 2026-02-03T10:00:00.000Z');
  });

  test('the limit is 72 hours without a margin: exactly 72 hours pass, a millisecond more does not', () => {
    assert.equal(MAX_AGE_HOURS, 72);
    const atLimit = NOW - 72 * HOUR_MS;

    assert.equal(run({ text: csv(A, `/b/{id},45.0,${new Date(atLimit).toISOString()}`) }).code, 0);
    const { code, verdict, report } = run({ text: csv(A, `/b/{id},45.0,${new Date(atLimit - 1).toISOString()}`) });
    assert.equal(code, 1);
    assert.equal(verdict, '2 pages: 1 older than 72 h; 0 over 100 ms');
    assert.match(report, /## Pages older than 72 h\n\n- \/b\/\{id\}\n/);
  });

  test('a value over 100 ms is never red, and is named in a green and in a red report', () => {
    const slow = `/b/{id},2345.6,${hoursAgo(2)}`;
    const passed = run({ text: csv(A, slow) });
    const failed = run({ text: csv('/a,0,0', slow) });

    assert.equal(passed.code, 0);
    assert.equal(failed.code, 1);
    for (const { report, verdict } of [passed, failed]) {
      assert.match(verdict, /1 over 100 ms/);
      assert.ok(report.includes(`- /b/{id}: 2345.6 ms, ${hoursAgo(2)}`), report);
    }
  });

  for (const [what, rows, reason] of [
    ['a page without a row', [A], 'without a row'],
    ['a page never measured (0,0)', [A, '/b/{id},0,0'], 'not measured'],
    ['an empty row', [A, '/b/{id},,'], 'unreadable'],
    ['a value of 0 without a time', [A, '/b/{id},0.0,0'], 'unreadable'],
    ['a time without a value', [A, `/b/{id},,${hoursAgo(1)}`], 'unreadable'],
    ['a value without a time', [A, '/b/{id},12.0,'], 'unreadable'],
    ['a value that is no number', [A, `/b/{id},fast,${hoursAgo(1)}`], 'unreadable'],
    ['a further column', [A, `/b/{id},12.0,${hoursAgo(1)},200`], 'unreadable'],
    ['a day that does not exist', [A, '/b/{id},12.0,2025-02-30T00:00:00.000Z'], 'unreadable'],
    ['two rows of one page', [A, `/b/{id},12.0,${hoursAgo(1)}`, `/b/{id},12.0,${hoursAgo(1)}`], 'unreadable'],
    ['a time in the future', [A, `/b/{id},12.0,${new Date(NOW + 1).toISOString()}`], 'in the future'],
  ]) {
    test(`${what} is red`, () => {
      const { code, verdict, report } = run({ text: csv(...rows) });

      assert.equal(code, 1);
      assert.equal(verdict, `2 pages: 1 ${reason}; 0 over 100 ms`);
      assert.match(report, new RegExp(`## Pages ${reason}\\n\\n- /b/\\{id\\}\\n`));
    });
  }

  test('no file is red', () => {
    const { code, verdict } = run({});

    assert.equal(code, 1);
    assert.equal(verdict, 'No file docs/response-times.csv: 2 pages not measured');
  });

  test('another header, a line that is no row and a cut last line are red, named by their number only', () => {
    const text = `endpoint,ms\n${A}\n##[error]::warning::forged\n/b/{id},45.0,${hoursAgo(1)}`;
    const { code, verdict, report } = run({ text });

    assert.equal(code, 1);
    assert.equal(verdict, '2 pages: 1 without a row, 3 unreadable lines; 0 over 100 ms');
    assert.match(report, /- line 1\n- line 3\n- line 4\n/);
    assert.doesNotMatch(report, /forged/);
  });

  test('a row whose page left the code is named and not red', () => {
    const { code, report } = run({ text: csv(A, `/b/{id},45.0,${hoursAgo(1)}`, '/old,0,0') });

    assert.equal(code, 0);
    assert.match(report, /## Rows without a page in the code[^\n]*\n\n- \/old/);
  });

  test('the verdict fits a commit status whatever the counts are', () => {
    const names = Array.from({ length: 999 }, (_, index) => `/p${index}`);
    const router = `export const Routes = [${names.map((name) => `{ path: '${name}', element: <P /> }`).join(', ')}];`;
    const rows = names.map((name, index) => {
      if (index < 100) return undefined;
      if (index < 200) return `${name},0,0`;
      if (index < 300) return `${name},x,x`;
      return `${name},120.0,${index < 600 ? hoursAgo(-1) : hoursAgo(80)}`;
    });
    const { verdict } = run({ router, text: csv(...rows.filter(Boolean)) });

    assert.equal(
      verdict,
      '999 pages: 100 without a row, 100 not measured, 100 unreadable, 300 in the future, 399 older than 72 h; ' +
        '699 over 100 ms',
    );
    assert.ok(verdict.length <= 140, String(verdict.length));
  });
});

describe('what cannot be judged', () => {
  test('a router that is missing, holds no page or cannot be read ends with exit code 2', () => {
    for (const router of [null, 'export const Routes = [];', 'export const Routes = read();']) {
      const { code, verdict } = run({ router: router ?? '', text: csv(A) });

      assert.equal(code, 2);
      assert.equal(verdict, 'Not judged: the routes in src/App.tsx cannot be read');
    }
  });

  test('another argument ends with exit code 2', () => {
    for (const args of [['--root'], ['--all'], ['--root', 'x', 'y']]) assert.equal(run({ args }).code, 2);
  });

  test('without an argument it judges this repository and ends with its own exit code', () => {
    const result = spawnSync(process.execPath, [path.join(__dirname, 'check.js')], { encoding: 'utf8' });

    assert.match(result.stdout, /^(All \d+ pages measured|\d+ pages: )/);
    assert.equal(result.status, result.stdout.startsWith('All') ? 0 : 1);
  });
});
