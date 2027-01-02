'use strict';

// Run by e2e-stack/specs/test-runs.unit.spec.ts, so by the light checks of every pull request.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { MAX_AGE_HOURS, main, reasonOf } = require('./check');
const { DEFINITION, ENTRIES, HEADER, LIST, OLD_HEADER, loadDefinition, ROOT } = require('./list');

const NOW = Date.parse('2026-12-24T12:00:00Z');
const at = (hours) => new Date(NOW - Math.round(hours * 3600) * 1000).toISOString().replace('.000', '');
const passed = (hours) => `${at(hours)},61.500,4,pass`;

// Judges a list for these runs; a file given as null does not exist.
function judge(t, list, runs = [{ name: 'a' }, { name: 'jest/b c' }], entries = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-check-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const beside = Object.entries(entries).map(([name, text]) => [`${ENTRIES}/${name}`, text]);
  const files = {
    ...Object.fromEntries(beside),
    [LIST]: list,
    [DEFINITION]: runs && (typeof runs === 'string' ? runs : JSON.stringify({ runs })),
  };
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

test('a crash of the program is no verdict: exit code 2, with its reason', (t) => {
  // No list, so the runs are due and the base is read, which git does not know.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-crash-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  fs.mkdirSync(path.dirname(path.join(root, DEFINITION)), { recursive: true });
  fs.writeFileSync(path.join(root, DEFINITION), JSON.stringify({ runs: [{ name: 'a' }] }));
  spawnSync('git', ['init', '-q'], { cwd: root });
  const start = (...args) =>
    spawnSync(process.execPath, [path.join(__dirname, 'check.js'), '--root', root, ...args], { encoding: 'utf8' });
  assert.equal(start().status, 1);
  const crashed = start('--base-ref', 'gone');
  assert.equal(crashed.status, 2);
  assert.match(crashed.stderr, /gone/);
});

test('the entries count with the file, and one that cannot be read is no verdict', (t) => {
  const list = rows(`a,${passed(1)}`, `jest/b c,${passed(80)}`);
  const entered = `${at(1).replace(/[-:]/g, '')}-0a1b2c3d.csv`;
  const line = `0a1b2c3d,${at(1)},61.500,4,pass,,jest/b c\n`;
  assert.equal(judge(t, list).code, 1);
  assert.equal(
    judge(t, list, undefined, { [entered]: line }).lines[0],
    'All 2 test runs passed within 72 h, 0 ignored',
  );
  assert.deepEqual(judge(t, list, undefined, { [entered]: 'x\n' }), {
    code: 2,
    lines: [
      'Not judged: an entry in docs/test-results cannot be read',
      `- ${entered.replace('.', '?')} is no entry of test rows`,
    ],
  });
});

test('the scripts the release gate fetches one by one are all it needs', (t) => {
  const workflow = fs.readFileSync(path.join(ROOT, '.github/workflows/release-gate-main.yml'), 'utf8');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-gate-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const loops = workflow.matchAll(/for script in ([^;]+); do\s+fetch "(scripts\/[\w-]+)\/\$\{script\}" ''/g);
  const scripts = [
    ...[...loops].flatMap(([, names, folder]) => names.split(' ').map((name) => `${folder}/${name}`)),
    ...Array.from(workflow.matchAll(/fetch (scripts\/\S+\.js) ''/g), ([, file]) => file),
  ];
  for (const file of scripts) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), path.join(root, file));
  }
  // The compiler: a run may have installed the packages of e2e-stack/ alone.
  const modules = ['node_modules', 'e2e-stack/node_modules'].map((folder) => path.join(ROOT, folder));
  const env = { ...process.env, NODE_PATH: modules.join(path.delimiter) };
  for (const folder of ['test-runs', 'response-times']) {
    const { status, stderr } = spawnSync(
      process.execPath,
      [path.join(root, `scripts/${folder}/check.js`), '--root', ROOT],
      { encoding: 'utf8', env },
    );
    assert.ok([0, 1].includes(status) && !stderr, stderr);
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

// Judges a pull request that changes the list from `before` to `after`, and with it these files. `beside` are further
// files of its base.
function judgeChange(t, before, after, files = { 'src/a.ts': 'x' }, beside = {}) {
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
  const base = commit({ [LIST]: before, [DEFINITION]: runs, ...beside });
  commit({ [LIST]: after, [DEFINITION]: runs, ...files });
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
    ['an old row it no longer ignores', `${passed(80)},${UNTIL}`, `${passed(80)},`, 1],
    ['an old row whose ignored time ran out', `${passed(80)},${at(1)}`, `${passed(80)},${at(1)}`, 0],
    ['an old row whose ignored time ran out and that it clears', `${passed(80)},${at(1)}`, `${passed(80)},`, 0],
    ['an old result in place of a fresh one', `${passed(1)},`, `${passed(80)},`, 1],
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

test('a pull request is held by a new run without a row, not by a run that had none before', (t) => {
  const list = rows(`a,${passed(1)},`, `jest/b c,${passed(1)},`);
  const runs = JSON.stringify({ runs: [{ name: 'a' }, { name: 'jest/b c' }, { name: 'new' }] });
  const { code, lines } = judgeChange(t, list, list, { [DEFINITION]: runs });
  assert.equal(code, 1);
  assert.deepEqual(lines.slice(-3), ['## Brought by this change', '', '- new: missing']);
  // Also one whose row an earlier change left behind, and every run when the base has no list of them.
  const left = `${list}new,${passed(80)},\n`;
  assert.equal(judgeChange(t, left, left, { [DEFINITION]: runs }).code, 1);
  assert.equal(judgeChange(t, list, rows(`a,${passed(1)},`), {}, { [DEFINITION]: null }).code, 1);

  const without = rows(`a,${passed(1)},`);
  assert.equal(judgeChange(t, without, without).code, 0);
});

test('a pull request is compared with the entries of its base too, and its own entries count', (t) => {
  const entry = (time, mark, values) => ({
    [`${ENTRIES}/${time.replace(/[-:]/g, '')}-${mark}.csv`]: `${mark},${time},1.000,4,${values},jest/b c\n`,
  });
  const list = (entries) => ({ text: rows(`a,${passed(1)},`, `jest/b c,${passed(80)},`), entries });
  const red = entry(at(2), '0a1b2c3d', 'fail,');
  const change = (before, after, files) =>
    judgeChange(t, before.text, after.text, { ...after.entries, ...files }, before.entries);
  const other = { 'src/a.ts': 'x' };
  // Red on the base by an entry alone: the change did not bring it.
  assert.equal(change(list(red), list({}), other).code, 0);
  // Red by an entry of the change: it did, unless it changes nothing but the lists.
  assert.equal(change(list({}), list(red), other).code, 1);
  assert.equal(change(list({}), list(red), {}).code, 0);

  // It removes the newest entry, so the old row of the file is the last result again, also when it changes only lists.
  const fresh = entry(at(2), '0a1b2c3d', 'pass,');
  const removed = Object.fromEntries(Object.keys(fresh).map((file) => [file, null]));
  for (const files of [other, {}]) {
    const { code, lines } = change(list(fresh), list(removed), files);
    assert.equal(code, 1);
    assert.deepEqual(lines.slice(-3), ['## Brought by this change', '', '- jest/b c: old']);
  }
  // An entry that was old itself made nothing fresh.
  const stale = entry(at(75), '0a1b2c3d', 'pass,');
  const gone = Object.fromEntries(Object.keys(stale).map((file) => [file, null]));
  assert.equal(change(list(stale), list(gone), other).code, 0);
});

test('a change of the lists alone, as of a measuring run, enters a red run without being held', (t) => {
  const before = rows(`a,${passed(1)},`, `jest/b c,${passed(80)},`);
  const after = rows(`a,${passed(1)},`, `jest/b c,${at(1)},1.000,4,fail,`);
  assert.equal(judgeChange(t, before, after, {}).code, 0);
  assert.equal(judgeChange(t, before, after, { 'docs/response-times.csv': 'x' }).code, 0);
  assert.equal(judgeChange(t, before, after, { 'docs/other.csv': 'x' }).code, 1);
  // Never by a broken row.
  assert.equal(judgeChange(t, before, rows(`a,${passed(1)},`, `jest/b c,${passed(-1)},`), {}).code, 1);
  // Also the first run of a row, the one of a run without a row, and one that ended at the same time as the green one it
  // replaces.
  const row = (values) => rows(`a,${passed(1)},`, `jest/b c,${values}`);
  const red = `${at(2)},1.000,4,fail,`;
  assert.equal(judgeChange(t, row('0,0,0,,'), row(red), {}).code, 0);
  assert.equal(judgeChange(t, rows(`a,${passed(1)},`), row(red), {}).code, 0);
  assert.equal(judgeChange(t, row(`${passed(2)},`), row(red), {}).code, 0);
});

test('a change of the lists alone is held by a red run that was there before and that it only uncovers', (t) => {
  const row = (values) => rows(`a,${passed(1)},`, `jest/b c,${values}`);
  for (const hours of [2, 80]) {
    const red = `${at(hours)},1.000,4,fail,`;
    // It takes back the ignored time, then also together with a newer red run, which it enters.
    const { code, lines } = judgeChange(t, row(`${red}${UNTIL}`), row(red), {});
    assert.equal(code, 1);
    assert.deepEqual(lines.slice(-3), ['## Brought by this change', '', '- jest/b c: red']);
    assert.equal(judgeChange(t, row(`${red}${UNTIL}`), row(`${at(1)},1.000,4,fail,`), {}).code, 0);
    // An ignored time that ran out on both sides is not its doing.
    assert.equal(judgeChange(t, row(`${red}${at(1)}`), row(red), {}).code, 0);
    // It removes the green entry above the red run.
    const file = `${ENTRIES}/${at(1).replace(/[-:]/g, '')}-0a1b2c3d.csv`;
    const green = { [file]: `0a1b2c3d,${at(1)},1.000,4,pass,,jest/b c\n` };
    assert.equal(judgeChange(t, row(red), row(red), { [file]: null }, green).code, 1);
    // Also when it enters another red run below it meanwhile.
    const older = `${at(hours + 1)},1.000,4,fail,`;
    assert.equal(judgeChange(t, row('0,0,0,,'), row(older), { [file]: null }, green).code, 1);
  }
});

test('of two red runs of the same second the base decides which one a change of the lists alone entered', (t) => {
  const row = (values) => rows(`a,${passed(1)},`, `jest/b c,${values}`);
  const nameOf = (mark) => `${ENTRIES}/${at(2).replace(/[-:]/g, '')}-${mark}.csv`;
  const entry = (mark, seconds, until) => ({
    [nameOf(mark)]: `${mark},${at(2)},${seconds},4,fail,${until},jest/b c\n`,
  });
  const ignored = entry('1b2c3d4e', '2.000', UNTIL);
  const gone = { [nameOf('1b2c3d4e')]: null };
  // It removes the ignored one: the other one was there before, in the file or in an entry, and shows again.
  const first = `${at(2)},1.000,4,fail,`;
  assert.equal(judgeChange(t, row(first), row(first), gone, ignored).code, 1);
  const beside = { ...entry('0a1b2c3d', '1.000', ''), ...ignored };
  // A base may also have its entries alone, without the file.
  for (const before of [row('0,0,0,,'), null]) {
    const { code, lines } = judgeChange(t, before, row('0,0,0,,'), gone, beside);
    assert.equal(code, 1);
    assert.deepEqual(lines.slice(-3), ['## Brought by this change', '', '- jest/b c: red']);
  }
  // It enters a second one itself.
  assert.equal(judgeChange(t, row(`${first}${UNTIL}`), row(`${at(2)},2.000,4,fail,`), {}).code, 0);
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
