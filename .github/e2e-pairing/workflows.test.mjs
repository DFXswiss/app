import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const moduleRoot = new URL('../../', import.meta.url);

function hasRepositoryFiles(directory) {
  return (
    fs.existsSync(path.join(directory, 'CONTRIBUTING.md')) &&
    fs.existsSync(path.join(directory, '.github', 'workflows', 'e2e-paired.yml'))
  );
}

// The coordinator test harness runs this file from a pairing-only staging
// directory. In a normal checkout the module root is already the app root; when
// staged, walk the parent directories and look for the sibling app checkout.
function repositoryRoot() {
  const starts = [fileURLToPath(moduleRoot), process.cwd()];
  for (const start of starts) {
    let directory = path.resolve(start);
    while (true) {
      for (const candidate of [directory, path.join(directory, 'DFXswiss', 'app'), path.join(directory, 'app')]) {
        if (hasRepositoryFiles(candidate)) {
          return pathToFileURL(`${candidate}${path.sep}`);
        }
      }
      const parent = path.dirname(directory);
      if (parent === directory) {
        break;
      }
      directory = parent;
    }
  }
  throw new Error(`app repository root not found from ${starts.join(', ')}`);
}

const root = repositoryRoot();

const RERUN_POLL_TIMEOUT_MINUTES = Number(
  read('.github/e2e-pairing/cli.mjs').match(/const RERUN_POLL_TIMEOUT_MS = (\d+) \* 60_000;/)?.[1],
);

function read(relativePath) {
  return fs.readFileSync(new URL(relativePath, root), 'utf8');
}

function job(workflow, name) {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, `job ${name} is present`);
  const lines = workflow.slice(start + 1).split('\n');
  const next = lines.findIndex((line, index) => index > 0 && /^  [a-z][a-z0-9-]*:$/.test(line));
  return lines.slice(0, next === -1 ? undefined : next).join('\n');
}

function ghApiInvocations(text) {
  const invocations = [];
  let command = '';
  const finish = () => {
    if (/(^|[^\w])gh api(\s|$)/.test(command)) {
      invocations.push(command);
    }
    command = '';
  };
  for (const rawLine of text.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    command = command ? `${command}\n${line}` : line;
    if (!line.endsWith('\\')) {
      finish();
    }
  }
  if (command) {
    finish();
  }
  return invocations;
}

function step(workflow, name) {
  const start = workflow.indexOf(`      - name: ${name}\n`);
  assert.notEqual(start, -1, `step ${name} is present`);
  const lines = workflow.slice(start + 1).split('\n');
  const next = lines.findIndex(
    (line, index) => index > 0 && (/^      - name: /.test(line) || /^  [a-z][a-z0-9-]*:$/.test(line)),
  );
  assert.notEqual(next, -1, `step ${name} has a following step or job`);
  return lines.slice(0, next).join('\n');
}

test('paired resolve receives the action and previous head, and privileged jobs use the environment', () => {
  const workflow = read('.github/workflows/e2e-paired.yml');
  assert.equal(RERUN_POLL_TIMEOUT_MINUTES, 60, 'the rerun poll deadline is 60 minutes');
  const resolveStep = step(workflow, 'Resolve pair and review gates');
  assert.match(resolveStep, /EVENT_ACTION: \$\{\{ steps\.side\.outputs\.action \}\}/);
  assert.match(
    resolveStep,
    /PREVIOUS_SHA: \$\{\{ steps\.side\.outputs\.previous_sha \|\| github\.event\.client_payload\.before \|\| '' \}\}/,
  );
  for (const name of ['resolve', 'publish']) {
    const jobText = job(workflow, name);
    assert.match(jobText, /environment: e2e-pairing/, `${name} uses the environment`);
    assert.equal((jobText.match(/private-key:/g) || []).length, 1, `${name} mints one App token`);
  }
  assert.match(job(workflow, 'resolve'), /private-key: \$\{\{ secrets\.E2E_PAIR_APP_PRIVATE_KEY \}\}/);
  assert.match(job(workflow, 'publish'), /private-key: \$\{\{ secrets\.E2E_PAIR_APP_PRIVATE_KEY \}\}/);
  // resolve waits for local runs on its dispatched path; its pull-request event
  // path (workflow_run, never waiting) has its own 8-minute limit, checked in a
  // separate test.
  const resolveTimeout = job(workflow, 'resolve').match(
    /timeout-minutes: \$\{\{ github\.event_name == 'workflow_run' && 8 \|\| (\d+) \}\}/,
  )?.[1];
  assert.ok(resolveTimeout, 'resolve has a dispatched-path limit');
  for (const name of ['resolve', 'publish', 'reconcile']) {
    const timeout =
      name === 'resolve' ? Number(resolveTimeout) : Number(job(workflow, name).match(/timeout-minutes: (\d+)/)?.[1]);
    assert.ok(
      timeout > 2 * RERUN_POLL_TIMEOUT_MINUTES,
      `${name} timeout (${timeout} minutes) must exceed twice the ${RERUN_POLL_TIMEOUT_MINUTES}-minute rerun poll timeout`,
    );
  }
});

test('pairing unit tests enforce full coverage in PR CI', () => {
  const workflow = read('.github/workflows/pr.yml');
  const runStep = step(workflow, 'Run pairing unit tests');
  assert.match(runStep, /--experimental-test-coverage/);
  assert.match(runStep, /--test-coverage-lines=100/);
  assert.match(runStep, /--test-coverage-branches=100/);
  assert.match(runStep, /--test-coverage-functions=100/);
  assert.match(runStep, /--test-coverage-include='\.github\/e2e-pairing\/\*\.mjs'/);
  assert.match(runStep, /--test-coverage-exclude='\.github\/e2e-pairing\/\*\.test\.mjs'/);
  assert.match(runStep, /"\.github\/e2e-pairing\/\*\.test\.mjs"/);
  const pythonStep = step(workflow, 'Run review-gate unit tests');
  assert.match(pythonStep, /python3 -m coverage run --branch/);
  assert.match(pythonStep, /--include='\.github\/e2e-pairing\/review-gate\.py'/);
  assert.match(pythonStep, /coverage report -m --fail-under=100/);
});

