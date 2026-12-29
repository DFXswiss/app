'use strict';

/*
 * Starts single heavy test runs (runs.json) and enters their results into the list of docs/test-results.csv, as
 * new entries beside it (entries.js).
 *
 *   node scripts/test-runs/start.js --list           name the due runs and why
 *   node scripts/test-runs/start.js                  start every due run, one after the other (an ignored one is not due)
 *   node scripts/test-runs/start.js <name>...        start these runs
 *   node scripts/test-runs/start.js --record <file>  enter the results in the output of runs made elsewhere
 *   node scripts/test-runs/start.js --into-file <file>  the same into the CSV file itself, for the nightly measuring run
 *                                                    alone (fold.js)
 *
 * Each run gets a copy of the repository of its own in the directory for temporary files, with its own packages and
 * output, and the copy is removed at the end, so no run sees a file of another one. What two runs of one machine
 * cannot both have is named under `shared` in runs.json; the start command waits there for the other run to end.
 *
 * The runs of the full-stack harness (`e2e`) of one call share one stack instead (`stack` in runs.json): one copy of
 * the repository, whose images are built once; the lock of e2e-stack/scripts/run.sh is taken, the stack brought up,
 * every e2e run of the call executed against it one after the other (its tests and its route gate,
 * e2e-stack/scripts/tests.sh), and the stack torn down once at the end, also after a red run or a stop. Before each run
 * the stack is checked (e2e-stack/scripts/healthy.sh); a broken one is brought down and up again first, so a run that
 * broke it does not make the next one red (when that down fails, no up follows and no further run starts). Then the
 * results of the run before are emptied (e2e-stack/scripts/reset.sh), so the route gate of a run judges that run alone.
 * The time of a run is that of its tests alone. Everything else of the stack, every up, check, reset and down, is the
 * time of the run `e2e/stack setup` (SETUP), entered with each such call and green when every up, reset and down
 * succeeded; a red setup ends the call red, as every red run does. Started alone, that run brings the stack up and down
 * and nothing else. The lock is freed and the copy removed however the call ends.
 *
 * What only GitHub can run is not started here: its command is named, and the same call enters the newest run a person
 * started on the branch checked out here, once it ended (read with `gh`).
 *
 * A result comes only from a run that ended: its output must show that tests ran or could not be read, and a green one
 * that a test of its own passed (a run whose tests are all skipped is none), else the row stays as it is. It is printed
 * as one line, which --record reads again:
 *
 *   test-run <start of the run> <seconds> <cores of the machine> <pass or fail> <name>
 *
 * A green result empties the `ignored_until` of its row (list.js), a red one leaves it.
 *
 * A row of an e2e run is a result with the switch set `test`, so with E2E_SWITCH_SET=prd (e2e-stack/scripts/up.sh) none is
 * started here: e2e-stack/scripts/run.sh runs spec files with that set and enters nothing.
 */

const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { REASONS, reasonOf } = require('./check');
const { TESTS, readList, write } = require('./entries');
const { fold } = require('./fold');
const {
  LIST,
  ROOT,
  commandOf,
  formatList,
  groupOf,
  ignoreState,
  loadDefinition,
  parseList,
  resultOf,
  untilOf,
} = require('./list');

