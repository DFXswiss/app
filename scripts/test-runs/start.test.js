'use strict';

// Run by e2e-stack/specs/test-runs.unit.spec.ts, so by the light checks of every pull request.

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { TESTS, readList, rowsIn } = require('./entries');
const { HEADER } = require('./list');
const { main } = require('./start');

const START = path.join(__dirname, 'start.js');
// Started through start.js, these tests get the checkouts it found; they look for their own.
for (const name of ['E2E_API_REPO', 'E2E_WALLET_API_REPO', 'E2E_FRONT_API_REPO']) delete process.env[name];

const SETUP = { name: 'e2e/stack setup', command: 'node scripts/test-runs/start.js "e2e/stack setup"' };
// What the stand-in of the stack (stack.sh) does on a file of the repository: `up-fails`, `clock` (the clock of a test in
// milliseconds, which the up puts to 1000), `broken` (the next check fails once), `reset-fails`, `down-fails` (the next
// down fails once) and `slow-down` (the down names its directory in `copy`, says `going down` and waits until it is
// stopped). Every step it takes is a line of `calls`, and so is each call of e2e.sh with its files.
const STACK = `echo "$1" >> "$ROOT/calls"
case "$1" in
  up) if [ -e "$ROOT/up-fails" ]; then exit 1; fi; if [ -e "$ROOT/clock" ]; then echo 1000 > "$ROOT/clock"; fi ;;
  healthy) if [ -e "$ROOT/broken" ]; then rm "$ROOT/broken"; exit 1; fi ;;
  reset) if [ -e "$ROOT/reset-fails" ]; then exit 1; fi ;;
  down)
    if [ -e "$ROOT/down-fails" ]; then rm "$ROOT/down-fails"; exit 1; fi
    if [ -e "$ROOT/slow-down" ]; then pwd > "$ROOT/copy"; trap "exit 0" TERM; echo "going down"; sleep 60 & wait; fi ;;
esac`;
// What Playwright prints for a spec file with one test that passed (reporter list), and only for the tests around it:
// the project `setup` and the route gate pass, the test of the spec file is skipped.
const PASSED = 'echo "  ✓  2 [chromium] › a.spec.ts:1:1 › a (1ms)"; echo "  1 passed"';
const SKIPPED = `echo "  ✓  1 [setup] › global.setup.ts:9:6 › signs in (1ms)"
echo "  -  2 [chromium] › a.spec.ts:1:1 › a"; echo "  1 skipped"; echo "  1 passed (1s)"
echo "  ✓  1 [coverage-gate] › route-coverage.spec.ts:5:5 › every route is opened (1ms)"; echo "  1 passed (1s)"`;
// Whether this machine has flock (macOS has none): without it the stack takes no lock, as run.sh.
const HAS_FLOCK = spawnSync('sh', ['-c', 'command -v flock']).status === 0;

// Whether the lock of the stack is free: its holder ends a moment after its input closed, so up to 2 s.
async function isLockFree(lock) {
  const isFree = () => spawnSync('flock', ['--nonblock', lock, 'true']).status === 0;
  for (let tries = 0; tries < 40 && !isFree(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  return isFree();
}

// Sets an environment variable for the rest of a test.
function setEnv(t, name, value) {
  const before = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  });
}