test('node steps in paired and stack workflows set up Node 24 first', () => {
  const paired = read('.github/workflows/e2e-paired.yml');
  const jobs = paired
    .split('\n')
    .map((line) => /^  ([a-z][a-z0-9-]*):$/.exec(line)?.[1])
    .filter(Boolean);
  for (const name of jobs) {
    const jobText = job(paired, name);
    const setup = jobText.indexOf('      - name: Set up Node.js\n');
    const cliRuns = [...jobText.matchAll(/^\s*(?:run:\s*)?node\b[^\n]*cli\.mjs/gm)].map((match) => match.index);
    if (cliRuns.length === 0) {
      continue;
    }
    assert.ok(setup >= 0, `${name} sets up Node.js`);
    assert.ok(setup < cliRuns[0], `${name} sets up Node.js before running the CLI`);
    const setupStep = step(jobText, 'Set up Node.js');
    assert.match(setupStep, /uses: actions\/setup-node@v4/, `${name} uses setup-node v4`);
    assert.match(setupStep, /node-version: '24\.x'/, `${name} uses Node 24.x`);
    assert.doesNotMatch(setupStep, /cache:/, `${name} setup has no cache`);
  }

  const publishJob = job(paired, 'publish');
  const publishSetup = publishJob.indexOf('      - name: Set up Node.js\n');
  const publishStep = publishJob.indexOf('      - name: Publish or supersede\n');
  assert.ok(publishSetup >= 0, 'publish sets up Node.js');
  assert.ok(publishSetup < publishStep, 'publish sets up Node.js before running the CLI');
  const publishSetupStep = step(publishJob, 'Set up Node.js');
  assert.match(publishSetupStep, /uses: actions\/setup-node@v4/);
  assert.match(publishSetupStep, /node-version: '24\.x'/);
  assert.doesNotMatch(publishSetupStep, /cache:/);

  const stack = read('.github/workflows/e2e-stack.yml');
  const stackSetup = stack.indexOf('      - name: Set up Node.js for attestation\n');
  const verify = stack.indexOf('      - name: Verify paired attestation\n');
  assert.ok(stackSetup >= 0, 'stack sets up Node.js for the attestation');
  assert.ok(stackSetup < verify, 'stack sets up Node.js before verifying the attestation');
  const stackSetupStep = step(stack, 'Set up Node.js for attestation');
  assert.match(stackSetupStep, /if: steps\.scope\.outputs\.mode == 'paired-attested'/);
  assert.match(stackSetupStep, /uses: actions\/setup-node@v4/);
  assert.match(stackSetupStep, /node-version: '24\.x'/);
});

test('the resolve job fails closed after an earlier step failed', () => {
  const workflow = read('.github/workflows/e2e-paired.yml');
  const resolve = job(workflow, 'resolve');
  const cleanup = step(workflow, 'Fail closed after an earlier step failed');
  assert.match(
    cleanup,
    /if: failure\(\) && steps\.app-token\.outcome == 'success' && steps\.side\.outputs\.start_pr != '' && steps\.resolve\.outcome != 'failure' && steps\.invalidate\.outcome != 'failure'/,
  );
  assert.match(cleanup, /START_REPO: \$\{\{ steps\.side\.outputs\.start_repo \}\}/);
  assert.match(cleanup, /START_PR: \$\{\{ steps\.side\.outputs\.start_pr \}\}/);
  assert.match(
    cleanup,
    /PREVIOUS_SHA: \$\{\{ steps\.side\.outputs\.previous_sha \|\| github\.event\.client_payload\.before \|\| '' \}\}/,
  );
  assert.match(cleanup, /E2E_PAIR_APP_SLUG: \$\{\{ vars\.E2E_PAIR_APP_SLUG \}\}/);
  assert.match(cleanup, /GH_TOKEN: \$\{\{ steps\.app-token\.outputs\.token \}\}/);
  assert.match(
    cleanup,
    /RUN_URL: \$\{\{ github\.server_url \}\}\/\$\{\{ github\.repository \}\}\/actions\/runs\/\$\{\{ github\.run_id \}\}/,
  );
  assert.match(cleanup, /run: node trusted-e2e-pairing\/\.github\/e2e-pairing\/cli\.mjs fail-closed/);
  assert.match(step(workflow, 'Invalidate stale attestations'), /id: invalidate/);
  assert.match(step(workflow, 'Resolve pair and review gates'), /id: resolve/);
  const cleanupOffset = workflow.indexOf('      - name: Fail closed after an earlier step failed\n');
  const resolveOffset = workflow.indexOf('      - name: Resolve pair and review gates\n');
  assert.ok(cleanupOffset > resolveOffset, 'fail-closed cleanup follows the resolve step');
  assert.ok(resolve.indexOf(cleanup) > 0, 'fail-closed cleanup belongs to the resolve job');
  assert.ok(resolve.trimEnd().endsWith(cleanup.trimEnd()), 'fail-closed cleanup is the last resolve step');
});

test('stack scope only enters paired mode for a develop pull request', () => {
  const workflow = read('.github/workflows/e2e-stack.yml');
  const scope = step(workflow, 'Determine e2e scope');
  const fetchBase = scope.indexOf('repos/DFXswiss/app/pulls/${PR_NUMBER}" --jq \'[.base.ref, .base.sha] | @tsv\'');
  const developGuard = scope.indexOf('if [ "$BASE" = \'develop\' ]; then');
  const readFiles = scope.indexOf('"repos/DFXswiss/app/pulls/${PR_NUMBER}/files?per_page=100"');
  const paired = scope.indexOf('echo "mode=paired-attested" >> "$GITHUB_OUTPUT"');
  assert.ok(fetchBase >= 0, 'missing BASE is fetched from the PR');
  assert.ok(developGuard >= 0, 'base is checked before pairing');
  assert.ok(readFiles > fetchBase, 'the file list is read only after the base is known');
  assert.ok(readFiles > developGuard, 'the file list is read only for develop');
  assert.ok(paired > developGuard, 'paired mode is not selected before the base guard');
  assert.match(scope, /\.status != "removed" and \.status != "unchanged"/);
  assert.match(scope, /changed_files=/);
  assert.doesNotMatch(scope, /\.changed_files \/\/ 0/);
  assert.match(
    scope,
    /\.changed_files \| if type == "number" and \. >= 0 and \. == floor then tostring else "invalid" end/,
  );
  assert.match(scope, /else "invalid" end/);
  assert.match(scope, /if ! \[\[ "\$changed_files" =~ \^\[0-9\]\+\$ \]\]/);
  assert.match(scope, /::error::pull request changed-file count is not a non-negative integer\./);
  assert.match(scope, /file_count >= 3000/);
  assert.match(scope, /file_count < changed_files/);
  assert.match(scope, /refusing to decide paired E2E scope/);
  assert.match(scope, /BASE_SUPPLIED="\$\{BASE:-\}"/);
  assert.match(scope, /\[ "\$resolved_base" != "\$BASE_SUPPLIED" \]/);
  assert.match(scope, /::error::the supplied base does not match the pull request base\./);
  assert.ok(
    scope.indexOf('[ "$resolved_base" != "$BASE_SUPPLIED" ]') > fetchBase,
    'the supplied base is compared with the API-resolved base',
  );
});

test('the local verifier is checked out at the pull request base commit', () => {
  const workflow = read('.github/workflows/e2e-stack.yml');
  const scope = step(workflow, 'Determine e2e scope');
  assert.match(scope, /EVENT_BASE_SHA: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/);
  assert.match(scope, /BASE_SHA="\$\{EVENT_BASE_SHA:-\}"/);
  assert.match(scope, /if \[ -z "\$\{BASE:-\}" \] \|\| \[ -z "\$\{BASE_SHA\}" \]; then/);
  assert.match(scope, /--jq '\[\.base\.ref, \.base\.sha\] \| @tsv'/);
  assert.match(scope, /echo "base_sha=\$BASE_SHA" >> "\$GITHUB_OUTPUT"/);
  assert.match(scope, /EVENT_HEAD_SHA: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/);
  assert.match(scope, /HEAD_SHA="\$\{EVENT_HEAD_SHA:-\}"/);
  assert.match(scope, /gh api "repos\/DFXswiss\/app\/pulls\/\$\{PR_NUMBER\}" --jq '\.head\.sha'/);
  assert.match(scope, /echo "head_sha=\$HEAD_SHA" >> "\$GITHUB_OUTPUT"/);
  const checkout = step(workflow, 'Check out trusted pairing tooling');
  assert.match(checkout, /repository: DFXswiss\/app/);
  assert.match(checkout, /ref: \$\{\{ steps\.scope\.outputs\.base_sha \}\}/);
  assert.doesNotMatch(checkout, /ref: develop/);
  const verify = step(workflow, 'Verify paired attestation');
  assert.match(verify, /APP_SHA: \$\{\{ steps\.scope\.outputs\.head_sha \}\}/);
});

