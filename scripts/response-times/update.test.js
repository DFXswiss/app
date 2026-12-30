'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { describe, test } = require('node:test');
const { DEFAULT_MAX_MS, TIMES, readList } = require('../test-runs/entries');
const { listEndpoints } = require('./routes');
const {
  FILE,
  ROOT,
  byPath,
  formatCsv,
  formatDuration,
  main,
  parseCsv,
  parseRecords,
  renew,
  summarize,
} = require('./update');

const OLD_HEADER = 'endpoint,duration_ms,measured_at,ignored_until';
const HEADER = `${OLD_HEADER},max_ms,max_reason`;
const ENDPOINTS = ['POST /v1/b', 'GET /v1/b', 'GET /v1/a/{id}'];
const T1 = '2026-01-01T00:00:00.001Z';
const T2 = '2026-01-01T00:00:00.002Z';

// The list with its entries, in the order of the file.
const listOf = (file) => formatCsv(new Map([...parseCsv(readList(TIMES, file))].sort(([a], [b]) => byPath(a, b))));

// Runs the script on a file of its own and gives the list, output and exit code.
function run({ before, input, args, endpoints = ENDPOINTS }) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'response-times-'));
  try {
    const file = path.join(directory, 'response-times.csv');
    const log = path.join(directory, 'requests.log');
    if (before !== undefined) fs.writeFileSync(file, before);
    if (input !== undefined) fs.writeFileSync(log, input);
    const output = [];
    const code = main(args ?? (input === undefined ? [] : [log]), {
      file,
      endpoints,
      log: (line) => output.push(line),
    });
    const isThere = fs.existsSync(file) || fs.existsSync(path.join(directory, 'response-times'));
    return { code, output, text: isThere ? listOf(file) : undefined };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

// Rows as the script writes them: one of a measurement alone gets no ignored time, and one without a maximum the
// default.
const whole = (row) => row + ({ 3: ',,500,', 4: ',500,' }[row.split(',').length] ?? '');
const csv = (...rows) => `${[HEADER, ...rows.map(whole)].join('\n')}\n`;

describe('docs/response-times.csv', () => {
  test('has the form the script writes', () => {
    const text = readList(TIMES, FILE);
    const rows = parseCsv(text);

    assert.equal(formatCsv(rows), text);
    assert.ok(listEndpoints(ROOT).length > 0);
    assert.match(summarize(rows), /^\d+ endpoints, \d+ measured, \d+ over their maximum, \d+ ignored$/);
  });
});

describe('renewing the file', () => {
  test('gives every endpoint of the code a row, sorted by path and then by method, 0 without a record', () => {
    const { text, code } = run({});

    assert.equal(code, 0);
    assert.equal(text, csv('GET /v1/a/{id},0,0', 'GET /v1/b,0,0', 'POST /v1/b,0,0'));
  });

  test('replaces a row only with a newer record, whatever the order of the lines', () => {
    const before = csv(
      'GET /v1/a/{id},5.0,2026-01-01T00:00:00.001Z',
      'GET /v1/b,7.0,2026-01-01T00:00:00.002Z',
      'POST /v1/b,0,0',
    );
    const tie = [`response-time ${T2} 8.000ms 200 POST /v1/b`, `response-time ${T2} 8.500ms 200 POST /v1/b`];
    const { text } = run({
      before,
      input: [
        `response-time ${T2} 9.000ms 200 GET /v1/a/{id}`,
        `response-time ${T1} 8.000ms 200 GET /v1/a/{id}`,
        `response-time ${T1} 1.000ms 200 GET /v1/b`,
        ...tie,
      ].join('\n'),
    });

    assert.equal(text, csv(`GET /v1/a/{id},9.0,${T2}`, `GET /v1/b,7.0,${T2}`, `POST /v1/b,8.5,${T2}`));
    assert.match(run({ input: tie.reverse().join('\n') }).text, /POST \/v1\/b,8\.5,/);
  });

  test('keeps a row without a new record, adds a new endpoint and drops one the code no longer has', () => {
    const { text } = run({ before: csv(`GET /v1/b,7.0,${T1}`, `GET /v1/gone,3.0,${T1}`) });

    assert.equal(text, csv('GET /v1/a/{id},0,0', `GET /v1/b,7.0,${T1}`, 'POST /v1/b,0,0'));
  });

  test('never writes a path that is no endpoint of the code, and says how many records it left out', () => {
    const { text, output } = run({
      input: [
        `response-time ${T1} 1.0ms 200 GET /v1/a/12345`,
        `response-time ${T1} 1.0ms 401 GET /v1/b`,
        `response-time ${T1} 1.0ms 200 GET /v1/b aborted`,
        `response-time ${T1} 900.0ms 200 GET /v1/b stream`,
        `response-time ${T1} 1.0ms 304 POST /v1/b`,
        `response-time ${T2} 1.0ms 103 POST /v1/b`,
        `response-time ${T2} 1.0ms 600 POST /v1/b`,
        'response-time 2026-02-30T00:00:00.000Z 1.0ms 200 POST /v1/b',
        'response-time 9999-12-31T23:59:59.999Z 1.0ms 200 POST /v1/b',
      ].join('\n'),
    });

    assert.equal(text, csv('GET /v1/a/{id},0,0', 'GET /v1/b,0,0', `POST /v1/b,1.0,${T1}`));
    assert.deepEqual(output, [
      '3 endpoints, 1 measured, 0 over their maximum, 0 ignored',
      '9 records read, not taken: 5 refused, failed, aborted or streamed, 1 without a row, 2 with a time that does not exist or is to come',
    ]);
  });

  test('says that it read no record when a file holds none', () => {
    const { output } = run({ input: 'started\n' });

    assert.match(output[1], /^0 records read/);
  });

  test('says how many requests it left out were over the maximum of their endpoint', () => {
    const { text, output } = run({
      input: [
        `response-time ${T1} 500.1ms 503 GET /v1/b`,
        `response-time ${T1} 750.0ms 200 GET /v1/b aborted`,
        `response-time ${T1} 500.0ms 503 GET /v1/b`,
        `response-time ${T1} 650.0ms 200 HEAD /v1/b`,
        `response-time ${T1} 650.0ms 503 HEAD /v1/b`,
        `response-time ${T1} 650.0ms 400 M-SEARCH unmatched`,
        `response-time ${T1} 900.0ms 200 GET /v1/b stream`,
      ].join('\n'),
    });

    assert.equal(text, csv('GET /v1/a/{id},0,0', 'GET /v1/b,0,0', 'POST /v1/b,0,0'));
    assert.deepEqual(output.slice(1), [
      '7 records read, not taken: 6 refused, failed, aborted or streamed, 1 without a row, 0 with a time that does not exist or is to come',
      '5 of those not taken took longer than the maximum of their endpoint, open streams not counted',
    ]);
  });

  test('adds an entry and leaves the file; --show prints both, --new and --into-file write the file', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'response-times-'));
    const file = path.join(directory, 'response-times.csv');
    const log = path.join(directory, 'requests.log');
    const call = (...args) => {
      const output = [];
      assert.equal(main(args, { file, endpoints: ENDPOINTS, log: (line) => output.push(line) }), 0);
      return output;
    };
    const entries = () => fs.readdirSync(path.join(directory, 'response-times')).length;
    try {
      const before = csv('GET /v1/a/{id},0,0', 'GET /v1/b,0,0');
      fs.writeFileSync(file, before);
      fs.writeFileSync(log, `response-time ${T1} 5.0ms 200 GET /v1/a/{id}\n`);
      call(log);
      assert.deepEqual([fs.readFileSync(file, 'utf8'), entries()], [before, 1]);
      assert.deepEqual(call('--show'), [csv(`GET /v1/a/{id},5.0,${T1}`, 'GET /v1/b,0,0', 'POST /v1/b,0,0').trimEnd()]);

      call('--new');
      assert.equal(fs.readFileSync(file, 'utf8'), `${before}POST /v1/b,0,0,,500,\n`);
      fs.writeFileSync(log, `response-time ${T2} 6.0ms 200 GET /v1/b\n`);
      call('--into-file', log);
      assert.equal(fs.readFileSync(file, 'utf8'), csv('GET /v1/a/{id},0,0', `GET /v1/b,6.0,${T2}`, 'POST /v1/b,0,0'));
      assert.equal(entries(), 1);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  test('stops at an endpoint whose name the file cannot hold, and writes nothing', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'response-times-'));
    const file = path.join(directory, 'response-times.csv');
    try {
      assert.throws(() => main([], { file, endpoints: ['GET /v1/{id}(a,b)'], log: () => undefined }), /not a row/);
      assert.equal(fs.existsSync(file), false);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  test('enters a record of a request long after the start, while the input was still open', (t) => {
    let calls = 0;
    t.mock.method(Date, 'now', () => Date.parse(calls++ ? '2026-01-01T00:20:00Z' : '2026-01-01T00:00:00Z'));
    const measuredAt = '2026-01-01T00:10:00.000Z';
    const { text } = run({
      before: csv(`GET /v1/b,7.0,${T1}`),
      input: `response-time ${measuredAt} 250.0ms 200 GET /v1/b`,
      endpoints: ['GET /v1/b'],
    });

    assert.equal(text, csv(`GET /v1/b,250.0,${measuredAt}`));
  });

  test('changes nothing when it runs again', () => {
    const input = `response-time ${T1} 500.04ms 200 GET /v1/b\n`;
    const first = run({ input });

    assert.equal(run({ before: first.text, input }).text, first.text);
    assert.equal(first.output[0], '3 endpoints, 1 measured, 1 over their maximum, 0 ignored');
  });
});

describe('--check', () => {
  test('passes on a current file and leaves it alone', () => {
    const before = csv('GET /v1/a/{id},0,0', 'GET /v1/b,0,0', 'POST /v1/b,0,0');

    assert.deepEqual(run({ before, args: ['--check'] }), {
      code: 0,
      output: ['3 endpoints, 0 measured, 0 over their maximum, 0 ignored'],
      text: before,
    });
  });

  test('fails on a file without a row for an endpoint, or without a file, and writes nothing', () => {
    const before = csv('GET /v1/b,0,0');
    const { code, text, output } = run({ before, args: ['--check'] });

    assert.equal(code, 1);
    assert.equal(text, before);
    assert.match(output[1], /is not current/);

    const withoutFile = run({ args: ['--check'] });
    assert.equal(withoutFile.code, 1);
    assert.equal(withoutFile.text, undefined);
    assert.match(withoutFile.output[1], /is not current/);
  });

  test('fails on a row whose endpoint left the code, and on a second row of one endpoint', () => {
    const rows = ['GET /v1/a/{id},0,0', 'GET /v1/b,0,0', 'POST /v1/b,0,0'];

    assert.equal(run({ before: csv(...rows, 'GET /v1/gone,0,0'), args: ['--check'] }).code, 1);
    assert.throws(() => run({ before: csv(...rows, 'POST /v1/b,0,0'), args: ['--check'] }), /two rows/);
  });

  test('passes on an old measurement and on one over the maximum', () => {
    const before = csv(`GET /v1/a/{id},750.0,${T1}`, 'GET /v1/b,0,0', 'POST /v1/b,0,0');

    assert.equal(run({ before, args: ['--check'] }).code, 0);
  });

  test('takes no file', () => {
    assert.throws(() => run({ args: ['--check', 'requests.log'] }), /takes no file/);
    assert.throws(() => run({ args: ['--check', '--into-file'] }), /takes no file/);
  });

  test('is the only option', () => {
    for (const option of ['--help', '-h']) {
      assert.throws(() => run({ args: [option] }), new RegExp(`unknown option ${option}:`));
    }
  });
});

describe('ignored_until', () => {
  const NOW = Date.now();
  const inDays = (days, ms = 0) => `${new Date(NOW + days * 86_400_000 + ms).toISOString().slice(0, 19)}Z`;
  const rest = ['GET /v1/b,0,0', 'POST /v1/b,0,0'];

  test('is set and removed by the script alone, without a change of the measurement', () => {
    const before = csv(`GET /v1/a/{id},750.0,${T1}`, ...rest);
    const until = inDays(30);
    const set = run({ before, args: ['--ignore', 'GET /v1/a/{id}', until] });

    assert.equal(set.code, 0);
    assert.equal(set.text, csv(`GET /v1/a/{id},750.0,${T1},${until}`, ...rest));
    assert.deepEqual(set.output, [
      '3 endpoints, 1 measured, 1 over their maximum, 1 ignored',
      `- GET /v1/a/{id}: ignored until ${until}, 750.0 ms on ${T1}`,
    ]);
    assert.deepEqual(run({ before: set.text, args: ['--check'] }), { ...set, output: set.output });
    assert.equal(run({ before: set.text, args: ['--unignore', 'GET /v1/a/{id}'] }).text, before);
    assert.match(run({ args: ['--ignore', 'GET /v1/b', until] }).output[1], /, not measured$/);
  });

  test('takes no time that is not ahead, too far ahead or none, and no other endpoint', () => {
    for (const [args, reason] of [
      [['--ignore', 'GET /v1/b', inDays(31)], /GET \/v1\/b: ignored_until is more than 30 days ahead/],
      [['--ignore', 'GET /v1/b', inDays(-1)], /ignored_until is not in the future/],
      [['--ignore', 'GET /v1/b', 'soon'], /ignored_until is no UTC time/],
      [['--ignore', 'GET /v1/gone', inDays(1)], /no endpoint of the code/],
      [['--unignore', 'GET /v1/gone'], /no endpoint of the code/],
      [['--ignore', 'GET /v1/b'], /--ignore takes an endpoint and a time/],
      [['--unignore'], /--unignore an endpoint/],
    ]) {
      assert.throws(() => run({ args }), reason);
    }
  });

  test('is emptied by a value within the maximum and stays with one over it', () => {
    const until = inDays(3);
    const before = csv(`GET /v1/a/{id},750.0,${T1},${until}`, `GET /v1/b,0,0,${until}`, `POST /v1/b,0,0,${until}`);
    const input = [
      `response-time ${T2} 500.0ms 200 GET /v1/a/{id}`,
      `response-time ${T2} 500.04ms 200 GET /v1/b`,
      `response-time ${T2} 1.0ms 500 POST /v1/b`,
    ].join('\n');

    assert.equal(
      run({ before, input }).text,
      csv(`GET /v1/a/{id},500.0,${T2},`, `GET /v1/b,500.1,${T2},${until}`, `POST /v1/b,0,0,${until}`),
    );
  });

  test('that is wrong is red, one that expired is not, and a file from before the maximum is current', () => {
    const check = (until) => run({ before: csv(`GET /v1/a/{id},0,0,${until}`, ...rest), args: ['--check'] });

    for (const [until, reason] of [
      [inDays(31), 'ignored_until is more than 30 days ahead'],
      ['soon', 'ignored_until is no UTC time like 2027-01-10T00:00:00Z'],
    ]) {
      const { code, output } = check(until);
      assert.equal(code, 1);
      assert.deepEqual(output, [
        '3 endpoints, 0 measured, 0 over their maximum, 0 ignored',
        `- GET /v1/a/{id}: ${reason}`,
      ]);
    }
    assert.equal(run({ before: csv('GET /v1/a/{id},0,0,soon', ...rest) }).code, 1);
    assert.equal(check(inDays(-1)).code, 0);

    const text = csv('GET /v1/a/{id},0,0', ...rest);
    const old = text.replace(HEADER, OLD_HEADER).replaceAll(',500,\n', '\n');
    for (const before of [old, old.replaceAll(',\n', '\n')]) {
      assert.equal(run({ before, args: ['--check'] }).code, 0);
      assert.equal(run({ before }).text, text);
    }
  });
});

describe('the maximum of an endpoint', () => {
  const REASON = 'the answer is a whole file';
  const rest = ['GET /v1/b,0,0', 'POST /v1/b,0,0'];
  const check = (...rows) => run({ before: csv(...rows), args: ['--check'] });

  test('is the default for an endpoint the code adds and in a file from before the column', () => {
    assert.equal(DEFAULT_MAX_MS, 500);
    assert.match(run({}).text, /^GET \/v1\/b,0,0,,500,$/m);
    const old = `${OLD_HEADER}\nGET /v1/b,500.1,${T1},\n`;
    const { code, output } = run({ before: old, endpoints: ['GET /v1/b'], args: ['--check'] });
    assert.equal(code, 0);
    assert.equal(output[0], '1 endpoints, 1 measured, 1 over their maximum, 0 ignored');
  });

  test('judges each value against its own row', () => {
    const { code, output } = check(
      `GET /v1/a/{id},1500.0,${T1},,1500,${REASON}`,
      `GET /v1/b,300.0,${T1},,200,`,
      `POST /v1/b,500.0,${T1},,500,`,
    );

    assert.equal(code, 0);
    assert.deepEqual(output, ['3 endpoints, 3 measured, 1 over their maximum, 0 ignored']);
  });

  test('stays with its reason whatever a record says, in an entry and in the file', () => {
    const until = `${new Date(Date.now() + 86_400_000).toISOString().slice(0, 19)}Z`;
    const before = csv(`GET /v1/a/{id},0,0,${until},1500,${REASON}`, `GET /v1/b,0,0,${until}`, 'POST /v1/b,0,0');
    const input = [`${T2} 1500.0ms 200 GET /v1/a/{id}`, `${T2} 1500.0ms 200 GET /v1/b`]
      .map((record) => `response-time ${record}`)
      .join('\n');
    const renewed = [`GET /v1/a/{id},1500.0,${T2},,1500,${REASON}`, `GET /v1/b,1500.0,${T2},${until}`];

    assert.equal(run({ before, input }).text, csv(...renewed, 'POST /v1/b,0,0'));

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'response-times-'));
    const file = path.join(directory, 'response-times.csv');
    try {
      fs.writeFileSync(file, before);
      fs.writeFileSync(`${file}.log`, input);
      main(['--into-file', `${file}.log`], { file, endpoints: ENDPOINTS, log: () => undefined });
      assert.equal(fs.readFileSync(file, 'utf8'), csv(...renewed, 'POST /v1/b,0,0'));
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  test('counts a request it left out against the maximum of its own row', () => {
    const before = csv(`GET /v1/a/{id},0,0,,1500,${REASON}`, ...rest);
    const input = ['1500.0ms 503 GET /v1/a/{id}', '1500.1ms 503 GET /v1/a/{id}', '500.1ms 503 GET /v1/b']
      .map((record) => `response-time ${T1} ${record}`)
      .join('\n');

    assert.match(run({ before, input }).output.at(-1), /^2 of those not taken took longer than the maximum/);
  });

  test('is red when it is missing, and above the default without a reason', () => {
    for (const [row, problem] of [
      ['GET /v1/a/{id},0,0,,,', 'has no maximum'],
      ['GET /v1/a/{id},0,0,,,a reason', 'has no maximum'],
      ['GET /v1/a/{id},0,0,,501,', 'has a maximum above the default of 500 ms without a reason'],
      ['GET /v1/a/{id},0,0,,501, ', 'has a maximum above the default of 500 ms without a reason'],
    ]) {
      const { code, output } = check(row, ...rest);
      assert.equal(code, 1, row);
      assert.deepEqual(output.slice(1), [`- GET /v1/a/{id}: ${problem}`]);
    }
    // A row that ends before the column has none either.
    const cut = run({ before: csv('GET /v1/a/{id},0,0', ...rest).replace(',500,', ''), args: ['--check'] });
    assert.deepEqual([cut.code, cut.output[1]], [1, '- GET /v1/a/{id}: has no maximum']);
    for (const max of ['501,x', '500,', '200,']) assert.equal(check(`GET /v1/a/{id},0,0,,${max}`, ...rest).code, 0);
  });

  test('is a whole number, and its reason one cell', () => {
    for (const end of ['0,', '-1,', '1.5,', 'fast,', '501', '501,a, b', '501,"a"']) {
      assert.throws(() => parseCsv(csv(`GET /v1/b,0,0,,${end}`)), /not a row/, end);
    }
  });

  test('has a reason without a control character: a carriage return would end the row for other readers', () => {
    for (const reason of ['\r', `${REASON}\r`, 'a\rb', 'a\tb', 'a\0b', 'a\x1bb', 'a\x7fb', 'a\x85b', 'a\u2028b']) {
      const row = `GET /v1/a/{id},0,0,,501,${reason}`;
      assert.throws(() => check(row, ...rest), /not a row/, JSON.stringify(reason));
    }
    assert.equal(check('GET /v1/a/{id},0,0,,501,waits for the receipt – at most 60 s', ...rest).code, 0);
  });

  test('makes a row unreadable in a file whose header is from before the column', () => {
    const old = (row) => `${[OLD_HEADER, row, ...rest].join('\n')}\n`;

    for (const end of [',900,', `,900,${REASON}`, ',500,', ',,']) {
      const before = old(`GET /v1/a/{id},0,0,${end}`);
      assert.throws(() => run({ before, args: ['--check'] }), /not a row/, end);
      assert.throws(() => run({ before }), /not a row/, end);
    }
    for (const row of ['GET /v1/a/{id},0,0', 'GET /v1/a/{id},0,0,']) {
      assert.equal(run({ before: old(row), args: ['--check'] }).code, 0);
    }
  });

  test('comes from the file alone: a line of an entry with further columns is refused', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'response-times-'));
    const file = path.join(directory, 'response-times.csv');
    try {
      fs.writeFileSync(file, csv('GET /v1/a/{id},0,0', ...rest));
      fs.mkdirSync(path.join(directory, 'response-times'));
      const entry = path.join(directory, 'response-times', '20260101T000100Z-0a1b2c3d.csv');
      const judge = () => main(['--check'], { file, endpoints: ENDPOINTS, log: () => undefined });
      const line = `0a1b2c3d,${T1},5.0,,GET /v1/a/{id}`;

      fs.writeFileSync(entry, `${line}\n`);
      assert.equal(judge(), 0);
      for (const more of [',900,', ',900,a\r', ',900,a reason']) {
        fs.writeFileSync(entry, `${line}${more}\n`);
        assert.throws(judge, /is no entry of endpoint rows/);
      }
      // One in the columns an entry has stays in its own cell, where no form of a row takes it.
      fs.writeFileSync(entry, `${line.replace('5.0', '5.0\r')}\n`);
      assert.throws(judge, /not a row/);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('reading records', () => {
  test('finds a record at the start of a line and behind the prefix of the log, also coloured and in a JSON line', () => {
    const record = `response-time ${T1} 12.345ms 200 GET /v1/a/{id}`;
    const expected = { measuredAt: T1, ms: 12.345, status: 200, endpoint: 'GET /v1/a/{id}', end: '' };
    const lines = [
      record,
      `GET /v1/a/7 200 1.5 ms - 12 ${record} req=0f client=app`,
      `GET /v1/a/response-time - - ms - - ${record} req=0f`,
      `\u001b[0mGET /v1/a/7 \u001b[32m200\u001b[0m 1.5 ms - 12\u001b[0m ${record} req=0f`,
      `[Nest] 1  - 01/01/2026, 12:00:00 AM     LOG [RequestTime] ${record}`,
      `\u001b[32m[Nest] 1  - \u001b[39m01/01/2026, 12:00:00 AM \u001b[32m    LOG\u001b[39m \u001b[38;5;3m[RequestTime] \u001b[39m\u001b[32m${record}\u001b[39m`,
      JSON.stringify({ line: record, timestamp: T2 }),
      `\u001b[32m${record}\u001b[39m`,
      JSON.stringify({ line: `\u001b[32m${record}\u001b[39m` }),
    ];

    assert.deepEqual(
      parseRecords(lines.join('\n')),
      lines.map(() => expected),
    );
  });

  test('finds the record of an unusual method behind the access line', () => {
    const line = `M-SEARCH /v1/b 404 1.5 ms - 12 response-time ${T1} 1.0ms 404 M-SEARCH unmatched req=0f`;

    assert.equal(parseRecords(line)[0].endpoint, 'M-SEARCH unmatched');
    assert.equal(parseRecords(line.replace('unmatched', '/v1/b'))[0].endpoint, 'M-SEARCH /v1/b');
  });

  test('takes how a request ended only as a word of its own', () => {
    const ends = ['', ' aborted', ' stream req=0f', ' streamed'].map(
      (end) => parseRecords(`response-time ${T1} 1.0ms 200 GET /v1/b${end}`)[0].end,
    );

    assert.deepEqual(ends, ['', 'aborted', 'stream', '']);
  });

  test('takes a page without a method', () => {
    assert.equal(parseRecords(`response-time ${T1} 1.0ms 200 /v1/page`)[0].endpoint, '/v1/page');
  });

  test('leaves out a record in text a client sent', () => {
    const forged = `response-time ${T2} 1.0ms 200 GET /v1/b`;
    const lines = [
      `GET /v1/b 200 1.5 ms - 12 req=0f ua="${forged}"`,
      `[Nest] 1  - 01/01/2026, 12:00:00 AM    WARN [ApiExceptionFilter] 400 ua="${forged}"`,
      `[Nest] 1  - 01/01/2026, 12:00:00 AM     LOG [Trace] body=" LOG [RequestTime] ${forged}"`,
      `[Nest] 1  - 01/01/2026, 12:00:00 AM    WARN bad path LOG [RequestTime] ${forged}`,
      `[Nest] 1  - 01/01/2026, 12:00:00 AM     LOG hello LOG [RequestTime] ${forged}`,
      JSON.stringify({ line: `body=${forged}` }),
      JSON.stringify({ line: `body=\n${forged}` }),
      JSON.stringify({ text: forged }),
      `{ ${forged}`,
    ];

    assert.deepEqual(parseRecords(lines.join('\n')), []);
    assert.equal(parseRecords(`response-time ${T1} 5.0ms 200 GET /v1/b ua="${forged}"`)[0].ms, 5);
  });

  test('leaves out a line without a record, with another path, status or duration', () => {
    const lines = [
      'started',
      `response-time ${T1} 1.0ms 200 GET /v1/b\u00fc`,
      `response-time ${T1} 1.0ms 200 GET /v1/b?x=1`,
      `response-time ${T1} 1.0ms 099 GET /v1/b`,
      `response-time ${T1} ${'9'.repeat(22)}ms 200 GET /v1/b`,
    ];

    assert.deepEqual(parseRecords(lines.join('\n')), []);
  });
});

describe('the form of the file', () => {
  test('refuses another header, a missing end of line, a broken row and a second row of an endpoint', () => {
    assert.throws(() => parseCsv('endpoint\n'), /first line/);
    assert.throws(() => parseCsv(`${HEADER}\nGET /v1/b,,`), /line break/);
    for (const row of [
      'GET /v1/b,5.0,',
      `GET /v1/b,,${T1}`,
      `GET /v1/b,5,${T1}`,
      'GET /v1/b,5.0,2026-02-30T00:00:00.000Z',
      'GET /v1/b,5.0,9999-12-31T23:59:59.999Z',
      'GET /v1/b?x=1,0,0',
      'GET /v1/b,,,',
      'GET /v1/b,0,0,,',
      'GET /v1/b,,',
      'GET /v1/b,0,',
      'GET /v1/b,5.0,0',
      'GET /v1/b,0.0,0',
      `GET /v1/b,0,${T1}`,
    ]) {
      assert.throws(() => parseCsv(csv(row)), /not a row/, row);
    }
    assert.throws(() => parseCsv(csv('GET /v1/b,0,0', 'GET /v1/b,0,0')), /two rows/);
  });

  test('takes 0,0 as never measured, not as a time of 0 ms, and replaces it with any record', () => {
    const before = csv('GET /v1/b,0,0');
    const endpoints = ['GET /v1/b'];

    assert.deepEqual(parseCsv(before).get('GET /v1/b'), {
      duration: '',
      measuredAt: '',
      ignoredUntil: '',
      max: '500',
      reason: '',
    });
    assert.equal(summarize(parseCsv(before)), '1 endpoints, 0 measured, 0 over their maximum, 0 ignored');

    const measured = run({ before, endpoints, input: `response-time ${T1} 0.01ms 200 GET /v1/b` });
    assert.equal(measured.text, csv(`GET /v1/b,0.0,${T1}`));
    assert.equal(measured.output[0], '1 endpoints, 1 measured, 0 over their maximum, 0 ignored');
  });

  test('writes one decimal and never hides a value over the maximum by rounding', () => {
    assert.deepEqual(
      [18, 0.04, 500, 500.04, 500.06, 1234.56].map((ms) => formatDuration(ms)),
      ['18.0', '0.0', '500.0', '500.1', '500.1', '1234.6'],
    );
    assert.equal(formatDuration(1500.04, 1500), '1500.1');
    assert.equal(formatDuration(500.04, 1500), '500.0');
  });

  test('keeps the rows it was given when there is nothing new', () => {
    const rows = parseCsv(csv(`GET /v1/b,5.0,${T1}`));

    assert.deepEqual(renew(rows, ['GET /v1/b'], []).rows, rows);
  });
});

test('reads records from stdin', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'response-times-'));
  const file = path.join(directory, 'response-times.csv');
  try {
    const code = `require('./update').main(['-'], { file: process.argv[1], endpoints: ['GET /v1/b'] })`;
    const input = `response-time ${T1} 5.0ms 200 GET /v1/b\n`;
    const result = spawnSync(process.execPath, ['-e', code, file], { cwd: __dirname, input, encoding: 'utf8' });

    assert.equal(result.stderr, '');
    assert.equal(listOf(file), csv(`GET /v1/b,5.0,${T1}`));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('runs from the command line', () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'update.js'), '--check', 'x'], { encoding: 'utf8' });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /takes no file/);
});