const RECORD = /^test-run (\S+) (\d+\.\d{3}) ([1-9]\d*) (pass|fail) (.+)$/gm;
// The line that shows that tests ran, or that a test file could not be read, for the groups whose command also prepares
// something. Playwright names the place of a file it cannot load, and counts such errors only beside tests that ran.
const PLAYWRIGHT_RAN = /^\s+[1-9]\d* (passed|failed|flaky)\b|^ {3}at \S+\.[cm]?[jt]sx?:\d+$/m;
const JEST_RAN = /^(Tests|Test Suites): .*\b[1-9]\d* (passed|failed)\b/m;
const RAN = { e2e: PLAYWRIGHT_RAN, visual: PLAYWRIGHT_RAN, jest: JEST_RAN };
// What the output of a green run must show: a test of its own that passed. In an e2e run the tests of the projects
// `setup` and `coverage-gate` pass even when every test of its spec files is skipped, so a line of the project `chromium`
// counts there; a Jest file with nothing but `todo` tests is a passed suite without a passed test.
const PASSED = {
  e2e: /^ +\u2713 +\d+ \[chromium\] /m,
  visual: PLAYWRIGHT_RAN,
  jest: /^Tests: .*\b[1-9]\d* passed\b/m,
};
const hasRun = (group, isGreen, output) => (isGreen ? PASSED : RAN)[group]?.test(output) ?? true;
// The run whose time is the setup of the stack the e2e runs of a call share.
const SETUP = 'e2e/stack setup';
// Takes the lock of e2e-stack/scripts/run.sh ($1) as it does, says `held`, and keeps it until its input ends. A wait for
// the lock that fails ends it without `held`, so no run starts without the lock.
const HOLD_LOCK = `exec 9> "$1" || exit 1
if ! command -v flock > /dev/null; then
  echo "No flock on this machine: do not start a second run before this one has ended."
elif ! flock --nonblock 9; then
  echo "Another run holds the stack on this machine; waiting for it to end..."
  flock 9 || exit 1
fi
echo held
read -r _ || true`;
// docs/test-results/ holds the entries of the list and is copied.
const NOT_COPIED =
  /(^|\/)(node_modules|(?<!^docs\/)test-results|playwright-report|\.env|\.env\.(backup|generated|local))$|^(\.git|\.cache-synpress|build|coverage|dist|widget)$/;
