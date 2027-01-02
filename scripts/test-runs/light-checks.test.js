'use strict';

// Run by e2e-stack/specs/test-runs.unit.spec.ts, so by the light checks of every pull request.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { lightChecks, main } = require('./light-checks');
const { ROOT } = require('./list');

// Runs the light checks of a repository whose jobs `lint` and `types` have these steps.
function run(t, steps, typeSteps = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'light-checks-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  fs.mkdirSync(path.join(root, '.github/workflows'), { recursive: true });
  fs.mkdirSync(path.join(root, 'inner'));
  const jobs = { lint: { steps }, types: { steps: typeSteps } };
  fs.writeFileSync(path.join(root, '.github/workflows/pr.yml'), JSON.stringify({ jobs }));
  const lines = [];
  return { root, code: main({ root, log: (line) => lines.push(line) }), lines };
}

test('the light checks are the steps of the jobs lint and types that every run has', () => {
  const names = lightChecks(ROOT).map((step) => step.name);
  assert.equal(names[0], 'Run linter');
  for (const name of ['Check translation catalogs', 'Check route ownership', 'Check the CI start rule']) {
    assert.ok(names.includes(name), name);
  }
  for (const name of [
    'Install packages',
    'Stop unless this run may start',
    'Judge the rows of the touched test runs',
  ]) {
    assert.ok(!names.includes(name), name);
  }
});

test('every check runs as GitHub starts it, also after a red one', (t) => {
  process.env.BASE = 'left over';
  t.after(() => delete process.env.BASE);
  const { root, code, lines } = run(t, [
    { uses: 'actions/checkout@v7' },
    { name: 'Red', run: 'false\ntouch gone' },
    {
      name: 'Inner',
      'working-directory': 'inner',
      env: { BASE: '${{ inputs.base }}', A: 1 },
      run: 'echo "$BASE$A" > out',
    },
    { name: 'Conditional', if: 'x', run: 'touch gone' },
  ]);
  assert.equal(code, 1);
  assert.deepEqual(lines, ['## Red', '## Inner', '2 light checks, 1 red\n- Red']);
  assert.equal(fs.readFileSync(path.join(root, 'inner/out'), 'utf8'), '1\n');
  assert.ok(!fs.existsSync(path.join(root, 'gone')));

  assert.equal(run(t, [{ name: 'Green', run: 'true' }]).code, 0);
  assert.equal(run(t, [{ name: 'Green', run: 'true' }], [{ name: 'Red', run: 'false' }]).code, 1);
  assert.equal(run(t, []).code, 1);
});

test('started as a program it ends with the code of the checks', () => {
  // Without a shell every check is red at once, so none of them really runs here.
  const { status, stdout } = spawnSync(process.execPath, [path.join(__dirname, 'light-checks.js')], {
    encoding: 'utf8',
    env: { PATH: '/nowhere' },
  });
  assert.equal(status, 1);
  const count = lightChecks(ROOT).length;
  assert.ok(stdout.includes(`${count} light checks, ${count} red\n`), stdout);
});
