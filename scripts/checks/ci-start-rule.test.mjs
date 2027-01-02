// The CI start rule, checked on every workflow under .github/workflows. The rule is in the A38 method
// (https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#start-and-budget-of-the-checks), the facts of this
// repository are in CONTRIBUTING.md, "CI start rule":
//   1. the rule covers every run of a pull request that takes a runner; the label `ci` does not lift it;
//   2. the Hub of agent.dfx.swiss dispatches the light checks (draft or not, without the label `ci`); no
//      workflow of this repository is that gate any more, and the retired workflows (RETIRED_WORKFLOWS) stay gone;
//   3. the release pull requests develop -> staging and staging -> main of this repository are an exception: they
//      keep the light checks (and their control workflow) automatically; the pull requests of measuring runs are
//      another exception of the A38 method, whose light checks the Hub starts, no workflow of this repository;
//   4. no heavy check runs in the CI, neither automatically nor by hand: the heavy test runs take place outside it (the
//      nightly measuring run and scripts/test-runs/start.js), and a check here may only judge whether their result rows
//      meet the criteria; the security scans (CodeQL and npm audit) are such test runs; the visual baselines are made
//      outside it too (scripts/visual/render.mjs);
//   5. closing the pull request cancels its CI run as a newer commit does (a canceller per light
//      workflow, without a runner), within the limits that CONTRIBUTING.md lists: skip
//      instructions in a commit message (the trailer skip-checks: true included), the close of a conflicted pull
//      request, a release pull request that a newer commit leaves conflicted (GitHub starts no pull_request run then,
//      so its older run goes on), and a branch from before this rule until develop is merged into it;
//      deploy workflows keep their serialization, and a running release gate is never cancelled.
// Each workflow is parsed with a YAML parser. The rules (a) to (n), (q), (r), (t) to (w) and (z) below fail the light
// checks when a change breaks the rule: (a) no heavy check in any workflow, whatever starts it, and no install that asks for a dependency audit, (b) light jobs without services, containers, Docker, a browser or a build of the app or the widget, (c) the light gate
// on every light job, (d) the concurrency groups (light group per head branch, canceller group equal to it, per pull
// request or per ref otherwise), (e) no schedule or workflow_run outside control and no label but `ci`, (f) the triggers
// and dispatch inputs of a light workflow, (g) the pinned concurrency of deploy and serialized control workflows, (h)
// control jobs do control work only, (i) no automatically started job starts a workflow, a heavy suite command,
// services or a container, nor, outside a deploy, a build of the app or the widget, (j) every job that a pull-request event can start is release-pull-request-only, the release
// gate's, a canceller's or `if: false`, (k) the same, evaluated: no job condition is true for any simulated event of an
// ordinary pull request before Review 1, (l) the release gate as pinned, and no skipped or canceller job carries a
// required check name, (m) CONTRIBUTING.md keeps the pinned sentences of the rule, lists their topics and names no
// decision date in the rule's sections, (n) the light checks run side by side, (q) every job condition and every light first-step condition is, on its raw
// value, at most exactly one `${{ … }}`, (r) Release source branch is no required check of the lifecycle or A38, (t)
// every workflow has exactly its allowlisted triggers, none starts on status, check_suite, check_run or merge_group,
// and no retired workflow comes back, (u) every canceller is ignored by pr-guard.json and excluded by a38.json, (v)
// lifecycle.light_workflows of pr-guard.json is exactly the light workflows the Hub dispatches after Review 1, (w) no
// reason of an exclusion in a38.json is over the limit of the A38 policy, (z) the stable control workflows are pinned as whole files by the SHA-256 of their normalised text.
// The commands of a step are judged with those of the package scripts and shell scripts it calls (commandsOf).
// A new light, control, canceller or deploy job must be added to its allowlist here, with the reason in
// CONTRIBUTING.md.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';

const root = new URL('../../', import.meta.url);
const workflowsDir = new URL('.github/workflows/', root);

// Light: format, lint, type check and unit tests without a build, service container, database, browser or Docker,
// normally under about 5 minutes. They start on a dispatch of the Hub after Review 1 (or of a person) and on a push of
// develop or main (Default CI budget: a push of staging is checked by its deploy workflow, and a release pull request
// shows the checks of the push run of its head).
export const LIGHT = {
  'pr.yml': ['lint', 'types', 'tests-1', 'tests-2', 'tests-3', 'build'],
};

// The jobs of a light workflow that set its commit statuses on the head of a dispatch into develop, because GitHub
// counts no check run of a dispatch: announce (pending, first) and report (the result, last, also after a red or
// cancelled job). They are no light checks: no code of the pull request may run with their right to write statuses, and
// a skipped or failed one must never read as a passed check. So each is pinned as a whole, by the SHA-256 of its parsed
// content (jobSha256), and the rules for light jobs leave them out.
export const STATUS_JOBS = {
  'pr.yml': {
    announce: 'bef178b6e9cd8d830427517328d1e55d8a17b1e13fb5324b05d38ade6c03b89f',
    report: 'bb03364841ddb49080b9c00b1067ead6b7b6c8e5a2bb5841e13328d1c5c38ebe',
  },
};
export const jobSha256 = (job) => createHash('sha256').update(sortedJson(job)).digest('hex');
// The jobs of a parsed workflow without these.
export const checkedJobs = (name, workflow) =>
  Object.entries(workflow?.jobs ?? {}).filter(([id]) => !(id in (STATUS_JOBS[name] ?? {})));

// Control: no build and no test.
export const CONTROL = {
  'auto-release-pr.yaml': ['create-release-pr'],
  'release-source-branch.yml': ['release-source'],
  'release-gate-main.yml': ['evaluate'],
};

// The release gate into main (stage 3 of the A38 test and review protocol, CONTRIBUTING.md "Test and review
// protocol"): a control workflow `release gate` that sets the commit status `release gate` on the head of the release
// pull request staging -> main, and one status `release gate / <item>` per review and list (the test runs, the response times; no name of the gate - its workflow, jobs and statuses - carries the protocol's code name). The required check
// of main is the status `release gate`, never a job: a skipped job counts as passed, a status that was never set does
// not, so no job of any workflow is named like one of its statuses. Its only trigger is pull_request into main (opened,
// synchronize, reopened): no schedule, no comment and no start by hand; a person re-runs the newest run after the release
// records. Its one job evaluate runs only for the release pull request staging -> main. It has no workflow-level
// concurrency group (a skipped run would enter it); evaluate has one job-level group for all release pull
// requests without cancel-in-progress.
export const RELEASE_GATE = {
  file: 'release-gate-main.yml',
  job: 'evaluate',
  name: 'release gate',
  context: 'release gate',
};
// The items of the release gate, each with a status of its own.
export const RELEASE_GATE_ITEMS = ['test runs', 'release review', 'Cloudflare security review', 'response times'];
// The calls that judge the two lists.
export const RELEASE_GATE_LISTS = [
  'judge_list test-runs scripts/test-runs/check.js',
  'judge_list response-times scripts/response-times/check.js',
];
// The two lines with which the release gate judges the lists: the TypeScript compiler alone, pinned by the hash of the
// lock file and without install scripts, and the check of the default branch, which starts and measures nothing. No other
// tool runs there (h).
export const RELEASE_GATE_TOOL_LINES = [
  'env -u GH_TOKEN npm ci --prefix "$tool" --ignore-scripts --no-audit --no-fund',
  'report="$(env -u GH_TOKEN node "${tool}/${script}" --root "$data")" || code=$?',
];
export const RELEASE_GATE_BASES = ['main'];
export const RELEASE_GATE_GROUP = 'release-gate-main';
// No right to runs (actions): the gate reads, cancels, starts and re-runs none, its own included;
// a pending gate ends its run normally and the status `release gate` carries the verdict.
export const RELEASE_GATE_JOB_PERMISSIONS = {
  contents: 'read',
  issues: 'read',
  'pull-requests': 'read',
  statuses: 'write',
};
// Control workflows on pull_request that run only for the release pull requests.
export const RELEASE_ONLY_CONTROL = ['release-source-branch.yml'];

// The workflows the Hub of agent.dfx.swiss replaced (ADR-871 section 7 phase 3 of DFXswiss/agent): the A38 guard and
// its pull request signal (the check run agent/approval judges A38, Draft/Ready are the author's) and the gate
// of the CI start rule (the Hub dispatches the light checks). No file of these names may come back, no
// workflow may carry one of their names, and no workflow_run may list one: it would never start, or start on a copy.
export const RETIRED_WORKFLOWS = {
  'a38-guard.yml': 'dfx pr guard',
  'a38-pr-event.yml': 'a38 pr event',
  'ci-after-review-1.yml': 'ci after review 1',
};
export const RETIRED_NAMES = Object.values(RETIRED_WORKFLOWS);

// The heavy work that ran in the CI, by file and name: the heavy checks, and the update of the visual baselines with its
// canceller. None of them may come back.
export const REMOVED_HEAVY = {
  'full-stack-e2e.yml': 'full-stack e2e',
  'visual.yml': 'visual regression',
  'handbook-check.yaml': 'handbook build check',
  'codeql.yml': 'codeql advanced',
  'pr-review-bot.yml': 'pr review bot',
  'visual-update.yml': 'visual baselines update',
  'heavy-cancel-visual-update.yml': 'cancel visual baselines update',
};
// The job-level concurrency of every job of a light workflow, (n): a group of its own, so the light checks run side by
// side.
export const lightRunner = (id) => ({ group: `light-\${{ github.run_id }}-${id}`, queue: 'max' });

// The cancellers: on a push of a branch and when a pull request is closed, each enters the concurrency group of its
// target workflow for that branch and cancels the older run; its only job is skipped by CANCEL_IF, false on both of its
// triggers. A pull request whose head is develop, staging, main or a fork's branch is keyed by its number, so closing
// it cancels no run of a branch of this repository (a release pull request's own light run has that key).
export const CANCEL_KEY =
  "github.event_name == 'pull_request' && (github.event.pull_request.head.repo.full_name == github.repository && github.base_ref == 'develop' && github.head_ref != 'develop' && github.head_ref != 'staging' && github.head_ref != 'main' && github.head_ref || format('pr:{0}', github.event.pull_request.number)) || github.ref_name";
export const CANCEL_IF = "github.event_name != 'push' && github.event_name != 'pull_request'";
export const CANCELLERS = {
  'light-cancel-pr-ci.yml': { target: 'pr.yml', jobs: ['cancel'] },
};
// The group a canceller of a target must have.
export const cancelGroupOf = (target) => `${LIGHT_PREFIX[target]}-\${{ ${CANCEL_KEY} }}`;
// The triggers of a canceller: a push of every branch but develop, staging and main, and a closed pull request. The
// push runs of the light checks on those branches share the group.
export const cancelTriggers = () => ({
  push: { 'branches-ignore': ['develop', 'staging', 'main'] },
  pull_request: { types: ['closed'] },
});

// Deploy: build and publish an environment on a push of its branch; they keep their own serialization.
export const DEPLOY = {
  'dev.yml': ['lint', 'build', 'deploy'],
  'stg.yml': ['lint', 'build', 'deploy', 'verify'],
  'prd.yml': ['verify', 'build-app', 'build-widget', 'deploy'],
  'handbook-deploy.yaml': ['build-and-deploy'],
};

// Control workflows on push that are serialized by design (cancel-in-progress: false), with the reason.
export const SERIALIZED_CONTROL = {
  'auto-release-pr.yaml': 'one run at a time, so two pushes can never open two release pull requests',
};

// The check names a branch protection or the Hub's gate may require: every light job, the release policy, the gate's
// check run agent/approval and the release gate. A skipped job reports success under its name, so a job that is always
// skipped (a canceller, `if: false`) never carries one of them.
export const REQUIRED_CHECK_NAMES = [
  'Lint and Markdown format',
  'Type check and route ownership',
  'Unit tests',
  'Unit tests, part 1 of 3',
  'Unit tests, part 2 of 3',
  'Unit tests, part 3 of 3',
  'Build app',
  'Build widget',
  'Release gate tests',
  'Build and test',
  'Release source branch',
  'agent/approval',
  'release gate',
];

// A release pull request: develop -> staging or staging -> main, head in this repository.
export const RELEASE_PR =
  "github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository && ((github.base_ref == 'staging' && github.head_ref == 'develop') || (github.base_ref == 'main' && github.head_ref == 'staging'))";
export const PUSH_CLAUSE =
  "github.event_name == 'push' && (github.ref == 'refs/heads/develop' || github.ref == 'refs/heads/staging' || github.ref == 'refs/heads/main')";
// A dispatch always runs its light jobs: their first step fails, before any checkout, when the branch moved after the
// gate's check (fail closed; a skipped required check would count as passed).
export const DISPATCH_CLAUSE = "github.event_name == 'workflow_dispatch'";
// The first step of every light job. GitHub's expressions compare strings case-insensitively, so the job condition
// RELEASE_PR also lets a same-repo branch `Develop` into staging (or `Staging` into main) through; this step compares
// head ref, base ref and head repository case-sensitively in bash and fails every other pull_request run, and it fails
// a dispatch whose branch moved after the gate's check.
export const STALE_RUN_LINES = [
  'if [ "$EVENT" = workflow_dispatch ]; then',
  '  if [ "$HEAD_INPUT" != "$GITHUB_SHA" ]; then',
  '    echo "::error::The branch moved after the gate\'s check (dispatched for ${HEAD_INPUT}, the branch is at ${GITHUB_SHA}); the new head needs its own dispatch."',
  '    exit 1',
  '  fi',
  '  exit 0',
  'fi',
  'if [ "$HEAD_REPO" = "$REPO" ] && { { [ "$BASE_REF" = staging ] && [ "$HEAD_REF" = develop ]; } || { [ "$BASE_REF" = main ] && [ "$HEAD_REF" = staging ]; }; }; then',
  '  exit 0',
  'fi',
  'echo "::error::Not a release pull request (head ${HEAD_REPO}:${HEAD_REF} into ${BASE_REF}, compared case-sensitively); light checks start only after Review 1."',
  'exit 1',
];
export const STALE_STEP = {
  name: 'Stop unless this run may start',
  if: "github.event_name == 'workflow_dispatch' || github.event_name == 'pull_request'",
  env: {
    EVENT: '${{ github.event_name }}',
    HEAD_INPUT: '${{ inputs.head }}',
    HEAD_REF: '${{ github.head_ref }}',
    BASE_REF: '${{ github.base_ref }}',
    HEAD_REPO: '${{ github.event.pull_request.head.repo.full_name }}',
    REPO: '${{ github.repository }}',
  },
  run: STALE_RUN_LINES.join('\n'),
};
// The first step as it stands in pr.yml (with its comment), for the mutations and the small light workflows.
export const STALE_YAML = [
  '      # CI start rule: this step fails, before any checkout, a dispatch for a head that is no longer the tip of the',
  "      # branch, and a pull_request run that is no release pull request when compared case-sensitively (GitHub's",
  '      # expressions compare case-insensitively, so a branch `Develop` into staging passes the job condition). Failing,',
  '      # not skipping: a skipped required check counts as passed. It costs a runner for seconds, only in those cases.',
  `      - name: ${STALE_STEP.name}`,
  `        if: ${STALE_STEP.if}`,
  '        env:',
  ...Object.entries(STALE_STEP.env).map(([name, value]) => `          ${name}: ${value}`),
  '        run: |',
  ...STALE_RUN_LINES.map((line) => `          ${line}`),
  '',
  '',
].join('\n');
// The line that follows it in the summary job of PR CI.
const SUMMARY_STEP = '      - name: Require the type check and every part of the unit tests\n';
// Whether a step is exactly STALE_STEP.
export const isStaleStep = (step) =>
  step?.name === STALE_STEP.name &&
  normalize(step.if) === normalize(STALE_STEP.if) &&
  sortedJson(step.env) === sortedJson(STALE_STEP.env) &&
  String(step.run ?? '').trim() === STALE_STEP.run &&
  // Exactly these keys: continue-on-error (also as an expression), shell (`true {0}`), timeout-minutes or
  // working-directory would let a moved branch pass.
  sortedJson(Object.keys(step)) === sortedJson(STALE_STEP_KEYS);
export const STALE_STEP_KEYS = ['name', 'if', 'env', 'run'];
// Nothing around the first step may change how it runs: no `defaults` (a `shell: 'true {0}'` would neutralise it) at
// workflow or job level, and the inherited `env` is exactly this map, names and values (BASH_ENV, ENV, SHELLOPTS,
// BASHOPTS, BASH_FUNC_* or PATH would change what bash runs). The light jobs carry no `env` of their own.
export const LIGHT_WORKFLOW_ENV = { 'pr.yml': { NODE_VERSION: '24.x' } };
export const LIGHT_JOB_ENV = {};
// The actions a light job may use, exactly with their refs. Any other action could run a `pre:` hook (JS `runs.pre`,
// container `pre-entrypoint`) before the fail-closed first step and write BASH_ENV or PATH through $GITHUB_ENV or
// $GITHUB_PATH, or start a container (`runs.using: docker`); local actions and `docker://` images included.
// GitHub's own cache actions restore and save in a step each. actions/cache itself is missing: it saves in a post step,
// after the code of the repository ran.
export const LIGHT_ACTIONS = {
  'pr.yml': ['actions/checkout@v7', 'actions/setup-node@v7', 'actions/cache/restore@v6', 'actions/cache/save@v6'],
};
// The runner of every light job, exactly: another runner (a self-hosted one with its own environment) could change how
// the fail-closed first step runs. That step's whole `run` text is pinned by STALE_STEP (exact equality after trimming),
// so an early `exit 0` on GITHUB_ACTIONS or RUNNER_OS, or a conditional `exit 1`, fails the test.
export const LIGHT_RUNS_ON = 'ubuntu-latest';
// A later step of a light job may not run after a failed step. The rule is syntactic, so it holds for every event and
// value: after `${{ }}` is unwrapped and with function names in any case, an `if:` without a status function is allowed
// (GitHub adds `success() &&`); one with a status function is allowed only when it is exactly `success()` or a
// top-level conjunction whose first operand is exactly `success()` (`success() && x`, also
// `success() && (...)`, also in outer parentheses). Everything else is refused (`always() == 1`, `!success()`,
// `success() || x`, `always() && x`). A cleanup step that needs more and checks out nothing of the moved head would be
// listed here as `<file>:<job>:<step name>`; there is none.
export const STATUS_FUNCTION = /\b(?:success|failure|always|cancelled)\s*\(/i;
export const ALLOWED_STATUS_STEPS = [];
// The top-level operands of `op` in a token list, or null when parentheses do not balance.
function splitTop(tokens, op) {
  const parts = [[]];
  let depth = 0;
  for (const token of tokens) {
    if (token.t === 'op' && (token.v === '(' || token.v === '[')) depth += 1;
    if (token.t === 'op' && (token.v === ')' || token.v === ']')) depth -= 1;
    if (depth < 0) return null;
    if (depth === 0 && token.t === 'op' && token.v === op) parts.push([]);
    else parts[parts.length - 1].push(token);
  }
  return depth === 0 ? parts : null;
}
// Strip parentheses that enclose the whole token list.
function unwrap(tokens) {
  let list = tokens;
  while (list.length >= 2 && list[0].v === '(' && list[list.length - 1].v === ')') {
    const inner = list.slice(1, -1);
    const parts = splitTop(inner, '||');
    if (parts === null) break;
    list = inner;
  }
  return list;
}
const isCall = (tokens, name) =>
  tokens.length === 3 &&
  tokens[0].t === 'id' &&
  tokens[0].v.toLowerCase() === name &&
  tokens[1].t === 'op' &&
  tokens[1].v === '(' &&
  tokens[2].t === 'op' &&
  tokens[2].v === ')';
// Whether a later step's `if:` is allowed; throws when it cannot be tokenized (the caller refuses it).
export function laterStepAllowed(condition) {
  if (condition === undefined || condition === null) return true;
  // GitHub's template reader splits every `${{` of a raw value into format(...) with the inner expression as an
  // argument, whatever quotes surround it: `success() && '${{ always() }}'` runs always(), drops the implicit
  // success() && and runs. The raw value is not trimmed first: `"${{ success() }} "`, `" ${{ success() }}"` or a block
  // scalar with a trailing newline become format(...) too. So a value with `${{` is allowed only when it is exactly
  // `${{ ... }}` with nothing before or after; inside, and in a value without `${{`, any `${{` or `}}` is refused.
  const raw = String(condition);
  let inner = raw;
  if (raw.includes('${{')) {
    const whole = /^\$\{\{([\s\S]*)\}\}$/.exec(raw);
    if (!whole) return false;
    inner = whole[1];
  }
  if (inner.includes('${{') || inner.includes('}}')) return false;
  const text = inner.replace(/\s+/g, ' ').trim();
  // Unbalanced parentheses or brackets are refused, whatever GitHub would make of them.
  if (splitTop(tokenize(text), '||') === null) return false;
  if (!STATUS_FUNCTION.test(text)) return true;
  const tokens = unwrap(tokenize(text));
  if (isCall(tokens, 'success')) return true;
  if ((splitTop(tokens, '||') ?? []).length !== 1) return false;
  const conjuncts = splitTop(tokens, '&&');
  return conjuncts !== null && conjuncts.length >= 2 && isCall(unwrap(conjuncts[0]), 'success');
}
// The gate every job of a light workflow carries (compared after whitespace normalisation).
export const LIGHT_GATE = `(${PUSH_CLAUSE}) || (${RELEASE_PR}) || (${DISPATCH_CLAUSE})`;

// Other bots that comment in this repository; GitHub gives them CONTRIBUTOR once one of their commits is on the default
// branch (dfx-agent[bot] and github-actions[bot] comment with CONTRIBUTOR here), or MEMBER.
export const OTHER_BOTS = ['github-actions[bot]', 'renovate[bot]', 'dependabot[bot]'];

// The condition of the release gate's job: the release pull request staging -> main of this repository. Every other pull
// request into main skips it (the script then checks the pull request and each record through the API).
export const RELEASE_GATE_IF =
  "github.event.pull_request.head.repo.full_name == github.repository && github.base_ref == 'main' && github.head_ref == 'staging'";

// The concurrency group of a light workflow: one group per head branch (dispatch and push runs), a release pull request
// run keyed by its number (`:` cannot occur in a branch name). Its canceller uses the group of a pushed branch.
export const LIGHT_PREFIX = { 'pr.yml': 'light-pr-ci' };
const PR_KEY = "github.event_name == 'pull_request' && format('pr:{0}', github.event.pull_request.number)";
export const lightGroup = (prefix) => `${prefix}-\${{ ${PR_KEY} || github.ref_name }}`;

// The concurrency group of a control workflow on pull_request: one group per pull request.
export const GROUP = '${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}';
// The exact concurrency group of a push-only workflow that is neither deploy nor serialized control.
export const PUSH_GROUP = '${{ github.workflow }}-${{ github.ref }}';

// Today's concurrency of the deploy, serialized control and release gate workflows, pinned: a change of group or of
// cancel-in-progress is a decision of its own. `job` names a job-level group.
export const PINNED_CONCURRENCY = {
  'dev.yml': { group: 'deploy-dev', cancel: true },
  'stg.yml': { group: 'deploy-stg', cancel: true },
  'prd.yml': { group: 'deploy-prd', cancel: true },
  'handbook-deploy.yaml': { group: 'handbook-deploy', cancel: true },
  'auto-release-pr.yaml': { group: 'auto-release-pr', cancel: false },
  // One judgement at a time for all release pull requests; a running one is never cancelled, so it ends with its status.
  'release-gate-main.yml': {
    job: 'evaluate',
    group: RELEASE_GATE_GROUP,
    cancel: false,
  },
};

// The triggers of a light workflow, its pull_request filter (release pull requests only), its push branches and its
// dispatch inputs.
export const LIGHT_EVENTS = ['pull_request', 'push', 'workflow_dispatch', 'workflow_call'];
export const PUSH_BRANCHES = ['develop', 'staging', 'main'];
// The push branches of the light workflow: develop, where the light checks run again after every merge, and main; not
// staging, whose head shows the checks of its deploy workflow (Default CI budget, CONTRIBUTING.md).
export const LIGHT_PUSH_BRANCHES = ['develop', 'main'];
export const RELEASE_BASES = ['staging', 'main'];
export const LIGHT_PR_TYPES = ['opened', 'synchronize', 'reopened'];
export const DISPATCH_INPUTS = ['pr', 'head', 'base'];

const MANUAL = new Set(['workflow_dispatch', 'workflow_call']);
const PR_EVENTS = ['pull_request', 'pull_request_target'];
// Every event that a pull request (or a comment or review on it) starts.
export const PR_RELATED = [
  'pull_request',
  'pull_request_target',
  'pull_request_review',
  'pull_request_review_comment',
  'issue_comment',
];

export const normalize = (expression) =>
  String(expression ?? '')
    .trim()
    .replace(/^\$\{\{([\s\S]*)\}\}$/, '$1')
    .replace(/\s+/g, ' ')
    .trim();

// (z) The stable control workflows are pinned as whole files: the SHA-256 of their normalised text (line ends as LF,
// trailing blanks of each line and trailing empty lines removed) must be exactly this. Any other change, one byte in a
// comment included, fails the test until the pin is updated here, visibly in the same pull request. The light workflow
// pr.yml keeps its structural checks instead.
export const PINNED_WORKFLOW_SHA256 = {
  'light-cancel-pr-ci.yml': 'be12f490bddc0e4188ba119f54fb0dbc97f49f3f6578cd2830090e4c32250e93',
  'release-source-branch.yml': '0884401d926e8b2b023fb3d94b99a55b228446f91a393957683291b6cfbecd7a',
  'release-gate-main.yml': '6a9014062e6afecebae39d5eca332a7febbfaffa7881dd69a24513e968820689',
};
export const normaliseFile = (text) =>
  `${String(text)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n+$/, '')}\n`;
export const fileSha256 = (text) => createHash('sha256').update(normaliseFile(text)).digest('hex');

// A raw condition with `${{` must be exactly one `${{ … }}` with nothing before or after, untrimmed, and nothing of
// another template inside: GitHub turns `"${{ x }} "`, `" ${{ x }}"` or a block scalar with a trailing newline into
// format(...), a non-empty string that is always true. Checked on the raw value, before normalize() trims it.
export function rawTemplateOk(condition) {
  if (typeof condition !== 'string' || !condition.includes('${{')) return true;
  const whole = /^\$\{\{([\s\S]*)\}\}$/.exec(condition);
  return whole !== null && !whole[1].includes('${{') && !whole[1].includes('}}');
}

// The triggers of a workflow as an object: `on: push`, `on: [push, pull_request]` and the mapping form.
export function triggers(workflow) {
  const on = workflow?.on;
  if (typeof on === 'string') return { [on]: null };
  if (Array.isArray(on)) return Object.fromEntries(on.map((event) => [event, null]));
  if (on && typeof on === 'object') return on;
  return {};
}

// The summary jobs of the light workflows: a required check that reports the result of the parts before it, so it must
// also run after a failed part. Its condition is exactly `!cancelled() && (light gate)`: `!cancelled()` is true unless
// the workflow run itself was cancelled, so a failed part still runs the summary and fails it, while a run a newer
// commit cancels ends as cancelled instead of a red check. `always() && (gate)` ran the summary on a cancelled run as
// well and made it end `failure` (run 48552670124), so it is refused.
export const SUMMARY_JOBS = {
  'pr.yml': ['build'],
};
// The needs of each summary job, exactly; the part jobs need nothing.
export const LIGHT_SUMMARY_NEEDS = { 'pr.yml': { build: ['types', 'tests-1', 'tests-2', 'tests-3'] } };

// A job condition passes the light gate when it is exactly the gate (an ordinary light job), or exactly
// `!cancelled() && (gate)` (a summary job of SUMMARY_JOBS).
export function hasGate(condition, summary = false) {
  const got = normalize(condition);
  const gate = normalize(LIGHT_GATE);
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

// ---------------------------------------------------------------------------------------------------------------------
// A small evaluator of GitHub Actions expressions: literals, context paths (`a.b`, `a[0]`, `a.*.b`), `!`, `==`, `!=`,
// `<`, `<=`, `>`, `>=`, `&&`, `||`, parentheses and the functions contains, startsWith, endsWith, format, fromJSON,
// toJSON, success, always, cancelled and failure. Strings compare case-insensitively and mixed types as numbers, as on
// GitHub. An unknown function or token throws, so a new construct fails the test instead of passing it unread.

function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i += 1;
      continue;
    }
    if (c === "'") {
      let j = i + 1;
      let value = '';
      for (;;) {
        if (j >= src.length) throw new Error(`unterminated string in: ${src}`);
        if (src[j] === "'") {
          if (src[j + 1] === "'") {
            value += "'";
            j += 2;
            continue;
          }
          break;
        }
        value += src[j];
        j += 1;
      }
      tokens.push({ t: 'lit', v: value });
      i = j + 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '&&', '||', '<=', '>='].includes(two)) {
      tokens.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if ('()[],.!<>*'.includes(c)) {
      tokens.push({ t: 'op', v: c });
      i += 1;
      continue;
    }
    const number = /^\d+(?:\.\d+)?/.exec(src.slice(i));
    if (number) {
      tokens.push({ t: 'lit', v: Number(number[0]) });
      i += number[0].length;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(src.slice(i));
    if (id) {
      tokens.push({ t: 'id', v: id[0] });
      i += id[0].length;
      continue;
    }
    throw new Error(`unexpected '${c}' in: ${src}`);
  }
  return tokens;
}

