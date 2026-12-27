'use strict';

// Which calls of e2e-stack/scripts/run.sh and e2e-stack/scripts/tests.sh check the opened routes: the scripts run here
// with a stand-in for the stack, so nothing is built and no container starts. Run by
// e2e-stack/specs/test-runs.unit.spec.ts.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { ROOT } = require('./list');

const GATE = '--project=coverage-gate --no-deps --grep=@coverage-gate --reporter=list --output=/tmp/route-gate';
// reset.sh, the first step of every run after up.sh: the volumes of the tests container are emptied, so the route gate
// reads this run alone.
const CLEAR = '--entrypoint sh tests -c find /work/test-results /work/playwright-report -mindepth 1 -delete';
const LIB = `
STACK_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")/.." && pwd)"
log_info() { :; }
log_warn() { :; }
log_error() { echo "$*" >&2; }
flock() { :; }
compose() {
  # The service list: "tests" by default; CONFIG_SERVICES replaces it, CONFIG_AFTER names services written after a
  # pause behind it (as Compose may still write while the reader already has "tests"), CONFIG_CODE is the exit status.
  if [ "$1" = config ]; then
    printf '%s\\n' "\${CONFIG_SERVICES-tests}"
    if [ -n "\${CONFIG_AFTER:-}" ]; then
      sleep 0.3
      local service
      for service in \${CONFIG_AFTER}; do echo "$service"; done
    fi
    return "\${CONFIG_CODE:-0}"
  fi
  # Defaults for both variables: tests.sh runs with set -u, and a call without arguments after "tests" adds no space.
  local line="full=\${E2E_FULL_RUN:-} of=\${E2E_ROUTES_OF:-} \${*:4}"
  echo "\${line% }" >> "$STACK_DIR/calls"
  case "$*" in *' -c find '*) return 0 ;; esac
  return "\${TESTS_CODE:-0}"
}
`;

function runScript(t, args, env = {}, script = 'run.sh') {
  const stack = fs.mkdtempSync(path.join(os.tmpdir(), 'route-gate-'));
  t.after(() => fs.rmSync(stack, { recursive: true }));
  for (const directory of ['scripts', 'specs/shared']) fs.mkdirSync(path.join(stack, directory), { recursive: true });
  for (const file of ['run.sh', 'reset.sh', 'tests.sh']) {
    fs.copyFileSync(path.join(ROOT, 'e2e-stack/scripts', file), path.join(stack, 'scripts', file));
  }
  fs.writeFileSync(path.join(stack, 'scripts/lib.sh'), LIB);
  for (const step of ['up', 'down']) {
    fs.writeFileSync(path.join(stack, `scripts/${step}.sh`), `echo ${step} >> "$(dirname "$0")/../calls"`);
  }
  for (const file of ['specs/buy.spec.ts', 'specs/shared/login.spec.ts']) fs.writeFileSync(path.join(stack, file), '');
  // The two variables the scripts pass on start empty, whatever the calling shell exported.
  const { status, stderr } = spawnSync('bash', [path.join(stack, 'scripts', script), ...args], {
    env: { ...process.env, E2E_FULL_RUN: '', E2E_ROUTES_OF: '', ...env },
    encoding: 'utf8',
  });
  // A script that stops before its first call leaves no log.
  const log = path.join(stack, 'calls');
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trimEnd().split('\n') : [];
  return { status, calls, stderr };
}

test('after whole spec files the route gate judges the routes these files claim', (t) => {
  const { status, calls } = runScript(t, ['specs/buy.spec.ts', 'specs/shared/login.spec.ts'], { E2E_ROUTES_OF: 'x' });
  assert.equal(status, 0);
  assert.deepEqual(calls, [
    'up',
    `full= of=x ${CLEAR}`,
    'full= of= specs/buy.spec.ts specs/shared/login.spec.ts',
    `full= of=buy.spec.ts shared/login.spec.ts ${GATE}`,
    'down',
  ]);
});

test('red spec files end the run red, without the route gate', (t) => {
  const { status, calls } = runScript(t, ['specs/buy.spec.ts'], { TESTS_CODE: '1' });
  assert.equal(status, 1);
  assert.deepEqual(calls, ['up', `full= of= ${CLEAR}`, 'full= of= specs/buy.spec.ts', 'down']);
});

test('any other filter checks no opened route, and a full run checks them itself', (t) => {
  for (const filter of [['specs/buy.spec.ts', '--grep=x'], ['specs/gone.spec.ts'], ['specs/buy'], ['--shard=1/2']]) {
    const { status, calls } = runScript(t, filter);
    assert.equal(status, 0);
    assert.deepEqual(calls, ['up', `full= of= ${CLEAR}`, `full= of= ${filter.join(' ')}`, 'down']);
  }
  assert.deepEqual(runScript(t, []).calls, ['up', `full= of= ${CLEAR}`, 'full=1 of=', 'down']);
});

test('tests.sh alone runs the same tests and route gate on a stack that is up, and neither starts nor ends it', (t) => {
  const { status, calls } = runScript(t, ['specs/buy.spec.ts'], {}, 'tests.sh');
  assert.equal(status, 0);
  assert.deepEqual(calls, ['full= of= specs/buy.spec.ts', `full= of=buy.spec.ts ${GATE}`]);
  const red = runScript(t, ['specs/buy.spec.ts'], { TESTS_CODE: '1' }, 'tests.sh');
  assert.equal(red.status, 1);
});

test('the tests gate of tests.sh refuses a configuration without tests and runs nothing', (t) => {
  const { status, calls, stderr } = runScript(
    t,
    ['specs/buy.spec.ts'],
    { CONFIG_SERVICES: 'api\nfrontend' },
    'tests.sh',
  );
  assert.equal(status, 1);
  assert.deepEqual(calls, []);
  assert.match(stderr, /No 'tests' service in the compose configuration/);
});

test('the tests gate of tests.sh refuses a failing compose config, also when the list names tests', (t) => {
  const { status, calls, stderr } = runScript(t, ['specs/buy.spec.ts'], { CONFIG_CODE: '1' }, 'tests.sh');
  assert.equal(status, 1);
  assert.deepEqual(calls, []);
  assert.match(stderr, /No 'tests' service in the compose configuration/);
});

test('the tests gate of tests.sh passes tests followed by services written after a pause', (t) => {
  // Piped into grep -q, the services after the pause met a closed pipe and pipefail refused the run (#2486).
  const after = Array.from({ length: 45 }, (_, i) => `service-${i}`).join(' ');
  const { status, calls } = runScript(t, ['specs/buy.spec.ts'], { CONFIG_AFTER: after }, 'tests.sh');
  assert.equal(status, 0);
  assert.deepEqual(calls, ['full= of= specs/buy.spec.ts', `full= of=buy.spec.ts ${GATE}`]);
});

test('reset.sh alone empties the result volumes and does nothing else', (t) => {
  const { status, calls } = runScript(t, [], {}, 'reset.sh');
  assert.equal(status, 0);
  assert.deepEqual(calls, [`full= of= ${CLEAR}`]);
});
