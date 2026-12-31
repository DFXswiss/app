'use strict';

// The definition of the nightly measuring run (.agent/measuring.json) agrees with what the commands it names print.
// Run by src/__tests__/response-times.test.ts, so by the light checks of every pull request.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, test } = require('node:test');
const { FILE, HEADER, main: update } = require('./update');
const { DEFAULT_MAX_MS } = require('../test-runs/entries');
const { LIST, ROOT } = require('../test-runs/list');

const { lists, setup } = JSON.parse(fs.readFileSync(path.join(ROOT, '.agent', 'measuring.json'), 'utf8'));
const START = fs.readFileSync(path.join(ROOT, 'scripts/test-runs/start.js'), 'utf8');
const TIME = '2026-01-01T00:00:00.000Z';

describe('.agent/measuring.json', () => {
  test('names the two lists and only files of this repository', () => {
    assert.deepEqual(Object.keys(lists), ['test-results', 'response-times']);
    assert.equal(lists['test-results'].file, LIST);
    assert.equal(path.join(ROOT, lists['response-times'].file), FILE);
    const commands = [setup, ...Object.values(lists).flatMap(({ run, enter }) => [run, enter])];
    for (const command of commands) {
      const [file] = /scripts\/\S+/.exec(command);
      assert.ok(fs.existsSync(path.join(ROOT, file)), file);
    }
  });

  test('reads the line of a run and its result as start.js prints and enters them', () => {
    const { line, fail } = lists['test-results'];
    const record = new RegExp(/^const RECORD = \/(.*)\/gm;$/m.exec(START)[1]);
    const lineOf = (result) => `test-run 2026-01-01T00:00:00Z 12.345 16 ${result} e2e/fail pass`;

    for (const result of ['pass', 'fail']) {
      assert.match(lineOf(result), record);
      assert.match(lineOf(result), new RegExp(`^(?:${line})`));
      assert.equal(new RegExp(fail).test(lineOf(result)), result === 'fail');
    }
  });

  test('reads the time of a page as update.js enters it, with the default maximum of the rule', () => {
    const { line, milliseconds, over } = lists['response-times'];
    const record = `response-time ${TIME} 500.040ms 200 /buy/{id}`;
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'measuring-')), 'list.csv');
    fs.writeFileSync(`${file}.log`, `${record}\n`);
    fs.writeFileSync(file, `${HEADER}\n`);
    try {
      assert.equal(update(['--into-file', `${file}.log`], { file, endpoints: ['/buy/{id}'], log: () => undefined }), 0);
      assert.equal(fs.readFileSync(file, 'utf8'), `${HEADER}\n/buy/{id},500.1,${TIME},,500,\n`);
    } finally {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }

    assert.match(record, new RegExp(`^(?:${line})`));
    assert.equal(new RegExp(milliseconds).exec(record)[1], '500.040');
    // That file has one number per list, so it holds the default, and no maximum of a row.
    assert.equal(over, DEFAULT_MAX_MS);
  });
});
