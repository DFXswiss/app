'use strict';

// Run by e2e-stack/specs/test-runs.unit.spec.ts, so by the light checks of every pull request.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { MAX_AGE_HOURS, main, reasonOf } = require('./check');
const { DEFINITION, HEADER, LIST, OLD_HEADER, loadDefinition, ROOT } = require('./list');

const NOW = Date.parse('2026-12-24T12:00:00Z');
const at = (hours) => new Date(NOW - Math.round(hours * 3600) * 1000).toISOString().replace('.000', '');
const passed = (hours) => `${at(hours)},61.500,4,pass`;

// Judges a list for these runs; a file given as null does not exist.
function judge(t, list, runs = [{ name: 'a' }, { name: 'jest/b c' }]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-check-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const files = { [LIST]: list, [DEFINITION]: runs && (typeof runs === 'string' ? runs : JSON.stringify({ runs })) };
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    if (text !== null) fs.writeFileSync(path.join(root, file), text);
  }
  const lines = [];
  const code = main(['--root', root], { now: NOW, log: (line) => lines.push(line) });
  // What the release gate takes as the text of its status.
  assert.match(lines[0], /^[A-Za-z0-9 .,:;/-]{1,140}$/);
  return { code, lines };
}
const rows = (...lines) => `${[HEADER, ...lines].join('\n')}\n`;

test('a row counts only green, readable and at most 72 hours old', () => {
  assert.equal(MAX_AGE_HOURS, 72);
  const reasons = {
    [passed(0)]: '',
    [passed(72)]: '',
    [passed(72 + 1 / 3600)]: 'old',
    [passed(-1 / 3600)]: 'future',
    [`${at(1)},1.000,4,fail`]: 'red',
    [`${at(1)},1.000,4,`]: 'red',
    [`${at(80)},1.000,4,fail`]: 'red',
    '0,0,0,': 'never',
    '2026-02-30T08:00:00Z,1.000,4,pass': 'unreadable',
    '2026-99-01T08:00:00Z,1.000,4,pass': 'unreadable',
  };
  for (const [values, reason] of Object.entries(reasons)) assert.equal(reasonOf(values, NOW), reason, values);
  assert.equal(reasonOf(undefined, NOW), 'missing');
});

test('passes when every row counts', (t) => {
  assert.deepEqual(judge(t, rows(`a,${passed(1)}`, `jest/b c,${passed(71)}`)), {
    code: 0,
    lines: ['All 2 test runs passed within 72 h, 0 ignored'],
  });
});

test('names a row without a run, and stays green', (t) => {
  const { code, lines } = judge(t, rows(`a,${passed(1)}`, `gone,0,0,0,`, `jest/b c,${passed(1)}`));
  assert.equal(code, 0);
  assert.deepEqual(lines.slice(1), ['', '## Rows without a run (not red, list.js removes them)', '', '- gone']);
});

test('one row that does not count is red, by its reason', (t) => {
  const cases = {
    'never run': '0,0,0,',
    red: `${at(1)},1.000,4,fail`,
    unreadable: '2026-02-30T08:00:00Z,1.000,4,pass',
    'in the future': passed(-1),
    'older than 72 h': passed(73),
  };
  for (const [label, values] of Object.entries(cases)) {
    const { code, lines } = judge(t, rows(`a,${passed(1)}`, `jest/b c,${values}`));
    assert.equal(code, 1, label);
    assert.deepEqual(lines.slice(0, 5), [
      `2 test runs: 1 ${label}, 0 ignored`,
      '',
      `## Test runs ${label}`,
      '',
      '- jest/b c',
    ]);
  }
});

test('a missing row, a line that is no row and a list that is cut off are red', (t) => {
  const good = [`a,${passed(1)}`, `jest/b c,${passed(1)}`];
  assert.equal(judge(t, rows(good[0])).lines[0], '2 test runs: 1 without a row, 0 ignored');
  assert.equal(judge(t, rows(...good, good[0])).lines[0], '2 test runs: 1 unreadable lines, 0 ignored');
  assert.equal(judge(t, rows(...good, '')).lines[0], '2 test runs: 1 unreadable lines, 0 ignored');
  assert.ok(judge(t, rows(...good).replace('test,', 'x,')).lines.includes('- line 1'));
  const cut = judge(t, rows(...good).slice(0, -1));
  assert.equal(cut.code, 1);
  assert.equal(cut.lines[0], '2 test runs: 1 without a row, 1 unreadable lines, 0 ignored');
  assert.ok(cut.lines.includes('- line 3'));
  assert.deepEqual(judge(t, null).lines[0], 'No file docs/test-results.csv: 2 test runs without a result');
  assert.equal(judge(t, null).code, 1);
});