// A repository with these runs. `ran` and `prepared` lie outside of it, as every run has a copy of its own.
function repository(t, runs, { rows = '', prepare = 'true', shared = {}, lock } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-start-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  for (const directory of ['scripts/test-runs', 'docs', 'src', 'node_modules', '.git', 'e2e-stack/node_modules']) {
    fs.mkdirSync(path.join(root, directory), { recursive: true });
  }
  for (const file of ['.env', '.env.sample', 'e2e-stack/.env.generated']) fs.writeFileSync(path.join(root, file), '');
  fs.writeFileSync(path.join(root, 'src/buy.test.ts'), '');
  fs.writeFileSync(path.join(root, 'stack.sh'), STACK.replaceAll('$ROOT', root));
  fs.writeFileSync(path.join(root, 'e2e.sh'), `echo "tests $*" >> ${root}/calls; ${PASSED}`);
  const commands = { jest: 'echo "Tests:       1 passed, 1 total" # {files}', e2e: 'run.sh {files}' };
  const stack = {
    lock: lock ?? path.join(root, 'stack.lock'),
    up: 'bash stack.sh up',
    healthy: 'bash stack.sh healthy',
    reset: 'bash stack.sh reset',
    tests: 'bash e2e.sh {files}',
    down: 'bash stack.sh down',
  };
  const definition = { commands, prepare, shared, stack, runs };
  fs.writeFileSync(path.join(root, 'scripts/test-runs/runs.json'), JSON.stringify(definition));
  const file = path.join(root, 'docs/test-results.csv');
  fs.writeFileSync(file, `${HEADER}\n${rows}`);
  const lines = [];
  const start = (...args) => main(args, { root, log: (line) => lines.push(line) });
  const calls = () => fs.readFileSync(path.join(root, 'calls'), 'utf8').trimEnd().split('\n');
  // The rows with the entries, in the order of the names.
  const names = () => rowsIn(TESTS, readList(TESTS, file));
  const list = () => [...names()].sort(([a], [b]) => (a < b ? -1 : 1)).map((row) => row.flat().join(','));
  return { root, file, lines, start, calls, list };
}

const secondsOf = (row) => Number(row.split(',')[2]);

test('without a name it starts exactly the due runs, each in a clean copy that is removed', async (t) => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true }));
  const look = `pwd >> ${outside}/copies; ls -A . docs e2e-stack > ${outside}/files; touch left`;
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
  for (const directory of ['test-results', 'docs/test-results']) fs.mkdirSync(path.join(root, directory));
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
  // The entries of the list, and not the output of a run.
  assert.equal(files.filter((name) => name === 'test-results').length, 1);
  for (const name of ['.env', '.git', 'node_modules', '.env.generated']) assert.ok(!files.includes(name), name);
  assert.equal(fs.readFileSync(`${outside}/prepared`, 'utf8'), 'x\nx\n');
});

test('a run in which no test ran keeps its row', async (t) => {
  const { start, list, lines, root } = repository(
    t,
    [
      { name: 'e2e/none', files: ['none.spec.ts'] },
      { name: 'e2e/own', command: PASSED },
      { name: 'e2e/own without tests', command: 'echo "Error: No tests found."; exit 1' },
      { name: 'jest/buy', tests: ['buy'] },
    ],
    { shared: { e2e: 'the stack' } },
  );
  fs.writeFileSync(path.join(root, 'e2e.sh'), 'echo "the stack did not start"; exit 1');
  assert.equal(await start('e2e/none', 'e2e/own', 'jest/buy'), 2);
  assert.deepEqual(lines.slice(0, 2), [
    'e2e/stack setup: brings the stack up once for 1 e2e runs',
    'e2e/none: no test ran, its row stays as it is',
  ]);
  // A run of `e2e` with a command of its own runs alone, as before.
  assert.ok(lines.includes('e2e/own: one at a time on a machine (the stack)'));
  assert.equal(list()[0], 'e2e/none,0,0,0,,');
  assert.match(list()[1], /^e2e\/own,2.*,pass,$/);
  // Playwright without a test, and a stack trace of the stack itself.
  fs.writeFileSync(path.join(root, 'e2e.sh'), 'echo "Error: No tests found."; echo "    at start (up.ts:3:1)"; exit 1');
  assert.equal(await start('e2e/none'), 2);
  assert.equal(list()[0], 'e2e/none,0,0,0,,');
  assert.match(list()[3], /^jest\/buy,2.*,pass,$/);
  // A run of `e2e` with a command of its own, off the stack, in which no test ran.
  assert.equal(await start('e2e/own without tests'), 2);
  assert.ok(lines.includes('e2e/own without tests: no test ran, its row stays as it is'));
  assert.equal(list()[2], 'e2e/own without tests,0,0,0,,');

  const failing = repository(t, [{ name: 'a', command: 'true' }], { prepare: 'false' });
  assert.equal(await failing.start('a'), 2);
  assert.equal(failing.lines[0], 'a: no test ran, its row stays as it is');
});

