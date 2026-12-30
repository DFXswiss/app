'use strict';

// Run by e2e-stack/specs/test-runs.unit.spec.ts, so by the light checks of every pull request.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { TESTS, readList, rowsIn } = require('./entries');
const {
  HEADER,
  OLD_HEADER,
  ROOT,
  commandOf,
  formatList,
  heavyParts,
  ignoreState,
  loadDefinition,
  main,
  parseList,
  problemsOf,
} = require('./list');

const RAN = '2026-12-24T08:00:00Z,61.500,4,pass';

function run(args, options) {
  const lines = [];
  return { code: main(args, { ...options, log: (line) => lines.push(line) }), lines };
}

// The list with its entries, in the order of the names.
function listOf(file) {
  const rows = [...rowsIn(TESTS, readList(TESTS, file))]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map((row) => row.flat().join(','));
  return `${[HEADER, ...rows].join('\n')}\n`;
}

// A small repository with one thing of every heavy kind.
function repository(t, runs) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  const places = { 'buy.spec.ts': { ci: true }, 'off.spec.ts': { ci: false }, 'a.unit.spec.ts': { ci: true } };
  const others = { 'route-coverage.spec.ts': { ci: true }, 'response-times.spec.ts': { ci: true } };
  write('e2e-stack/test-environments.json', JSON.stringify({ ...places, ...others }));
  write('e2e/visual/live-backend-specs.json', '[{ "file": "live.spec.ts", "reason": "x" }]');
  write('e2e/home.spec.ts', 'await expect(page).toHaveScreenshot();');
  write('e2e/live.spec.ts', 'await expect(page).toHaveScreenshot();');
  write(
    '.github/workflows/visual.yml',
    'concurrency:\n  group: heavy:visual:x\n    container:\n      image: play@sha256:1\n',
  );
  write('.github/workflows/full-stack-e2e.yml', 'concurrency:\n  group: heavy:full-stack-e2e:x\n');
  write('.github/workflows/image.yml', 'concurrency:\n  group: heavy:image:x\n');
  write('.github/workflows/codeql.yml', 'concurrency:\n  group: heavy:codeql:x\n');
  write('.github/workflows/visual-update.yml', 'concurrency:\n  group: heavy:visual-update:x\n');
  write('.github/workflows/heavy-cancel-codeql.yml', 'concurrency:\n  group: heavy:codeql:x\n');
  const full = "        if: steps.mode.outputs.full == 'true'\n";
  write(
    '.github/workflows/pr.yml',
    `${full}        run: make a\n${full}        env:\n          ID: 1\n        run: make b\n`,
  );
  for (const name of ['buy-info', 'buy', 'sell']) write(`src/__tests__/${name}.test.ts`, '');
  write('src/buy.ts', '');
  const definition = {
    commands: { jest: 'jest {files}', e2e: 'stack {files}', visual: 'docker {image} {files}' },
    topics: { shop: ['shop'] },
    runs,
  };
  write('scripts/test-runs/runs.json', JSON.stringify(definition));
  fs.mkdirSync(path.join(root, 'docs'));
  return { root, file: path.join(root, 'docs/test-results.csv') };
}

const RUNS = [
  { name: 'visual/home', files: ['home.spec.ts'] },
  { name: 'e2e/buy', topics: ['shop', 'trade'], files: ['buy.spec.ts'] },
  { name: 'image', workflow: '.github/workflows/image.yml', command: 'start image' },
  { name: 'a', command: 'make a' },
  { name: 'b', command: 'make b' },
  { name: 'light', command: 'node scripts/test-runs/light-checks.js' },
  { name: 'jest/trade', tests: ['buy', 'sell'] },
  { name: 'jest/buy info', tests: ['buy-'] },
];
// The run of the setup of the stack the e2e runs of a call share: heavy in every repository.
const SETUP = { name: 'e2e/stack setup', command: 'node scripts/test-runs/start.js "e2e/stack setup"' };
RUNS.push(SETUP);