test('without the runs nothing passes', (t) => {
  assert.deepEqual(judge(t, rows(), null), {
    code: 1,
    lines: ['No file scripts/test-runs/runs.json: no test run is known'],
  });
  for (const runs of [[], [{}], '{', '{}', '\u001b[31m']) assert.equal(judge(t, rows(), runs).code, 2);
  assert.doesNotMatch(judge(t, rows(), '\u001b[31m').lines.join('\n'), /\u001b/);
});

test('started as a program it judges the list of the repository and refuses an unknown call', () => {
  const start = (...args) =>
    spawnSync(process.execPath, [path.join(__dirname, 'check.js'), ...args], { encoding: 'utf8' });
  const { status, stdout } = start();
  assert.ok(status === 0 || status === 1);
  assert.match(stdout, new RegExp(`^(All |\\d+ of )?${loadDefinition(ROOT).runs.length} test runs`));
  const twice = ['--root', ROOT, '--root', ROOT];
  for (const args of [['--all'], ['--root'], ['--root', ROOT, 'x'], ['--list', ROOT], ['--base-ref', '-x'], twice]) {
    assert.equal(start(...args).status, 2);
  }
});

const UNTIL = '2027-01-10T00:00:00Z';

test('an ignored row holds nothing back whatever its result, and is named with it', (t) => {
  for (const [values, result] of [
    ['0,0,0,', 'never run'],
    [`${at(1)},1.000,4,fail`, `fail on ${at(1)}`],
    [`${at(1)},1.000,4,`, `no result on ${at(1)}`],
    [passed(200), `pass on ${at(200)}`],
  ]) {
    assert.deepEqual(judge(t, rows(`a,${passed(0)},`, `jest/b c,${values},${UNTIL}`)), {
      code: 0,
      lines: [
        '1 of 2 test runs passed within 72 h, 1 ignored',
        '',
        '## Test runs ignored',
        '',
        `- jest/b c: ignored until ${UNTIL}, ${result}`,
      ],
    });
  }
});

test('passes when every row is ignored', (t) => {
  const { code, lines } = judge(t, rows(`a,0,0,0,,${UNTIL}`, `jest/b c,0,0,0,,${UNTIL}`));
  assert.equal(code, 0);
  assert.equal(lines[0], '0 of 2 test runs passed within 72 h, 2 ignored');
});

test('exactly 30 days are ignored, more or no time is red even beside a green result, an expired row counts', (t) => {
  const until = (time, values = passed(1)) => judge(t, rows(`a,${passed(1)},`, `jest/b c,${values},${time}`));
  const red = '0,0,0,';
  assert.equal(until('2027-01-23T12:00:00Z', red).code, 0);
  for (const [time, reason] of [
    ['2027-01-23T12:00:01Z', 'ignored_until is more than 30 days ahead'],
    ['soon', 'ignored_until is no UTC time like 2027-01-10T00:00:00Z'],
  ]) {
    const { code, lines } = until(time);
    assert.equal(code, 1);
    assert.deepEqual(lines.slice(0, 5), [
      '2 test runs: 1 wrongly ignored, 0 ignored',
      '',
      '## Test runs wrongly ignored',
      '',
      `- jest/b c: ${reason}`,
    ]);
  }
  assert.equal(until('2026-12-24T12:00:00Z').lines[0].slice(0, 5), 'All 2');
  assert.equal(until('2026-12-24T12:00:00Z', red).lines[0], '2 test runs: 1 never run, 0 ignored');
});

test('a broken row stays red although it is ignored', (t) => {
  for (const [values, label] of [
    [passed(-1), 'in the future'],
    ['2026-02-30T08:00:00Z,1.000,4,pass', 'unreadable'],
  ]) {
    const { lines } = judge(t, rows(`a,${passed(1)},`, `jest/b c,${values},${UNTIL}`));
    assert.equal(lines[0], `2 test runs: 1 ${label}, 0 ignored`);
  }
});

test('a list from before the column is read as before', (t) => {
  const text = rows(`a,${passed(1)}`, `jest/b c,${passed(1)}`).replace(HEADER, OLD_HEADER);
  assert.match(judge(t, text).lines[0], /^All 2 test runs passed within 72 h, 0 ignored$/);
});

