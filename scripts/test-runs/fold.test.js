'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { TESTS, TIMES, folderOf, readList, write } = require('./entries');
const { fold, giveLines } = require('./fold');

const at = (hour) => `2026-01-24T${String(hour).padStart(2, '0')}:00:00Z`;
const csv = (...rows) => `${[TESTS.header, ...rows].join('\n')}\n`;
const run = (name, hour, result = 'pass', until = '') => `${name},${at(hour)},1.0,4,${result},${until}`;

test('the measuring run writes its own rows into the CSV file and no other', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'list.csv');
  const until = '2026-02-10T00:00:00Z';
  fs.writeFileSync(file, csv(run('a', 1), run('b', 1), run('c', 1)));
  // Others renewed b, and c is red and ignored; d is new.
  write(TESTS, file, csv(run('a', 1), run('b', 2), run('c', 2, 'fail', until), 'd,0,0,0,,'), Date.parse(at(3)));
  const entries = fs.readdirSync(folderOf(file));

  giveLines(TESTS, file);
  assert.equal(fs.readFileSync(file, 'utf8'), csv(run('a', 1), run('b', 1), run('c', 1), 'd,0,0,0,,'));

  const renewed = csv(run('a', 4), run('b', 2), run('c', 4, 'fail', until), run('d', 4));
  fold(TESTS, file, renewed);
  assert.equal(fs.readFileSync(file, 'utf8'), csv(run('a', 4), run('b', 1), run('c', 4, 'fail', until), run('d', 4)));
  assert.equal(readList(TESTS, file), renewed);
  assert.deepEqual(fs.readdirSync(folderOf(file)), entries);
});

test('the maximum of a row and its reason stand in the CSV file alone, and no run changes them', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'list.csv');
  const until = '2026-02-10T00:00:00Z';
  const list = (...rows) => `${[TIMES.header, ...rows].join('\n')}\n`;
  const limit = '1500,the answer is a whole file';
  fs.writeFileSync(file, list(`/a,9.0,${at(1)},${until},${limit}`, `/b,9.0,${at(1)},${until},500,`));

  // 1400 ms is within the maximum of /a and above that of /b. An entry names no maximum, whatever its writer was given.
  const slow = list(`/a,1400.0,${at(2)},,500,`, `/b,1400.0,${at(2)},${until},9000,x`, `/c,1.0,${at(2)},,9000,x`);
  write(TIMES, file, slow, Date.parse(at(3)));
  const merged = [`/a,1400.0,${at(2)},,${limit}`, `/b,1400.0,${at(2)},${until},500,`, `/c,1.0,${at(2)},,500,`];
  assert.equal(readList(TIMES, file), list(...merged));
  const [entry, ...others] = fs.readdirSync(folderOf(file));
  assert.deepEqual(others, []);
  const text = fs.readFileSync(path.join(folderOf(file), entry), 'utf8');
  const lines = text.trimEnd().split('\n');
  const fields = lines.map((line) => line.split(','));
  // The mark is random, so it is judged by its form alone.
  for (const [mark] of fields) assert.match(mark, /^[0-9a-f]{8}$/);
  assert.deepEqual(
    fields.map(([, ...rest]) => rest),
    [
      [at(2), '1400.0', '', '/a'],
      [at(2), '1400.0', until, '/b'],
      [at(2), '1.0', '', '/c'],
    ],
  );

  giveLines(TIMES, file);
  assert.equal(fs.readFileSync(file, 'utf8').split('\n')[3], '/c,0,0,,500,');
  fold(TIMES, file, list(`/a,7.0,${at(4)},,1,x`, `/b,7.0,${at(4)},,1,x`, `/c,7.0,${at(4)},,1,x`));
  const folded = [`/a,7.0,${at(4)},,${limit}`, `/b,7.0,${at(4)},,500,`, `/c,7.0,${at(4)},,500,`];
  assert.equal(fs.readFileSync(file, 'utf8'), list(...folded));
});

test('the reason of the last row stays as it is, with the spaces at its end', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'list.csv');
  const list = (hour) => `${TIMES.header}\n/a,9.0,${at(hour)},,1500,a held wait  \n`;
  fs.writeFileSync(file, list(1));

  giveLines(TIMES, file);
  assert.equal(fs.readFileSync(file, 'utf8'), list(1));
  fold(TIMES, file, list(2));
  assert.equal(fs.readFileSync(file, 'utf8'), list(2));
  // A file without its final line break gets one and loses nothing else.
  fs.writeFileSync(file, list(2).slice(0, -1));
  giveLines(TIMES, file);
  assert.equal(fs.readFileSync(file, 'utf8'), list(2));
});

test('a file from before the maximum keeps its form', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'list.csv');
  const old = 'endpoint,duration_ms,measured_at,ignored_until';
  fs.writeFileSync(file, `${old}\n/a,9.0,${at(1)},\n`);

  write(TIMES, file, `${old}\n/a,9.0,${at(1)},\n/b,1.0,${at(2)},\n`, Date.parse(at(3)));
  assert.equal(readList(TIMES, file), `${old}\n/a,9.0,${at(1)},\n/b,1.0,${at(2)},\n`);
  giveLines(TIMES, file);
  assert.equal(fs.readFileSync(file, 'utf8'), `${old}\n/a,9.0,${at(1)},\n/b,0,0,\n`);
});
