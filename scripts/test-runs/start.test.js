'use strict';

// Run by e2e-stack/specs/test-runs.unit.spec.ts, so by the light checks of every pull request.

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { HEADER } = require('./list');
const { main } = require('./start');

const START = path.join(__dirname, 'start.js');
// Started through start.js, these tests get the checkouts it found; they look for their own.
for (const name of ['E2E_API_REPO', 'E2E_WALLET_API_REPO', 'E2E_FRONT_API_REPO']) delete process.env[name];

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
    { rows: `a,0,0,0,\nfresh,${fresh},1.000,4,pass\n`, prepare: `echo x >> ${outside}/prepared` },
  );
  assert.equal(await start('--list'), 0);
  assert.deepEqual(lines, ['a: never run', 'b: without a row', '2 of 3 runs are due, 0 ignored']);

  assert.equal(await start(), 1);
  const cores = os.cpus().length;
  const [a, b, c] = list();
  assert.match(a, new RegExp(`^a,\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ,\\d+\\.\\d{3},${cores},pass,$`));
  assert.match(b, /^b,.*,fail,$/);
  assert.equal(c, `fresh,${fresh},1.000,4,pass,`);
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
      { name: 'jest/buy', tests: ['buy'] },
    ],
    { shared: { e2e: 'the stack' } },
  );
  fs.writeFileSync(path.join(root, 'e2e.sh'), 'echo "the stack did not start"; exit 1');
  assert.equal(await start('e2e/none', 'jest/buy'), 2);
  assert.deepEqual(lines.slice(0, 2), [
    'e2e/none: one at a time on a machine (the stack)',
    'e2e/none: no test ran, its row stays as it is',
  ]);
  assert.equal(list()[0], 'e2e/none,0,0,0,,');
  // Playwright without a test, and a stack trace of the stack itself.
  fs.writeFileSync(path.join(root, 'e2e.sh'), 'echo "Error: No tests found."; echo "    at start (up.ts:3:1)"; exit 1');
  assert.equal(await start('e2e/none'), 2);
  assert.equal(list()[0], 'e2e/none,0,0,0,,');
  assert.match(list()[1], /^jest\/buy,2.*,pass,$/);

  const failing = repository(t, [{ name: 'a', command: 'true' }], { prepare: 'false' });
  assert.equal(await failing.start('a'), 2);
  assert.equal(failing.lines[0], 'a: no test ran, its row stays as it is');
});

test('a run whose test files cannot be read is red', async (t) => {
  const { root, start, list } = repository(t, [
    { name: 'e2e/a', files: ['a.spec.ts'] },
    { name: 'e2e/helper', files: ['b.spec.ts'] },
    { name: 'jest/buy', tests: ['buy'] },
  ]);
  // The output of Playwright 1.56 for a spec file with a broken import, and the place when a helper cannot be loaded.
  const output = ["Error: Cannot find module './gone'", 'Require stack:', '- /work/e2e-stack/specs/a.spec.ts'];
  const place = "case $1 in *a.spec.ts) echo '   at a.spec.ts:1' ;; *) echo '   at helper.cjs:1' ;; esac";
  fs.writeFileSync(path.join(root, 'e2e.sh'), `cat <<'END'\n${output.join('\n')}\nEND\n${place}\nexit 1`);
  const definition = path.join(root, 'scripts/test-runs/runs.json');
  const jest = 'echo \\"Test Suites: 1 failed, 1 total\\"; echo \\"Tests:       0 total\\"; exit 1 #';
  const text = fs.readFileSync(definition, 'utf8');
  fs.writeFileSync(definition, text.replace('echo \\"Tests:       1 passed, 1 total\\" #', jest));
  assert.equal(await start('e2e/a', 'e2e/helper', 'jest/buy'), 1);
  for (const row of list()) assert.match(row, /,fail,$/);
});

test('a copy that cannot be removed loses no result', async (t) => {
  const { start, list, lines } = repository(t, [{ name: 'a', command: 'pwd' }]);
  t.mock.method(fs, 'rmSync', () => {
    throw Object.assign(new Error('denied'), { code: 'EACCES' });
  });
  assert.equal(await start('a'), 0);
  t.mock.restoreAll();
  assert.match(list()[0], /^a,2.*,pass,$/);
  const [, copy] = /^a: remove (\S+) by hand \(EACCES\)$/.exec(lines[0]);
  fs.rmSync(copy, { recursive: true });
});