test('the list of the repository has one row for every heavy run of the code', () => {
  assert.match(run(['--check']).lines[0], new RegExp(`^${loadDefinition(ROOT).runs.length} runs, \\d+ ignored$`));
  assert.equal(run(['--check']).code, 0);
});

test('started as a program it ends with the code of the check', () => {
  const start = (...args) => spawnSync(process.execPath, [path.join(__dirname, 'list.js'), ...args]).status;
  assert.equal(start('--check'), 0);
  assert.equal(start('--all'), 2);
});

test('every kind of heavy part is found in the repository', () => {
  const parts = heavyParts(ROOT);
  for (const part of [
    'e2e-stack/specs/buy.spec.ts',
    'e2e-stack/specs/shared/login.spec.ts',
    'e2e/passkey-wallet.spec.ts',
    '.github/workflows/handbook-check.yaml',
    'src/__tests__/passkey-desk.test.tsx',
    'src/util/__tests__/country.util.test.ts',
    'bash scripts/deploy-prd-by-hand.test.sh',
    'node --test scripts/checks/release-gate.test.mjs',
    'npm run build:dev',
    'npm run widget:dev',
    'node scripts/test-runs/light-checks.js',
    'node scripts/test-runs/start.js "e2e/stack setup"',
  ]) {
    assert.ok(parts.includes(part), part);
  }
  // Every step of the full run is one of them, also one with another layout.
  const prCi = fs.readFileSync(path.join(ROOT, '.github/workflows/pr.yml'), 'utf8');
  const steps = prCi.match(/if: steps\.mode\.outputs\.full == 'true'/g).length;
  // The light checks and the setup of the stack are two parts more.
  assert.equal(parts.filter((part) => !/^(e2e|src|\.github)/.test(part)).length, steps + 2);
  // The update of the baselines tests nothing, and the other two end green whatever they find.
  for (const file of ['visual-update.yml', 'codeql.yml', 'pr-review-bot.yml']) {
    assert.ok(fs.existsSync(path.join(ROOT, '.github/workflows', file)), file);
    assert.ok(!parts.includes(`.github/workflows/${file}`), file);
  }
});

