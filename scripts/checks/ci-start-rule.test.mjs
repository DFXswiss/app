// The CI start rule (CONTRIBUTING.md, "When CI starts"), checked on every workflow under .github/workflows:
//   1. a draft pull request without the label `ci` starts no CI job;
//   2. the label `ci` starts only the light checks; no label starts a heavy suite;
//   3. a pull request that is not a draft starts only the light checks, also on ready for review;
//   4. heavy suites start only by hand (workflow_dispatch, or workflow_call from such a run);
//   5. a newer commit cancels the CI run of the older one at once.
// Each workflow is parsed with a YAML parser. The rules (a) to (e) below fail the light checks when a change breaks
// the rule. A new light, control or deploy job must be added to its allowlist here, with the reason in CONTRIBUTING.md.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

const root = new URL('../../', import.meta.url);
const workflowsDir = new URL('.github/workflows/', root);

// Light: format, lint, type check, build and unit tests without service container, database, browser or Docker,
// normally under about 5 minutes. They start on pull requests (behind the draft/label gate) and on pushes.
export const LIGHT = {
  'pr.yml': ['lint', 'test', 'build-app', 'build-widget', 'build'],
};

// Control: no build and no test. They may run on any trigger; the draft/label gate and the pull_request types rule
// do not apply to them.
export const CONTROL = {
  'a38-guard.yml': ['guard'],
  'a38-pr-event.yml': ['event'],
  'auto-release-pr.yaml': ['create-release-pr'],
  'ci-on-ready.yaml': ['ensure-ci-label'],
  'release-source-branch.yml': ['release-source'],
};

// Deploy: build and publish an environment on a push of its branch; they keep their own serialization.
export const DEPLOY = {
  'dev.yml': ['verify', 'build-app', 'build-widget', 'deploy'],
  'stg.yml': ['verify', 'build-app', 'build-widget', 'deploy'],
  'prd.yml': ['verify', 'build-app', 'build-widget', 'deploy'],
  'handbook-deploy.yaml': ['build-and-deploy'],
};

// Control workflows on push or pull_request that are serialized by design (cancel-in-progress: false), with the reason.
export const SERIALIZED_CONTROL = {
  'auto-release-pr.yaml': 'one run at a time, so two pushes can never open two release pull requests',
};

// The gate every job of a light workflow on pull_request carries (compared after whitespace normalisation). It has no
// clause on the label of a `labeled` event on purpose: GitHub's required checks count only the newest run of a
// workflow on a commit, and a job skipped by `if:` reports success. A `labeled` event therefore re-runs the light
// checks of a pull request that is not a draft (or carries `ci`) instead of adding a skipped run that would hide a red
// one. A skipped run arises only on a draft without `ci`, which cannot be merged; leaving draft starts a real run.
export const GATE =
  "github.event_name != 'pull_request' || !github.event.pull_request.draft || contains(github.event.pull_request.labels.*.name, 'ci')";

// The concurrency group of a light workflow on pull_request: one group per pull request or pushed ref, nothing else
// (a per-event or per-run suffix would let an older run of the same pull request keep running).
export const GROUP = '${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}';

export const PR_TYPES = ['opened', 'synchronize', 'reopened', 'ready_for_review', 'labeled'];
const MANUAL = new Set(['workflow_dispatch', 'workflow_call']);
const PR_EVENTS = ['pull_request', 'pull_request_target'];

export const normalize = (expression) =>
  String(expression ?? '')
    .trim()
    .replace(/^\$\{\{([\s\S]*)\}\}$/, '$1')
    .replace(/\s+/g, ' ')
    .trim();

// The triggers of a workflow as an object: `on: push`, `on: [push, pull_request]` and the mapping form.
export function triggers(workflow) {
  const on = workflow?.on;
  if (typeof on === 'string') return { [on]: null };
  if (Array.isArray(on)) return Object.fromEntries(on.map((event) => [event, null]));
  if (on && typeof on === 'object') return on;
  return {};
}

// A job condition passes the gate when it is the gate itself, or `always() && (gate)` for a summary job that must
// also run after a failed part.
export function hasGate(condition) {
  const got = normalize(condition);
  const gate = normalize(GATE);
  return got === gate || got === `always() && (${gate})`;
}

// Every label name a condition compares with: `label.name == 'x'`, `'x' == label.name`, `contains(...labels.*.name,
// 'x')`.
export function labelNames(condition) {
  const text = normalize(condition);
  const names = [];
  for (const re of [
    /labels?(?:\.\*)?\.name\s*(?:==|!=)\s*'([^']*)'/gi,
    /'([^']*)'\s*(?:==|!=)\s*[\w.]*labels?(?:\.\*)?\.name/gi,
    /contains\(\s*[\w.*]*labels\.\*\.name\s*,\s*'([^']*)'\s*\)/gi,
  ]) {
    for (const match of text.matchAll(re)) names.push(match[1]);
  }
  return names;
}

