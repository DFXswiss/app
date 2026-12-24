'use strict';

/*
 * Starts single heavy test runs (runs.json) and enters their results into docs/test-results.csv.
 *
 *   node scripts/test-runs/start.js --list           name the due runs and why
 *   node scripts/test-runs/start.js                  start every due run, one after the other
 *   node scripts/test-runs/start.js <name>...        start these runs
 *   node scripts/test-runs/start.js --record <file>  enter the results in the output of runs made elsewhere
 *
 * Each run gets a copy of the repository of its own in the directory for temporary files, with its own packages and
 * output, and the copy is removed at the end, so no run sees a file of another one. What two runs of one machine
 * cannot both have is named under `shared` in runs.json; the start command waits there for the other run to end.
 *
 * A result comes only from a run that ended here: its output must show that tests ran, else the row stays as it is. It
 * is printed as one line, which --record reads again:
 *
 *   test-run <start of the run> <seconds> <cores of the machine> <pass or fail> <name>
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LIST, ROOT, commandOf, formatList, groupOf, loadDefinition, parseList } = require('./list');

const MAX_AGE_HOURS = 72;
const RECORD = /^test-run (\S+) (\d+\.\d{3}) ([1-9]\d*) (pass|fail) (.+)$/gm;
// The line that shows that tests ran, for the groups whose command also prepares something.
const PLAYWRIGHT_RAN = /^\s+[1-9]\d* (passed|failed)\b/m;
const RAN = { e2e: PLAYWRIGHT_RAN, visual: PLAYWRIGHT_RAN, jest: /^Tests: .*\b[1-9]\d* (passed|failed)\b/m };
// The message of e2e-stack/scripts/run.sh while another run holds the stack: the time of the run starts after it.
const WAITING = 'Another run holds the stack';
const NOT_COPIED =
  /(^|\/)(node_modules|test-results|playwright-report|\.env|\.env\.(backup|generated))$|^(\.git|build|widget)$/;

const toSeconds = (date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');

// Why a row is due, or null.
function dueReason(row, now) {
  const [lastRun, , , result] = row.split(',');
  if (lastRun === '0') return 'never run';
  if (result !== 'pass') return 'red';
  return now - Date.parse(lastRun) > MAX_AGE_HOURS * 3600 * 1000 ? `older than ${MAX_AGE_HOURS} hours` : null;
}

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
    const last = rows.get(name)?.split(',')[0] ?? '0';
    if (last !== '0' && Date.parse(last) >= at) continue;
    rows.set(name, `${time},${seconds},${cores},${result}`);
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
    const result = code === 0 ? 'pass' : 'fail';
    return `test-run ${toSeconds(start)} ${seconds.toFixed(3)} ${os.cpus().length} ${result} ${run.name}`;
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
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
    .map((run) => ({ run, reason: dueReason(rows.get(run.name) ?? '0,0,0,', now()) }))
    .filter(({ reason }) => reason);
  if (option === '--list') {
    for (const { run, reason } of due) log(`${run.name}: ${reason}`);
    log(`${due.length} of ${runs.length} runs are due`);
    return 0;
  }

  let code = 0;
  for (const run of args.length ? runs.filter(({ name }) => args.includes(name)) : due.map((entry) => entry.run)) {
    if (run.workflow) {
      log(`${run.name}: runs only on GitHub (${run.command}); not started`);
      code = 2;
      continue;
    }
    const line = await startRun(run, definition, { root, log });
    if (!line) {
      log(`${run.name}: no test ran, its row stays as it is`);
      code = 2;
      continue;
    }
    log(line);
    enterRecords(line, { root, now: now(), log });
    if (line.includes(' fail ')) code ||= 1;
  }
  return code;
}

module.exports = { MAX_AGE_HOURS, dueReason, main };

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
