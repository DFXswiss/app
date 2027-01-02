// scripts/checks/jest-part.mjs: the parts of the unit tests are disjoint and together the whole scope, and a part that
// cannot know its tests fails.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import SlowestFirst from '../jest/slowest-first.js';
import { SLOW, weightOf } from '../jest/test-weight.js';
import { dealOut, parsePart, runPart } from './jest-part.mjs';

const SUITE = Array.from({ length: 40 }, (_, k) => `/app/src/t${k}.test.ts`);
const size = (file) => 1000 * (file.length + Number(/\d+/.exec(file)[0]));

// Jest as the parts start it: `suite` and `related` are what it lists, `codes` its exit codes (list, run).
function fakeJest({ suite = SUITE, related = [], list = 0, run = 0, print = (files) => JSON.stringify(files) } = {}) {
  const ran = [];
  const calls = [];
  const start = (args) => {
    calls.push(args);
    if (args[0] === '--listTests') {
      const files = args.includes('--findRelatedTests') ? related : suite;
      return { status: list, stdout: `a line before\n${print(files)}\n` };
    }
    ran.push(...args.slice(args.indexOf('--runTestsByPath') + 1));
    return { status: run };
  };
  return { start, ran, calls };
}
const go = (part, env, jest) => runPart(part, env, { start: jest.start, size, log: () => {} });

test('the parts of a list are disjoint, complete, about even and the same in any order', () => {
  const files = SUITE.map((file) => ({ file, size: size(file) }));
  for (const n of [1, 2, 3, 9]) {
    const parts = dealOut(files, n);
    assert.equal(parts.length, n);
    assert.deepEqual(parts.flat().sort(), [...SUITE].sort());
    assert.deepEqual(dealOut([...files].reverse(), n), parts);
    const counts = parts.map((part) => part.length);
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 3, `${n}: ${counts}`);
  }
  // Files of the same size are told apart by their name.
  const same = ['b', 'a', 'c'].map((file) => ({ file, size: 1 }));
  assert.deepEqual(dealOut(same, 2), [['a', 'c'], ['b']]);
});

test('a part is <i>/<n>, anything else fails', () => {
  assert.deepEqual(parsePart('2/3'), { i: 2, n: 3 });
  for (const text of [undefined, '', '0/3', '4/3', '1', '1/3/1', 'a/b'])
    assert.throws(() => parsePart(text), /must be/);
});

test('the parts of the whole suite and of a reduced run together run every test of the scope once', () => {
  const related = SUITE.filter((_, k) => k % 3 === 0);
  for (const [env, scope] of [
    [{ MODE: 'full' }, SUITE],
    [{ MODE: 'changed', FILES: 'src/a.ts src/b.ts' }, related],
  ]) {
    const ran = ['1/3', '2/3', '3/3'].flatMap((part) => {
      const jest = fakeJest({ related });
      assert.equal(go(part, env, jest), 0);
      return jest.ran;
    });
    assert.deepEqual(ran.sort(), [...scope].sort());
  }
  const jest = fakeJest({ related });
  go('1/3', { MODE: 'changed', FILES: 'src/a.ts src/b.ts' }, jest);
  assert.deepEqual(jest.calls[1], [
    '--listTests',
    '--json',
    '--findRelatedTests',
    'src/a.ts',
    'src/b.ts',
    '--passWithNoTests',
  ]);
});

test('parts that see another scope still run every test of the smaller one', () => {
  const related = SUITE.slice(0, 10);
  const ran = [
    ['1/3', { MODE: 'full' }],
    ['2/3', { MODE: 'changed', FILES: 'src/a.ts' }],
    ['3/3', { MODE: 'changed', FILES: 'src/a.ts' }],
  ].flatMap(([part, env]) => {
    const jest = fakeJest({ related });
    go(part, env, jest);
    return jest.ran;
  });
  for (const file of related) assert.equal(ran.filter((other) => other === file).length, 1, file);
});

test('a part without a test of the scope passes and starts no test run', () => {
  for (const env of [{ MODE: 'none' }, { MODE: 'changed', FILES: 'src/a.ts' }]) {
    const jest = fakeJest();
    assert.equal(go('1/3', env, jest), 0);
    assert.deepEqual(jest.ran, []);
  }
});

test('a red test, a signal and every doubt about the list fail the part', () => {
  const full = { MODE: 'full' };
  assert.equal(go('1/3', full, fakeJest({ run: 1 })), 1);
  assert.equal(go('1/3', full, fakeJest({ run: null })), 1);
  assert.throws(() => go('1/3', full, fakeJest({ list: 1 })), /could not list/);
  assert.throws(() => go('1/3', full, fakeJest({ print: () => 'none' })), /printed no list/);
  assert.throws(() => go('1/3', full, fakeJest({ suite: [] })), /no test/);
  const changed = { MODE: 'changed', FILES: 'src/a.ts' };
  assert.throws(() => go('1/3', changed, fakeJest({ related: ['/app/src/x1.test.ts'] })), /outside the suite/);
  assert.throws(() => go('1/3', { MODE: 'changed' }, fakeJest()), /without a changed file/);
  assert.throws(() => go('1/3', { MODE: 'other' }, fakeJest()), /Unknown scope mode/);
});