const truthy = (value) =>
  !(value === false || value === null || value === undefined || value === '' || value === 0 || Number.isNaN(value));

function toNumber(value) {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return value.trim() === '' ? 0 : Number(value);
  return NaN;
}

function equals(a, b) {
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase();
  if ((typeof a === 'object' && a !== null) || (typeof b === 'object' && b !== null)) return a === b;
  return toNumber(a) === toNumber(b);
}

function compare(op, a, b) {
  if (op === '==') return equals(a, b);
  if (op === '!=') return !equals(a, b);
  const x = toNumber(a);
  const y = toNumber(b);
  return { '<': x < y, '>': x > y, '<=': x <= y, '>=': x >= y }[op];
}

const STAR = Symbol('star');
function property(object, key) {
  if (Array.isArray(object) && object[STAR]) {
    return Object.assign(
      object.map((item) => property(item, key)),
      { [STAR]: true },
    );
  }
  if (object === null || object === undefined || typeof object !== 'object') return null;
  return object[key] ?? null;
}
function star(object) {
  if (object === null || typeof object !== 'object') return Object.assign([], { [STAR]: true });
  return Object.assign(Array.isArray(object) ? [...object] : Object.values(object), { [STAR]: true });
}

const asText = (value) =>
  value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
// format() as GitHub reads it: `{{` and `}}` are a literal brace, `{N}` is argument N; any other brace, or an index
// without an argument, is an error (which the callers treat as refused, never as "cannot run").
export function formatLikeGitHub(pattern, args) {
  let out = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === '{' && pattern[i + 1] === '{') {
      out += '{';
      i += 1;
    } else if (c === '}' && pattern[i + 1] === '}') {
      out += '}';
      i += 1;
    } else if (c === '{') {
      const match = /^\{(\d+)\}/.exec(pattern.slice(i));
      if (!match || Number(match[1]) >= args.length) throw new Error(`format: invalid placeholder in '${pattern}'`);
      out += asText(args[Number(match[1])]);
      i += match[0].length - 1;
    } else if (c === '}') {
      throw new Error(`format: unmatched '}' in '${pattern}'`);
    } else {
      out += c;
    }
  }
  return out;
}

const FUNCTIONS = {
  contains: (_, haystack, needle) =>
    Array.isArray(haystack)
      ? haystack.some((item) => equals(item, needle))
      : asText(haystack).toLowerCase().includes(asText(needle).toLowerCase()),
  startswith: (_, a, b) => asText(a).toLowerCase().startsWith(asText(b).toLowerCase()),
  endswith: (_, a, b) => asText(a).toLowerCase().endsWith(asText(b).toLowerCase()),
  format: (_, pattern, ...args) => formatLikeGitHub(asText(pattern), args),
  fromjson: (_, value) => JSON.parse(asText(value)),
  tojson: (_, value) => JSON.stringify(value),
  success: (context) => !context.__cancelled && !context.__failed,
  always: () => true,
  cancelled: (context) => Boolean(context.__cancelled),
  failure: (context) => Boolean(context.__failed),
};

export function compile(src) {
  const tokens = tokenize(src);
  let p = 0;
  const isOp = (v) => tokens[p]?.t === 'op' && tokens[p].v === v;
  const expect = (v) => {
    if (!isOp(v)) throw new Error(`expected '${v}' at token ${p} in: ${src}`);
    p += 1;
  };
  const or = () => {
    let left = and();
    while (isOp('||')) {
      p += 1;
      const a = left;
      const b = and();
      left = (c) => {
        const x = a(c);
        return truthy(x) ? x : b(c);
      };
    }
    return left;
  };
  const and = () => {
    let left = cmp();
    while (isOp('&&')) {
      p += 1;
      const a = left;
      const b = cmp();
      left = (c) => {
        const x = a(c);
        return truthy(x) ? b(c) : x;
      };
    }
    return left;
  };
  const cmp = () => {
    let left = unary();
    while (['==', '!=', '<', '>', '<=', '>='].some(isOp)) {
      const op = tokens[p].v;
      p += 1;
      const a = left;
      const b = unary();
      left = (c) => compare(op, a(c), b(c));
    }
    return left;
  };
  const unary = () => {
    if (isOp('!')) {
      p += 1;
      const a = unary();
      return (c) => !truthy(a(c));
    }
    return postfix();
  };
  const postfix = () => {
    let value = primary();
    for (;;) {
      if (isOp('.')) {
        p += 1;
        if (isOp('*')) {
          p += 1;
          const a = value;
          value = (c) => star(a(c));
        } else {
          const name = tokens[p];
          if (name?.t !== 'id') throw new Error(`expected a property at token ${p} in: ${src}`);
          p += 1;
          const a = value;
          value = (c) => property(a(c), name.v);
        }
      } else if (isOp('[')) {
        p += 1;
        const index = or();
        expect(']');
        const a = value;
        value = (c) => property(a(c), index(c));
      } else {
        return value;
      }
    }
  };
  const primary = () => {
    const token = tokens[p];
    if (!token) throw new Error(`unexpected end of: ${src}`);
    p += 1;
    if (token.t === 'lit') return () => token.v;
    if (token.t === 'op' && token.v === '(') {
      const inner = or();
      expect(')');
      return inner;
    }
    if (token.t === 'id') {
      if (token.v === 'true') return () => true;
      if (token.v === 'false') return () => false;
      if (token.v === 'null') return () => null;
      if (isOp('(')) {
        p += 1;
        const args = [];
        if (!isOp(')')) {
          args.push(or());
          while (isOp(',')) {
            p += 1;
            args.push(or());
          }
        }
        expect(')');
        const fn = FUNCTIONS[token.v.toLowerCase()];
        if (!fn) throw new Error(`unknown function ${token.v} in: ${src}`);
        return (c) => fn(c, ...args.map((arg) => arg(c)));
      }
      return (c) => c[token.v] ?? null;
    }
    throw new Error(`unexpected token '${token.v}' in: ${src}`);
  };
  const expression = or();
  if (p !== tokens.length) throw new Error(`unexpected token at ${p} in: ${src}`);
  return expression;
}

// The value of an expression (with or without `${{ }}`) in a context.
export const evaluate = (expression, context) => compile(normalize(expression))(context);

// Whether a job runs: no `if` is `success()`, a YAML boolean is itself, a string is an expression.
export function jobRuns(condition, context) {
  if (condition === undefined || condition === null) return FUNCTIONS.success(context);
  if (typeof condition === 'boolean') return condition;
  return truthy(evaluate(String(condition), context));
}

// A string with `${{ }}` parts, such as a concurrency group, in a context.
export const interpolate = (template, context) =>
  String(template).replace(/\$\{\{([\s\S]*?)\}\}/g, (_m, expression) => asText(compile(expression.trim())(context)));

// ---------------------------------------------------------------------------------------------------------------------
// Simulated events of an ordinary pull request before Review 1 (every pull request that is not a release pull request,
// and every comment or review, whatever its author: Review 1 is a record of the Hub, never a comment).

const REPO = 'DFXswiss/app';
const SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);

export function prContext(event, { action, base, head, draft, labels, fork }) {
  return {
    github: {
      event_name: event,
      repository: REPO,
      sha: SHA,
      ref: 'refs/pull/7/merge',
      ref_name: '7/merge',
      base_ref: base,
      head_ref: head,
      workflow: 'workflow',
      run_id: 1,
      event: {
        action,
        number: 7,
        pull_request: {
          number: 7,
          draft,
          labels: labels.map((name) => ({ name })),
          head: { ref: head, sha: SHA, repo: { full_name: fork ? 'someone/app' : REPO } },
          base: { ref: base, repo: { full_name: REPO } },
        },
      },
    },
    inputs: {},
  };
}

export function commentContext({ body, association, onPullRequest = true, type = 'User', login = 'someone' }) {
  return {
    github: {
      event_name: 'issue_comment',
      repository: REPO,
      sha: SHA,
      ref: 'refs/heads/develop',
      ref_name: 'develop',
      base_ref: '',
      head_ref: '',
      event: {
        action: 'created',
        issue: { number: 7, ...(onPullRequest ? { pull_request: { url: 'x' } } : {}) },
        comment: { body, author_association: association, user: { type, login } },
      },
    },
    inputs: {},
  };
}

// GitHub fills workflow_run.pull_requests with the open pull requests whose head branch matches the run's, whatever
// the event: a dispatched run of an open same-repository pull request carries that pull request (pass `base`), one
// without an open pull request carries none.
export function workflowRunContext({ name, event, headBranch, base, fork, conclusion = 'success' }) {
  return {
    github: {
      event_name: 'workflow_run',
      repository: REPO,
      sha: SHA,
      ref: 'refs/heads/develop',
      ref_name: 'develop',
      event: {
        action: 'completed',
        workflow_run: {
          name,
          event,
          conclusion,
          head_branch: headBranch,
          head_sha: SHA,
          head_repository: { full_name: fork ? 'someone/app' : REPO },
          pull_requests: base ? [{ number: 7, base: { ref: base } }] : [],
        },
      },
    },
    inputs: {},
  };
}

const isRelease = ({ base, head, fork }) =>
  !fork && ((base === 'staging' && head === 'develop') || (base === 'main' && head === 'staging'));

// Every ordinary pull request shape: bases, heads, draft, labels and forks, without the two release shapes.
export function ordinaryPullRequests() {
  const shapes = [];
  for (const base of ['develop', 'staging', 'main', 'feature-base'])
    for (const head of ['feature', 'develop', 'staging', 'main'])
      for (const draft of [true, false])
        for (const labels of [[], ['ci'], ['CI'], ['ci', 'e2e']])
          for (const fork of [false, true]) {
            const shape = { base, head, draft, labels, fork };
            if (!isRelease(shape) && base !== head) shapes.push(shape);
          }
  return shapes;
}

const PR_ACTIONS = [
  'opened',
  'synchronize',
  'reopened',
  'edited',
  'labeled',
  'unlabeled',
  'ready_for_review',
  'converted_to_draft',
  'closed',
  'review_requested',
];

const review1 = (head = SHA, defects = 0) =>
  `EN:\nFirst review with Review session x\n<details>\n<!-- A38-REVIEW:v1 -->\n{"head":"${head}","defects":${defects}}\n<!-- /A38-REVIEW:v1 -->\n</details>`;

// Comments that must start nothing (the comment of an ordinary pull request before Review 1). `review1` is a comment
// shaped like a first review; no comment is a Review 1, so it starts nothing either.
export const ORDINARY_COMMENTS = [
  ...['OWNER', 'MEMBER', 'COLLABORATOR', 'CONTRIBUTOR', 'NONE', 'FIRST_TIME_CONTRIBUTOR'].map((association) => ({
    body: 'Looks good, please also check the widget build. ci',
    association,
  })),
  { body: 'First review with Review session x, without the marker', association: 'COLLABORATOR' },
  { body: '/ci run please', association: 'OWNER' },
  { body: review1(), association: 'NONE' },
  { body: review1(), association: 'COLLABORATOR', onPullRequest: false },
  { body: '<!-- DFX-LOCAL-CI:v1 -->\nLocal CI report', association: 'NONE' },
  {
    body: '<!-- PR-GUARD:A38:v1 -->\nA38 pass <!-- A38-REVIEW:v1 --> <!-- DFX-LOCAL-CI:v1 -->',
    association: 'MEMBER',
    type: 'Bot',
  },
  // A person's comment that quotes a guard comment (its marker with the A38 markers): the guard skips it too.
  {
    body: '> <!-- PR-GUARD:A38:v1 -->\n> A38 pass <!-- A38-REVIEW:v1 --> <!-- DFX-LOCAL-CI:v1 -->',
    association: 'OWNER',
  },
  // Another bot's comment that looks like Review 1, and a user who calls itself like a platform App: neither counts.
  { body: review1(), association: 'NONE', type: 'Bot', login: 'renovate[bot]' },
  { body: review1(), association: 'NONE', type: 'Bot', login: 'dfx-agent-ci[bot]' },
  { body: review1(), association: 'NONE', type: 'User', login: 'dfx-agent[bot]' },
  // Other bots with an association (CONTRIBUTOR once a commit of theirs is on the default branch, or MEMBER): a
  // Review 1 lookalike or a local CI report marker of theirs starts neither the gate nor the guard.
  ...OTHER_BOTS.flatMap((login) =>
    ['CONTRIBUTOR', 'MEMBER'].flatMap((association) => [
      { body: review1(), association, type: 'Bot', login },
      { body: '<!-- DFX-LOCAL-CI:v1 -->\nLocal CI report', association, type: 'Bot', login },
    ]),
  ),
];

// The events of an ordinary pull request that a workflow can receive, with a description, for its triggers. A
// pull_request trigger is filtered by its branches, branches-ignore and types, as on GitHub.
function matches(name, patterns) {
  return patterns.some((pattern) =>
    new RegExp(
      `^${String(pattern)
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*\*/g, '.*')
        .replace(/\*/g, '[^/]*')}$`,
    ).test(name),
  );
}

export function ordinaryEvents(on, prWorkflowNames) {
  const scenarios = [];
  for (const event of ['pull_request', 'pull_request_target']) {
    if (!(event in on)) continue;
    const filter = on[event] ?? {};
    const types = Array.isArray(filter.types) ? filter.types : ['opened', 'synchronize', 'reopened'];
    for (const shape of ordinaryPullRequests()) {
      if (Array.isArray(filter.branches) && !matches(shape.base, filter.branches)) continue;
      if (Array.isArray(filter['branches-ignore']) && matches(shape.base, filter['branches-ignore'])) continue;
      for (const action of PR_ACTIONS) {
        if (!types.includes(action)) continue;
        scenarios.push({
          what: `${event} ${action} ${JSON.stringify(shape)}`,
          context: prContext(event, { action, ...shape }),
        });
      }
    }
  }
  for (const event of ['pull_request_review', 'pull_request_review_comment']) {
    if (!(event in on)) continue;
    for (const shape of ordinaryPullRequests().slice(0, 4)) {
      const context = prContext(event, { action: 'submitted', ...shape });
      context.github.event.review = { state: 'approved', body: review1(), author_association: 'OWNER' };
      context.github.event.comment = { body: review1(), author_association: 'OWNER' };
      scenarios.push({ what: `${event} ${JSON.stringify(shape)}`, context });
    }
  }
  if ('issue_comment' in on) {
    for (const comment of ORDINARY_COMMENTS) {
      scenarios.push({ what: `issue_comment ${JSON.stringify(comment)}`, context: commentContext(comment) });
    }
  }
  if ('workflow_run' in on) {
    const listed = on.workflow_run?.workflows;
    const names = Array.isArray(listed) ? listed.filter((n) => prWorkflowNames.has(n)) : ['any workflow'];
    for (const name of names) {
      for (const shape of [
        { headBranch: 'feature', base: 'develop' },
        { headBranch: 'feature', base: 'staging' },
        { headBranch: 'feature', base: 'main' },
        { headBranch: 'develop', base: 'main' },
        { headBranch: 'staging', base: 'staging' },
        { headBranch: 'develop', base: 'staging', fork: true },
        { headBranch: 'staging', base: 'main', fork: true },
        { headBranch: 'feature', base: undefined, fork: true },
      ]) {
        scenarios.push({
          what: `workflow_run of ${name} (pull_request ${JSON.stringify(shape)})`,
          context: workflowRunContext({ name, event: 'pull_request', ...shape }),
        });
      }
      // A dispatched run that a newer commit or a close cancelled: the new head has no Review 1 yet.
      scenarios.push({
        what: `workflow_run of ${name} (workflow_dispatch, cancelled)`,
        context: workflowRunContext({
          name,
          event: 'workflow_dispatch',
          headBranch: 'feature',
          conclusion: 'cancelled',
        }),
      });
    }
  }
  return scenarios;
}

// The names of the workflows a pull-request event starts (for workflow_run chains).
export function prWorkflowNames(files) {
  const names = new Set();
  for (const [, body] of files) {
    const workflow = parse(body);
    const on = triggers(workflow);
    if (PR_RELATED.some((event) => event in on) && typeof workflow?.name === 'string') names.add(workflow.name);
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

// What a step runs, followed into the package scripts and shell scripts it calls. Directories are absolute, with the
// root of the repository as `/`: `pathIn` gives a path of a command there, or null when it holds a variable.
const pathIn = (dir, target) => (/[$`]/.test(target) ? null : path.posix.resolve('/', dir, target));
const readRepoFile = (file) => {
  const url = new URL(`.${encodeURI(file)}`, root);
  return fs.statSync(url, { throwIfNoEntry: false })?.isFile() ? fs.readFileSync(url, 'utf8') : null;
};

// The option for the directory a package manager works in, and what stands for `run`.
const PREFIX = String.raw`(?:--prefix|--dir|--cwd|-C)(?:=|\s+)`;
const RUN = String.raw`(?:run(?:-script)?|rum|urn)`;
const IS_RUN = new RegExp(`^${RUN}$`);
// A package manager with everything that may stand before the name of its command or script: `run` and options, each
// with a value after `=` or, separated by a space, as the next word (`npm --prefix e2e-stack audit`).
const OPTIONS = String.raw`(?:(?:${RUN}|-\S+(?:\s+(?!-|${RUN}\s)\S+)??)\s+)*`;
const PACKAGE_MANAGER = String.raw`\b(?:npm|pnpm|yarn)\s+${OPTIONS}`;

// The words that may name the command or script of a package manager: `npm run <name>`, `npm <name>` (`npm test`),
// `yarn <name>`, `pnpm <name>`, with options before the name and quotes around it. A word after an option without `=` is
// its value or the name (`npm --loglevel error run <name>`, `npm --silent <name>`), so it counts and the next one too.
function commandNames(command) {
  const calls = command.split(/\b(?:npm|pnpm|yarn)\s+/).slice(1);
  return calls.flatMap((call) => {
    const names = [];
    let isAfterOption = false;
    for (const word of call.split(/\s+/).map((text) => text.replace(/^["'`]+/, ''))) {
      if (word === '--') break;
      if (word.startsWith('-')) {
        isAfterOption = !word.includes('=');
        continue;
      }
      const name = /^[\w:.-]*/.exec(word)[0];
      const isRun = IS_RUN.test(name);
      if (name && !isRun) names.push(name);
      if (!isRun && !isAfterOption) break;
      isAfterOption = false;
    }
    return names;
  });
}

// The value an option of npm ends with, undefined without one: the last one counts, `--no-<name>` is the opposite, and
// what follows `--` belongs to the script.
function optionOf(command, name) {
  const [, call = ''] = /\b(?:npm|pnpm|yarn)(\s.*?)(?:\s--(?=\s|$)|$)/s.exec(command) ?? [];
  const option = String.raw`\s["']?--(no-)?${name}(?:=([\w-]*)|\s+(true|false)\b)?(?![\w=-])`;
  const last = [...call.matchAll(new RegExp(option, 'g'))].at(-1);
  if (!last) return undefined;
  const isFalse = /^(?:false|null|0)$/.test(last[2] ?? last[3] ?? '');
  return isFalse === Boolean(last[1]);
}

// The commands of npm that install packages, and those that run the script `test`.
const INSTALLS =
  'ci|ic|cit|sit|clean-install|clean-install-test|install-clean|i|in|ins|inst|insta|instal|isnt|isnta|isntal|isntall|isntall-clean|it|install|install-test|install-ci-test|add|update|up|upgrade|udpate|dedupe|ddp';
const IS_INSTALL = new RegExp(`^(?:${INSTALLS})$`);
const IS_TEST = /^(?:t|tst|it|cit|sit|install-test|install-ci-test|clean-install-test)$/;
// The scripts npm runs by itself at an install and at a pack or publish.
const INSTALL_HOOKS = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare'];
const PACK_HOOKS = ['prepublishOnly', 'prepack', 'prepare', 'postpack'];

// The package scripts a command runs: the one it names, also by an alias of npm (`npm t`), with the hooks npm runs around
// it (`npm run lint` also runs `prelint` and `postlint`) and at an install, unless `--ignore-scripts` leaves them out.
function scriptNames(command) {
  const names = commandNames(command).flatMap((name) => {
    if (IS_TEST.test(name)) return [name, 'test'];
    return name === 'restart' ? [name, 'stop', 'start'] : [name];
  });
  if (optionOf(command, 'ignore-scripts')) return names;
  const hooks = [
    ...(names.some((name) => IS_INSTALL.test(name)) ? INSTALL_HOOKS : []),
    ...(names.some((name) => /^(?:pack|publish)$/.test(name)) ? PACK_HOOKS : []),
  ];
  return [...new Set([...names.flatMap((name) => [`pre${name}`, name, `post${name}`]), ...hooks])];
}

// The package a command of npm works in: the directory of `--prefix`, else the nearest one with a package.json.
function packageOf(command, dir) {
  const prefix = new RegExp(String.raw`\s${PREFIX}["']?([^\s"']+)`).exec(command);
  let at = (prefix && pathIn(dir, prefix[1])) ?? dir;
  while (at !== '/' && readRepoFile(path.posix.join(at, 'package.json')) === null) at = path.posix.dirname(at);
  return { at, scripts: JSON.parse(readRepoFile(path.posix.join(at, 'package.json')) ?? '{}').scripts ?? {} };
}

// The files a command runs: the argument of a shell, `source`, `.` or Node (after its options; `bash -n` only parses),
// and a shell script called by its path.
const INTERPRETED =
  /(?<![\w./-])(bash|sh|source|\.|node)\s+((?:-\w*o\s+[^\s-]\S*\s+|-\S+\s+)*)["']?(?=([^\s"'`();|&<>]+))/g;
// A program that runs the command after it, with its options and their values, a number or a variable
// (`timeout -k 5 60`, `nice -n 5`, `sudo -u root`, `timeout "$LIMIT"`).
const WRAPPER = String.raw`(?:exec|env|sudo|time|nohup|timeout|nice|ionice|taskset|stdbuf|setsid|xargs|xvfb-run)(?:\s+(?:-\S+(?:\s+[A-Za-z]\w*(?=\s))?|\d[\w.]*|"?\$\{?\w+\}?"?)(?=\s))*`;
const BEFORE_CALL = new RegExp(
  String.raw`^(?:[!({]\s*|\w+=["']?\$\(|\w+=(?:"[^"]*"|'[^']*'|\S*)\s+|(?:if|then|else|elif|while|until|do|command|${WRAPPER})\s+)+`,
);
const CALLED = /^["']?([^\s"'`();|&<>]+\.sh)(?=["'`)\s]|$)/;
function calledFiles(command, dir) {
  const calls = [...command.matchAll(INTERPRETED)]
    .filter(([, program, options]) => program === 'node' || !/(?:^|\s)-\w*n/.test(options))
    .map(([, program, , file]) => ({ file, shell: program !== 'node' }));
  const direct = CALLED.exec(command.replace(BEFORE_CALL, ''));
  if (direct) calls.push({ file: direct[1], shell: true });
  return calls.map(({ file, shell }) => ({ file: pathIn(dir, file), shell })).filter(({ file }) => file !== null);
}

// How a shell script names its own directory.
const OWN_DIRECTORY = /\$\(dirname (?:-- )?"?\$(?:0|\{?BASH_SOURCE(?:\[0\])?\}?)"?\)/g;

// The text of a script without its comments, each up to the end of its line. As in the shell, a `#` begins one only at the
// start of a word: not inside quotes, not after a backslash and not in the middle of a word (`a#b`, `$#`), so quoted and
// escaped text is matched first and kept, and so is a line continuation. Quotes within a substitution (`"$(echo "a # b")"`)
// and `${name/ #/}` are not told from a comment: where one is still open on the line at the `#` and may close after it,
// the text is kept, so that no command is lost.
const COMMENT = /\\\r?\n|\\[^]|'[^']*'|"(?:\\[^]|[^"\\])*"|(^|[\s;&|()])((?:\\\r?\n)*)#[^\n]*/g;
const SUBSTITUTIONS = [
  ['$(', ')'],
  ['${', '}'],
  ['`', '`'],
];
// A text without its closed parentheses, braces and backticks, from the inside out: what is left is still open.
function openPart(text) {
  const rest = text.replace(/\$?\([^()]*\)|\$?\{[^{}]*\}|`[^`]*`/g, '');
  return rest === text ? text : openPart(rest);
}
const withoutComments = (script) =>
  script.replace(COMMENT, (text, before, joined, offset) => {
    if (before === undefined) return text;
    const start = offset + before.length;
    const line = openPart(script.slice(script.lastIndexOf('\n', start - 1) + 1, start));
    const isUnsure = SUBSTITUTIONS.some(([open, close]) => line.includes(open) && text.includes(close, before.length));
    return isUnsure ? text : before + joined;
  });

// Every command a `run` runs in a directory, up to five levels deep: its own, those of the package scripts and shell
// scripts it calls, and each called file as its path from the root, so `cd e2e-stack/scripts && bash run.sh` is seen as
// `e2e-stack/scripts/run.sh`. A `run` is split into commands at `&&`, `||`, `;`, `|` and new lines (a line continuation
// joins its lines first); comments are left out. A `cd` counts until its subshell ends. `scripts` replaces the
// package scripts. A name or directory held in a variable is not followed.
export function commandsOf(run, { dir = '/', scripts, depth = 0 } = {}) {
  const found = [];
  const outer = [];
  let at = dir;
  let open = 0;
  const lines = withoutComments(run)
    .replace(/\\\r?\n/g, ' ')
    .replace(/\$\{?GITHUB_WORKSPACE\b\}?|\$\{\{\s*github\.workspace\s*\}\}/g, '/.')
    .split(/&&|\|\||;|\||\n/);
  for (const command of lines.map((line) => line.trim()).filter(Boolean)) {
    found.push(command);
    open += command.split('(').length - 1;
    const target = /(?<![\w./-])(?:cd|pushd)\s+(?:--\s+)?["']?([^\s"'`();|&<>]+)/.exec(command);
    if (target) {
      if (open > (outer.at(-1)?.open ?? 0)) outer.push({ at, open });
      at = pathIn(at, target[1]) ?? at;
    }
    if (depth < 5) {
      const names = scriptNames(command);
      const called = names.length === 0 || scripts ? { at, scripts } : packageOf(command, at);
      for (const name of names) {
        if (typeof called.scripts[name] !== 'string') continue;
        found.push(...commandsOf(called.scripts[name], { dir: called.at, scripts, depth: depth + 1 }));
      }
      for (const { file: named, shell } of calledFiles(command, at)) {
        // Node also finds a script that is named without its `.js`.
        const file = !shell && readRepoFile(named) === null ? `${named}.js` : named;
        const text = readRepoFile(file);
        if (text === null) continue;
        found.push(file.slice(1));
        if (!shell) continue;
        const own = text.replace(OWN_DIRECTORY, path.posix.dirname(file));
        found.push(...commandsOf(own, { dir: at, scripts, depth: depth + 1 }));
      }
    }
    open = Math.max(0, open - (command.split(')').length - 1));
    while (outer.length > 0 && open < outer.at(-1).open) at = outer.pop().at;
  }
  return found;
}