test('a green run whose own tests are all skipped keeps its row; a red one is entered', async (t) => {
  const { root, start, lines, list } = repository(t, [
    { name: 'e2e/a', files: ['a.spec.ts'] },
    { name: 'e2e/own', command: SKIPPED },
    { name: 'jest/buy', tests: ['buy'] },
  ]);
  const e2e = path.join(root, 'e2e.sh');
  fs.writeFileSync(e2e, SKIPPED);
  const definition = path.join(root, 'scripts/test-runs/runs.json');
  const todo = 'echo \\"Test Suites: 1 passed, 1 total\\"; echo \\"Tests:       1 todo, 1 total\\" #';
  const text = fs.readFileSync(definition, 'utf8');
  fs.writeFileSync(definition, text.replace('echo \\"Tests:       1 passed, 1 total\\" #', todo));
  assert.equal(await start('e2e/a', 'e2e/own', 'jest/buy'), 2);
  for (const name of ['e2e/a', 'e2e/own', 'jest/buy']) {
    assert.ok(lines.includes(`${name}: no test ran, its row stays as it is`), name);
  }
  assert.deepEqual(list(), ['e2e/a,0,0,0,,', 'e2e/own,0,0,0,,', 'jest/buy,0,0,0,,']);
  // The route gate fails on routes the skipped tests did not open: a red run is a result.
  fs.writeFileSync(e2e, `${SKIPPED}; exit 1`);
  assert.equal(await start('e2e/a'), 1);
  assert.match(list()[0], /^e2e\/a,2.*,fail,$/);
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

test('the e2e runs of a call share one stack: up once, each run its tests alone, down once', async (t) => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true }));
  const runs = [
    { name: 'e2e/a', files: ['a.spec.ts'] },
    { name: 'jest/buy', tests: ['buy'] },
    { name: 'e2e/b', files: ['b.spec.ts', 'shared/c.spec.ts'] },
    SETUP,
  ];
  const { root, lines, list, calls } = repository(t, runs);
  // A clock that only the steps move: the up takes 1 s, the tests of e2e/a 2 s and those of e2e/b 4 s.
  const clock = path.join(root, 'clock');
  fs.writeFileSync(clock, '0');
  const began = Date.now();
  const now = () => began + Number(fs.readFileSync(clock, 'utf8'));
  const tests = `echo "tests $*" >> ${root}/calls; pwd >> ${outside}/copies; ${PASSED}`;
  fs.writeFileSync(
    path.join(root, 'e2e.sh'),
    `${tests}; case "$1" in *b.spec.ts) echo 7000 > ${clock}; exit 1 ;; *) echo 3000 > ${clock} ;; esac`,
  );
  // Every run is due; a red one makes the call red.
  assert.equal(await main([], { root, log: (line) => lines.push(line), now }), 1);
  assert.deepEqual(calls(), [
    'up',
    'healthy',
    'reset',
    'tests specs/a.spec.ts',
    'healthy',
    'reset',
    'tests specs/b.spec.ts specs/shared/c.spec.ts',
    'down',
  ]);
  const [a, b, setup, buy] = list();
  assert.match(a, /^e2e\/a,.*,pass,$/);
  assert.match(b, /^e2e\/b,.*,fail,$/);
  assert.match(setup, /^e2e\/stack setup,.*,pass,$/);
  assert.match(buy, /^jest\/buy,.*,pass,$/);
  // The time of a run is that of its tests, and the time of the up is the setup's alone.
  assert.deepEqual([a, b, setup, buy].map(secondsOf), [2, 4, 1, 0]);
  assert.equal(lines[0], 'e2e/stack setup: brings the stack up once for 2 e2e runs');
  assert.ok(lines.some((line) => /^test-run \S+ \d+\.\d{3} \d+ pass e2e\/stack setup$/.test(line)));
  // One copy of the repository for the stack, removed at the end.
  const copies = fs.readFileSync(`${outside}/copies`, 'utf8').trim().split('\n');
  assert.equal(new Set(copies).size, 1);
  assert.ok(copies[0] !== root && !fs.existsSync(copies[0]));
});

