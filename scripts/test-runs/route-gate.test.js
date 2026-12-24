'use strict';

// Which calls of e2e-stack/scripts/run.sh check the opened routes: the script runs here with a stand-in for the stack,
// so nothing is built and no container starts. Run by e2e-stack/specs/test-runs.unit.spec.ts.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { ROOT } = require('./list');

const GATE = '--project=coverage-gate --no-deps --grep=@coverage-gate --reporter=list --output=/tmp/route-gate';
const LIB = `
STACK_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")/.." && pwd)"
log_info() { :; }
log_warn() { :; }
flock() { :; }
compose() {
  if [ "$1" = config ]; then echo tests; return; fi
  echo "full=\${E2E_FULL_RUN} of=\${E2E_ROUTES_OF:-} \${*:4}" >> "$STACK_DIR/calls"
  return "\${TESTS_CODE:-0}"
}
`;

function runScript(t, args, env = {}) {
  const stack = fs.mkdtempSync(path.join(os.tmpdir(), 'route-gate-'));
  t.after(() => fs.rmSync(stack, { recursive: true }));
  for (const directory of ['scripts', 'specs/shared']) fs.mkdirSync(path.join(stack, directory), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'e2e-stack/scripts/run.sh'), path.join(stack, 'scripts/run.sh'));
  fs.writeFileSync(path.join(stack, 'scripts/lib.sh'), LIB);
  for (const file of ['scripts/up.sh', 'scripts/down.sh', 'specs/buy.spec.ts', 'specs/shared/login.spec.ts']) {
    fs.writeFileSync(path.join(stack, file), '');
  }
  const { status } = spawnSync('bash', [path.join(stack, 'scripts/run.sh'), ...args], {
    env: { ...process.env, ...env },
  });
  return { status, calls: fs.readFileSync(path.join(stack, 'calls'), 'utf8').trimEnd().split('\n') };
}

test('after whole spec files the route gate judges the routes these files claim', (t) => {
  const { status, calls } = runScript(t, ['specs/buy.spec.ts', 'specs/shared/login.spec.ts'], { E2E_ROUTES_OF: 'x' });
  assert.equal(status, 0);
  assert.deepEqual(calls, [
    'full= of= specs/buy.spec.ts specs/shared/login.spec.ts',
    `full= of=buy.spec.ts shared/login.spec.ts ${GATE}`,
  ]);
});

test('red spec files end the run red, without the route gate', (t) => {
  const { status, calls } = runScript(t, ['specs/buy.spec.ts'], { TESTS_CODE: '1' });
  assert.equal(status, 1);
  assert.equal(calls.length, 1);
});

test('any other filter checks no opened route, and a full run checks them itself', (t) => {
  for (const filter of [['specs/buy.spec.ts', '--grep=x'], ['specs/gone.spec.ts'], ['specs/buy'], ['--shard=1/2']]) {
    const { status, calls } = runScript(t, filter);
    assert.equal(status, 0);
    assert.deepEqual(calls, [`full= of= ${filter.join(' ')}`]);
  }
  assert.deepEqual(runScript(t, []).calls, ['full=1 of= ']);
});
