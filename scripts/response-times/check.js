'use strict';

/*
 * Judges the list of docs/response-times.csv, with its entries (scripts/test-runs/entries.js), for the release
 * (CONTRIBUTING.md, "Heavy tests and response times") from it and
 * the routes in the code; it measures nothing. The light checks of develop judge it the same way.
 *
 *   node scripts/response-times/check.js [--root <directory with docs/response-times.csv and src/App.tsx>]
 *     [--base-ref <commit the branch left its base at>]
 *
 * With --base-ref, for a pull request, the verdict and the report stay the same, but only what the change itself brings
 * is red (`isHeldByChange` in scripts/test-runs/list.js).
 *
 * A row with a valid `ignored_until` (scripts/test-runs/list.js) holds nothing back, whether old or never measured; it is
 * counted in the verdict and named in the report. A broken row stays red, and so does one whose maximum is missing or
 * above the default without a reason (`limitProblem` in update.js; docs/response-time-rule.md).
 *
 * Red are the pages of REASONS, no file and any other line that cannot be read. A value over the maximum of its own row
 * and a row whose page left the code are only named.
 *
 * The first line of the output is the verdict in one sentence made of counts only (the release gate posts it as its
 * status text), the rest is the report. Exit code: 0 passed, 1 not passed, 2 not judged (the routes or an entry cannot
 * be read).
 */

const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_MAX_MS, TIMES, readList } = require('../test-runs/entries');
const { IGNORE_PROBLEMS, baseOf, ignoreState, isHeldByChange, optionsOf } = require('../test-runs/list');
const { listEndpoints, pagesOfSource } = require('./routes');
const { HEADER, OLD_HEADER, ROOT, byPath, limitProblem, matchRow, maxOf } = require('./update');

const MAX_AGE_HOURS = 72;
const HOUR_MS = 60 * 60 * 1000;
// What GitHub keeps of a status text.
const MAX_VERDICT = 140;

// What the report calls each reason, in the order of the verdict.
const REASONS = {
  missing: 'without a row',
  unmeasured: 'not measured',
  unreadable: 'unreadable',
  unlimited: 'without a maximum',
  unreasoned: 'above the default without a reason',
  future: 'in the future',
  ignore: 'wrongly ignored',
  old: `older than ${MAX_AGE_HOURS} h`,
};

// A name comes from a file of the judged commit, so the report shows only the characters an endpoint can have.
const printable = (name) => name.replace(/[^\w/{}.* -]/g, '?');

// The reason why the row does not count, '' when it does or is ignored.
function reasonOf(row, now) {
  if (!row) return 'missing';
  if (row.isDouble || !row.match) return 'unreadable';
  const [, , , time, until] = row.match;
  const date = new Date(time ?? 0);
  if (time && (Number.isNaN(date.getTime()) || date.toISOString() !== time)) return 'unreadable';
  if (limitProblem(row)) return limitProblem(row);
  if (date.getTime() > now) return 'future';
  const state = ignoreState(until, now);
  if (state) return state === 'ignored' ? '' : 'ignore';
  if (!time) return 'unmeasured';
  return now - date.getTime() > MAX_AGE_HOURS * HOUR_MS ? 'old' : '';
}

// The rows of the file by endpoint, and the numbers of the lines that are the row of no page. `text` is null when there
// is no file.
function readRows(text, pages) {
  const rows = new Map();
  const strayLines = [];
  if (text === null) return { rows, strayLines };

  const [header, ...lines] = text.split('\n');
  if (![HEADER, OLD_HEADER].includes(header)) strayLines.push(1);
  // Before the file had these columns, every endpoint had the default.
  const limitOf = (match) =>
    header === HEADER
      ? { max: match?.[5] ?? '', reason: match?.[6] ?? '' }
      : { max: String(DEFAULT_MAX_MS), reason: '' };
  const cutLine = lines.pop();
  lines.forEach((line, index) => {
    const endpoint = line.split(',')[0];
    const match = matchRow(header, line);
    if (!match && !pages.has(endpoint)) strayLines.push(index + 2);
    else rows.set(endpoint, { match, isDouble: rows.has(endpoint), ...limitOf(match) });
  });
  // Without its line break the last row may be cut off.
  if (cutLine) strayLines.push(lines.length + 2);
  return { rows, strayLines };
}