test('no run needs GitHub, so the nightly measuring run can start each in a VM', () => {
  const { commands, runs } = loadDefinition(ROOT);
  for (const entry of runs) assert.doesNotMatch(commandOf(entry, commands, ROOT), /(^|[\s;&|(])gh\s/, entry.name);
});

test('writes a row for every run, keeps a result and drops the row of a run that is gone', (t) => {
  const { root, file } = repository(t, RUNS);
  assert.equal(run(['--check'], { root }).code, 1);
  assert.deepEqual(run([], { root }), { code: 0, lines: ['9 runs, 0 ignored'] });
  const names = [
    'a',
    'b',
    'e2e/buy',
    'e2e/stack setup',
    'image',
    'jest/buy info',
    'jest/trade',
    'light',
    'visual/home',
  ];
  const rows = names.map((name) => `${name},0,0,0,,`);
  assert.equal(listOf(file), `${[HEADER, ...rows].join('\n')}\n`);
  assert.equal(run(['--check'], { root }).code, 0);

  fs.writeFileSync(file, `${HEADER}\ngone,0,0,0,\nimage,${RAN}\n`);
  assert.match(run(['--check'], { root }).lines[1], /is not current/);
  run([], { root });
  assert.equal(listOf(file), `${[HEADER, ...rows].join('\n')}\n`.replace('image,0,0,0,,', `image,${RAN},`));
});

test('names what no run holds, what a run holds in vain, and what two runs hold', (t) => {
  const { root } = repository(t, [
    ...RUNS.slice(1, 7),
    SETUP,
    { name: 'e2e/again', files: ['buy.spec.ts', 'gone.spec.ts'] },
    { name: 'a', command: 'make a' },
    { name: 'jest/nothing', tests: ['gone-'] },
  ]);
  assert.deepEqual(run([], { root }), {
    code: 1,
    lines: [
      'scripts/test-runs/runs.json and the code differ:',
      '- a: two runs of this name',
      '- e2e-stack/specs/buy.spec.ts: in two runs',
      '- make a: in two runs',
      '- e2e/home.spec.ts: heavy, but in no run',
      '- e2e-stack/specs/gone.spec.ts: in a run, but nothing heavy in the code',
      '- src/gone-*: in a run, but nothing heavy in the code',
    ],
  });
  assert.deepEqual(problemsOf([{ name: 'A,b', command: 'x' }], ['x'], {}), ['A,b: not a name of a run']);
  const runs = [{ name: 'a', topics: ['gone'], command: 'x' }];
  assert.deepEqual(problemsOf(runs, ['x'], { shop: ['shop'] }), [
    'gone: a topic without code',
    'shop: a topic of no run',
  ]);
});

test('prints the command that starts each run alone', (t) => {
  const { root } = repository(t, RUNS);
  assert.deepEqual(run(['--commands'], { root }).lines.slice(0, 3), [
    'visual/home: docker play@sha256:1 e2e/home.spec.ts',
    'e2e/buy: stack specs/buy.spec.ts',
    'image: start image',
  ]);
  assert.deepEqual(run(['--commands'], { root }).lines.slice(6), [
    'jest/trade: jest src/__tests__/buy.test.ts src/__tests__/sell.test.ts',
    'jest/buy info: jest src/__tests__/buy-info.test.ts',
    'e2e/stack setup: node scripts/test-runs/start.js "e2e/stack setup"',
  ]);
  const { commands, runs } = loadDefinition(ROOT);
  for (const entry of runs) assert.doesNotMatch(commandOf(entry, commands, ROOT), /[{}]/, entry.name);
});

test('a Jest test file whose name fits no run is named', (t) => {
  const { root } = repository(t, RUNS.slice(0, 6).concat({ name: 'jest/trade', tests: ['buy'] }, SETUP));
  assert.deepEqual(run(['--check'], { root }).lines.slice(1), ['- src/__tests__/sell.test.ts: heavy, but in no run']);
});

test('refuses a list that is not in its form', () => {
  const parse = (...lines) => parseList([HEADER, ...lines, ''].join('\n'));
  assert.deepEqual(
    [...parse('jest,0,0,0,', `codeql,${RAN}`)],
    [
      ['jest', '0,0,0,,'],
      ['codeql', `${RAN},`],
    ],
  );
  assert.equal(formatList([{ name: 'codeql' }], parse(`codeql,${RAN}`)), `${HEADER}\ncodeql,${RAN},\n`);
  assert.throws(() => parseList('test\n'), /the first line must be/);
  assert.throws(() => parseList(`${HEADER}\njest,0,0,0,`), /must end with a line break/);
  assert.throws(() => parse('jest,0,0,0,', 'jest,0,0,0,'), /two rows for jest/);
  for (const row of ['', 'jest,,,,', 'jest,0,0,0,pass', 'jest,0,1.000,4,pass', `jest,${RAN},,`, `jest,${RAN}ed`]) {
    assert.throws(() => parse(row), /not a row/, row);
  }
});

test('a change is a new entry, --show prints the list with it, and --new gives its row to the file', (t) => {
  const { root, file } = repository(t, RUNS);
  run([], { root });
  const names = RUNS.map(({ name }) => name).filter((name) => name !== 'light');
  const text = `${[HEADER, ...names.map((name) => `${name},0,0,0,,`)].join('\n')}\n`;
  fs.rmSync(path.join(root, 'docs/test-results'), { recursive: true });
  fs.writeFileSync(file, text);
  run([], { root });
  assert.equal(fs.readFileSync(file, 'utf8'), text);
  assert.equal(fs.readdirSync(path.join(root, 'docs/test-results')).length, 1);
  assert.deepEqual(run(['--show'], { root }), { code: 0, lines: [`${text}light,0,0,0,,`] });
  // The new row stands last there, which is no fault of the list.
  assert.equal(run(['--check'], { root }).code, 0);

  assert.equal(run(['--new'], { root }).code, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), `${text}light,0,0,0,,\n`);
});

test('refuses an unknown call', () => {
  for (const args of [['--all'], ['--check', 'x']]) assert.equal(run(args).code, 2);
});