test('the invalidation step receives the pairing App slug', () => {
  const workflow = read('.github/workflows/e2e-paired.yml');
  const invalidate = step(workflow, 'Invalidate stale attestations');
  assert.match(invalidate, /E2E_PAIR_APP_SLUG: \$\{\{ vars\.E2E_PAIR_APP_SLUG \}\}/);
});

test('privileged paired jobs check out the immutable workflow commit', () => {
  const workflow = read('.github/workflows/e2e-paired.yml');
  for (const name of ['resolve', 'publish']) {
    const jobText = job(workflow, name);
    const checkout = step(jobText, 'Check out trusted pairing tooling');
    assert.match(checkout, /ref: \$\{\{ github\.workflow_sha \}\}/, `${name} pins the tooling to the workflow commit`);
    assert.doesNotMatch(checkout, /ref: develop/, `${name} does not follow develop`);
  }
});

test('every paired coordinator checkout opts into fork pull request code', () => {
  const workflow = read('.github/workflows/e2e-paired.yml');
  const uses = workflow.match(/^ +uses: actions\/checkout(?:@\S+)? *$/gm);
  assert.ok(uses, 'the coordinator workflow has checkout steps');
  assert.equal(uses.length, 4, 'the coordinator has exactly four actions/checkout steps');

  const checkouts = [
    [
      'resolve',
      'Check out trusted pairing tooling',
      'Trusted: github.workflow_sha is the develop commit of this workflow definition, never fork code.',
    ],
    [
      'publish',
      'Check out trusted pairing tooling',
      'Trusted: github.workflow_sha is the develop commit of this workflow definition, never fork code.',
    ],
    [
      'reconcile',
      'Check out trusted pairing tooling',
      'Trusted: github.workflow_sha is the develop commit of this workflow definition, never fork code.',
    ],
    [
      'run',
      'Check out app head',
      'Deliberate: the run job executes the reviewed exact head without a write token; it starts only after both review gates pass.',
    ],
  ];
  let seen = 0;
  for (const [jobName, stepName, comment] of checkouts) {
    const checkout = step(job(workflow, jobName), stepName);
    const usesInStep = checkout.match(/uses: actions\/checkout\b/g);
    assert.ok(usesInStep, `${jobName} checks out with actions/checkout`);
    seen += usesInStep.length;
    const withHeader = '\n        with:\n';
    const withAt = checkout.indexOf(withHeader);
    assert.notEqual(withAt, -1, `${jobName} checkout has a with block`);
    const withBlock = checkout.slice(withAt + withHeader.length);
    assert.ok(
      withBlock.includes(`          # ${comment}\n          allow-unsafe-pr-checkout: true\n`),
      `${jobName} sets allow-unsafe-pr-checkout in its with block`,
    );
  }
  assert.equal(seen, 4, 'each actions/checkout step is one of the four opted-in steps');
});

test('the A38 policy excludes every paired coordinator job exactly once', () => {
  const workflowPath = '.github/workflows/e2e-paired.yml';
  const workflow = read(workflowPath);
  const jobsAt = workflow.indexOf('\njobs:\n');
  assert.notEqual(jobsAt, -1, 'the coordinator workflow has a jobs section');
  const jobIds = workflow
    .slice(jobsAt)
    .split('\n')
    .map((line) => /^  ([a-z][a-z0-9-]*):$/.exec(line)?.[1])
    .filter(Boolean);
  assert.deepEqual(jobIds, ['resolve', 'run', 'publish', 'reconcile']);

  const policy = JSON.parse(read('.github/a38.json'));
  assert.ok(Array.isArray(policy.jobs), 'a38.json has a jobs array');
  assert.ok(Array.isArray(policy.exclusions), 'a38.json has an exclusions array');
  for (const id of jobIds) {
    job(workflow, id);
    const matches = policy.exclusions.filter((entry) => entry.workflow === workflowPath && entry.job === id);
    assert.equal(matches.length, 1, `${id} appears exactly once in exclusions`);
    assert.equal(typeof matches[0].reason, 'string', `${id} exclusion has a reason`);
    assert.notEqual(matches[0].reason.trim(), '', `${id} exclusion reason is not empty`);
    assert.equal(
      policy.jobs.filter((entry) => entry.workflow === workflowPath && entry.job === id).length,
      0,
      `${id} is not a measured A38 job`,
    );
  }
  assert.equal(
    policy.exclusions.filter((entry) => entry.workflow === workflowPath).length,
    jobIds.length,
    'a38.json excludes no other coordinator job',
  );
});

test('the backend fetch is isolated, hook-free, key-scoped and moved in safely', () => {
  const workflow = read('.github/workflows/e2e-paired.yml');
  const runJob = job(workflow, 'run');
  const fetchStep = step(runJob, 'Fetch backend pull-request head without a checkout credential');
  assert.match(fetchStep, /backend_dir="\$\(mktemp -d "\$RUNNER_TEMP\/backend\.XXXXXX"\)"/);
  assert.match(fetchStep, /case "\$backend_dir" in\n\s+"\$GITHUB_WORKSPACE"\/\*\)/);
  assert.match(fetchStep, /GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=\/dev\/null/);
  assert.match(fetchStep, /git -c core\.hooksPath=\/dev\/null -c core\.fsmonitor=false/);
  assert.match(fetchStep, /export GIT_SSH_COMMAND="\$git_ssh_command"/);
  assert.match(fetchStep, /run_git init --quiet --template= "\$backend_dir"/);
  assert.match(fetchStep, /\.git\/hooks" -mindepth 1 -maxdepth 1 -print -quit/);
  assert.match(fetchStep, /run_git -C "\$backend_dir" fetch/);
  assert.match(fetchStep, /run_git -C "\$backend_dir" checkout --quiet --detach --no-recurse-submodules FETCH_HEAD/);
  assert.match(fetchStep, /run_git -C "\$backend_dir" rev-parse HEAD/);
  assert.match(fetchStep, /rm -f -- "\$key" "\$known_hosts"/);
  assert.match(fetchStep, /rm -rf -- "\$backend_dir\/\.git"/);
  assert.match(fetchStep, /if \[ -L "\$GITHUB_WORKSPACE\/api-repo" \]; then\n\s+rm -f -- "\$GITHUB_WORKSPACE\/api-repo"/);
  assert.match(fetchStep, /rm -rf -- "\$GITHUB_WORKSPACE\/api-repo"/);
  assert.match(fetchStep, /mv -- "\$backend_dir" "\$GITHUB_WORKSPACE\/api-repo"/);
  assert.doesNotMatch(fetchStep, /git init --quiet api-repo/);
  assert.equal(
    (runJob.match(/secrets\.E2E_API_CHECKOUT_KEY/g) || []).length,
    1,
    'the key is confined to the fetch step',
  );
  assert.doesNotMatch(fetchStep, /api-repo\/\.git/);
});