// What the workflows that run only on GitHub print about their machine.
const CORES = /\bcpu cores: ([1-9]\d*)$/m;
// The run name of a partial run, which ran only some spec files (full-stack-e2e.yml with the input specs:
// `Full-stack E2E (partial: <files>; branch …)`, visual.yml with it: `Visual regression (partial: <files>)`): it is never
// the result of a run of the list. Its job prints the lines of the runs it ran completely (job-runs.js), which --record
// enters.
const PARTIAL = /^[^(]*\(partial: /;
// How many of the newest runs on the branch are read to find the newest one that is no partial run.
const RUNS_READ = 20;

const toSeconds = (date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');

// Enters the results of an output: of each run the newest one, never an older one than the row holds.
function enterRecords(output, { root, now, log, isIntoFile = false }) {
  const file = path.join(root, LIST);
  const { runs } = loadDefinition(root);
  const rows = parseList(readList(TESTS, file));
  let entered = 0;
  for (const [line, time, seconds, cores, result, name] of output.matchAll(RECORD)) {
    const at = Date.parse(time);
    const valid = !Number.isNaN(at) && toSeconds(new Date(at)) === time && at <= now;
    if (!valid || !runs.some((run) => run.name === name)) {
      log(`left out: ${line}`);
      continue;
    }
    // A row of a run that never ran holds 0 as its time.
    const before = rows.get(name) ?? '0,,,,';
    const [last, , , held] = before.split(',');
    // Of two results of the same time the worse one stays (entries.js).
    const isWorse = last === time && held !== 'fail' && result === 'fail';
    if (last !== '0' && Date.parse(last) >= at && !isWorse) continue;
    rows.set(name, `${time},${seconds},${cores},${result},${result === 'pass' ? '' : untilOf(before)}`);
    entered += 1;
  }
  const after = formatList(runs, rows);
  if (isIntoFile) fold(TESTS, file, after);
  else write(TESTS, file, after, now);
  return entered;
}

// Runs a command to its end and gives its exit code, its output and its time, read from the clock `now`.
function execute(command, { cwd, env, now }) {
  return new Promise((resolve, reject) => {
    const start = new Date(now());
    let output = '';
    const child = spawn('bash', ['-c', command], { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stopped = false;
    // The command is a process group of its own, so a stop also reaches what it started and lets it clean up.
    const stop = (signal) => {
      stopped = true;
      process.kill(-child.pid, signal);
    };
    process.once('SIGINT', stop).once('SIGTERM', stop);
    const read = (chunk) => {
      const text = chunk.toString();
      process.stdout.write(text);
      output += text;
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('close', (code) => {
      process.removeListener('SIGINT', stop).removeListener('SIGTERM', stop);
      if (stopped) reject(new Error('stopped, no result entered'));
      else resolve({ code, output, start, seconds: (now() - start) / 1000 });
    });
  });
}

// The checkouts the full stack is built from lie beside the repository, not beside the copy.
function environmentOf(root) {
  const repos = { E2E_API_REPO: '../api', E2E_WALLET_API_REPO: '../wallet-api', E2E_FRONT_API_REPO: '../front-api' };
  const env = { ...process.env };
  for (const [name, beside] of Object.entries(repos)) env[name] = path.resolve(root, env[name] || beside);
  return env;
}

const lineOf = ({ name }, start, seconds, cores, isPassed) =>
  `test-run ${toSeconds(start)} ${seconds.toFixed(3)} ${cores} ${isPassed ? 'pass' : 'fail'} ${name}`;

// A copy of the repository in the directory for temporary files, without what belongs to one machine or one run. A copy
// that fails leaves no part of itself behind.
function copyOf(root) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'test-run-'));
  try {
    fs.cpSync(root, copy, { recursive: true, filter: (from) => !NOT_COPIED.test(path.relative(root, from)) });
  } catch (error) {
    fs.rmSync(copy, { recursive: true, force: true });
    throw error;
  }
  return copy;
}

// A container may leave files of another user, which only that user can remove: that is no reason to lose a result.
function removeCopy(copy, name, log) {
  try {
    fs.rmSync(copy, { recursive: true, force: true });
  } catch (error) {
    log(`${name}: remove ${copy} by hand (${error.code})`);
  }
}

// Starts one run in a copy of its own and gives its line, or null when no test ran.
async function startRun(run, { commands, prepare, shared }, { root, log, now }) {
  const group = groupOf(run);
  const copy = copyOf(root);
  const context = { cwd: copy, env: environmentOf(root), now };
  try {
    if (shared[group]) log(`${run.name}: one at a time on a machine (${shared[group]})`);
    // The containers of the other two groups install their packages themselves.
    if (!['e2e', 'visual'].includes(group) && (await execute(prepare, context)).code !== 0) return null;
    const { code, output, start, seconds } = await execute(commandOf(run, commands, copy), context);
    if (!hasRun(group, code === 0, output)) return null;
    return lineOf(run, start, seconds, os.cpus().length, code === 0);
  } finally {
    removeCopy(copy, run.name, log);
  }
}

// The runs that share the one stack of a call: the spec files of `e2e`, and the run of its setup.
const isOnStack = (run) => groupOf(run) === 'e2e' && (Boolean(run.files) || run.name === SETUP);

// Takes the lock of e2e-stack/scripts/run.sh, so that no other run of this machine starts or tears down a stack
// meanwhile, and gives the function that frees it. The wait for it is no part of any time. The process that holds it
// is a group of its own, so a stop from the terminal leaves the lock held until the stack is down; it ends with this
// process at the latest, when its input closes.
function holdLock(lock, log) {
  const holder = spawn('bash', ['-c', HOLD_LOCK, 'lock', lock], { detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    let isHeld = false;
    holder.stderr.on('data', (chunk) => process.stderr.write(chunk));
    readline.createInterface({ input: holder.stdout }).on('line', (line) => {
      if (line === 'held') {
        isHeld = true;
        resolve(() => holder.stdin.end());
      } else log(`${SETUP}: ${line}`);
    });
    holder.on('close', (code) => {
      if (!isHeld) reject(new Error(`the lock ${lock} of the stack cannot be taken (exit code ${code})`));
    });
  });
}

// Runs the e2e runs of a call on one stack (see the top of this file) and hands each line to `report` as soon as it
// is known: null for a run in which no test ran, and the line of SETUP last. Whatever happens after the lock is taken,
// also a copy that fails, the lock is freed.
async function startStack(runs, definition, context) {
  const free = await holdLock(definition.stack.lock, context.log);
  try {
    await runOnStack(runs, definition, context);
  } finally {
    free();
  }
}

// What startStack does while it holds the lock.
async function runOnStack(runs, { stack }, { root, log, now, report }) {
  const copy = copyOf(root);
  const context = { cwd: copy, env: environmentOf(root), now };
  const cores = os.cpus().length;
  const setup = { name: SETUP, start: null, seconds: 0, isPassed: true };
  // Everything but the tests of a run is time of the setup.
  const prepare = async (command) => {
    const { code, start, seconds } = await execute(command, context);
    setup.start ??= start;
    setup.seconds += seconds;
    return code === 0;
  };
  // A step that must succeed for the setup to be green: every up, down and reset.
  const must = async (command) => {
    const isDone = await prepare(command);
    setup.isPassed &&= isDone;
    return isDone;
  };
  const up = (why) => {
    log(`${SETUP}: ${why}`);
    return must(stack.up);
  };
  // Before each run: a broken stack goes down and up again, then the results of the run before are emptied (reset). A
  // down that fails may leave containers or volumes behind, so no up follows it: no further run starts.
  const ready = async (run) => {
    if (!(await prepare(stack.healthy))) {
      if (!(await must(stack.down))) {
        log(`${SETUP}: the broken stack did not go down before ${run.name}; no further run starts`);
        return false;
      }
      if (!(await up(`the stack is broken before ${run.name}; down and up again`))) return false;
    }
    return must(stack.reset);
  };
  try {
    const tests = runs.filter(({ name }) => name !== SETUP);
    let isUp = await up(`brings the stack up once for ${tests.length} e2e runs`);
    for (const run of tests) {
      isUp &&= await ready(run);
      if (!isUp) {
        report(run, null);
        continue;
      }
      const { code, output, start, seconds } = await execute(commandOf(run, { e2e: stack.tests }, copy), context);
      report(run, hasRun('e2e', code === 0, output) ? lineOf(run, start, seconds, cores, code === 0) : null);
    }
  } finally {
    // Also after a stop, and also when the down itself fails or is stopped: the copy is removed (and the lock freed, in
    // startStack). A down that fails makes the setup red.
    try {
      await must(stack.down);
    } finally {
      removeCopy(copy, SETUP, log);
    }
  }
  report(setup, lineOf(setup, setup.start, setup.seconds, cores, setup.isPassed));
}

// The line of the newest run a person started on GitHub for the branch checked out here, or null when none has ended.
// A partial run (PARTIAL) is passed over: it ran only some spec files.
// Its time is the sum of its jobs: they run one after another, and jobs of other suites may run in between.
// Without a branch (a detached head) there is none either: `gh` would take an empty name for every branch.
function readRun(run, root) {
  const read = (program, ...args) => execFileSync(program, args, { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 28 });
  const branch = read('git', 'branch', '--show-current').trim();
  if (!branch) return null;

  const filter = ['--workflow', path.basename(run.workflow), '--branch', branch, '--event', 'workflow_dispatch'];
  const fields = ['--json', 'databaseId,status,displayTitle'];
  const found = JSON.parse(read('gh', 'run', 'list', ...filter, '--limit', String(RUNS_READ), ...fields));
  const newest = found.find(({ displayTitle }) => !PARTIAL.test(displayTitle ?? ''));
  if (newest?.status !== 'completed') return null;

  const id = String(newest.databaseId);
  const { jobs } = JSON.parse(read('gh', 'run', 'view', id, '--json', 'jobs'));
  // A cancelled or skipped job says nothing about the code.
  if (!jobs.length || !jobs.every(({ conclusion }) => ['success', 'failure'].includes(conclusion))) return null;
  const cores = CORES.exec(read('gh', 'run', 'view', id, '--log'));
  if (!cores) return null;
  const start = Math.min(...jobs.map((job) => Date.parse(job.startedAt)));
  const time = jobs.reduce((sum, job) => sum + Date.parse(job.completedAt) - Date.parse(job.startedAt), 0);
  const isPassed = jobs.every(({ conclusion }) => conclusion === 'success');
  return lineOf(run, new Date(start), time / 1000, cores[1], isPassed);
}

// The same where git or gh is missing, not signed in or without an answer: a reason to go on, not to stop.
function tryReadRun(run, root, log) {
  try {
    return readRun(run, root);
  } catch (error) {
    log(`${run.name}: GitHub cannot be read here (${error.message.split('\n')[0]})`);
    return null;
  }
}

async function main(args, { root = ROOT, log = console.log, now = Date.now } = {}) {
  const [option, file] = args;
  if (['--record', '--into-file'].includes(option) && args.length === 2) {
    const isIntoFile = option === '--into-file';
    const entered = enterRecords(fs.readFileSync(file, 'utf8'), { root, now: now(), log, isIntoFile });
    log(`${entered} results entered`);
    return 0;
  }
  const definition = loadDefinition(root);
  const { runs } = definition;
  const unknown = args.filter((name) => name !== '--list' && !runs.some((run) => run.name === name));
  if (unknown.length || (option === '--list' && args.length > 1)) {
    log(
      `usage: start.js [--list | <name>... | --record <file> | --into-file <file>]${unknown.map((name) => `\nno run: ${name}`).join('')}`,
    );
    return 2;
  }

  const rows = parseList(readList(TESTS, path.join(root, LIST)));
  const due = runs
    .map((run) => ({ run, reason: REASONS[reasonOf(rows.get(run.name), now())] }))
    .filter(({ reason }) => reason);
  if (option === '--list') {
    const ignored = runs.filter(
      ({ name }) => rows.has(name) && ignoreState(untilOf(rows.get(name)), now()) === 'ignored',
    );
    for (const { run, reason } of due) log(`${run.name}: ${reason}`);
    for (const { name } of ignored) {
      log(`${name}: ignored until ${untilOf(rows.get(name))}, ${resultOf(rows.get(name))}`);
    }
    log(`${due.length} of ${runs.length} runs are due, ${ignored.length} ignored`);
    return 0;
  }

  // A wrong `ignored_until` is no reason to start a run: list.js corrects it.
  const started = args.length
    ? runs.filter(({ name }) => args.includes(name))
    : due.filter(({ reason }) => reason !== REASONS.ignore).map(({ run }) => run);
  if ((process.env.E2E_SWITCH_SET || 'test') !== 'test' && started.some(isOnStack)) {
    log('E2E_SWITCH_SET: a row of an e2e run is a result of the switch set test; use e2e-stack/scripts/run.sh');
    return 2;
  }

  let isRed = false;
  let isMissing = false;
  const report = (run, line, isOnGithub = false) => {
    if (line) log(line);
    // A run on GitHub whose result the row already holds is no new one.
    if (line && (enterRecords(line, { root, now: now(), log }) || !isOnGithub)) {
      isRed ||= line.includes(' fail ');
      return;
    }
    isMissing = true;
    if (isOnGithub) log(`${run.name}: runs only on GitHub; no new result there, start it: ${run.command}`);
    else log(`${run.name}: no test ran, its row stays as it is`);
  };
  let hasStack = false;
  for (const run of started) {
    // The runs on the stack all start at the place of the first of them.
    if (isOnStack(run)) {
      if (!hasStack) await startStack(started.filter(isOnStack), definition, { root, log, now, report });
      hasStack = true;
      continue;
    }
    const isOnGithub = run.command?.startsWith('gh workflow run ');
    const line = isOnGithub ? tryReadRun(run, root, log) : await startRun(run, definition, { root, log, now });
    report(run, line, isOnGithub);
  }
  if (isRed) return 1;
  return isMissing ? 2 : 0;
}

module.exports = { lineOf, main };

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
