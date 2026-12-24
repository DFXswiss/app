'use strict';

/*
 * The one command for the measurements of docs/response-times.csv: it names the pages that are due and measures exactly
 * those, on the Docker test stack (e2e-stack/), never on production.
 *
 *   node scripts/response-times/measure.js --list       name the due pages, start nothing
 *   node scripts/response-times/measure.js              measure every due page that has a measuring test
 *   node scripts/response-times/measure.js /buy /sell   measure only these pages, for example those a change touches
 *
 * Due is what check.js calls red: no row, no measurement, unreadable, in the future or older than its limit. The measuring
 * test of a page is its entry in e2e-stack/specs/fixtures/page-visits.json (e2e-stack/specs/response-times.spec.ts).
 *
 * Every measurement stands alone. Each page gets a run of its own: a fresh stack, its own user and data, and the removal
 * of the stack with its database at the end, whatever the other pages do. Only the record of that page out of that run
 * goes through update.js into the file; every other row stays, and a page whose test did not pass keeps its old one. A
 * machine holds one stack at a time, so e2e-stack/scripts/run.sh lets a second start wait for the first (its lock).
 * Nothing is estimated, and nothing starts by a schedule.
 *
 * Exit code: 0 every asked page has a new measurement (or none is due), 1 at least one has none, 2 a wrong argument or
 * a file update.js cannot read.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { REASONS, judge } = require('./check');
const { listEndpoints } = require('./routes');
const { FILE, ROOT, main: update, parseCsv, parseRecords } = require('./update');

const VISITS = path.join(ROOT, 'e2e-stack', 'specs', 'fixtures', 'page-visits.json');
const RUN = path.join(ROOT, 'e2e-stack', 'scripts', 'run.sh');
const SPEC = 'response-times.spec.ts';

// The arguments of e2e-stack/scripts/run.sh for the test of this page and no other: the title of a test ends with the
// page.
function runArguments(page) {
  return [SPEC, '--grep', `response time of ${page.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`];
}

// Runs the measuring test of a page, shows its output and gives it back with the exit code.
function runTest(page) {
  return new Promise((resolve, reject) => {
    const child = spawn('bash', [RUN, ...runArguments(page)], {
      env: { ...process.env, E2E_MEASURE_PAGES: '1' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const chunks = [];
    child.stdout.on('data', (chunk) => {
      chunks.push(chunk);
      process.stdout.write(chunk);
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output: Buffer.concat(chunks).toString('utf8') }));
  });
}

// Hands the records of the page out of its own run to update.js, the only writer of the file. A run without one writes
// nothing.
function store(page, output, options) {
  const lines = output.split('\n').filter((line) => parseRecords(line).some((record) => record.endpoint === page));
  if (!lines.length) return;

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'response-times-'));
  try {
    const file = path.join(directory, 'run.log');
    fs.writeFileSync(file, lines.join('\n'));
    update([file], options);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

async function main(
  args,
  {
    file = FILE,
    endpoints = listEndpoints(ROOT),
    visits = JSON.parse(fs.readFileSync(VISITS, 'utf8')),
    run = runTest,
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

  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const { due } = judge(text, endpoints);
  const asked = names.length ? names : [...due.keys()];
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
  const timeOf = (page) =>
    fs.existsSync(file) ? (parseCsv(fs.readFileSync(file, 'utf8')).get(page)?.measuredAt ?? '') : '';
  try {
    timeOf(measurable[0]);
  } catch (error) {
    log(`update.js cannot read the file, so nothing is measured: ${error.message}`);
    log('Restore the last version update.js wrote (git), then start again.');
    return 2;
  }

  const failed = [];
  let isRunFailed = false;
  for (const page of measurable) {
    const before = timeOf(page);
    const { code, output } = await run(page);
    store(page, output, { file, endpoints, log });
    if (timeOf(page) === before) failed.push(page);
    if (code) {
      isRunFailed = true;
      log(`The run of ${page} ended with exit code ${code}.`);
    }
  }

  log(`${measurable.length - failed.length} of ${asked.length} pages measured; commit docs/response-times.csv.`);
  if (failed.length) log(['No new measurement, the old row stays:', ...failed.map(describe)].join('\n'));
  return failed.length || others.length || isRunFailed ? 1 : 0;
}

module.exports = { SPEC, VISITS, main, runArguments };

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (error) => {
      console.error(error);
      process.exitCode = 1;
    },
  );
}