const NOW = Date.parse('2026-12-25T12:00:00Z');
const WRONG = {
  far: 'ignored_until is more than 30 days ahead',
  unreadable: 'ignored_until is no UTC time like 2027-01-10T00:00:00Z',
};

test('a row is ignored until a time at most 30 days ahead', () => {
  for (const [until, state] of [
    ['', ''],
    ['2026-12-25T12:00:01Z', 'ignored'],
    ['2027-01-24T12:00:00Z', 'ignored'],
    ['2027-01-24T12:00:01Z', 'far'],
    ['2026-12-25T12:00:00Z', ''],
    ['2026-12-01T00:00:00Z', ''],
    ['2027-01-10', 'unreadable'],
    ['2027-01-10T00:00:00.000Z', 'unreadable'],
    ['2027-01-10T00:00:00+01:00', 'unreadable'],
    ['2027-02-30T00:00:00Z', 'unreadable'],
    ['soon', 'unreadable'],
  ]) {
    assert.equal(ignoreState(until, NOW), state, until);
  }
});

test('--ignore and --unignore change the last column of one row alone', (t) => {
  const { root, file } = repository(t, RUNS);
  const call = (...args) => run(args, { root, now: NOW });
  fs.writeFileSync(file, `${HEADER}\nimage,${RAN},\n`);
  assert.deepEqual(call('--ignore', 'image', '2027-01-24T12:00:00Z'), {
    code: 0,
    lines: ['9 runs, 1 ignored', '- image: ignored until 2027-01-24T12:00:00Z, pass on 2026-12-24T08:00:00Z'],
  });
  // A run without a row gets one.
  assert.equal(
    call('--ignore', 'a', '2027-01-10T00:00:00Z').lines[1],
    '- a: ignored until 2027-01-10T00:00:00Z, never run',
  );
  const text = listOf(file);
  assert.ok(text.includes(`\nimage,${RAN},2027-01-24T12:00:00Z\n`));
  assert.ok(text.includes('\na,0,0,0,,2027-01-10T00:00:00Z\n'));
  assert.equal(call('--check').code, 0);

  for (const [name, until, reason] of [
    ['a', '2027-01-24T12:00:01Z', WRONG.far],
    ['a', 'soon', WRONG.unreadable],
    ['a', '2026-12-25T12:00:00Z', 'ignored_until is not in the future'],
    ['a', '', 'ignored_until is not in the future'],
    ['gone', '2027-01-10T00:00:00Z', 'no run of this name'],
  ]) {
    assert.deepEqual(call('--ignore', name, until), { code: 2, lines: [`Nothing written: ${name}: ${reason}`] });
  }
  assert.equal(call('--unignore', 'gone').code, 2);
  assert.equal(listOf(file), text);

  assert.deepEqual(call('--unignore', 'image').lines.length, 2);
  assert.ok(listOf(file).includes(`\nimage,${RAN},\n`));
});

test('--check names a wrong time and is red, and takes a list from before the column', (t) => {
  const { root, file } = repository(t, RUNS);
  run([], { root });
  const text = listOf(file);
  const check = (content) => {
    fs.writeFileSync(file, content);
    return run(['--check'], { root, now: NOW });
  };
  for (const [until, reason] of [
    ['2027-01-24T12:00:01Z', WRONG.far],
    ['soon', WRONG.unreadable],
  ]) {
    assert.deepEqual(check(text.replace('\na,0,0,0,,', `$&${until}`)), {
      code: 1,
      lines: ['9 runs, 0 ignored', `- a: ${reason}`],
    });
  }
  assert.equal(run(['--unignore', 'a'], { root, now: NOW }).code, 0);
  assert.equal(listOf(file), text);

  // Every row without the column, with the header of then or of now, and one alone.
  const old = text.replaceAll(',,\n', ',\n');
  for (const content of [old.replace(HEADER, OLD_HEADER), old, text.replace('\na,0,0,0,,', '\na,0,0,0,')]) {
    assert.deepEqual(check(content), { code: 0, lines: ['9 runs, 0 ignored'] });
    run([], { root });
    assert.equal(listOf(file), text);
  }
});
