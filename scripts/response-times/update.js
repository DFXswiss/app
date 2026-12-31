'use strict';

/*
 * Renews the list of docs/response-times.csv: one row per endpoint with its last measured response time. A renewed row is
 * a new entry in docs/response-times/ (scripts/test-runs/entries.js), so two branches never conflict; the list is the CSV
 * file with the entries on top.
 *
 *   node scripts/response-times/update.js [file ...]   renew the file from recorded requests ("-" reads stdin)
 *   node scripts/response-times/update.js --check      fail when the file is not what this script writes, or a
 *                                                      maximum is missing or above the default without a reason
 *   node scripts/response-times/update.js --ignore <endpoint> <time>   ignore the row until then (2027-01-10T00:00:00Z)
 *   node scripts/response-times/update.js --unignore <endpoint>        end that
 *   node scripts/response-times/update.js --show       print the list with its entries
 *   node scripts/response-times/update.js --into-file [file ...]   for the nightly measuring run alone (fold.js): renew
 *                                                      the CSV file itself
 *   node scripts/response-times/update.js --new        likewise: give it a row for each only an entry has
 *
 * A record starts a log line or stands directly behind what the server itself writes there (BEFORE); the line may be
 * plain text or one JSON object per line with the text in `line`, as a log store exports it:
 *
 *   response-time 2026-01-31T08:58:08.537Z 18.042ms 200 GET /v1/example/{id}
 *
 * The record of a page names no method (`200 /example/{id}`), but like that of an endpoint the pattern of the route,
 * never the path that was opened.
 *
 * A newer record replaces the row (of two of the same millisecond the slower one counts), a row without a newer one
 * stays, an endpoint the code adds gets a row, and a row whose endpoint left the code goes. An endpoint without a
 * record has 0 in both values: never measured, so its measurement is due. It is no time of 0 ms; a measured one has a
 * decimal and its time (`0.0`), and only such a row counts as measured. Only endpoints the code registers
 * (routes.js) reach the file, so no path a client sent can. Not taken, but counted in the output: a refused or failed
 * request (a status below 200 or from 400), which did not do the work of its endpoint, one that ended `aborted` or was
 * an open `stream`, a name without a row (a HEAD request, `<method> unmatched`, a removed endpoint) and a time that does
 * not exist or is still to come (the clock of the server ahead of this one). How many of them took longer than the
 * maximum of their endpoint is a line of its own, so the file never hides them silently; an open stream is not among
 * those, its time is no answer time.
 *
 * `max_ms` is the maximum response time of the endpoint, `max_reason` why it is above the default (DEFAULT_MAX_MS in
 * scripts/test-runs/entries.js; docs/response-time-rule.md). Both are edited by hand, in the CSV file: no measurement
 * and no option of this script changes them, and an endpoint the code adds gets the default. A row without a maximum
 * and one above the default without a reason are wrong. In a file with the header from before these columns every row
 * has the default, and one that holds these columns all the same cannot be read.
 *
 * `ignored_until` follows the rule of scripts/test-runs/list.js (`ignoreState`); a value within the maximum of its row
 * empties it, one over it leaves it. The release gate has that file beside this one
 * (.github/workflows/release-gate-main.yml).
 */

const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_MAX_MS, TIMES, readList, write } = require('../test-runs/entries');
const { IGNORE_PROBLEMS, ignoreState, refusalOf } = require('../test-runs/list');
const { listEndpoints } = require('./routes');

const ROOT = path.resolve(__dirname, '../..');
const FILE = path.join(ROOT, 'docs', 'response-times.csv');
const HEADER = TIMES.header;
const OLD_HEADER = 'endpoint,duration_ms,measured_at,ignored_until';
const NEVER = { duration: '', measuredAt: '', ignoredUntil: '', max: String(DEFAULT_MAX_MS), reason: '' };
const LIMIT_PROBLEMS = {
  unlimited: 'has no maximum',
  unreasoned: `has a maximum above the default of ${DEFAULT_MAX_MS} ms without a reason`,
};