test('started alone, the setup brings the stack up and down and is timed', async (t) => {
  const { start, list, calls } = repository(t, [SETUP, { name: 'e2e/a', files: ['a.spec.ts'] }]);
  assert.equal(await start('e2e/stack setup'), 0);
  assert.deepEqual(calls(), ['up', 'down']);
  assert.deepEqual(list()[0], 'e2e/a,0,0,0,,');
  assert.match(list()[1], /^e2e\/stack setup,2.*,pass,$/);
});

test('a broken stack goes down and up again before the next run, as time of the setup', async (t) => {
  const { root, start, lines, list, calls } = repository(t, [
    { name: 'e2e/a', files: ['a.spec.ts'] },
    { name: 'e2e/b', files: ['b.spec.ts'] },
    SETUP,
  ]);
  // The first run breaks the stack.
  fs.writeFileSync(path.join(root, 'e2e.sh'), `echo "tests $*" >> ${root}/calls; touch ${root}/broken; ${PASSED}`);
  assert.equal(await start('e2e/a', 'e2e/b'), 0);
  assert.deepEqual(calls(), [
    'up',
    'healthy',
    'reset',
    'tests specs/a.spec.ts',
    'healthy',
    'down',
    'up',
    'reset',
    'tests specs/b.spec.ts',
    'down',
  ]);
  assert.ok(lines.includes('e2e/stack setup: the stack is broken before e2e/b; down and up again'));
  for (const row of list()) assert.match(row, /,pass,$/);
});

test('a stack that does not come up runs no test, its setup is red, and it still goes down', async (t) => {
  const { root, start, lines, list, calls } = repository(t, [
    { name: 'e2e/a', files: ['a.spec.ts'] },
    { name: 'e2e/b', files: ['b.spec.ts'] },
    SETUP,
  ]);
  fs.writeFileSync(path.join(root, 'up-fails'), '');
  assert.equal(await start(), 1);
  assert.deepEqual(calls(), ['up', 'down']);
  assert.ok(lines.includes('e2e/a: no test ran, its row stays as it is'));
  assert.ok(lines.includes('e2e/b: no test ran, its row stays as it is'));
  assert.deepEqual(list().slice(0, 2), ['e2e/a,0,0,0,,', 'e2e/b,0,0,0,,']);
  assert.match(list()[2], /^e2e\/stack setup,2.*,fail,$/);

  // Brought up again after a broken check, it may fail as well: the runs after it run no test either.
  fs.rmSync(path.join(root, 'up-fails'));
  fs.writeFileSync(path.join(root, 'e2e.sh'), `touch ${root}/up-fails ${root}/broken; ${PASSED}`);
  assert.equal(await start('e2e/a', 'e2e/b'), 1);
  assert.match(list()[0], /^e2e\/a,2.*,pass,$/);
  assert.equal(list()[1], 'e2e/b,0,0,0,,');
  assert.match(list()[2], /^e2e\/stack setup,2.*,fail,$/);
});