test('what only GitHub can run is entered from its newest run by hand', async (t) => {
  const runs = [{ name: 'codeql', workflow: '.github/workflows/codeql.yml', command: 'gh workflow run codeql.yml' }];
  const { root, start, lines, list } = repository(t, runs);
  const job = (conclusion, from, to) => ({
    conclusion,
    startedAt: `2026-12-24T08:${from}Z`,
    completedAt: `2026-12-24T08:${to}Z`,
  });
  // Stand-ins for git and gh, which answer from files.
  fs.mkdirSync(path.join(root, 'bin'));
  const answer = (name, value) => fs.writeFileSync(path.join(root, 'bin', name), value);
  const gh = `#!/bin/sh
cd "$(dirname "$0")"
echo "$*" >> calls
case "$*" in 'run list'*) cat list ;; *'--log') cat log ;; *) cat jobs ;; esac`;
  fs.writeFileSync(path.join(root, 'bin/gh'), gh, { mode: 0o755 });
  fs.writeFileSync(path.join(root, 'bin/git'), '#!/bin/sh\necho topic', { mode: 0o755 });
  const { PATH } = process.env;
  process.env.PATH = `${path.join(root, 'bin')}:${PATH}`;
  t.after(() => (process.env.PATH = PATH));

  const missing = 'codeql: runs only on GitHub; no new result there, start it: gh workflow run codeql.yml';
  answer('log', 'analyze\tstep\t2026-12-24T08:00:02Z cpu cores: 4\nanalyze\tstep\t2026-12-24T08:00:03Z done\n');
  answer('jobs', JSON.stringify({ jobs: [job('success', '00:00', '02:00'), job('cancelled', '00:01', '03:00')] }));
  for (const found of [
    '[]',
    '[{ "databaseId": 7, "status": "in_progress" }]',
    '[{ "databaseId": 7, "status": "completed" }]',
  ]) {
    answer('list', found);
    assert.equal(await start('codeql'), 2);
    assert.equal(lines.pop(), missing);
  }
  // A skipped job has no times.
  const skipped = { conclusion: 'skipped', startedAt: null, completedAt: null };
  answer('jobs', JSON.stringify({ jobs: [job('success', '00:00', '02:00'), skipped] }));
  assert.equal(await start('codeql'), 2);
  assert.equal(lines.pop(), missing);
  // Jobs of another suite ran in the four minutes between the two jobs: they are no part of the time.
  answer('jobs', JSON.stringify({ jobs: [job('success', '06:00', '07:30'), job('success', '00:01', '02:00')] }));
  assert.equal(await start('codeql'), 0);
  assert.deepEqual(list(), ['codeql,2026-12-24T08:00:01Z,209.000,4,pass,']);
  assert.match(
    fs.readFileSync(path.join(root, 'bin/calls'), 'utf8'),
    /^run list --workflow codeql\.yml --branch topic --event workflow_dispatch --limit 20 --json databaseId,status,displayTitle$/m,
  );
  // The same run again is no new result, and a run without its cores is none at all.
  assert.equal(await start('codeql'), 2);
  assert.equal(lines.at(-1), missing);
  answer('jobs', JSON.stringify({ jobs: [job('failure', '10:00', '11:00')] }));
  answer('log', 'analyze\tstep\techo "cpu cores: $(nproc)"\n');
  assert.equal(await start('codeql'), 2);
  answer('log', 'analyze\tstep\tcpu cores: 2\n');
  assert.equal(await start('codeql'), 1);
  assert.deepEqual(list(), ['codeql,2026-12-24T08:10:00Z,60.000,2,fail,']);
});