test('a file that waits for real time has its own weight, and Jest starts the heaviest first', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const [password, prf] = Object.keys(SLOW).map((file) => root + file);
  const other = `${root}src/__tests__/passkey-reload-idle.test.ts`;
  assert.equal(weightOf(other), fs.statSync(other).size);
  const heaviest = fs
    .readdirSync(`${root}src/__tests__`)
    .filter((name) => /\.test\.tsx?$/.test(name))
    .map((name) => fs.statSync(`${root}src/__tests__/${name}`).size);
  for (const file of [password, prf]) {
    assert.ok(fs.existsSync(file), file);
    assert.ok(weightOf(file) > Math.max(...heaviest), file);
  }
  for (const order of [
    [other, prf, password],
    [password, prf, other],
  ]) {
    const sorted = new SlowestFirst().sort(order.map((path) => ({ path })));
    assert.deepEqual(
      sorted.map(({ path }) => path),
      [password, prf, other],
    );
  }
  // Files of the same weight are told apart by their name, in either order.
  for (const order of [
    [password, prf],
    [prf, password],
  ]) {
    const sorted = new SlowestFirst().sort(order.map((path) => ({ path })));
    assert.deepEqual(
      sorted.map(({ path }) => path),
      [password, prf],
    );
  }
  // Among all files of that folder the parts deal the two out to different runners.
  const files = fs
    .readdirSync(`${root}src/__tests__`)
    .filter((name) => /\.test\.tsx?$/.test(name))
    .map((name) => `${root}src/__tests__/${name}`)
    .map((file) => ({ file, size: weightOf(file) }));
  const partOf = (file) => dealOut(files, 3).findIndex((part) => part.includes(file));
  assert.notEqual(partOf(password), partOf(prf));
});

// The command line as PR CI calls it, with a stand-in for npm that lists the files of a folder of its own, records its
// arguments and ends with RUN_EXIT. The environment is handed on, so the coverage of this run counts the child as well.
test('the command line starts Jest through npm and ends with its exit code', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jest-part-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const files = ['a.test.ts', 'b.test.ts'].map((name) => path.join(dir, name));
  for (const file of files) fs.writeFileSync(file, 'x');
  fs.writeFileSync(path.join(dir, 'list.json'), JSON.stringify(files));
  const npm = [
    '#!/bin/sh',
    `echo "$*" >> '${dir}/calls'`,
    `case "$*" in *--listTests*) echo 'a line before'; cat '${dir}/list.json'; echo; exit 0 ;; esac`,
    'exit "$RUN_EXIT"',
  ];
  fs.writeFileSync(path.join(dir, 'npm'), `${npm.join('\n')}\n`, { mode: 0o755 });
  const call = (part, env) => {
    fs.rmSync(path.join(dir, 'calls'), { force: true });
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('./jest-part.mjs', import.meta.url)), part], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}`, FILES: '', ...env },
    });
    const calls = fs.existsSync(path.join(dir, 'calls')) ? fs.readFileSync(path.join(dir, 'calls'), 'utf8') : '';
    return { status: result.status, stdout: result.stdout, calls: calls.split('\n').filter(Boolean) };
  };
  for (const code of [0, 1, 7]) {
    const { status, calls } = call('1/1', { MODE: 'full', RUN_EXIT: String(code) });
    assert.equal(status, code);
    assert.deepEqual(calls, [
      'test --silent -- --listTests --json',
      `test --silent -- --maxWorkers=100% --testSequencer=./scripts/jest/slowest-first.js --runTestsByPath ${files.join(' ')}`,
    ]);
  }
  const wrong = call('4/3', { MODE: 'full', RUN_EXIT: '0' });
  assert.equal(wrong.status, 1);
  assert.match(wrong.stdout, /^::error::The part must be /);
  assert.deepEqual(wrong.calls, []);
});

test('PR CI runs every part, and Build and test needs each of them and the type check', () => {
  const { jobs } = parse(fs.readFileSync(new URL('../../.github/workflows/pr.yml', import.meta.url), 'utf8'));
  const parts = Object.entries(jobs).flatMap(([id, job]) =>
    (job.steps ?? [])
      .map((step) => /^node scripts\/checks\/jest-part\.mjs (\S+)$/.exec(String(step.run).trim())?.[1])
      .filter(Boolean)
      .map((part) => ({ id, name: job.name, ...parsePart(part) })),
  );
  const { n } = parts[0];
  assert.deepEqual(
    parts.map(({ i }) => i),
    Array.from({ length: n }, (_, k) => k + 1),
  );
  for (const { name, i } of parts) assert.equal(name, `Unit tests, part ${i} of ${n}`);
  assert.deepEqual(jobs.build.needs, ['types', ...parts.map(({ id }) => id)]);
  // The parts differ in nothing but their number.
  const text = ({ id, i }) =>
    JSON.stringify(jobs[id]).replaceAll(id, 'id').replaceAll(`part ${i} of`, 'part of').replaceAll(`${i}/${n}`, 'i/n');
  for (const part of parts) assert.equal(text(part), text(parts[0]), part.id);
});
