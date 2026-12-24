'use strict';

// Run by e2e-stack/specs/test-runs.unit.spec.ts, so by the light checks of every pull request.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { MAX_AGE_HOURS, main, reasonOf } = require('./check');
const { DEFINITION, HEADER, LIST, loadDefinition, ROOT } = require('./list');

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

test('passes when every row counts, and names the end of the oldest one', (t) => {
  assert.deepEqual(judge(t, rows(`a,${passed(1)}`, `jest/b c,${passed(71)}`)), {
    code: 0,
    lines: ['All 2 test runs passed within 72 h; valid until 2026-12-24T13:00:00.000Z'],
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
    assert.deepEqual(lines.slice(0, 5), [`2 test runs: 1 ${label}`, '', `## Test runs ${label}`, '', '- jest/b c']);
  }
});

test('a missing row, a line that is no row and a list that is cut off are red', (t) => {
  const good = [`a,${passed(1)}`, `jest/b c,${passed(1)}`];
  assert.equal(judge(t, rows(good[0])).lines[0], '2 test runs: 1 without a row');
  assert.equal(judge(t, rows(...good, good[0])).lines[0], '2 test runs: 1 unreadable lines');
  assert.equal(judge(t, rows(...good, '')).lines[0], '2 test runs: 1 unreadable lines');
  assert.ok(judge(t, rows(...good).replace('test,', 'x,')).lines.includes('- line 1'));
  const cut = judge(t, rows(...good).slice(0, -1));
  assert.equal(cut.code, 1);
  assert.equal(cut.lines[0], '2 test runs: 1 without a row, 1 unreadable lines');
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
  assert.match(stdout, new RegExp(`^(All )?${loadDefinition(ROOT).runs.length} test runs`));
  for (const args of [['--all'], ['--root'], ['--root', ROOT, 'x'], ['--list', ROOT]]) {
    assert.equal(start(...args).status, 2);
  }
});