function judge(text, endpoints, now = Date.now()) {
  const pages = new Set([...endpoints].sort(byPath));
  const { rows, strayLines } = readRows(text, pages);

  const due = new Map();
  for (const page of pages) {
    const reason = reasonOf(rows.get(page), now);
    if (reason) due.set(page, reason);
  }
  const over = [...rows]
    .filter(([, row]) => row.match && Number(row.match[2]) > maxOf(row))
    .map(([endpoint, row]) => ({ endpoint, duration: row.match[2], measuredAt: row.match[3], max: maxOf(row) }));
  const gone = [...rows.keys()].filter((endpoint) => !pages.has(endpoint));
  const isPassed = text !== null && !due.size && !strayLines.length;
  const untilOf = (page) => rows.get(page).match[4];
  const ignored = [...pages]
    .filter((page) => !due.has(page) && ignoreState(untilOf(page), now))
    .map((page) => ({ page, until: untilOf(page), duration: rows.get(page).match[2], time: rows.get(page).match[3] }));
  const wrong = new Map(
    [...due]
      .filter(([, reason]) => reason === 'ignore')
      .map(([page]) => [page, IGNORE_PROBLEMS[ignoreState(untilOf(page), now)]]),
  );

  return {
    due,
    gone,
    ignored,
    isPassed,
    over,
    pages: [...pages],
    strayLines,
    hasFile: text !== null,
    wrong,
  };
}

function verdictOf({ due, hasFile, ignored, isPassed, over, pages, strayLines }) {
  const slow = `${over.length} over their maximum, ${ignored.length} ignored`;
  const measured = ignored.length ? `${pages.length - ignored.length} of` : 'All';
  if (isPassed) return `${measured} ${pages.length} pages measured within ${MAX_AGE_HOURS} h, ${slow}`;
  if (!hasFile) return `No file docs/response-times.csv: ${pages.length} pages not measured`;

  const counts = Object.entries(REASONS)
    .map(([reason, label]) => [[...due.values()].filter((r) => r === reason).length, label])
    .filter(([count]) => count)
    .map(([count, label]) => `${count} ${label}`);
  const stray = strayLines.length ? [`${strayLines.length} unreadable lines`] : [];
  const textOf = (parts) => `${pages.length} pages: ${[...parts, ...stray].join(', ')}; ${slow}`;
  const verdict = textOf(counts);
  return verdict.length > MAX_VERDICT ? textOf([`${due.size} not counted`]) : verdict;
}

function reportOf(result) {
  const { due, gone, ignored, isPassed, over, strayLines, wrong } = result;
  const section = (title, items) => (items.length ? ['', `## ${title}`, '', ...items.map((item) => `- ${item}`)] : []);

  return [
    verdictOf(result),
    ...Object.entries(REASONS).flatMap(([reason, label]) =>
      section(
        `Pages ${label}`,
        [...due]
          .filter(([, r]) => r === reason)
          .map(([page]) => (wrong.has(page) ? `${printable(page)}: ${wrong.get(page)}` : printable(page))),
      ),
    ),
    ...section(
      'Pages ignored',
      ignored.map(
        ({ page, until, duration, time }) =>
          `${printable(page)}: ignored until ${until}, ${time ? `${duration} ms on ${time}` : 'not measured'}`,
      ),
    ),
    ...section(
      'Unreadable lines',
      strayLines.map((line) => `line ${line}`),
    ),
    ...section(
      'Over their maximum (not red here)',
      over.map(
        ({ endpoint, duration, measuredAt, max }) =>
          `${printable(endpoint)}: ${duration} ms of ${max} ms, ${measuredAt}`,
      ),
    ),
    ...section('Rows without a page in the code (not red, update.js removes them)', gone.map(printable)),
    ...(isPassed
      ? []
      : [
          '',
          'Measure what is due and commit the new entries: node scripts/response-times/measure.js (CONTRIBUTING.md).',
        ]),
  ];
}

function readFile(root) {
  const file = path.join(root, 'docs', 'response-times.csv');
  return fs.existsSync(file) ? readList(TIMES, file) : null;
}

function main(args, { log = console.log, now = Date.now() } = {}) {
  const options = optionsOf(args, ['--root', '--base-ref']);
  if (!options) {
    log('usage: check.js [--root <directory>] [--base-ref <commit>]');
    return 2;
  }
  const { '--root': root = ROOT, '--base-ref': base } = options;

  let endpoints;
  try {
    endpoints = listEndpoints(root);
    if (!endpoints.length) throw new Error('src/App.tsx holds no page');
  } catch (error) {
    log('Not judged: the routes in src/App.tsx cannot be read');
    log(`- ${printable(error.message)}`);
    return 2;
  }

  let text;
  try {
    text = readFile(root);
  } catch (error) {
    log('Not judged: an entry in docs/response-times cannot be read');
    log(`- ${printable(error.message)}`);
    return 2;
  }
  const result = judge(text, endpoints, now);
  reportOf(result).forEach((line) => log(line));
  if (result.isPassed) return 0;
  if (!base) return 1;
  const before = baseOf(root, base, {
    file: 'docs/response-times.csv',
    form: TIMES,
    source: 'src/App.tsx',
    namesIn: pagesOfSource,
  });
  return isHeldByChange(result, judge(before.text, before.names, now), { ...before, log }) ? 1 : 0;
}

module.exports = { MAX_AGE_HOURS, REASONS, judge, main, verdictOf };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