// Judges a pull request that changes the list from `before` to `after`, and with it these files.
function judgeChange(t, before, after, files = { 'src/a.ts': 'x' }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-change-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const commit = (changed) => {
    for (const [file, text] of Object.entries(changed)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      if (text === null) fs.rmSync(path.join(root, file), { force: true });
      else fs.writeFileSync(path.join(root, file), text);
    }
    const git = (...args) =>
      spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root });
    git('init', '-q');
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'x');
    return String(git('rev-parse', 'HEAD').stdout).trim();
  };
  const runs = JSON.stringify({ runs: [{ name: 'a' }, { name: 'jest/b c' }] });
  const base = commit({ [LIST]: before, [DEFINITION]: runs });
  commit({ [LIST]: after, ...files });
  const lines = [];
  const code = main(['--root', root, '--base-ref', base], { now: NOW, log: (line) => lines.push(line) });
  return { code, lines };
}

test('a pull request is held only by what it brings itself', (t) => {
  const good = `a,${passed(1)},`;
  const row = (values) => rows(good, `jest/b c,${values}`);
  const red = `${at(1)},1.000,4,fail,`;
  for (const [what, before, after, code] of [
    ['an old row it did not change', `${passed(80)},`, `${passed(80)},`, 0],
    ['a red row it did not change', red, red, 0],
    ['a row that was red and is old now', red, `${passed(80)},`, 0],
    ['a red run it entered', `${passed(80)},`, red, 1],
    ['a time in the future', `${passed(80)},`, `${passed(-1)},`, 1],
    ['a wrong ignored_until', `${passed(80)},`, `${passed(80)},soon`, 1],
    ['a red row it no longer ignores', `${red}${UNTIL}`, red, 1],
    ['a green row', red, `${passed(1)},`, 0],
  ]) {
    assert.equal(judgeChange(t, row(before), row(after)).code, code, what);
  }
  // A row it removed, a new run that never ran or whose row is old already, and a line that is no row.
  assert.equal(judgeChange(t, row(`${passed(1)},`), rows(good)).code, 1);
  assert.equal(judgeChange(t, rows(good), row('0,0,0,,')).code, 1);
  assert.equal(judgeChange(t, rows(good), row(`${passed(80)},`)).code, 1);
  assert.equal(judgeChange(t, row(red), `${row(red)}x\n`).code, 1);
  assert.equal(judgeChange(t, `${row(red)}x\n`, `${row(red)}x\n`).code, 0);
  assert.equal(judgeChange(t, row(red), null).code, 1);
  assert.equal(judgeChange(t, null, row(red)).code, 1);
});

test('a change of the lists alone, as of a measuring run, enters a red run without being held', (t) => {
  const before = rows(`a,${passed(1)},`, `jest/b c,${passed(80)},`);
  const after = rows(`a,${passed(1)},`, `jest/b c,${at(1)},1.000,4,fail,`);
  assert.equal(judgeChange(t, before, after, {}).code, 0);
  assert.equal(judgeChange(t, before, after, { 'docs/response-times.csv': 'x' }).code, 0);
  assert.equal(judgeChange(t, before, after, { 'docs/other.csv': 'x' }).code, 1);
  // Never by a broken row.
  assert.equal(judgeChange(t, before, rows(`a,${passed(1)},`, `jest/b c,${passed(-1)},`), {}).code, 1);
});

test('the report of a pull request keeps the verdict of the release gate and names what the change brings', (t) => {
  const before = rows(`a,${passed(80)},`, `jest/b c,${passed(1)},`);
  const held = judgeChange(t, before, before.replace(passed(1), `${at(1)},1.000,4,fail`));
  assert.equal(held.lines[0], '2 test runs: 1 red, 1 older than 72 h, 0 ignored');
  assert.deepEqual(held.lines.slice(-4), ['', '## Brought by this change', '', '- jest/b c: red']);
  assert.equal(
    judgeChange(t, before, before).lines.at(-1),
    'Nothing of this comes from this change: it holds develop, not it.',
  );
});

test('a verdict with too many counts for a commit status becomes a short one', (t) => {
  const names = Array.from({ length: 999 }, (_, index) => `r${index}`);
  const values = [
    undefined,
    '0,0,0,,',
    `${at(1)},1.000,4,fail,`,
    `${passed(-1)},`,
    `${passed(1)},soon`,
    `${passed(99)},`,
  ];
  const lines = names.map((name, index) => values[index % 6] && `${name},${values[index % 6]}`).filter(Boolean);
  const { lines: report } = judge(
    t,
    rows(...lines, 'x'),
    names.map((name) => ({ name })),
  );
  assert.equal(report[0], '999 test runs: 999 not passed, 1 unreadable lines, 0 ignored');
});
