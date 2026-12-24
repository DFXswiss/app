'use strict';

// Run by e2e-stack/specs/test-runs.unit.spec.ts, so by the light checks of every pull request.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  HEADER,
  ROOT,
  commandOf,
  formatList,
  heavyParts,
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

// A small repository with one thing of every heavy kind.
function repository(t, runs) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-runs-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  const places = { 'buy.spec.ts': { ci: true }, 'off.spec.ts': { ci: false }, 'a.unit.spec.ts': { ci: true } };
  write('e2e-stack/test-environments.json', JSON.stringify({ ...places, 'route-coverage.spec.ts': { ci: true } }));
  write('e2e/visual/live-backend-specs.json', '[{ "file": "live.spec.ts", "reason": "x" }]');
  write('e2e/home.spec.ts', 'await expect(page).toHaveScreenshot();');
  write('e2e/live.spec.ts', 'await expect(page).toHaveScreenshot();');
  write(
    '.github/workflows/visual.yml',
    'concurrency:\n  group: heavy:visual:x\n    container:\n      image: play@sha256:1\n',
  );
  write('.github/workflows/full-stack-e2e.yml', 'concurrency:\n  group: heavy:full-stack-e2e:x\n');
  write('.github/workflows/codeql.yml', 'concurrency:\n  group: heavy:codeql:x\n');
  write('.github/workflows/heavy-cancel-codeql.yml', 'concurrency:\n  group: heavy:codeql:x\n');
  const full = "        if: steps.mode.outputs.full == 'true'\n";
  write(
    '.github/workflows/pr.yml',
    `${full}        run: make a\n${full}        env:\n          ID: 1\n        run: make b\n            full)\n              npm test\n`,
  );
  const definition = { commands: { e2e: 'stack {files}', visual: 'docker {image} {files}' }, runs };
  write('scripts/test-runs/runs.json', JSON.stringify(definition));
  fs.mkdirSync(path.join(root, 'docs'));
  return { root, file: path.join(root, 'docs/test-results.csv') };
}

const RUNS = [
  { name: 'visual/home', files: ['home.spec.ts'] },
  { name: 'e2e/buy', files: ['buy.spec.ts'] },
  { name: 'codeql', workflow: '.github/workflows/codeql.yml', command: 'start codeql' },
  { name: 'a', command: 'make a' },
  { name: 'b', command: 'make b' },
  { name: 'jest', command: 'npm test' },
];

test('the list of the repository has one row for every heavy run of the code', () => {
  assert.deepEqual(run(['--check']).lines, [`${loadDefinition(ROOT).runs.length} runs`]);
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
    '.github/workflows/codeql.yml',
    '.github/workflows/handbook-check.yaml',
    '.github/workflows/pr-review-bot.yml',
    '.github/workflows/visual-update.yml',
    'CI=true npm test',
    'bash scripts/deploy-prd-by-hand.test.sh',
    'node --test scripts/checks/release-gate.test.mjs',
    'npm run build:dev',
    'npm run widget:dev',
  ]) {
    assert.ok(parts.includes(part), part);
  }
  // Every step of the full run is one of them, also one with another layout.
  const prCi = fs.readFileSync(path.join(ROOT, '.github/workflows/pr.yml'), 'utf8');
  const steps = prCi.match(/if: steps\.mode\.outputs\.full == 'true'/g).length;
  assert.equal(parts.filter((part) => !/^(e2e|\.github)/.test(part)).length, steps + 1);
});

test('the command of a workflow run starts that workflow', () => {
  const { runs } = loadDefinition(ROOT);
  for (const { name, workflow, command } of runs.filter((entry) => entry.workflow)) {
    assert.ok(command.startsWith(`gh workflow run ${path.basename(workflow)} `), name);
  }
});

test('writes a row for every run, keeps a result and drops the row of a run that is gone', (t) => {
  const { root, file } = repository(t, RUNS);
  assert.equal(run(['--check'], { root }).code, 1);
  assert.deepEqual(run([], { root }), { code: 0, lines: ['6 runs'] });
  const rows = ['a,0,0,0,', 'b,0,0,0,', 'codeql,0,0,0,', 'e2e/buy,0,0,0,', 'jest,0,0,0,', 'visual/home,0,0,0,'];
  assert.equal(fs.readFileSync(file, 'utf8'), `${[HEADER, ...rows].join('\n')}\n`);
  assert.equal(run(['--check'], { root }).code, 0);

  fs.writeFileSync(file, `${HEADER}\ngone,0,0,0,\njest,${RAN}\n`);
  assert.match(run(['--check'], { root }).lines[1], /is not current/);
  run([], { root });
  assert.equal(
    fs.readFileSync(file, 'utf8'),
    `${[HEADER, ...rows].join('\n')}\n`.replace('jest,0,0,0,', `jest,${RAN}`),
  );
});

test('names what no run holds, what a run holds in vain, and what two runs hold', (t) => {
  const { root } = repository(t, [
    ...RUNS.slice(1),
    { name: 'e2e/again', files: ['buy.spec.ts', 'gone.spec.ts'] },
    { name: 'jest', command: 'npm test' },
  ]);
  assert.deepEqual(run([], { root }), {
    code: 1,
    lines: [
      'scripts/test-runs/runs.json and the code differ:',
      '- jest: two runs of this name',
      '- e2e-stack/specs/buy.spec.ts: in two runs',
      '- npm test: in two runs',
      '- e2e/home.spec.ts: heavy, but in no run',
      '- e2e-stack/specs/gone.spec.ts: in a run, but nothing heavy in the code',
    ],
  });
  assert.deepEqual(problemsOf([{ name: 'A,b', command: 'x' }], ['x']), ['A,b: not a name of a run']);
});

test('prints the command that starts each run alone', (t) => {
  const { root } = repository(t, RUNS);
  assert.deepEqual(run(['--commands'], { root }).lines.slice(0, 3), [
    'visual/home: docker play@sha256:1 e2e/home.spec.ts',
    'e2e/buy: stack specs/buy.spec.ts',
    'codeql: start codeql',
  ]);
  const { commands, runs } = loadDefinition(ROOT);
  for (const entry of runs) assert.doesNotMatch(commandOf(entry, commands, ROOT), /[{}]/, entry.name);
});

test('refuses a list that is not in its form', () => {
  const parse = (...lines) => parseList([HEADER, ...lines, ''].join('\n'));
  assert.deepEqual(
    [...parse('jest,0,0,0,', `codeql,${RAN}`)],
    [
      ['jest', '0,0,0,'],
      ['codeql', RAN],
    ],
  );
  assert.equal(formatList([{ name: 'codeql' }], parse(`codeql,${RAN}`)), `${HEADER}\ncodeql,${RAN}\n`);
  assert.throws(() => parseList('test\n'), /the first line must be/);
  assert.throws(() => parseList(`${HEADER}\njest,0,0,0,`), /must end with a line break/);
  assert.throws(() => parse('jest,0,0,0,', 'jest,0,0,0,'), /two rows for jest/);
  for (const row of ['', 'jest,,,,', 'jest,0,0,0,pass', 'jest,0,1.000,4,pass', `jest,${RAN},x`, `jest,${RAN}ed`]) {
    assert.throws(() => parse(row), /not a row/, row);
  }
});

test('refuses an unknown call', () => {
  for (const args of [['--all'], ['--check', 'x']]) assert.equal(run(args).code, 2);
});
