// The full-stack harness starts front-api with the FEATURE_ENV its image knows (e2e-stack/scripts/front-api-feature-env.sh):
// `test` when the image ships config/features/test.json, `loc` for a front-api from before that set existed. Release
// #2236 (run 50311770200) failed its stack start because front-api `staging` refused `test` at boot.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
// The app builds of the same harness (as many at once as fit into the memory), run by the same step of .github/workflows/pr.yml.
import './e2e-stack-app-builds.test.mjs';
// The CPU feature the tests image of the same harness hides from its browser, run by the same step.
import './e2e-stack-hide-sme.test.mjs';
// The --no-deps starts of the same harness (every dependency started and healthy before), run by the same step.
import './e2e-stack-no-deps-starts.test.mjs';
// The price mock of the same harness (images/price-mock/server.mjs), asked as the sync service asks it, run by the same step.
import './e2e-stack-price-mock.test.mjs';
// The build of the same harness with one switch off (images/frontend-pages/switch-off.mjs), run by the same step.
import './e2e-stack-switch-off.test.mjs';
// The report of the switches and the skipped cases of a whole run of the same harness, run by the same step.
import './e2e-stack-switch-report.test.mjs';
// The switch set of a run of the same harness, refused where it cannot be built, run by the same step.
import './e2e-stack-switch-set.test.mjs';

const root = new URL('../../', import.meta.url);
const read = (file) => fs.readFileSync(new URL(file, root), 'utf8');
const SCRIPT = new URL('e2e-stack/scripts/front-api-feature-env.sh', root).pathname;

// A stand-in `docker` that records its arguments and plays the probe's answer: it runs the probe's shell command in a
// fake image root holding the given config/features files, so the script's real `ls` and end marker run.
const FAKE_DOCKER = [
  '#!/bin/bash',
  'printf "%s\\n" "$@" > "$FAKE_DIR/args"',
  'if [ -n "${FAKE_DOCKER_FAIL:-}" ]; then echo "Unable to find image" >&2; exit 125; fi',
  'cd "$FAKE_DIR/image" && sh -c "${@: -1}"',
  '',
].join('\n');

