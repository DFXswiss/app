'use strict';

// Run by e2e-stack/specs/test-runs.unit.spec.ts, so by the light checks of every pull request.

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { TESTS, readList, write: enter } = require('./entries');
const { HEADER } = require('./list');
const { finderOf, main } = require('./touched');

const NOW = Date.parse('2026-12-24T12:00:00Z');
const RUNS = [
  { name: 'container', workflow: '.github/workflows/container.yml', command: 'start container' },
  { name: 'e2e/buy', topics: ['buy', 'image'], files: ['buy.spec.ts'] },
  { name: 'jest/buy', tests: ['buy'] },
  { name: 'jest/buy info', topics: ['forms'], tests: ['buy-info', 'zip'] },
  { name: 'visual/buy', topics: ['buy'], files: ['buy.spec.ts', 'buy-late.spec.ts'] },
];
const TOPICS = { buy: ['asset-input'], forms: ['src/forms/', 'zip'], image: ['Dockerfile', 'scripts/image/'] };
const DEFINITION = { topics: TOPICS, runs: RUNS };

test('a changed file touches the runs of its test file, its workflow or its topic', () => {
  const before = [
    { name: 'jest/buy', tests: ['buy'] },
    { name: 'visual/buy', files: ['gone.spec.ts'] },
    { name: 'e2e/old', files: ['old.spec.ts'] },
  ];
  const runsOf = finderOf(DEFINITION, before);
  const buy = ['e2e/buy', 'jest/buy', 'visual/buy'];
  for (const [file, names] of [
    ['.github/workflows/container.yml', ['container']],
    ['e2e-stack/specs/buy.spec.ts', ['e2e/buy']],
    ['e2e/buy.spec.ts', ['visual/buy']],
    ['e2e/screenshots/baseline/buy-late.spec.ts-open-chromium-linux.png', ['visual/buy']],
    ['e2e/screenshots/baseline/live.spec.ts-open-chromium-darwin.png', []],
    // Deleted: in a run of the base, whose run may be gone too.
    ['e2e/gone.spec.ts', ['visual/buy']],
    ['e2e-stack/specs/old.spec.ts', []],
    // A Jest file touches its own run alone.
    ['src/__tests__/buy.test.ts', ['jest/buy']],
    ['src/__tests__/buy-info.test.tsx', ['jest/buy info']],
    ['src/__tests__/other.test.ts', []],
    // Code: by the beginnings of the test files, by a name, by a path; the longest one, and a named topic first.
    ['src/screens/buy.screen.tsx', buy],
    ['src/screens/buy-info.screen.tsx', ['jest/buy info']],
    ['src/components/asset-input.css', buy],
    ['src/forms/buy.ts', ['jest/buy info']],
    ['src/util/zip.ts', ['jest/buy info']],
    ['Dockerfile.image', ['e2e/buy']],
    ['scripts/image/smoke.sh', ['e2e/buy']],
    ['src/App.tsx', []],
    ['src/buy.json', []],
    ['scripts/buy.ts', []],
  ]) {
    assert.deepEqual(runsOf(file), names, file);
  }
});