test('a partial run of the full-stack E2E is never entered as the result of a run', async (t) => {
  const workflow = '.github/workflows/full-stack-e2e.yml';
  const runs = [{ name: 'e2e/stack', workflow, command: 'gh workflow run full-stack-e2e.yml --repo DFXswiss/app' }];
  const { root, start, lines, list } = repository(t, runs);
  fs.mkdirSync(path.join(root, 'bin'));
  const answer = (name, value) => fs.writeFileSync(path.join(root, 'bin', name), value);
  const gh = `#!/bin/sh
cd "$(dirname "$0")"
echo "$*" >> calls
case "$*" in 'run list'*) cat list ;; *'--log') cat log ;; 'run view 8 '*) cat jobs-8 ;; *) cat jobs ;; esac`;
  fs.writeFileSync(path.join(root, 'bin/gh'), gh, { mode: 0o755 });
  fs.writeFileSync(path.join(root, 'bin/git'), '#!/bin/sh\necho topic', { mode: 0o755 });
  const { PATH } = process.env;
  process.env.PATH = `${path.join(root, 'bin')}:${PATH}`;
  t.after(() => (process.env.PATH = PATH));

  const job = (from, to) => ({
    conclusion: 'success',
    startedAt: `2026-12-24T08:${from}Z`,
    completedAt: `2026-12-24T08:${to}Z`,
  });
  answer('log', 'shard\tstep\tcpu cores: 4\n');
  answer('jobs', JSON.stringify({ jobs: [job('00:00', '01:00')] }));
  answer('jobs-8', JSON.stringify({ jobs: [job('30:00', '30:10')] }));
  const partial = (databaseId) => ({
    databaseId,
    status: 'completed',
    displayTitle: `Full-stack E2E (partial: a.spec.ts b.spec.ts; branch develop, app topic, wallet-api -, front-api -, backend -)`,
  });
  const full = {
    databaseId: 7,
    status: 'completed',
    displayTitle: 'Full-stack E2E (branch develop, app topic, wallet-api -, front-api -, backend -)',
  };

  // Only partial runs: nothing to enter, however green they are.
  answer('list', JSON.stringify([partial(8), partial(9)]));
  assert.equal(await start('e2e/stack'), 2);
  assert.equal(
    lines.pop(),
    'e2e/stack: runs only on GitHub; no new result there, start it: gh workflow run full-stack-e2e.yml --repo DFXswiss/app',
  );
  assert.deepEqual(list(), []);
  assert.ok(!fs.readFileSync(path.join(root, 'bin/calls'), 'utf8').includes('run view'));

  // Partial runs after a full one: the full one is entered, never the newer partial one (run 8).
  answer('list', JSON.stringify([partial(8), full, partial(6)]));
  assert.equal(await start('e2e/stack'), 0);
  assert.deepEqual(list(), ['e2e/stack,2026-12-24T08:00:00Z,60.000,4,pass,']);
  const calls = fs.readFileSync(path.join(root, 'bin/calls'), 'utf8');
  assert.match(calls, /^run view 7 --json jobs$/m);
  assert.doesNotMatch(calls, /^run view 8 /m);
});

test('a run on GitHub that cannot be read stops no other run', async (t) => {
  const github = { name: 'codeql', command: 'gh workflow run codeql.yml', workflow: '.github/workflows/codeql.yml' };
  const { root, start, lines, list } = repository(t, [github, { name: 'z', command: 'true' }]);
  fs.mkdirSync(path.join(root, 'bin'));
  const answer = (name, script) =>
    fs.writeFileSync(path.join(root, 'bin', name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  const { PATH } = process.env;
  process.env.PATH = `${path.join(root, 'bin')}:${PATH}`;
  t.after(() => (process.env.PATH = PATH));

  // No repository, then no sign-in of gh.
  answer('git', 'exit 128');
  assert.equal(await start(), 2);
  assert.match(lines[0], /^codeql: GitHub cannot be read here \(Command failed: git /);
  assert.match(lines[1], /^codeql: runs only on GitHub; no new result there/);
  assert.match(list()[1], /^z,.*,pass,$/);
  answer('git', 'echo topic');
  answer('gh', 'exit 4');
  assert.equal(await start('codeql', 'z'), 2);
  assert.match(lines.at(-3), /^codeql: GitHub cannot be read here \(Command failed: gh /);

  // A detached head has no branch, so no run belongs to it.
  answer('git', 'true');
  answer('gh', `touch ${root}/asked`);
  assert.equal(await start('codeql'), 2);
  assert.ok(!fs.existsSync(path.join(root, 'asked')));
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
  assert.deepEqual(list(), ['a,2026-12-24T08:30:00Z,2.500,8,fail,', 'b,2026-12-24T09:00:00Z,1.000,4,pass,']);
  assert.equal(lines.filter((line) => line.startsWith('left out: ')).length, 4);
  assert.equal(lines.at(-1), '2 results entered');
});

test('an ignored run is not due; a green result ends that, a red one does not', async (t) => {
  const until = new Date(Date.now() + 3_600_000).toISOString().replace(/\.\d+Z/, 'Z');
  const red = '2026-12-24T09:00:00Z,1.000,4,fail';
  const { start, lines, list } = repository(
    t,
    [
      { name: 'a', command: 'true' },
      { name: 'b', command: 'false' },
      { name: 'wrong', command: 'true' },
    ],
    { rows: `a,${red},${until}\nb,${red},${until}\nwrong,0,0,0,,soon\n` },
  );
  assert.equal(await start('--list'), 0);
  assert.deepEqual(lines, [
    'wrong: wrongly ignored',
    `a: ignored until ${until}, fail on 2026-12-24T09:00:00Z`,
    `b: ignored until ${until}, fail on 2026-12-24T09:00:00Z`,
    '1 of 3 runs are due, 2 ignored',
  ]);
  assert.equal(await start(), 0);
  assert.deepEqual(list(), [`a,${red},${until}`, `b,${red},${until}`, 'wrong,0,0,0,,soon']);

  assert.equal(await start('a', 'b'), 1);
  assert.match(list()[0], /,pass,$/);
  assert.ok(list()[1].endsWith(`,fail,${until}`), list()[1]);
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
