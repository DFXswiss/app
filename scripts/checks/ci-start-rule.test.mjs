// The CI start rule (CONTRIBUTING.md, "When CI starts"), checked on every workflow under .github/workflows:
//   1. a draft pull request without the label `ci` starts no CI job;
//   2. the label `ci` starts only the light checks; no label starts a heavy suite;
//   3. a pull request that is not a draft starts only the light checks; ready for review starts no light run (leaving
//      draft must not start CI; the light checks of a draft come from the label `ci`);
//   4. heavy suites start only by hand (workflow_dispatch, or workflow_call from such a run);
//   5. a newer commit cancels the CI run of the older one at once.
// Each workflow is parsed with a YAML parser. The rules (a) to (i) below fail the light checks when a change breaks
// the rule: (a) heavy jobs by hand only, (b) light jobs without services, containers, Docker or a browser, (c) the
// draft/label gate and exactly four pull_request types, (d) exactly one cancelling group per pull request (or per ref
// when push-only) for every workflow that is neither deploy nor serialized control, (e) no schedule or workflow_run
// outside control and no label but `ci`, (f) the required and allowed triggers of a light workflow, (g) the pinned
// concurrency of deploy and serialized control workflows, (h) control jobs do control work only, (i) no automatically
// started job starts a workflow, a heavy suite command, services or a container. A new light, control or deploy job must be added to its allowlist here, with the reason in CONTRIBUTING.md.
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
// one. A skipped run arises only on a draft without `ci` and proves nothing. A draft marked Ready by hand keeps it as
// its newest light run, and the A38 guard holds such a Ready for write collaborators, so it can be the deciding check
// of a merge: before merging, someone sets `ci` (CONTRIBUTING.md, "Who merges").
export const GATE =
  "github.event_name != 'pull_request' || !github.event.pull_request.draft || contains(github.event.pull_request.labels.*.name, 'ci')";

// The concurrency group of a light workflow on pull_request: one group per pull request or pushed ref, nothing else
// (a per-event or per-run suffix would let an older run of the same pull request keep running).
export const GROUP = '${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}';

// Today's concurrency of the deploy and serialized control workflows, pinned: a change of group or of
// cancel-in-progress is a decision of its own. The deploys of this repository cancel the run of an older push of their
// branch (newest push wins: an older deploy never goes live after a newer one); auto-release-pr and the A38 guard keep
// one run at a time and never cancel. `job` names a job-level group.
export const PINNED_CONCURRENCY = {
  'dev.yml': { group: 'deploy-dev', cancel: true },
  'stg.yml': { group: 'deploy-stg', cancel: true },
  'prd.yml': { group: 'deploy-prd', cancel: true },
  'handbook-deploy.yaml': { group: 'handbook-deploy', cancel: true },
  'auto-release-pr.yaml': { group: 'auto-release-pr', cancel: false },
  'a38-guard.yml': {
    job: 'guard',
    group:
      "${{ (github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.pr_number == '')) && format('a38-pr-guard-sweep-{0}', github.repository) || format('a38-pr-guard-event-{0}-{1}', github.repository, github.event.workflow_run.head_sha || github.event.issue.number || inputs.pr_number || github.run_id) }}",
    cancel: false,
  },
};

// The only triggers of a light workflow, and the branches its push must name: exactly these three, as a set.
export const LIGHT_EVENTS = ['pull_request', 'push', 'workflow_dispatch', 'workflow_call'];
export const PUSH_BRANCHES = ['develop', 'staging', 'main'];

// The pull_request types of a light workflow, exactly. No `ready_for_review`: the shared CI start rule of the five
// repositories leaves it out (leaving draft must not start CI; the light checks of a draft come from the label `ci`).
// Where a guard acts with an App token, a run started by its own Ready would also make it return Triage or fork pull
// requests to draft without end; this repository's guard acts with secrets.GITHUB_TOKEN, whose Ready starts no run.
// The control workflows keep `ready_for_review`.
export const PR_TYPES = ['opened', 'synchronize', 'reopened', 'labeled'];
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

