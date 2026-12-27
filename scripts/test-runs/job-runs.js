'use strict';

/*
 * The lines of the test runs (runs.json) that one job of a heavy workflow ran completely, in the form start.js --record
 * enters into docs/test-results.csv. The partial runs of full-stack-e2e.yml and visual.yml print them in their job log.
 *
 *   node scripts/test-runs/job-runs.js --group <e2e|visual> --files <names> --start <time> --end <time>
 *     --cores <n> --outcome <outcome> --report <file> [--gates <file>]
 *
 * <names> are the spec files the job was asked to run, separated by spaces, as runs.json names the files of a run of
 * that group (e2e: below e2e-stack/specs/, visual: below e2e/). <time> is a time in seconds since 1970
 * (`date -u +%s.%N`): --start when its tests began (e2e: after the stack is up, as the row of an e2e run holds the time
 * of its tests alone; visual: with the install, as start.js times that group), --end when they ended (e2e: after the
 * route gate, which start.js times with the tests of a run); every line of one job gets that time. <outcome> is the
 * outcome of the step that ran the tests. --report is the report of Playwright's json reporter of that step
 * (PLAYWRIGHT_JSON_OUTPUT_NAME): Playwright's own record of which tests of which file ran and how each ended.
 * --gates, for the group e2e and there required, is the file of the route gate of the job: one line `<pass|fail>
 * <name>` for each spec file whose gate ran (E2E_ROUTES_OF=<name>, as e2e-stack/scripts/tests.sh checks the routes a run
 * of whole spec files claims). Each workflow runs this file of its own commit (github.workflow_sha) with runs.json beside
 * it.
 *
 * A spec file ran completely when the report holds its tests, at least one of them ended (passed, failed or timed out)
 * and none of them was interrupted or never started; a file Playwright could not load ran and failed (start.js counts
 * it so too). A file the project configuration leaves out, or that never started, has no tests in the report and did
 * not run. Of an e2e file the route gate must also have run.
 *
 * It prints one line `test-run <start> <seconds> <cores> <pass|fail> <name>` for every run of the group whose files all
 * ran completely, as start.js decides it for a run it starts itself: fail when a test of its own files failed or (e2e)
 * the route gate of one of its files failed, else pass. A red run turns no other run's line red. A run of which a
 * file did not run completely, and every run of a step that was cancelled, skipped or did not start, or without a
 * readable report, gets no line. It ends with 0, and with 2 for a wrong call.
 */

const fs = require('node:fs');
const path = require('node:path');
const { DEFINITION, ROOT, groupOf } = require('./list');
const { lineOf } = require('./start');

// The groups a heavy workflow runs with Playwright in a job of its own, with the directory Playwright reports the place
// of a file in (its testDir) and whether the job runs the route gate of each file.
const GROUPS = { e2e: { dir: 'specs', hasGates: true }, visual: { dir: 'e2e', hasGates: false } };
const OPTIONS = ['--group', '--files', '--start', '--end', '--cores', '--outcome', '--report'];
const TIME = /^\d+(\.\d+)?$/;
const CORES = /^[1-9]\d*$/;
const OUTCOMES = ['success', 'failure'];
// The results of a test in Playwright's json report that show it ended.
const ENDED = ['passed', 'failed', 'timedOut'];
const GATE = /^(pass|fail) (\S+)$/;

// The tests of each spec file of a json report of Playwright, by the file's place below the testDir.
function testsByFile(report) {
  const byFile = new Map();
  const visit = (suite) => {
    for (const spec of suite.specs ?? []) byFile.set(spec.file, [...(byFile.get(spec.file) ?? []), ...spec.tests]);
    for (const child of suite.suites ?? []) visit(child);
  };
  for (const suite of report.suites ?? []) visit(suite);
  return byFile;
}

// pass or fail of the tests of one file, or null when the file did not run completely (see the top of this file).
function testsVerdict(tests) {
  const results = tests.map((one) => one.results ?? []);
  const isCut = results.some((list) => !list.length || list.some(({ status }) => status === 'interrupted'));
  if (!tests.length || isCut || !results.some((list) => list.some(({ status }) => ENDED.includes(status)))) return null;
  return tests.some((one) => one.status === 'unexpected') ? 'fail' : 'pass';
}

