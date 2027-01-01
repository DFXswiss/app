'use strict';

/*
 * The list of the heavy test runs: docs/test-results.csv with the entries in docs/test-results/ on top (entries.js), one
 * row per run with the result of its last real run. Every change here adds an entry, so two branches never conflict.
 *
 *   node scripts/test-runs/list.js              give every run its row and drop the row of a run that is gone
 *   node scripts/test-runs/list.js --check      fail unless the runs, the list and the code agree
 *   node scripts/test-runs/list.js --commands   print every run with the command that starts it alone
 *   node scripts/test-runs/list.js --ignore <run> <time>   ignore the row of the run until then (2027-01-10T00:00:00Z)
 *   node scripts/test-runs/list.js --unignore <run>        end that
 *   node scripts/test-runs/list.js --show       print the list with its entries
 *   node scripts/test-runs/list.js --new        for the nightly measuring run alone (fold.js): give the CSV file a row for
 *                                               each only an entry has
 *
 * runs.json beside this file is the one definition: the name of a run, and either its spec files, which its group (the
 * name up to the `/`) starts with the command of that group, or a command of its own. A run of `jest` names the
 * beginnings of its test files' names (`tests`); a file belongs to the longest one that fits. `topics` says which code
 * a run belongs to (touched.js).
 *
 * No heavy run takes place in the CI of a pull request or a branch: they run in the nightly measuring run
 * (.agent/measuring.json) and with start.js, and the CI judges their rows alone. No workflow is a run, and
 * scripts/checks/ci-start-rule.test.mjs refuses one. What is started by hand against live services or real
 * wallets is no part of the list: the project `local` of e2e/, e2e/synpress, e2e/wallet-login, a run of the harness on
 * dev, stg or prd, and the Waystone acceptance. What is heavy is read from the code, so nothing heavy is without a run
 * and no run is about something that is gone:
 * - `e2e`: the spec files of the full-stack harness with "ci": true in e2e-stack/test-environments.json. The unit
 *   tests of its fixtures and the ownership half of route-coverage.spec.ts run in the light checks; its navigation half
 *   follows every run, for the routes the spec files of that run claim (e2e-stack/scripts/tests.sh).
 *   response-times.spec.ts measures for docs/response-times.csv alone (scripts/response-times/measure.js) and skips
 *   every case in any other run. The e2e runs of one call of start.js share one stack, and the time of its setup (up,
 *   checks, resets and down) is the row of a run of its own, `e2e/stack setup` (STACK_SETUP, its command), so that the row of an
 *   e2e run holds the time of its tests alone;
 * - `visual`: the specs of the visual gate (scripts/visual/gate.cjs);
 * - `jest`: every Jest test file, so no run is the whole suite;
 * - the commands of OTHER_COMMANDS: the long tests of the CI tooling, the two builds, the handbook image and the two
 *   security scans, which are green when the scan ended, whatever it found;
 * - the light checks of PR CI together (light-checks.js): a pull request runs them before its merge, a release has only
 *   this run of them.
 *
 * A row without a real run holds 0 as time, duration and cores and no result: it counts as due.
 *
 * `ignored_until` is empty, or the time until which the row holds nothing back, at most IGNORE_DAYS from the moment of
 * the check. Once it has passed the row counts again; one further ahead or no time is red. A green result empties it
 * (start.js). A row or a header from before this column is read as one that is not ignored. The rule for both lists is
 * `ignoreState` here; scripts/response-times/update.js takes it from this file.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { TESTS, allLinesAt, csvLineOf, folderOf, listAt, readList, write } = require('./entries');

const ROOT = path.resolve(__dirname, '../..');
const DEFINITION = 'scripts/test-runs/runs.json';
const LIST = 'docs/test-results.csv';
const ENTRIES = folderOf(LIST);
const OLD_HEADER = 'test,last_run,duration_seconds,cpu_cores,result';
const HEADER = `${OLD_HEADER},ignored_until`;
const NEVER = '0,0,0,,';
const NAME = String.raw`[a-z][a-z0-9/ -]*`;
const ROW = new RegExp(
  String.raw`^(${NAME}),(0,0,0,|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z,\d+\.\d{3},[1-9]\d*,(?:pass|fail)?)(?:,([^,]*))?$`,
);
// Where the test files of a group are, and where its command looks for them.
const GROUPS = {
  jest: { directory: 'src/', argument: 'src/' },
  e2e: { directory: 'e2e-stack/specs/', argument: 'specs/' },
  visual: { directory: 'e2e/', argument: 'e2e/' },
};
const LIGHT_CHECKS = 'node scripts/test-runs/light-checks.js';
const STACK_SETUP = 'node scripts/test-runs/start.js "e2e/stack setup"';
// Heavy commands no test file stands for, each a run.
const OTHER_COMMANDS = [
  'bash scripts/deploy-prd-by-hand.test.sh',
  'node --test scripts/checks/release-gate.test.mjs',
  'npm run build:dev',
  'npm run widget:dev',
  'bash scripts/handbook/image-smoke.sh',
  'bash scripts/checks/codeql-scan.sh',
  'bash scripts/checks/npm-audit.sh',
];
// The pinned image the visual runs compare in, and scripts/visual/render.mjs makes the baselines in.
const IMAGE = 'scripts/visual/image.json';
const NO_HEAVY_SPEC = /(^|\/)(route-coverage|response-times)\.spec\.ts$|\.unit\.spec\.ts$/;

const IGNORE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const IGNORE_PROBLEMS = {
  far: `ignored_until is more than ${IGNORE_DAYS} days ahead`,
  unreadable: 'ignored_until is no UTC time like 2027-01-10T00:00:00Z',
};

// What the last column says now: 'ignored', a key of IGNORE_PROBLEMS, or '' when it is empty or its time has passed.
function ignoreState(until, now) {
  if (!until) return '';
  const at = Date.parse(until);
  if (Number.isNaN(at) || new Date(at).toISOString() !== until.replace(/Z$/, '.000Z')) return 'unreadable';
  if (at > now + IGNORE_DAYS * DAY_MS) return 'far';
  return at > now ? 'ignored' : '';
}

// Why a row cannot be ignored until this time, or ''.
function refusalOf(until, now) {
  const state = ignoreState(until, now);
  return state === 'ignored' ? '' : (IGNORE_PROBLEMS[state] ?? 'ignored_until is not in the future');
}

const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8');
const groupOf = (run) => run.name.split('/')[0];

// Every test file below src/ (the testMatch of react-scripts).
const isJestTest = (file) => /^src\/(.*\/)?(__tests__\/.*|[^/]*\.(spec|test))\.[jt]sx?$/.test(file);
const jestTests = (root) =>
  fs
    .readdirSync(path.join(root, 'src'), { recursive: true })
    .filter((file) => isJestTest(`src/${file}`))
    .sort();

// The definition with the test files of each `jest` run. A beginning no file belongs to stays, as `<beginning>*`.
function loadDefinition(root) {
  const { runs, ...definition } = JSON.parse(read(root, DEFINITION));
  const beginnings = runs
    .flatMap((run) => (run.tests ?? []).map((text) => ({ run, text, files: [] })))
    .sort((a, b) => b.text.length - a.text.length);
  for (const file of jestTests(root)) {
    beginnings.find(({ text }) => path.basename(file).startsWith(text))?.files.push(file);
  }
  const filesOf = (run) =>
    beginnings
      .filter((beginning) => beginning.run === run)
      .flatMap(({ text, files }) => (files.length ? files : [`${text}*`]))
      .sort();
  return { ...definition, runs: runs.map((run) => (run.tests ? { ...run, files: filesOf(run) } : run)) };
}

function commandOf(run, commands, root) {
  if (run.command) return run.command;
  const files = run.files.map((file) => GROUPS[groupOf(run)].argument + file).join(' ');
  const image = () => JSON.parse(read(root, IMAGE)).image;
  return commands[groupOf(run)].replace('{image}', image).replace('{files}', files);
}

// Everything heavy in the code, as the names a run claims it by: a test file or a command.
function heavyParts(root) {
  const { gateSpecs, liveBackendSpecs } = require('../visual/gate.cjs');
  const places = JSON.parse(read(root, 'e2e-stack/test-environments.json'));
  const harness = Object.keys(places).filter((spec) => places[spec].ci && !NO_HEAVY_SPEC.test(spec));
  const gate = gateSpecs(
    path.join(root, 'e2e'),
    liveBackendSpecs(path.join(root, 'e2e/visual/live-backend-specs.json')),
  );

  return [
    ...harness.map((spec) => GROUPS.e2e.directory + spec),
    ...gate.map((spec) => GROUPS.visual.directory + spec),
    ...OTHER_COMMANDS,
    LIGHT_CHECKS,
    STACK_SETUP,
    ...jestTests(root).map((file) => GROUPS.jest.directory + file),
  ];
}

const claimsOf = (run) => (run.files ? run.files.map((file) => GROUPS[groupOf(run)].directory + file) : [run.command]);

// What is wrong between the definition and the code, one line each.
function problemsOf(runs, parts, topics) {
  const names = runs.map((run) => run.name);
  const claims = runs.flatMap(claimsOf);
  const named = runs.flatMap((run) => run.topics ?? []);
  // A run of `jest` is a topic of its own.
  const own = runs.filter((run) => run.tests).map((run) => run.name.slice('jest/'.length));
  const known = [...Object.keys(topics), ...own];
  const twice = (values) => [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
  return [
    ...names.filter((name) => !new RegExp(`^${NAME}$`).test(name)).map((name) => `${name}: not a name of a run`),
    ...twice(names).map((name) => `${name}: two runs of this name`),
    ...twice(claims).map((part) => `${part}: in two runs`),
    ...parts.filter((part) => !claims.includes(part)).map((part) => `${part}: heavy, but in no run`),
    ...claims.filter((part) => !parts.includes(part)).map((part) => `${part}: in a run, but nothing heavy in the code`),
    ...named.filter((topic) => !known.includes(topic)).map((topic) => `${topic}: a topic without code`),
    ...known.filter((topic) => ![...named, ...own].includes(topic)).map((topic) => `${topic}: a topic of no run`),
  ];
}

function parseList(text) {
  const [header, ...lines] = text.split('\n');
  if (![HEADER, OLD_HEADER].includes(header)) throw new Error(`${LIST}: the first line must be ${HEADER}`);
  if (lines.pop() !== '') throw new Error(`${LIST}: the file must end with a line break`);
  const rows = new Map();
  for (const line of lines) {
    const match = ROW.exec(line);
    if (!match) throw new Error(`${LIST}: not a row: ${line}`);
    if (rows.has(match[1])) throw new Error(`${LIST}: two rows for ${match[1]}`);
    rows.set(match[1], `${match[2]},${match[3] ?? ''}`);
  }
  return rows;
}

const untilOf = (values) => values.split(',')[4];

// The last result of a row in words.
function resultOf(values) {
  const [time, , , result] = values.split(',');
  return time === '0' ? 'never run' : `${result || 'no result'} on ${time}`;
}

function formatList(runs, rows) {
  const names = runs.map((run) => run.name).sort();
  return `${[HEADER, ...names.map((name) => `${name},${rows.get(name) ?? NEVER}`)].join('\n')}\n`;
}

function main(args, { root = ROOT, log = console.log, now = Date.now() } = {}) {
  const [option, name, until] = args;
  const lengths = { '--check': 1, '--commands': 1, '--ignore': 3, '--new': 1, '--show': 1, '--unignore': 2 };
  if (args.length && lengths[option] !== args.length) {
    log('usage: list.js [--check | --commands | --show | --new | --ignore <run> <time> | --unignore <run>]');
    return 2;
  }

  const file = path.join(root, LIST);
  if (option === '--show') {
    log(readList(TESTS, file).trimEnd());
    return 0;
  }
  if (option === '--new') {
    // Not at the top: the release gate has this file without fold.js.
    require('./fold').giveLines(TESTS, file);
    return 0;
  }
  const { commands, runs, topics } = loadDefinition(root);
  if (option === '--commands') {
    for (const run of runs) log(`${run.name}: ${commandOf(run, commands, root)}`);
    return 0;
  }

  const problems = problemsOf(runs, heavyParts(root), topics);
  if (problems.length) {
    log(`${DEFINITION} and the code differ:`);
    for (const problem of problems) log(`- ${problem}`);
    return 1;
  }

  const rowsBefore = parseList(readList(TESTS, file));
  if (name !== undefined) {
    const refusal = runs.some((run) => run.name === name)
      ? option === '--ignore' && refusalOf(until, now)
      : 'no run of this name';
    if (refusal) {
      log(`Nothing written: ${name}: ${refusal}`);
      return 2;
    }
    const values = (rowsBefore.get(name) ?? NEVER).split(',').slice(0, 4);
    rowsBefore.set(name, [...values, until ?? ''].join(','));
  }
  const after = formatList(runs, rowsBefore);
  const rows = parseList(after);
  const inState = (state) => [...rows].filter(([, values]) => ignoreState(untilOf(values), now) === state);
  const ignored = inState('ignored');
  log(`${runs.length} runs, ${ignored.length} ignored`);
  for (const [run, values] of ignored) log(`- ${run}: ignored until ${untilOf(values)}, ${resultOf(values)}`);
  if (option !== '--check') write(TESTS, file, after, now);

  const wrong = Object.keys(IGNORE_PROBLEMS).flatMap((state) => inState(state).map(([run]) => [run, state]));
  for (const [run, state] of wrong) log(`- ${run}: ${IGNORE_PROBLEMS[state]}`);
  // Only the names: a row without the last column is current, and an entry gives a new row no place.
  const isCurrent = [...rows.keys()].join() === [...rowsBefore.keys()].sort().join();
  if (option === '--check' && !isCurrent) log(`${LIST} is not current: run node scripts/test-runs/list.js`);
  return wrong.length || (option === '--check' && !isCurrent) ? 1 : 0;
}

// The newest row of each name the branch itself entered into the list `file` of `form` since it left `base`: a row newer than the
// one of every parent of its commit, and none the base ever had. A merge of the base keeps the newer row of the two, so
// a branch that renewed a row before it took a newer one in has renewed it all the same. `timeAt` is the column of the
// time and `git` runs a command of git in the repository.
function ownRows(git, { form, base, head = 'HEAD', file, timeAt }) {
  const lists = [file, folderOf(file)];
  const commits = (...args) =>
    git('log', '--full-history', '--format=%H %P', ...args, '--', ...lists)
      .split('\n')
      .filter(Boolean)
      .map((line) => line.trim().split(' '));
  const timeOf = (row = '') => row.split(',')[timeAt] ?? '0';
  const tables = new Map();
  const rowsAt = (commit) => {
    if (!tables.has(commit)) {
      const rows = listAt(form, git, commit, file, { isPast: true })
        .split('\n')
        .filter((row) => /^\d/.test(timeOf(row)));
      tables.set(commit, new Map(rows.map((row) => [row.split(',')[0], row])));
    }
    return tables.get(commit);
  };
  // The first commit of a shallow clone hides its parents: nothing tells what it entered.
  const isCut = ([commit, parent]) => !parent && /^tree .*\nparent /.test(git('cat-file', 'commit', commit));

  const entered = [];
  for (const [commit, ...parents] of commits(`${base}..${head}`).filter((line) => !isCut(line))) {
    for (const [name, row] of rowsAt(commit)) {
      if (parents.every((parent) => timeOf(row) > timeOf(rowsAt(parent).get(name)))) entered.push({ name, row });
    }
  }
  if (!entered.length) return new Map();
  entered.sort((a, b) => (timeOf(a.row) < timeOf(b.row) ? -1 : 1));
  // No commit from before the oldest of these times can hold one of them.
  const since = `--since=${timeOf(entered[0].row).slice(0, 19)}Z`;
  // Every line a commit of the base added to the file or in an entry, also one a newer entry hides.
  const diff = ['-m', '-p', '--unified=0', '--text', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames'];
  const added = git('log', '--full-history', ...diff, '--format=', since, base, '--', ...lists)
    .split('\n')
    .filter((line) => line.startsWith('+'))
    .map((line) => csvLineOf(form, line.slice(1)));
  const ofBase = new Set(added.map((row) => `${row.split(',')[0]},${timeOf(row)}`));
  const isOfBase = ({ name, row }) => ofBase.has(`${name},${timeOf(row)}`);
  return new Map(entered.filter((entry) => !isOfBase(entry)).map(({ name, row }) => [name, row]));
}

// The two lists, each a file and a folder of entries.
const RESULTS = /^docs\/(test-results|response-times)(\.csv$|\/)/;

// The options `--name value` of a check of a list, or null for any other call.
function optionsOf(args, names) {
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    const [name, value] = args.slice(index, index + 2);
    if (!names.includes(name) || name in options || !value || value.startsWith('-')) return null;
    options[name] = value;
  }
  return options;
}

// What a check of a list compares a pull request with: the text of the list `file` of `form`, with its entries, at the
// commit the branch left its base at (null when it had none), the names a row could have there (`namesIn` reads them from
// the text of `source`, none when there was no such file), whether it holds a line that starts like this one, also below a
// newer entry (`holds`), and whether the change is one of the two lists alone, as that of a measuring run is.
function baseOf(root, commit, { file, form, source, namesIn }) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 28 });
  const changed = git('diff', '--no-renames', '--name-only', '-z', commit).split('\0').filter(Boolean);
  const hasSource = git('ls-tree', '--name-only', commit, '--', source) !== '';
  return {
    text: listAt(form, git, commit, file) || null,
    names: hasSource ? namesIn(git('show', `${commit}:${source}`)) : [],
    holds: (start) => allLinesAt(form, git, commit, file).some((line) => `${line},`.startsWith(`${start},`)),
    isListsOnly: changed.every((name) => RESULTS.test(name)),
  };
}

// Whether a pull request is held by what is due in a list (`due`: name -> reason, and the lines that cannot be read):
// only by what the change itself brings, so what is not due on its base for the same reason, and whatever is due of a
// name the base (`names`) does not have. Both are judged at the same time, so a row that is old here and not due on the
// base did not age: the change took back its ignored time or its newer result. Beside that, age comes from no change,
// unless the change enters the row, and a change of the lists alone enters a red run without having caused it. A red run
// that the base holds and that only shows again, without its ignored time or the newer result, it did not enter, and
// neither did it enter one older than the run of the base, which it must have removed.
function isHeldByChange(result, before, { names, holds, isListsOnly, log }) {
  const runOf = ({ rows }, name) => (rows.get(name) ?? NEVER).split(',').slice(0, 4);
  const isEntered = (name) => {
    const run = runOf(result, name);
    return run[0] >= runOf(before, name)[0] && !holds([name, ...run].join());
  };
  const brought = [...result.due].filter(([name, reason]) => {
    if (!names.includes(name)) return true;
    if (reason === 'old') return [undefined, 'missing'].includes(before.due.get(name));
    return reason !== before.due.get(name) && !(reason === 'red' && isListsOnly && isEntered(name));
  });
  const newLines = result.strayLines.length - before.strayLines.length;
  const items = brought.map(([name, reason]) => `${name}: ${reason}`);
  if (newLines > 0) items.push(`${newLines} unreadable lines`);
  log('');
  log(items.length ? '## Brought by this change' : 'Nothing of this comes from this change: it holds develop, not it.');
  if (items.length) log('');
  for (const item of items) log(`- ${item.replace(/[^\w/{}.*: -]/g, '?')}`);
  return items.length > 0;
}

module.exports = {
  DEFINITION,
  ENTRIES,
  HEADER,
  IGNORE_PROBLEMS,
  LIST,
  OLD_HEADER,
  ROOT,
  ROW,
  baseOf,
  claimsOf,
  commandOf,
  formatList,
  groupOf,
  heavyParts,
  ignoreState,
  isHeldByChange,
  isJestTest,
  loadDefinition,
  main,
  optionsOf,
  ownRows,
  parseList,
  problemsOf,
  refusalOf,
  resultOf,
  untilOf,
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
