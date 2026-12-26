'use strict';

// What e2e-stack/scripts/healthy.sh counts as a broken stack: the script runs here with a stand-in for Compose, so no
// container is asked. Run by e2e-stack/specs/test-runs.unit.spec.ts.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { ROOT } = require('./list');

// `containers` are the lines of `compose ps -a` (service|state|health|exit code); null: Compose cannot list them.
function check(t, containers) {
  const stack = fs.mkdtempSync(path.join(os.tmpdir(), 'healthy-'));
  t.after(() => fs.rmSync(stack, { recursive: true }));
  fs.mkdirSync(path.join(stack, 'scripts'));
  fs.copyFileSync(path.join(ROOT, 'e2e-stack/scripts/healthy.sh'), path.join(stack, 'scripts/healthy.sh'));
  const answer = containers === null ? 'return 1' : `printf '%s\\n' ${containers.map((line) => `'${line}'`).join(' ')}`;
  fs.writeFileSync(
    path.join(stack, 'scripts/lib.sh'),
    `log_info() { echo "info: $*"; }
log_warn() { echo "warn: $*"; }
compose() {
  echo "$*" >> "$(dirname "\${BASH_SOURCE[0]}")/../asked"
  ${answer}
}
`,
  );
  const { status, stdout } = spawnSync('bash', [path.join(stack, 'scripts/healthy.sh')], { encoding: 'utf8' });
  const asked = fs.readFileSync(path.join(stack, 'asked'), 'utf8').trim().split('\n');
  return { status, lines: stdout.trim().split('\n'), asked };
}

test('every container of the project is asked for at once, also the services nothing depends on', (t) => {
  const { status, lines, asked } = check(t, [
    'api|running|healthy|0',
    'wallet-api-locdev|running|healthy|0',
    'frontend-locstg|running||0',
  ]);
  assert.deepEqual(asked, ['ps -a --format {{.Service}}|{{.State}}|{{.Health}}|{{.ExitCode}}']);
  assert.equal(status, 0);
  assert.deepEqual(lines, ['info: Every container of the stack is running and not unhealthy (3 containers).']);
});

test('a container still starting or without a healthcheck and the containers of the tests are no break', (t) => {
  const { status, lines } = check(t, [
    'api|running|starting|0',
    'db|running||0',
    'tests|exited||1',
    'tests|running||0',
  ]);
  assert.equal(status, 0);
  assert.deepEqual(lines, ['info: Every container of the stack is running and not unhealthy (2 containers).']);
});

// A service that exited with code 0 shut down: the stack has no one-shot job.
test('a container that stopped, also with code 0, restarts, is unhealthy, dead or never started is a break', (t) => {
  const { status, lines } = check(t, [
    'api|exited||0',
    'api|running|unhealthy|0',
    'wallet-api-dev-waystone|exited||1',
    'front-api-locstg|restarting|healthy|0',
    'db|dead||137',
    'proxy|created||0',
    'frontend|running|healthy|0',
  ]);
  assert.equal(status, 1);
  assert.deepEqual(lines, [
    "warn: Service 'api' is broken (exited none, exit code 0).",
    "warn: Service 'api' is broken (running unhealthy, exit code 0).",
    "warn: Service 'wallet-api-dev-waystone' is broken (exited none, exit code 1).",
    "warn: Service 'front-api-locstg' is broken (restarting healthy, exit code 0).",
    "warn: Service 'db' is broken (dead none, exit code 137).",
    "warn: Service 'proxy' is broken (created none, exit code 0).",
  ]);
});

test('a project without a container of the stack, or one Compose cannot list, is broken', (t) => {
  assert.deepEqual(check(t, ['tests|exited||0']).lines, ['warn: The stack has no container.']);
  assert.equal(check(t, []).status, 1);
  const { status, lines } = check(t, null);
  assert.equal(status, 1);
  assert.deepEqual(lines, ['warn: The containers of the stack cannot be listed.']);
});