// A repository whose branch `topic` forked from `develop`, which has moved since.
function repository(t, { rows, hasList = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-touched-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', ...args], { cwd: root, stdio: 'pipe' });
  const commit = () => git('add', '-A') && git('commit', '-q', '--no-gpg-sign', '-m', 'x');
  const writeRows = (values) => {
    const lines = Object.entries(values).map(([name, row]) => `${name},${row}\n`);
    write('docs/test-results.csv', `${HEADER}\n${lines.join('')}`);
  };
  const writeList = (values) => {
    write('scripts/test-runs/runs.json', JSON.stringify(DEFINITION));
    writeRows(values);
  };

  git('init', '-q', '-b', 'develop');
  write('src/buy.ts', '1');
  write('src/__tests__/zip.test.ts', '1');
  if (hasList) writeList(rows);
  commit();
  git('checkout', '-q', '-b', 'topic');
  git('checkout', '-q', 'develop');
  write('src/__tests__/zip.test.ts', '2');
  commit();
  git('checkout', '-q', 'topic');

  const run = () => {
    const lines = [];
    return { code: main(['develop'], { root, now: NOW, log: (line) => lines.push(line) }), lines };
  };
  return { root, write, writeList, writeRows, commit, git, run };
}

const OLD = '2026-12-01T08:00:00Z,1.000,4,pass';
const NEW = '2026-12-10T08:00:00Z,1.000,4,pass';

test('it is red until each touched run has a newer green row, before and after the commit', (t) => {
  const rows = { container: OLD, 'e2e/buy': '0,0,0,', 'jest/buy': OLD, 'jest/buy info': OLD, 'visual/buy': OLD };
  const { write, writeRows, commit, run } = repository(t, { rows });
  assert.deepEqual(run(), { code: 0, lines: ['0 test runs touched, 0 without a newer green result, 0 ignored'] });

  write('src/buy.ts', '2');
  write('src/__tests__/buy.test.ts', '1');
  commit();
  assert.deepEqual(run(), {
    code: 1,
    lines: [
      '3 test runs touched, 3 without a newer green result, 0 ignored',
      '- jest/buy: no newer result than on the base (touched by src/__tests__/buy.test.ts and 1 more)',
      '- e2e/buy: never run (touched by src/buy.ts)',
      '- visual/buy: no newer result than on the base (touched by src/buy.ts)',
      'Start them in a test VM and commit the new entries in docs/test-results/: ' +
        'node scripts/test-runs/start.js "jest/buy" "e2e/buy" "visual/buy"',
    ],
  });

  // Red, in the future and without a row; the age of a new row is no matter here.
  const late = '2026-12-24T12:00:01Z,1.000,4,pass';
  writeRows({ container: OLD, 'e2e/buy': NEW.replace('pass', 'fail'), 'jest/buy': late, 'jest/buy info': OLD });
  const { code, lines } = run();
  assert.equal(code, 1);
  assert.deepEqual(
    lines.slice(1, 4).map((line) => line.replace(/ \(.*/, '')),
    ['- jest/buy: in the future', '- e2e/buy: red', '- visual/buy: without a row'],
  );

  writeRows({ ...rows, 'e2e/buy': NEW, 'jest/buy': NEW, 'visual/buy': NEW });
  assert.deepEqual(run(), { code: 0, lines: ['3 test runs touched, 0 without a newer green result, 0 ignored'] });
  commit();
  assert.equal(run().code, 0);
});

test('central files are named and never red, documents not even named', (t) => {
  const { write, git, run } = repository(t, { rows: {} });
  for (const file of ['package.json', 'README.md', 'docs/a.csv', 'src/App.tsx']) write(file, '1');
  git('add', '-A');
  assert.deepEqual(run(), {
    code: 0,
    lines: [
      '0 test runs touched, 0 without a newer green result, 0 ignored',
      'Hint, never red: 2 changed files belong to no topic and touch no run:',
      '- package.json',
      '- src/App.tsx',
    ],
  });
});

test('a base from before the list has no rows', (t) => {
  const { write, writeList, commit, run } = repository(t, { hasList: false });
  write('src/buy.ts', '2');
  writeList({ 'e2e/buy': OLD, 'jest/buy': OLD, 'visual/buy': '0,0,0,' });
  commit();
  assert.deepEqual(run().lines.slice(0, 2), [
    '3 test runs touched, 1 without a newer green result, 0 ignored',
    '- visual/buy: never run (touched by src/buy.ts)',
  ]);
});

const at = (day, result = 'pass') => `2026-12-${day}T08:00:00Z,1.000,4,${result}`;
const row = (values, more = {}) => ({
  container: OLD,
  'e2e/buy': OLD,
  'jest/buy': values,
  'jest/buy info': OLD,
  'visual/buy': OLD,
  ...more,
});

// develop enters `theirs`, and the branch takes develop in and keeps `kept`.
function takeIn({ writeRows, commit, git }, theirs, kept = theirs) {
  git('checkout', '-q', 'develop');
  writeRows(theirs);
  commit();
  git('checkout', '-q', 'topic');
  git('merge', '-q', '--no-commit', '-s', 'ours', 'develop');
  git('checkout', '-q', 'develop', '--', 'src/__tests__/zip.test.ts');
  writeRows(kept);
  commit();
}

test('a result of the branch counts after it took a newer one of develop in, but a red one stays red', (t) => {
  for (const [mine, kept, reason] of [
    [at(10), at(20)],
    [at(10, 'fail'), at(20), 'red'],
    [at(10), at('05'), 'no newer result than on the base'],
    [undefined, at(20), 'no newer result than on the base'],
  ]) {
    const repo = repository(t, { rows: row(OLD) });
    repo.write('src/__tests__/buy.test.ts', '1');
    if (mine) repo.writeRows(row(mine));
    repo.commit();
    takeIn(repo, row(at(20)), row(kept));
    const { code, lines } = repo.run();
    assert.equal(code, reason ? 1 : 0, lines.join('\n'));
    if (reason) assert.ok(lines[1].startsWith(`- jest/buy: ${reason} (`), lines[1]);
  }
});

test('the newest result of the branch counts for each run, whatever the order of the times', (t) => {
  for (const [jest, visual] of [
    [10, 12],
    [12, 10],
  ]) {
    const repo = repository(t, { rows: row(OLD) });
    const mine = (result) => row(at(jest), { 'e2e/buy': at(jest), 'visual/buy': result });
    const theirs = row(at(20), { 'e2e/buy': at(20), 'visual/buy': at(20) });
    repo.write('src/buy.ts', '2');
    repo.writeRows(mine(at(visual)));
    repo.commit();
    takeIn(repo, theirs);
    assert.equal(repo.run().code, 0);

    // Green, then red, both before the take-in.
    const second = repository(t, { rows: row(OLD) });
    second.write('src/buy.ts', '2');
    second.writeRows(mine(at(visual)));
    second.commit();
    second.writeRows(mine(at(14, 'fail')));
    second.commit();
    takeIn(second, theirs);
    const { code, lines } = second.run();
    assert.equal(code, 1);
    assert.ok(lines[1].startsWith('- visual/buy: red ('), lines[1]);
  }
});

test('a row of develop the branch copied is no result of its own', (t) => {
  const repo = repository(t, { rows: row(OLD) });
  repo.write('src/__tests__/buy.test.ts', '1');
  repo.writeRows(row(at(20)));
  repo.commit();
  repo.git('checkout', '-q', 'develop');
  repo.writeRows(row(at(20)));
  repo.commit();
  takeIn(repo, row(at(22)));
  const { code, lines } = repo.run();
  assert.equal(code, 1);
  assert.ok(lines[1].startsWith('- jest/buy: no newer result than on the base ('), lines[1]);
});

test('results of both branches are entries: develop merges without a conflict and the one of the branch counts', (t) => {
  for (const [mine, reason] of [[at(10)], [at(10, 'fail'), 'red'], [undefined, 'no newer result than on the base']]) {
    const { root, write, commit, git, run } = repository(t, { rows: row(OLD) });
    const file = path.join(root, 'docs/test-results.csv');
    const renew = (day, values) => {
      const text = readList(TESTS, file).replace(/^jest\/buy,.*$/m, `jest/buy,${values},`);
      enter(TESTS, file, text, Date.parse(`2026-12-${day}T09:00:00Z`));
    };
    write('src/__tests__/buy.test.ts', '1');
    if (mine) renew(10, mine);
    // Counts before the commit too.
    git('add', 'src');
    assert.equal(run().code, mine === at(10) ? 0 : 1);
    commit();
    git('checkout', '-q', 'develop');
    renew(20, at(20));
    commit();
    git('checkout', '-q', 'topic');
    git('merge', '-q', '--no-gpg-sign', 'develop');
    const { code, lines } = run();
    assert.equal(code, reason ? 1 : 0, lines.join('\n'));
    if (reason) assert.ok(lines[1].startsWith(`- jest/buy: ${reason} (`), lines[1]);
  }
});

test('an entry nobody can read stops the check only while it is there', (t) => {
  const { root, write, writeRows, commit, run } = repository(t, { rows: row(OLD) });
  const entry = 'docs/test-results/20261210T090000Z-00000000.csv';
  write('src/__tests__/buy.test.ts', '1');
  write(entry, 'x\n');
  commit();
  assert.throws(run, /20261210T090000Z-00000000\.csv is no entry/);
  fs.rmSync(path.join(root, entry));
  writeRows(row(at(10)));
  commit();
  assert.equal(run().code, 0);
});

test('the first commit of a shallow clone counts for nothing, because its parents are hidden', (t) => {
  const repo = repository(t, { rows: row(OLD) });
  repo.write('src/__tests__/buy.test.ts', '1');
  repo.writeRows(row(at(10)));
  repo.commit();
  repo.write('src/other.ts', '1');
  repo.commit();
  takeIn(repo, row(at(20)));
  assert.equal(repo.run().code, 0);

  const root = path.join(repo.root, 'shallow');
  execFileSync('git', ['clone', '-q', '--depth=2', '--no-single-branch', `file://${repo.root}`, root]);
  assert.equal(main(['origin/develop'], { root, now: NOW, log: () => {} }), 1);
});

test('refuses a call without one base', () => {
  const { status, stdout } = spawnSync(process.execPath, [path.join(__dirname, 'touched.js')], { encoding: 'utf8' });
  assert.deepEqual([status, stdout], [2, 'usage: touched.js <base branch or commit>\n']);
  assert.equal(main(['--list'], { log: () => {} }), 2);
});

test('a crash of the program is no red row: exit code 2, with its reason', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-crash-'));
  t.after(() => fs.rmSync(folder, { recursive: true }));
  const scripts = path.join(folder, 'scripts/test-runs');
  fs.mkdirSync(scripts, { recursive: true });
  for (const file of ['check.js', 'entries.js', 'list.js', 'touched.js']) {
    fs.copyFileSync(path.join(__dirname, file), path.join(scripts, file));
  }
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', ...args], { cwd: folder });
  const start = (base) => spawnSync(process.execPath, [path.join(scripts, 'touched.js'), base], { encoding: 'utf8' });
  git('init', '-q', '-b', 'develop');
  git('add', '-A');
  git('commit', '-q', '--no-gpg-sign', '-m', 'x');

  // A base git does not know, with the script itself.
  const unknown = spawnSync(process.execPath, [path.join(__dirname, 'touched.js'), 'no-such-base'], {
    encoding: 'utf8',
  });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /merge-base/);

  // A run definition that is no JSON.
  fs.writeFileSync(path.join(scripts, 'runs.json'), '{');
  const malformed = start('develop');
  assert.equal(malformed.status, 2);
  assert.match(malformed.stderr, /SyntaxError/);

  // A script it needs is gone.
  fs.rmSync(path.join(scripts, 'entries.js'));
  const missing = start('develop');
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /Cannot find module/);
});

