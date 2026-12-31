'use strict';

/*
 * The one command for the measurements of docs/response-times.csv: it names the pages that are due and measures exactly
 * those, on a test stack of its own (e2e-stack/scripts/page-stack.sh, which says what it needs), never on production.
 *
 *   node scripts/response-times/measure.js --list       name the due pages, start nothing
 *   node scripts/response-times/measure.js              measure every due page that has a measuring test
 *   node scripts/response-times/measure.js /buy /sell   measure only these pages, for example those a change touches
 *
 * Measured in a test VM, the last lines of the output are the records: written to a file, `update.js <file>` enters them
 * into the checkout.
 *
 * Due is what check.js calls red: no row, no measurement, unreadable, in the future or older than its limit; an
 * ignored row is not due, and a wrong `ignored_until` or maximum is for whoever set it to correct. The measuring
 * test of a page is its entry in e2e-stack/specs/fixtures/page-visits.json (e2e-stack/specs/response-times.spec.ts).
 *
 * The app and its backends are built once per start, into a directory that is removed at the end. PAGE_STACK_BUILD names
 * a directory `page-stack.sh prepare` built before instead: it is taken as it is and stays, so several starts share one
 * build. Each page gets a run of its own with a fresh stack, and only the record of that page out of that run goes
 * through update.js into the list, as a new entry in docs/response-times/.
 *
 * Exit code: 0 every asked page has a new measurement (or none is due), 1 at least one has none, 2 a wrong argument or
 * a file update.js cannot read.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { TIMES, readList } = require('../test-runs/entries');
const { REASONS, judge } = require('./check');
const { listEndpoints } = require('./routes');
const { FILE, LIMIT_PROBLEMS, ROOT, main: update, parseCsv, parseRecords } = require('./update');

const VISITS = path.join(ROOT, 'e2e-stack', 'specs', 'fixtures', 'page-visits.json');
const STACK = path.join(ROOT, 'e2e-stack', 'scripts', 'page-stack.sh');
const SPEC = 'response-times.spec.ts';
const SIGNALS = ['SIGHUP', 'SIGINT', 'SIGTERM'];

// The arguments of Playwright for the test of this page and no other: the title of a test ends with the page.
function runArguments(page) {
  return [SPEC, '--project=chromium', '--grep', `response time of ${page.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`];
}

// Runs a command as a process group of its own, shows its output and gives it back with the exit code.
function execute(command, args, env, onStart) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      detached: true,
      env: { ...process.env, E2E_MEASURE_PAGES: '1', ...env },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    onStart(child);
    const chunks = [];
    child.stdout.on('data', (chunk) => {
      chunks.push(chunk);
      process.stdout.write(chunk);
    });
    child.on('error', reject);
    // Ended by a signal, a command has no exit code: that is no success either.
    child.on('close', (code) => resolve({ code: code ?? 1, output: Buffer.concat(chunks).toString('utf8') }));
  });
}

// Builds the stack once and gives what runs the test of a page on a fresh one, and what removes the build. A signal ends
// what runs; the caller then removes the build as after any other failure. A build made before (`built`) is taken as it
// is and never removed.
async function prepareStack(stack = STACK, built = process.env.PAGE_STACK_BUILD) {
  const directory = built || fs.mkdtempSync(path.join(os.tmpdir(), 'page-stack-build-'));
  let child;
  let stopped;
  const stop = (signal) => {
    stopped = signal;
    if (child?.exitCode === null && child.signalCode === null) process.kill(-child.pid, 'SIGTERM');
  };
  SIGNALS.forEach((signal) => process.on(signal, stop));
  const remove = () => {
    SIGNALS.forEach((signal) => process.off(signal, stop));
    if (!built) fs.rmSync(directory, { recursive: true, force: true });
  };
  const start = async (args, env = {}) => {
    const checkStopped = () => {
      if (stopped) throw new Error(`stopped by ${stopped}`);
    };
    checkStopped();
    const result = await execute('bash', [stack, ...args], env, (started) => (child = started));
    checkStopped();
    return result;
  };
  try {
    const { code } = built ? { code: 0 } : await start(['prepare', directory]);
    if (code) throw new Error(`the stack was not built (exit code ${code}), nothing is measured`);
  } catch (error) {
    remove();
    throw error;
  }
  // The clearance of the staff accounts takes half of a run, and no customer or guest page needs it.
  const run = (page, { as } = {}) =>
    start(
      ['run', directory, ...runArguments(page)],
      ['customer', 'guest', 'wallet'].includes(as) ? { E2E_NO_STAFF: '1' } : {},
    );
  return { run, remove };
}

// Hands the records of the page out of its own run to update.js, the only writer of the list, and gives them back. A run
// without one writes nothing.
function store(page, output, options) {
  const lines = output.split('\n').filter((line) => parseRecords(line).some((record) => record.endpoint === page));
  if (!lines.length) return lines;

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'response-times-'));
  try {
    const file = path.join(directory, 'run.log');
    fs.writeFileSync(file, lines.join('\n'));
    update([file], options);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
  return lines;
}

async function main(
  args,
  {
    file = FILE,
    endpoints = listEndpoints(ROOT),
    visits = JSON.parse(fs.readFileSync(VISITS, 'utf8')),
    prepare = prepareStack,
    log = console.log,
  } = {},
) {
  const isList = args.includes('--list');
  const names = [...new Set(args.filter((arg) => arg !== '--list'))];
  const unknown = names.filter((name) => !endpoints.includes(name));
  if (unknown.length || (isList && names.length)) {
    log(unknown.length ? `no page of the router: ${unknown.join(', ')}` : '--list takes no page');
    log('usage: measure.js [--list | <page> ...]');
    return 2;
  }

  const refuse = (error) => {
    log(`update.js cannot read the list, so nothing is measured: ${error.message}`);
    log('Restore the last version update.js wrote (git), then start again.');
    return 2;
  };
  let text;
  try {
    text = fs.existsSync(file) ? readList(TIMES, file) : null;
  } catch (error) {
    return refuse(error); // an entry; a row of the file that cannot be read is due
  }
  const { due, ignored } = judge(text, endpoints);
  const asked = names.length
    ? names
    : [...due.keys()].filter((page) => due.get(page) !== 'ignore' && !(due.get(page) in LIMIT_PROBLEMS));
  if (ignored.length) {
    log(
      [`${ignored.length} pages ignored:`, ...ignored.map(({ page, until }) => `- ${page} until ${until}`)].join('\n'),
    );
  }
  if (!asked.length) {
    log('Nothing is due.');
    return 0;
  }

  const describe = (page) => `- ${page} (${due.has(page) ? REASONS[due.get(page)] : 'not due'})`;
  const measurable = asked.filter((page) => Object.hasOwn(visits, page));
  const others = asked.filter((page) => !Object.hasOwn(visits, page));
  if (measurable.length) log([`${measurable.length} pages to measure:`, ...measurable.map(describe)].join('\n'));
  if (others.length) {
    log(
      [
        `${others.length} pages without a measuring test (add their entry to ${path.relative(ROOT, VISITS)}):`,
        ...others.map(describe),
      ].join('\n'),
    );
  }
  if (isList) return 0;
  if (!measurable.length) return 1;

  // The time in the row of a page now; '' without a row, a measurement or a file.
  const timeOf = (page) => parseCsv(readList(TIMES, file)).get(page)?.measuredAt ?? '';
  try {
    timeOf(measurable[0]);
  } catch (error) {
    return refuse(error);
  }

  const failed = [];
  const records = [];
  let isRunFailed = false;
  const { run, remove } = await prepare();
  try {
    for (const page of measurable) {
      const before = timeOf(page);
      const { code, output } = await run(page, visits[page]);
      records.push(...store(page, output, { file, endpoints, log }));
      if (timeOf(page) === before) failed.push(page);
      if (code) {
        isRunFailed = true;
        log(`The run of ${page} ended with exit code ${code}.`);
      }
    }
  } finally {
    remove();
  }

  const measured = measurable.length - failed.length;
  log(
    `${measured} of ${asked.length} pages measured${measured ? '; commit the new entries in docs/response-times/' : ''}.`,
  );
  if (failed.length) log(['No new measurement, the old row stays:', ...failed.map(describe)].join('\n'));
  records.forEach((record) => log(record));
  return failed.length || others.length || isRunFailed ? 1 : 0;
}

module.exports = { SPEC, VISITS, main, prepareStack, runArguments };

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (error) => {
      console.error(error);
      process.exitCode = 1;
    },
  );
}
