'use strict';

/*
 * Starts single heavy test runs (runs.json) and enters their results into docs/test-results.csv.
 *
 *   node scripts/test-runs/start.js --list           name the due runs and why
 *   node scripts/test-runs/start.js                  start every due run, one after the other (an ignored one is not due)
 *   node scripts/test-runs/start.js <name>...        start these runs
 *   node scripts/test-runs/start.js --record <file>  enter the results in the output of runs made elsewhere
 *
 * Each run gets a copy of the repository of its own in the directory for temporary files, with its own packages and
 * output, and the copy is removed at the end, so no run sees a file of another one. What two runs of one machine
 * cannot both have is named under `shared` in runs.json; the start command waits there for the other run to end.
 *
 * What only GitHub can run is not started here: its command is named, and the same call enters the newest run a person
 * started on the branch checked out here, once it ended (read with `gh`).
 *
 * A result comes only from a run that ended: its output must show that tests ran or could not be read, else the row
 * stays as it is. It is printed as one line, which --record reads again:
 *
 *   test-run <start of the run> <seconds> <cores of the machine> <pass or fail> <name>
 *
 * A green result empties the `ignored_until` of its row (list.js), a red one leaves it.
 */

const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { REASONS, reasonOf } = require('./check');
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
// The message of e2e-stack/scripts/run.sh while another run holds the stack: the time of the run starts after it.
const WAITING = 'Another run holds the stack';
const NOT_COPIED =
  /(^|\/)(node_modules|test-results|playwright-report|\.env|\.env\.(backup|generated|local))$|^(\.git|\.cache-synpress|build|coverage|dist|widget)$/;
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
function enterRecords(output, { root, now, log }) {
  const file = path.join(root, LIST);
  const { runs } = loadDefinition(root);
  const rows = parseList(fs.readFileSync(file, 'utf8'));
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
    const last = before.split(',')[0];
    if (last !== '0' && Date.parse(last) >= at) continue;
    rows.set(name, `${time},${seconds},${cores},${result},${result === 'pass' ? '' : untilOf(before)}`);
    entered += 1;
  }
  fs.writeFileSync(file, formatList(runs, rows));
  return entered;
}

// Runs a command to its end and gives its exit code, its output and its time.
function execute(command, cwd, env) {
  return new Promise((resolve, reject) => {
    let start = new Date();
    let output = '';
    let waiting = false;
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
      if (text.includes(WAITING)) waiting = true;
      else if (waiting) {
        waiting = false;
        start = new Date();
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('close', (code) => {
      process.removeListener('SIGINT', stop).removeListener('SIGTERM', stop);
      if (stopped) reject(new Error('stopped, no result entered'));
      else resolve({ code, output, start, seconds: (Date.now() - start) / 1000 });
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

// Starts one run in a copy of its own and gives its line, or null when no test ran.
async function startRun(run, { commands, prepare, shared }, { root, log }) {
  const group = groupOf(run);
  const env = environmentOf(root);
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'test-run-'));
  try {
    fs.cpSync(root, copy, { recursive: true, filter: (from) => !NOT_COPIED.test(path.relative(root, from)) });
    if (shared[group]) log(`${run.name}: one at a time on a machine (${shared[group]})`);
    // The containers of the other two groups install their packages themselves.
    if (!['e2e', 'visual'].includes(group) && (await execute(prepare, copy, env)).code !== 0) return null;
    const { code, output, start, seconds } = await execute(commandOf(run, commands, copy), copy, env);
    if (RAN[group] && !RAN[group].test(output)) return null;
    return lineOf(run, start, seconds, os.cpus().length, code === 0);
  } finally {
    // A container may leave files of another user, which only that user can remove: that is no reason to lose a result.
    try {
      fs.rmSync(copy, { recursive: true, force: true });
    } catch (error) {
      log(`${run.name}: remove ${copy} by hand (${error.code})`);
    }
  }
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
  if (option === '--record' && args.length === 2) {
    log(`${enterRecords(fs.readFileSync(file, 'utf8'), { root, now: now(), log })} results entered`);
    return 0;
  }
  const definition = loadDefinition(root);
  const { runs } = definition;
  const unknown = args.filter((name) => name !== '--list' && !runs.some((run) => run.name === name));
  if (unknown.length || (option === '--list' && args.length > 1)) {
    log(`usage: start.js [--list | <name>... | --record <file>]${unknown.map((name) => `\nno run: ${name}`).join('')}`);
    return 2;
  }

  const rows = parseList(fs.readFileSync(path.join(root, LIST), 'utf8'));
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

  let isRed = false;
  let isMissing = false;
  // A wrong `ignored_until` is no reason to start a run: list.js corrects it.
  const started = args.length
    ? runs.filter(({ name }) => args.includes(name))
    : due.filter(({ reason }) => reason !== REASONS.ignore).map(({ run }) => run);
  for (const run of started) {
    const isOnGithub = run.command?.startsWith('gh workflow run ');
    const line = isOnGithub ? tryReadRun(run, root, log) : await startRun(run, definition, { root, log });
    if (line) log(line);
    // A run on GitHub whose result the row already holds is no new one.
    if (line && (enterRecords(line, { root, now: now(), log }) || !isOnGithub)) {
      isRed ||= line.includes(' fail ');
      continue;
    }
    isMissing = true;
    if (isOnGithub) log(`${run.name}: runs only on GitHub; no new result there, start it: ${run.command}`);
    else log(`${run.name}: no test ran, its row stays as it is`);
  }
  if (isRed) return 1;
  return isMissing ? 2 : 0;
}

module.exports = { RAN, lineOf, main };

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
