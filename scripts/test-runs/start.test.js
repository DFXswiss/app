'use strict';

// Run by e2e-stack/specs/test-runs.unit.spec.ts, so by the light checks of every pull request.

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { HEADER } = require('./list');
const { MAX_AGE_HOURS, dueReason, main } = require('./start');

const NOW = Date.parse('2026-12-24T12:00:00Z');
const START = path.join(__dirname, 'start.js');

// A repository with these runs. `ran` and `prepared` lie outside of it, as every run has a copy of its own.
function repository(t, runs, { rows = '', prepare = 'true', shared = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-start-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  for (const directory of ['scripts/test-runs', 'docs', 'src', 'node_modules', '.git', 'e2e-stack/node_modules']) {
    fs.mkdirSync(path.join(root, directory), { recursive: true });
  }
  for (const file of ['.env', '.env.sample', 'e2e-stack/.env.generated']) fs.writeFileSync(path.join(root, file), '');
  fs.writeFileSync(path.join(root, 'src/buy.test.ts'), '');
  const commands = { jest: 'echo "Tests:       1 passed, 1 total" # {files}', e2e: 'bash e2e.sh {files}' };
  fs.writeFileSync(path.join(root, 'scripts/test-runs/runs.json'), JSON.stringify({ commands, prepare, shared, runs }));
  const file = path.join(root, 'docs/test-results.csv');
  fs.writeFileSync(file, `${HEADER}\n${rows}`);
  const lines = [];
  const start = (...args) => main(args, { root, log: (line) => lines.push(line) });
  return { root, file, lines, start, list: () => fs.readFileSync(file, 'utf8').split('\n').slice(1, -1) };
}

test('a row is due when it never ran, is red or is too old', () => {
  const at = (hours) => new Date(NOW - hours * 3600 * 1000).toISOString().replace('.000', '');
  assert.equal(dueReason('0,0,0,', NOW), 'never run');
  assert.equal(dueReason(`${at(1)},1.000,4,fail`, NOW), 'red');
  assert.equal(dueReason(`${at(1)},1.000,4,`, NOW), 'red');
  assert.equal(dueReason(`${at(MAX_AGE_HOURS)},1.000,4,pass`, NOW), null);
  assert.equal(dueReason(`${at(MAX_AGE_HOURS + 1)},1.000,4,pass`, NOW), `older than ${MAX_AGE_HOURS} hours`);
});

test('without a name it starts exactly the due runs, each in a clean copy that is removed', async (t) => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true }));
  const look = `pwd >> ${outside}/copies; ls -A . e2e-stack > ${outside}/files; touch left`;
  const fresh = new Date().toISOString().replace(/\.\d+Z/, 'Z');
  const { root, lines, start, list } = repository(
    t,
    [
      { name: 'a', command: look },
      { name: 'b', command: `test ! -e left && ${look}; exit 3` },
      { name: 'fresh', command: `touch ${outside}/fresh` },
    ],
    { rows: `fresh,${fresh},1.000,4,pass\n`, prepare: `echo x >> ${outside}/prepared` },
  );
  assert.equal(await start('--list'), 0);
  assert.deepEqual(lines, ['a: never run', 'b: never run', '2 of 3 runs are due']);

  assert.equal(await start(), 1);
  const cores = os.availableParallelism();
  const [a, b, c] = list();
  assert.match(a, new RegExp(`^a,\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ,\\d+\\.\\d{3},${cores},pass$`));
  assert.match(b, /^b,.*,fail$/);
  assert.equal(c, `fresh,${fresh},1.000,4,pass`);
  assert.ok(!fs.existsSync(`${outside}/fresh`));

  const copies = fs.readFileSync(`${outside}/copies`, 'utf8').trim().split('\n');
  assert.equal(new Set(copies).size, 2);
  for (const copy of copies) assert.ok(copy !== root && !fs.existsSync(copy));
  const files = fs.readFileSync(`${outside}/files`, 'utf8').split('\n');
  assert.ok(files.includes('.env.sample') && files.includes('src'));
  for (const name of ['.env', '.git', 'node_modules', '.env.generated']) assert.ok(!files.includes(name), name);
  assert.equal(fs.readFileSync(`${outside}/prepared`, 'utf8'), 'x\nx\n');
});

