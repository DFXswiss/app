// The full-stack harness (e2e-stack/scripts/up.sh) builds the app images of the hosted relying parties and the isolated
// loc profiles as many at once as fit into the memory of the Docker host, at most two (e2e-stack/scripts/lib.sh,
// build_app_images): one `compose build` call builds every service it names at once, and four app builds at once ran the
// CI runner out of memory (run 50645985752 of the former full-stack-e2e.yml, step "Bring the stack up", exit 137 and 143). These
// tests run the real function with a stand-in `docker` and `compose` and read up.sh and compose.yml, so an app build
// that is not in the list, or too many at once, fails here, not on the runner.
// The step "Check the front-api switch set of the full-stack harness" of .github/workflows/pr.yml runs them: its file
// e2e-stack-front-api-feature-env.test.mjs imports this one.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const read = (file) => fs.readFileSync(new URL(file, root), 'utf8');
const LIB = new URL('e2e-stack/scripts/lib.sh', root).pathname;
const UP = read('e2e-stack/scripts/up.sh');
const COMPOSE = read('e2e-stack/compose.yml');

// The services of compose.yml that build the app from images/frontend/Dockerfile (a whole react-app-rewired build).
function appBuildServices() {
  const services = [];
  let current;
  for (const line of COMPOSE.split('\n')) {
    const service = /^ {2}([a-z0-9-]+):\s*$/.exec(line);
    if (service) current = service[1];
    else if (/^\S/.test(line)) current = undefined;
    if (current && /^\s+dockerfile:\s*e2e-stack\/images\/frontend\/Dockerfile\s*$/.test(line)) services.push(current);
  }
  return services;
}

// What `docker info` prints for a machine of these cores and this memory in GiB.
const host = (cores, gib) => `${cores} ${Math.round(gib * 1024 ** 3)}`;

// Runs build_app_images of lib.sh with a stand-in `docker info` that prints `info`, or fails without it, and a stand-in
// `compose` that records each call and fails the call that names `fail`. Returns the exit status and the recorded
// calls, one array per call. `actions` is the value of GITHUB_ACTIONS; without it the variable is not set, also when the
// tests themselves run on GitHub.
function runBuild({ info = host(16, 32), fail = '', actions } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-app-builds-'));
  const log = path.join(dir, 'calls');
  const script = [
    'source "$LIB"',
    'docker() { [[ -n "$INFO" ]] && echo "$INFO"; }',
    'compose() { printf "%s\\n" "$*" >> "$LOG"; if [[ -n "$FAIL" && " $* " == *" $FAIL "* ]]; then return 1; fi; }',
    'build_app_images',
  ].join('\n');
  let status = 0;
  try {
    execFileSync('bash', ['-c', script], {
      env: {
        PATH: process.env.PATH,
        LIB,
        LOG: log,
        INFO: info,
        FAIL: fail,
        ...(actions && { GITHUB_ACTIONS: actions }),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    ({ status } = error);
  }
  const calls = fs.existsSync(log)
    ? fs
        .readFileSync(log, 'utf8')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => line.split(' '))
    : [];
  fs.rmSync(dir, { recursive: true, force: true });
  return { status, calls };
}

const hosted = appBuildServices().filter((service) => service !== 'frontend');

test('compose.yml has the four app builds of the hosted names and the isolated loc profiles', () => {
  assert.deepEqual([...hosted].sort(), ['frontend-dev', 'frontend-locdev', 'frontend-locstg', 'frontend-stg']);
});

// The memory Docker names is a little less than that of the machine.
for (const { machine, info, atOnce, actions } of [
  // What Docker reports on the CI runner is not known, so the count there must not depend on it.
  { machine: 'the CI runner that reports 16 GiB', info: host(4, 16), atOnce: 2, actions: 'true' },
  { machine: 'the CI runner that reports too little for two', info: host(4, 8), atOnce: 2, actions: 'true' },
  { machine: 'the CI runner whose Docker does not answer', info: '', atOnce: 2, actions: 'true' },
  { machine: 'a machine with GITHUB_ACTIONS=false, too small for two', info: host(4, 8), atOnce: 1, actions: 'false' },
  { machine: 'a machine of 4 cores and 16 GiB', info: host(4, 15.6), atOnce: 2 },
  { machine: 'a machine of 4 cores and 16 GB that reports little', info: host(4, 14.3), atOnce: 2 },
  { machine: 'a machine of 4 cores and 14 GiB, too small for two', info: host(4, 14), atOnce: 1 },
  { machine: 'a test VM of 8 cores and 16 GiB', info: host(8, 15.6), atOnce: 1 },
  { machine: 'a machine of 8 cores and 20 GiB, too small for two', info: host(8, 20), atOnce: 1 },
  { machine: 'a machine of 8 cores and 24 GiB', info: host(8, 23.5), atOnce: 2 },
  { machine: 'a test VM of 16 cores and 32 GiB', info: host(16, 31.3), atOnce: 2 },
  { machine: 'a machine with room for four', info: host(16, 128), atOnce: 2 },
  { machine: 'a machine too small for one', info: host(4, 4), atOnce: 1 },
  { machine: 'a Docker that names no memory', info: '8 0', atOnce: 1 },
  { machine: 'a Docker that does not answer', info: '', atOnce: 1 },
]) {
  test(`build_app_images builds every app image once, ${atOnce} at once, on ${machine}`, () => {
    const { status, calls } = runBuild({ info, actions });
    assert.equal(status, 0);
    assert.deepEqual(
      calls.map(([command, ...services]) => [command, services.length]),
      Array(hosted.length / atOnce).fill(['build', atOnce]),
    );
    assert.deepEqual(calls.flatMap((call) => call.slice(1)).sort(), [...hosted].sort());
  });
}

test('build_app_images stops at the first call that fails and builds no later image', () => {
  const [first] = runBuild().calls;
  const { status, calls } = runBuild({ fail: first[1] });
  assert.equal(status, 1);
  assert.deepEqual(calls, [first]);
});

test('up.sh builds the app images only through build_app_images, never one of them in another compose build', () => {
  assert.match(UP, /^build_app_images$/m);
  const builds = UP.split('\n').filter((line) => /^\s*compose build\b/.test(line));
  assert.ok(builds.length > 0);
  for (const line of builds) {
    assert.deepEqual(
      line.split(/\s+/).filter((word) => hosted.includes(word)),
      [],
      line,
    );
  }
});
