'use strict';

/*
 * Judges the list of docs/test-results.csv, with its entries (entries.js), for the release (CONTRIBUTING.md, "Heavy tests and response times") from the file and the
 * runs of runs.json; it starts nothing. The light checks of develop judge it the same way.
 *
 *   node scripts/test-runs/check.js [--root <directory with docs/test-results.csv and scripts/test-runs/runs.json>]
 *     [--base-ref <commit the branch left its base at>]
 *
 * With --base-ref, for a pull request, the verdict and the report stay the same, but only what the change itself brings
 * is red (`isHeldByChange` in list.js).
 *
 * A row with a valid `ignored_until` (list.js) holds nothing back, whether red, old or never run; it is counted in the
 * verdict and named in the report. One that is broken stays red.
 *
 * Red are the runs of REASONS, no file and any other line that cannot be read. A row whose run is gone is only named.
 *
 * The first line of the output is the verdict in one sentence made of counts only (the release gate posts it as its
 * status text), the rest is the report. Exit code: 0 passed, 1 not passed, 2 not judged (the runs or an entry cannot be
 * read, a wrong call, or a crash, which Node.js would end with 1).
 */

// Before the other scripts load, so that a crash of theirs is no verdict either.
if (require.main === module) {
  process.on('uncaughtException', (error) => {
    console.error(error);
    process.exitCode = 2;
  });
}

const fs = require('node:fs');
const path = require('node:path');
const { TESTS, readList } = require('./entries');
const {
  DEFINITION,
  ENTRIES,
  HEADER,
  IGNORE_PROBLEMS,
  LIST,
  OLD_HEADER,
  ROOT,
  ROW,
  baseOf,
  ignoreState,
  isHeldByChange,
  optionsOf,
  resultOf,
  untilOf,
} = require('./list');

const MAX_AGE_HOURS = 72;
const HOUR_MS = 60 * 60 * 1000;
// What GitHub keeps of a status text.
const MAX_VERDICT = 140;

// What the report calls each reason, in the order of the verdict.
const REASONS = {
  missing: 'without a row',
  never: 'never run',
  red: 'red',
  unreadable: 'unreadable',
  future: 'in the future',
  ignore: 'wrongly ignored',
  old: `older than ${MAX_AGE_HOURS} h`,
};

// A name comes from a file of the judged commit, so the report shows only the characters a name can have.
const printable = (name) => name.replace(/[^\w/ -]/g, '?');

// The reason why the values of a row (what follows the name) do not count, '' when they do or are ignored.
function reasonOf(values, now) {
  if (values === undefined) return 'missing';
  const [time, , , result] = values.split(',');
  const at = Date.parse(time);
  if (time !== '0') {
    if (Number.isNaN(at) || new Date(at).toISOString() !== time.replace('Z', '.000Z')) return 'unreadable';
    if (at > now) return 'future';
  }
  const state = ignoreState(untilOf(values), now);
  if (state) return state === 'ignored' ? '' : 'ignore';
  if (time === '0') return 'never';
  if (result !== 'pass') return 'red';
  return now - at > MAX_AGE_HOURS * HOUR_MS ? 'old' : '';
}

// The values of each row, and the numbers of the lines that are no row. A second row of a name is none.
function readRows(text) {
  const rows = new Map();
  const [header, ...lines] = text.split('\n');
  const strayLines = [HEADER, OLD_HEADER].includes(header) ? [] : [1];
  // Without its line break the last row may be cut off.
  const cutLine = lines.pop();
  lines.forEach((line, index) => {
    const [, name, values, until = ''] = ROW.exec(line) ?? [];
    if (!name || rows.has(name)) strayLines.push(index + 2);
    else rows.set(name, `${values},${until}`);
  });
  if (cutLine) strayLines.push(lines.length + 2);
  return { rows, strayLines };
}

// `text` is null when there is no file.
function judge(text, names, now = Date.now()) {
  const { rows, strayLines } = text === null ? { rows: new Map(), strayLines: [] } : readRows(text);
  const due = new Map(names.map((name) => [name, reasonOf(rows.get(name), now)]).filter(([, reason]) => reason));
  const ignored = new Map(
    names
      .filter((name) => !due.has(name) && ignoreState(untilOf(rows.get(name)), now))
      .map((name) => [name, rows.get(name)]),
  );
  const wrong = new Map(
    [...due]
      .filter(([, reason]) => reason === 'ignore')
      .map(([name]) => [name, IGNORE_PROBLEMS[ignoreState(untilOf(rows.get(name)), now)]]),
  );
  const isPassed = text !== null && !due.size && !strayLines.length;
  return {
    due,
    gone: [...rows.keys()].filter((name) => !names.includes(name)),
    hasFile: text !== null,
    ignored,
    isPassed,
    names,
    rows,
    strayLines,
    wrong,
  };
}