test('a run in which no test ran keeps its row', async (t) => {
  const { start, list, lines, root } = repository(
    t,
    [
      { name: 'e2e/none', files: ['none.spec.ts'] },
      { name: 'codeql', workflow: 'codeql.yml', command: 'gh workflow run codeql.yml' },
      { name: 'jest/buy', tests: ['buy'] },
    ],
    { shared: { e2e: 'the stack' } },
  );
  fs.writeFileSync(path.join(root, 'e2e.sh'), 'echo "the stack did not start"; exit 1');
  assert.equal(await start('e2e/none', 'codeql', 'jest/buy'), 2);
  assert.deepEqual(lines.slice(0, 3), [
    'e2e/none: one at a time on a machine (the stack)',
    'e2e/none: no test ran, its row stays as it is',
    'codeql: runs only on GitHub (gh workflow run codeql.yml); not started',
  ]);
  assert.deepEqual(list().slice(0, 2), ['codeql,0,0,0,', 'e2e/none,0,0,0,']);
  assert.match(list()[2], /^jest\/buy,2.*,pass$/);

  const failing = repository(t, [{ name: 'a', command: 'true' }], { prepare: 'false' });
  assert.equal(await failing.start('a'), 2);
  assert.equal(failing.lines[0], 'a: no test ran, its row stays as it is');
});

test('the wait for the run before is no part of the time', async (t) => {
  const { root, start, list } = repository(t, [{ name: 'e2e/a', files: ['a.spec.ts'] }]);
  const script = 'echo "Another run holds the stack on this machine"; sleep 1.5; echo up; sleep 0.1; echo "  1 passed"';
  fs.writeFileSync(path.join(root, 'e2e.sh'), script);
  assert.equal(await start('e2e/a'), 0);
  assert.ok(Number(list()[0].split(',')[2]) < 1.4, list()[0]);
});

test('--record enters the newest result of each run and leaves out what is none', async (t) => {
  const runs = [
    { name: 'a', command: 'true' },
    { name: 'b', command: 'true' },
  ];
  const { root, start, lines, list } = repository(t, runs, { rows: 'b,2026-12-24T09:00:00Z,1.000,4,pass\n' });
  const output = path.join(root, 'output');
  fs.writeFileSync(
    output,
    [
      'noise',
      'test-run 2026-12-24T08:00:00Z 2.000 4 pass a',
      'test-run 2026-12-24T08:30:00Z 2.500 8 fail a',
      'test-run 2026-12-24T08:59:59Z 9.000 4 fail b',
      'test-run 2026-12-24T08:00:00Z 2.000 4 pass gone',
      'test-run 2026-02-30T08:00:00Z 2.000 4 pass a',
      'test-run 9999-01-01T08:00:00Z 2.000 4 pass a',
      'test-run yesterday 2.000 4 pass a',
      '',
    ].join('\n'),
  );
  assert.equal(await start('--record', output), 0);
  assert.deepEqual(list(), ['a,2026-12-24T08:30:00Z,2.500,8,fail', 'b,2026-12-24T09:00:00Z,1.000,4,pass']);
  assert.equal(lines.filter((line) => line.startsWith('left out: ')).length, 4);
  assert.equal(lines.at(-1), '2 results entered');
});

test('refuses an unknown call', async (t) => {
  const { start, lines } = repository(t, [{ name: 'a', command: 'true' }]);
  for (const args of [['b'], ['--list', 'a'], ['--record']]) assert.equal(await start(...args), 2);
  assert.match(lines[0], /^usage: .*\nno run: b$/);
});

test('started as a program it ends with the code of the call, and a stop enters nothing', async (t) => {
  assert.equal(spawnSync(process.execPath, [START, '--list']).status, 0);

  const { root, list } = repository(t, [
    { name: 'a', command: 'trap "echo cleaned; exit 0" TERM; echo up; sleep 60 & wait' },
  ]);
  const code = `require(${JSON.stringify(START)}).main(['a'], { root: ${JSON.stringify(root)} })`;
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stderr.on('data', (chunk) => (output += chunk));
  child.stdout.on('data', (chunk) => {
    output += chunk;
    if (String(chunk).includes('up')) child.kill('SIGTERM');
  });
  const status = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(status, 1);
  assert.match(output, /cleaned[^]*stopped, no result entered/);
  assert.deepEqual(list(), []);
});