// files: the names under config/features of the fake image, or null for an image without that directory. docker: the
// text of the stand-in docker. Returns the exit status, both outputs and the arguments docker got ('' when not called).
function probe(args, { files = null, docker = FAKE_DOCKER, env = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'front-api-feature-env-'));
  try {
    fs.mkdirSync(path.join(dir, 'bin'));
    fs.mkdirSync(path.join(dir, 'image'));
    fs.writeFileSync(path.join(dir, 'bin', 'docker'), docker, { mode: 0o755 });
    if (files !== null) {
      fs.mkdirSync(path.join(dir, 'image', 'config', 'features'), { recursive: true });
      for (const file of files) fs.writeFileSync(path.join(dir, 'image', 'config', 'features', file), '{}\n');
    }
    let status = 0;
    let stdout = '';
    let stderr = '';
    try {
      stdout = execFileSync('bash', [SCRIPT, ...args], {
        env: { PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`, HOME: dir, FAKE_DIR: dir, ...env },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      ({ status, stdout, stderr } = error);
    }
    const argsFile = path.join(dir, 'args');
    const dockerArgs = fs.existsSync(argsFile) ? fs.readFileSync(argsFile, 'utf8') : '';
    return { status, stdout, stderr, dockerArgs };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('selects test for a front-api that ships its test switch set (its develop)', () => {
  const result = probe(['dfx-front-api:e2e'], { files: ['dev.json', 'loc.json', 'prd.json', 'stg.json', 'test.json'] });

  assert.equal(result.status, 0);
  assert.equal(result.stdout, 'test\n');
});

test('selects loc for a front-api from before the test switch set (its staging and main in release #2236)', () => {
  const result = probe(['dfx-front-api:e2e'], { files: ['dev.json', 'loc.json', 'prd.json', 'stg.json'] });

  assert.equal(result.status, 0);
  assert.equal(result.stdout, 'loc\n');
});

test('probes the named image itself, in a throwaway container', () => {
  const result = probe(['dfx-front-api:custom'], { files: ['loc.json', 'test.json'] });

  const args = result.dockerArgs.split('\n');
  assert.deepEqual(args.slice(0, 6), ['run', '--rm', '--entrypoint', 'sh', 'dfx-front-api:custom', '-c']);
});

for (const [name, files] of [
  ['no config/features directory', null],
  ['neither test.json nor loc.json', ['dev.json', 'prd.json', 'stg.json']],
]) {
  test(`stops for an image with ${name} and never names a deployment environment`, () => {
    const result = probe(['dfx-front-api:e2e'], { files });

    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /ships neither config\/features\/test\.json nor config\/features\/loc\.json/);
  });
}

test('stops when Docker cannot run the image', () => {
  const result = probe(['dfx-front-api:missing'], { env: { FAKE_DOCKER_FAIL: '1' } });

  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /front-api image 'dfx-front-api:missing' could not be probed/);
  assert.match(result.stderr, /Unable to find image/);
});

test('stops when the probe answers without its end marker', () => {
  const result = probe(['dfx-front-api:e2e'], { docker: '#!/bin/bash\necho test.json\n' });

  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /answered the probe of config\/features unexpectedly/);
});

test('refuses a call without an image and runs no container', () => {
  const result = probe([]);

  assert.equal(result.status, 2);
  assert.match(result.stderr, /usage: front-api-feature-env\.sh <front-api image>/);
  assert.equal(result.dockerArgs, '');
});

test('every front-api service starts with the selected FEATURE_ENV, not a fixed value', () => {
  const compose = read('e2e-stack/compose.yml');
  const featureEnvs = (compose.match(/^\s+FEATURE_ENV: .*$/gm) ?? []).map((line) => line.trim());

  // front-api and front-api-stg set it; front-api-dev takes front-api-stg's environment through its YAML anchor.
  assert.deepEqual(featureEnvs, [
    'FEATURE_ENV: ${E2E_FRONT_API_FEATURE_ENV:-test}',
    'FEATURE_ENV: ${E2E_FRONT_API_FEATURE_ENV:-test}',
  ]);
  assert.match(compose, /\n {2}front-api-stg:\n(?:.*\n){0,4} {4}environment: &front-api-hosted-env\n/);
  assert.match(compose, /\n {2}front-api-dev:\n(?:.*\n){0,4} {4}environment:\n {6}<<: \*front-api-hosted-env\n/);
});

// The other start-up configuration of the harness that follows a switch of a service it runs (in this file because the
// workflow runs it as the check of the harness's start configuration): wallet-api switched Spark and the Lightning
// address on in DEV (DFXswiss/wallet-api#216), and run 50381241895 stopped in every shard at wallet-sync-dev with
// `SPARK_BREEZ_API_KEY is required`. Deployed DEV, STG and PRD run Spark on mainnet with the Breez SDK wherever their
// environment switches Spark on (today DEV only); this isolated harness runs the sync
// service of its DEV pair on wallet-api's Spark simulator, which exists for isolated automated tests only.
function serviceBlock(compose, name) {
  const start = compose.indexOf(`\n  ${name}:\n`);
  assert.ok(start > -1, `compose.yml has the service ${name}`);
  const rest = compose.slice(start + 1);
  const end = rest.slice(1).search(/\n {2}\S/);
  return end === -1 ? rest : rest.slice(0, end + 1);
}

const PRIVATE_IPV4 =
  /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})$/;

test('wallet-sync-dev runs the test-only simulator entrypoint with its own storage and no Breez key', () => {
  const compose = read('e2e-stack/compose.yml');
  const block = serviceBlock(compose, 'wallet-sync-dev');

  // loc with DEV's test profile (DFXswiss/wallet-api#232): no hosted environment answers regtest.
  assert.match(block, /\n {6}ENVIRONMENT: loc\n {6}WALLET_LOC_PROFILE: dev\n/);
  assert.match(block, /\n {4}command: \["sync-hermetic"\]\n/, 'the test-only entrypoint, never the deployed `sync`');
  // The backend is the entrypoint's, not a variable: no service of the harness chooses one.
  assert.doesNotMatch(compose, /^\s*(-\s*)?SPARK_BACKEND\s*[:=]/m, 'compose.yml sets no SPARK_BACKEND');
  const storage = block.match(/\n {6}SPARK_STORAGE: (\S+)\n/)?.[1];
  assert.ok(storage, 'wallet-sync-dev sets SPARK_STORAGE');
  assert.doesNotMatch(storage, /^postgres/, 'the ledger is not the database of wallet-api or of the sync service');
  // No Breez key anywhere in the harness: the harness is isolated and holds no secret, and a key would reach mainnet Spark.
  const breezKey = /^\s*(-\s*)?SPARK_BREEZ_API_KEY\s*[:=]/m;
  assert.equal(breezKey.test(compose), false, 'compose.yml sets no SPARK_BREEZ_API_KEY');
  for (const file of fs.readdirSync(new URL('e2e-stack/env/', root))) {
    assert.equal(breezKey.test(read(`e2e-stack/env/${file}`)), false, `env/${file} sets no SPARK_BREEZ_API_KEY`);
  }
});

test("the Lightning address domain of wallet-sync-dev is the DEV build's, pinned in its container to a private address", () => {
  const block = serviceBlock(read('e2e-stack/compose.yml'), 'wallet-sync-dev');
  const domain = block.match(/\n {6}SPARK_LIGHTNING_ADDRESS_DOMAIN: (\S+)\n/)?.[1];
  const address = block.match(/\n {6}SPARK_LNURL_SERVER_ADDRESS: (\S+)\n/)?.[1];

  assert.ok(domain && address, 'wallet-sync-dev sets the domain and the LNURL server address');
  // LIGHTNING_ADDRESS_DOMAINS.dev of @dfx.swiss/wallet: the domain the DEV build accepts as the device's own address.
  assert.equal(domain, 'dev.dfx.swiss', "the DEV build's Lightning address domain");
  assert.match(address, PRIVATE_IPV4);
  assert.ok(
    block.includes(`\n    extra_hosts:\n      - "${domain}:${address}"\n`),
    'the host entry maps the domain there',
  );
});

test('only wallet-sync-dev configures Spark: the STG and loc sync services run with Spark off', () => {
  const compose = read('e2e-stack/compose.yml');

  for (const name of ['wallet-sync', 'wallet-sync-stg']) {
    assert.doesNotMatch(serviceBlock(compose, name), /SPARK_/, `${name} sets no Spark variable`);
  }
  // Only wallet-sync-dev starts the simulator entrypoint; every other sync service keeps the deployed command.
  assert.deepEqual(compose.match(/^\s+command: \["sync-hermetic"\]$/gm)?.length, 1);
});

// Owner decision of 2026-12-20, no hosted Regtest: wallet-api refuses BitcoinRegtest in dev, stg and prd
// (DFXswiss/wallet-api#232), so every wallet-api and sync process of the harness runs ENVIRONMENT=loc; the hosted pairs
// and the isolated loc builds take the relying parties and switches of STG or DEV through the loc-only test profile.
test('every wallet-api process of the harness runs loc; the STG and DEV ones with that profile', () => {
  const compose = read('e2e-stack/compose.yml');
  assert.doesNotMatch(compose, /^\s+ENVIRONMENT: (dev|stg|prd)$/m, 'no hosted ENVIRONMENT in the harness');
  const profiles = {
    'wallet-api-stg': 'stg',
    'wallet-sync-stg': 'stg',
    'wallet-api-locstg': 'stg',
    'wallet-api-dev': 'dev',
    'wallet-api-dev-unlinked': 'dev',
    'wallet-api-dev-waystone': 'dev',
    'wallet-api-locdev': 'dev',
    'wallet-api-locdev-unlinked': 'dev',
    'wallet-sync-dev': 'dev',
  };
  for (const [name, profile] of Object.entries(profiles)) {
    const block = serviceBlock(compose, name);
    assert.match(block, /\n {6}ENVIRONMENT: loc\n/, `${name} runs loc`);
    assert.match(block, new RegExp(`\\n {6}WALLET_LOC_PROFILE: ${profile}\\n`), `${name} takes the ${profile} profile`);
  }
  // The pair of the loc app takes a profile from scripts/up.sh alone: none with the switch set test, stg with prd.
  for (const name of ['wallet-api', 'wallet-sync']) {
    assert.deepEqual(
      serviceBlock(compose, name).match(/WALLET_LOC_PROFILE:.*/g),
      ['WALLET_LOC_PROFILE: ${E2E_WALLET_API_LOC_PROFILE:-}'],
      `${name} is the plain loc pair unless the switch set prd names a profile`,
    );
  }
  const up = read('e2e-stack/scripts/up.sh');
  assert.match(up, /\n {2}test\)\n {4}E2E_WALLET_API_LOC_PROFILE=\n/, 'the switch set test runs the plain loc pair');
  assert.match(up, /\n {2}prd\)\n {4}E2E_WALLET_API_LOC_PROFILE=stg\n/, "the switch set prd gives it STG's profile");
});

test('the wallet-api image of the harness is built with the test-only target e2e', () => {
  const up = read('e2e-stack/scripts/up.sh');
  const builds = up.match(/^\s*docker build .*"dfx-wallet-api:\$\{E2E_PROJECT\}".*$/gm) ?? [];
  assert.equal(builds.length, 1, 'up.sh builds the wallet-api image once');
  assert.match(builds[0], /\s--target e2e\s/);

  // A pre-built image must be the same target: the README says so where it offers E2E_WALLET_API_IMAGE.
  const readme = read('e2e-stack/README.md');
  assert.match(readme, /\| `E2E_WALLET_API_IMAGE` +\|[^\n]*`e2e` target/);
  assert.match(readme, /pre-built `E2E_WALLET_API_IMAGE` must be built with `docker build --target e2e`/);
});

test('up.sh chooses the set from the front-api image once it is known and records it for every compose call', () => {
  const up = read('e2e-stack/scripts/up.sh');
  const imageKnown = up.lastIndexOf('export E2E_FRONT_API_IMAGE=');
  const selected = up.indexOf('scripts/front-api-feature-env.sh" "$E2E_FRONT_API_IMAGE"');
  const exported = up.indexOf('export E2E_FRONT_API_FEATURE_ENV\n');
  const recorded = up.indexOf(
    `printf 'E2E_FRONT_API_FEATURE_ENV=%s\\n' "$E2E_FRONT_API_FEATURE_ENV" >> "$generated_env"`,
  );
  const started = up.indexOf('compose up -d --no-recreate front-api proxy');

  assert.ok(imageKnown > -1, 'up.sh exports the front-api image');
  assert.ok(selected > imageKnown, 'the set is chosen after the image is known');
  assert.ok(exported > selected, 'the chosen set is exported');
  assert.ok(recorded > exported, 'the chosen set is written to .env.generated');
  assert.ok(started > recorded, 'front-api starts after that');
});