test('the run job tears the stack down only after Bring stack up ran', () => {
  const runJob = job(read('.github/workflows/e2e-paired.yml'), 'run');
  const guarded =
    "always() && (steps.stack-up.outcome == 'success' || steps.stack-up.outcome == 'failure')";
  const bringUp = step(runJob, 'Bring stack up');
  assert.deepEqual(
    bringUp.split('\n').filter((line) => line.startsWith('        id:')),
    ['        id: stack-up'],
  );
  const tearDown = step(runJob, 'Tear down stack');
  assert.deepEqual(
    tearDown.split('\n').filter((line) => line.startsWith('        if:')),
    [`        if: ${guarded}`],
  );

  const lines = runJob.split('\n');
  const starts = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].startsWith('      - name: ')) {
      starts.push(index);
    }
  }
  const workspaceScriptsUnderAlways = [];
  for (let index = 0; index < starts.length; index += 1) {
    const start = starts[index];
    const end = index + 1 < starts.length ? starts[index + 1] : lines.length;
    const body = lines.slice(start, end);
    const name = lines[start].slice('      - name: '.length);
    const condition = body
      .filter((line) => line.startsWith('        if: '))
      .map((line) => line.slice('        if: '.length))
      .join('\n');
    if (!condition.includes('always()')) {
      continue;
    }
    const runAt = body.findIndex((line) => line.startsWith('        run:'));
    if (runAt === -1) {
      continue;
    }
    const runText = [body[runAt].slice('        run:'.length)];
    for (let cursor = runAt + 1; cursor < body.length; cursor += 1) {
      const line = body[cursor];
      const indent = line.match(/^ */)?.[0].length ?? 0;
      if (line.trim() !== '' && indent <= 8) {
        break;
      }
      runText.push(line);
    }
    if (!runText.join('\n').includes('e2e-stack/scripts/')) {
      continue;
    }
    workspaceScriptsUnderAlways.push({ name, condition });
  }
  assert.deepEqual(workspaceScriptsUnderAlways, [{ name: 'Tear down stack', condition: guarded }]);
});

test('admin docs scope the App private key to the develop-only environment', () => {
  for (const relativePath of ['CONTRIBUTING.md', 'e2e-stack/README.md', 'docs/test-architecture.md']) {
    const text = read(relativePath).replace(/\s+/g, ' ');
    assert.match(text, /environment `e2e-pairing`/, relativePath);
    assert.match(text, /deployment-branch policy limited\s+to\s+`develop`/, relativePath);
    assert.match(text, /`E2E_PAIR_APP_PRIVATE_KEY` as an environment secret/, relativePath);
    assert.match(text, /\*\*not\*\* a repository\s+secret/, relativePath);
  }
});

test('a schedule reconciles paired pull requests without running the paired stack', () => {
  const workflow = read('.github/workflows/e2e-paired.yml');
  assert.match(workflow, /\n  schedule:\n    - cron: '\*\/30 \* \* \* \*'\n/);
  const reconcile = job(workflow, 'reconcile');
  assert.match(reconcile, /if: github\.event_name == 'schedule'/);
  assert.match(reconcile, /runs-on: ubuntu-latest/);
  assert.match(reconcile, /environment: e2e-pairing/);
  assert.match(reconcile, /permissions:\n      contents: read/);
  assert.match(reconcile, /timeout-minutes: 130/);
  assert.match(reconcile, /ref: \$\{\{ github\.workflow_sha \}\}/);
  assert.match(reconcile, /uses: actions\/setup-node@v4/);
  assert.match(reconcile, /node-version: '24\.x'/);
  assert.match(reconcile, /private-key: \$\{\{ secrets\.E2E_PAIR_APP_PRIVATE_KEY \}\}/);
  assert.match(reconcile, /repositories: app,backend/);
  assert.match(reconcile, /cli\.mjs reconcile/);
  assert.match(reconcile, /REVIEW_GATE_PYTHON_APP: \$\{\{ github\.workspace \}\}\/\.a38-venv-app\/bin\/python/);
  assert.match(reconcile, /REVIEW_GATE_PYTHON_BACKEND: \$\{\{ github\.workspace \}\}\/\.a38-venv-backend\/bin\/python/);
  assert.doesNotMatch(reconcile, /actions\/checkout@v4\n        with:\n          repository: DFXswiss\/app/);

  for (const name of ['resolve', 'run', 'publish']) {
    assert.match(job(workflow, name), /github\.event_name != 'schedule'/, `${name} does not run on schedule`);
  }
});

