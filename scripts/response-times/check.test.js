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
const OLD_HEADER = 'endpoint,duration_ms,measured_at,ignored_until';
const HEADER = `${OLD_HEADER},max_ms,max_reason`;
// A row of a measurement alone gets no ignored time, and one without a maximum the default.
const whole = (row) => row + ({ 3: ',,500,', 4: ',500,' }[row.split(',').length] ?? '');
const csv = (...rows) => `${[HEADER, ...rows.map(whole)].join('\n')}\n`;
const ROUTER = "export const Routes = [{ path: '/a', element: <A /> }, { path: '/b/:id', element: <B /> }];\n";
const A = `/a,12.3,${hoursAgo(1)}`;

// Judges a router and a file (none: no such file) in a directory of their own.
function run({ text, router = ROUTER, args, entries = {} }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'response-times-check-'));
  try {
    fs.mkdirSync(path.join(root, 'src'));
    fs.mkdirSync(path.join(root, 'docs'));
    if (router !== undefined) fs.writeFileSync(path.join(root, 'src', 'App.tsx'), router);
    if (text !== undefined) fs.writeFileSync(path.join(root, 'docs', 'response-times.csv'), text);
    fs.mkdirSync(path.join(root, 'docs', 'response-times'));
    for (const [name, line] of Object.entries(entries)) {
      fs.writeFileSync(path.join(root, 'docs', 'response-times', name), line);
    }
    const output = [];
    const code = main(args ?? ['--root', root], { log: (line) => output.push(line), now: NOW });
    return { code, verdict: output[0], report: output.join('\n') };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe('the verdict on the file', () => {
  test('passes when every page has a measurement within the limit', () => {
    const { code, verdict } = run({ text: csv(A, `/b/{id},45.0,${hoursAgo(2)}`) });

    assert.equal(code, 0);
    assert.equal(verdict, 'All 2 pages measured within 72 h, 0 over their maximum, 0 ignored');
  });

  test('the limit is 72 hours without a margin: exactly 72 hours pass, a millisecond more does not', () => {
    assert.equal(MAX_AGE_HOURS, 72);
    const atLimit = NOW - 72 * HOUR_MS;

    assert.equal(run({ text: csv(A, `/b/{id},45.0,${new Date(atLimit).toISOString()}`) }).code, 0);
    const { code, verdict, report } = run({ text: csv(A, `/b/{id},45.0,${new Date(atLimit - 1).toISOString()}`) });
    assert.equal(code, 1);
    assert.equal(verdict, '2 pages: 1 older than 72 h; 0 over their maximum, 0 ignored');
    assert.match(report, /## Pages older than 72 h\n\n- \/b\/\{id\}\n/);
  });

  test('a value over the maximum is never red, and is named in a green and in a red report', () => {
    const slow = `/b/{id},2345.6,${hoursAgo(2)}`;
    const passed = run({ text: csv(A, slow) });
    const failed = run({ text: csv('/a,0,0', slow) });

    assert.equal(passed.code, 0);
    assert.equal(failed.code, 1);
    for (const { report, verdict } of [passed, failed]) {
      assert.match(verdict, /1 over their maximum/);
      assert.ok(report.includes(`- /b/{id}: 2345.6 ms of 500 ms, ${hoursAgo(2)}`), report);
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
    ['a further column', [A, `/b/{id},12.0,${hoursAgo(1)},,200`], 'unreadable'],
    ['a day that does not exist', [A, '/b/{id},12.0,2025-02-30T00:00:00.000Z'], 'unreadable'],
    ['two rows of one page', [A, `/b/{id},12.0,${hoursAgo(1)}`, `/b/{id},12.0,${hoursAgo(1)}`], 'unreadable'],
    ['a time in the future', [A, `/b/{id},12.0,${new Date(NOW + 1).toISOString()}`], 'in the future'],
  ]) {
    test(`${what} is red`, () => {
      const { code, verdict, report } = run({ text: csv(...rows) });

      assert.equal(code, 1);
      assert.equal(verdict, `2 pages: 1 ${reason}; 0 over their maximum, 0 ignored`);
      assert.match(report, new RegExp(`## Pages ${reason}\\n\\n- /b/\\{id\\}\\n`));
    });
  }

  test('no file is red', () => {
    const { code, verdict } = run({});

    assert.equal(code, 1);
    assert.equal(verdict, 'No file docs/response-times.csv: 2 pages not measured');
  });

  test('another header, a line that is no row and a cut last line are red, named by their number only', () => {
    const text = `endpoint,ms\n${whole(A)}\n##[error]::warning::forged\n/b/{id},45.0,${hoursAgo(1)}`;
    const { code, verdict, report } = run({ text });

    assert.equal(code, 1);
    assert.equal(verdict, '2 pages: 1 without a row, 3 unreadable lines; 0 over their maximum, 0 ignored');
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
    const verdictWith = (wrong) => {
      const rows = names.map((name, index) => {
        if (index < 100) return undefined;
        if (index < 200) return `${name},0,0`;
        if (index < 300) return `${name},x,x`;
        if (index < 300 + wrong) return `${name},620.0,${hoursAgo(1)},soon`;
        return `${name},620.0,${index < 600 ? hoursAgo(-1) : hoursAgo(80)}`;
      });
      return run({ router, text: csv(...rows.filter(Boolean)) }).verdict;
    };

    const verdict = verdictWith(0);
    assert.equal(
      verdict,
      '999 pages: 100 without a row, 100 not measured, 100 unreadable, 300 in the future, 399 older than 72 h; ' +
        '699 over their maximum, 0 ignored',
    );
    assert.ok(verdict.length <= 140, String(verdict.length));
    // With one reason more it would be too long, so the counts by reason are in the report alone.
    assert.equal(verdictWith(100), '999 pages: 999 not counted; 699 over their maximum, 0 ignored');
  });
});

describe('an ignored page', () => {
  const UNTIL = '2026-02-20T00:00:00Z';

  test('holds nothing back whatever its measurement, and is named with it', () => {
    for (const [row, result] of [
      ['0,0', 'not measured'],
      [`250.0,${hoursAgo(100)}`, `250.0 ms on ${hoursAgo(100)}`],
    ]) {
      const { code, verdict, report } = run({ text: csv(`${A},`, `/b/{id},${row},${UNTIL}`) });

      assert.equal(code, 0);
      assert.match(verdict, /^1 of 2 pages measured within 72 h, \d over their maximum, 1 ignored$/);
      assert.ok(report.includes(`## Pages ignored\n\n- /b/{id}: ignored until ${UNTIL}, ${result}`), report);
    }
  });

  test('passes when every page is ignored', () => {
    const { code, verdict } = run({ text: csv(`/a,0,0,${UNTIL}`, `/b/{id},0,0,${UNTIL}`) });

    assert.equal(code, 0);
    assert.equal(verdict, '0 of 2 pages measured within 72 h, 0 over their maximum, 2 ignored');
  });

  test('is red beyond 30 days or without a time, and counts again once it expired', () => {
    const until = (time, row = `1.0,${hoursAgo(1)}`) => run({ text: csv(`${A},`, `/b/{id},${row},${time}`) });

    assert.equal(until('2026-03-02T12:00:00Z', '0,0').code, 0);
    for (const [time, reason] of [
      ['2026-03-02T12:00:01Z', 'ignored_until is more than 30 days ahead'],
      ['200', 'ignored_until is no UTC time like 2027-01-10T00:00:00Z'],
    ]) {
      const { code, verdict, report } = until(time);
      assert.equal(code, 1);
      assert.equal(verdict, '2 pages: 1 wrongly ignored; 0 over their maximum, 0 ignored');
      assert.ok(report.includes(`## Pages wrongly ignored\n\n- /b/{id}: ${reason}\n`), report);
    }
    assert.match(until('2026-01-31T12:00:00Z').verdict, /^All 2 pages/);
    assert.equal(
      until('2026-01-31T12:00:00Z', '0,0').verdict,
      '2 pages: 1 not measured; 0 over their maximum, 0 ignored',
    );
  });

  test('stays red when its row is broken', () => {
    const { verdict } = run({ text: csv(`${A},`, `/b/{id},1.0,${hoursAgo(-1)},${UNTIL}`) });

    assert.equal(verdict, '2 pages: 1 in the future; 0 over their maximum, 0 ignored');
  });

  test('is none in a row that ends before the column', () => {
    const { verdict } = run({ text: `${[OLD_HEADER, A, `/b/{id},1.0,${hoursAgo(1)}`].join('\n')}\n` });

    assert.match(verdict, /^All 2 pages measured within 72 h, 0 over their maximum, 0 ignored$/);
  });
});

describe('the maximum of a page', () => {
  const REASON = 'the answer is a whole file';
  const slow = `/b/{id},1500.0,${hoursAgo(1)},`;

  test('is that of its own row: a justified higher one passes, and a value over it is named with it', () => {
    const passed = run({ text: csv(A, `${slow},1500,${REASON}`) });
    assert.equal(passed.code, 0);
    assert.equal(passed.verdict, 'All 2 pages measured within 72 h, 0 over their maximum, 0 ignored');

    const { code, report } = run({ text: csv(`/a,300.0,${hoursAgo(1)},,200,`, `${slow},1400,${REASON}`) });
    assert.equal(code, 0);
    assert.ok(report.includes(`/a: 300.0 ms of 200 ms, ${hoursAgo(1)}\n- /b/{id}: 1500.0 ms of 1400 ms`), report);
  });

  test('is red when it is missing or above the default without a reason, for an ignored page too', () => {
    for (const [end, label] of [
      [',,', 'without a maximum'],
      [`,,${REASON}`, 'without a maximum'],
      ['', 'without a maximum'],
      [',501,', 'above the default without a reason'],
      [',501, ', 'above the default without a reason'],
    ]) {
      for (const until of ['', '2026-02-20T00:00:00Z']) {
        const text = `${csv(A)}/b/{id},45.0,${hoursAgo(1)},${until}${end}\n`;
        const { code, verdict, report } = run({ text });
        assert.equal(code, 1, end);
        assert.equal(verdict, `2 pages: 1 ${label}; 0 over their maximum, 0 ignored`);
        assert.match(report, new RegExp(`## Pages ${label}\\n\\n- /b/\\{id\\}\\n`));
      }
    }
  });

  test('is the default in a file from before the column', () => {
    const { code, verdict } = run({ text: `${[OLD_HEADER, `${A},`, slow].join('\n')}\n` });

    assert.equal(code, 0);
    assert.equal(verdict, 'All 2 pages measured within 72 h, 1 over their maximum, 0 ignored');
  });

  test('makes a row unreadable in a file whose header is from before the column', () => {
    for (const end of [',900,', `,900,${REASON}`, ',500,', ',,']) {
      const { code, verdict } = run({ text: `${[OLD_HEADER, A, `${slow}${end}`].join('\n')}\n` });

      assert.equal(code, 1, end);
      assert.equal(verdict, '2 pages: 1 unreadable; 0 over their maximum, 0 ignored');
    }
  });

  test('has a reason without a control character: a carriage return would end the row for other readers', () => {
    for (const reason of ['\r', `${REASON}\r`, 'a\rb', 'a\tb', 'a\0b', 'a\x1bb', 'a\x7fb', 'a\x85b', 'a\u2028b']) {
      const { code, verdict } = run({ text: csv(A, `${slow},1500,${reason}`) });

      assert.equal(code, 1, JSON.stringify(reason));
      assert.equal(verdict, '2 pages: 1 unreadable; 0 over their maximum, 0 ignored');
    }
    assert.equal(run({ text: csv(A, `${slow},1500,waits for the receipt – at most 60 s`) }).code, 0);
  });
});

describe('a pull request', () => {
  // Judges a pull request that changes the file from `before` to `after`, and the router with it when `router` is given.
  // `removed` are entries of its base it removes.
  function judgeChange(before, after, router = ROUTER, removed = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'response-times-change-'));
    const git = (...args) =>
      spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root });
    const commit = (text, routes) => {
      fs.writeFileSync(path.join(root, 'src', 'App.tsx'), routes);
      fs.writeFileSync(path.join(root, 'docs', 'response-times.csv'), text);
      git('add', '-A');
      git('commit', '-q', '--allow-empty', '-m', 'x');
      return String(git('rev-parse', 'HEAD').stdout).trim();
    };
    try {
      const entries = path.join(root, 'docs', 'response-times');
      for (const folder of [path.join(root, 'src'), entries]) fs.mkdirSync(folder, { recursive: true });
      git('init', '-q');
      for (const [name, line] of Object.entries(removed)) fs.writeFileSync(path.join(entries, name), line);
      const base = commit(before, ROUTER);
      for (const name of Object.keys(removed)) fs.rmSync(path.join(entries, name));
      commit(after, router);
      const output = [];
      const code = main(['--root', root, '--base-ref', base], { log: (line) => output.push(line), now: NOW });
      return { code, output };
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
  const old = `/b/{id},45.0,${hoursAgo(80)}`;

  test('is not held by a row it did not make old, and the verdict stays that of the release gate', () => {
    const { code, output } = judgeChange(csv(A, old), csv(A, old));

    assert.equal(code, 0);
    assert.equal(output[0], '2 pages: 1 older than 72 h; 0 over their maximum, 0 ignored');
    assert.equal(output.at(-1), 'Nothing of this comes from this change: it holds develop, not it.');
  });

  test('is held by an old row it no longer ignores, not by one whose ignored time ran out', () => {
    const [until, expired] = ['2026-02-20T00:00:00Z', '2026-01-31T11:00:00Z'];
    const { code, output } = judgeChange(csv(A, `${old},${until}`), csv(A, old));

    assert.equal(code, 1);
    assert.deepEqual(output.slice(-3), ['## Brought by this change', '', '- /b/{id}: old']);
    for (const after of [old, `${old},${expired}`]) {
      assert.equal(judgeChange(csv(A, `${old},${expired}`), csv(A, after)).code, 0);
    }
  });

  test('is held when it removes the newest entry of a page and an old row is left, not by removing an old entry', () => {
    const removing = (hours) => {
      const name = `${hoursAgo(hours).slice(0, 19).replace(/[-:]/g, '')}Z-0a1b2c3d.csv`;
      return judgeChange(csv(A, old), csv(A, old), ROUTER, {
        [name]: `0a1b2c3d,${hoursAgo(hours)},45.0,,/b/{id}\n`,
      });
    };
    const { code, output } = removing(1);

    assert.equal(code, 1);
    assert.deepEqual(output.slice(-3), ['## Brought by this change', '', '- /b/{id}: old']);
    assert.equal(removing(75).code, 0);
  });

  test('is held by a row it removed or broke and by a new page that was never measured', () => {
    const router = ROUTER.replace('];', ", { path: '/c', element: <C /> }];");

    assert.equal(judgeChange(csv(A, old), csv(A)).code, 1);
    assert.equal(judgeChange(csv(A, old), csv(A, `${old},soon`)).code, 1);
    const { code, output } = judgeChange(csv(A, old), csv(A, old, '/c,0,0'), router);
    assert.equal(code, 1);
    assert.deepEqual(output.slice(-3), ['## Brought by this change', '', '- /c: unmeasured']);
  });

  test('is held by a maximum it removed or raised without a reason, not by one that was so before', () => {
    const [none, raised] = [`${old},,,`, `${old},,900,`];

    for (const [row, reason] of [
      [none, 'unlimited'],
      [raised, 'unreasoned'],
    ]) {
      const { code, output } = judgeChange(csv(A, old), csv(A, row));
      assert.equal(code, 1);
      assert.deepEqual(output.slice(-3), ['## Brought by this change', '', `- /b/{id}: ${reason}`]);
      assert.equal(judgeChange(csv(A, row), csv(A, row)).code, 0);
    }
    assert.equal(judgeChange(csv(A, old), csv(A, `${old},,900,a whole file`)).code, 0);
    const before = `${[OLD_HEADER, `${A},`, `${old},`].join('\n')}\n`;
    assert.equal(judgeChange(before, csv(A, old)).code, 0);
    assert.equal(judgeChange(before, csv(A, none)).code, 1);
  });

  test('is held by a maximum it gives a row below the old header and by a control character in a reason', () => {
    const below = (row) => `${[OLD_HEADER, `${A},`, row].join('\n')}\n`;
    const broken = csv(A, `${old},,900,a\r`);

    assert.equal(judgeChange(below(`${old},`), below(`${old},`)).code, 0);
    for (const [before, after] of [
      [below(`${old},`), below(`${old},,900,`)],
      [below(`${old},`), below(`${old},,900,a reason`)],
      [csv(A, old), below(`${old},,900,`)],
      [csv(A, old), broken],
    ]) {
      const { code, output } = judgeChange(before, after);
      assert.equal(code, 1);
      assert.deepEqual(output.slice(-3), ['## Brought by this change', '', '- /b/{id}: unreadable']);
      assert.equal(judgeChange(after, after).code, 0);
    }
  });

  test('is held by a new page without a row, not by one that had none before', () => {
    const router = ROUTER.replace('];', ", { path: '/c', element: <C /> }];");
    const { code, output } = judgeChange(csv(A, old), csv(A, old), router);

    assert.equal(code, 1);
    assert.deepEqual(output.slice(-3), ['## Brought by this change', '', '- /c: missing']);
    assert.equal(judgeChange(csv(A), csv(A)).code, 0);
  });
});

describe('an entry beside the file', () => {
  const name = `${hoursAgo(1).slice(0, 19).replace(/[-:]/g, '')}Z-0a1b2c3d.csv`;
  const text = csv(A, `/b/{id},45.0,${hoursAgo(80)}`);

  test('renews its row', () => {
    assert.equal(run({ text }).code, 1);
    const line = `0a1b2c3d,${hoursAgo(1)},45.0,,/b/{id}\n`;
    const { code, verdict } = run({ text, entries: { [name]: line } });

    assert.equal(code, 0);
    assert.equal(verdict, 'All 2 pages measured within 72 h, 0 over their maximum, 0 ignored');
  });

  test('that cannot be read ends with exit code 2', () => {
    const { code, verdict } = run({ text, entries: { [name]: 'x\n' } });

    assert.equal(code, 2);
    assert.equal(verdict, 'Not judged: an entry in docs/response-times cannot be read');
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

    assert.match(result.stdout, /^((All|\d+ of) \d+ pages measured|\d+ pages: )/);
    assert.equal(result.status, result.stdout.includes('pages measured within') ? 0 : 1);
  });
});