const DOCKER_ACTION = /^docker\//i;
const DOCKER_RUN = /\bdocker(?:-compose|\s+(?:build|buildx|compose|run|load|pull))\b/i;

// All problems of one workflow file; `name` is its file name, `text` its YAML.
export function problems(name, text) {
  const found = [];
  const fail = (rule, message) => found.push(`${name}: (${rule}) ${message}`);
  const workflow = parse(text);
  const on = triggers(workflow);
  const events = Object.keys(on);
  const automatic = events.filter((event) => !MANUAL.has(event));
  const prTriggered = events.some((event) => PR_EVENTS.includes(event));
  const jobs = Object.entries(workflow?.jobs ?? {});
  const light = LIGHT[name] ?? [];
  const control = CONTROL[name] ?? [];
  const deploy = DEPLOY[name] ?? [];

  // (a) A job outside the allowlists (a heavy suite) starts only by hand.
  if (automatic.length > 0) {
    for (const [id] of jobs) {
      if (![...light, ...control, ...deploy].includes(id)) {
        fail(
          'a',
          `job ${id} is not light, control or deploy but starts on ${automatic.join(', ')}; a heavy suite runs on workflow_dispatch only`,
        );
      }
    }
  }

  // (b) A light job uses no service container, no job container and no Docker.
  for (const [id, job] of jobs) {
    if (!light.includes(id)) continue;
    if (job.services) fail('b', `light job ${id} has services`);
    if (job.container) fail('b', `light job ${id} has a container`);
    if (typeof job.uses === 'string') fail('b', `light job ${id} calls the workflow ${job.uses}`);
    for (const step of job.steps ?? []) {
      if (typeof step.uses === 'string' && DOCKER_ACTION.test(step.uses)) {
        fail('b', `light job ${id} uses the Docker action ${step.uses}`);
      }
      if (typeof step.run === 'string' && DOCKER_RUN.test(step.run)) {
        fail('b', `light job ${id} runs Docker in step "${step.name ?? step.run.split('\n')[0]}"`);
      }
    }
  }

  // (c) On a pull request every job that is not control carries the draft/label gate, and the types are explicit.
  const gated = jobs.filter(([id]) => !control.includes(id));
  if (prTriggered && gated.length > 0) {
    for (const event of PR_EVENTS.filter((e) => e in on)) {
      const types = on[event]?.types;
      if (!Array.isArray(types)) {
        fail('c', `${event} lists no types; list exactly ${PR_TYPES.join(', ')}`);
      } else if (types.length !== PR_TYPES.length || !PR_TYPES.every((type) => types.includes(type))) {
        fail('c', `${event} types are ${types.join(', ')}; they must be exactly ${PR_TYPES.join(', ')}`);
      }
    }
    for (const [id, job] of gated) {
      if (!hasGate(job.if)) fail('c', `job ${id} lacks the draft/label gate of the CI start rule`);
    }
  }

  // (d) A newer commit cancels the run of the older one: one group per pull request number and ref.
  const pushed = 'push' in on;
  if ((prTriggered || pushed) && !(name in DEPLOY) && !(name in SERIALIZED_CONTROL)) {
    const group = typeof workflow.concurrency === 'object' ? workflow.concurrency?.group : workflow.concurrency;
    const cancel = typeof workflow.concurrency === 'object' ? workflow.concurrency?.['cancel-in-progress'] : undefined;
    if (typeof group !== 'string') {
      fail('d', 'no workflow-level concurrency group');
    } else {
      if (prTriggered && !group.includes('github.event.pull_request.number')) {
        fail('d', 'the concurrency group is not keyed by github.event.pull_request.number');
      }
      if (!group.includes('github.ref')) fail('d', 'the concurrency group does not contain github.ref');
      if (prTriggered && gated.length > 0 && normalize(group) !== normalize(GROUP)) {
        fail('d', `the concurrency group of a light workflow must be exactly ${GROUP}`);
      }
    }
    if (cancel !== true) fail('d', 'concurrency has no cancel-in-progress: true');
  }
  if (name in DEPLOY && typeof (workflow.concurrency?.group ?? workflow.concurrency) !== 'string') {
    fail('d', 'a deploy workflow keeps its serializing concurrency group');
  }

  // (e) No schedule and no workflow_run outside control, and no label but `ci` in a condition.
  for (const event of ['schedule', 'workflow_run']) {
    if (event in on && control.length === 0) fail('e', `${event} trigger outside the control allowlist`);
  }
  for (const [id, job] of jobs) {
    const conditions = [job.if, ...(job.steps ?? []).map((step) => step.if)].filter((c) => c !== undefined);
    for (const condition of conditions) {
      for (const label of labelNames(condition)) {
        if (label.toLowerCase() !== 'ci')
          fail('e', `job ${id} reacts to the label '${label}'; only the label ci starts CI`);
      }
    }
  }
  text.split('\n').forEach((line, index) => {
    if (!/^\s*#/.test(line) && /ci:full/i.test(line)) fail('e', `line ${index + 1} names the label ci:full`);
  });

  return found;
}

const workflowFiles = () =>
  fs
    .readdirSync(workflowsDir)
    .filter((file) => /\.ya?ml$/.test(file))
    .sort();
const readWorkflow = (file) => fs.readFileSync(new URL(file, workflowsDir), 'utf8');

test('every workflow keeps the CI start rule', () => {
  const files = workflowFiles();
  assert.ok(files.length > 0, 'there are workflows');
  const all = files.flatMap((file) => problems(file, readWorkflow(file)));
  assert.deepEqual(all, []);
});

test('the allowlists name only existing workflows and jobs', () => {
  const files = new Set(workflowFiles());
  for (const list of [LIGHT, CONTROL, DEPLOY]) {
    for (const [file, ids] of Object.entries(list)) {
      assert.ok(files.has(file), `${file} exists`);
      const jobs = Object.keys(parse(readWorkflow(file)).jobs ?? {});
      for (const id of ids) assert.ok(jobs.includes(id), `${file} has the job ${id}`);
    }
  }
  for (const file of Object.keys(SERIALIZED_CONTROL)) assert.ok(file in CONTROL, `${file} is a control workflow`);
});

test('the light checks run on pushes of develop, staging and main, which also serve the release pull requests', () => {
  for (const file of Object.keys(LIGHT)) {
    const branches = triggers(parse(readWorkflow(file))).push?.branches ?? [];
    for (const branch of ['develop', 'staging', 'main'])
      assert.ok(branches.includes(branch), `${file} on push ${branch}`);
  }
});

// The rules themselves, on small workflows.
const light = (body) => problems('pr.yml', body);
const gatedJob = (id, extra = '') =>
  `  ${id}:\n    if: ${GATE}\n    runs-on: ubuntu-latest\n${extra}    steps:\n      - run: npm test\n`;
const good = [
  'on:',
  '  pull_request:',
  '    types: [opened, synchronize, reopened, ready_for_review, labeled]',
  '  push:',
  '    branches: [develop, staging, main]',
  'concurrency:',
  `  group: ${GROUP}`,
  '  cancel-in-progress: true',
  'jobs:',
  gatedJob('lint'),
].join('\n');

test('a compliant light workflow has no problem', () => {
  assert.deepEqual(light(good), []);
  assert.deepEqual(light(good.replace(`if: ${GATE}`, `if: always() && (${GATE})`)), []);
  assert.deepEqual(light(good.replace(`if: ${GATE}`, `if: \${{ ${GATE.replace(/ \|\| /g, '  ||\n      ')} }}`)), []);
});

test('(a) a heavy job on an automatic trigger fails; on workflow_dispatch it passes', () => {
  const heavy =
    'on:\n  push:\n    branches: [develop]\nconcurrency:\n  group: x-${{ github.ref }}\n  cancel-in-progress: true\njobs:\n  e2e:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx playwright test\n';
  assert.match(problems('e2e.yml', heavy).join('\n'), /\(a\) job e2e/);
  assert.deepEqual(
    problems('e2e.yml', heavy.replace('on:\n  push:\n    branches: [develop]', 'on:\n  workflow_dispatch:')),
    [],
  );
  assert.match(
    problems(
      'e2e.yml',
      heavy.replace('on:\n  push:\n    branches: [develop]', 'on: [workflow_dispatch, schedule]'),
    ).join('\n'),
    /\(a\) job e2e/,
  );
  assert.match(light(good + gatedJob('e2e')).join('\n'), /\(a\) job e2e/);
});

test('(b) a light job with services, a container or Docker fails', () => {
  assert.match(
    light(
      good.replace(
        '    runs-on: ubuntu-latest\n',
        '    runs-on: ubuntu-latest\n    services:\n      db:\n        image: postgres\n',
      ),
    ).join('\n'),
    /\(b\) light job lint has services/,
  );
  assert.match(
    light(good.replace('    runs-on: ubuntu-latest\n', '    runs-on: ubuntu-latest\n    container: node:24\n')).join(
      '\n',
    ),
    /\(b\) light job lint has a container/,
  );
  assert.match(
    light(good.replace('      - run: npm test', '      - uses: docker/build-push-action@v6')).join('\n'),
    /\(b\) .*Docker action/,
  );
  assert.match(
    light(good.replace('      - run: npm test', '      - run: docker compose up -d')).join('\n'),
    /\(b\) .*runs Docker/,
  );
});

test('(c) a missing or changed gate and other pull_request types fail', () => {
  assert.match(light(good.replace(`    if: ${GATE}\n`, '')).join('\n'), /\(c\) job lint lacks/);
  assert.match(
    light(good.replace("labels.*.name, 'ci')", "labels.*.name, 'ci') || true")).join('\n'),
    /\(c\) job lint lacks/,
  );
  // The former clause that skipped the light checks on a `labeled` event for another label fails: such a skipped run
  // would be the newest suite of the commit and hide a red one.
  assert.match(
    light(
      good.replace(
        `if: ${GATE}`,
        "if: github.event_name != 'pull_request' || ((!github.event.pull_request.draft || contains(github.event.pull_request.labels.*.name, 'ci')) && (github.event.action != 'labeled' || github.event.label.name == 'ci'))",
      ),
    ).join('\n'),
    /\(c\) job lint lacks/,
  );
  assert.match(
    light(good.replace('ready_for_review, labeled]', 'ready_for_review, labeled, unlabeled]')).join('\n'),
    /\(c\) pull_request types/,
  );
  assert.match(light(good.replace(', ready_for_review', '')).join('\n'), /\(c\) pull_request types/);
  assert.match(
    light(good.replace('    types: [opened, synchronize, reopened, ready_for_review, labeled]\n', '')).join('\n'),
    /\(c\) pull_request lists no types/,
  );
  assert.match(
    problems('pr.yml', good.replace('  pull_request:', '  pull_request_target:').replace(`    if: ${GATE}\n`, '')).join(
      '\n',
    ),
    /\(c\) job lint lacks/,
  );
});

test('(d) a workflow without a cancelling group per pull request and ref fails', () => {
  assert.match(
    light(good.replace('  cancel-in-progress: true', '  cancel-in-progress: false')).join('\n'),
    /\(d\) concurrency has no cancel-in-progress: true/,
  );
  assert.match(
    light(good.replace('github.event.pull_request.number || ', '')).join('\n'),
    /\(d\) .*pull_request.number/,
  );
  assert.match(light(good.replace(' || github.ref', '')).join('\n'), /\(d\) .*github.ref/);
  assert.match(
    light(
      good.replace(
        GROUP,
        `${GROUP}\${{ github.event.action == 'labeled' && github.event.label.name != 'ci' && format('-label-{0}', github.run_id) || '' }}`,
      ),
    ).join('\n'),
    /\(d\) the concurrency group of a light workflow must be exactly/,
  );
  assert.match(
    light(good.replace(/concurrency:\n.*\n.*\n/, '')).join('\n'),
    /\(d\) no workflow-level concurrency group/,
  );
});

test('(e) schedule or workflow_run outside control, and labels other than ci, fail', () => {
  const scheduled =
    'on:\n  schedule:\n    - cron: "0 * * * *"\njobs:\n  sweep:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n';
  assert.match(problems('sweep.yml', scheduled).join('\n'), /\(e\) schedule trigger/);
  assert.match(
    problems(
      'sweep.yml',
      scheduled.replace('schedule:\n    - cron: "0 * * * *"', 'workflow_run:\n    workflows: [x]'),
    ).join('\n'),
    /\(e\) workflow_run trigger/,
  );
  assert.match(
    light(good.replace("labels.*.name, 'ci')", "labels.*.name, 'ci:full')")).join('\n'),
    /\(e\) job lint reacts to the label 'ci:full'/,
  );
  assert.match(
    light(
      good.replace('      - run: npm test', "      - if: github.event.label.name == 'e2e'\n        run: npm test"),
    ).join('\n'),
    /\(e\) job lint reacts to the label 'e2e'/,
  );
  assert.match(
    light(good.replace('      - run: npm test', '      - run: jq \'.name == "ci:full"\'')).join('\n'),
    /\(e\) line \d+ names the label ci:full/,
  );
  assert.deepEqual(labelNames(GATE.replace(/'ci'/g, "'CI'")), ['CI']);
  assert.deepEqual(labelNames("github.event.label.name == 'ci' && 'e2e' != github.event.label.name"), ['ci', 'e2e']);
});
