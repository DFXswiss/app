'use strict';

// What e2e-stack/scripts/healthy.sh counts as a broken stack: the script runs here with stand-ins for Compose and
// Docker, so no container is asked. Run by e2e-stack/specs/test-runs.unit.spec.ts.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { ROOT } = require('./list');

// tests depends on api and frontend-widget, api on db, and db on nothing; proxy is no dependency of tests.
const CONFIG = {
  services: {
    tests: { depends_on: { api: {}, 'frontend-widget': {} } },
    api: { depends_on: { db: {} } },
    db: {},
    'frontend-widget': {},
    proxy: { depends_on: { api: {} } },
  },
};

// `states` gives each service with a container the answer of `docker inspect` (status and health).
function check(t, states) {
  const stack = fs.mkdtempSync(path.join(os.tmpdir(), 'healthy-'));
  t.after(() => fs.rmSync(stack, { recursive: true }));
  fs.mkdirSync(path.join(stack, 'scripts'));
  fs.mkdirSync(path.join(stack, 'bin'));
  fs.copyFileSync(path.join(ROOT, 'e2e-stack/scripts/healthy.sh'), path.join(stack, 'scripts/healthy.sh'));
  const containers = Object.keys(states).map((service) => `${service}) echo "id-${service}" ;;`);
  fs.writeFileSync(
    path.join(stack, 'scripts/lib.sh'),
    `log_info() { echo "info: $*"; }
log_warn() { echo "warn: $*"; }
compose() {
  if [ "$1" = config ]; then echo '${JSON.stringify(CONFIG)}'; return; fi
  echo "$3" >> "$(dirname "\${BASH_SOURCE[0]}")/../asked"
  case "$3" in ${containers.join(' ')} esac
}
`,
  );
  // null: docker no longer knows the container.
  const answers = Object.entries(states).map(
    ([service, state]) => `*id-${service}) ${state === null ? 'exit 1' : `echo "${state}"`} ;;`,
  );
  fs.writeFileSync(path.join(stack, 'bin/docker'), `#!/bin/sh\ncase "$*" in ${answers.join(' ')} esac\n`, {
    mode: 0o755,
  });
  const { status, stdout } = spawnSync('bash', [path.join(stack, 'scripts/healthy.sh')], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${path.join(stack, 'bin')}:${process.env.PATH}` },
  });
  const asked = fs.readFileSync(path.join(stack, 'asked'), 'utf8').trim().split('\n');
  return { status, lines: stdout.trim().split('\n'), asked };
}

test('every service the tests depend on, also through another, is asked, and no other', (t) => {
  const { status, lines, asked } = check(t, { api: 'running healthy', db: 'running healthy' });
  assert.deepEqual(asked, ['api', 'db', 'frontend-widget']);
  assert.equal(status, 0);
  assert.deepEqual(lines, ['info: Every service the tests depend on is running and not unhealthy.']);
});

test('a service without a container is no break, nor one without a healthcheck or still starting', (t) => {
  assert.equal(check(t, { api: 'running starting', db: 'running none' }).status, 0);
});

test('a container that stopped, restarts, is unhealthy or is gone breaks the stack, each one named', (t) => {
  const { status, lines } = check(t, {
    api: 'running unhealthy',
    db: 'exited none',
    'frontend-widget': 'restarting healthy',
  });
  assert.equal(status, 1);
  assert.deepEqual(lines, [
    "warn: Service 'api' is broken (running unhealthy).",
    "warn: Service 'db' is broken (exited none).",
    "warn: Service 'frontend-widget' is broken (restarting healthy).",
  ]);
  // A container docker no longer knows.
  assert.deepEqual(check(t, { api: null }), {
    status: 1,
    lines: ["warn: Service 'api' is broken (gone none)."],
    asked: ['api', 'db', 'frontend-widget'],
  });
});
