// The full-stack harness (e2e-stack/scripts/up.sh) builds the app images of the hosted relying parties and the isolated
// loc profiles in batches of at most two (e2e-stack/scripts/lib.sh, build_app_images): one `compose build` call builds
// every service it names at once, and four app builds at once ran the CI runner out of memory (run 50645985752 of
// full-stack-e2e.yml, step "Bring the stack up", exit 137 and 143). These tests run the real function with a stand-in
// `compose` and read up.sh and compose.yml, so a fifth app build or a batch of three fails here, not on the runner.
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
const MAX = 2;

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

// Runs build_app_images of lib.sh with a stand-in `compose` that records each call and fails the call that names
// `fail`; `batches` replaces APP_BUILD_BATCHES. Returns the exit status and the recorded calls, one array per call.
function runBuild({ fail = '', batches } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-app-builds-'));
  const log = path.join(dir, 'calls');
  const script = [
    'source "$LIB"',
    'compose() { printf "%s\\n" "$*" >> "$LOG"; if [[ -n "$FAIL" && " $* " == *" $FAIL "* ]]; then return 1; fi; }',
    ...(batches ? [`APP_BUILD_BATCHES=(${batches.map((batch) => `"${batch}"`).join(' ')})`] : []),
    'build_app_images',
  ].join('\n');
  let status = 0;
  try {
    execFileSync('bash', ['-c', script], {
      env: { PATH: process.env.PATH, LIB, LOG: log, FAIL: fail },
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

test('build_app_images builds every app image once, in batches of at most two, one batch after the other', () => {
  const { status, calls } = runBuild();
  assert.equal(status, 0);
  assert.ok(calls.length >= Math.ceil(hosted.length / MAX));
  for (const call of calls) {
    assert.equal(call[0], 'build');
    assert.ok(call.length - 1 >= 1 && call.length - 1 <= MAX, `one call builds ${call.length - 1}: ${call.join(' ')}`);
  }
  assert.deepEqual(calls.flatMap((call) => call.slice(1)).sort(), [...hosted].sort());
});

test('build_app_images stops at the first batch that fails and builds no later batch', () => {
  const [first] = runBuild().calls;
  const { status, calls } = runBuild({ fail: first[1] });
  assert.equal(status, 1);
  assert.deepEqual(calls, [first]);
});

test('build_app_images refuses a batch of more than two app builds, and an empty one, before building it', () => {
  for (const batches of [['frontend-stg frontend-dev frontend-locdev'], ['']]) {
    const { status, calls } = runBuild({ batches });
    assert.equal(status, 1);
    assert.deepEqual(calls, []);
  }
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