function verdictOf({ due, hasFile, ignored, isPassed, names, strayLines }) {
  const passed = ignored.size ? `${names.length - ignored.size} of` : 'All';
  if (isPassed) return `${passed} ${names.length} test runs passed within ${MAX_AGE_HOURS} h, ${ignored.size} ignored`;
  if (!hasFile) return `No file ${LIST}: ${names.length} test runs without a result`;

  const counts = Object.entries(REASONS)
    .map(([reason, label]) => [[...due.values()].filter((r) => r === reason).length, label])
    .filter(([count]) => count)
    .map(([count, label]) => `${count} ${label}`);
  const others = [...(strayLines.length ? [`${strayLines.length} unreadable lines`] : []), `${ignored.size} ignored`];
  const textOf = (parts) => `${names.length} test runs: ${[...parts, ...others].join(', ')}`;
  const verdict = textOf(counts);
  return verdict.length > MAX_VERDICT ? textOf([`${due.size} not passed`]) : verdict;
}

function reportOf(result) {
  const { due, gone, ignored, isPassed, strayLines, wrong } = result;
  const section = (title, items) => (items.length ? ['', `## ${title}`, '', ...items.map((item) => `- ${item}`)] : []);
  return [
    verdictOf(result),
    ...Object.entries(REASONS).flatMap(([reason, label]) =>
      section(
        `Test runs ${label}`,
        [...due]
          .filter(([, r]) => r === reason)
          .map(([name]) => (wrong.has(name) ? `${printable(name)}: ${wrong.get(name)}` : printable(name))),
      ),
    ),
    ...section(
      'Test runs ignored',
      [...ignored].map(([name, values]) => `${printable(name)}: ignored until ${untilOf(values)}, ${resultOf(values)}`),
    ),
    ...section(
      'Unreadable lines',
      strayLines.map((line) => `line ${line}`),
    ),
    ...section('Rows without a run (not red, list.js removes them)', gone.map(printable)),
    ...(isPassed
      ? []
      : ['', 'Start what is due and commit the new entries: node scripts/test-runs/start.js (CONTRIBUTING.md).']),
  ];
}

// The text of a file, null when there is none.
const readFile = (file, read = () => fs.readFileSync(file, 'utf8')) => (fs.existsSync(file) ? read() : null);

const namesIn = (definition) => JSON.parse(definition).runs.map((run) => run.name);

function main(args, { log = console.log, now = Date.now() } = {}) {
  const options = optionsOf(args, ['--root', '--base-ref']);
  if (!options) {
    log('usage: check.js [--root <directory>] [--base-ref <commit>]');
    return 2;
  }
  const { '--root': root = ROOT, '--base-ref': base } = options;

  const definition = readFile(path.join(root, DEFINITION));
  // A commit from before the list has no runs to judge: that is no pass, and no error either.
  if (definition === null) {
    log(`No file ${DEFINITION}: no test run is known`);
    return 1;
  }
  let names;
  try {
    names = namesIn(definition);
    if (!names.length || !names.every((name) => typeof name === 'string')) throw new Error('no names of runs');
  } catch (error) {
    log(`Not judged: ${DEFINITION} cannot be read`);
    log(`- ${printable(error.message)}`);
    return 2;
  }

  const file = path.join(root, LIST);
  let text;
  try {
    text = readFile(file, () => readList(TESTS, file));
  } catch (error) {
    log(`Not judged: an entry in ${ENTRIES} cannot be read`);
    log(`- ${printable(error.message)}`);
    return 2;
  }
  const result = judge(text, names, now);
  reportOf(result).forEach((line) => log(line));
  if (result.isPassed) return 0;
  if (!base) return 1;
  const before = baseOf(root, base, { file: LIST, form: TESTS, source: DEFINITION, namesIn });
  return isHeldByChange(result, judge(before.text, before.names, now), { ...before, log }) ? 1 : 0;
}

module.exports = { MAX_AGE_HOURS, REASONS, main, reasonOf };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