// pass, fail or null of every requested file, from the report and (e2e) the results of the route gate.
function verdictsOf(files, { report, dir, gates }) {
  const byFile = testsByFile(report);
  const unloaded = (report.errors ?? []).map((error) => error.location?.file).filter(Boolean);
  const verdicts = new Map();
  for (const file of files) {
    const isUnloaded = unloaded.some((place) => place.endsWith(`/${dir}/${file}`));
    const tests = isUnloaded ? 'fail' : testsVerdict(byFile.get(file) ?? []);
    const gate = gates ? (gates.get(file) ?? null) : 'pass';
    verdicts.set(file, tests && gate && (tests === 'fail' || gate === 'fail' ? 'fail' : 'pass'));
  }
  return verdicts;
}

// The lines of the runs of `group` whose files all ran completely, and the names of the others it was asked to run.
function linesOf(runs, { group, verdicts, start, seconds, cores }) {
  const lines = [];
  const partly = [];
  for (const run of runs) {
    if (groupOf(run) !== group || !run.files?.length || !run.files.some((file) => verdicts.has(file))) continue;
    const results = run.files.map((file) => verdicts.get(file) ?? null);
    const count = results.filter(Boolean).length;
    if (count === run.files.length) lines.push(lineOf(run, start, seconds, cores, !results.includes('fail')));
    else partly.push(`${run.name} (${count} of ${run.files.length} files)`);
  }
  return { lines, partly };
}

// The results of the route gate of a job, by file; a line of another form counts as no result.
function gatesOf(text) {
  const gates = new Map();
  for (const line of text.split('\n')) {
    const match = GATE.exec(line);
    if (match) gates.set(match[2], match[1]);
  }
  return gates;
}

// The json report of the tests, or null when the step wrote none or it cannot be read.
function readReport(file) {
  try {
    const report = JSON.parse(fs.readFileSync(file, 'utf8'));
    return report && typeof report === 'object' ? report : null;
  } catch {
    return null;
  }
}

function main(args, { root = ROOT, log = console.log } = {}) {
  const values = {};
  for (let index = 0; index < args.length; index += 2) values[args[index]] = args[index + 1];
  const { '--group': group, '--files': text, '--outcome': outcome } = values;
  const options = [...OPTIONS, ...(Object.hasOwn(GROUPS, group) && GROUPS[group].hasGates ? ['--gates'] : [])];
  const isCall =
    Object.hasOwn(GROUPS, group) &&
    args.length === options.length * 2 &&
    options.every((option) => typeof values[option] === 'string');
  if (!isCall) {
    log(
      `usage: job-runs.js ${OPTIONS.map((option) => `${option} <${option.slice(2)}>`).join(' ')} [--gates <gates>, for the group e2e and there required]`,
    );
    return 2;
  }
  if (!OUTCOMES.includes(outcome)) {
    log(`The tests of this job did not end (${JSON.stringify(outcome)}): no test run is named.`);
    return 0;
  }
  const [start, end] = [values['--start'], values['--end']].map(Number);
  if (![values['--start'], values['--end']].every((time) => TIME.test(time)) || end < start) {
    log('usage: --start and --end are times in seconds since 1970, the end not before the start');
    return 2;
  }
  if (!CORES.test(values['--cores'])) {
    log('usage: --cores is the number of cores of the machine (nproc)');
    return 2;
  }
  // A step that ended before Playwright started, or was stopped before its end, wrote no report.
  const report = readReport(values['--report']);
  if (!report) {
    log('The tests wrote no readable report of Playwright: no test run is named.');
    return 0;
  }
  // A gate that did not run wrote no file, or no line for its file.
  const gates = GROUPS[group].hasGates
    ? gatesOf(fs.existsSync(values['--gates']) ? fs.readFileSync(values['--gates'], 'utf8') : '')
    : null;
  const { runs } = JSON.parse(fs.readFileSync(path.join(root, DEFINITION), 'utf8'));
  const { lines, partly } = linesOf(runs, {
    group,
    verdicts: verdictsOf(text.split(' ').filter(Boolean), { report, dir: GROUPS[group].dir, gates }),
    start: new Date(start * 1000),
    seconds: end - start,
    cores: values['--cores'],
  });
  for (const line of lines) log(line);
  for (const name of partly) log(`did not run completely, so no line: ${name}`);
  log(`${lines.length} test runs ran completely in this job.`);
  return 0;
}

module.exports = { gatesOf, linesOf, testsVerdict, verdictsOf, main };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