test('an ignored run is named and holds nothing back, a wrong or expired time does not help', (t) => {
  const rows = { container: OLD, 'e2e/buy': OLD, 'jest/buy': OLD, 'jest/buy info': OLD, 'visual/buy': OLD };
  const { write, writeRows, commit, run } = repository(t, { rows });
  write('src/buy.ts', '2');
  commit();
  const red = NEW.replace('pass', 'fail');
  writeRows({
    ...rows,
    'e2e/buy': `${red},2027-01-10T00:00:00Z`,
    'jest/buy': '0,0,0,,2027-01-23T12:00:00Z',
    'visual/buy': `${NEW},`,
  });
  assert.deepEqual(run(), {
    code: 0,
    lines: [
      '3 test runs touched, 0 without a newer green result, 2 ignored',
      '- e2e/buy: ignored until 2027-01-10T00:00:00Z, fail on 2026-12-10T08:00:00Z',
      '- jest/buy: ignored until 2027-01-23T12:00:00Z, never run',
    ],
  });

  writeRows({
    ...rows,
    'e2e/buy': `${red},2026-12-24T12:00:00Z`,
    'jest/buy': `${NEW},2027-01-23T12:00:01Z`,
    'visual/buy': `${NEW},soon`,
  });
  const { code, lines } = run();
  assert.equal(code, 1);
  assert.deepEqual(
    lines.slice(0, 4).map((line) => line.replace(/ \(.*/, '')),
    [
      '3 test runs touched, 3 without a newer green result, 0 ignored',
      '- e2e/buy: red',
      '- jest/buy: ignored_until is more than 30 days ahead',
      '- visual/buy: ignored_until is no UTC time like 2027-01-10T00:00:00Z',
    ],
  );
});
