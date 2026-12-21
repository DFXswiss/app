// up.sh starts many services with `compose up --no-deps`, which skips their depends_on: a dependency that no earlier
// step starts never runs. front-api-locstg came up that way without wallet-api-locstg and answered 503 to every wallet
// route (run 50653127556 of full-stack-e2e.yml, Shard 23, passkey-transaction-confirmation.spec.ts 'feature off').
// These tests read up.sh in order and compose.yml's depends_on: every dependency of a --no-deps start that the same
// call does not start must be started by an earlier `compose up` (named, or as a dependency of a start with
// dependencies) and, when it has a healthcheck, waited healthy by an earlier wait_for_healthy.
// The step "Check the front-api switch set of the full-stack harness" of .github/workflows/pr.yml runs them: its file
// e2e-stack-front-api-feature-env.test.mjs imports this one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const read = (file) => fs.readFileSync(new URL(file, root), 'utf8');
const UP = read('e2e-stack/scripts/up.sh');
const COMPOSE = read('e2e-stack/compose.yml');

// compose.yml's services with their depends_on (list or map form) and whether they declare a healthcheck.
function composeServices(text) {
  const services = new Map();
  let current;
  let inDepends = false;
  for (const line of text.split('\n')) {
    const service = /^ {2}([a-z0-9-]+):\s*$/.exec(line);
    if (service) {
      current = { depends: [], healthcheck: false };
      services.set(service[1], current);
      inDepends = false;
      continue;
    }
    if (/^\S/.test(line)) current = undefined;
    if (!current) continue;
    if (/^ {4}\S/.test(line)) {
      inDepends = /^ {4}depends_on:\s*$/.test(line);
      if (/^ {4}healthcheck:/.test(line)) current.healthcheck = true;
      continue;
    }
    const dependency = inDepends && /^ {6}(?:- )?([a-z0-9-]+):?\s*$/.exec(line);
    if (dependency) current.depends.push(dependency[1]);
  }
  return services;
}

// Walks up.sh in order and returns every dependency of a --no-deps start that was not started, or not waited healthy,
// before it.
function noDepsGaps(script, services) {
  const arrays = new Map();
  const started = new Set();
  const healthy = new Set();
  const gaps = [];
  let loop = [];
  const expand = (words) =>
    words.flatMap((word) => {
      const array = /^"?\$\{([a-z_]+)\[[@*]\]\}"?$/.exec(word);
      return array ? (arrays.get(array[1]) ?? []) : [word];
    });
  const withDependencies = (name, into = new Set()) => {
    if (into.has(name)) return into;
    into.add(name);
    for (const dependency of services.get(name)?.depends ?? []) withDependencies(dependency, into);
    return into;
  };
  for (const line of script.replace(/\\\n\s*/g, ' ').split('\n')) {
    const array = /^\s*([a-z_]+)=\(([^)]*)\)\s*$/.exec(line);
    if (array) arrays.set(array[1], array[2].trim().split(/\s+/));
    const forLoop = /^\s*for service in (.+); do\s*$/.exec(line);
    if (forLoop) loop = expand(forLoop[1].trim().split(/\s+/));
    const wait = /\bwait_for_healthy\s+(\S+)/.exec(line);
    if (wait) for (const name of wait[1] === '"$service"' ? loop : [wait[1]]) healthy.add(name);
    const up = /\bcompose up\s+(.*?)(?:;\s*then)?\s*$/.exec(line);
    if (!up) continue;
    const words = expand(up[1].split(/\s+/));
    const names = words.filter((word) => !word.startsWith('-'));
    if (!words.includes('--no-deps')) {
      for (const name of names) withDependencies(name, started);
      continue;
    }
    for (const name of names) {
      for (const dependency of services.get(name)?.depends ?? []) {
        if (names.includes(dependency)) continue;
        if (!started.has(dependency)) gaps.push(`${name} needs ${dependency}, which no earlier step starts`);
        else if (services.get(dependency)?.healthcheck && !healthy.has(dependency))
          gaps.push(`${name} needs ${dependency}, which no earlier step waits healthy`);
      }
    }
    for (const name of names) started.add(name);
  }
  return gaps;
}

const services = composeServices(COMPOSE);

test('compose.yml: the isolated loc front-api processes depend on their wallet-api, which has a healthcheck', () => {
  assert.ok(services.get('front-api-locstg').depends.includes('wallet-link-locstg'));
  assert.ok(services.get('wallet-link-locstg').depends.includes('wallet-api-locstg'));
  assert.ok(services.get('front-api-locdev').depends.includes('wallet-link-locdev'));
  assert.ok(services.get('wallet-link-locdev').depends.includes('wallet-api-locdev'));
  for (const name of ['wallet-api-locdev', 'wallet-api-locstg']) assert.ok(services.get(name).healthcheck, name);
});

test('up.sh starts and waits healthy every dependency of a --no-deps start before it', () => {
  assert.deepEqual(noDepsGaps(UP, services), []);
});

test('up.sh waits wallet-api-locdev and wallet-api-locstg healthy before it starts the loc front-api processes', () => {
  const lines = UP.replace(/\\\n\s*/g, ' ').split('\n');
  const frontApis = lines.findIndex((line) => /\bcompose up\b.*--no-deps.*\bfront-api-locstg\b/.test(line));
  assert.ok(frontApis > 0);
  for (const name of ['wallet-api-locdev', 'wallet-api-locstg']) {
    const wait = lines.findIndex(
      (line, index) =>
        index < frontApis && (/^\s*for service in (.*); do\s*$/.exec(line)?.[1].split(/\s+/) ?? []).includes(name),
    );
    assert.ok(wait >= 0, `${name} is waited healthy before the loc front-api processes start`);
    assert.match(lines[wait + 1], /wait_for_healthy "\$service"/);
  }
});

test('the check finds a --no-deps start whose dependency no earlier step starts or waits healthy', () => {
  const stand = composeServices(
    ['services:', '  a:', '    healthcheck:', '      test: x', '  b:', '    depends_on:', '      - a', ''].join('\n'),
  );
  assert.deepEqual(noDepsGaps('compose up -d --no-deps b\n', stand), ['b needs a, which no earlier step starts']);
  assert.deepEqual(noDepsGaps('compose up -d a\ncompose up -d --no-deps b\n', stand), [
    'b needs a, which no earlier step waits healthy',
  ]);
  assert.deepEqual(noDepsGaps('compose up -d a\nwait_for_healthy a 10\ncompose up -d --no-deps b\n', stand), []);
});
