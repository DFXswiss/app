'use strict';

/*
 * Fails until every heavy test run a pull request touches has a newer green row in the list of docs/test-results.csv
 * (with its entries, entries.js) than on its
 * base, or one the branch entered itself before it took a newer one of develop in (.github/workflows/pr.yml, job
 * `lint`, whose verdict is the commit status `heavy test rows`). It starts nothing.
 *
 *   node scripts/test-runs/touched.js <base>   the base branch or commit, for example origin/develop
 *
 * Compared are the commit the branch forked from and the files here, also before the commit (a new file counts once it
 * is added to git). A change touches a run when it changes
 * - one of its test files, or a screenshot one of its spec files compares with;
 * - its workflow;
 * - code of one of its topics (runs.json). A topic names its code by the beginnings of paths, or of file names below
 *   src/; a run of `jest` also has the topic of its own name, with the beginnings of its test files' names. A file
 *   belongs to the topic of the longest beginning that fits.
 * An ignored row (list.js) is named and holds nothing back.
 * Imports do not count, so code in no topic (configuration, shared helpers, dependencies) touches nothing: it is named
 * as a hint and never red.
 *
 * Exit code: 0 nothing due, 1 a run is due, 2 not judged (a wrong call, or a crash, which Node.js would end with 1).
 */

// Before the other scripts load, so that a crash of theirs is no red row either.
if (require.main === module) {
  process.on('uncaughtException', (error) => {
    console.error(error);
    process.exitCode = 2;
  });
}

const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { REASONS, reasonOf } = require('./check');
const { TESTS, listAt, readList } = require('./entries');
const {
  DEFINITION,
  ENTRIES,
  IGNORE_PROBLEMS,
  LIST,
  ROOT,
  claimsOf,
  ignoreState,
  isJestTest,
  loadDefinition,
  ownRows,
  parseList,
  resultOf,
  untilOf,
} = require('./list');

const CODE = /^src\/.*\.(tsx?|css)$/;
const SCREENSHOT = /^e2e\/screenshots\/baseline\/(.+?\.spec\.ts)-/;
const NO_CODE = /^docs\/|\.md$/;

const byLength = (a, b) => b.text.length - a.text.length;

// Gives the function that names the runs a changed file touches. `before` holds the runs of the base: a deleted spec
// file is still in one of them.
function finderOf({ runs, topics }, before) {
  const claimed = new Map(
    [...before.filter((run) => !run.tests), ...runs].flatMap((run) => claimsOf(run).map((part) => [part, run.name])),
  );
  const tests = runs.flatMap((run) => (run.tests ?? []).map((text) => ({ text, name: run.name }))).sort(byLength);
  // A beginning named in `topics` goes before the same one of a test file.
  const code = [
    ...Object.entries(topics).flatMap(([topic, texts]) => texts.map((text) => ({ text, topic, isPath: true }))),
    ...tests.map(({ text, name }) => ({ text, topic: name.slice('jest/'.length) })),
  ].sort(byLength);
  const topicsOf = (run) => [...(run.topics ?? []), ...(run.tests ? [run.name.slice('jest/'.length)] : [])];

  return (file) => {
    const name = path.basename(file);
    const screenshot = SCREENSHOT.exec(file);
    const claim = claimed.get(screenshot ? `e2e/${screenshot[1]}` : file);
    if (claim) return runs.some((run) => run.name === claim) ? [claim] : [];
    if (isJestTest(file)) {
      const test = tests.find(({ text }) => name.startsWith(text));
      return test ? [test.name] : [];
    }
    const found = code.find(
      ({ text, isPath }) => (isPath && file.startsWith(text)) || (CODE.test(file) && name.startsWith(text)),
    );
    return found ? runs.filter((run) => topicsOf(run).includes(found.topic)).map((run) => run.name) : [];
  };
}

// Why the row of a touched run does not count, or ''. Its age is a matter of the release alone.
// `own` is the newest row the branch entered itself (ownRows), if any: it stays renewed when a newer one of develop
// replaced it, but a red one stays red.
function dueReason(values, valuesBefore, now, own) {
  const reason = reasonOf(values, now);
  if (reason === 'ignore') return IGNORE_PROBLEMS[ignoreState(untilOf(values), now)];
  if (reason && reason !== 'old') return REASONS[reason];
  // Times of one format compare as text; a run that never ran holds 0, and a new run has no row before.
  const timeOf = (row = '') => row.split(',')[0];
  if (timeOf(values) > timeOf(valuesBefore)) return '';
  const [, time, , , result] = own?.split(',') ?? [];
  if (!own || timeOf(values) < time) return 'no newer result than on the base';
  return result === 'pass' ? '' : REASONS.red;
}

function main(args, { root = ROOT, log = console.log, now = Date.now() } = {}) {
  const [base] = args;
  if (args.length !== 1 || base.startsWith('-')) {
    log('usage: touched.js <base branch or commit>');
    return 2;
  }
  const git = (...params) => execFileSync('git', params, { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 28 });
  const fork = git('merge-base', 'HEAD', base).trim();
  // Without renames, so a file that moved counts at both places.
  const files = git('diff', '--no-renames', '--name-only', '-z', fork).split('\0').filter(Boolean);
  // A base from before the list has no runs and no rows.
  const hasList = git('ls-tree', '--name-only', fork, '--', DEFINITION, LIST).split('\n').length === 3;
  const before = hasList ? JSON.parse(git('show', `${fork}:${DEFINITION}`)).runs : [];
  const rowsBefore = hasList ? parseList(listAt(TESTS, git, fork, LIST)) : new Map();

  const definition = loadDefinition(root);
  const rows = parseList(readList(TESTS, path.join(root, LIST)));
  const runsOf = finderOf(definition, before);
  const touched = new Map();
  const central = [];
  for (const file of files) {
    const names = runsOf(file);
    for (const name of names) touched.set(name, [...(touched.get(name) ?? []), file]);
    if (!names.length && !NO_CODE.test(file)) central.push(file);
  }

  const own = ownRows(git, { form: TESTS, base: fork, file: LIST, timeAt: 1 });
  const isIgnored = (name) => !reasonOf(rows.get(name), now) && ignoreState(untilOf(rows.get(name)), now) === 'ignored';
  const ignored = [...touched.keys()].filter(isIgnored);
  const due = [...touched.keys()]
    .filter((name) => !isIgnored(name))
    .map((name) => ({ name, reason: dueReason(rows.get(name), rowsBefore.get(name), now, own.get(name)) }))
    .filter(({ reason }) => reason);
  log(`${touched.size} test runs touched, ${due.length} without a newer green result, ${ignored.length} ignored`);
  for (const name of ignored) {
    log(`- ${name}: ignored until ${untilOf(rows.get(name))}, ${resultOf(rows.get(name))}`);
  }
  for (const { name, reason } of due) {
    const [first, ...more] = touched.get(name);
    log(`- ${name}: ${reason} (touched by ${first}${more.length ? ` and ${more.length} more` : ''})`);
  }
  if (due.length) {
    const names = due.map(({ name }) => `"${name}"`).join(' ');
    log(`Start them in a test VM and commit the new entries in ${ENTRIES}/: node scripts/test-runs/start.js ${names}`);
  }
  if (central.length) {
    log(`Hint, never red: ${central.length} changed files belong to no topic and touch no run:`);
    for (const file of central) log(`- ${file}`);
  }
  return due.length ? 1 : 0;
}

module.exports = { finderOf, main };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