// The summary jobs of the light workflows: a required check that reports the result of the parts before it, so it must
// also run after a failed part. Its condition is exactly `!cancelled() && (gate)`: `!cancelled()` is true unless the
// workflow run itself was cancelled, so a failed part still runs the summary and fails it, while a run a newer commit
// cancels ends as cancelled instead of a red check. `always() && (gate)` ran the summary on a cancelled run as well and
// made it end `failure` (run 48552670124), so it is refused.
export const SUMMARY_JOBS = {
  'pr.yml': ['build'],
};

// A job condition passes the gate when it is exactly the gate (an ordinary light job), or exactly
// `!cancelled() && (gate)` (a summary job of SUMMARY_JOBS).
export function hasGate(condition, summary = false) {
  const got = normalize(condition);
  const gate = normalize(GATE);
  return summary ? got === `!cancelled() && (${gate})` : got === gate;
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

// A Docker action (`docker/...`) or a Docker image as a step (`docker://<image>`).
const DOCKER_ACTION = /^docker(\/|:\/\/)/i;
// A service started on the runner: `systemctl start`, `service <name> start`, `pg_ctl`.
const SERVICE_START = /\bsystemctl\s+(?:start|restart)\b|\bservice\s+\S+\s+(?:start|restart)\b|\bpg_ctl(?:cluster)?\b/i;

// The concurrency of a workflow or job: its group and its raw cancel-in-progress.
function concurrencyOf(holder) {
  const concurrency = holder?.concurrency;
  if (typeof concurrency === 'object' && concurrency !== null) {
    return { group: concurrency.group, cancel: concurrency['cancel-in-progress'] };
  }
  return { group: concurrency, cancel: undefined };
}
const DOCKER_RUN = /\bdocker(?:-compose|\s+(?:build|buildx|compose|run|load|pull))\b/i;
const BROWSER_ACTION = /^browser-actions\//i;

// The route ownership gate opens no browser only as `playwright test --project=coverage-gate --no-deps`: without
// `--no-deps` it starts the projects it depends on (chromium, e2e-stack/playwright.config.ts), and any other project
// is a browser run.
export function isOwnershipGate(command) {
  const projects = [...command.matchAll(/--project(?:=|\s+)(\S+)/g)].map((match) => match[1]);
  return projects.length === 1 && projects[0] === 'coverage-gate' && /(?:^|\s)--no-deps(?:\s|$)/.test(command);
}

// The scripts of the root package.json: a browser installed through a package script (`npm run synpress:setup`) is
// still a browser.
const PACKAGE_SCRIPTS = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8')).scripts ?? {};

// The package scripts a command calls: `npm run <name>`, `npm <name>` (`npm test`), `yarn <name>`, `pnpm <name>`.
function scriptNames(command) {
  return [...command.matchAll(/\b(?:npm|pnpm|yarn)\s+(?:run(?:-script)?\s+)?([\w:.-]+)/g)].map((match) => match[1]);
}

// A browser: installing one, Puppeteer, Synpress, any `playwright test` command but the route ownership gate, or a
// package script that does one of these (followed through `npm run`, up to five levels). A `run` is split into commands
// at `&&`, `||`, `;`, `|` and new lines (a line continuation joins its lines first).
export function runsBrowser(run, scripts = PACKAGE_SCRIPTS, depth = 0) {
  if (/playwright\s+install|puppeteer|synpress/i.test(run)) return true;
  const commands = run
    .replace(/\\\r?\n/g, ' ')
    .split(/&&|\|\||;|\||\n/)
    .map((command) => command.trim());
  return commands.some((command) => {
    if (/playwright\s+test\b/i.test(command) && !isOwnershipGate(command)) return true;
    if (depth >= 5) return false;
    return scriptNames(command).some(
      (name) => typeof scripts[name] === 'string' && runsBrowser(scripts[name], scripts, depth + 1),
    );
  });
}

// A heavy command or the start of another workflow, which no automatically started job may run.
const WORKFLOW_START = /gh\s+workflow\s+run|\/dispatches\b|gh\s+run\s+rerun/i;
const HEAVY_COMMAND = /npm\s+run\s+(?:test:e2e|e2e:stack|test:all)|e2e-stack\/scripts\/|scripts\/e2e-test\.sh/i;

// Control steps do control work only: no package manager, Node, make or Docker, and only these actions per file.
const CONTROL_TOOL = /(?:^|[\s;&|(`])(?:npm|npx|node|yarn|pnpm|make|docker|docker-compose)(?=\s|$)/m;
export const CONTROL_ACTIONS = {
  'a38-guard.yml': ['DFXswiss/agent/.github/actions/a38-guard'],
  'a38-pr-event.yml': [],
  'auto-release-pr.yaml': ['actions/checkout'],
  'ci-on-ready.yaml': [],
  'release-source-branch.yml': ['actions/checkout'],
};

// The exact concurrency group of a workflow that is neither deploy nor serialized control.
export const PUSH_GROUP = '${{ github.workflow }}-${{ github.ref }}';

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

  // (b) A light job uses no service container, no job container, no Docker and no browser.
  for (const [id, job] of jobs) {
    if (!light.includes(id)) continue;
    if (job.services) fail('b', `light job ${id} has services`);
    if (job.container) fail('b', `light job ${id} has a container`);
    if (typeof job.uses === 'string') fail('b', `light job ${id} calls the workflow ${job.uses}`);
    for (const step of job.steps ?? []) {
      const label = step.name ?? (typeof step.run === 'string' ? step.run.split('\n')[0] : step.uses);
      if (typeof step.uses === 'string' && DOCKER_ACTION.test(step.uses)) {
        fail('b', `light job ${id} uses the Docker action ${step.uses}`);
      }
      if (typeof step.run === 'string' && SERVICE_START.test(step.run)) {
        fail('b', `light job ${id} starts a service in step "${label}"`);
      }
      if (typeof step.uses === 'string' && BROWSER_ACTION.test(step.uses)) {
        fail('b', `light job ${id} uses the browser action ${step.uses}`);
      }
      if (typeof step.run === 'string' && DOCKER_RUN.test(step.run)) {
        fail('b', `light job ${id} runs Docker in step "${label}"`);
      }
      if (typeof step.run === 'string' && runsBrowser(step.run)) {
        fail('b', `light job ${id} runs a browser in step "${label}"`);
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
    const summaries = SUMMARY_JOBS[name] ?? [];
    for (const [id, job] of gated) {
      if (summaries.includes(id)) {
        if (!hasGate(job.if, true)) {
          fail('c', `summary job ${id} must have exactly the condition !cancelled() && (gate of the CI start rule)`);
        }
      } else if (!hasGate(job.if)) {
        fail('c', `job ${id} lacks the draft/label gate of the CI start rule`);
      }
    }
  }

  // (d) A newer commit cancels the run of the older one: every workflow on pull_request or push that is neither deploy
  // nor serialized control (control included) has exactly one group per pull request, or per ref when push-only.
  const pushed = 'push' in on;
  if ((prTriggered || pushed) && !(name in DEPLOY) && !(name in SERIALIZED_CONTROL)) {
    const { group, cancel } = concurrencyOf(workflow);
    const expected = prTriggered ? GROUP : PUSH_GROUP;
    if (typeof group !== 'string') {
      fail('d', 'no workflow-level concurrency group');
    } else if (normalize(group) !== normalize(expected)) {
      fail('d', `the concurrency group must be exactly ${expected}`);
    }
    if (cancel !== true) fail('d', 'concurrency has no cancel-in-progress: true');
  }
  // (g) Deploy and serialized control workflows keep today's group and cancel-in-progress.
  const pinned = PINNED_CONCURRENCY[name];
  if (name in DEPLOY || name in SERIALIZED_CONTROL || pinned) {
    if (!pinned) {
      fail('g', 'a deploy or serialized control workflow without a pinned concurrency');
    } else {
      const holder = pinned.job ? workflow?.jobs?.[pinned.job] : workflow;
      const { group, cancel: rawCancel } = concurrencyOf(holder);
      const cancel = rawCancel ?? false;
      if (normalize(group) !== normalize(pinned.group)) fail('g', `the concurrency group is not ${pinned.group}`);
      if (cancel !== pinned.cancel) fail('g', `cancel-in-progress must stay ${pinned.cancel}`);
    }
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

  // (f) A light workflow starts only on pull_request (behind the gate), on a push of develop, staging or main, or by
  // hand; pull_request_target runs outside the control allowlist nowhere.
  if (light.length > 0) {
    for (const event of events) {
      if (!LIGHT_EVENTS.includes(event)) {
        fail('f', `light workflow starts on ${event}; only ${LIGHT_EVENTS.join(', ')}`);
      }
    }
    if (!('workflow_dispatch' in on)) fail('f', 'light workflow lacks workflow_dispatch');
    if (!('push' in on)) fail('f', 'light workflow lacks push of develop, staging or main');
    if ('push' in on) {
      const push = on.push;
      const branches = push?.branches;
      const listed = new Set(Array.isArray(branches) ? branches : []);
      const exact =
        Array.isArray(branches) &&
        branches.length === listed.size &&
        listed.size === PUSH_BRANCHES.length &&
        PUSH_BRANCHES.every((b) => listed.has(b));
      if (!exact) fail('f', `push must list exactly the branches ${PUSH_BRANCHES.join(', ')}`);
      for (const key of Object.keys(push ?? {})) {
        if (!['branches', 'paths', 'paths-ignore'].includes(key)) fail('f', `push has ${key}`);
      }
    }
  }
  if ('pull_request_target' in on && control.length === 0) {
    fail('f', 'pull_request_target outside the control allowlist');
  }

  // (h) Control jobs do control work only: no npm, npx, node, yarn, pnpm, make or Docker in a step, and only the
  // actions the file uses today.
  for (const [id, job] of jobs) {
    if (!control.includes(id)) continue;
    const actions = CONTROL_ACTIONS[name] ?? [];
    for (const step of job.steps ?? []) {
      if (typeof step.run === 'string' && CONTROL_TOOL.test(step.run)) {
        fail('h', `control job ${id} runs a build or test tool in step "${step.name ?? step.run.split('\n')[0]}"`);
      }
      if (typeof step.uses === 'string' && !actions.includes(step.uses.split('@')[0])) {
        fail('h', `control job ${id} uses ${step.uses}, which is not in its allowlist`);
      }
    }
  }

  // (i) No automatically started job (light, control or deploy) starts another workflow, runs a heavy suite command or
  // has services or a container.
  if (automatic.length > 0) {
    for (const [id, job] of jobs) {
      if (job.services) fail('i', `job ${id} starts automatically and has services`);
      if (job.container) fail('i', `job ${id} starts automatically and has a container`);
      if (typeof job.uses === 'string' && !light.includes(id)) {
        fail('i', `job ${id} starts automatically and calls the workflow ${job.uses}`);
      }
      for (const step of job.steps ?? []) {
        if (typeof step.run !== 'string') continue;
        const label = step.name ?? step.run.split('\n')[0];
        if (WORKFLOW_START.test(step.run)) fail('i', `job ${id} starts a workflow in step "${label}"`);
        if (HEAVY_COMMAND.test(step.run) || runsBrowser(step.run)) {
          fail('i', `job ${id} runs a heavy suite command in step "${label}"`);
        }
      }
    }
  }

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
  for (const [file, ids] of Object.entries(SUMMARY_JOBS)) {
    for (const id of ids) assert.ok(LIGHT[file]?.includes(id), `${file} summary job ${id} is a light job`);
  }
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
  '    types: [opened, synchronize, reopened, labeled]',
  '  push:',
  '    branches: [develop, staging, main]',
  '  workflow_dispatch:',
  'concurrency:',
  `  group: ${GROUP}`,
  '  cancel-in-progress: true',
  'jobs:',
  gatedJob('lint'),
].join('\n');

test('a compliant light workflow has no problem', () => {
  assert.deepEqual(light(good), []);
  assert.deepEqual(light(good.replace(`if: ${GATE}`, `if: \${{ ${GATE.replace(/ \|\| /g, '  ||\n      ')} }}`)), []);
});

test('(c) a summary job needs exactly !cancelled() && (gate); always() and the bare gate fail', () => {
  // `build` is the summary job of pr.yml (SUMMARY_JOBS).
  const withSummary = (condition) =>
    `${good}  build:\n    needs: [lint]\n    if: ${condition}\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n`;
  assert.deepEqual(light(withSummary(`\${{ !cancelled() && (${GATE}) }}`)), []);
  assert.match(
    light(withSummary(`always() && (${GATE})`)).join('\n'),
    /\(c\) summary job build must have exactly the condition !cancelled\(\)/,
  );
  assert.match(light(withSummary(GATE)).join('\n'), /\(c\) summary job build must have exactly/);
  assert.match(light(withSummary('${{ !cancelled() }}')).join('\n'), /\(c\) summary job build must have exactly/);
  // An ordinary light job keeps the bare gate; `!cancelled()` or `always()` around it fails there.
  assert.match(
    light(good.replace(`if: ${GATE}`, `if: \${{ !cancelled() && (${GATE}) }}`)).join('\n'),
    /\(c\) job lint lacks/,
  );
  assert.match(light(good.replace(`if: ${GATE}`, `if: always() && (${GATE})`)).join('\n'), /\(c\) job lint lacks/);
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
  assert.match(
    light(good.replace('      - run: npm test', '      - uses: docker://postgres:16')).join('\n'),
    /\(b\) light job lint uses the Docker action docker:\/\/postgres:16/,
  );
  for (const run of ['sudo systemctl start postgresql', 'sudo service postgresql start', 'pg_ctl -D /tmp/db start']) {
    assert.match(light(good.replace('npm test', run)).join('\n'), /\(b\) light job lint starts a service/, run);
  }
  assert.deepEqual(light(good.replace('npm test', 'echo "the service starts later"')), []);
});

test('(b) a light job with a browser fails; the route ownership gate passes', () => {
  for (const run of [
    'npx playwright install --with-deps chromium',
    'npx playwright test --project=chromium',
    'npx playwright test',
    'node scripts/puppeteer-shot.js',
    // A browser installed or started through a package script of package.json.
    'npm run synpress:setup',
    'npm run synpress:install-chrome',
    'npm run test:e2e:local',
    'npm ci && npm run test:e2e:metamask',
  ]) {
    assert.match(light(good.replace('npm test', run)).join('\n'), /\(b\) light job lint runs a browser/, run);
  }
  // Package scripts are followed through `npm run`, `yarn` and `pnpm`; scripts without a browser pass.
  const scripts = {
    e2e: 'npm run prepare-e2e && echo done',
    'prepare-e2e': 'yarn browsers',
    browsers: 'npx playwright install chromium',
    lint: 'eslint .',
  };
  assert.equal(runsBrowser('npm run e2e', scripts), true);
  assert.equal(runsBrowser('pnpm browsers', scripts), true);
  assert.equal(runsBrowser('npm run lint && npm test', scripts), false);
  for (const run of [
    'npm run lint',
    'npm test',
    'npm run format:md:check',
    'npm run build:dev',
    'npm run widget:dev',
  ]) {
    assert.equal(runsBrowser(run), false, run);
  }
  assert.match(
    light(good.replace('      - run: npm test', '      - uses: browser-actions/setup-chrome@v1')).join('\n'),
    /\(b\) .*browser action/,
  );
  assert.deepEqual(light(good.replace('npm test', 'npx playwright test --project=coverage-gate --no-deps')), []);
  // Only `--project=coverage-gate --no-deps` alone is exempt, command by command.
  for (const run of [
    'npx playwright test --project=coverage-gate --reporter=list',
    'npx playwright test --project=coverage-gate --project=chromium --no-deps',
    'npx playwright test --project=coverage-gate --no-deps --reporter=list && npx playwright test',
    'npx playwright test --project=coverage-gate-full --no-deps',
    'npx playwright test --project coverage-gate --no-deps; npx playwright test --project=chromium',
    'npx playwright test --project=coverage-gate --no-deps | tee log || npx playwright test',
    'npx playwright test --project=coverage-gate \\\n  --reporter=list',
  ]) {
    assert.equal(runsBrowser(run), true, run);
  }
  for (const run of [
    'npx playwright test --project=coverage-gate --no-deps --reporter=list',
    'npx playwright test --project coverage-gate --no-deps',
    'npm ci --no-audit --no-fund\nnpx playwright test --project=coverage-gate --no-deps --reporter=list',
    'npx playwright test --project=coverage-gate \\\n  --no-deps --reporter=list',
  ]) {
    assert.equal(runsBrowser(run), false, run);
  }
  assert.match(
    light(
      good.replace('npm test', 'npx playwright test --project=coverage-gate --reporter=list && npx playwright test'),
    ).join('\n'),
    /\(b\) light job lint runs a browser/,
  );
});

test('(h) control jobs run no build or test tool and only their pinned actions', () => {
  const signal = (step) =>
    `on:\n  pull_request:\n    types: [opened]\nconcurrency:\n  group: ${GROUP}\n  cancel-in-progress: true\njobs:\n  event:\n    runs-on: ubuntu-latest\n    steps:\n${step}`;
  assert.deepEqual(problems('a38-pr-event.yml', signal('      - run: echo "pull request"\n')), []);
  assert.match(
    problems('a38-pr-event.yml', signal('      - run: npm ci && npm test\n')).join('\n'),
    /\(h\) control job event runs a build or test tool/,
  );
  assert.match(
    problems('a38-pr-event.yml', signal('      - run: |\n          git fetch\n          docker build .\n')).join('\n'),
    /\(h\) control job event runs a build or test tool/,
  );
  assert.match(
    problems('a38-pr-event.yml', signal('      - uses: actions/setup-node@v4\n')).join('\n'),
    /\(h\) control job event uses actions\/setup-node@v4/,
  );
});

test('(i) no automatically started job starts a workflow, a heavy suite, services or a container', () => {
  const release = (extra, step) =>
    `on:\n  push:\n    branches: [develop]\nconcurrency:\n  group: auto-release-pr\n  cancel-in-progress: false\njobs:\n  create-release-pr:\n    runs-on: ubuntu-latest\n${extra}    steps:\n      - run: ${step}\n`;
  assert.deepEqual(problems('auto-release-pr.yaml', release('', 'gh pr list')), []);
  for (const step of [
    'gh workflow run full-stack-e2e.yml',
    'gh api -X POST repos/x/y/actions/workflows/e2e.yml/dispatches',
    'gh run rerun 123',
  ]) {
    assert.match(
      problems('auto-release-pr.yaml', release('', step)).join('\n'),
      /\(i\) job create-release-pr starts a workflow/,
    );
  }
  assert.match(
    problems('auto-release-pr.yaml', release('', 'bash e2e-stack/scripts/run.sh')).join('\n'),
    /\(i\) .*heavy suite command/,
  );
  const deploy = (extra) =>
    `on:\n  push:\n    branches: [develop]\nconcurrency:\n  group: deploy-dev\n  cancel-in-progress: true\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n${extra}    steps:\n      - run: echo\n`;
  assert.deepEqual(problems('dev.yml', deploy('')), []);
  assert.match(
    problems('dev.yml', deploy('    services:\n      db:\n        image: postgres:16\n')).join('\n'),
    /\(i\) job deploy starts automatically and has services/,
  );
  assert.match(
    problems('dev.yml', deploy('    uses: ./.github/workflows/full-stack-e2e.yml\n')).join('\n'),
    /\(i\) job deploy starts automatically and calls the workflow/,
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
    light(good.replace('reopened, labeled]', 'reopened, labeled, unlabeled]')).join('\n'),
    /\(c\) pull_request types/,
  );
  // `ready_for_review` re-added (leaving draft would start CI) and `labeled` dropped both fail.
  assert.match(
    light(good.replace('reopened, labeled]', 'reopened, ready_for_review, labeled]')).join('\n'),
    /\(c\) pull_request types/,
  );
  assert.match(light(good.replace('reopened, labeled]', 'reopened]')).join('\n'), /\(c\) pull_request types/);
  assert.match(
    light(good.replace('    types: [opened, synchronize, reopened, labeled]\n', '')).join('\n'),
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
    /\(d\) the concurrency group must be exactly/,
  );
  // Control workflows on pull_request get no exemption, and a push-only workflow is grouped per ref.
  const signal = (group) =>
    `on:\n  pull_request:\n    types: [opened]\nconcurrency:\n  group: ${group}\n  cancel-in-progress: true\njobs:\n  event:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n`;
  assert.deepEqual(problems('a38-pr-event.yml', signal(GROUP)), []);
  assert.match(
    problems('a38-pr-event.yml', signal(`${GROUP}-\${{ github.run_id }}`)).join('\n'),
    /\(d\) the concurrency group must be exactly/,
  );
  const pushOnly = (group) =>
    `on:\n  push:\n    branches: [develop]\nconcurrency:\n  group: ${group}\n  cancel-in-progress: true\njobs:\n  event:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n`;
  assert.deepEqual(problems('a38-pr-event.yml', pushOnly(PUSH_GROUP)), []);
  assert.match(
    problems('a38-pr-event.yml', pushOnly(GROUP)).join('\n'),
    /\(d\) the concurrency group must be exactly \$\{\{ github.workflow \}\}-\$\{\{ github.ref \}\}/,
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
});

test('(f) a light workflow starts only on gated pull_request, push of develop/staging/main and by hand', () => {
  assert.deepEqual(light(good.replace('  push:\n', '  workflow_call:\n  push:\n')), []);
  assert.match(
    light(good.replace('  workflow_dispatch:\n', '')).join('\n'),
    /\(f\) light workflow lacks workflow_dispatch/,
  );
  assert.match(
    light(good.replace('  push:\n    branches: [develop, staging, main]\n', '')).join('\n'),
    /\(f\) light workflow lacks push/,
  );
  assert.match(
    light(good.replace('  push:\n    branches: [develop, staging, main]', '  push:')).join('\n'),
    /\(f\) push must list exactly the branches/,
  );
  assert.match(
    light(good.replace('branches: [develop, staging, main]', 'branches: [develop, feature]')).join('\n'),
    /\(f\) push must list exactly the branches/,
  );
  for (const branches of [
    '[main]',
    '[develop]',
    '[develop, staging]',
    '[develop, staging, main, feature]',
    '[develop, develop, main]',
  ]) {
    assert.match(
      light(good.replace('branches: [develop, staging, main]', `branches: ${branches}`)).join('\n'),
      /\(f\) push must list exactly the branches/,
      branches,
    );
  }
  assert.deepEqual(light(good.replace('branches: [develop, staging, main]', 'branches: [main, develop, staging]')), []);
  assert.deepEqual(
    light(
      good.replace(
        'branches: [develop, staging, main]',
        "branches: [develop, staging, main]\n    paths-ignore: ['**.md']",
      ),
    ),
    [],
  );
  assert.match(
    light(
      good.replace('branches: [develop, staging, main]', 'branches: [develop, staging, main]\n    tags: [v*]'),
    ).join('\n'),
    /\(f\) push has tags/,
  );
  assert.match(
    light(good.replace('  push:\n', '  issue_comment:\n    types: [created]\n  push:\n')).join('\n'),
    /\(f\) light workflow starts on issue_comment/,
  );
  assert.match(
    light(good.replace('  pull_request:', '  pull_request_target:')).join('\n'),
    /\(f\) light workflow starts on pull_request_target/,
  );
  assert.match(
    problems('other.yml', 'on:\n  pull_request_target:\n    types: [opened]\njobs: {}\n').join('\n'),
    /\(f\) pull_request_target outside the control allowlist/,
  );
});

test('(g) deploy and serialized control workflows keep their pinned concurrency', () => {
  const deploy = (group, cancel) =>
    `on:\n  push:\n    branches: [develop]\nconcurrency:\n  group: ${group}\n  cancel-in-progress: ${cancel}\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n`;
  assert.deepEqual(
    problems('dev.yml', deploy('deploy-dev', true)).filter((p) => p.includes('(g)')),
    [],
  );
  assert.match(problems('dev.yml', deploy('deploy-dev', false)).join('\n'), /\(g\) cancel-in-progress must stay true/);
  assert.match(
    problems('dev.yml', deploy('deploy-dev-${{ github.ref }}', true)).join('\n'),
    /\(g\) the concurrency group/,
  );
  const release = (cancel) =>
    `on:\n  push:\n    branches: [develop]\nconcurrency:\n  group: auto-release-pr\n  cancel-in-progress: ${cancel}\njobs:\n  create-release-pr:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n`;
  assert.deepEqual(problems('auto-release-pr.yaml', release(false)), []);
  assert.match(problems('auto-release-pr.yaml', release(true)).join('\n'), /\(g\) cancel-in-progress must stay false/);
  assert.deepEqual(labelNames("github.event.label.name == 'ci' && 'e2e' != github.event.label.name"), ['ci', 'e2e']);
});
