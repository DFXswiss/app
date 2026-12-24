'use strict';

/*
 * Judges docs/test-results.csv for the release (CONTRIBUTING.md, "Heavy tests and response times") from the file and the
 * runs of runs.json; it starts nothing.
 *
 *   node scripts/test-runs/check.js [--root <directory with docs/test-results.csv and scripts/test-runs/runs.json>]
 *
 * Red are the runs of REASONS, no file and any other line that cannot be read. A row whose run is gone is only named.
 *
 * The first line of the output is the verdict in one sentence made of counts only (the release gate posts it as its
 * status text), the rest is the report. Exit code: 0 passed, 1 not passed, 2 not judged (the runs cannot be read).
 */

const fs = require('node:fs');
const path = require('node:path');
const { DEFINITION, HEADER, LIST, ROOT, ROW } = require('./list');

const MAX_AGE_HOURS = 72;
const HOUR_MS = 60 * 60 * 1000;

// What the report calls each reason, in the order of the verdict.
const REASONS = {
  missing: 'without a row',
  never: 'never run',
  red: 'red',
  unreadable: 'unreadable',
  future: 'in the future',
  old: `older than ${MAX_AGE_HOURS} h`,
};

// A name comes from a file of the judged commit, so the report shows only the characters a name can have.
const printable = (name) => name.replace(/[^\w/ -]/g, '?');

// The reason why the values of a row (what follows the name) do not count, '' when they do.
function reasonOf(values, now) {
  if (values === undefined) return 'missing';
  const [time, , , result] = values.split(',');
  if (time === '0') return 'never';
  const at = Date.parse(time);
  if (Number.isNaN(at) || new Date(at).toISOString() !== time.replace('Z', '.000Z')) return 'unreadable';
  if (at > now) return 'future';
  if (result !== 'pass') return 'red';
  return now - at > MAX_AGE_HOURS * HOUR_MS ? 'old' : '';
}

// The values of each row, and the numbers of the lines that are no row. A second row of a name is none.
function readRows(text) {
  const rows = new Map();
  const [header, ...lines] = text.split('\n');
  const strayLines = header === HEADER ? [] : [1];
  // Without its line break the last row may be cut off.
  const cutLine = lines.pop();
  lines.forEach((line, index) => {
    const [, name, values] = ROW.exec(line) ?? [];
    if (!name || rows.has(name)) strayLines.push(index + 2);
    else rows.set(name, values);
  });
  if (cutLine) strayLines.push(lines.length + 2);
  return { rows, strayLines };
}

// `text` is null when there is no file.
function judge(text, names, now = Date.now()) {
  const { rows, strayLines } = text === null ? { rows: new Map(), strayLines: [] } : readRows(text);
  const due = new Map(names.map((name) => [name, reasonOf(rows.get(name), now)]).filter(([, reason]) => reason));
  const isPassed = text !== null && !due.size && !strayLines.length;
  const times = isPassed ? names.map((name) => Date.parse(rows.get(name).split(',')[0])) : [];
  return {
    due,
    gone: [...rows.keys()].filter((name) => !names.includes(name)),
    hasFile: text !== null,
    isPassed,
    names,
    strayLines,
    validUntil: isPassed ? new Date(Math.min(...times) + MAX_AGE_HOURS * HOUR_MS).toISOString() : '',
  };
}

function verdictOf({ due, hasFile, isPassed, names, strayLines, validUntil }) {
  if (isPassed) return `All ${names.length} test runs passed within ${MAX_AGE_HOURS} h; valid until ${validUntil}`;
  if (!hasFile) return `No file ${LIST}: ${names.length} test runs without a result`;

  const counts = Object.entries(REASONS)
    .map(([reason, label]) => [[...due.values()].filter((r) => r === reason).length, label])
    .filter(([count]) => count)
    .map(([count, label]) => `${count} ${label}`);
  if (strayLines.length) counts.push(`${strayLines.length} unreadable lines`);
  return `${names.length} test runs: ${counts.join(', ')}`;
}

function reportOf(result) {
  const { due, gone, isPassed, strayLines } = result;
  const section = (title, items) => (items.length ? ['', `## ${title}`, '', ...items.map((item) => `- ${item}`)] : []);
  return [
    verdictOf(result),
    ...Object.entries(REASONS).flatMap(([reason, label]) =>
      section(
        `Test runs ${label}`,
        [...due].filter(([, r]) => r === reason).map(([name]) => printable(name)),
      ),
    ),
    ...section(
      'Unreadable lines',
      strayLines.map((line) => `line ${line}`),
    ),
    ...section('Rows without a run (not red, list.js removes them)', gone.map(printable)),
    ...(isPassed
      ? []
      : ['', 'Start what is due and commit the file: node scripts/test-runs/start.js (CONTRIBUTING.md).']),
  ];
}

const readFile = (root, file) =>
  fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), 'utf8') : null;

function main(args, { log = console.log, now = Date.now() } = {}) {
  const [option, root = ROOT] = args;
  if (args.length && (option !== '--root' || args.length !== 2)) {
    log('usage: check.js [--root <directory>]');
    return 2;
  }

  const definition = readFile(root, DEFINITION);
  // A commit from before the list has no runs to judge: that is no pass, and no error either.
  if (definition === null) {
    log(`No file ${DEFINITION}: no test run is known`);
    return 1;
  }
  let names;
  try {
    names = JSON.parse(definition).runs.map((run) => run.name);
    if (!names.length || !names.every((name) => typeof name === 'string')) throw new Error('no names of runs');
  } catch (error) {
    log(`Not judged: ${DEFINITION} cannot be read`);
    log(`- ${printable(error.message)}`);
    return 2;
  }

  const result = judge(readFile(root, LIST), names, now);
  reportOf(result).forEach((line) => log(line));
  return result.isPassed ? 0 : 1;
}

module.exports = { MAX_AGE_HOURS, REASONS, main, reasonOf };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
