'use strict';

/*
 * The lines of the test runs (runs.json) that one job of a heavy workflow ran completely, in the form start.js --record
 * enters into docs/test-results.csv. The partial runs of full-stack-e2e.yml and visual.yml print them in their job log.
 *
 *   node scripts/test-runs/job-runs.js --group <e2e|visual> --files <names> --start <time> --end <time>
 *     --cores <n> --outcome <outcome> --log <file>
 *
 * <names> are the spec files the job ran, separated by spaces, as runs.json names the files of a run of that group
 * (e2e: below e2e-stack/specs/, visual: below e2e/). <time> is a time in seconds since 1970 (`date -u +%s.%N`): --start
 * when its tests began (e2e: after the stack is up, as the row of an e2e run holds the time of its tests alone; visual:
 * with the install, as start.js times that group), --end when they ended; every line of one job gets that time. <outcome> is the outcome of the step that ran the tests, <file> its
 * output. Each workflow runs this file of its own commit (github.workflow_sha) with runs.json beside it.
 *
 * It prints one line `test-run <start> <seconds> <cores> <pass|fail> <name>` for every run of the group whose files all
 * ran in the job, as start.js decides it for a run it starts itself: pass when the step succeeded, fail when it failed,
 * and only when its output shows that tests ran or could not be read (start.js, RAN). A run of which only some files
 * ran, and every run of a step that was cancelled, skipped or did not start, gets no line. It ends with 0, and with 2
 * for a wrong call.
 */

const fs = require('node:fs');
const path = require('node:path');
const { DEFINITION, ROOT, groupOf } = require('./list');
const { RAN, lineOf } = require('./start');

// The groups a heavy workflow runs with Playwright in a job of its own.
const GROUPS = ['e2e', 'visual'];
const OPTIONS = ['--group', '--files', '--start', '--end', '--cores', '--outcome', '--log'];
const TIME = /^\d+(\.\d+)?$/;
const CORES = /^[1-9]\d*$/;
const OUTCOMES = { success: true, failure: false };

// The lines of the runs of `group` that ran completely, and the names of those that ran only in part.
function linesOf(runs, { group, files, start, seconds, cores, isPassed }) {
  const ran = new Set(files);
  const lines = [];
  const partly = [];
  for (const run of runs) {
    if (groupOf(run) !== group || !run.files?.length) continue;
    const count = run.files.filter((file) => ran.has(file)).length;
    if (count === run.files.length) lines.push(lineOf(run, start, seconds, cores, isPassed));
    else if (count) partly.push(`${run.name} (${count} of ${run.files.length} files)`);
  }
  return { lines, partly };
}

function main(args, { root = ROOT, log = console.log } = {}) {
  const values = {};
  for (let index = 0; index < args.length; index += 2) values[args[index]] = args[index + 1];
  const { '--group': group, '--files': text, '--outcome': outcome } = values;
  const isCall =
    args.length === OPTIONS.length * 2 &&
    OPTIONS.every((option) => typeof values[option] === 'string') &&
    GROUPS.includes(group);
  if (!isCall) {
    log(`usage: job-runs.js ${OPTIONS.map((option) => `${option} <${option.slice(2)}>`).join(' ')}`);
    return 2;
  }
  if (!(outcome in OUTCOMES)) {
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
  // A step that ended before its command started wrote no output.
  const output = fs.existsSync(values['--log']) ? fs.readFileSync(values['--log'], 'utf8') : '';
  if (!RAN[group].test(output)) {
    log('The output of the tests shows no test that ran: no test run is named.');
    return 0;
  }
  const { runs } = JSON.parse(fs.readFileSync(path.join(root, DEFINITION), 'utf8'));
  const { lines, partly } = linesOf(runs, {
    group,
    files: text.split(' ').filter(Boolean),
    start: new Date(start * 1000),
    seconds: end - start,
    cores: values['--cores'],
    isPassed: OUTCOMES[outcome],
  });
  for (const line of lines) log(line);
  for (const name of partly) log(`ran only in part, so no line: ${name}`);
  log(`${lines.length} test runs ran completely in this job.`);
  return 0;
}

module.exports = { linesOf, main };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
