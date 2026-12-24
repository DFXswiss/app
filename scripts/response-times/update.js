'use strict';

/*
 * Renews docs/response-times.csv: one row per endpoint with its last measured response time.
 *
 *   node scripts/response-times/update.js [file ...]   renew the file from recorded requests ("-" reads stdin)
 *   node scripts/response-times/update.js --check      fail when the file is not what this script writes
 *
 * A record is part of a log line, at most one per line; the line may be plain text or one JSON object per line, as a
 * log store exports it:
 *
 *   response-time 2026-01-31T08:58:08.537Z 18.042ms 200 GET /v1/example/{id}
 *
 * A newer record replaces the row, a row without a newer one stays, an endpoint the code adds gets a row, and a row
 * whose endpoint left the code goes. An endpoint without a record keeps its two values empty. Only endpoints the code
 * registers (routes.js) reach the file, so no path a client sent can. Not taken, but counted in the output: a refused
 * or failed request (status 400 and above), which did not do the work of its endpoint, and one that ended `aborted` or
 * was an open `stream`.
 */

const fs = require('node:fs');
const path = require('node:path');
const { listEndpoints } = require('./routes');

const ROOT = path.resolve(__dirname, '../..');
const FILE = path.join(ROOT, 'docs', 'response-times.csv');
const HEADER = 'endpoint,duration_ms,measured_at';
const BOUND_MS = 100;

const MARK = 'response-time ';
const TIME = String.raw`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z`;
const ENDPOINT = String.raw`(?:[A-Z]+ )?/[\w/{}.*-]*`;
const RECORD = new RegExp(`^response-time (${TIME}) (\\d+(?:\\.\\d+)?)ms (\\d{3}) (${ENDPOINT})( aborted| stream)?`);
const ROW = new RegExp(`^(${ENDPOINT}),(?:(\\d+\\.\\d),(${TIME})|,)$`);

const pathOf = (endpoint) => endpoint.slice(endpoint.indexOf('/'));
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byPath = (a, b) => compare(pathOf(a), pathOf(b)) || compare(a, b);

// One decimal, and never a value over the bound that reads as one within it.
function formatDuration(ms) {
  const rounded = ms.toFixed(1);
  return ms > BOUND_MS && Number(rounded) <= BOUND_MS ? (BOUND_MS + 0.1).toFixed(1) : rounded;
}

function parseCsv(text) {
  const [header, ...lines] = text.split('\n');
  if (header !== HEADER) throw new Error(`the first line must be ${HEADER}`);
  if (lines.pop() !== '') throw new Error('the file must end with a line break');

  const rows = new Map();
  for (const line of lines) {
    const match = ROW.exec(line);
    if (!match) throw new Error(`not a row: ${line}`);
    if (rows.has(match[1])) throw new Error(`two rows for ${match[1]}`);
    rows.set(match[1], { duration: match[2] ?? '', measuredAt: match[3] ?? '' });
  }
  return rows;
}

function formatCsv(rows) {
  const lines = [...rows].map(([endpoint, row]) => `${endpoint},${row.duration},${row.measuredAt}`);
  return `${[HEADER, ...lines].join('\n')}\n`;
}

// Only the first mark of a line counts: what a client sent (its user agent) can only follow the record in a line.
function parseRecords(text) {
  const records = [];
  for (const line of text.split('\n')) {
    const start = line.indexOf(MARK);
    const match = start < 0 ? null : RECORD.exec(line.slice(start));
    if (!match || Number.isNaN(Date.parse(match[1]))) continue;
    records.push({
      measuredAt: match[1],
      ms: Number(match[2]),
      isComplete: Number(match[3]) < 400 && !match[5],
      endpoint: match[4],
    });
  }
  return records;
}

function renew(rows, endpoints, records) {
  const next = new Map([...endpoints].sort(byPath).map((e) => [e, rows.get(e) ?? { duration: '', measuredAt: '' }]));
  const skipped = { incomplete: 0, unknown: 0 };

  for (const record of records) {
    const row = next.get(record.endpoint);
    if (!row) skipped.unknown += 1;
    else if (!record.isComplete) skipped.incomplete += 1;
    else if (record.measuredAt > row.measuredAt) {
      next.set(record.endpoint, { duration: formatDuration(record.ms), measuredAt: record.measuredAt });
    }
  }
  return { rows: next, skipped };
}

function summarize(rows) {
  const measured = [...rows.values()].filter((row) => row.duration !== '');
  const over = measured.filter((row) => Number(row.duration) > BOUND_MS);
  return `${rows.size} endpoints, ${measured.length} measured, ${over.length} over ${BOUND_MS} ms`;
}

function main(args, { file = FILE, endpoints = listEndpoints(ROOT), log = console.log } = {}) {
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : `${HEADER}\n`;
  const isCheck = args.includes('--check');
  const sources = args.filter((arg) => arg !== '--check');
  if (isCheck && sources.length) throw new Error('--check takes no file');

  const records = sources.flatMap((source) => parseRecords(fs.readFileSync(source === '-' ? 0 : source, 'utf8')));
  const { rows, skipped } = renew(parseCsv(before), endpoints, records);
  const after = formatCsv(rows);
  log(summarize(rows));

  if (isCheck) {
    if (after === before) return 0;
    log('docs/response-times.csv is not current: run node scripts/response-times/update.js');
    return 1;
  }
  if (records.length) {
    log(
      `${records.length} records read, not taken: ${skipped.incomplete} refused, failed, aborted or streamed, ` +
        `${skipped.unknown} of no endpoint of the code`,
    );
  }
  fs.writeFileSync(file, after);
  return 0;
}

module.exports = { FILE, ROOT, byPath, formatCsv, formatDuration, main, parseCsv, parseRecords, renew, summarize };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