// The other run holds the lock with flock itself; without flock there is no lock to wait for ('without flock …' below).
// The timeout only ends a wait for a line that never comes.
const LOCKED = { skip: !HAS_FLOCK && 'no flock', timeout: 60_000 };
test('the wait for the lock of the stack is no part of any time', LOCKED, async (t) => {
  const { root, lines, list } = repository(t, [{ name: 'e2e/a', files: ['a.spec.ts'] }, SETUP]);
  const lock = path.join(root, 'stack.lock');
  // Another run holds the lock until its input ends.
  const other = spawn('flock', [lock, 'sh', '-c', 'echo held; read -r _'], { stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(() => other.stdin.end());
  await new Promise((resolve) => other.stdout.once('data', resolve));
  const waiting = 'e2e/stack setup: Another run holds the stack on this machine; waiting for it to end...';
  // A clock that only the wait for the lock moves, by 1.5 s; then the other run ends.
  let time = Date.now();
  const log = (line) => {
    lines.push(line);
    if (line !== waiting) return;
    time += 1500;
    other.stdin.end();
  };
  assert.equal(await main(['e2e/a'], { root, log, now: () => time }), 0);
  assert.ok(lines.includes(waiting), lines.join('\n'));
  assert.deepEqual(list().map(secondsOf), [0, 0]);
});

test('a lock that cannot be taken starts nothing', async (t) => {
  const { root, start, list } = repository(t, [{ name: 'e2e/a', files: ['a.spec.ts'] }], {
    lock: '/nonexistent-directory/stack.lock',
  });
  await assert.rejects(start('e2e/a'), /^Error: the lock \S+ of the stack cannot be taken \(exit code 1\)$/);
  assert.ok(!fs.existsSync(path.join(root, 'calls')));
  assert.deepEqual(list(), []);
});

test('a wait for the lock that fails starts nothing', async (t) => {
  const { root, start, lines, list } = repository(t, [{ name: 'e2e/a', files: ['a.spec.ts'] }]);
  // A flock that fails, also when it waits for the lock: nobody holds the lock, so no run may start.
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-bin-'));
  t.after(() => fs.rmSync(bin, { recursive: true }));
  fs.writeFileSync(path.join(bin, 'flock'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  setEnv(t, 'PATH', `${bin}${path.delimiter}${process.env.PATH}`);
  await assert.rejects(start('e2e/a'), /^Error: the lock \S+ of the stack cannot be taken \(exit code 1\)$/);
  const waiting = 'e2e/stack setup: Another run holds the stack on this machine; waiting for it to end...';
  assert.ok(lines.includes(waiting), lines.join('\n'));
  assert.ok(!fs.existsSync(path.join(root, 'calls')));
  assert.deepEqual(list(), []);
});

test('a copy that fails leaves no part of it behind, and on the stack it frees the lock', async (t) => {
  const { root, start } = repository(t, [
    { name: 'a', command: 'true' },
    { name: 'e2e/a', files: ['a.spec.ts'] },
  ]);
  // A named pipe, which no copy takes.
  assert.equal(spawnSync('mkfifo', [path.join(root, 'src/pipe')]).status, 0);
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-tmp-'));
  t.after(() => fs.rmSync(temporary, { recursive: true }));
  setEnv(t, 'TMPDIR', temporary);
  await assert.rejects(start('a'));
  assert.deepEqual(fs.readdirSync(temporary), []);
  await assert.rejects(start('e2e/a'));
  assert.deepEqual(fs.readdirSync(temporary), []);
  assert.ok(!fs.existsSync(path.join(root, 'calls')));
  if (HAS_FLOCK) assert.ok(await isLockFree(path.join(root, 'stack.lock')), 'the lock is free after the failed copy');
});

test('a broken stack that does not go down gets no up on top: no further run, the setup is red', async (t) => {
  const { root, start, lines, list, calls } = repository(t, [
    { name: 'e2e/a', files: ['a.spec.ts'] },
    { name: 'e2e/b', files: ['b.spec.ts'] },
    SETUP,
  ]);
  // The first run breaks the stack, and its down fails once.
  fs.writeFileSync(
    path.join(root, 'e2e.sh'),
    `echo "tests $*" >> ${root}/calls; touch ${root}/broken ${root}/down-fails; ${PASSED}`,
  );
  assert.equal(await start('e2e/a', 'e2e/b'), 1);
  assert.deepEqual(calls(), ['up', 'healthy', 'reset', 'tests specs/a.spec.ts', 'healthy', 'down', 'down']);
  assert.ok(lines.includes('e2e/stack setup: the broken stack did not go down before e2e/b; no further run starts'));
  assert.ok(lines.includes('e2e/b: no test ran, its row stays as it is'));
  assert.match(list()[0], /^e2e\/a,2.*,pass,$/);
  assert.equal(list()[1], 'e2e/b,0,0,0,,');
  assert.match(list()[2], /^e2e\/stack setup,2.*,fail,$/);
});

test('a last down that fails makes the setup and the call red; the lock is freed, the copy removed', async (t) => {
  const { root, start, list, calls } = repository(t, [{ name: 'e2e/a', files: ['a.spec.ts'] }, SETUP]);
  fs.writeFileSync(path.join(root, 'down-fails'), '');
  fs.writeFileSync(path.join(root, 'e2e.sh'), `echo "tests $*" >> ${root}/calls; pwd > ${root}/copy; ${PASSED}`);
  assert.equal(await start('e2e/a'), 1);
  assert.deepEqual(calls(), ['up', 'healthy', 'reset', 'tests specs/a.spec.ts', 'down']);
  assert.match(list()[0], /^e2e\/a,2.*,pass,$/);
  assert.match(list()[1], /^e2e\/stack setup,2.*,fail,$/);
  const copy = fs.readFileSync(path.join(root, 'copy'), 'utf8').trim();
  assert.ok(copy !== root && !fs.existsSync(copy), copy);
  if (HAS_FLOCK) assert.ok(await isLockFree(path.join(root, 'stack.lock')), 'the lock is free after the call');
});

test('a stop during a run on the stack enters nothing, and the stack still goes down', async (t) => {
  const { root, list, calls } = repository(t, [{ name: 'e2e/a', files: ['a.spec.ts'] }, SETUP]);
  fs.writeFileSync(path.join(root, 'e2e.sh'), 'trap "exit 0" TERM; echo testing; sleep 60 & wait');
  const code = `require(${JSON.stringify(START)}).main(['e2e/a'], { root: ${JSON.stringify(root)} })`;
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stderr.on('data', (chunk) => (output += chunk));
  child.stdout.on('data', (chunk) => {
    output += chunk;
    if (String(chunk).includes('testing')) child.kill('SIGTERM');
  });
  const status = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(status, 1);
  assert.match(output, /stopped, no result entered/);
  assert.deepEqual(calls(), ['up', 'healthy', 'reset', 'down']);
  assert.deepEqual(list(), []);
});

test('a stop during the down of the stack still frees the lock and removes the copy', async (t) => {
  const { root, list, calls } = repository(t, [{ name: 'e2e/a', files: ['a.spec.ts'] }, SETUP]);
  fs.writeFileSync(path.join(root, 'slow-down'), '');
  const lock = path.join(root, 'stack.lock');
  // After the stop the process stays a while, so the lock is seen free while it still lives.
  const code = `require(${JSON.stringify(START)}).main(['e2e/a'], { root: ${JSON.stringify(root)} })
    .catch((error) => { console.log('rejected: ' + error.message); setTimeout(() => {}, 10000); })`;
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill('SIGKILL'));
  let output = '';
  child.stderr.on('data', (chunk) => (output += chunk));
  await new Promise((resolve) => {
    child.stdout.on('data', (chunk) => {
      output += chunk;
      if (String(chunk).includes('going down')) child.kill('SIGTERM');
      if (output.includes('rejected: ')) resolve();
    });
  });
  assert.match(output, /rejected: stopped, no result entered/);
  assert.deepEqual(calls(), ['up', 'healthy', 'reset', 'tests specs/a.spec.ts', 'down']);
  const copy = fs.readFileSync(path.join(root, 'copy'), 'utf8').trim();
  assert.ok(copy !== root && !fs.existsSync(copy), copy);
  if (HAS_FLOCK) assert.ok(await isLockFree(lock), 'the lock is free while the stopped process still lives');
  // The result of the run is entered before the down; the setup's is not, since its time did not end.
  assert.match(list()[0], /^e2e\/a,2.*,pass,$/);
  assert.equal(list()[1], 'e2e/stack setup,0,0,0,,');
});

test('a reset that fails runs no further test, and the setup is red', async (t) => {
  const { root, start, lines, list, calls } = repository(t, [
    { name: 'e2e/a', files: ['a.spec.ts'] },
    { name: 'e2e/b', files: ['b.spec.ts'] },
    SETUP,
  ]);
  fs.writeFileSync(path.join(root, 'reset-fails'), '');
  assert.equal(await start(), 1);
  assert.deepEqual(calls(), ['up', 'healthy', 'reset', 'down']);
  assert.ok(lines.includes('e2e/a: no test ran, its row stays as it is'));
  assert.ok(lines.includes('e2e/b: no test ran, its row stays as it is'));
  assert.deepEqual(list().slice(0, 2), ['e2e/a,0,0,0,,', 'e2e/b,0,0,0,,']);
  assert.match(list()[2], /^e2e\/stack setup,2.*,fail,$/);
});

test('without flock the stack takes no lock and says so, as run.sh does', async (t) => {
  const { start, lines, list } = repository(t, [{ name: 'e2e/a', files: ['a.spec.ts'] }, SETUP]);
  // A PATH with bash alone: the stand-ins of the stack need nothing else.
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-bin-'));
  const bash = spawnSync('sh', ['-c', 'command -v bash'], { encoding: 'utf8' }).stdout.trim();
  fs.symlinkSync(bash, path.join(bin, 'bash'));
  const before = process.env.PATH;
  process.env.PATH = bin;
  t.after(() => {
    process.env.PATH = before;
    fs.rmSync(bin, { recursive: true });
  });
  assert.equal(await start('e2e/a'), 0);
  process.env.PATH = before;
  const warning = 'e2e/stack setup: No flock on this machine: do not start a second run before this one has ended.';
  assert.ok(lines.includes(warning), lines.join('\n'));
  assert.match(list()[0], /^e2e\/a,2.*,pass,$/);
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

test('--record adds an entry and leaves the file, --into-file changes the file and adds none', async (t) => {
  const row = 'a,2026-12-24T09:00:00Z,1.000,4,pass,';
  const { root, file, start, list } = repository(t, [{ name: 'a', command: 'true' }], { rows: `${row}\n` });
  const before = fs.readFileSync(file, 'utf8');
  const output = path.join(root, 'output');
  const entries = () => fs.readdirSync(path.join(root, 'docs/test-results')).length;

  fs.writeFileSync(output, 'test-run 2026-12-24T10:00:00Z 2.000 4 pass a\n');
  assert.equal(await start('--record', output), 0);
  assert.deepEqual([fs.readFileSync(file, 'utf8'), entries()], [before, 1]);
  assert.deepEqual(list(), ['a,2026-12-24T10:00:00Z,2.000,4,pass,']);

  fs.writeFileSync(output, 'test-run 2026-12-24T11:00:00Z 3.000 4 fail a\n');
  assert.equal(await start('--into-file', output), 0);
  assert.equal(fs.readFileSync(file, 'utf8'), `${HEADER}\na,2026-12-24T11:00:00Z,3.000,4,fail,\n`);
  assert.equal(entries(), 1);
  assert.deepEqual(list(), ['a,2026-12-24T11:00:00Z,3.000,4,fail,']);
});

test('of two results of the same time the failure is entered, whichever comes first', async (t) => {
  const results = ['2.000 4 pass a', '3.000 4 fail a'].map((result) => `test-run 2026-12-24T10:00:00Z ${result}`);
  for (const option of ['--record', '--into-file']) {
    for (const lines of [results, results.toReversed()]) {
      const { root, start, list } = repository(t, [{ name: 'a', command: 'true' }]);
      const output = path.join(root, 'output');
      // In one call, and again in a call of its own for each.
      for (const text of [lines.join('\n'), ...lines]) {
        fs.writeFileSync(output, `${text}\n`);
        assert.equal(await start(option, output), 0);
        assert.deepEqual(list(), ['a,2026-12-24T10:00:00Z,3.000,4,fail,'], `${option} ${text}`);
      }
    }
  }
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

test('starts no e2e run with a switch set other than test, whose results the rows hold', async (t) => {
  const { root, start, lines, list } = repository(t, [
    { name: 'a', command: 'true' },
    { name: 'e2e/x', files: ['x.spec.ts'] },
  ]);
  setEnv(t, 'E2E_SWITCH_SET', 'prd');
  assert.equal(await start('e2e/x'), 2);
  assert.match(lines[0], /^E2E_SWITCH_SET: /);
  assert.deepEqual(list(), []);
  assert.ok(!fs.existsSync(path.join(root, 'calls')));
  assert.equal(await start('a'), 0);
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