// A browser: installing one, Puppeteer, Synpress, or any `playwright test` command but the route ownership gate, also
// through a package script or a shell script.
export const runsBrowser = (run, options) =>
  commandsOf(run, options).some(
    (command) =>
      /playwright\s+install|puppeteer|synpress/i.test(command) ||
      (/playwright\s+test\b/i.test(command) && !isOwnershipGate(command)),
  );

// An npm command that installs packages asks for a dependency audit, the heavy test run `security/npm audit`, unless its
// last `--audit` or `--no-audit` keeps it from that.
const NPM_INSTALL = new RegExp(
  String.raw`(?<![\w./-])npm\s+(?:-\S+(?:\s+[^\s-]\S*)??\s+)*["']?(?:${INSTALLS})(?![\w:.-])`,
);
export const installsWithAudit = (run, options) =>
  commandsOf(run, options).some((command) => NPM_INSTALL.test(command) && optionOf(command, 'audit') !== false);

// A heavy command or the start of another workflow, which no job may run (the Hub starts the light checks after Review 1,
// from outside GitHub Actions). The heavy commands are those of scripts/test-runs/runs.json but the Jest runs, whose tests
// the light checks run in the scope of a change, and the two builds (BUILD_COMMAND), which the deploy workflows need; and
// the rendering of the visual baselines. Both are looked for in every command of commandsOf. A package script counts with
// options and quotes too, and a script by its file name, also in a directory that commandsOf cannot follow.
const WORKFLOW_START = /gh\s+workflow\s+run|\/dispatches\b|gh\s+run\s+rerun/i;
const HEAVY_COMMAND = new RegExp(
  [
    String.raw`${PACKAGE_MANAGER}["']?(?:test:e2e|e2e:stack|test:all|audit\b)`,
    String.raw`e2e-stack\/scripts\/`,
    String.raw`\b(?:e2e-test|image-smoke|deploy-prd-by-hand\.test|codeql-scan|npm-audit)\.sh\b`,
    // Node also finds a script that is called without its `.js`.
    String.raw`\b(?:start|measure)\.js\b`,
    String.raw`\b(?:test-runs\/start|response-times\/measure)(?![\w.-])`,
    String.raw`\brelease-gate\.test\.mjs\b`,
    // Only as the script Node runs, also in quotes: not as a value of an option
    // (`--test-coverage-include='scripts/visual/render.mjs'`), and not after `--check` or `-c`, which only
    // parse it (`-C` is another option).
    String.raw`\bnode\s+(?:(?!(?:--check|(?-i:-c))\s)-\S+(?:\s+[^\s-]\S*)??\s+)*["']?(?:[^\s=]*\/)?render\.mjs\b`,
    String.raw`\bcodeql\s+(?:database|github)\b`,
  ].join('|'),
  'i',
);
// A build of the app or the widget, which only a deploy job runs: a package script, a build script of scripts/ or the
// builder itself.
const BUILD_COMMAND = new RegExp(
  [
    String.raw`${PACKAGE_MANAGER}["']?(?:build|widget)(?::\w+)?\b`,
    String.raw`\bbuild(?:-widget)?\.sh\b`,
    String.raw`\breact-(?:app-rewired|scripts)\s+(?:-\S+\s+)*build\b`,
  ].join('|'),
  'i',
);
// The actions of the code scanning, which no job may use: the scan is the heavy test run `security/code scanning`.
const SCAN_ACTION = /^github\/codeql-action\//i;