const TIME = String.raw`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z`;
const ENDPOINT = String.raw`(?:[A-Z-]+ )?/[\w/{}.*-]*`;
// What the server writes in front of a record: nothing, the prefix of Nest's logger or morgan's access line. A record
// anywhere else in a line is text a client may have sent (a user agent, a body in a trace), so it does not count. What
// no reader can tell is a line break a client sent and a server wrote raw into a plain-text log; in a JSON line it can.
const BEFORE = String.raw`(?:\[Nest\] \d+\s+- [\d/.,:\s]+(?:[AP]M\s+)?LOG \[RequestTime\] |[A-Z-]+ \S+ (?:\d{3}|-) (?:[\d.]+|-) ms - (?:\d+|-) )?`;
// The name ends at a space or at the end of the line, so a path with another character is no record instead of a
// shorter path.
const RECORD = new RegExp(
  `^${BEFORE}response-time (${TIME}) (\\d{1,12}(?:\\.\\d+)?)ms ([1-9]\\d{2}) (${ENDPOINT}|[A-Z-]+ unmatched)(?: (aborted|stream))?(?=\\s|$)`,
);
// eslint-disable-next-line no-control-regex -- the colour codes of a terminal
const COLOUR = /\x1b\[[0-9;]*m/g;
// A measurement, or `0,0` for an endpoint that was never measured, and what may follow: `ignored_until`,
// and behind it `max_ms` and `max_reason`, a text without a comma, a quotation mark and a control character. A carriage
// return is one of those: other readers of CSV end the row there, and what follows it would be a row of its own.
const ROW = new RegExp(
  `^(${ENDPOINT}),(?:(\\d+\\.\\d),(${TIME})|0,0)(?:,([^,]*)(?:,([1-9]\\d{0,8})?,([^,"\\p{Cc}\\p{Zl}\\p{Zp}]*))?)?$`,
  'u',
);

// The parts of a row in a file with this header, null for a line that is none. The header from before `max_ms` names no
// maximum, so a row with one below it is none either: read without it, a maximum without a reason would pass.
function matchRow(header, line) {
  const match = ROW.exec(line);
  return header === OLD_HEADER && match?.[6] !== undefined ? null : match;
}

const pathOf = (endpoint) => endpoint.slice(endpoint.indexOf('/'));
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byPath = (a, b) => compare(pathOf(a), pathOf(b)) || compare(a, b);

// The maximum of a row in milliseconds; the default for one that names none, which `limitProblem` reports.
const maxOf = ({ max }) => Number(max) || DEFAULT_MAX_MS;

// What is wrong with the maximum of a row, as a key of LIMIT_PROBLEMS, '' for nothing.
function limitProblem({ max, reason }) {
  if (!max) return 'unlimited';
  return Number(max) > DEFAULT_MAX_MS && !reason.trim() ? 'unreasoned' : '';
}

// One decimal, and never a value over the maximum that reads as one within it.
function formatDuration(ms, max = DEFAULT_MAX_MS) {
  const rounded = ms.toFixed(1);
  return ms > max && Number(rounded) <= max ? (max + 0.1).toFixed(1) : rounded;
}

function parseCsv(text) {
  const [header, ...lines] = text.split('\n');
  if (![HEADER, OLD_HEADER].includes(header)) throw new Error(`the first line must be ${HEADER}`);
  if (lines.pop() !== '') throw new Error('the file must end with a line break');

  const rows = new Map();
  for (const line of lines) {
    const match = matchRow(header, line);
    if (!match || (match[3] && !isPastTime(match[3]))) throw new Error(`not a row: ${line}`);
    if (rows.has(match[1])) throw new Error(`two rows for ${match[1]}`);
    const [, endpoint, duration = '', measuredAt = '', ignoredUntil = '', max = '', reason = ''] = match;
    const limit = header === HEADER ? { max, reason } : { max: NEVER.max, reason: NEVER.reason };
    rows.set(endpoint, { duration, measuredAt, ignoredUntil, ...limit });
  }
  return rows;
}

function formatCsv(rows) {
  const lines = [...rows].map(
    ([endpoint, row]) =>
      `${endpoint},${row.duration || 0},${row.measuredAt || 0},${row.ignoredUntil},${row.max},${row.reason}`,
  );
  return `${[HEADER, ...lines].join('\n')}\n`;
}

// The text of a log line, also of one a log store wrapped into a JSON object.
function textOf(line) {
  if (!line.startsWith('{')) return line;
  try {
    return String(JSON.parse(line).line);
  } catch {
    return line;
  }
}

// A day that does not exist (30 February) is moved by Date instead of refused; a time in the future could never be
// replaced by a later record.
function isPastTime(time, now = Date.now()) {
  const date = new Date(time);
  return !Number.isNaN(date.getTime()) && date.toISOString() === time && date.getTime() <= now;
}

function parseRecords(text) {
  const records = [];
  for (const line of text.split('\n')) {
    const match = RECORD.exec(textOf(line).replace(COLOUR, ''));
    if (!match) continue;
    records.push({
      measuredAt: match[1],
      ms: Number(match[2]),
      status: Number(match[3]),
      endpoint: match[4],
      end: match[5] ?? '',
    });
  }
  return records;
}

function renew(rows, endpoints, records, now = Date.now()) {
  const next = new Map([...endpoints].sort(byPath).map((e) => [e, rows.get(e) ?? NEVER]));
  const skipped = { incomplete: 0, slow: 0, time: 0, unknown: 0 };

  for (const record of records) {
    const row = next.get(record.endpoint);
    const isComplete = record.status >= 200 && record.status < 400 && !record.end;
    const isPast = isPastTime(record.measuredAt, now);
    if (row && isComplete && isPast) {
      // Of two records of one millisecond the slower one counts, whatever the order of the lines.
      const isSameTime = record.measuredAt === row.measuredAt;
      if (record.measuredAt > row.measuredAt || (isSameTime && record.ms > Number(row.duration))) {
        next.set(record.endpoint, {
          ...row,
          duration: formatDuration(record.ms, maxOf(row)),
          measuredAt: record.measuredAt,
          ignoredUntil: record.ms > maxOf(row) ? row.ignoredUntil : '',
        });
      }
      continue;
    }
    skipped[!isPast ? 'time' : isComplete ? 'unknown' : 'incomplete'] += 1;
    if (record.end !== 'stream' && record.ms > maxOf(row ?? NEVER)) skipped.slow += 1;
  }
  return { rows: next, skipped };
}

// The last measurement of a row in words.
const resultOf = (row) => (row.duration ? `${row.duration} ms on ${row.measuredAt}` : 'not measured');

// The endpoints whose `ignored_until` is in this state.
const inState = (rows, state, now) =>
  [...rows].filter(([, row]) => ignoreState(row.ignoredUntil, now) === state).map(([endpoint]) => endpoint);

function summarize(rows, now = Date.now()) {
  const measured = [...rows.values()].filter((row) => row.duration !== '');
  const over = measured.filter((row) => Number(row.duration) > maxOf(row));
  return `${rows.size} endpoints, ${measured.length} measured, ${over.length} over their maximum, ${inState(rows, 'ignored', now).length} ignored`;
}

// Sets or empties `ignored_until` of one row.
function setIgnored(rows, args, endpoints, now) {
  const [option, endpoint, until = ''] = args;
  const isSet = option === '--ignore';
  if (args.length !== (isSet ? 3 : 2)) throw new Error('--ignore takes an endpoint and a time, --unignore an endpoint');
  const refusal = endpoints.includes(endpoint) ? isSet && refusalOf(until, now) : 'no endpoint of the code';
  if (refusal) throw new Error(`nothing written: ${endpoint}: ${refusal}`);
  rows.set(endpoint, { ...(rows.get(endpoint) ?? NEVER), ignoredUntil: until });
}

function main(args, { file = FILE, endpoints = listEndpoints(ROOT), log = console.log, now = Date.now() } = {}) {
  if (args.length === 1 && args[0] === '--show') {
    log(readList(TIMES, file).trimEnd());
    return 0;
  }
  if (args.length === 1 && args[0] === '--new') {
    // Not at the top: the release gate has this file without fold.js.
    require('../test-runs/fold').giveLines(TIMES, file);
    return 0;
  }
  const isCheck = args.includes('--check');
  const isIntoFile = args.includes('--into-file');
  const isSetting = ['--ignore', '--unignore'].includes(args[0]);
  const sources = isSetting ? [] : args.filter((arg) => !['--check', '--into-file'].includes(arg));
  const option = sources.find((source) => source.startsWith('-') && source !== '-');
  if (option)
    throw new Error(
      `unknown option ${option}: update.js [--into-file] [file ...], --check, --show, --new, --ignore <endpoint> <time> or --unignore <endpoint>`,
    );
  if (isCheck && (sources.length || isIntoFile)) throw new Error('--check takes no file and no other option');

  const records = sources.flatMap((source) => parseRecords(fs.readFileSync(source === '-' ? 0 : source, 'utf8')));
  // The records may have come in long after the start, while the input was still open: the entry gets the time after them.
  const read = isSetting ? now : Date.now();
  const rowsBefore = parseCsv(readList(TIMES, file));
  if (isSetting) setIgnored(rowsBefore, args, endpoints, now);
  const { rows, skipped } = renew(rowsBefore, endpoints, records, read);
  const after = formatCsv(rows);
  parseCsv(after); // an endpoint whose name the file cannot hold stops the run
  log(summarize(rows, now));
  for (const endpoint of inState(rows, 'ignored', now)) {
    log(`- ${endpoint}: ignored until ${rows.get(endpoint).ignoredUntil}, ${resultOf(rows.get(endpoint))}`);
  }
  const wrong = [
    ...Object.keys(IGNORE_PROBLEMS).flatMap((state) =>
      inState(rows, state, now).map((endpoint) => `- ${endpoint}: ${IGNORE_PROBLEMS[state]}`),
    ),
    ...[...rows]
      .filter(([, row]) => limitProblem(row))
      .map(([endpoint, row]) => `- ${endpoint}: ${LIMIT_PROBLEMS[limitProblem(row)]}`),
  ];
  wrong.forEach((line) => log(line));

  if (isCheck) {
    // Only the names: a row without the last column is current, and an entry gives a new row no place.
    if ([...rows.keys()].join() === [...rowsBefore.keys()].sort(byPath).join()) return wrong.length ? 1 : 0;
    log('docs/response-times.csv is not current: run node scripts/response-times/update.js');
    return 1;
  }
  if (sources.length) {
    log(
      `${records.length} records read, not taken: ${skipped.incomplete} refused, failed, aborted or streamed, ` +
        `${skipped.unknown} without a row, ${skipped.time} with a time that does not exist or is to come`,
    );
    if (skipped.slow)
      log(
        `${skipped.slow} of those not taken took longer than the maximum of their endpoint, open streams not counted`,
      );
  }
  if (isIntoFile) require('../test-runs/fold').fold(TIMES, file, after);
  else write(TIMES, file, after, read);
  return wrong.length ? 1 : 0;
}

module.exports = {
  FILE,
  HEADER,
  LIMIT_PROBLEMS,
  OLD_HEADER,
  ROOT,
  byPath,
  formatCsv,
  formatDuration,
  limitProblem,
  main,
  matchRow,
  maxOf,
  parseCsv,
  parseRecords,
  renew,
  summarize,
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