test('no pull-request or comment event starts a shared paired run', () => {
  const workflow = read('.github/workflows/e2e-paired.yml');
  const triggers = workflow.slice(workflow.indexOf('\non:\n'), workflow.indexOf('\npermissions:'));
  assert.doesNotMatch(triggers, /issue_comment:/, 'comments do not trigger the coordinator');
  assert.doesNotMatch(triggers, /\n  pull_request:/, 'no pull_request trigger');
  assert.doesNotMatch(triggers, /\n  push:/, 'no push trigger');
  for (const trigger of ['workflow_run:', 'schedule:', 'repository_dispatch:', 'workflow_dispatch:']) {
    assert.ok(triggers.includes(`\n  ${trigger}`), `${trigger} stays`);
  }
  assert.match(
    triggers,
    /\n  workflow_run:\n(?: {4}#.*\n)*    workflows:\n      - e2e paired pr event\n      - e2e paired push event\n    types: \[completed\]\n/,
    'pull-request and push events arrive only through the two signals',
  );

  const decide = step(workflow, 'Decide the starting side');
  assert.doesNotMatch(decide, /COMMENT_BODY|issue_comment/, 'no comment handling is left');
  const prBranch = signalBranch(decide);
  assert.doesNotMatch(prBranch, /run=true/, 'a pull-request event never resolves a run');

  for (const name of ['run', 'publish']) {
    assert.match(
      job(workflow, name),
      /github\.event_name != 'workflow_run'/,
      `${name} never runs on a pull-request event`,
    );
  }
  assert.match(job(workflow, 'reconcile'), /if: github\.event_name == 'schedule'/);
  assert.match(
    job(workflow, 'resolve'),
    /timeout-minutes: \$\{\{ github\.event_name == 'workflow_run' && 8 \|\| 130 \}\}/,
    'a pull-request resolve ends within 8 minutes (plus the 1-minute signal); a dispatched one may wait for local runs',
  );
});

function signalBranch(decide) {
  const start = decide.indexOf(`if [ "$EVENT_NAME" = 'workflow_run' ]; then`);
  assert.notEqual(start, -1, 'the signal event is decided explicitly');
  return decide.slice(start, decide.indexOf('\n          fi\n          if [ "$EVENT_NAME" = ', start));
}

test('the coordinator resolves a signal run with the tested CLI, never from the signal run itself', () => {
  const workflow = read('.github/workflows/e2e-paired.yml');
  const decide = step(workflow, 'Decide the starting side');
  // The resolution (fork and event refusal, API lookup, open before closed, the
  // previous-head hint, the state mapping) lives in cli.mjs resolve-event and is
  // unit-tested in resolve-event.test.mjs; the workflow only calls it.
  assert.equal(
    withoutComments(signalBranch(decide)),
    [
      `if [ "$EVENT_NAME" = 'workflow_run' ]; then`,
      '            node trusted-e2e-pairing/.github/e2e-pairing/cli.mjs resolve-event',
      '            exit 0',
    ].join('\n'),
  );
  for (const name of ['RUN_EVENT', 'RUN_HEAD_REPOSITORY', 'RUN_HEAD_BRANCH', 'RUN_HEAD_SHA', 'RUN_TITLE']) {
    assert.match(decide, new RegExp(`\\n {10}${name}: \\$\\{\\{ github\\.event\\.workflow_run\\.`), `${name} is passed`);
  }
  assert.match(decide, /\n {10}GH_TOKEN: \$\{\{ steps\.app-token\.outputs\.token \}\}\n/);
  assert.match(
    job(workflow, 'resolve'),
    /\n {4}if: github\.event_name != 'schedule' && \(github\.event_name != 'workflow_run' \|\| \(\(github\.event\.workflow_run\.event == 'pull_request' \|\| github\.event\.workflow_run\.event == 'push'\) && github\.event\.workflow_run\.head_repository\.full_name == github\.repository\)\)\n/,
  );
  const code = withoutComments(workflow);
  assert.doesNotMatch(code, /workflow_run\.pull_requests/, 'workflow_run.pull_requests is never read');
  assert.doesNotMatch(code, /download-artifact|actions\/artifacts/, 'no artifact of the signal run is read');
  assert.doesNotMatch(code, /gh api [^\n]*\/pulls"/, 'no pull request lookup is left in the workflow');
  const invalidate = step(workflow, 'Invalidate stale attestations');
  assert.match(invalidate, /CLOSED: \$\{\{ steps\.side\.outputs\.closed == 'true' \}\}/);
  assert.match(invalidate, /MERGED: \$\{\{ steps\.side\.outputs\.merged == 'true' \}\}/);
  assert.doesNotMatch(invalidate, /\n {10}(ACTION|EVENT_NAME):/, 'the invalidate step reads no unused event env');
  assert.doesNotMatch(workflow, /github\.event\.(before|action|pull_request)\b/, 'no pull_request payload is read');

  const pr = read('.github/workflows/e2e-paired-pr-event.yml');
  assert.match(pr, /\nname: e2e paired pr event\n/);
  assert.match(
    pr,
    /\non:\n  pull_request:\n    branches:\n      - develop\n    types: \[opened, synchronize, reopened, closed\]\n/,
    'the pull_request signal also reports pushes of branches without the push signal',
  );
  assert.match(
    pr,
    /\nrun-name: e2e paired pr event \$\{\{ github\.event\.pull_request\.number \}\} \$\{\{ github\.event\.action \}\} \$\{\{ github\.event\.before \}\}\n/,
    'the run name ends with the previous head; the action in it is informational',
  );
  // A push reported by both signals is never skipped: both invalidate, and a second
  // invalidation never posts a false green (resolve-event.test.mjs, cli.test.mjs).
  assert.doesNotMatch(read('.github/e2e-pairing/cli.mjs'), /e2e-paired-push-event\.yml/);
  const push = read('.github/workflows/e2e-paired-push-event.yml');
  assert.match(push, /\nname: e2e paired push event\n/);
  assert.match(push, /\non:\n  push:\n    branches-ignore:\n      - develop\n      - main\n\npermissions/);
  assert.match(
    push,
    /\nrun-name: e2e paired push event \$\{\{ github\.ref_name \}\} \$\{\{ github\.event\.before \}\}\n/,
    'the run name ends with the previous head',
  );
  for (const signal of [pr, push]) {
    assert.match(signal, /\npermissions: \{\}\n/);
    assert.match(signal, /\n    timeout-minutes: 1\n/);
    assert.doesNotMatch(signal, /secrets\.|actions\/checkout|uses:/, 'the signal reads no secret and runs no action');
  }
});

test('docs name what a merge conflict leaves to the 30-minute reconcile', () => {
  const coordinator = read('.github/workflows/e2e-paired.yml')
    .split('\n')
    .filter((line) => line.startsWith('#'))
    .map((line) => line.replace(/^# ?/, ''))
    .join(' ');
  for (const [relativePath, text] of [
    ['CONTRIBUTING.md', read('CONTRIBUTING.md')],
    ['docs/test-architecture.md', read('docs/test-architecture.md')],
    ['e2e-stack/README.md', read('e2e-stack/README.md')],
    ['.github/workflows/e2e-paired.yml', coordinator],
  ]) {
    const flat = text.replace(/\s+/g, ' ');
    assert.match(flat, /no `?pull_request`? workflow while a pull request has a merge conflict/, relativePath);
    assert.match(flat, /takes its definition from the merge commit with the base/, relativePath);
    assert.match(flat, /takes its definition from the pushed commit/, relativePath);
    assert.match(
      flat,
      /A push that both signals report invalidates twice\. That never produces a false green: the second invalidation posts the same `?pending`? statuses again, and at most it cancels a companion's local run that the first one restarted, so that check ends cancelled until the next run or the reconcile repairs it\./,
      relativePath,
    );
    assert.doesNotMatch(flat, /invalidates once|skips the `?synchronize`?|harmless/, relativePath);
    assert.match(
      flat,
      /Every push or event GitHub starts no workflow for, for example a pull request with a merge conflict whose branch lacks the push signal, a commit with a skip instruction such as `?\[skip ci\]`?, or a push made with `?GITHUB_TOKEN`?, waits for the 30-minute reconcile/,
      relativePath,
    );
  }
});

test('a signal run of a fork pull request or of another event never reaches the job that mints the App token', () => {
  // Only pull_request and push signal runs of this repository's own branches reach the
  // resolve job; a fork pull request's signal run is skipped before the App token is minted.
  const workflow = read('.github/workflows/e2e-paired.yml');
  const resolve = job(workflow, 'resolve');
  const condition = resolve.split('\n').find((line) => line.startsWith('    if: '));
  assert.equal(
    condition,
    "    if: github.event_name != 'schedule' && (github.event_name != 'workflow_run' || ((github.event.workflow_run.event == 'pull_request' || github.event.workflow_run.event == 'push') && github.event.workflow_run.head_repository.full_name == github.repository))",
  );
  assert.equal((resolve.match(/private-key:/g) || []).length, 1, 'resolve mints exactly one App token');
  assert.ok(
    resolve.indexOf(condition) < resolve.indexOf('private-key:'),
    'the job condition guards the step that reads the private key',
  );
  // No other job of the coordinator reads the key on a signal run (workflow_run).
  for (const name of ['run', 'publish', 'reconcile']) {
    const text = job(workflow, name);
    if (/E2E_PAIR_APP_PRIVATE_KEY/.test(text)) {
      assert.match(
        text,
        /github\.event_name != 'workflow_run'|github\.event_name == 'schedule'/,
        `${name} reads the key only outside a signal run`,
      );
    }
  }
});

test('every deploy cancels an older run of its branch instead of running beside it or queueing', () => {
  const deploys = {
    'dev.yml': 'deploy-dev',
    'stg.yml': 'deploy-stg',
    'prd.yml': 'deploy-prd',
    'handbook-deploy.yaml': 'handbook-deploy',
  };
  for (const [file, group] of Object.entries(deploys)) {
    const workflow = read(`.github/workflows/${file}`);
    const blocks = workflow.match(/^concurrency:\n(?: {2}.*\n)+/gm) || [];
    assert.equal(blocks.length, 1, `${file} has one workflow-level concurrency block`);
    assert.match(blocks[0], new RegExp(`\\n  group: ${group}\\n`), `${file} uses group ${group}`);
    assert.match(blocks[0], /\n  cancel-in-progress: true\n/, `${file} cancels the older run`);
  }
});

test('dfx pr guard separates event runs per head from the all-open sweep', () => {
  const workflow = read('.github/workflows/a38-guard.yml');
  assert.doesNotMatch(workflow, /^concurrency:/m, 'no workflow-level group shared by events and the sweep');
  const guard = job(workflow, 'guard');
  const sweep =
    "(github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.pr_number == ''))";
  const group = guard.match(/\n      group: \$\{\{ (.*) \}\}\n/)?.[1];
  assert.ok(group, 'the guard job has a job-level group');
  assert.ok(group.startsWith(`${sweep} && format('a38-pr-guard-sweep-{0}', github.repository) || `), group);
  assert.match(
    group,
    /format\('a38-pr-guard-event-\{0\}-\{1\}', github\.repository, github\.event\.workflow_run\.head_sha \|\| github\.event\.issue\.number/,
  );
  assert.match(guard, /\n      cancel-in-progress: false\n/);
  assert.ok(
    guard.includes(`\n    timeout-minutes: \${{ ${sweep} && 45 || 4 }}\n`),
    'event runs: 4 minutes waiting plus 4 running; the sweep: 45',
  );
});

function workflowNames() {
  const directory = fileURLToPath(new URL('.github/workflows/', root));
  return fs
    .readdirSync(directory)
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .sort();
}

function withoutComments(text) {
  return text
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
}

test('no workflow uses pull_request_target', () => {
  // GitHub restricts pull_request_target on public repositories: a workflow on it fails at
  // start. Pull-request events reach privileged workflows only through the workflow_run of a
  // permission-less pull_request signal (a38-pr-event.yml, e2e-paired-pr-event.yml).
  const names = workflowNames();
  assert.ok(names.includes('a38-guard.yml') && names.includes('e2e-paired.yml'), 'the workflows are read');
  for (const name of names) {
    assert.doesNotMatch(
      withoutComments(read(`.github/workflows/${name}`)),
      /pull_request_target/,
      `${name} uses pull_request_target`,
    );
  }
});

const SIGNAL_WORKFLOWS = [
  ['a38-pr-event.yml', 'a38 pr event', 'pull_request'],
  ['e2e-paired-pr-event.yml', 'e2e paired pr event', 'pull_request'],
  ['e2e-paired-push-event.yml', 'e2e paired push event', 'push'],
];

test('every pull_request or push signal has no permissions; privileged ones run on workflow_run', () => {
  for (const [file, name, trigger] of SIGNAL_WORKFLOWS) {
    const signal = read(`.github/workflows/${file}`);
    assert.match(signal, new RegExp(`\\nname: ${name}\\n`), `${file} is named ${name}`);
    assert.match(signal, new RegExp(`\\non:\\n  ${trigger}:\\n`), `${file} runs on ${trigger}`);
    assert.match(signal, /\npermissions: \{\}\n/, `${file} has no permissions`);
    assert.doesNotMatch(
      withoutComments(signal),
      /secrets\.|uses:|permissions:\s*\n\s+\w/,
      `${file} runs no action and no secret`,
    );
    assert.equal((signal.match(/\n {6}- name: /g) || []).length, 1, `${file} has one step`);
    assert.match(signal, /\n {8}run: echo /, `${file} only echoes`);
    assert.match(signal, /\n {4}timeout-minutes: 1\n/, `${file} ends within 1 minute`);
  }

  const a38 = read('.github/workflows/a38-pr-event.yml');
  assert.match(
    a38,
    /\n  pull_request:\n    types: \[opened, reopened, synchronize, edited, ready_for_review\]\n\npermissions/,
  );

  const guard = read('.github/workflows/a38-guard.yml');
  const triggers = guard.slice(guard.indexOf('\non:\n'), guard.indexOf('\npermissions:'));
  // The guard starts on the completion of its own signal and of every workflow whose completion
  // can change readiness: the lifecycle.required_workflows of pr-guard.json, by their `name:`.
  const requiredWorkflows = JSON.parse(read('.github/pr-guard.json')).lifecycle.required_workflows;
  assert.ok(requiredWorkflows.length > 0, 'pr-guard.json requires workflows');
  const requiredNames = requiredWorkflows.map((file) => {
    const name = read(file).match(/^name: (.+)$/m)?.[1];
    assert.ok(name, `${file} has a name`);
    return name;
  });
  const listed = triggers.match(
    /\n  workflow_run:\n(?: +#.*\n)*    workflows:\n((?:      - .+\n)+)    types: \[completed\]\n/,
  );
  assert.ok(listed, 'the guard lists its workflow_run workflows');
  assert.deepEqual(
    listed[1]
      .trimEnd()
      .split('\n')
      .map((line) => line.replace(/^      - /, '')),
    ['a38 pr event', ...requiredNames],
    'workflow_run.workflows is the signal plus exactly the required workflows',
  );
  assert.ok(!requiredNames.includes('dfx pr guard'), 'the guard never lists itself');
  assert.doesNotMatch(triggers, /\n  (pull_request|push):/, 'the guard runs on no pull-request or push event');
  assert.doesNotMatch(guard, /github\.event\.pull_request\b/, 'the guard reads no pull_request payload');
  assert.match(
    guard,
    /uses: DFXswiss\/agent\/\.github\/actions\/a38-guard@3528240c62d72e8f50f8ec5ddda0c4d213f0f04a\n/,
    'the guard keeps its pinned action',
  );

  const signalPaths = SIGNAL_WORKFLOWS.map(([file]) => `.github/workflows/${file}`);
  const policy = JSON.parse(read('.github/a38.json'));
  for (const workflow of signalPaths) {
    const entries = policy.exclusions.filter((entry) => entry.workflow === workflow && entry.job === 'event');
    assert.equal(entries.length, 1, `${workflow} / event is excluded once`);
    assert.notEqual(entries[0].reason.trim(), '', `${workflow} / event has a reason`);
  }
  const guardConfig = JSON.parse(read('.github/pr-guard.json'));
  for (const workflow of signalPaths) {
    assert.ok(
      guardConfig.lifecycle.ignored_workflows.includes(workflow),
      `${workflow} is an ignored lifecycle workflow`,
    );
  }
});

const BUILD_AND_TEST_PARTS = ['test', 'build-app', 'build-widget'];

function jobMinutes(workflow, name) {
  return Number(job(workflow, name).match(/\n    timeout-minutes: (\d+)\n/)?.[1]);
}

function jobNeeds(workflow, name) {
  const needs = job(workflow, name).match(/\n    needs: (.+)\n/)?.[1];
  if (needs === undefined) {
    return null;
  }
  return needs.replace(/^\[|\]$/g, '').split(', ');
}

// The `run: |` script of a step, without its indentation.
function stepScript(stepText) {
  const lines = stepText.split('\n');
  const start = lines.indexOf('        run: |');
  assert.notEqual(start, -1, 'the step has a run script');
  const script = [];
  for (const line of lines.slice(start + 1)) {
    if (line !== '' && !line.startsWith('          ')) {
      break;
    }
    script.push(line.slice(10));
  }
  return script.join('\n');
}

test('Build and test is the required summary of its three parallel parts', () => {
  const pr = read('.github/workflows/pr.yml');
  const required = JSON.parse(read('.github/pr-guard.json')).lifecycle.required_checks['.github/workflows/pr.yml'];
  assert.deepEqual(required, ['Lint and Markdown format', 'Build and test', 'Full-stack E2E']);
  for (const [id, name] of [
    ['lint', 'Lint and Markdown format'],
    ['build', 'Build and test'],
    ['e2e', 'Full-stack E2E'],
  ]) {
    assert.match(job(pr, id), new RegExp(`^  ${id}:\\n    name: ${name}\\n`), `job ${id} is named ${name}`);
  }

  const summary = job(pr, 'build');
  assert.match(summary, /\n    if: always\(\)\n/, 'the summary also runs after a failed, cancelled or skipped part');
  assert.equal(jobMinutes(pr, 'build'), 1);
  assert.doesNotMatch(summary, /uses:|secrets\./, 'the summary runs no action and reads no secret');
  const summaryStep = step(pr, 'Every part passed');
  const variables = { test: 'UNIT_TESTS', 'build-app': 'BUILD_APP', 'build-widget': 'BUILD_WIDGET' };
  for (const part of BUILD_AND_TEST_PARTS) {
    assert.ok(
      summaryStep.includes(`\n          ${variables[part]}: \${{ needs.${part}.result }}\n`),
      `the summary reads the result of ${part}`,
    );
    assert.doesNotMatch(job(pr, part), /\n    (if|continue-on-error):/, `${part} is never skipped or tolerated`);
    assert.doesNotMatch(job(pr, part), /secrets\./, `${part} reads no secret`);
  }

  // The script itself: only three times `success` passes.
  const script = stepScript(summaryStep);
  const run = (results) =>
    spawnSync('bash', ['-c', script], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        UNIT_TESTS: results[0],
        BUILD_APP: results[1],
        BUILD_WIDGET: results[2],
      },
    });
  const passed = run(['success', 'success', 'success']);
  assert.equal(passed.status, 0, passed.stderr);
  assert.doesNotMatch(passed.stdout, /::error::/);
  for (const other of ['failure', 'cancelled', 'skipped', '']) {
    for (let index = 0; index < 3; index += 1) {
      const results = ['success', 'success', 'success'];
      results[index] = other;
      const failed = run(results);
      assert.equal(failed.status, 1, `${JSON.stringify(results)} fails the summary`);
      assert.equal((failed.stdout.match(/::error::/g) || []).length, 1, `${JSON.stringify(results)} names one part`);
    }
  }
  const all = run(['cancelled', 'failure', 'skipped']);
  assert.equal(all.status, 1);
  assert.match(all.stdout, /::error::Unit tests was cancelled/);
  assert.match(all.stdout, /::error::Build app did not succeed \(failure\)/);
  assert.match(all.stdout, /::error::Build widget did not succeed \(skipped\)/);

  // The work of the former single job is still done, each piece once.
  assert.match(step(pr, 'Run tests'), /CI=true npm test\n/);
  assert.ok(job(pr, 'test').includes('      - name: Determine test scope\n'));
  assert.match(job(pr, 'test'), /\n          fetch-depth: 0\n/);
  assert.match(job(pr, 'build-app'), /\n        run: npm run build:dev\n/);
  assert.match(job(pr, 'build-widget'), /\n        run: npm run widget:dev\n/);
  for (const part of BUILD_AND_TEST_PARTS) {
    const text = job(pr, part);
    assert.match(text, /\n    runs-on: ubuntu-latest\n/, `${part} runs on a GitHub-hosted runner`);
    assert.match(text, /\n          cache: 'npm'\n/, `${part} uses the npm cache`);
    assert.equal((text.match(/\n        run: npm ci( --ignore-scripts --no-audit --no-fund)?\n/g) || []).length, 1);
  }
  // Jest runs with the install scripts; the two browser builds need none.
  assert.match(job(pr, 'test'), /\n        run: npm ci\n/);
});

test('every deploy builds in parallel, deploys after all three jobs and keeps its limits', () => {
  // [file, target, limit of the deploy job, the most the two stages may add up to]
  const deploys = [
    ['dev.yml', 'DEV', 3, 9],
    // STG and PRD: the deploy job also runs the smoke test, whose budget is checked below.
    ['stg.yml', 'STG', 3, 9],
    ['prd.yml', 'PRD', 3, 9],
  ];
  const stage = ['verify', 'build-app', 'build-widget'];
  for (const [file, target, deployLimit, total] of deploys) {
    const workflow = read(`.github/workflows/${file}`);
    const triggers = workflow.slice(workflow.indexOf('\non:\n'), workflow.indexOf('\npermissions:'));
    assert.match(triggers, /^\non:\n  push:\n    branches: \[(develop|staging|main)\]\n  workflow_dispatch:\n$/, file);
    assert.match(workflow, /\npermissions:\n  contents: read\n\n/, `${file} has a read-only token`);
    for (const name of stage) {
      const text = job(workflow, name);
      assert.equal(jobNeeds(workflow, name), null, `${file} ${name} waits for no job`);
      assert.equal(jobMinutes(workflow, name), 6, `${file} ${name} has 6 minutes`);
      assert.match(text, /\n    runs-on: ubuntu-latest\n/, `${file} ${name} runs on a GitHub-hosted runner`);
      assert.match(text, /\n          cache: 'npm'\n/, `${file} ${name} uses the npm cache`);
      assert.doesNotMatch(text, /secrets\./, `${file} ${name} reads no secret`);
    }
    const verify = job(workflow, 'verify');
    assert.match(verify, /\n        run: npm run lint\n/);
    assert.match(verify, /\n        run: npm run test\n/);
    const deploy = job(workflow, 'deploy');
    assert.match(deploy, new RegExp(`^  deploy:\\n    name: Deploy to ${target}\\n`));
    assert.deepEqual(jobNeeds(workflow, 'deploy'), stage, `${file} deploys only after lint, tests and both builds`);
    // The only condition allowed is the branch check of SEC-085: an `if:` without a status function
    // keeps the implicit success(), so the deploy still never runs after a failed job.
    assert.doesNotMatch(
      deploy,
      /\n    if:(?! github\.ref == 'refs\/heads\/(develop|staging|main)'\n)/,
      `${file} deploy never runs after a failed job`,
    );
    assert.doesNotMatch(deploy, /always\(\)|failure\(\)|cancelled\(\)/, `${file} deploy never runs after a failed job`);
    assert.equal(jobMinutes(workflow, 'deploy'), deployLimit, `${file} deploy limit`);
    const slowest = Math.max(...stage.map((name) => jobMinutes(workflow, name)));
    assert.equal(slowest + jobMinutes(workflow, 'deploy'), total, `${file} stages add up to ${total} minutes`);
    assert.doesNotMatch(workflow, /queue time/, `${file} does not put waiting on top of its limits`);
    if (target !== 'DEV') {
      // The smoke test must fit into the deploy job with the minute the other steps take: the
      // marker loop ends at most one poll (5 s curl, 5 s pause) after its budget, and every
      // attempt of the 404 check takes at most 10 s.
      const number = (name) => Number((deploy.match(new RegExp(`\\n          ${name}=(\\d+)\\n`)) || [])[1]);
      assert.equal(number('sleep_seconds'), 5, `${file} smoke test pause`);
      assert.equal((deploy.match(/curl -s .*--max-time 5 /g) || []).length, 2, `${file} smoke test requests`);
      const smoke = number('marker_budget_seconds') + 10 + number('max_attempts') * 10;
      assert.equal(smoke, 75, `${file} smoke test waits at most 75 s`);
      assert.ok(60 + smoke <= deployLimit * 60 - 30, `${file} smoke test leaves headroom in the deploy job`);
    }
    assert.equal((workflow.match(/secrets\./g) || []).length, 2, `${file} reads its two secrets only to deploy`);
    assert.equal((deploy.match(/secrets\.CLOUDFLARE_(API_TOKEN|ACCOUNT_ID) /g) || []).length, 2);
    assert.equal((workflow.match(/wrangler pages deploy /g) || []).length, 1, `${file} deploys once`);
    const lower = target.toLowerCase();
    for (const artifact of [`${lower}-app`, `${lower}-widget`]) {
      assert.equal(
        (workflow.match(new RegExp(`\\n          name: ${artifact}\\n`, 'g')) || []).length,
        2,
        `${file} uploads and downloads ${artifact}`,
      );
    }
  }
});

test('PR CI never brings the stack up and its sequential jobs share 9 minutes', () => {
  const pr = read('.github/workflows/pr.yml');
  const e2eCall = job(pr, 'e2e');
  assert.match(
    e2eCall,
    /full: \$\{\{ github\.event_name != 'pull_request' && \(inputs\.base_ref == '' \|\| inputs\.base_ref == 'main'\) \}\}/,
  );
  assert.doesNotMatch(e2eCall, /ci:full/);
  const minutes = (name) => jobMinutes(pr, name);
  assert.ok(minutes('lint') <= 9, 'lint ends within 9 minutes');
  assert.equal(jobNeeds(pr, 'lint'), null, 'lint waits for no job');
  const stack = read('.github/workflows/e2e-stack.yml');
  const called = Number(
    job(stack, 'e2e').match(/timeout-minutes: \$\{\{ \(inputs\.called && !inputs\.full\) && (\d+) \|\| 45 \}\}/)?.[1],
  );
  assert.ok(called > 0, 'the called path has its own limit');
  // Build and test is three parallel jobs. The summary job and Full-stack E2E both start after
  // the slowest of them, side by side, so the run shares 9 minutes: the parts, then the longer
  // of the two.
  for (const part of BUILD_AND_TEST_PARTS) {
    assert.equal(jobNeeds(pr, part), null, `${part} waits for no job`);
    assert.ok(minutes(part) > 0, `${part} has a limit`);
  }
  assert.deepEqual(jobNeeds(pr, 'build'), BUILD_AND_TEST_PARTS, 'the summary waits for every part');
  assert.deepEqual(jobNeeds(pr, 'e2e'), BUILD_AND_TEST_PARTS, 'Full-stack E2E stays behind every part');
  const slowestPart = Math.max(...BUILD_AND_TEST_PARTS.map(minutes));
  assert.ok(
    slowestPart + Math.max(minutes('build'), called) <= 9,
    'the parts of Build and test, then its summary and Full-stack E2E, together end within 9 minutes',
  );
  assert.match(stack, /\n  schedule:\n    - cron: '0 2 \* \* \*'\n/, 'the stack runs nightly');
  const triggers = stack.slice(stack.indexOf('\non:\n'), stack.indexOf('\npermissions:'));
  assert.doesNotMatch(triggers, /\n  (pull_request|pull_request_target|push|issue_comment):/);
});

test('paired docs describe reconcile reruns and stale running markers', () => {
  for (const relativePath of ['CONTRIBUTING.md', 'e2e-stack/README.md', 'docs/test-architecture.md', 'REVIEW.md']) {
    const text = read(relativePath);
    assert.match(text, /reconciles\s+every\s+open\s+paired\s+pull\s+request\s+in\s+both/, relativePath);
    assert.match(text, /on\s+any\s+base/, relativePath);
    assert.match(text, /repairs\s+divergent\s+and\s+stale\s+pending\s+statuses/, relativePath);
  }
  for (const relativePath of ['CONTRIBUTING.md', 'e2e-stack/README.md', 'docs/test-architecture.md']) {
    const text = read(relativePath);
    assert.match(text, /reruns\s+the\s+local\s+required\s+`Full-stack\s+E2E`\s+jobs/, relativePath);
    assert.match(text, /running\s+marker\s+whose\s+shared\s+run\s+ended\s+without\s+a\s+result/, relativePath);
  }
  const stackReadme = read('e2e-stack/README.md');
  assert.match(stackReadme, /local\s+job\s+verifies\s+the\s+newest\s+App\s+status/);
  assert.doesNotMatch(stackReadme, /waits\s+for\s+the\s+shared\s+coordinator's\s+status/);
});

test('docs exclude paired PRs from the standard CI time target and keep the E2E table exact', () => {
  const contributing = read('CONTRIBUTING.md').replace(/\s+/g, ' ');
  assert.match(
    contributing,
    /A standard PR into `develop` \(no `ci:full` and no active pair\) must finish CI in under 10 minutes wall-clock/,
  );

  const architecture = read('docs/test-architecture.md');
  assert.match(architecture, /every process-gated job except Scorechain is off during the run/);
  const layers = architecture
    .split('## The layers this repository owns')[1]
    .split('\n\n')
    .find((block) => block.startsWith('|'));
  const table = layers.split('\n').filter((line) => line.startsWith('|'));
  assert.equal(new Set(table.map((line) => line.length)).size, 1);
});

test('every deploy job that reads a secret runs only on its branch and in its environment', () => {
  const deploys = {
    'dev.yml': { branch: 'develop', environment: 'development' },
    'stg.yml': { branch: 'staging', environment: 'staging' },
    'prd.yml': { branch: 'main', environment: 'production' },
    'handbook-deploy.yaml': { branch: 'develop', environment: 'handbook' },
  };
  for (const [file, { branch, environment }] of Object.entries(deploys)) {
    const workflow = read(`.github/workflows/${file}`);
    const [head, jobs] = workflow.split('\njobs:\n');
    assert.ok(jobs, `${file} has jobs`);
    assert.doesNotMatch(head, /secrets\./, `${file} reads no secret outside a job`);
    const names = [...`\n${jobs}`.matchAll(/\n {2}([a-z][a-z0-9-]*):\n/g)].map((match) => match[1]);
    const deployJobs = names.filter((name) => /secrets\./.test(job(workflow, name)));
    assert.ok(deployJobs.length > 0, `${file} has a job that reads a secret`);
    for (const name of deployJobs) {
      const text = job(workflow, name);
      assert.ok(
        text.includes(`\n    if: github.ref == 'refs/heads/${branch}'\n`),
        `${file} ${name} runs only on ${branch}, also on workflow_dispatch`,
      );
      assert.ok(
        text.includes(`\n    environment: ${environment}\n`),
        `${file} ${name} uses the environment ${environment}`,
      );
    }
  }
});

test('gh api invocations do not combine --slurp with --jq or --template', () => {
  const directory = fileURLToPath(new URL('.github/workflows/', root));
  const names = fs
    .readdirSync(directory)
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .sort();
  assert.ok(names.includes('e2e-stack.yml'), 'e2e-stack.yml is included');
  assert.ok(names.length > 0, 'workflow directory has files');
  for (const name of names) {
    for (const invocation of ghApiInvocations(read(`.github/workflows/${name}`))) {
      const combinesSlurp =
        invocation.includes('--slurp') && (invocation.includes('--jq') || invocation.includes('--template'));
      assert.equal(
        combinesSlurp,
        false,
        `${name} gh api invocation combines --slurp with --jq or --template:\n${invocation}`,
      );
    }
  }
});