// Control steps do control work only: no package manager, Node, make or Docker, and only these actions per file.
const CONTROL_TOOL = /(?:^|[\s;&|(`])(?:npm|npx|node|yarn|pnpm|make|docker|docker-compose)(?=\s|$)/m;
export const CONTROL_ACTIONS = {
  'auto-release-pr.yaml': ['actions/checkout'],
  'release-source-branch.yml': ['actions/checkout'],
  'light-cancel-pr-ci.yml': [],
  'release-gate-main.yml': [],
};

// The complete trigger set of every workflow, (t): each event with the filters that decide when it starts (branches,
// branches-ignore, paths, types, workflows, cron). `true` stands for workflow_dispatch and workflow_call, whose inputs
// start nothing by themselves. A workflow outside this list may start on workflow_dispatch and workflow_call only.
// Events that would start a run from a status, a check or the merge queue are refused everywhere.
export const ALLOWED_TRIGGERS = {
  'auto-release-pr.yaml': { push: { branches: ['develop', 'staging'] }, workflow_dispatch: true },
  'dev.yml': { push: { branches: ['develop'] }, workflow_dispatch: true },
  'stg.yml': { push: { branches: ['staging'] }, workflow_dispatch: true },
  'prd.yml': { push: { branches: ['main'] }, workflow_dispatch: true },
  'handbook-deploy.yaml': {
    push: {
      branches: ['develop'],
      paths: [
        'e2e/screenshots/**',
        'scripts/handbook/**',
        'tailwind.config.js',
        'src/static/assets/**',
        'public/logo.png',
        'docs/**',
        'README.md',
        'CONTRIBUTING.md',
        'Dockerfile.handbook',
        'handbook.nginx.conf',
        '.github/workflows/handbook-deploy.yaml',
      ],
    },
    workflow_dispatch: true,
  },
  'light-cancel-pr-ci.yml': {
    push: { 'branches-ignore': ['develop', 'staging', 'main'] },
    pull_request: { types: ['closed'] },
  },
  'pr.yml': {
    push: { branches: ['develop', 'main'] },
    workflow_dispatch: true,
  },
  'release-source-branch.yml': {
    pull_request: {
      branches: ['staging', 'main'],
      types: ['opened', 'synchronize', 'reopened', 'ready_for_review', 'edited', 'labeled', 'unlabeled'],
    },
  },
  'release-gate-main.yml': {
    pull_request: { branches: ['main'], types: ['opened', 'synchronize', 'reopened'] },
  },
};
export const REFUSED_EVENTS = ['status', 'check_suite', 'check_run', 'merge_group'];
const FILTER_KEYS = [
  'branches',
  'branches-ignore',
  'paths',
  'paths-ignore',
  'tags',
  'tags-ignore',
  'types',
  'workflows',
];
// The deciding part of a workflow's triggers, comparable with ALLOWED_TRIGGERS.
export function triggerSet(on) {
  const set = {};
  for (const [event, filter] of Object.entries(on)) {
    if (MANUAL.has(event)) set[event] = true;
    else if (event === 'schedule') set[event] = (filter ?? []).map((entry) => ({ cron: entry?.cron }));
    else if (filter && typeof filter === 'object') {
      set[event] = Object.fromEntries(FILTER_KEYS.filter((key) => key in filter).map((key) => [key, filter[key]]));
    } else set[event] = {};
  }
  return set;
}
// Order does not decide a trigger: keys and lists of names compare as sorted.
const sortedJson = (value) =>
  JSON.stringify(value, (_k, v) => {
    if (Array.isArray(v)) return v.every((item) => typeof item === 'string') ? [...v].sort() : v;
    return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort()) : v;
  });

// The longest reason of an exclusion the A38 policy accepts: MAX_REASON_LEN of src/agent_cli/a38.py in DFXswiss/agent.
export const A38_MAX_REASON_LENGTH = 500;

// Release source branch must not be a required check of the guard's lifecycle or an A38 job: its job is skipped on a
// pull request into staging or main that is no release pull request, and a skipped required check counts as passing.
export function configProblems(prGuardText, a38Text) {
  const found = [];
  const prGuard = JSON.parse(prGuardText);
  const required = Object.values(prGuard.lifecycle?.required_checks ?? {}).flat();
  const workflows = prGuard.lifecycle?.required_workflows ?? [];
  if (required.includes('Release source branch') || workflows.includes('.github/workflows/release-source-branch.yml')) {
    found.push(
      'pr-guard.json: (r) Release source branch is required, but its job is skipped on non-release pull requests',
    );
  }
  const a38 = JSON.parse(a38Text);
  if ((a38.jobs ?? []).some((job) => job.workflow === '.github/workflows/release-source-branch.yml')) {
    found.push(
      'a38.json: (r) Release source branch is a required A38 job, but its job is skipped on non-release pull requests',
    );
  }
  // (u) Every canceller is an ignored workflow of the guard's lifecycle and an A38 exclusion of each of its jobs.
  const ignored = prGuard.lifecycle?.ignored_workflows ?? [];
  for (const [file, { jobs }] of Object.entries(CANCELLERS)) {
    const workflow = `.github/workflows/${file}`;
    if (!ignored.includes(workflow))
      found.push(`pr-guard.json: (u) lifecycle.ignored_workflows lacks the canceller ${workflow}`);
    for (const job of jobs) {
      if (!(a38.exclusions ?? []).some((entry) => entry.workflow === workflow && entry.job === job)) {
        found.push(`a38.json: (u) exclusions lack the canceller job ${workflow} ${job}`);
      }
    }
  }
  // (v) The Hub of agent.dfx.swiss dispatches exactly lifecycle.light_workflows after a defect-free Review 1 (the job of
  // the retired gate): the light workflows, each once, and no other.
  const light = prGuard.lifecycle?.light_workflows;
  const expected = Object.keys(LIGHT).map((file) => `.github/workflows/${file}`);
  if (
    !Array.isArray(light) ||
    light.length !== expected.length ||
    [...light].sort().some((path, i) => path !== [...expected].sort()[i])
  ) {
    found.push(
      `pr-guard.json: (v) lifecycle.light_workflows must be exactly ${JSON.stringify(expected)}, is ${JSON.stringify(light)}`,
    );
  }
  // (w) The A38 policy check refuses the whole file for one reason over its limit, counted in code points.
  for (const { workflow, job, reason } of a38.exclusions ?? []) {
    const { length } = [...(reason ?? '')];
    if (length > A38_MAX_REASON_LENGTH) {
      found.push(
        `a38.json: (w) the reason of ${workflow} ${job} has ${length} characters, the A38 policy allows ${A38_MAX_REASON_LENGTH}`,
      );
    }
  }
  return found;
}

// The rule for a draft, stated in CONTRIBUTING.md (compared after whitespace normalisation): no label `ci` is needed.
export const DRAFT_ORDER_SENTENCES = [
  'On a draft the Review 1 record starts the light checks as on any other pull request; the label `ci` is no condition of the gate and starts nothing.',
];
// The fallback for branches from before this rule, stated in CONTRIBUTING.md.
export const OLD_BRANCH_SENTENCES = [
  'The Hub dispatches a light workflow only with the inputs `pr`, `head` and `base`.',
  'A branch created before this rule carries the old `pr.yml`, whose `workflow_dispatch` declares `pr_number` and `base_ref` but no `head`: no light run may start there, because it would run without the head check, in a group no canceller reaches, with the whole Jest suite.',
  'GitHub refuses a dispatch with an input the file does not declare, so no light run is dispatched for such a head.',
];
// The remedy for an old branch whose required checks never run, the safe way for a fork, and what runs on comments.
export const FORK_AND_REMEDY_SENTENCES = [
  'The remedy, by the owner\'s order for such branches, is to merge `develop` into the branch once (an exception to "merge the base only on a conflict"); the branch then carries the new `pr.yml`.',
  "Never push a fork's head to a branch of this repository and dispatch it: that would run the fork's workflows and scripts with this repository's secrets.",
  'A person with write access takes the change into a branch of this repository by a new commit, and only after a review confirmed that no `.github/` change and no workflow or script change of the fork is taken over unreviewed.',
  'No workflow of this repository runs on a comment of the review process: the Hub of agent.dfx.swiss reads the review records and the `local_ci` record without a runner of this repository.',
  'The Review 1 record carries its facts in clear, so nothing in this repository parses the JSON of a review.',
];
// The exceptions, where the workflows run from, the race cost and the known limits of the cancellers, stated in
// CONTRIBUTING.md.
export const RULE_DOC_SENTENCES = [
  'The Hub of agent.dfx.swiss reads the review records without a runner of this repository: it judges A38 with its check run `agent/approval` and starts the light checks (see [The gate](#the-gate)).',
  "Here it holds for the release pull requests `develop` -> `staging` and `staging` -> `main` that `auto-release-pr.yaml` opens from this repository's own branches.",
  "**Where the workflows run from.** The light runs the Hub dispatches run from the head branch's files, and the cancellers (`push`, and `pull_request` `closed`) run from the files of the event's commit (the pushed commit, or the closed pull request's last merge commit), not from the default branch; a branch from before this rule therefore has no cancellers of its own.",
  'The former workflows `a38-guard.yml` (`dfx pr guard`), `a38-pr-event.yml` (`a38 pr event`) and `ci-after-review-1.yml` (`ci after review 1`) are removed: the CI start rule test fails when one comes back, when a workflow carries one of their names and when a `workflow_run` lists one.',
  'The accepted cost of that race is a runner for seconds.',
  'No branch may be named like `develop`, `staging` or `main` in another case (`Develop`, `MAIN`, ...): GitHub would treat it as the release branch in every expression.',
  "No two branches may differ only in case (`fix/A` and `fix/a`): GitHub's concurrency group names are case-insensitive, so both branches would share their light group, and a push of one would cancel the runs of the other.",
  'Only a closed pull request into `develop` from another branch of this repository is keyed by its head branch (the Hub dispatches only for those).',
  'A commit message with `[skip ci]`, `[ci skip]`, `[no ci]`, `[skip actions]`, `[actions skip]` or the trailer `skip-checks: true` (also `skip-checks:true`) skips the `push` workflows of that push, the cancellers included, so the older run of that branch keeps running.',
  'Closing a pull request that has a merge conflict starts no `pull_request` run at all, so its close cancels nothing; a later push of the branch or a newer run by hand in the same group still cancels the older run.',
  'A pull request from `develop`, `staging` or `main` into `develop` gets no dispatch from the Hub, in any case of the branch name: its run would join the push group of that branch and cancel its push run, and its close, keyed by the pull request number, would not cancel it.',
  "The rule holds for the workflow files as they are on `develop`; a pull request's own changes to workflow files take effect before Review 1.",
  'A commit that adds or changes a workflow with a `push` or `pull_request` trigger can start a runner on that commit, before any review.',
  "The failing first step of a dispatched light run holds only while the tip of the branch keeps that step: a dispatch runs the workflow file of the branch's tip, so a newer commit that changes or removes the step is not stopped by it.",
  "Changes to workflow files therefore need a person's review.",
  'The first step of `Release source branch` compares the same way and fails such a pull request too.',
  'A case-variant head therefore costs only the seconds of the failing first steps.',
  'Check runs belong to the commit, not to the pull request: a run of the same commit from elsewhere (a push of `develop`, another pull request) can show on it.',
  'For this rule only a run dispatched by the Hub or started by a person for that head counts.',
  'GitHub also starts no `pull_request` run while a pull request has a merge conflict: when a newer commit on `develop` or `staging` leaves a release pull request conflicted, no `synchronize` run joins its groups (PR CI `light-pr-ci-pr:<number>`, `Release source branch`), so the older run goes on to its end and its check runs stay on the old head.',
  'No workflow cancels it: a push canceller on those groups would race the new `pull_request` run once the conflict is resolved.',
  'In the head commit of a pull request such an instruction also skips its `pull_request` runs, the close canceller included, so closing that pull request cancels nothing.',
  'These markers and trailers must not be used in this repository.',
  'Such a branch carries no cancellers and the group names from before this rule until `develop` is merged into it once; until then neither a newer commit nor the close of its pull request cancels a run that a person started there by hand, and the Hub dispatches nothing for it.',
  'The Hub dispatches exactly the workflows that `lifecycle.light_workflows` of `.github/pr-guard.json` lists, `.github/workflows/pr.yml` and no other, and passes exactly the inputs each declares among `pr`, `head` and `base`.',
];
// The rule itself (items 1 to 5 and the release exception) and who counts as a poster, stated in CONTRIBUTING.md.
export const RULE_ITEM_SENTENCES = [
  "Here the rule covers every run that takes a runner on a pull request: the light checks, the control and signal workflows (`Release source branch`, notices) and the platform's CI controller.",
  'The label `ci` does not lift this.',
  'A draft is treated like any other pull request.',
  'The label `ci` is no condition of the gate.',
  'No heavy check runs in the CI: no workflow of this repository runs one for a pull request or a branch, neither automatically nor by hand. A check of the CI may only judge whether the result rows of the heavy test runs meet the criteria.',
  'That a newer commit cancels the runs of the older one says the A38 method, [Start and budget of the checks](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#start-and-budget-of-the-checks). On a release pull request a newer commit here cancels the older run of `Release source branch`, but never a running release gate (`release-gate-main.yml`): that runs to its end (see [What runs where](#what-runs-where)).',
  'The limits of this in this repository (skip instructions in a commit message, the trailer `skip-checks: true` included; the close of a conflicted pull request; a release pull request that a newer commit leaves conflicted; a branch from before this rule until `develop` is merged into it) are all listed under [The gate](#the-gate) and [What runs where](#what-runs-where).',
  'The deploy workflows keep their serialization.',
  'They get no review records in this repository and keep these checks automatically: the checks of the push runs of their head (DEV CI/CD and PR CI for `develop`, STG CI/CD for `staging`, see [Default CI budget](#default-ci-budget)), `Release source branch` and, for the release pull request into `main`, the statuses of the release gate `release gate`, and nothing else.',
  "A bot's association counts for nothing: no comment counts as a Review 1, whatever its author, also not one of `dfx-agent[bot]`.",
];
export const DOC_SENTENCES = [
  ...RULE_ITEM_SENTENCES,
  ...DRAFT_ORDER_SENTENCES,
  ...OLD_BRANCH_SENTENCES,
  ...FORK_AND_REMEDY_SENTENCES,
  ...RULE_DOC_SENTENCES,
];
// The topics of the pinned sentences, each with its sentences. The bullet of CONTRIBUTING.md that lists what this test
// fails on names every topic; every pinned sentence belongs to exactly one topic, so a new one needs its topic there.
export const DOC_TOPICS = [
  ['the rule items 1 to 5', RULE_ITEM_SENTENCES.slice(0, 8)],
  ['the release exception', RULE_ITEM_SENTENCES.slice(8, 9)],
  ['the bot rule', RULE_ITEM_SENTENCES.slice(9, 10)],
  ['the draft rule', DRAFT_ORDER_SENTENCES],
  [
    'branches from before this rule',
    [...OLD_BRANCH_SENTENCES, FORK_AND_REMEDY_SENTENCES[0], ...RULE_DOC_SENTENCES.slice(23, 24)],
  ],
  ['fork pull requests', FORK_AND_REMEDY_SENTENCES.slice(1, 3)],
  ['the runs on comments of the review process before Review 1', FORK_AND_REMEDY_SENTENCES.slice(3, 4)],
  ['the Review 1 record in clear', FORK_AND_REMEDY_SENTENCES.slice(4, 5)],
  ['the Hub and the release pull requests', RULE_DOC_SENTENCES.slice(0, 2)],
  ['where the workflows run from', RULE_DOC_SENTENCES.slice(2, 3)],
  ['the retired workflows', RULE_DOC_SENTENCES.slice(3, 4)],
  ['the cost of the dispatch race', RULE_DOC_SENTENCES.slice(4, 5)],
  ['branch names that differ only in case', RULE_DOC_SENTENCES.slice(5, 7)],
  ['the keying of a closed pull request', RULE_DOC_SENTENCES.slice(7, 8)],
  ['skip markers', [...RULE_DOC_SENTENCES.slice(8, 9), ...RULE_DOC_SENTENCES.slice(21, 23)]],
  [
    'conflicted pull requests (their close, and a release pull request that a newer commit leaves conflicted)',
    [...RULE_DOC_SENTENCES.slice(9, 10), ...RULE_DOC_SENTENCES.slice(19, 21)],
  ],
  ['back-merges', RULE_DOC_SENTENCES.slice(10, 11)],
  ["the pull request's own workflow changes", RULE_DOC_SENTENCES.slice(11, 15)],
  ['the cost of a case-variant release head', RULE_DOC_SENTENCES.slice(15, 17)],
  ['which runs count for a head', RULE_DOC_SENTENCES.slice(17, 19)],
  ['the light workflows the Hub dispatches', RULE_DOC_SENTENCES.slice(24, 25)],
  ['names a decision date', []],
];
export const DOC_LIST_START = '- this file lacks a pinned sentence:';
export const DOC_LIST_END = 'or this list omits one of these topics;';
export function docListProblems(text) {
  const flat = text.replace(/\s+/g, ' ');
  const from = flat.indexOf(DOC_LIST_START);
  const to = flat.indexOf(DOC_LIST_END, from);
  if (from < 0 || to < 0) return ['CONTRIBUTING.md: (m) lacks the list of the pinned topics'];
  const list = flat.slice(from, to);
  return DOC_TOPICS.filter(([topic]) => !list.includes(topic)).map(
    ([topic]) => `CONTRIBUTING.md: (m) the list of what the CI start rule test fails on omits the topic: ${topic}`,
  );
}
// The rule is stated without decision dates: the parts of CONTRIBUTING.md about it, each from its heading to the next
// one named here, hold no date and no "decided by the owner" / "owner decision": who decided and when belongs into the
// pull request, not into the rule. The release gate's section (Test and review protocol) and its workflow file follow
// the same rule.
export const RULE_DOC_SECTIONS = [
  ['### CI start rule', '### Every pull request is self-contained'],
  ['#### Updating baselines', '#### DFX Web Wallet coverage'],
  ['### Test and review protocol', '### Test architecture'],
];
export const DECISION_DATE = /\b\d{4}-\d{2}-\d{2}\b|decided by the owner|owner decision/i;
export function docDateProblems(text) {
  const problems = [];
  for (const [start, end] of RULE_DOC_SECTIONS) {
    const from = text.indexOf(`\n${start}\n`);
    const to = text.indexOf(`\n${end}\n`, from + 1);
    if (from < 0 || to < 0) {
      problems.push(`CONTRIBUTING.md: (m) lacks the section ${start} before ${end}`);
      continue;
    }
    const match = DECISION_DATE.exec(text.slice(from, to));
    if (match) problems.push(`CONTRIBUTING.md: (m) ${start} names a decision date (${match[0]}); state the rule only`);
  }
  return problems;
}
export function docProblems(text) {
  const flat = text.replace(/\s+/g, ' ');
  return DOC_SENTENCES.filter((sentence) => !flat.includes(sentence))
    .map((sentence) => `CONTRIBUTING.md: (m) lacks the sentence: ${sentence}`)
    .concat(docDateProblems(text))
    .concat(docListProblems(text));
}

// All problems of one workflow file; `name` is its file name, `text` its YAML; `prNames` the names of the workflows a
// pull-request event starts (for workflow_run).
export function problems(name, text, prNames = REAL_PR_WORKFLOW_NAMES) {
  const found = [];
  const fail = (rule, message) => found.push(`${name}: (${rule}) ${message}`);
  const workflow = parse(text);
  const on = triggers(workflow);
  const events = Object.keys(on);
  const automatic = events.filter((event) => !MANUAL.has(event));
  const prTriggered = events.some((event) => PR_EVENTS.includes(event));
  const jobs = checkedJobs(name, workflow);
  for (const [id, pin] of Object.entries(STATUS_JOBS[name] ?? {})) {
    const job = workflow?.jobs?.[id];
    if (job && jobSha256(job) !== pin) {
      fail('l', `the status job ${id} differs from its pinned content (sha256 ${jobSha256(job)}); update STATUS_JOBS`);
    }
  }
  const light = LIGHT[name] ?? [];
  const control = CONTROL[name] ?? [];
  const deploy = DEPLOY[name] ?? [];
  const canceller = CANCELLERS[name];
  const cancellerJobs = canceller?.jobs ?? [];
  // The directory a step runs in, and whether one of the commands it runs there (commandsOf) matches a pattern.
  const placeOf = (job, step) => {
    const own = [step, job.defaults?.run, workflow.defaults?.run].map((holder) => holder?.['working-directory']);
    return { dir: pathIn('/', String(own.find(Boolean) ?? '.')) ?? '/' };
  };
  const runs = (job, step, pattern) =>
    typeof step.run === 'string' && commandsOf(step.run, placeOf(job, step)).some((command) => pattern.test(command));

  // (a) No heavy work in the CI: every job is light, control, canceller or deploy, whatever starts it. No job of any
  // workflow scans the code or installs packages with a dependency audit.
  const listed = [...light, ...control, ...deploy, ...cancellerJobs];
  if (name in REMOVED_HEAVY) fail('a', `${name} was removed: heavy work runs only outside the CI`);
  const removedName = String(workflow?.name ?? '').toLowerCase();
  if (Object.values(REMOVED_HEAVY).includes(removedName)) {
    fail('a', `the workflow name ${removedName} is that of removed heavy work`);
  }
  for (const [id, job] of jobs) {
    const scan = (job.steps ?? []).find((step) => SCAN_ACTION.test(String(step.uses ?? '')));
    if (scan) fail('a', `job ${id} scans the code with ${scan.uses}`);
    for (const step of job.steps ?? []) {
      if (typeof step.run !== 'string' || !installsWithAudit(step.run, placeOf(job, step))) continue;
      fail('a', `job ${id} installs packages without --no-audit in step "${step.name ?? step.run.split('\n')[0]}"`);
    }
    if (!listed.includes(id)) {
      fail(
        'a',
        `job ${id} is not light, control, canceller or deploy; heavy work runs only outside the CI, also not by hand`,
      );
    }
  }

  // (b) A light job uses no service container, no job container, no service on the runner, no Docker and no browser, and
  // builds neither the app nor the widget.
  for (const [id, job] of jobs) {
    if (!light.includes(id)) continue;
    if (job.services) fail('b', `light job ${id} has services`);
    if (job.container) fail('b', `light job ${id} has a container`);
    if (typeof job.uses === 'string') fail('b', `light job ${id} calls the workflow ${job.uses}`);
    for (const step of job.steps ?? []) {
      const label = step.name ?? (typeof step.run === 'string' ? step.run.split('\n')[0] : step.uses);
      if ('uses' in step && !(LIGHT_ACTIONS[name] ?? []).includes(step.uses)) {
        fail(
          'b',
          `light job ${id} uses ${step.uses}, which is not in its pinned action list (${(LIGHT_ACTIONS[name] ?? []).join(', ')})`,
        );
      }
      if (typeof step.uses === 'string' && DOCKER_ACTION.test(step.uses)) {
        fail('b', `light job ${id} uses the Docker action ${step.uses}`);
      }
      if (runs(job, step, SERVICE_START)) {
        fail('b', `light job ${id} starts a service in step "${label}"`);
      }
      if (typeof step.uses === 'string' && BROWSER_ACTION.test(step.uses)) {
        fail('b', `light job ${id} uses the browser action ${step.uses}`);
      }
      if (runs(job, step, DOCKER_RUN)) {
        fail('b', `light job ${id} runs Docker in step "${label}"`);
      }
      if (typeof step.run === 'string' && runsBrowser(step.run, placeOf(job, step))) {
        fail('b', `light job ${id} runs a browser in step "${label}"`);
      }
      if (runs(job, step, BUILD_COMMAND)) {
        fail('b', `light job ${id} builds the app or the widget in step "${label}"`);
      }
    }
  }

  // (c) Every job of a light workflow carries exactly the light gate (the summary job `!cancelled() && (gate)`).
  if (light.length > 0) {
    if ('defaults' in (workflow ?? {}))
      fail('c', 'a light workflow has defaults; they could change how the fail-closed first step runs');
    if (sortedJson(workflow?.env ?? {}) !== sortedJson(LIGHT_WORKFLOW_ENV[name] ?? {})) {
      fail('c', `the workflow env must be exactly ${sortedJson(LIGHT_WORKFLOW_ENV[name] ?? {})}`);
    }
    for (const [id, job] of jobs) {
      if ('defaults' in job)
        fail('c', `light job ${id} has defaults; they could change how the fail-closed first step runs`);
      if (job['runs-on'] !== LIGHT_RUNS_ON) fail('c', `light job ${id} must run on exactly ${LIGHT_RUNS_ON}`);
      if (sortedJson(job.env ?? {}) !== sortedJson(LIGHT_JOB_ENV)) {
        fail('c', `light job ${id} env must be exactly ${sortedJson(LIGHT_JOB_ENV)}`);
      }
    }
    const summaries = SUMMARY_JOBS[name] ?? [];
    for (const [id, job] of jobs) {
      if (summaries.includes(id)) {
        if (!hasGate(job.if, true)) {
          fail(
            'c',
            `summary job ${id} must have exactly the condition !cancelled() && (light gate of the CI start rule)`,
          );
        }
      }
      if ('continue-on-error' in job) {
        fail('c', `light job ${id} has continue-on-error; a failed light job must fail its run`);
      }
      (job.steps ?? []).slice(1).forEach((step, index) => {
        if (ALLOWED_STATUS_STEPS.includes(`${name}:${id}:${step.name}`)) return;
        let allowed;
        try {
          allowed = laterStepAllowed(step.if);
        } catch (error) {
          fail('c', `light job ${id} step ${index + 2} "${step.name ?? ''}": ${error.message}`);
          return;
        }
        if (!allowed) {
          fail(
            'c',
            `light job ${id} step ${index + 2} "${step.name ?? ''}" can run after a failed step; with a status function only success() or success() && ... are allowed`,
          );
        }
      });
      if (!isStaleStep((job.steps ?? [])[0])) {
        fail('c', `job ${id} must start with exactly the step "${STALE_STEP.name}", before any checkout`);
      }
      if (summaries.includes(id)) {
        // checked above
      } else if (!hasGate(job.if)) {
        fail('c', `job ${id} lacks the light gate of the CI start rule`);
      }
    }
  }

  // (d) A newer commit cancels the run of the older one (a run GitHub starts for it; it starts none for skip markers or
  // while a pull request is conflicted, see CONTRIBUTING.md).
  const pushed = 'push' in on;
  if (light.length > 0) {
    const { group, cancel } = concurrencyOf(workflow);
    const expected = lightGroup(LIGHT_PREFIX[name]);
    if (typeof group !== 'string' || normalize(group) !== normalize(expected)) {
      fail('d', `the concurrency group must be exactly ${expected}`);
    }
    if (cancel !== true) fail('d', 'concurrency has no cancel-in-progress: true');
  } else if (canceller) {
    const { group, cancel } = concurrencyOf(workflow);
    const expected = cancelGroupOf(canceller.target);
    if (typeof group !== 'string' || normalize(group) !== normalize(expected)) {
      fail('d', `the canceller group must be exactly ${expected}, the group of ${canceller.target} for that branch`);
    }
    if (cancel !== true) fail('d', 'the canceller has no cancel-in-progress: true');
    if (sortedJson(triggerSet(on)) !== sortedJson(cancelTriggers(canceller.target))) {
      fail('d', `the canceller starts exactly on ${sortedJson(cancelTriggers(canceller.target))}`);
    }
    for (const [id, job] of jobs) {
      if (job.if !== false && normalize(job.if) !== normalize(CANCEL_IF)) {
        fail('d', `canceller job ${id} must be skipped by if: ${CANCEL_IF} (or false)`);
      }
    }
  } else if (name === RELEASE_GATE.file) {
    // The release gate: no workflow-level group (a skipped run would enter it and hold a real evaluation); its job
    // carries the pinned job-level group (g).
    if (workflow?.concurrency !== undefined)
      fail('d', 'the release gate must have no workflow-level concurrency group');
  } else if ((prTriggered || pushed) && !(name in DEPLOY) && !(name in SERIALIZED_CONTROL)) {
    const { group, cancel } = concurrencyOf(workflow);
    const expected = prTriggered ? GROUP : PUSH_GROUP;
    if (typeof group !== 'string') {
      fail('d', 'no workflow-level concurrency group');
    } else if (normalize(group) !== normalize(expected)) {
      fail('d', `the concurrency group must be exactly ${expected}`);
    }
    if (cancel !== true) fail('d', 'concurrency has no cancel-in-progress: true');
  }
  // (g) Deploy, serialized control and release gate workflows keep their pinned group and cancel-in-progress.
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

  // (n) Every light job is in a group of its own, and a matrix starts one job at a time. A job that calls another
  // workflow has no group: it would hold the group its called jobs wait for.
  if (name in LIGHT) {
    for (const [id, job] of jobs) {
      if (typeof job.uses === 'string') {
        if (job.concurrency !== undefined) fail('n', `job ${id} calls a workflow and must have no concurrency group`);
      } else if (sortedJson(job.concurrency) !== sortedJson(lightRunner(id))) {
        fail('n', `job ${id} must have exactly the concurrency ${sortedJson(lightRunner(id))}`);
      }
      if (job.strategy?.matrix !== undefined && job.strategy['max-parallel'] !== 1) {
        fail('n', `the matrix of job ${id} must have max-parallel: 1`);
      }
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

  // (f) A light workflow starts only on a release pull request, a push of develop, staging or main, or by hand with the
  // inputs pr, head and base (both required: without base there is no scope, and a full run is no light check);
  // pull_request_target runs outside the control allowlist nowhere.
  if (light.length > 0) {
    for (const event of events) {
      if (!LIGHT_EVENTS.includes(event)) {
        fail('f', `light workflow starts on ${event}; only ${LIGHT_EVENTS.join(', ')}`);
      }
    }
    if (!('workflow_dispatch' in on)) {
      fail('f', 'light workflow lacks workflow_dispatch');
    } else {
      const inputs = on.workflow_dispatch?.inputs ?? {};
      const keys = Object.keys(inputs);
      if (keys.length !== DISPATCH_INPUTS.length || !DISPATCH_INPUTS.every((key) => keys.includes(key))) {
        fail('f', `workflow_dispatch must have exactly the inputs ${DISPATCH_INPUTS.join(', ')}`);
      }
      if (inputs.head?.required !== true) fail('f', 'the dispatch input head must be required');
      if (inputs.base?.required !== true) {
        fail('f', 'the dispatch input base must be required; the CI has no full run without it');
      }
    }
    if (!('push' in on)) fail('f', 'light workflow lacks push of develop, staging or main');
    if ('push' in on) {
      const push = on.push;
      const branches = push?.branches;
      const listed = new Set(Array.isArray(branches) ? branches : []);
      const exact =
        Array.isArray(branches) &&
        branches.length === listed.size &&
        listed.size === LIGHT_PUSH_BRANCHES.length &&
        LIGHT_PUSH_BRANCHES.every((b) => listed.has(b));
      if (!exact) fail('f', `push must list exactly the branches ${LIGHT_PUSH_BRANCHES.join(', ')}`);
      for (const key of Object.keys(push ?? {})) {
        if (!['branches', 'paths', 'paths-ignore'].includes(key)) fail('f', `push has ${key}`);
      }
    }
    if ('pull_request' in on) {
      const types = on.pull_request?.types;
      if (
        !Array.isArray(types) ||
        types.length !== LIGHT_PR_TYPES.length ||
        !LIGHT_PR_TYPES.every((type) => types.includes(type))
      ) {
        fail('f', `pull_request types must be exactly ${LIGHT_PR_TYPES.join(', ')}`);
      }
    }
  }
  if ('pull_request_target' in on && control.length === 0) {
    fail('f', 'pull_request_target outside the control allowlist');
  }

  // (h) Control and canceller jobs do control work only: no npm, npx, node, yarn, pnpm, make or Docker in a step, and
  // only the actions the file uses today. The release gate's two exact lines (RELEASE_GATE_TOOL_LINES) are left out.
  for (const [id, job] of jobs) {
    if (![...control, ...cancellerJobs].includes(id)) continue;
    const actions = CONTROL_ACTIONS[name] ?? [];
    const toolLines = name === RELEASE_GATE.file ? RELEASE_GATE_TOOL_LINES : [];
    for (const step of job.steps ?? []) {
      const commands = String(step.run ?? '')
        .split('\n')
        .filter((line) => !toolLines.includes(line.trim()))
        .join('\n');
      if (CONTROL_TOOL.test(commands)) {
        fail('h', `control job ${id} runs a build or test tool in step "${step.name ?? step.run.split('\n')[0]}"`);
      }
      if (typeof step.uses === 'string' && !actions.includes(step.uses.split('@')[0])) {
        fail('h', `control job ${id} uses ${step.uses}, which is not in its allowlist`);
      }
    }
  }

  // (i) No automatically started job (light, control or deploy) starts another workflow, runs a heavy suite command or
  // has services or a container, and only a deploy builds the app or the widget.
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
        if (runs(job, step, WORKFLOW_START)) fail('i', `job ${id} starts a workflow in step "${label}"`);
        if (runs(job, step, HEAVY_COMMAND) || runsBrowser(step.run, placeOf(job, step))) {
          fail('i', `job ${id} runs a heavy suite command in step "${label}"`);
        }
        // Of a light job rule (b) says it.
        if (!light.includes(id) && !deploy.includes(id) && runs(job, step, BUILD_COMMAND)) {
          fail('i', `job ${id} is no deploy and builds the app or the widget in step "${label}"`);
        }
      }
    }
  }

  // (j) A pull-request event (a pull request, a comment or review on it, or the workflow_run of a workflow such an
  // event starts) of an ordinary pull request takes no runner before Review 1: every job it can start is
  // release-pull-request-only (light gate or release condition), the release gate's own, a canceller's or if: false.
  const runListed = on.workflow_run?.workflows;
  const chained =
    'workflow_run' in on && (!Array.isArray(runListed) || runListed.some((listed) => prNames.has(listed)));
  const prEvents = [...PR_RELATED.filter((event) => event in on), ...(chained ? ['workflow_run'] : [])];
  if (prEvents.length > 0) {
    const releaseOnly = light.length > 0 || RELEASE_ONLY_CONTROL.includes(name);
    for (const [id, job] of jobs) {
      const condition = normalize(job.if);
      const ok =
        job.if === false ||
        (light.includes(id) &&
          (hasGate(job.if) || ((SUMMARY_JOBS[name] ?? []).includes(id) && hasGate(job.if, true)))) ||
        (RELEASE_ONLY_CONTROL.includes(name) && condition === normalize(RELEASE_PR)) ||
        (name === RELEASE_GATE.file && id === RELEASE_GATE.job && condition === normalize(RELEASE_GATE_IF)) ||
        (cancellerJobs.includes(id) && condition === normalize(CANCEL_IF));
      if (!ok) {
        fail('j', `job ${id} can take a runner on ${prEvents.join(', ')} of an ordinary pull request before Review 1`);
      }
    }
    // A release-only workflow is filtered to the release bases, so a pull request into develop gets no run at all.
    for (const event of PR_EVENTS.filter((e) => e in on)) {
      const branches = on[event]?.branches;
      if (
        releaseOnly &&
        (!Array.isArray(branches) ||
          branches.length !== RELEASE_BASES.length ||
          !RELEASE_BASES.every((b) => branches.includes(b)))
      ) {
        fail(
          'j',
          `${event} must be filtered to exactly the branches ${RELEASE_BASES.join(', ')} (release pull requests)`,
        );
      }
      // The release gate is filtered to main: its job runs only for the release pull request staging -> main.
      if (
        name === RELEASE_GATE.file &&
        (!Array.isArray(branches) || sortedJson(branches) !== sortedJson(RELEASE_GATE_BASES))
      ) {
        fail('j', `${event} must be filtered to exactly the branches ${RELEASE_GATE_BASES.join(', ')} (release gate)`);
      }
      // A canceller's jobs are pinned to CANCEL_IF above and (d); its pull_request is `closed` only.
      if (!releaseOnly && name !== RELEASE_GATE.file && !canceller && jobs.some(([, job]) => job.if !== false)) {
        fail('j', `${event} starts a job that is not release-pull-request-only`);
      }
    }
  }

  // (k) The same, evaluated: no job condition is true for any simulated event of an ordinary pull request before
  // Review 1. A condition the evaluator cannot read fails as well.
  for (const scenario of ordinaryEvents(on, prNames)) {
    for (const [id, job] of jobs) {
      let runs;
      try {
        runs = jobRuns(job.if, scenario.context);
      } catch (error) {
        fail('k', `job ${id}: ${error.message}`);
        continue;
      }
      if (runs) fail('k', `job ${id} takes a runner on ${scenario.what}`);
    }
  }

  // (l) No job that is always skipped carries a required check name (a skipped required check counts as passed).
  // (t) The complete trigger set is the allowlisted one; a workflow outside the list starts by hand only; no workflow
  // starts on a status, a check or the merge queue; no retired workflow comes back, by file, by name or as a
  // workflow_run source.
  for (const event of REFUSED_EVENTS) {
    if (event in on) fail('t', `starts on ${event}`);
  }
  if (name in RETIRED_WORKFLOWS) fail('t', `${name} is retired; the Hub of agent.dfx.swiss does its work`);
  const workflowName = String(workflow?.name ?? '').toLowerCase();
  if (RETIRED_NAMES.includes(workflowName)) fail('t', `the workflow name ${workflowName} is retired`);
  for (const listed of [on.workflow_run?.workflows ?? []].flat()) {
    if (RETIRED_NAMES.includes(String(listed).toLowerCase())) {
      fail('t', `workflow_run lists the retired workflow ${String(listed).toLowerCase()}`);
    }
  }
  if (name in ALLOWED_TRIGGERS) {
    if (sortedJson(triggerSet(on)) !== sortedJson(ALLOWED_TRIGGERS[name])) {
      fail(
        't',
        `the triggers ${sortedJson(triggerSet(on))} are not the allowlisted ${sortedJson(ALLOWED_TRIGGERS[name])}`,
      );
    }
  } else if (automatic.length > 0) {
    fail('t', `a workflow outside the trigger allowlist starts on ${automatic.join(', ')}; it may start by hand only`);
  }
  // (z) A pinned control workflow equals its pinned content hash.
  if (name in PINNED_WORKFLOW_SHA256 && fileSha256(text) !== PINNED_WORKFLOW_SHA256[name]) {
    fail(
      'z',
      `the file differs from its pinned content (sha256 ${fileSha256(text)}); update PINNED_WORKFLOW_SHA256 visibly`,
    );
  }
  // (q) Every job condition, and the first step's condition of every light job, is checked raw before normalize(): a
  // `${{` only as exactly one `${{ … }}` with nothing around it.
  for (const [id, job] of jobs) {
    if (!rawTemplateOk(job.if))
      fail('q', `job ${id} has a condition with text around or inside its \${{ }} (raw, untrimmed)`);
    if (light.includes(id) && !rawTemplateOk((job.steps ?? [])[0]?.if)) {
      fail('q', `light job ${id} first step has a condition with text around or inside its \${{ }} (raw, untrimmed)`);
    }
  }
  // (c) The part jobs of a light workflow need nothing; the summary job needs exactly its parts.
  if (light.length > 0) {
    const summaries = SUMMARY_JOBS[name] ?? [];
    for (const [id, job] of jobs) {
      if (summaries.includes(id)) {
        const expected = LIGHT_SUMMARY_NEEDS[name]?.[id] ?? [];
        if (!Array.isArray(job.needs) || sortedJson(job.needs) !== sortedJson(expected)) {
          fail('c', `summary job ${id} must need exactly ${expected.join(', ')}`);
        }
      } else if ('needs' in job) {
        fail('c', `light part job ${id} has needs; a part job depends on no other job`);
      }
    }
  }
  for (const [id, job] of jobs) {
    const checkName = job.name ?? id;
    if ((job.if === false || cancellerJobs.includes(id)) && REQUIRED_CHECK_NAMES.includes(checkName)) {
      fail('l', `job ${id} is always skipped and carries the required check name ${checkName}`);
    }
  }
  // (l) The release gate's statuses: no job of any workflow carries the name of one of them, in any case (a skipped job
  // reports success under its name), and only the release gate and the pinned jobs of STATUS_JOBS write commit statuses.
  const gateContexts = releaseGateContexts();
  for (const [id, job] of jobs) {
    const jobName = String(job.name ?? id).trim();
    const taken = gateContexts.find((context) => context.toLowerCase() === jobName.toLowerCase());
    if (taken) fail('l', `job ${id} carries the name ${taken} of a release gate status`);
  }
  // (i) A run of a pull request or a comment ends within 9 minutes: no chain of `needs` takes longer.
  for (const event of PR_RUN_EVENTS.filter((e) => events.includes(e))) {
    for (const [id, minutes] of Object.entries(chainMinutes(workflow, event))) {
      if (minutes > PR_RUN_MINUTES) {
        fail(
          'i',
          `on ${event} the jobs up to ${id} may take ${minutes} minutes (timeout-minutes along needs; at most ${PR_RUN_MINUTES})`,
        );
      }
    }
  }
  if (name === RELEASE_GATE.file) {
    const dated = DECISION_DATE.exec(text);
    if (dated) fail('l', `the release gate names who decided or when (${dated[0]}); state the rule only`);
    releaseGateProblems(workflow, fail);
  } else if (
    !(name in STATUS_WRITERS) &&
    (grantsStatuses(workflow?.permissions) || jobs.some(([, job]) => grantsStatuses(job.permissions)))
  ) {
    fail(
      'l',
      'only the release gate and the pinned status jobs may write commit statuses (statuses: write, write-all)',
    );
  }

  return found;
}

// The workflows besides the release gate that may write commit statuses, each with its reason; each would be pinned as
// a whole file (z); single jobs are pinned in STATUS_JOBS. There is none: the A38 guard, which set its own status, is retired (RETIRED_WORKFLOWS), and the
// Hub's gate judges A38 with its check run agent/approval from outside GitHub Actions.
export const STATUS_WRITERS = {};
const grantsStatuses = (permissions) =>
  permissions === 'write-all' ||
  (typeof permissions === 'object' && permissions !== null && permissions.statuses === 'write');

// A run that a pull request or a comment on one starts finishes in under 10 minutes (CONTRIBUTING.md, "Unit tests"):
// for each of these events, the timeout-minutes of the jobs along every chain of `needs` sum to at most 9. A job without
// timeout-minutes has GitHub's 360; an expression is taken for that event, and one that gives no number counts as
// endless. A job whose condition is `false` never runs and counts 0.
export const PR_RUN_EVENTS = ['pull_request', 'pull_request_target', 'issue_comment'];
export const PR_RUN_MINUTES = 9;
export function chainMinutes(workflow, event) {
  const jobs = workflow?.jobs ?? {};
  const context = { github: { event_name: event, event: {} }, inputs: {} };
  const own = (job) => {
    if (job?.if === false) return 0;
    const timeout = job?.['timeout-minutes'];
    if (timeout === undefined) return 360;
    const value = typeof timeout === 'number' ? timeout : Number(interpolate(String(timeout), context));
    return Number.isFinite(value) ? value : Infinity;
  };
  const memo = new Map();
  const longest = (id, seen = new Set()) => {
    if (memo.has(id)) return memo.get(id);
    if (seen.has(id) || !(id in jobs)) return Infinity;
    seen.add(id);
    const needs = [jobs[id]?.needs ?? []].flat();
    const before = Math.max(0, ...needs.map((need) => longest(need, seen)));
    seen.delete(id);
    const total = before + own(jobs[id]);
    memo.set(id, total);
    return total;
  };
  return Object.fromEntries(Object.keys(jobs).map((id) => [id, longest(id)]));
}

// Every status context of the release gate: `release gate`, and `release gate / <item>` for each item.
export const releaseGateContexts = () => [
  RELEASE_GATE.context,
  ...RELEASE_GATE_ITEMS.map((item) => `${RELEASE_GATE.context} / ${item}`),
];

// (l) The release gate: no permissions at workflow level and exactly its own on its one job, which has one run step
// with the pinned environment (the recorders come only from the repository variable A38_RELEASE_RECORDERS); it judges the
// pull request of its event; it sets exactly the status `release gate`; it judges both lists with the scripts of the
// default branch and reads no workflow run.
function releaseGateProblems(workflow, fail) {
  if (sortedJson(workflow?.permissions) !== '{}')
    fail('l', 'the release gate workflow must have exactly permissions: {}');
  // No name of the gate (its workflow, jobs and statuses) carries the protocol's code name.
  if (workflow?.name !== RELEASE_GATE.name)
    fail('l', `the release gate workflow is named exactly ${RELEASE_GATE.name}`);
  for (const [id, job] of Object.entries(workflow?.jobs ?? {})) {
    if (/a38/i.test(String(job?.name ?? id)))
      fail('l', `the release gate job ${id} has a name without the protocol's code name`);
  }
  for (const context of releaseGateContexts()) {
    if (/a38/i.test(context))
      fail('l', `the release gate status ${context} has a name without the protocol's code name`);
  }
  const jobs = Object.keys(workflow?.jobs ?? {});
  if (sortedJson(jobs) !== sortedJson([RELEASE_GATE.job])) {
    fail('l', `the release gate has exactly the job ${RELEASE_GATE.job}`);
  }
  const job = workflow?.jobs?.[RELEASE_GATE.job] ?? {};
  if (sortedJson(job.permissions) !== sortedJson(RELEASE_GATE_JOB_PERMISSIONS)) {
    fail('l', `the release gate job permissions must be exactly ${sortedJson(RELEASE_GATE_JOB_PERMISSIONS)}`);
  }
  const steps = job.steps ?? [];
  if (steps.length !== 1 || typeof steps[0].run !== 'string' || steps[0].uses) {
    fail('l', 'the release gate job has exactly one run step and uses no action');
    return;
  }
  const env = steps[0].env ?? {};
  const expectedEnv = {
    GH_TOKEN: 'secrets.GITHUB_TOKEN',
    REPO: 'github.repository',
    NUMBER: 'github.event.pull_request.number',
    PR_HEAD: 'github.event.pull_request.head.sha',
    RECORDERS: 'vars.A38_RELEASE_RECORDERS',
    RUN_ID: 'github.run_id',
  };
  for (const [key, value] of Object.entries(expectedEnv)) {
    if (normalize(env[key]) !== value) fail('l', `the release gate step reads ${key} from ${value}`);
  }
  const run = steps[0].run;
  if (run.includes('${{')) fail('l', 'the release gate script has no expression; every value comes in through env');
  if (!run.includes(`context='${RELEASE_GATE.context}'`))
    fail('l', `the release gate sets the status ${RELEASE_GATE.context}`);
  for (const call of RELEASE_GATE_LISTS) {
    if (!run.split('\n').includes(call)) fail('l', `the release gate must judge its list with ${call}`);
  }
  if (/repos\/\$\{REPO\}\/actions\//.test(run))
    fail('l', 'the release gate reads no workflow run: a heavy result counts by its documented row alone');
}

const workflowFiles = () =>
  fs
    .readdirSync(workflowsDir)
    .filter((file) => /\.ya?ml$/.test(file))
    .sort();
const readWorkflow = (file) => fs.readFileSync(new URL(file, workflowsDir), 'utf8');
const realFiles = () => workflowFiles().map((file) => [file, readWorkflow(file)]);
const REAL_PR_WORKFLOW_NAMES = prWorkflowNames(realFiles());

test('every workflow keeps the CI start rule', () => {
  const files = workflowFiles();
  assert.ok(files.length > 0, 'there are workflows');
  const all = files.flatMap((file) => problems(file, readWorkflow(file)));
  assert.deepEqual(all, []);
});

test('the allowlists name only existing workflows and jobs', () => {
  const files = new Set(workflowFiles());
  const cancellers = Object.fromEntries(Object.entries(CANCELLERS).map(([file, c]) => [file, c.jobs]));
  for (const list of [LIGHT, CONTROL, DEPLOY, cancellers]) {
    for (const [file, ids] of Object.entries(list)) {
      assert.ok(files.has(file), `${file} exists`);
      const jobs = Object.keys(parse(readWorkflow(file)).jobs ?? {});
      for (const id of ids) assert.ok(jobs.includes(id), `${file} has the job ${id}`);
    }
  }
  for (const file of Object.keys(SERIALIZED_CONTROL)) assert.ok(file in CONTROL, `${file} is a control workflow`);
  for (const file of RELEASE_ONLY_CONTROL) assert.ok(file in CONTROL, `${file} is a control workflow`);
  for (const [file, ids] of Object.entries(SUMMARY_JOBS)) {
    for (const id of ids) assert.ok(LIGHT[file]?.includes(id), `${file} summary job ${id} is a light job`);
  }
  // The removed heavy work stays gone.
  for (const file of Object.keys(REMOVED_HEAVY)) assert.ok(!files.has(file), `${file} was removed`);
  // Every light workflow has its canceller and its group prefix; every job name of a light workflow is a required name.
  for (const file of Object.keys(LIGHT)) {
    assert.ok(LIGHT_PREFIX[file], `${file} has a group prefix`);
    assert.ok(
      Object.values(CANCELLERS).some((c) => c.target === file),
      `${file} has a canceller`,
    );
    for (const [, job] of checkedJobs(file, parse(readWorkflow(file)))) {
      assert.ok(REQUIRED_CHECK_NAMES.includes(job.name), `${file}: ${job.name} is in REQUIRED_CHECK_NAMES`);
    }
  }
  // No allowlist names a retired workflow.
  for (const list of [LIGHT, CONTROL, DEPLOY, CANCELLERS, ALLOWED_TRIGGERS, PINNED_CONCURRENCY]) {
    for (const file of Object.keys(RETIRED_WORKFLOWS)) assert.ok(!(file in list), `${file} is retired`);
  }
  for (const list of [CONTROL_ACTIONS, PINNED_WORKFLOW_SHA256, STATUS_WRITERS]) {
    for (const file of Object.keys(RETIRED_WORKFLOWS)) assert.ok(!(file in list), `${file} is retired`);
  }
});

// The Hub of agent.dfx.swiss replaced the guard, its signal and the gate (RETIRED_WORKFLOWS): none of their files is
// back, no workflow carries one of their names, no workflow_run lists one, and every light workflow keeps
// workflow_dispatch with the input head the Hub (or a person) dispatches it with.
test('the retired workflows stay gone and every light workflow keeps workflow_dispatch with the input head', () => {
  const files = workflowFiles();
  for (const file of Object.keys(RETIRED_WORKFLOWS)) assert.ok(!files.includes(file), `${file} is retired`);
  for (const file of files) {
    const workflow = parse(readWorkflow(file));
    assert.ok(
      !RETIRED_NAMES.includes(String(workflow?.name ?? '').toLowerCase()),
      `${file} is named like a retired one`,
    );
    const listed = triggers(workflow).workflow_run?.workflows ?? [];
    for (const name of [listed].flat()) {
      assert.ok(!RETIRED_NAMES.includes(String(name).toLowerCase()), `${file} waits for the retired workflow ${name}`);
    }
  }
  for (const file of Object.keys(LIGHT)) {
    const dispatch = triggers(parse(readWorkflow(file))).workflow_dispatch;
    assert.equal(
      dispatch?.inputs?.head?.required,
      true,
      `${file} keeps workflow_dispatch with the required input head`,
    );
  }
  // The same through problems(): each fails (t).
  const named = problems('x.yml', 'name: dfx pr guard\non:\n  workflow_dispatch:\njobs: {}\n').join('\n');
  assert.match(named, /\(t\) the workflow name dfx pr guard is retired/);
  const chained = problems(
    'y.yml',
    'name: y\non:\n  workflow_run:\n    workflows: [ci after review 1]\n    types: [completed]\njobs: {}\n',
  ).join('\n');
  assert.match(chained, /\(t\) workflow_run lists the retired workflow ci after review 1/);
  const file = problems('a38-pr-event.yml', 'name: z\non:\n  workflow_dispatch:\njobs: {}\n').join('\n');
  assert.match(file, /\(t\) a38-pr-event\.yml is retired/);
});

// The evaluator itself, and the conditions where they must be true: otherwise (k) would pass by reading everything as
// false.
test('the evaluator reads GitHub expressions as GitHub does', () => {
  const c = { github: { a: 'Develop', n: 3, labels: [{ name: 'CI' }, { name: 'x' }], e: null }, inputs: {} };
  assert.equal(evaluate("github.a == 'develop'", c), true);
  assert.equal(evaluate("contains(github.labels.*.name, 'ci')", c), true);
  assert.equal(evaluate("contains('Hello World', 'world')", c), true);
  assert.equal(evaluate("github.e == ''", c), true);
  assert.equal(evaluate('github.n == 3 && !github.e', c), true);
  assert.equal(evaluate("github.missing || 'x'", c), 'x');
  assert.equal(evaluate("format('pr:{0}-{1}', github.n, github.a)", c), 'pr:3-Develop');
  assert.equal(evaluate('github.labels[1].name', c), 'x');
  assert.equal(evaluate("${{ !cancelled() && (github.a != 'main') }}", c), true);
  assert.equal(jobRuns(undefined, c), true);
  assert.equal(jobRuns(false, c), false);
  assert.throws(() => evaluate('hashFiles(github.a)', c), /unknown function/);
  assert.throws(() => evaluate("github.a == 'x", c), /unterminated/);
  assert.throws(() => evaluate('github.a ==', c), /unexpected end/);
  assert.throws(() => evaluate('(github.a', c), /expected '\)'/);
  assert.throws(() => evaluate('github.a github.b', c), /unexpected token/);
  assert.throws(() => evaluate('github.a # x', c), /unexpected '#'/);
});

const dispatchContext = (head, refName = 'feature/x') => ({
  github: {
    event_name: 'workflow_dispatch',
    repository: REPO,
    sha: SHA,
    ref: `refs/heads/${refName}`,
    ref_name: refName,
    event: {},
  },
  inputs: { pr: '7', head, base: 'develop' },
});
const pushContext = (branch, sha = SHA) => ({
  github: { event_name: 'push', repository: REPO, sha, ref: `refs/heads/${branch}`, ref_name: branch, event: {} },
  inputs: {},
});

test('the light gate runs a push of develop, staging and main, a release pull request and a dispatch for the tip', () => {
  for (const branch of PUSH_BRANCHES) assert.equal(jobRuns(LIGHT_GATE, pushContext(branch)), true, branch);
  assert.equal(jobRuns(LIGHT_GATE, pushContext('feature/x')), false);
  for (const [base, head] of [
    ['staging', 'develop'],
    ['main', 'staging'],
  ]) {
    for (const draft of [true, false]) {
      const context = prContext('pull_request', { action: 'opened', base, head, draft, labels: [], fork: false });
      assert.equal(jobRuns(LIGHT_GATE, context), true, `${head} -> ${base}`);
      assert.equal(jobRuns(RELEASE_PR, context), true, `${head} -> ${base}`);
      const fork = prContext('pull_request', { action: 'opened', base, head, draft, labels: [], fork: true });
      assert.equal(jobRuns(LIGHT_GATE, fork), false, `fork ${head} -> ${base}`);
    }
  }
  assert.equal(jobRuns(LIGHT_GATE, dispatchContext(SHA)), true);
  // A newer commit between the gate's check and the dispatch: the jobs run and fail in their first step.
  assert.equal(jobRuns(LIGHT_GATE, dispatchContext(OTHER_SHA)), true);
  // The first step runs on every dispatch and every pull_request run (its bash decides), never on a push.
  assert.equal(jobRuns(STALE_STEP.if, dispatchContext(OTHER_SHA)), true);
  assert.equal(jobRuns(STALE_STEP.if, dispatchContext('')), true);
  assert.equal(jobRuns(STALE_STEP.if, dispatchContext(SHA)), true);
  assert.equal(jobRuns(STALE_STEP.if, pushContext('develop')), false);
  assert.equal(
    jobRuns(
      STALE_STEP.if,
      prContext('pull_request', {
        action: 'opened',
        base: 'staging',
        head: 'develop',
        draft: false,
        labels: [],
        fork: false,
      }),
    ),
    true,
  );
  // GitHub compares case-insensitively: a same-repo `Develop` into staging passes the job condition, which is why
  // the first step compares again in bash (see the behaviour test of that step).
  assert.equal(
    jobRuns(
      LIGHT_GATE,
      prContext('pull_request', {
        action: 'opened',
        base: 'staging',
        head: 'Develop',
        draft: false,
        labels: [],
        fork: false,
      }),
    ),
    true,
  );
  assert.equal(jobRuns(`!cancelled() && (${LIGHT_GATE})`, { ...dispatchContext(SHA), __cancelled: true }), false);
});

// Runs the `run` text of a step with bash and the given environment only (plus PATH); returns the exit code.
const runStep = (run, env) =>
  spawnSync('bash', ['-e', '-c', run], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' }).status;
const THIS_REPO = 'DFXswiss/app';
// Pull request cases [head repo, head ref, base ref, whether a release pull request], compared case-sensitively.
const RELEASE_CASES = [
  [THIS_REPO, 'develop', 'staging', true],
  [THIS_REPO, 'staging', 'main', true],
  [THIS_REPO, 'Develop', 'staging', false],
  [THIS_REPO, 'DEVELOP', 'staging', false],
  [THIS_REPO, 'Staging', 'main', false],
  [THIS_REPO, 'develop', 'Staging', false],
  [THIS_REPO, 'staging', 'Main', false],
  [THIS_REPO, 'develop', 'main', false],
  [THIS_REPO, 'feature/x', 'staging', false],
  ['someone/app', 'develop', 'staging', false],
  ['dfxswiss/app', 'develop', 'staging', false],
  ['', 'develop', 'staging', false],
];

test('the first step of every light job passes only the tip on a dispatch and only an exact release pull request', () => {
  const files = Object.keys(LIGHT);
  assert.ok(files.length > 0);
  for (const file of files) {
    const jobs = parse(readWorkflow(file)).jobs;
    for (const id of LIGHT[file]) {
      const step = jobs[id].steps[0];
      assert.ok(isStaleStep(step), `${file}:${id} starts with the pinned step`);
      const pr = (headRepo, headRef, baseRef) => ({
        EVENT: 'pull_request',
        HEAD_INPUT: '',
        HEAD_REF: headRef,
        BASE_REF: baseRef,
        HEAD_REPO: headRepo,
        REPO: THIS_REPO,
        GITHUB_SHA: SHA,
      });
      for (const [headRepo, headRef, baseRef, release] of RELEASE_CASES) {
        assert.equal(
          runStep(step.run, pr(headRepo, headRef, baseRef)),
          release ? 0 : 1,
          `${file}:${id} ${headRepo}:${headRef} -> ${baseRef}`,
        );
      }
      const dispatch = (head) => ({
        EVENT: 'workflow_dispatch',
        HEAD_INPUT: head,
        HEAD_REF: '',
        BASE_REF: '',
        HEAD_REPO: '',
        REPO: THIS_REPO,
        GITHUB_SHA: SHA,
      });
      assert.equal(runStep(step.run, dispatch(SHA)), 0, `${file}:${id} dispatch for the tip`);
      assert.equal(runStep(step.run, dispatch(OTHER_SHA)), 1, `${file}:${id} dispatch for a moved branch`);
      assert.equal(runStep(step.run, dispatch('')), 1, `${file}:${id} dispatch without head`);
      assert.equal(runStep(step.run, dispatch(SHA.toUpperCase())), 1, `${file}:${id} dispatch with an upper-case head`);
    }
  }
});

test('release-source-branch rejects every head but the exact previous branch, compared case-sensitively', () => {
  const steps = Object.values(parse(readWorkflow('release-source-branch.yml')).jobs).map((job) => job.steps?.[0]);
  const step = steps.find((s) => s?.name === 'Reject any head other than the previous branch of the release path');
  assert.ok(step, 'release-source-branch.yml has the head check as the first step of a job');
  assert.ok(!('if' in step) && !('continue-on-error' in step), 'the head check always runs and fails');
  for (const [headRepo, headRef, baseRef, release] of RELEASE_CASES) {
    const env = { BASE_REF: baseRef, HEAD_REF: headRef, HEAD_REPO: headRepo, THIS_REPO };
    assert.equal(runStep(step.run, env), release ? 0 : 1, `${headRepo}:${headRef} -> ${baseRef}`);
  }
});

test('every canceller enters exactly the group of its target for a pushed branch and a closed pull request', () => {
  const closed = (head, base = 'develop', fork = false) =>
    prContext('pull_request', { action: 'closed', base, head, draft: false, labels: [], fork });
  for (const [file, { target }] of Object.entries(CANCELLERS)) {
    const targetWorkflow = parse(readWorkflow(target));
    const canceller = parse(readWorkflow(file));
    // A run of the target on a branch: a dispatch on that branch.
    const runOn = (branch) =>
      interpolate(targetWorkflow.concurrency.group, {
        ...dispatchContext(SHA, branch),
      });
    for (const branch of ['feature/x', '01a25f9c-ci-after-review-1', 'fix_1.2']) {
      const run = runOn(branch);
      assert.equal(
        interpolate(canceller.concurrency.group, pushContext(branch, OTHER_SHA)),
        run,
        `${file} push ${branch}`,
      );
      assert.equal(interpolate(canceller.concurrency.group, closed(branch)), run, `${file} closed ${branch}`);
      // A fork's pull request with the same branch name is keyed by its number and cancels nothing of this repository.
      assert.equal(
        interpolate(canceller.concurrency.group, closed(branch, 'develop', true)).endsWith(':7') ||
          interpolate(canceller.concurrency.group, closed(branch, 'develop', true)).endsWith('pr:7'),
        true,
      );
      assert.notEqual(interpolate(canceller.concurrency.group, closed(branch, 'develop', true)), run);
    }
    // Closing a pull request from develop, staging or main never cancels a run of that branch.
    for (const [head, base] of [
      ['develop', 'staging'],
      ['staging', 'main'],
      ['develop', 'main'],
      ['main', 'develop'],
    ]) {
      const key = interpolate(canceller.concurrency.group, closed(head, base));
      assert.ok(key.endsWith('pr:7'), `${file} closed ${head} -> ${base}: ${key}`);
      assert.notEqual(key, runOn(head));
    }
    // Closing any pull request into staging or main is keyed by its number, also from a branch of this repository: its
    // own runs use that key, and the runs of its head branch (which belong to the pull requests into develop) stay.
    for (const [head, base] of [
      ['feature/x', 'main'],
      ['feature/x', 'staging'],
      ['develop', 'staging'],
      ['staging', 'main'],
    ]) {
      const key = interpolate(canceller.concurrency.group, closed(head, base));
      assert.ok(key.endsWith(':pr:7') || key.endsWith('-pr:7'), `${file} closed ${head} -> ${base}: ${key}`);
      assert.notEqual(key, runOn(head), `${file} closed ${head} -> ${base} cancels a run of ${head}`);
      assert.notEqual(
        key,
        interpolate(targetWorkflow.concurrency.group, pushContext(head)),
        `${file} closed ${head} -> ${base} cancels a push run of ${head}`,
      );
    }
    // Its job never takes a runner on its triggers.
    for (const job of Object.values(canceller.jobs)) {
      assert.equal(jobRuns(job.if, pushContext('feature/x')), false);
      assert.equal(jobRuns(job.if, closed('feature/x')), false);
    }
  }
  // The light checks: closing a release pull request cancels its own run (keyed by its number); develop, staging and
  // main keep their push groups, and their pushes start no light canceller.
  const light = parse(readWorkflow('pr.yml'));
  const lightCanceller = parse(readWorkflow('light-cancel-pr-ci.yml'));
  const release = prContext('pull_request', {
    action: 'opened',
    base: 'staging',
    head: 'develop',
    draft: false,
    labels: [],
    fork: false,
  });
  assert.equal(interpolate(light.concurrency.group, release), 'light-pr-ci-pr:7');
  assert.equal(interpolate(lightCanceller.concurrency.group, closed('develop', 'staging')), 'light-pr-ci-pr:7');
  const releaseMain = prContext('pull_request', {
    action: 'opened',
    base: 'main',
    head: 'staging',
    draft: false,
    labels: [],
    fork: false,
  });
  assert.equal(interpolate(light.concurrency.group, releaseMain), 'light-pr-ci-pr:7');
  assert.equal(interpolate(lightCanceller.concurrency.group, closed('staging', 'main')), 'light-pr-ci-pr:7');
  // Any other pull request into staging or main: its (skipped) pull_request run and its close share the number key.
  const intoMain = prContext('pull_request', {
    action: 'opened',
    base: 'main',
    head: 'feature/x',
    draft: false,
    labels: [],
    fork: false,
  });
  assert.equal(interpolate(light.concurrency.group, intoMain), 'light-pr-ci-pr:7');
  assert.equal(interpolate(lightCanceller.concurrency.group, closed('feature/x', 'main')), 'light-pr-ci-pr:7');
  for (const branch of PUSH_BRANCHES)
    assert.equal(interpolate(light.concurrency.group, pushContext(branch)), `light-pr-ci-${branch}`);
  assert.deepEqual(triggers(lightCanceller).push['branches-ignore'], PUSH_BRANCHES);
});

export const EMBEDDED_TEMPLATE_CONDITIONS = [
  "success() && '${{ always() }}'",
  "success() && '${{ success() }}'",
  "success() && github.ref != '${{ always() }}'",
  "success() && 'x${{ failure() }}y'",
];
export const COERCION_CONDITIONS = [
  "always() && 1 == '1'",
  'always() && null == 0',
  'always() && false == 0',
  "always() && '' == 0",
  "always() && fromJSON('true') == 1",
  "always() && contains(fromJSON('[1]'), '1')",
  "always() && format('{{0}}', 'x') == '{0}'",
];

test('a later light step is allowed only without a status function or as success() or success() && ...', () => {
  for (const condition of [
    undefined,
    "github.event_name == 'push'",
    'true',
    'success()',
    '${{ success() }}',
    'SUCCESS()',
    "success() && github.ref == 'refs/heads/develop'",
    'success() && (always() || failure())',
    "(success() && github.event_name == 'push')",
    'success() && always() && true',
    '${{success()}}',
    'success()\n',
  ]) {
    assert.equal(laterStepAllowed(condition), true, String(condition));
  }
  for (const condition of [
    ...COERCION_CONDITIONS,
    'always()',
    'Always()',
    'failure()',
    '!cancelled()',
    '${{ !success() }}',
    'success() || true',
    'always() == 1',
    "failure() == '1'",
    'success() == 0',
    "always() && github.ref == 'refs/heads/main'",
    'success() && false || always()',
    '(success()) || always()',
    'true && success()',
    'success()&&x || failure()',
    'cancelled()',
    'Cancelled()',
    // An embedded `${{ }}` (or a stray `}}`) is a template GitHub splits out, quotes or not.
    ...EMBEDDED_TEMPLATE_CONDITIONS,
    "github.ref != '${{ always() }}'",
    '${{ success() }} && ${{ always() }}',
    "success() && 'a}}b'",
    // Not trimmed: anything before or after the one `${{ }}` makes the value a template GitHub formats and runs.
    '${{ success() }} ',
    ' ${{ success() }}',
    '${{ success() }}\n',
    '\n${{ success() }}',
    '${{ success() }}x',
    // Unbalanced parentheses or brackets.
    'success() && (true',
    'success())',
    'success() && github.event.pull_request.labels[0',
    "github.event_name == 'push')",
  ]) {
    assert.equal(laterStepAllowed(condition), false, String(condition));
  }
  assert.throws(() => laterStepAllowed("always() && 'x"), /unterminated/);
  assert.equal(formatLikeGitHub('{{0}}', ['x']), '{0}');
  assert.equal(formatLikeGitHub('pr:{0}-{{x}}', [7]), 'pr:7-{x}');
  assert.throws(() => formatLikeGitHub('{1}', ['x']), /invalid placeholder/);
  assert.throws(() => formatLikeGitHub('a}b', []), /unmatched/);
});

test('(r) Release source branch is no required check of the guard or A38, so its skip passes nothing', () => {
  const prGuard = fs.readFileSync(new URL('.github/pr-guard.json', root), 'utf8');
  const a38 = fs.readFileSync(new URL('.github/a38.json', root), 'utf8');
  assert.deepEqual(configProblems(prGuard, a38), []);
  // Mutations: made required in the lifecycle, as a required workflow, or as an A38 job.
  const guard = JSON.parse(prGuard);
  guard.lifecycle.required_checks['.github/workflows/release-source-branch.yml'] = ['Release source branch'];
  assert.equal(configProblems(JSON.stringify(guard), a38).length, 1);
  const guard2 = JSON.parse(prGuard);
  guard2.lifecycle.required_workflows.push('.github/workflows/release-source-branch.yml');
  assert.equal(configProblems(JSON.stringify(guard2), a38).length, 1);
  const policy = JSON.parse(a38);
  policy.jobs.push({
    id: 'release',
    name: 'Release source branch',
    workflow: '.github/workflows/release-source-branch.yml',
    job: 'release-source',
  });
  assert.equal(configProblems(prGuard, JSON.stringify(policy)).length, 1);
});

test('(u) pr-guard.json ignores and a38.json excludes every canceller', () => {
  const prGuard = fs.readFileSync(new URL('.github/pr-guard.json', root), 'utf8');
  const a38 = fs.readFileSync(new URL('.github/a38.json', root), 'utf8');
  for (const file of Object.keys(CANCELLERS)) {
    const workflow = `.github/workflows/${file}`;
    // U11: one canceller missing in lifecycle.ignored_workflows.
    const guard = JSON.parse(prGuard);
    guard.lifecycle.ignored_workflows = guard.lifecycle.ignored_workflows.filter((path) => path !== workflow);
    assert.match(
      configProblems(JSON.stringify(guard), a38).join('\n'),
      /\(u\) lifecycle.ignored_workflows lacks/,
      `U11 ${file}`,
    );
    // U12: one canceller job missing in the A38 exclusions.
    const policy = JSON.parse(a38);
    policy.exclusions = policy.exclusions.filter((entry) => entry.workflow !== workflow);
    assert.match(
      configProblems(prGuard, JSON.stringify(policy)).join('\n'),
      /\(u\) exclusions lack the canceller job/,
      `U12 ${file}`,
    );
  }
});

test('(v) pr-guard.json lists exactly the light workflows for the Hub to dispatch after Review 1', () => {
  const prGuard = fs.readFileSync(new URL('.github/pr-guard.json', root), 'utf8');
  const a38 = fs.readFileSync(new URL('.github/a38.json', root), 'utf8');
  assert.deepEqual(JSON.parse(prGuard).lifecycle.light_workflows, ['.github/workflows/pr.yml']);
  // Every listed workflow declares the inputs the Hub passes: pr, head and base.
  for (const path of JSON.parse(prGuard).lifecycle.light_workflows) {
    const inputs =
      triggers(parse(readWorkflow(path.replace('.github/workflows/', '')))).workflow_dispatch?.inputs ?? {};
    assert.deepEqual(
      Object.keys(inputs)
        .filter((name) => ['pr', 'head', 'base'].includes(name))
        .sort(),
      ['base', 'head', 'pr'],
      path,
    );
  }
  // Mutations: the key missing, a deploy or control workflow added, the light workflow removed.
  for (const mutate of [
    (guard) => delete guard.lifecycle.light_workflows,
    (guard) => guard.lifecycle.light_workflows.push('.github/workflows/dev.yml'),
    (guard) => guard.lifecycle.light_workflows.push('.github/workflows/release-source-branch.yml'),
    (guard) => (guard.lifecycle.light_workflows = []),
    (guard) => (guard.lifecycle.light_workflows = '.github/workflows/pr.yml'),
  ]) {
    const guard = JSON.parse(prGuard);
    mutate(guard);
    assert.match(configProblems(JSON.stringify(guard), a38).join('\n'), /\(v\) lifecycle.light_workflows must be/);
  }
});

test('(w) no reason of an a38.json exclusion is over the limit of the A38 policy', () => {
  const prGuard = fs.readFileSync(new URL('.github/pr-guard.json', root), 'utf8');
  const a38 = fs.readFileSync(new URL('.github/a38.json', root), 'utf8');
  assert.deepEqual(configProblems(prGuard, a38), []);
  const withReason = (reason) => {
    const policy = JSON.parse(a38);
    policy.exclusions.find((entry) => entry.workflow === '.github/workflows/release-gate-main.yml').reason = reason;
    return configProblems(prGuard, JSON.stringify(policy));
  };
  // The limit itself passes, also in characters outside the BMP, which the policy counts once each.
  assert.deepEqual(withReason('x'.repeat(500)), []);
  assert.deepEqual(withReason('😀'.repeat(500)), []);
  // Mutation: one character more.
  assert.deepEqual(withReason('x'.repeat(501)), [
    'a38.json: (w) the reason of .github/workflows/release-gate-main.yml evaluate has 501 characters, the A38 policy allows 500',
  ]);
});

test('(t) every workflow has exactly its allowlisted triggers', () => {
  for (const file of Object.keys(ALLOWED_TRIGGERS)) assert.ok(workflowFiles().includes(file), `${file} exists`);
  assert.deepEqual(triggerSet({ push: { branches: ['x'], 'branches-ignore': undefined }, workflow_dispatch: null }), {
    push: { branches: ['x'], 'branches-ignore': undefined },
    workflow_dispatch: true,
  });
});

test('CONTRIBUTING.md states the draft rule and the fallback for old branches', () => {
  const text = fs.readFileSync(new URL('CONTRIBUTING.md', root), 'utf8');
  assert.deepEqual(docProblems(text), []);
});

// Each pinned sentence removed or changed alone fails the doc test.
for (const sentence of DOC_SENTENCES) {
  test(`doc mutation: CONTRIBUTING.md without "${sentence.slice(0, 50)}..." fails (m)`, () => {
    const raw = fs.readFileSync(new URL('CONTRIBUTING.md', root), 'utf8');
    const text = raw.replace(/\s+/g, ' ');
    assert.ok(text.includes(sentence));
    // Flattened text has no headings of their own line, so only the sentence check counts here.
    assert.equal(docProblems(text.replace(sentence, '')).filter((p) => p.includes('lacks the sentence')).length, 1);
  });
}
test('every pinned sentence belongs to exactly one topic, and CONTRIBUTING.md lists every topic', () => {
  const owned = DOC_TOPICS.flatMap(([, sentences]) => sentences);
  assert.deepEqual([...owned].sort(), [...DOC_SENTENCES].sort());
  assert.equal(new Set(owned).size, owned.length);
  assert.deepEqual(docListProblems(fs.readFileSync(new URL('CONTRIBUTING.md', root), 'utf8')), []);
});
// Each topic removed alone from the list fails the doc test.
for (const [topic] of DOC_TOPICS) {
  test(`doc mutation: the list of pinned topics without "${topic}" fails (m)`, () => {
    const text = fs.readFileSync(new URL('CONTRIBUTING.md', root), 'utf8').replace(/\s+/g, ' ');
    const from = text.indexOf(DOC_LIST_START);
    const to = text.indexOf(DOC_LIST_END, from);
    const list = text.slice(from, to);
    assert.ok(list.includes(topic), topic);
    const mutated = text.slice(0, from) + list.split(topic).join('(removed)') + text.slice(to);
    assert.deepEqual(docListProblems(mutated).length, 1);
  });
}
// A decision date in the rule's sections, each alone, fails the doc test.
for (const [label, date] of [
  ['an ISO date', ' (2026-12-10)'],
  ['decided by the owner on', ' This was decided by the owner on the tenth.'],
  ['owner decision of', ' (owner decision of the tenth)'],
]) {
  for (const [start] of RULE_DOC_SECTIONS) {
    test(`doc mutation: ${start} with ${label} fails (m)`, () => {
      const text = fs.readFileSync(new URL('CONTRIBUTING.md', root), 'utf8');
      assert.deepEqual(docDateProblems(text), []);
      const mutated = text.replace(`\n${start}\n\n`, `\n${start}\n\nThe rule.${date}\n\n`);
      assert.notEqual(mutated, text);
      assert.equal(docDateProblems(mutated).length, 1);
      assert.equal(docProblems(mutated).length, 1);
    });
  }
}
test('doc mutation: a draft that needs the label ci again fails (m)', () => {
  const text = fs.readFileSync(new URL('CONTRIBUTING.md', root), 'utf8');
  const labelled = text.replace(
    'the label `ci` is no condition of\n  the gate and starts nothing',
    'the label `ci` is a condition of\n  the gate',
  );
  assert.notEqual(labelled, text);
  assert.equal(docProblems(labelled).length, 1);
});

// A job that makes the visual baselines, for the mutations and the new workflows.
const RENDER_JOB =
  '  baselines:\n    runs-on: ubuntu-24.04-arm\n    steps:\n      - run: node scripts/visual/render.mjs\n';

// ---------------------------------------------------------------------------------------------------------------------
// Mutation matrix: each mutation alone, applied to the real workflow, makes the rule named fail. A mutation whose text
// is not found fails as well, so the matrix cannot go stale silently.

export const MUTATIONS = [
  [
    'M01 PR CI on pull requests into develop',
    'pr.yml',
    '  push:\n    branches: [develop, main]',
    '  pull_request:\n    branches: [develop]\n  push:\n    branches: [develop, main]',
    ['j'],
  ],
  [
    'M02 PR CI pull_request without branch filter',
    'pr.yml',
    '  push:\n    branches: [develop, main]',
    '  pull_request:\n    types: [opened, synchronize, reopened]\n  push:\n    branches: [develop, main]',
    ['j'],
  ],
  [
    'M03 PR CI on labeled',
    'pr.yml',
    '  push:\n    branches: [develop, main]',
    '  pull_request:\n    branches: [staging, main]\n    types: [opened, synchronize, reopened, labeled]\n  push:\n    branches: [develop, main]',
    ['f'],
  ],
  [
    'M04 PR CI lint with the old draft/label gate',
    'pr.yml',
    `    if: ${LIGHT_GATE}\n    runs-on: ubuntu-latest\n    # Guard`,
    "    if: github.event_name != 'pull_request' || !github.event.pull_request.draft || contains(github.event.pull_request.labels.*.name, 'ci')\n    runs-on: ubuntu-latest\n    # Guard",
    ['c'],
  ],
  [
    'M05 PR CI skips a stale dispatch instead of failing',
    'pr.yml',
    `(${DISPATCH_CLAUSE})\n    runs-on: ubuntu-latest\n    # Guard`,
    "(github.event_name == 'workflow_dispatch' && inputs.head == github.sha)\n    runs-on: ubuntu-latest\n    # Guard",
    ['c'],
  ],
  [
    'M06 PR CI build job with always()',
    'pr.yml',
    `    if: ${LIGHT_GATE}\n    runs-on: ubuntu-latest\n    permissions`,
    `    if: \${{ always() && (${LIGHT_GATE}) }}\n    runs-on: ubuntu-latest\n    permissions`,
    ['c'],
  ],
  [
    'M07 PR CI group per workflow and ref',
    'pr.yml',
    "group: light-pr-ci-${{ github.event_name == 'pull_request' && format('pr:{0}', github.event.pull_request.number) || github.ref_name }}",
    'group: ${{ github.workflow }}-${{ github.ref }}',
    ['d'],
  ],
  [
    'M08 PR CI release gate without the head repository',
    'pr.yml',
    `    if: ${LIGHT_GATE}\n    runs-on: ubuntu-latest\n    permissions`,
    `    if: ${LIGHT_GATE.replace(' && github.event.pull_request.head.repo.full_name == github.repository', '')}\n    runs-on: ubuntu-latest\n    permissions`,
    ['c'],
  ],
  [
    'M09 PR CI on issue_comment',
    'pr.yml',
    '  push:\n    branches: [develop, main]',
    '  issue_comment:\n    types: [created]\n  push:\n    branches: [develop, main]',
    ['f'],
  ],
  [
    'M10 PR CI dispatch input head optional',
    'pr.yml',
    '      head:\n        description: Head commit to check; every job fails in its first step unless it is the tip of the chosen branch\n        required: true',
    '      head:\n        description: Head commit to check; every job fails in its first step unless it is the tip of the chosen branch\n        required: false',
    ['f'],
  ],
  ['M11 PR CI cancel-in-progress false', 'pr.yml', '  cancel-in-progress: true', '  cancel-in-progress: false', ['d']],
  [
    'M19 Release source branch for every pull request into staging or main',
    'release-source-branch.yml',
    `    if: ${RELEASE_PR}\n`,
    '',
    ['j', 'k'],
  ],
  [
    'M20 Release source branch on develop',
    'release-source-branch.yml',
    '    branches:\n      - staging\n      - main',
    '    branches:\n      - develop\n      - staging\n      - main',
    ['j'],
  ],
  [
    'M39 canceller in another group',
    'light-cancel-pr-ci.yml',
    '|| github.ref_name }}\n  cancel-in-progress',
    '|| github.ref }}\n  cancel-in-progress',
    ['d'],
  ],
  [
    'M40 canceller without cancel-in-progress',
    'light-cancel-pr-ci.yml',
    'cancel-in-progress: true',
    'cancel-in-progress: false',
    ['d'],
  ],
  ['M41 canceller job runs', 'light-cancel-pr-ci.yml', `    if: ${CANCEL_IF}\n`, '', ['d']],
  [
    'M41b canceller job runs on push',
    'light-cancel-pr-ci.yml',
    `    if: ${CANCEL_IF}\n`,
    "    if: github.event_name == 'push'\n",
    ['d'],
  ],
  [
    'M42 canceller job with a required check name',
    'light-cancel-pr-ci.yml',
    'name: cancel older run',
    'name: Build and test',
    ['l'],
  ],
  // The canceller: on push and on close.
  [
    'H07 light canceller only on some branches',
    'light-cancel-pr-ci.yml',
    '  push:\n    branches-ignore: [develop, staging, main]\n  pull_request:',
    '  push:\n    branches: [develop]\n  pull_request:',
    ['d', 't'],
  ],
  [
    'H08 light canceller job runs on close',
    'light-cancel-pr-ci.yml',
    `    if: ${CANCEL_IF}\n`,
    "    if: github.event_name != 'push'\n",
    ['d', 'j', 'k'],
  ],
  [
    'H10 light canceller not on close',
    'light-cancel-pr-ci.yml',
    '  pull_request:\n    types: [closed]\n',
    '',
    ['d', 't'],
  ],
  [
    'H11 light canceller on every pull request event',
    'light-cancel-pr-ci.yml',
    '    types: [closed]',
    '    types: [opened, closed]',
    ['d', 't'],
  ],
  [
    'H12 closing a release pull request cancels the develop push run',
    'light-cancel-pr-ci.yml',
    " && github.head_ref != 'develop' && github.head_ref != 'staging' && github.head_ref != 'main'",
    '',
    ['d'],
  ],
  // (n) Every light job in a group of its own, and a matrix of one job at a time.
  ...['', '      max-parallel: 2\n'].map((limit) => [
    `H20 a light matrix ${limit ? 'of two at a time' : 'without a limit'}`,
    'pr.yml',
    '    name: Lint and Markdown format\n',
    `    name: Lint and Markdown format\n    strategy:\n${limit}      matrix:\n        part: [1, 2]\n`,
    ['n'],
  ]),
  ...['lint', 'build'].map((id) => [
    `H25 PR CI ${id} without a group of its own`,
    'pr.yml',
    `    concurrency:\n      group: ${lightRunner(id).group}\n      queue: max\n`,
    '',
    ['n'],
  ]),
  ['H26 PR CI without queue: max', 'pr.yml', '      queue: max\n', '', ['n']],
  [
    'H27 the light checks in one group per branch',
    'pr.yml',
    'group: light-${{ github.run_id }}-lint',
    'group: light-${{ github.ref_name }}',
    ['n'],
  ],
  [
    'H28 the light checks one after another',
    'pr.yml',
    'light-${{ github.run_id }}-build',
    'light-${{ github.run_id }}-lint',
    ['n'],
  ],
  // (a) No heavy check comes back into the CI, neither automatically nor by hand.
  [
    'H29 PR CI with a full run by hand again',
    'pr.yml',
    '        description: Base branch of the pull request\n        required: true',
    '        description: Base branch of the pull request (empty = the full run)\n        required: false',
    ['f'],
  ],
  ...[
    'node --test scripts/checks/release-gate.test.mjs',
    'bash scripts/deploy-prd-by-hand.test.sh',
    'bash scripts/handbook/image-smoke.sh',
    'node scripts/test-runs/start.js "e2e/stack setup"',
    'bash e2e-stack/scripts/run.sh',
    'bash scripts/checks/codeql-scan.sh',
    'bash scripts/checks/npm-audit.sh',
    'codeql database create db --language=actions',
    'npm audit --json',
    'npm run -s e2e:stack',
    "npm run 'e2e:stack'",
    'cd scripts/checks && bash codeql-scan.sh',
    'node scripts/visual/render.mjs a.spec.ts',
    'cd scripts/visual && node render.mjs --part 1/3',
    "cd scripts/visual && node 'render.mjs'",
    'node --no-warnings "scripts/visual/render.mjs" a.spec.ts',
    'node --check scripts/visual/render.mjs && node scripts/visual/render.mjs',
    'node -C development scripts/visual/render.mjs',
    'npx playwright test --project=chromium --update-snapshots=all',
    'cd e2e-stack/scripts && bash run.sh',
    'cd e2e-stack && ./scripts/run.sh',
    '(cd e2e-stack/scripts; node waystone-dev-acceptance.mjs)',
    'npm run e2e:waystone-dev',
    'npm --prefix e2e-stack audit',
    'npm --loglevel error run e2e:waystone-dev',
    'npm --prefix e2e-stack t',
    'node scripts/test-runs/start "e2e/stack setup"',
    'cd scripts/test-runs && node start',
  ].map((command) => [
    `H30 PR CI runs ${command}`,
    'pr.yml',
    '      - name: Run linter\n        run: npm run lint\n',
    `      - name: Heavy\n        if: github.event_name == 'workflow_dispatch'\n        run: ${command}\n`,
    ['i'],
  ]),
  ['H31 the DEV deploy also renders the baselines', 'dev.yml', '\njobs:\n', `\njobs:\n${RENDER_JOB}`, ['a', 'i']],
  [
    'H36 PR CI runs the full stack from its directory',
    'pr.yml',
    '      - name: Run linter\n        run: npm run lint\n',
    '      - name: Heavy\n        working-directory: e2e-stack/scripts\n        run: bash run.sh\n',
    ['i'],
  ],
  ...['pr.yml', 'prd.yml'].map((file) => [
    `H37 ${file} installs packages with a dependency audit`,
    file,
    '        run: npm ci --no-audit --no-fund\n',
    '        run: npm ci\n',
    ['a'],
  ]),
  ...['dev.yml', 'stg.yml', 'prd.yml'].map((file) => [
    `H40 ${file} installs Wrangler with a dependency audit`,
    file,
    'npm install -g --no-audit --no-fund wrangler@4',
    'npm install -g wrangler@4',
    ['a'],
  ]),
  [
    'H42 PR CI takes --no-audit back with a later --audit',
    'pr.yml',
    '        run: npm ci --no-audit --no-fund\n',
    '        run: npm ci --no-audit --no-fund --audit\n',
    ['a'],
  ],
  [
    'H43 PR CI names --no-audit only in a comment',
    'pr.yml',
    '        run: npm ci --no-audit --no-fund\n',
    '        run: |\n          npm ci # --no-audit --no-fund\n',
    ['a'],
  ],
  [
    'H39 a control job builds the app and the widget',
    'auto-release-pr.yaml',
    '    steps:\n',
    '    steps:\n      - run: bash scripts/deploy-prd-by-hand.sh build HEAD\n',
    ['i'],
  ],
  ...[
    'npm run build:dev',
    'npm run widget:dev',
    'bash scripts/build.sh dev',
    'bash scripts/deploy-prd-by-hand.sh build HEAD',
    'cd scripts && ./deploy-prd-by-hand.sh build HEAD',
    'timeout 60 ./scripts/deploy-prd-by-hand.sh build HEAD',
    'npx react-app-rewired build',
  ].map((command) => [
    `H35 PR CI builds with ${command}`,
    'pr.yml',
    '      - name: Run linter\n        run: npm run lint\n',
    `      - name: Heavy\n        if: github.event_name == 'workflow_dispatch'\n        run: ${command}\n`,
    ['b'],
  ]),
  [
    'H34 the DEV deploy also scans the code',
    'dev.yml',
    '    steps:\n',
    '    steps:\n      - uses: github/codeql-action/analyze@v4\n',
    ['a'],
  ],
  // Bypasses of the fail-closed first step.
  [
    'B01 stale step with continue-on-error',
    'pr.yml',
    '      - name: Stop unless this run may start\n',
    '      - name: Stop unless this run may start\n        continue-on-error: true\n',
    ['c'],
  ],
  [
    'B02 stale step with continue-on-error as an expression',
    'pr.yml',
    '      - name: Stop unless this run may start\n',
    "      - name: Stop unless this run may start\n        continue-on-error: ${{ github.event_name == 'workflow_dispatch' }}\n",
    ['c'],
  ],
  [
    'B03 stale step with shell true',
    'pr.yml',
    '      - name: Stop unless this run may start\n',
    "      - name: Stop unless this run may start\n        shell: 'true {0}'\n",
    ['c'],
  ],
  [
    'B04 stale step with timeout-minutes',
    'pr.yml',
    '      - name: Stop unless this run may start\n',
    '      - name: Stop unless this run may start\n        timeout-minutes: 0\n',
    ['c'],
  ],
  [
    'B05 stale step with working-directory',
    'pr.yml',
    '      - name: Stop unless this run may start\n',
    '      - name: Stop unless this run may start\n        working-directory: /nonexistent\n',
    ['c'],
  ],
  [
    'B06 type check stale step with continue-on-error',
    'pr.yml',
    `${STALE_YAML}      # Full history (fetch-depth: 0)`,
    `${STALE_YAML.replace('      - name: Stop unless this run may start\n', '      - name: Stop unless this run may start\n        continue-on-error: true\n')}      # Full history (fetch-depth: 0)`,
    ['c'],
  ],
  [
    'B06b summary stale step with continue-on-error',
    'pr.yml',
    `${STALE_YAML}${SUMMARY_STEP}`,
    `${STALE_YAML.replace('      - name: Stop unless this run may start\n', '      - name: Stop unless this run may start\n        continue-on-error: true\n')}${SUMMARY_STEP}`,
    ['c'],
  ],
  [
    'B07 Build and test job with continue-on-error',
    'pr.yml',
    '  build:\n    name: Build and test\n',
    '  build:\n    name: Build and test\n    continue-on-error: true\n',
    ['c'],
  ],
  [
    'B08 summary job with continue-on-error',
    'pr.yml',
    '  build:\n    name: Build and test\n',
    '  build:\n    name: Build and test\n    continue-on-error: ${{ true }}\n',
    ['c'],
  ],
  // Review 1 pass 6: the step-key gap and later steps on status functions.
  [
    'T11 first step with continue-on-error as an expression',
    'pr.yml',
    '      - name: Stop unless this run may start\n',
    '      - name: Stop unless this run may start\n        continue-on-error: ${{ inputs.head != github.sha }}\n',
    ['c'],
  ],
  [
    'S01 first step with shell true',
    'pr.yml',
    '      - name: Stop unless this run may start\n',
    "      - name: Stop unless this run may start\n        shell: 'true {0}'\n",
    ['c'],
  ],
  [
    'S03 lint job with continue-on-error',
    'pr.yml',
    '  lint:\n    name: Lint and Markdown format\n',
    '  lint:\n    name: Lint and Markdown format\n    continue-on-error: true\n',
    ['c'],
  ],
  [
    'S04a a later step on always()',
    'pr.yml',
    '      - name: Run linter\n',
    '      - name: Run linter\n        if: always()\n',
    ['c'],
  ],
  [
    'S04b a later step on failure()',
    'pr.yml',
    '      - name: Run linter\n        run: npm run lint',
    '      - name: Run linter\n        if: failure()\n        run: npm run lint',
    ['c'],
  ],
  [
    'S04c a later step on !cancelled()',
    'pr.yml',
    '      - name: Run tests\n',
    '      - name: Run tests\n        if: ${{ !cancelled() }}\n',
    ['c'],
  ],
  // Later steps judged as after a failed step: success() and any case of the status function names.
  [
    'R01 a later step on success() || true',
    'pr.yml',
    '      - name: Run linter\n',
    '      - name: Run linter\n        if: success() || true\n',
    ['c'],
  ],
  [
    'R02 a later step on !success()',
    'pr.yml',
    '      - name: Run linter\n        run: npm run lint',
    '      - name: Run linter\n        if: ${{ !success() }}\n        run: npm run lint',
    ['c'],
  ],
  [
    'R03 a later step on Always()',
    'pr.yml',
    '      - name: Run tests\n',
    '      - name: Run tests\n        if: Always()\n',
    ['c'],
  ],
  // Coercion and format(): GitHub runs each of these after a failed step.
  [
    "R04 a later step on always() && 1 == '1'",
    'pr.yml',
    '      - name: Run linter\n',
    "      - name: Run linter\n        if: always() && 1 == '1'\n",
    ['c'],
  ],
  [
    'R05 a later step on always() && null == 0',
    'pr.yml',
    '      - name: Run linter\n',
    '      - name: Run linter\n        if: always() && null == 0\n',
    ['c'],
  ],
  [
    'R06 a later step on always() && false == 0',
    'pr.yml',
    '      - name: Run linter\n',
    '      - name: Run linter\n        if: always() && false == 0\n',
    ['c'],
  ],
  [
    "R07 a later step on always() && '' == 0",
    'pr.yml',
    '      - name: Run linter\n',
    "      - name: Run linter\n        if: always() && '' == 0\n",
    ['c'],
  ],
  [
    "R08 a later step on always() && fromJSON('true') == 1",
    'pr.yml',
    '      - name: Run linter\n',
    "      - name: Run linter\n        if: always() && fromJSON('true') == 1\n",
    ['c'],
  ],
  [
    "R09 a later step on always() && contains(fromJSON('[1]'), '1')",
    'pr.yml',
    '      - name: Run linter\n',
    "      - name: Run linter\n        if: always() && contains(fromJSON('[1]'), '1')\n",
    ['c'],
  ],
  [
    "R10 a later step on always() && format('{{0}}', 'x') == '{0}'",
    'pr.yml',
    '      - name: Run linter\n',
    "      - name: Run linter\n        if: ${{ always() && format('{{0}}', 'x') == '{0}' }}\n",
    ['c'],
  ],
  // Event-independent rule: mixed-type comparisons and conditions on event values are refused as such.
  [
    'R11 a later step on always() == 1',
    'pr.yml',
    '      - name: Run linter\n',
    '      - name: Run linter\n        if: always() == 1\n',
    ['c'],
  ],
  [
    "R12 a later step on failure() == '1'",
    'pr.yml',
    '      - name: Run linter\n',
    "      - name: Run linter\n        if: failure() == '1'\n",
    ['c'],
  ],
  [
    'R13 a later step on success() == 0',
    'pr.yml',
    '      - name: Run linter\n',
    '      - name: Run linter\n        if: success() == 0\n',
    ['c'],
  ],
  [
    "R14 a later step on always() && github.ref == 'refs/heads/main'",
    'pr.yml',
    '      - name: Run linter\n',
    "      - name: Run linter\n        if: always() && github.ref == 'refs/heads/main'\n",
    ['c'],
  ],
  // Embedded templates in a later step's raw `if:` (GitHub splits them out, quotes or not).
  [
    "R15 a later step on success() && '${{ always() }}'",
    'pr.yml',
    '      - name: Run linter\n',
    "      - name: Run linter\n        if: success() && '${{ always() }}'\n",
    ['c'],
  ],
  [
    "R16 a later step on success() && '${{ success() }}'",
    'pr.yml',
    '      - name: Run linter\n',
    "      - name: Run linter\n        if: success() && '${{ success() }}'\n",
    ['c'],
  ],
  [
    "R17 a later step on success() && github.ref != '${{ always() }}'",
    'pr.yml',
    '      - name: Run linter\n',
    "      - name: Run linter\n        if: success() && github.ref != '${{ always() }}'\n",
    ['c'],
  ],
  [
    "R18 a later step on success() && 'x${{ failure() }}y'",
    'pr.yml',
    '      - name: Run linter\n',
    "      - name: Run linter\n        if: success() && 'x${{ failure() }}y'\n",
    ['c'],
  ],
  [
    'R19 a later step on cancelled()',
    'pr.yml',
    '      - name: Run linter\n',
    '      - name: Run linter\n        if: cancelled()\n',
    ['c'],
  ],
  // Neutralising the first step from outside: defaults and inherited env.
  [
    'V01 workflow defaults with shell true',
    'pr.yml',
    "env:\n  NODE_VERSION: '24.x'\n",
    "env:\n  NODE_VERSION: '24.x'\n\ndefaults:\n  run:\n    shell: 'true {0}'\n",
    ['c'],
  ],
  [
    'V02 lint job defaults with shell true',
    'pr.yml',
    '    name: Lint and Markdown format\n',
    "    name: Lint and Markdown format\n    defaults:\n      run:\n        shell: 'true {0}'\n",
    ['c'],
  ],
  [
    'V03 summary job defaults',
    'pr.yml',
    '    name: Build and test\n',
    '    name: Build and test\n    defaults:\n      run:\n        working-directory: /tmp\n',
    ['c'],
  ],
  [
    'V04 workflow env BASH_ENV',
    'pr.yml',
    "env:\n  NODE_VERSION: '24.x'\n",
    "env:\n  NODE_VERSION: '24.x'\n  BASH_ENV: /tmp/x\n",
    ['c'],
  ],
  [
    'V05 Build and test job env PATH',
    'pr.yml',
    '    name: Build and test\n',
    '    name: Build and test\n    env:\n      PATH: /tmp\n',
    ['c'],
  ],
  [
    'V06 extra workflow env name',
    'pr.yml',
    "env:\n  NODE_VERSION: '24.x'\n",
    "env:\n  NODE_VERSION: '24.x'\n  EXTRA: '1'\n",
    ['c'],
  ],
  [
    'V07 workflow env value changed',
    'pr.yml',
    "env:\n  NODE_VERSION: '24.x'\n",
    "env:\n  NODE_VERSION: '22.x'\n",
    ['c'],
  ],
  [
    'V08 lint job env BASH_FUNC',
    'pr.yml',
    '    name: Lint and Markdown format\n',
    "    name: Lint and Markdown format\n    env:\n      BASH_FUNC_exit%%: '() { :; }'\n",
    ['c'],
  ],
  // Text before or after the one `${{ }}` (not trimmed), and unbalanced parentheses.
  [
    'R20 a later step on "${{ success() }} "',
    'pr.yml',
    '      - name: Run linter\n',
    '      - name: Run linter\n        if: "${{ success() }} "\n',
    ['c'],
  ],
  [
    'R21 a later step on " ${{ success() }}"',
    'pr.yml',
    '      - name: Run linter\n',
    '      - name: Run linter\n        if: " ${{ success() }}"\n',
    ['c'],
  ],
  [
    'R22 a later step on a block scalar with a trailing newline',
    'pr.yml',
    '      - name: Run linter\n',
    '      - name: Run linter\n        if: |\n          ${{ success() }}\n',
    ['c'],
  ],
  [
    'R23 a later step on unbalanced parentheses',
    'pr.yml',
    '      - name: Run linter\n',
    '      - name: Run linter\n        if: success() && (true\n',
    ['c'],
  ],
  // Actions in light jobs: only the pinned ones, exactly with their refs.
  [
    'W01 a remote action in the lint job',
    'pr.yml',
    '      - name: Run linter\n',
    '      - name: Annotate\n        uses: some-owner/some-action@v1\n\n      - name: Run linter\n',
    ['b'],
  ],
  [
    'W02 a local action in the Unit tests job',
    'pr.yml',
    '      - name: Run tests\n',
    '      - name: Prepare\n        uses: ./.github/actions/prepare\n\n      - name: Run tests\n',
    ['b'],
  ],
  [
    'W03 a docker action in the lint job',
    'pr.yml',
    '      - name: Run linter\n        run: npm run lint',
    '      - name: Image\n        uses: docker://alpine:3\n      - name: Run linter\n        run: npm run lint',
    ['b'],
  ],
  ['W04 checkout at another ref', 'pr.yml', 'uses: actions/checkout@v7', 'uses: actions/checkout@main', ['b']],
  // The whole run text of the fail-closed first step and the runner.
  [
    'Y01 first step exits early on GITHUB_ACTIONS',
    'pr.yml',
    '        run: |\n          if [ "$EVENT"',
    '        run: |\n          [ -n "${GITHUB_ACTIONS:-}" ] && exit 0\n          if [ "$EVENT"',
    ['c'],
  ],
  [
    'Y02 first step exits early on RUNNER_OS',
    'pr.yml',
    '        run: |\n          if [ "$EVENT"',
    '        run: |\n          [ "${RUNNER_OS:-}" = Linux ] && exit 0\n          if [ "$EVENT"',
    ['c'],
  ],
  [
    'Y03 first step exits 1 only conditionally',
    'pr.yml',
    'the new head needs its own dispatch."\n              exit 1\n',
    'the new head needs its own dispatch."\n              [ -z "${CI:-}" ] && exit 1\n',
    ['c'],
  ],
  [
    'Y04 type check first step exits 0',
    'pr.yml',
    `${STALE_YAML}      # Full history (fetch-depth: 0)`,
    `${STALE_YAML.replace(/ {10}exit 1\n\n$/, '          exit 0\n\n')}      # Full history (fetch-depth: 0)`,
    ['c'],
  ],
  [
    'Y04b summary first step exits 0',
    'pr.yml',
    `${STALE_YAML}${SUMMARY_STEP}`,
    `${STALE_YAML.replace(/ {10}exit 1\n\n$/, '          exit 0\n\n')}${SUMMARY_STEP}`,
    ['c'],
  ],
  [
    'Y05 lint job on another runner',
    'pr.yml',
    '    runs-on: ubuntu-latest\n    # Guard, not a target',
    '    runs-on: self-hosted\n    # Guard, not a target',
    ['c'],
  ],
  [
    'Y06 type check job on another runner',
    'pr.yml',
    '    runs-on: ubuntu-latest\n    permissions',
    '    runs-on: [self-hosted, linux]\n    permissions',
    ['c'],
  ],
  [
    'Y06b summary job on another runner',
    'pr.yml',
    '    runs-on: ubuntu-latest\n    permissions: {}\n',
    '    runs-on: [self-hosted, linux]\n    permissions: {}\n',
    ['c'],
  ],
  // (q) Padded or block-scalar job conditions, raw before normalize().
  [
    'Q01 lint condition "${{ ... }} "',
    'pr.yml',
    `    if: ${LIGHT_GATE}\n    runs-on: ubuntu-latest\n    # Guard`,
    `    if: "\${{ ${LIGHT_GATE} }} "\n    runs-on: ubuntu-latest\n    # Guard`,
    ['q'],
  ],
  [
    'Q02 type check condition " ${{ ... }}"',
    'pr.yml',
    `    if: ${LIGHT_GATE}\n    runs-on: ubuntu-latest\n    permissions`,
    `    if: " \${{ ${LIGHT_GATE} }}"\n    runs-on: ubuntu-latest\n    permissions`,
    ['q'],
  ],
  [
    'Q02b summary condition " ${{ ... }}"',
    'pr.yml',
    `    if: \${{ !cancelled() && (${LIGHT_GATE}) }}\n`,
    `    if: " \${{ !cancelled() && (${LIGHT_GATE}) }}"\n`,
    ['q'],
  ],
  [
    'Q03 canceller condition as a block scalar',
    'light-cancel-pr-ci.yml',
    `    if: ${CANCEL_IF}\n`,
    `    if: |\n      \${{ ${CANCEL_IF} }}\n`,
    ['q'],
  ],
  [
    'Q06 Release source branch condition " ${{ ... }}"',
    'release-source-branch.yml',
    `    if: ${RELEASE_PR}\n`,
    `    if: " \${{ ${RELEASE_PR} }}"\n`,
    ['q'],
  ],
  [
    'Y07 first step compares the head ref case-insensitively',
    'pr.yml',
    '[ "$HEAD_REF" = develop ]',
    '[ "${HEAD_REF,,}" = develop ]',
    ['c'],
  ],
  ['Y08 first step without the repository check', 'pr.yml', '[ "$HEAD_REPO" = "$REPO" ] && ', '', ['c']],
  [
    'Y09 first step accepts any head into main',
    'pr.yml',
    '[ "$BASE_REF" = main ] && [ "$HEAD_REF" = staging ]',
    '[ "$BASE_REF" = main ]',
    ['c'],
  ],
  [
    'Y10 first step runs only on a dispatch',
    'pr.yml',
    "        if: github.event_name == 'workflow_dispatch' || github.event_name == 'pull_request'\n",
    "        if: github.event_name == 'workflow_dispatch'\n",
    ['c'],
  ],
  [
    'Y11 first step passes a pull_request run that is no release',
    'pr.yml',
    'light checks start only after Review 1."\n          exit 1\n',
    'light checks start only after Review 1."\n          exit 0\n',
    ['c'],
  ],
  [
    'Z12 release-source-branch compares the head ref case-insensitively',
    'release-source-branch.yml',
    '[ "$HEAD_REF" != "$expected" ]',
    '[ "${HEAD_REF,,}" != "$expected" ]',
    ['z'],
  ],
  [
    'Q08 first step condition "${{ ... }} "',
    'pr.yml',
    "        if: github.event_name == 'workflow_dispatch' || github.event_name == 'pull_request'\n        env:",
    "        if: \"${{ github.event_name == 'workflow_dispatch' || github.event_name == 'pull_request' }} \"\n        env:",
    ['q'],
  ],
  // Needs: part jobs need nothing, the summary job exactly its parts.
  [
    'K01 lint job needs Unit tests',
    'pr.yml',
    '  lint:\n    name: Lint and Markdown format\n',
    '  lint:\n    name: Lint and Markdown format\n    needs: [test]\n',
    ['c'],
  ],
  // (z) One byte changed in each pinned control workflow (a doubled space after the first `name:`).
  ...Object.keys(PINNED_WORKFLOW_SHA256).map((file, index) => [
    `Z${String(index + 1).padStart(2, '0')} one byte changed in ${file}`,
    file,
    'name: ',
    'name:  ',
    ['z'],
  ]),
  [
    'H14 closing a pull request into main cancels the runs of its head branch (light)',
    'light-cancel-pr-ci.yml',
    " && github.base_ref == 'develop'",
    '',
    ['d'],
  ],
  [
    'H13 closing a fork pull request cancels the branch of the same name',
    'light-cancel-pr-ci.yml',
    'github.event.pull_request.head.repo.full_name == github.repository && ',
    '',
    ['d'],
  ],
  [
    'M43 canceller also on develop',
    'light-cancel-pr-ci.yml',
    'branches-ignore: [develop, staging, main]',
    'branches-ignore: [staging, main]',
    ['d'],
  ],
  // The complete trigger set of every workflow.
  [
    'M61 auto release on push of every branch',
    'auto-release-pr.yaml',
    'branches: [develop, staging]',
    "branches: ['**']",
    ['t'],
  ],
  ['M62 deploy DEV on push of every branch', 'dev.yml', 'branches: [develop]', "branches: ['**']", ['t']],
  [
    'M65 PR CI on check_run',
    'pr.yml',
    '  push:\n    branches: [develop, main]',
    '  check_run:\n  push:\n    branches: [develop, main]',
    ['f', 't'],
  ],
  [
    'M66 PR CI on merge_group',
    'pr.yml',
    '  push:\n    branches: [develop, main]',
    '  merge_group:\n  push:\n    branches: [develop, main]',
    ['f', 't'],
  ],
  // D3: a stale dispatch fails closed in the first step of every light job.
  [
    'F01 lint without the stale step',
    'pr.yml',
    `${STALE_YAML}      - name: Checkout\n        uses: actions/checkout@v7\n        with:\n          fetch-depth: 2\n\n      - name: Use Node.js`,
    '      - name: Checkout\n        uses: actions/checkout@v7\n        with:\n          fetch-depth: 2\n\n      - name: Use Node.js',
    ['c'],
  ],
  [
    'F02 type check without the stale step',
    'pr.yml',
    `${STALE_YAML}      # Full history (fetch-depth: 0)`,
    '      # Full history (fetch-depth: 0)',
    ['c'],
  ],
  ['F02b summary without the stale step', 'pr.yml', `${STALE_YAML}${SUMMARY_STEP}`, SUMMARY_STEP, ['c']],
  [
    'F03 the stale step passes',
    'pr.yml',
    '          exit 1\n\n      # Full history (fetch-depth: 0)',
    '          exit 0\n\n      # Full history (fetch-depth: 0)',
    ['c'],
  ],
  [
    'F04 the stale step only on push',
    'pr.yml',
    `${STALE_YAML}      # Full history (fetch-depth: 0)`,
    `${STALE_YAML.replace("event_name == 'workflow_dispatch'", "event_name == 'push'")}      # Full history (fetch-depth: 0)`,
    ['c'],
  ],
  [
    'F05 the stale step after the checkout',
    'pr.yml',
    `${STALE_YAML}      - name: Checkout\n        uses: actions/checkout@v7\n        with:\n          fetch-depth: 2\n\n      - name: Use Node.js`,
    `      - name: Checkout\n        uses: actions/checkout@v7\n\n${STALE_YAML}      - name: Use Node.js`,
    ['c'],
  ],
  [
    'M45 auto release starts a workflow',
    'auto-release-pr.yaml',
    '          set -euo pipefail\n          failed=""',
    '          set -euo pipefail\n          gh workflow run pr.yml\n          failed=""',
    ['i'],
  ],
  // The release gate into main (every mutation also changes its pinned content, (z)).
  [
    'G01 release gate on a schedule',
    'release-gate-main.yml',
    '    types: [opened, synchronize, reopened]\n',
    '    types: [opened, synchronize, reopened]\n  schedule:\n    - cron: "0 * * * *"\n',
    ['t', 'z'],
  ],
  [
    'G11 release gate on a comment',
    'release-gate-main.yml',
    '    types: [opened, synchronize, reopened]\n',
    '    types: [opened, synchronize, reopened]\n  issue_comment:\n    types: [created]\n',
    ['t', 'z'],
  ],
  [
    'G14 release gate by hand',
    'release-gate-main.yml',
    '    types: [opened, synchronize, reopened]\n',
    '    types: [opened, synchronize, reopened]\n  workflow_dispatch:\n',
    ['t', 'z'],
  ],
  [
    'G02 release gate on any pull request into main',
    'release-gate-main.yml',
    " && github.base_ref == 'main' && github.head_ref == 'staging'\n",
    '\n',
    ['j', 'k', 'z'],
  ],
  [
    'G03 release gate on pull requests into every branch',
    'release-gate-main.yml',
    '    branches: [main]\n    types: [opened, synchronize, reopened]',
    '    types: [opened, synchronize, reopened]',
    ['j', 't', 'z'],
  ],
  [
    'G04 release gate with a workflow-level concurrency group',
    'release-gate-main.yml',
    'permissions: {}\n\njobs:',
    'permissions: {}\n\nconcurrency:\n  group: release-gate\n  cancel-in-progress: true\n\njobs:',
    ['d', 'z'],
  ],
  [
    'G05 release gate cancels a running evaluation',
    'release-gate-main.yml',
    'group: release-gate-main\n      cancel-in-progress: false',
    'group: release-gate-main\n      cancel-in-progress: true',
    ['g', 'z'],
  ],
  [
    'G06 release gate without the test runs',
    'release-gate-main.yml',
    '          judge_list test-runs scripts/test-runs/check.js\n',
    '',
    ['l', 'z'],
  ],
  [
    'G07 release gate started by a heavy suite',
    'release-gate-main.yml',
    '    types: [opened, synchronize, reopened]\n',
    '    types: [opened, synchronize, reopened]\n  workflow_run:\n    workflows: [Visual regression]\n    types: [completed]\n',
    ['t', 'z'],
  ],
  [
    'G08 release gate sets another status',
    'release-gate-main.yml',
    "context='release gate'",
    "context='Release gate'",
    ['l', 'z'],
  ],
  [
    'G09 release gate writes contents',
    'release-gate-main.yml',
    '      contents: read\n      issues: read',
    '      contents: write\n      issues: read',
    ['l', 'z'],
  ],
  [
    'G10 release gate on a check suite',
    'release-gate-main.yml',
    '    types: [opened, synchronize, reopened]\n',
    '    types: [opened, synchronize, reopened]\n  check_suite:\n    types: [completed]\n',
    ['t', 'z'],
  ],
  [
    'G12 release gate job named like its status',
    'release-gate-main.yml',
    '    name: Judge the release pull request',
    '    name: release gate',
    ['l', 'z'],
  ],
  [
    'G19 release gate job named like an item status in another case',
    'release-gate-main.yml',
    '    name: Judge the release pull request',
    '    name: Release Gate / Test runs',
    ['l', 'z'],
  ],
  [
    'G20 release gate workflow named with the protocol code',
    'release-gate-main.yml',
    'name: release gate\n\non:',
    'name: A38 release gate\n\non:',
    ['l', 'z'],
  ],
  [
    'G21 release gate job named with the protocol code',
    'release-gate-main.yml',
    '    name: Judge the release pull request',
    '    name: A38 judge the release pull request',
    ['l', 'z'],
  ],
  [
    'G22 release gate with a right to change runs (a self-cancel)',
    'release-gate-main.yml',
    '    permissions:\n      contents: read\n',
    '    permissions:\n      actions: write\n      contents: read\n',
    ['l', 'z'],
  ],
  [
    'G28 release gate reads the runs of a workflow',
    'release-gate-main.yml',
    '          judge_list test-runs',
    '          gh api "repos/${REPO}/actions/workflows/pr.yml/runs"\n          judge_list test-runs',
    ['l', 'z'],
  ],
  [
    'G24 release gate starts a heavy suite',
    'release-gate-main.yml',
    '          judge_list test-runs',
    '          gh workflow run pr.yml --ref staging\n          judge_list test-runs',
    ['i', 'z'],
  ],
  [
    'G25 release gate names a decision date',
    'release-gate-main.yml',
    '\nname: release gate\n',
    '\n# Decided on 2026-12-14.\nname: release gate\n',
    ['l', 'z'],
  ],
  [
    'G26 release gate names who decided',
    'release-gate-main.yml',
    '\nname: release gate\n',
    '\n# An owner decision.\nname: release gate\n',
    ['l', 'z'],
  ],
  [
    'G27 release gate takes longer than 9 minutes on a pull request',
    'release-gate-main.yml',
    '    timeout-minutes: 4\n',
    '    timeout-minutes: 10\n',
    ['i', 'z'],
  ],
  [
    'G23 release gate without its run number',
    'release-gate-main.yml',
    '          RUN_ID: ${{ github.run_id }}\n',
    '',
    ['l', 'z'],
  ],
  [
    'G16 release gate judges another number than that of its event',
    'release-gate-main.yml',
    'NUMBER: ${{ github.event.pull_request.number }}',
    'NUMBER: ${{ github.event.inputs.pr }}',
    ['l', 'z'],
  ],
  [
    'G17 release gate takes its recorders from elsewhere',
    'release-gate-main.yml',
    'RECORDERS: ${{ vars.A38_RELEASE_RECORDERS }}',
    'RECORDERS: ${{ github.event.inputs.recorders }}',
    ['l', 'z'],
  ],
  [
    'G18 release gate a group per pull request',
    'release-gate-main.yml',
    'group: release-gate-main\n',
    'group: release-gate-main-pr-${{ github.event.pull_request.number }}\n',
    ['g', 'z'],
  ],
  [
    'G13 the DEV deploy writes commit statuses',
    'dev.yml',
    'permissions:\n  contents: read\n',
    'permissions:\n  contents: read\n  statuses: write\n',
    ['l'],
  ],
];

// New workflows that a pull-request event would start, each alone.
export const NEW_WORKFLOWS = [
  [
    'N1 a workflow on issue_comment',
    'comment-bot.yml',
    'on:\n  issue_comment:\n    types: [created]\njobs:\n  answer:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n',
    ['a', 'j', 'k'],
  ],
  [
    'N2 a workflow on pull_request_review',
    'review-bot.yml',
    'on:\n  pull_request_review:\n    types: [submitted]\njobs:\n  answer:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n',
    ['a', 'j', 'k'],
  ],
  [
    'N3 a workflow on workflow_run of PR CI',
    'after-ci.yml',
    'on:\n  workflow_run:\n    workflows: [PR CI]\n    types: [completed]\njobs:\n  notify:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n',
    ['a', 'e'],
  ],
  [
    'N4 a notice on ready_for_review',
    'ci-on-ready.yaml',
    'on:\n  pull_request:\n    types: [ready_for_review]\nconcurrency:\n  group: ${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}\n  cancel-in-progress: true\njobs:\n  notice:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n',
    ['a', 'j', 'k'],
  ],
  [
    'N5 a skipped job with a required name on a pull request',
    'skipped.yml',
    'on:\n  pull_request:\nconcurrency:\n  group: ${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}\n  cancel-in-progress: true\njobs:\n  x:\n    name: Build and test\n    if: false\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n',
    ['a', 'l'],
  ],
  ...Object.keys(REMOVED_HEAVY).map((file) => [
    `N6 the removed heavy check ${file} by hand`,
    file,
    'on:\n  workflow_dispatch:\njobs:\n  run:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n',
    ['a'],
  ]),
  ...Object.values(REMOVED_HEAVY).map((name) => [
    `N7 the name of a removed heavy check, ${name}, in another file`,
    'another.yml',
    `name: ${name.toUpperCase()}\non:\n  workflow_dispatch:\njobs: {}\n`,
    ['a'],
  ]),
  [
    'N9 the rendering of the baselines by hand under another name',
    'baselines.yml',
    `name: Baselines\non:\n  workflow_dispatch:\njobs:\n${RENDER_JOB}`,
    ['a'],
  ],
  ...['workflow_dispatch', 'workflow_call', 'push', 'schedule'].map((event) => [
    `N8 a new heavy suite on ${event}`,
    'suite.yml',
    `on:\n  ${event}:\njobs:\n  suite:\n    runs-on: ubuntu-latest\n    services:\n      db:\n        image: postgres\n    steps:\n      - run: npm test\n`,
    ['a'],
  ]),
];

const rulesOf = (found) => [...new Set(found.map((line) => /: \(([a-z])\) /.exec(line)?.[1]))].sort();

for (const [label, file, from, to, rules] of MUTATIONS) {
  test(`mutation ${label} fails (${rules.join(', ')})`, () => {
    const original = readWorkflow(file);
    assert.ok(original.includes(from), `the mutation text is in ${file}: ${from}`);
    const mutated = original.replace(from, to);
    assert.notEqual(mutated, original);
    const found = problems(file, mutated);
    for (const rule of rules)
      assert.ok(rulesOf(found).includes(rule), `${label}: rule (${rule}) fails; got ${found.join('\n')}`);
  });
}

for (const [label, file, body, rules] of NEW_WORKFLOWS) {
  test(`new workflow ${label} fails (${rules.join(', ')})`, () => {
    const found = problems(file, body);
    for (const rule of rules)
      assert.ok(rulesOf(found).includes(rule), `${label}: rule (${rule}) fails; got ${found.join('\n')}`);
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The rules that check job contents, on small workflows.
// A light part job; each carries its timeout-minutes, because a pull request run must stay within 9 minutes (i).
const lightConcurrency = (id) => `    concurrency:\n      group: ${lightRunner(id).group}\n      queue: max\n`;
const lightJob = (id) =>
  `  ${id}:\n    if: ${LIGHT_GATE}\n    runs-on: ubuntu-latest\n    timeout-minutes: 7\n${lightConcurrency(id)}    steps:\n${STALE_YAML}      - run: npm test\n`;
const lightGood = [
  'on:',
  '  push:',
  '    branches: [develop, main]',
  '  workflow_dispatch:',
  '    inputs:',
  '      pr:',
  '        type: string',
  '      head:',
  '        required: true',
  '        type: string',
  '      base:',
  '        required: true',
  '        type: string',
  'env:',
  "  NODE_VERSION: '24.x'",
  'concurrency:',
  `  group: ${lightGroup('light-pr-ci')}`,
  '  cancel-in-progress: true',
  'jobs:',
  lightJob('lint'),
].join('\n');
const light = (body) => problems('pr.yml', body);

test('a compliant light workflow has no problem', () => {
  assert.deepEqual(light(lightGood), []);
  assert.deepEqual(
    light(lightGood.replace(`if: ${LIGHT_GATE}`, `if: \${{ ${LIGHT_GATE.replace(/ \|\| /g, '  ||\n      ')} }}`)),
    [],
  );
});

test('(a) a heavy job fails whatever starts it: automatically, by hand or called by another workflow', () => {
  const heavy = (on) =>
    `on: ${on}\nconcurrency:\n  group: x-\${{ github.ref }}\n  cancel-in-progress: true\njobs:\n  e2e:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx playwright test\n`;
  for (const on of ['push', 'pull_request', 'schedule', 'workflow_dispatch', 'workflow_call', '[workflow_dispatch]']) {
    assert.match(problems('e2e.yml', heavy(on)).join('\n'), /\(a\) job e2e is not light/, on);
  }
  assert.deepEqual(rulesOf(problems('e2e.yml', heavy('workflow_dispatch'))), ['a']);
});

test('(n) a job that calls a workflow has no group', () => {
  const caller = (extra) =>
    problems('pr.yml', `on:\n  workflow_dispatch:\njobs:\n  call:\n    uses: ./.github/workflows/x.yml\n${extra}`);
  assert.ok(!rulesOf(caller('')).includes('n'));
  const { group, queue } = lightRunner('call');
  assert.match(
    caller(`    concurrency:\n      group: ${group}\n      queue: ${queue}\n`).join('\n'),
    /\(n\) job call calls a workflow and must have no concurrency group/,
  );
});

test('(n) the light checks run side by side, however PR CI starts', () => {
  const jobs = checkedJobs('pr.yml', parse(readWorkflow('pr.yml'))).map(([, job]) => job);
  const groupsOf = (context, runId) =>
    jobs.map(({ concurrency }) =>
      interpolate(concurrency.group, { ...context, github: { ...context.github, run_id: runId } }),
    );
  for (const context of [dispatchContext(SHA), pushContext('develop'), pushContext('main')]) {
    for (const run of [5, 6]) {
      assert.deepEqual(
        groupsOf(context, run),
        LIGHT['pr.yml'].map((id) => `light-${run}-${id}`),
      );
    }
  }
});

test('(b) a light job with services, a container or Docker fails', () => {
  assert.match(
    light(
      lightGood.replace(
        '    runs-on: ubuntu-latest\n',
        '    runs-on: ubuntu-latest\n    services:\n      db:\n        image: postgres\n',
      ),
    ).join('\n'),
    /\(b\) light job lint has services/,
  );
  assert.match(
    light(
      lightGood.replace('    runs-on: ubuntu-latest\n', '    runs-on: ubuntu-latest\n    container: node:24\n'),
    ).join('\n'),
    /\(b\) light job lint has a container/,
  );
  assert.match(
    light(lightGood.replace('      - run: npm test', '      - uses: docker/build-push-action@v7')).join('\n'),
    /\(b\) .*Docker action/,
  );
  assert.match(
    light(lightGood.replace('      - run: npm test', '      - run: docker compose up -d')).join('\n'),
    /\(b\) .*runs Docker/,
  );
  assert.match(
    light(lightGood.replace('      - run: npm test', '      - uses: docker://postgres:16')).join('\n'),
    /\(b\) light job lint uses the Docker action docker:\/\/postgres:16/,
  );
  for (const run of ['sudo systemctl start postgresql', 'sudo service postgresql start', 'pg_ctl -D /tmp/db start']) {
    assert.match(light(lightGood.replace('npm test', run)).join('\n'), /\(b\) light job lint starts a service/, run);
  }
  assert.deepEqual(light(lightGood.replace('npm test', 'echo "the service starts later"')), []);
});

test('(b) a light job with a browser fails; the route ownership gate passes', () => {
  for (const run of [
    'npx playwright install --with-deps chromium',
    'npx playwright test --project=chromium',
    'npx playwright test',
    'node scripts/puppeteer-shot.js',
    'npm run synpress:setup',
    'npm run synpress:install-chrome',
    'npm run test:e2e:local',
    'npm ci && npm run test:e2e:metamask',
  ]) {
    assert.match(light(lightGood.replace('npm test', run)).join('\n'), /\(b\) light job lint runs a browser/, run);
  }
  const scripts = {
    e2e: 'npm run prepare-e2e && echo done',
    'prepare-e2e': 'yarn browsers',
    browsers: 'npx playwright install chromium',
    lint: 'eslint .',
  };
  assert.equal(runsBrowser('npm run e2e', { scripts }), true);
  assert.equal(runsBrowser('pnpm browsers', { scripts }), true);
  assert.equal(runsBrowser('npm run lint && npm test', { scripts }), false);
  // The script `test` of e2e-stack/package.json is a browser run, the one of the root is Jest.
  for (const run of ['cd e2e-stack && npm test', 'npm test --prefix e2e-stack', 'npm --prefix=e2e-stack run test']) {
    assert.equal(runsBrowser(run), true, run);
  }
  assert.equal(runsBrowser('npm test', { dir: '/e2e-stack' }), true);
  assert.equal(runsBrowser('(cd e2e-stack && npm ci --no-audit)\nnpm test'), false);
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
    light(lightGood.replace('      - run: npm test', '      - uses: browser-actions/setup-chrome@v1')).join('\n'),
    /\(b\) .*browser action/,
  );
  assert.deepEqual(light(lightGood.replace('npm test', 'npx playwright test --project=coverage-gate --no-deps')), []);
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
});

test('(a) a job of any workflow that installs packages with a dependency audit fails', () => {
  for (const run of [
    'npm ci',
    'npm ci --no-fund',
    'npm install marked@15.0.7',
    'npm i',
    'npm --prefix e2e-stack ci',
    'npm ci --no-audit --no-fund\nnpm ci --prefix e2e-stack',
    'npm ci --audit',
    'npm ci --no-audit --audit',
    'npm ci --no-audit --audit=true',
    'npm ci --audit=false --audit true',
    'npm ci --audit-level=high',
    'npm ci -- --no-audit',
    'npm clean-install-test',
    'npm ci \\\n  --no-fund',
    'npm ci # --no-audit',
    'npm ci \\\n  # --no-audit',
    'npm ci;# --no-audit',
    "echo it\\'s\nnpm ci # isn't --no-audit",
    "npm 'ci'",
    'npm --prefix e2e-stack "ci"',
    'echo "$(echo "a # b")" && npm ci',
    'echo ${name/ #/} && npm ci',
    'echo "`echo "a # b"`" && npm ci',
    'npm ci --prefix "$(pwd)" # --no-audit',
    'npm ci --prefix "$(pwd)" # --no-audit (optional)',
    'echo "$(echo $(date) "a # b")" && npm ci',
  ]) {
    assert.match(
      light(lightGood.replace('      - run: npm test', () => `      - run: ${JSON.stringify(run)}`)).join('\n'),
      /\(a\) job lint installs packages without --no-audit/,
      run,
    );
  }
  assert.equal(installsWithAudit('npm run setup', { scripts: { setup: 'npm ci' } }), true);
  for (const run of [
    'npm ci --no-audit --no-fund',
    "npm 'ci' --no-audit",
    'npm ci --audit=false',
    'npm ci --audit false',
    'npm ci --audit --no-audit',
    "bash -c 'npm ci --no-audit'",
    'npm ci --ignore-scripts \\\n  --no-audit',
    'npm ci --no-audit # not --audit',
    'npm ci --tag "a # b" --no-audit',
    "npm ci --tag 'a # b' --no-audit",
    'npm ci --tag "a \\" # b" --no-audit',
    'npm ci --tag a#b --no-audit',
    'npm ci --tag \\# --no-audit',
    'npm ci --tag a\\\n#b --no-audit',
    'npm install --prefix ./_handbook-deps --no-save --no-audit --no-fund marked@15.0.7',
    'npm run lint',
    'npm test',
  ]) {
    assert.equal(installsWithAudit(run), false, run);
  }
});

test('a heavy command or a build is found behind a new package script, an option with a value and without its .js', () => {
  const matches = (pattern, run, options) => commandsOf(run, options).some((command) => pattern.test(command));
  const scripts = {
    pages: 'react-app-rewired build',
    check: 'npm --prefix e2e-stack audit',
    rows: 'node scripts/test-runs/start',
  };
  assert.ok(matches(BUILD_COMMAND, 'npm run pages', { scripts }));
  assert.ok(matches(HEAVY_COMMAND, 'npm run check', { scripts }));
  assert.ok(matches(HEAVY_COMMAND, 'npm run rows', { scripts }));
  assert.ok(matches(HEAVY_COMMAND, 'npm --loglevel error audit --json'));
  assert.ok(matches(HEAVY_COMMAND, 'cd "$OUT" && node ../response-times/measure'));
  for (const run of [
    'react-app-rewired test --watchAll=false',
    'npm ci --no-audit --no-fund',
    'npm --prefix e2e-stack run lint',
    'node --test scripts/test-runs/start.test.js',
    'node scripts/test-runs/touched.js origin/develop',
    'echo $(date) # see (npm audit)',
  ]) {
    assert.ok(!matches(HEAVY_COMMAND, run) && !matches(BUILD_COMMAND, run), run);
  }
});

test('commandsOf follows package scripts, shell scripts and changes of directory', () => {
  const runsFile = (run, file, options) => assert.ok(commandsOf(run, options).includes(file), run);
  for (const run of [
    'bash scripts/build.sh',
    './scripts/build.sh dev',
    'cd scripts && bash build.sh',
    'cd "scripts"; ./build.sh',
    'CI=true bash -eu scripts/build.sh',
    'CI=true ./scripts/build.sh',
    'if ! scripts/build.sh; then exit 1; fi',
    'timeout 60 ./scripts/build.sh dev',
    'timeout --signal=KILL -k 5 1.5m scripts/build.sh',
    'timeout -s KILL "$LIMIT" scripts/build.sh',
    'CI=true nice -n 5 ./scripts/build.sh',
    'sudo -u root env A=1 ./scripts/build.sh',
    'bash -eo pipefail scripts/build.sh',
    'npm --loglevel error run build',
    'npm --silent rum build',
    'out=$(bash scripts/build.sh)',
    "bash -c 'cd scripts && ./build.sh'",
    'bash "$GITHUB_WORKSPACE/scripts/build.sh"',
    'cd e2e-stack && cd ../scripts && . ./build.sh',
    '(cd e2e-stack && echo) && bash scripts/build.sh',
    'root="$(cd e2e-stack && pwd)"\nbash scripts/build.sh',
    '# a comment ends with a backslash \\\nbash scripts/build.sh',
    'npm run build',
  ]) {
    runsFile(run, 'scripts/build.sh');
  }
  runsFile('bash build.sh', 'scripts/build.sh', { dir: '/scripts' });
  runsFile('bash scripts/checks/light-mode.sh', 'scripts/checks/release-evidence.sh');
  for (const run of [
    '# bash scripts/build.sh',
    'bash -n scripts/build.sh',
    'cat scripts/build.sh',
    'timeout 60 cat scripts/build.sh',
    'command -v scripts/build.sh',
    'npm test -- build',
    'cd e2e-stack && bash scripts/build.sh',
    'bash scripts/no-such-file.sh',
  ]) {
    assert.ok(!commandsOf(run).includes('scripts/build.sh'), run);
  }
  // A package script that calls itself ends.
  assert.equal(commandsOf('npm run loop', { scripts: { loop: 'npm run loop' } }).length, 6);
});

test('commandsOf follows the aliases of npm and its lifecycle hooks unless --ignore-scripts leaves the hooks out', () => {
  const runs = (run, script) => commandsOf(run, { scripts: { [script]: 'heavy' } }).includes('heavy');
  for (const [run, script] of [
    ['npm run lint', 'prelint'],
    ['npm run lint', 'postlint'],
    ['npm test', 'pretest'],
    ['npm t', 'test'],
    ['npm tst', 'posttest'],
    ['npm restart', 'prestart'],
    ['npm ci --no-audit', 'preinstall'],
    ['npm i --no-audit', 'postinstall'],
    ['npm install --no-audit', 'prepare'],
    ['npm cit --no-audit', 'pretest'],
    ['npm pack', 'prepack'],
    ['npm publish', 'prepublishOnly'],
    ['npm run lint --ignore-scripts=false', 'prelint'],
    ['npm run lint --ignore-scripts --no-ignore-scripts', 'prelint'],
    ['npm run lint -- --ignore-scripts', 'prelint'],
    ['npm run lint # --ignore-scripts', 'prelint'],
    // The named script itself runs all the same.
    ['npm run lint --ignore-scripts', 'lint'],
    ['npm --ignore-scripts t', 'test'],
  ]) {
    assert.ok(runs(run, script), `${run}: ${script}`);
  }
  for (const [run, script] of [
    ['npm run lint --ignore-scripts', 'prelint'],
    ['npm --ignore-scripts run lint', 'postlint'],
    ['npm run lint --ignore-scripts # not --no-ignore-scripts', 'prelint'],
    ['npm ci --ignore-scripts --no-audit', 'postinstall'],
    ['npm run lint', 'pretest'],
    ['npm run lint', 'postinstall'],
  ]) {
    assert.ok(!runs(run, script), `${run}: ${script}`);
  }
});

test('a hook added to package.json that starts a heavy run is found in the step of PR CI that runs its script', () => {
  const { scripts } = JSON.parse(readRepoFile('/package.json'));
  const { steps } = parse(readWorkflow('pr.yml')).jobs.lint;
  const isHeavy = (run, added) =>
    commandsOf(run, { scripts: { ...scripts, ...added } }).some((command) => HEAVY_COMMAND.test(command));
  const heavySteps = (added) => steps.filter(({ run }) => isHeavy(run ?? '', added)).map(({ name }) => name);
  assert.deepEqual(heavySteps({}), []);
  for (const hook of ['prelint', 'postlint']) {
    assert.deepEqual(heavySteps({ [hook]: 'npm run e2e:waystone-dev' }), ['Run linter'], hook);
    assert.deepEqual(heavySteps({ [hook]: 'node scripts/generate-version.js' }), [], hook);
  }
});

test('the patterns of the start rule come to an end on many options', () => {
  for (const run of ['bash -o', 'npm -x run', 'timeout -k 5', 'node -x y', `echo \\ "'`, 'echo ( \\\n']) {
    const [program, ...options] = run.split(' ');
    const command = `${program} ${`${options.join(' ')} `.repeat(1000)}!`;
    assert.ok(
      commandsOf(command).every((found) => !HEAVY_COMMAND.test(found) && !BUILD_COMMAND.test(found)),
      run,
    );
  }
});

test('(b) and (i) the light commands of this repository and those that only read a heavy script pass', () => {
  for (const run of [
    'npm run lint',
    'npm run lint --ignore-scripts',
    'npm --loglevel error run lint',
    'timeout 60 npm run lint',
    'npm t',
    'npm --prefix e2e-stack ci --no-audit --no-fund',
    'npm run format:md:check',
    'bash scripts/checks/type-check.sh',
    'bash scripts/release-ancestry.test.sh',
    'node --test scripts/checks/codeql-scan-report.test.mjs',
    'node scripts/test-runs/check.js',
    'node --check scripts/visual/render.mjs',
    'node -c scripts/visual/render.mjs',
    'node --no-warnings --check "scripts/visual/render.mjs"',
    'bash -n scripts/deploy-prd-by-hand.sh',
    'shellcheck scripts/deploy-prd-by-hand.sh',
    'cd e2e-stack && npm ci --no-audit --no-fund',
  ]) {
    assert.deepEqual(light(lightGood.replace('npm test', run)), [], run);
  }
});

test('(c) a later light step with a plain if: success() passes; one that can run after a failure fails', () => {
  assert.deepEqual(
    light(lightGood.replace('      - run: npm test', '      - if: success()\n        run: npm test')),
    [],
  );
  assert.match(
    light(lightGood.replace('      - run: npm test', '      - if: Failure()\n        run: npm test')).join('\n'),
    /\(c\) light job lint step 2 "" can run after a failed step/,
  );
});

test('(c) the light gate on every light job, and the summary job Build and test with exactly its parts', () => {
  const needed = LIGHT_SUMMARY_NEEDS['pr.yml'].build;
  const summaryIf = `\${{ !cancelled() && (${LIGHT_GATE}) }}`;
  const withJob = (id, condition, needs) =>
    `${lightGood}  ${id}:\n${needs ? `    needs: [${needs.join(', ')}]\n` : ''}    if: ${condition}\n    runs-on: ubuntu-latest\n    timeout-minutes: 9\n${lightConcurrency(id)}    steps:\n${STALE_YAML}      - run: echo\n`;
  assert.deepEqual(light(withJob('build', summaryIf, needed)), []);
  for (const condition of [LIGHT_GATE, `\${{ always() && (${LIGHT_GATE}) }}`]) {
    assert.match(light(withJob('build', condition, needed)).join('\n'), /\(c\) summary job build must have exactly/);
  }
  for (const needs of [undefined, needed.slice(1), [...needed, 'lint']]) {
    assert.match(light(withJob('build', summaryIf, needs)).join('\n'), /\(c\) summary job build must need exactly/);
  }
  // No other job has that condition or needs another one.
  assert.deepEqual(light(withJob('types', LIGHT_GATE)), []);
  assert.match(light(withJob('types', summaryIf)).join('\n'), /\(c\) job types lacks/);
  assert.match(light(withJob('types', LIGHT_GATE, ['lint'])).join('\n'), /\(c\) light part job types has needs/);
  assert.match(
    light(lightGood.replace(`if: ${LIGHT_GATE}`, `if: \${{ !cancelled() && (${LIGHT_GATE}) }}`)).join('\n'),
    /\(c\) job lint lacks/,
  );
  assert.match(light(lightGood.replace(`    if: ${LIGHT_GATE}\n`, '')).join('\n'), /\(c\) job lint lacks/);
  assert.match(
    light(
      lightGood.replace(
        `if: ${LIGHT_GATE}`,
        `if: ${LIGHT_GATE} || contains(github.event.pull_request.labels.*.name, 'ci')`,
      ),
    ).join('\n'),
    /\(c\) job lint lacks/,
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
    light(
      lightGood.replace('      - run: npm test', "      - if: github.event.label.name == 'e2e'\n        run: npm test"),
    ).join('\n'),
    /\(e\) job lint reacts to the label 'e2e'/,
  );
  assert.match(
    light(lightGood.replace('      - run: npm test', '      - run: jq \'.name == "ci:full"\'')).join('\n'),
    /\(e\) line \d+ names the label ci:full/,
  );
  assert.deepEqual(labelNames("contains(github.event.pull_request.labels.*.name, 'CI')"), ['CI']);
  assert.deepEqual(labelNames("github.event.label.name == 'ci' && 'e2e' != github.event.label.name"), ['ci', 'e2e']);
});

test('(f) a light workflow starts only on a push of develop or main and by hand', () => {
  // workflow_call passes (f); the trigger allowlist (t) of pr.yml has no workflow_call, so only (t) fails.
  assert.deepEqual(rulesOf(light(lightGood.replace('  push:\n', '  workflow_call:\n  push:\n'))), ['t']);
  assert.match(
    light(lightGood.replace(/  workflow_dispatch:\n(?: {4,}.*\n)*/, '')).join('\n'),
    /\(f\) light workflow lacks workflow_dispatch/,
  );
  assert.match(
    light(lightGood.replace('  push:\n    branches: [develop, main]\n', '')).join('\n'),
    /\(f\) light workflow lacks push/,
  );
  for (const branches of [
    '[develop, staging, main]',
    '[develop]',
    '[main]',
    '[staging, main]',
    '[main, feature]',
    '[main, main]',
  ]) {
    assert.match(
      light(lightGood.replace('branches: [develop, main]', `branches: ${branches}`)).join('\n'),
      /\(f\) push must list exactly the branches/,
      branches,
    );
  }
  assert.match(
    light(lightGood.replace('branches: [develop, main]', 'branches: [develop, main]\n    tags: [v*]')).join('\n'),
    /\(f\) push has tags/,
  );
  assert.match(
    light(lightGood.replace('      base:\n        required: true\n        type: string\n', '')).join('\n'),
    /\(f\) workflow_dispatch must have exactly the inputs/,
  );
  assert.match(
    light(lightGood.replace('      base:\n        required: true\n', '      base:\n')).join('\n'),
    /\(f\) the dispatch input base must be required; the CI has no full run without it/,
  );
  assert.match(
    light(lightGood.replace('  push:\n', '  pull_request_target:\n    types: [opened]\n  push:\n')).join('\n'),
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
  assert.match(
    problems(
      'release-gate-main.yml',
      readWorkflow('release-gate-main.yml').replace('cancel-in-progress: false', 'cancel-in-progress: true'),
    ).join('\n'),
    /\(g\) cancel-in-progress must stay false/,
  );
});

test('(h) control jobs run no build or test tool and only their pinned actions', () => {
  const signal = (step) =>
    `on:\n  pull_request:\n    branches: [staging, main]\n    types: [opened]\nconcurrency:\n  group: ${GROUP}\n  cancel-in-progress: true\njobs:\n  release-source:\n    if: ${RELEASE_PR}\n    runs-on: ubuntu-latest\n    timeout-minutes: 1\n    steps:\n${step}`;
  // The small control workflow has fewer pull_request types than the allowlist and is not the pinned file, so only (t)
  // and (z) fail on it.
  assert.deepEqual(rulesOf(problems('release-source-branch.yml', signal('      - run: echo "pull request"\n'))), [
    't',
    'z',
  ]);
  assert.match(
    problems('release-source-branch.yml', signal('      - run: npm ci && npm test\n')).join('\n'),
    /\(h\) control job release-source runs a build or test tool/,
  );
  assert.match(
    problems('release-source-branch.yml', signal('      - uses: actions/setup-node@v7\n')).join('\n'),
    /\(h\) control job release-source uses actions\/setup-node@v7/,
  );
  assert.match(
    problems(
      'auto-release-pr.yaml',
      readWorkflow('auto-release-pr.yaml').replace('    steps:\n', '    steps:\n      - run: npx something\n'),
    ).join('\n'),
    /\(h\) control job create-release-pr runs a build or test tool/,
  );
  // The release gate runs its two exact lines (the check of a list) and no other tool.
  const gate = readWorkflow(RELEASE_GATE.file);
  const lines = gate.split('\n').map((line) => line.trim());
  for (const line of RELEASE_GATE_TOOL_LINES) assert.equal(lines.filter((l) => l === line).length, 1, line);
  assert.ok(!rulesOf(problems(RELEASE_GATE.file, gate)).includes('h'));
  for (const [from, to] of [
    [' --ignore-scripts', ''],
    ['node "${tool}/${script}"', 'node "${data}/${script}"'],
    ['env -u GH_TOKEN npm ci', 'npm ci'],
    ["context='release gate'", "context='release gate'; npm test"],
  ]) {
    assert.ok(gate.includes(from), from);
    assert.match(
      problems(RELEASE_GATE.file, gate.replace(from, to)).join('\n'),
      /\(h\) control job evaluate runs a build or test tool/,
      to,
    );
  }
});

test('(i) no automatically started job starts a workflow, a heavy suite, services or a container', () => {
  const deploy = (extra) =>
    `on:\n  push:\n    branches: [develop]\nconcurrency:\n  group: deploy-dev\n  cancel-in-progress: true\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n${extra}    steps:\n      - run: echo\n`;
  // The small deploy lacks workflow_dispatch of the allowlist, so only (t) fails on it.
  assert.deepEqual(rulesOf(problems('dev.yml', deploy(''))), ['t']);
  assert.match(
    problems('dev.yml', deploy('    services:\n      db:\n        image: postgres:16\n')).join('\n'),
    /\(i\) job deploy starts automatically and has services/,
  );
  assert.match(
    problems('dev.yml', deploy('    uses: ./.github/workflows/pr.yml\n')).join('\n'),
    /\(i\) job deploy starts automatically and calls the workflow/,
  );
  for (const step of ['gh api -X POST repos/x/y/actions/workflows/e2e.yml/dispatches', 'gh run rerun 123']) {
    assert.match(
      problems('dev.yml', deploy('').replace('run: echo', `run: ${step}`)).join('\n'),
      /\(i\) job deploy starts a workflow/,
    );
  }
  assert.match(
    problems('dev.yml', deploy('').replace('run: echo', 'run: bash e2e-stack/scripts/run.sh')).join('\n'),
    /\(i\) .*heavy suite command/,
  );
});

// ---------------------------------------------------------------------------------------------------------------------
// The release gate into main (release-gate-main.yml). Its script's behaviour is proven in release-gate.test.mjs; here
// its job condition, its place in the allowlists and the status it owns.
const releaseGateRuns = (context) => jobRuns(RELEASE_GATE_IF, context);

test('release gate: only the release pull request into main starts it, when it opens or gets a commit', () => {
  const { on, jobs } = parse(readWorkflow(RELEASE_GATE.file));
  assert.deepEqual(on, { pull_request: { branches: ['main'], types: ['opened', 'synchronize', 'reopened'] } });
  assert.deepEqual(Object.keys(jobs), [RELEASE_GATE.job]);
  for (const action of on.pull_request.types) {
    assert.equal(
      releaseGateRuns(
        prContext('pull_request', { action, base: 'main', head: 'staging', draft: false, labels: [], fork: false }),
      ),
      true,
      action,
    );
  }
  // two release pull requests (one closed, the next one at the same head) never judge side by side
  assert.deepEqual(jobs.evaluate.concurrency, { group: 'release-gate-main', 'cancel-in-progress': false });
});

test('release gate: a same-repository branch Staging into main runs its job (case-insensitive condition), so its script must fail it', () => {
  // GitHub compares strings case-insensitively: the job condition lets a branch `Staging` (or `STAGING`) into main run
  // evaluate. Its script compares the head branch case-sensitively and fails that run (release-gate.test.mjs); it must
  // keep that comparison.
  for (const head of ['Staging', 'STAGING']) {
    const context = prContext('pull_request', {
      action: 'opened',
      base: 'main',
      head,
      draft: false,
      labels: [],
      fork: false,
    });
    assert.equal(jobRuns(RELEASE_GATE_IF, context), true, head);
  }
  const script = parse(readWorkflow(RELEASE_GATE.file)).jobs.evaluate.steps[0].run;
  assert.ok(script.includes(`[ "$head_ref" != 'staging' ]`), 'evaluate compares the head branch case-sensitively');
  assert.ok(
    /echo "::error::#\$\{NUMBER\}: a pull request into main .*\n\s+exit 1\n/.test(script),
    'evaluate fails the run of a pull request into main that is no release pull request',
  );
});

test('release gate: every other pull request skips its job (no runner)', () => {
  const pr = (shape) =>
    prContext('pull_request', { action: 'opened', draft: false, labels: [], fork: false, ...shape });
  assert.equal(releaseGateRuns(pr({ base: 'main', head: 'feature' })), false);
  assert.equal(releaseGateRuns(pr({ base: 'main', head: 'develop' })), false);
  assert.equal(releaseGateRuns(pr({ base: 'main', head: 'staging', fork: true })), false);
  assert.equal(releaseGateRuns(pr({ base: 'staging', head: 'develop' })), false);
  assert.equal(releaseGateRuns(pr({ base: 'develop', head: 'staging' })), false);
});

test('release gate: it is the only writer of its statuses, and no job is named like one', () => {
  const files = workflowFiles();
  const writers = files.filter((file) => {
    const workflow = parse(readWorkflow(file));
    return (
      grantsStatuses(workflow?.permissions) ||
      Object.values(workflow?.jobs ?? {}).some((job) => grantsStatuses(job.permissions))
    );
  });
  assert.deepEqual(
    writers.sort(),
    [RELEASE_GATE.file, ...Object.keys(STATUS_JOBS), ...Object.keys(STATUS_WRITERS)].sort(),
  );
  for (const file of Object.keys(STATUS_WRITERS)) assert.ok(file in PINNED_WORKFLOW_SHA256, `${file} is pinned`);
  // A job without permissions in a workflow without top-level permissions would get the repository's default token,
  // which can write commit statuses: every workflow sets its top-level permissions.
  const unset = files.filter((file) => !('permissions' in (parse(readWorkflow(file)) ?? {})));
  assert.deepEqual(unset, []);
  const contexts = releaseGateContexts().map((context) => context.toLowerCase());
  assert.ok(contexts.includes('release gate / test runs'));
  const named = files.flatMap((file) =>
    Object.values(parse(readWorkflow(file))?.jobs ?? {})
      .filter((job) =>
        contexts.includes(
          String(job.name ?? '')
            .trim()
            .toLowerCase(),
        ),
      )
      .map(() => file),
  );
  assert.deepEqual(named, []);
});

// The status jobs of PR CI: when they run, and what their scripts send, run by bash with a stand-in for `gh`.
const statusJobs = () => parse(readWorkflow('pr.yml')).jobs;
function runStatusJob(id, env, failures = 0) {
  const dir = fs.mkdtempSync(`${os.tmpdir()}/status-job-`);
  const calls = `${dir}/calls`;
  fs.writeFileSync(calls, '');
  // It notes each argument list and fails the first `failures` calls.
  fs.writeFileSync(
    `${dir}/gh`,
    `#!/bin/bash\nIFS='|'; echo "$*" >> '${calls}'\n[ "$(wc -l < '${calls}')" -gt ${failures} ]\n`,
    { mode: 0o755 },
  );
  fs.writeFileSync(`${dir}/sleep`, '#!/bin/sh\n', { mode: 0o755 });
  const { status } = spawnSync('bash', ['-e', '-c', statusJobs()[id].steps[0].run], {
    env: { PATH: `${dir}:${process.env.PATH}`, REPO: THIS_REPO, GITHUB_SHA: SHA, RUN_URL: 'https://run', ...env },
  });
  const sent = fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean);
  fs.rmSync(dir, { recursive: true });
  const field = (call, name) => new RegExp(`\\|-f\\|${name}=([^|]*)`).exec(call)?.[1];
  assert.ok(sent.every((call) => call.startsWith(`api|-X|POST|repos/${THIS_REPO}/statuses/${SHA}|`)));
  return { status, sent: sent.map((call) => `${field(call, 'context')}: ${field(call, 'state')}`) };
}
const LINT_STATUS = 'PR CI / Lint and Markdown format (workflow_dispatch)';
const BUILD_STATUS = 'PR CI / Build and test (workflow_dispatch)';
// The Hub knows this status by its name and does not count it as a light check.
const ROWS_STATUS = 'heavy test rows';

test('the status jobs of PR CI name its required checks, check nothing out and run for a dispatch into develop', () => {
  const { announce, report, lint, build } = statusJobs();
  assert.equal(LINT_STATUS, `PR CI / ${lint.name} (workflow_dispatch)`);
  assert.equal(BUILD_STATUS, `PR CI / ${build.name} (workflow_dispatch)`);
  for (const job of [announce, report]) {
    assert.deepEqual(job.permissions, { statuses: 'write' });
    assert.deepEqual(
      job.steps.map((step) => step.uses),
      [undefined],
    );
  }
  for (const [id, job] of checkedJobs('pr.yml', { jobs: statusJobs() }))
    assert.ok(!grantsStatuses(job.permissions), id);
  // The summary passes only when every job it needs passed: its step gets the result of each, and no condition and no
  // continue-on-error lets it be skipped or fail without an effect.
  assert.equal(build.steps.length, 2);
  const { name, run, ...rest } = build.steps.at(-1);
  assert.equal(`      - name: ${name}\n`, SUMMARY_STEP);
  assert.deepEqual(rest, { env: { RESULTS: "${{ join(needs.*.result, ' ') }}" } });
  const summary = (results) =>
    spawnSync('bash', ['-e', '-c', run], { env: { PATH: process.env.PATH, RESULTS: results.join(' ') } }).status;
  const passed = build.needs.map(() => 'success');
  assert.equal(summary(passed), 0);
  assert.equal(summary(passed.slice(1)), 1);
  for (const other of ['failure', 'cancelled', 'skipped', '']) {
    for (const k of passed.keys()) assert.equal(summary(passed.with(k, other)), 1, `${build.needs[k]} ${other}`);
  }
  assert.equal(jobRuns(announce.if, dispatchContext(SHA)), true);
  assert.equal(jobRuns(announce.if, { ...dispatchContext(SHA), inputs: { head: SHA, base: '' } }), false);
  assert.equal(jobRuns(announce.if, pushContext('develop')), false);
  assert.deepEqual(report.needs, ['announce', 'lint', 'build']);
  const after = (result) => ({ ...dispatchContext(SHA), needs: { announce: { result } }, __cancelled: true });
  assert.equal(jobRuns(report.if, after('success')), true);
  for (const result of ['skipped', 'failure', 'cancelled']) assert.equal(jobRuns(report.if, after(result)), false);
});

test('PR CI saves its packages in one job, right after the installation and before code of the repository runs', () => {
  const jobs = Object.entries(statusJobs());
  const savers = jobs.filter(([, { steps }]) => steps.some(({ uses }) => /^actions\/cache(\/save)?@/.test(uses)));
  assert.deepEqual(
    savers.map(([id]) => id),
    ['types'],
  );
  const { steps } = savers[0][1];
  const install = steps.findIndex(({ name }) => name === 'Install packages');
  assert.deepEqual(
    steps.flatMap(({ uses }, k) => (String(uses).startsWith('actions/cache/save@') ? [k] : [])),
    [install + 1, install + 2],
  );
  // The three steps as a whole: without an installed set both sets are installed, whatever the downloads gave, a failed
  // installation ends the job (no continue-on-error), and each set is saved under the key and the paths it was looked for.
  const isMissing = "steps.packages.outputs.cache-hit != 'true'";
  const saved = (id) => ({
    path: steps.find((step) => step.id === id).with.path,
    key: `\${{ steps.${id}.outputs.cache-primary-key }}`,
  });
  assert.deepEqual(steps.slice(install, install + 3), [
    {
      name: 'Install packages',
      if: isMissing,
      run: 'npm ci --no-audit --no-fund\ncd e2e-stack\nnpm ci --no-audit --no-fund\n',
    },
    { name: 'Save the installed packages', if: isMissing, uses: 'actions/cache/save@v6', with: saved('packages') },
    {
      name: 'Save the downloaded packages',
      if: `${isMissing} && steps.downloads.outputs.cache-hit != 'true'`,
      uses: 'actions/cache/save@v6',
      with: saved('downloads'),
    },
  ]);
  assert.equal(saved('packages').path, 'node_modules\ne2e-stack/node_modules\n');
  assert.equal(saved('downloads').path, '~/.npm');
});

test('the status jobs of PR CI set pending first and the result last, and nothing on a head that moved', () => {
  const pending = [`${LINT_STATUS}: pending`, `${BUILD_STATUS}: pending`];
  assert.deepEqual(runStatusJob('announce', { HEAD_INPUT: SHA }), { status: 0, sent: pending });
  assert.deepEqual(runStatusJob('announce', { HEAD_INPUT: OTHER_SHA }), { status: 1, sent: [] });
  // Sent again after a failure, red after three.
  assert.deepEqual(runStatusJob('announce', { HEAD_INPUT: SHA }, 2).status, 0);
  assert.deepEqual(runStatusJob('announce', { HEAD_INPUT: SHA }, 3).status, 1);

  for (const [result, state] of [
    ['success', 'success'],
    ['failure', 'failure'],
    ['cancelled', 'error'],
    ['skipped', 'error'],
    ['', 'error'],
  ]) {
    assert.deepEqual(runStatusJob('report', { LINT: 'success', ROWS: 'success', BUILD: result }), {
      status: 0,
      sent: [`${ROWS_STATUS}: success`, `${LINT_STATUS}: success`, `${BUILD_STATUS}: ${state}`],
    });
  }
  // The second status is sent also when the first could not be.
  const { status, sent } = runStatusJob('report', { LINT: 'failure', BUILD: 'success' }, 3);
  assert.equal(status, 1);
  assert.equal(sent.at(-1), `${BUILD_STATUS}: success`);
});

test('the rows of the touched test runs are a status of their own, sent first, and never a red light check', () => {
  const { lint, report } = statusJobs();
  assert.deepEqual(lint.outputs, { rows: '${{ steps.rows.outputs.verdict }}' });
  assert.equal(report.steps[0].env.ROWS, '${{ needs.lint.outputs.rows }}');
  for (const [LINT, ROWS, sent] of [
    ['success', 'success', [`${ROWS_STATUS}: success`, `${LINT_STATUS}: success`]],
    ['success', 'failure', [`${ROWS_STATUS}: failure`, `${LINT_STATUS}: success`]],
    ['failure', 'failure', [`${ROWS_STATUS}: failure`, `${LINT_STATUS}: failure`]],
    // A green lint without a verdict, or with one nobody knows, is no green row.
    ['success', '', [`${ROWS_STATUS}: failure`, `${LINT_STATUS}: success`]],
    ['success', 'other', [`${ROWS_STATUS}: failure`, `${LINT_STATUS}: success`]],
    // Lint ended before it judged the rows.
    ['failure', '', [`${LINT_STATUS}: failure`]],
  ]) {
    assert.deepEqual(
      runStatusJob('report', { LINT, ROWS, BUILD: 'success' }),
      { status: 0, sent: [...sent, `${BUILD_STATUS}: success`] },
      `${LINT} ${ROWS}`,
    );
  }
  // Not sent: the result of lint stays pending, so a green one always comes with the status of the rows.
  assert.deepEqual(runStatusJob('report', { LINT: 'success', ROWS: 'failure', BUILD: 'success' }, 3), {
    status: 1,
    sent: [...Array(3).fill(`${ROWS_STATUS}: failure`), `${BUILD_STATUS}: success`],
  });
});

// Runs a step of the job lint that judges the lists, as GitHub does, with stand-ins for `git` and `node`; `codes` holds
// the exit code of each script. Returns its status, its output and the scripts it called.
function runRowsStep(name, env, codes = {}) {
  const step = statusJobs().lint.steps.find((item) => item.name === name);
  const dir = fs.mkdtempSync(`${os.tmpdir()}/rows-step-`);
  const [calls, output] = [`${dir}/calls`, `${dir}/output`];
  fs.writeFileSync(calls, '');
  fs.writeFileSync(output, '');
  const cases = Object.entries(codes).map(([script, code]) => `${script}) exit ${code} ;;`);
  fs.writeFileSync(`${dir}/git`, '#!/bin/bash\necho fork\n', { mode: 0o755 });
  fs.writeFileSync(
    `${dir}/node`,
    `#!/bin/bash\necho "$*" >> '${calls}'\ncase "$1" in\n${cases.join('\n')}\n*) exit 0 ;;\nesac\n`,
    { mode: 0o755 },
  );
  const { status } = spawnSync('bash', ['-e', '-c', step.run], {
    env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_OUTPUT: output, ...env },
  });
  const result = {
    status,
    output: fs.readFileSync(output, 'utf8'),
    called: fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean),
  };
  fs.rmSync(dir, { recursive: true });
  return result;
}
const TOUCHED = 'scripts/test-runs/touched.js';
const RUNS_CHECK = 'scripts/test-runs/check.js';
const TIMES_CHECK = 'scripts/response-times/check.js';

test('a missing or red row of a touched test run is the verdict of the job lint; rows nobody could judge fail it', () => {
  const name = 'Judge the rows of the touched test runs';
  const steps = statusJobs().lint.steps.filter((step) => step.id === 'rows');
  assert.deepEqual(
    steps.map((step) => [step.name, step.if]),
    [[name, "inputs.base == 'develop'"]],
  );
  for (const [touched, brought, verdict] of [
    [0, 0, 'success'],
    [1, 0, 'failure'],
    [0, 1, 'failure'],
    [1, 1, 'failure'],
    [2, 0, ''],
    [0, 2, ''],
    [1, 2, ''],
  ]) {
    assert.deepEqual(
      runRowsStep(name, { BASE: 'develop' }, { [TOUCHED]: touched, [RUNS_CHECK]: brought }),
      {
        status: verdict ? 0 : 1,
        output: verdict ? `verdict=${verdict}\n` : '',
        called: [`${TOUCHED} refs/remotes/origin/develop`, `${RUNS_CHECK} --base-ref fork`],
      },
      `${touched} ${brought}`,
    );
  }
});

test('the lists of the release gate: both on develop, on a pull request the load times alone', () => {
  const name = 'Check the lists of the release gate';
  const onDevelop = [RUNS_CHECK, TIMES_CHECK];
  assert.deepEqual(runRowsStep(name, { BASE: '' }), { status: 0, output: '', called: onDevelop });
  for (const script of onDevelop) {
    assert.deepEqual(runRowsStep(name, { BASE: '' }, { [script]: 1 }), { status: 1, output: '', called: onDevelop });
  }
  const called = [`${TIMES_CHECK} --base-ref fork`];
  assert.deepEqual(runRowsStep(name, { BASE: 'develop' }), { status: 0, output: '', called });
  assert.equal(runRowsStep(name, { BASE: 'develop' }, { [TIMES_CHECK]: 1 }).status, 1);
});

test('(l) a status job of PR CI that differs from its pin fails', () => {
  const real = readWorkflow('pr.yml');
  for (const [from, to] of [
    ["if: always() && needs.announce.result == 'success'", 'if: needs.lint.result == 0'],
    ['needs: [announce, lint, build]', 'needs: [announce, lint]'],
    ['-f state=pending', '-f state=success'],
    [
      '    steps:\n      - name: Set the statuses of the head to pending',
      '    steps:\n      - uses: actions/checkout@v7\n      - name: Set the statuses of the head to pending',
    ],
  ]) {
    assert.ok(real.includes(from), from);
    assert.match(problems('pr.yml', real.replace(from, to)).join('\n'), /\(l\) the status job \w+ differs/, to);
  }
  for (const id of Object.keys(STATUS_JOBS['pr.yml'])) assert.ok(id in statusJobs(), id);
});

test('a run of a pull request or a comment: the timeout-minutes along needs sum to at most 9 (i)', () => {
  const body = (on, jobs) => `on:\n${on}permissions: {}\njobs:\n${jobs}`;
  const job = (id, minutes, needs) =>
    `  ${id}:\n${needs ? `    needs: [${needs}]\n` : ''}    runs-on: ubuntu-latest\n${
      minutes === undefined ? '' : `    timeout-minutes: ${minutes}\n`
    }    steps:\n      - run: echo\n`;
  const chain = (on, jobs) => problems('tool.yml', body(on, jobs)).filter((p) => /may take/.test(p));
  const comment = '  issue_comment:\n    types: [created]\n';
  // Side by side jobs do not add up; a chain does.
  assert.deepEqual(chain(comment, job('a', 9) + job('b', 9)), []);
  assert.deepEqual(chain(comment, job('a', 2) + job('b', 7, 'a')), []);
  assert.equal(chain(comment, job('a', 2) + job('b', 8, 'a')).length, 1);
  assert.equal(chain(comment, job('a', 2) + job('b', 3, 'a') + job('c', 5, 'b')).length, 1);
  // The longest of several needs counts.
  assert.equal(chain(comment, job('a', 1) + job('b', 5) + job('c', 4, 'a, b')).length, 0);
  assert.equal(chain(comment, job('a', 1) + job('b', 6) + job('c', 4, 'a, b')).length, 1);
  // A job without timeout-minutes has GitHub's 360; an expression is taken for the event.
  assert.equal(chain(comment, job('a')).length, 1);
  assert.deepEqual(chain(comment, job('a', "${{ github.event_name == 'schedule' && 45 || 4 }}")), []);
  assert.equal(chain(comment, job('a', "${{ github.event_name == 'issue_comment' && 45 || 4 }}")).length, 1);
  // pull_request and pull_request_target count; other events do not.
  assert.equal(chain('  pull_request:\n', job('a', 10)).length, 1);
  assert.equal(chain('  pull_request_target:\n', job('a', 10)).length, 1);
  assert.deepEqual(chain('  workflow_dispatch:\n', job('a', 10)), []);
  const gate = chainMinutes(parse(readWorkflow(RELEASE_GATE.file)), 'pull_request');
  assert.deepEqual(gate, { evaluate: 4 });
  // the gate waits for the run before it: waiting and running stay within the limit
  assert.ok(2 * gate.evaluate <= PR_RUN_MINUTES);
});

test('release gate: another workflow with statuses: write or a job named like its status fails (l)', () => {
  const body = (extra) =>
    `on:\n  workflow_dispatch:\npermissions:\n  contents: read\njobs:\n  x:\n${extra}    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n`;
  assert.doesNotMatch(problems('tool.yml', body('')).join('\n'), /\(l\)/);
  assert.match(
    problems('tool.yml', body('    permissions:\n      statuses: write\n')).join('\n'),
    /\(l\) only the release gate and the pinned status jobs may write commit statuses/,
  );
  assert.match(
    problems('tool.yml', body('    permissions: write-all\n')).join('\n'),
    /\(l\) only the release gate and the pinned status jobs may write commit statuses/,
  );
  assert.match(
    problems('tool.yml', body('    name: release gate\n')).join('\n'),
    /\(l\) job x carries the name release gate of a release gate status/,
  );
  assert.match(
    problems('tool.yml', body('    name: Release gate / Test runs\n')).join('\n'),
    /\(l\) job x carries the name release gate \/ test runs of a release gate status/,
  );
  assert.match(
    problems('tool.yml', body('    name: release gate / Cloudflare security review\n')).join('\n'),
    /\(l\) job x carries the name release gate \/ Cloudflare security review of a release gate status/,
  );
  assert.doesNotMatch(problems('tool.yml', body('    name: Release gate tests\n')).join('\n'), /\(l\)/);
});
