// The CI start rule (CONTRIBUTING.md, "CI start rule"), checked on every workflow under .github/workflows:
//   1. no CI before Review 1: on a pull request no run takes a runner before a Review 1 comment for its current head
//      exists; the label `ci` does not lift this, and a new commit voids it;
//   2. after Review 1 the gate (ci-after-review-1.yml) dispatches the light checks, on a draft only with the label `ci`;
//   3. the release pull requests develop -> staging and staging -> main of this repository are the only exception: they
//      keep the light checks (and their two control workflows) automatically;
//   4. heavy suites start only by hand (workflow_dispatch, or workflow_call from such a run);
//   5. a newer commit, or closing the pull request, cancels the CI run of the older one at once (a canceller per light
//      workflow and per heavy suite, without a runner), within the limits that CONTRIBUTING.md lists: skip
//      instructions in a commit message (the trailer skip-checks: true included), the close of a conflicted pull
//      request, a release pull request that a newer commit leaves conflicted (GitHub starts no pull_request run then,
//      so its older run goes on), and a branch from before this rule until develop is merged into it;
//      deploy workflows keep their serialization.
// Each workflow is parsed with a YAML parser. The rules (a) to (m), (q), (r), (t), (u) and (z) below fail the light
// checks when a change breaks the rule: (a) heavy jobs by hand only, (b) light jobs without services, containers, Docker or a browser, (c) the light gate
// on every light job, (d) the concurrency groups (light group per head branch, canceller group equal to it, per pull
// request or per ref otherwise), (e) no schedule or workflow_run outside control and no label but `ci`, (f) the triggers
// and dispatch inputs of a light workflow, (g) the pinned concurrency of deploy and serialized control workflows, (h)
// control and gate jobs do control work only, (i) no automatically started job but the gate starts a workflow, a heavy
// suite command, services or a container, (j) every job that a pull-request event can start is exactly the gate, the
// guard's marker condition, release-pull-request-only or `if: false`, (k) the same, evaluated: no job condition is true
// for any simulated event of an ordinary pull request before Review 1, (l) the gate checks and dispatches exactly as
// the rule says, and no skipped or canceller job carries a required check name, (m) CONTRIBUTING.md keeps the pinned
// sentences of the rule, lists their topics and names no decision date in the rule's sections, (q) every job condition
// and every light first-step condition is, on its raw value, at most exactly one `${{ … }}`, (r) Release source branch
// is no required check of the guard or A38, (t) every workflow has exactly its allowlisted triggers and none starts on
// status, check_suite, check_run or merge_group, (u) every canceller is ignored by pr-guard.json and excluded by
// a38.json, (z) the stable control workflows are pinned as whole files by the SHA-256 of their normalised text.
// A new light, control, gate, canceller or deploy job must be added to its allowlist here, with the reason in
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

// Light: format, lint, type check, build and unit tests without service container, database, browser or Docker,
// normally under about 5 minutes. They start on a dispatch of the gate after Review 1, on a release pull request and on
// pushes of develop, staging and main.
export const LIGHT = {
  'pr.yml': ['lint', 'test', 'build-app', 'build-widget', 'release-gate', 'build'],
};

// Control: no build and no test.
export const CONTROL = {
  'a38-guard.yml': ['guard'],
  'a38-pr-event.yml': ['event'],
  'auto-release-pr.yaml': ['create-release-pr'],
  'release-source-branch.yml': ['release-source'],
  'release-gate-main.yml': ['resolve', 'evaluate'],
};

// The release gate into main (stage 3 of the A38 test and review protocol, CONTRIBUTING.md "Test and review
// protocol"): a control workflow `release gate` that sets the commit status `release gate` on the head of the release
// pull request staging -> main, and one status `release gate / <item>` per heavy suite (its workflow name) and review
// (no name of the gate - its workflow, jobs and statuses - carries the protocol's code name; the workflow `a38 pr event`
// still shows on a release pull request, outside the gate, and renaming it needs a decision of its own, as it changes
// the pinned a38-guard.yml). The required check
// of main is the status `release gate`, never a job: a skipped job counts as passed, a status that was never set does
// not, so no job of any workflow is named like one of its statuses. Its pull_request trigger is filtered to main; its job resolve runs only for the
// release pull request staging -> main, a release record comment on a pull request titled `Release: staging -> main`
// (also one whose marker an edit removed), a heavy suite started by hand on staging, the sweep, or by hand from the
// default branch; its job evaluate judges each pull request resolve found. It has no workflow-level concurrency group
// (a skipped run of another comment would enter it); evaluate has one job-level group per pull request number without
// cancel-in-progress, and a run without a number gets a group of its own.
export const RELEASE_GATE = {
  file: 'release-gate-main.yml',
  resolve: 'resolve',
  job: 'evaluate',
  name: 'release gate',
  context: 'release gate',
};
// The text a pending heavy suite's status shows: the command a person runs (an assignment, it starts nothing).
export const RELEASE_GATE_START_HINT = 'start="gh workflow run ${file} --ref staging"';
// The item statuses of the release gate besides its heavy suites (each named by its workflow name).
export const RELEASE_GATE_REVIEW_ITEMS = ['release review', 'Cloudflare security review'];
export const RELEASE_GATE_BASES = ['main'];
export const RELEASE_GATE_SWEEP = '4,19,34,49 * * * *';
export const RELEASE_GATE_EVALUATE_IF = "needs.resolve.outputs.numbers != '' && needs.resolve.outputs.numbers != '[]'";
export const RELEASE_GATE_GROUP =
  "${{ matrix.number && format('release-gate-main-pr-{0}', matrix.number) || format('release-gate-main-none-{0}', github.run_id) }}";
export const RELEASE_GATE_RESOLVE_PERMISSIONS = { 'pull-requests': 'read' };
// No right on runs (actions): the gate cancels, starts and re-runs no run, its own included; a pending gate ends its run
// normally and the status `release gate` carries the verdict.
export const RELEASE_GATE_JOB_PERMISSIONS = {
  contents: 'read',
  issues: 'read',
  'pull-requests': 'read',
  statuses: 'write',
};
// The heavy suites the release gate does not require, each with its reason; it requires every other heavy suite, so a
// new heavy suite fails this test until the gate requires it or it is listed here.
export const RELEASE_GATE_NOT_REQUIRED = {
  'visual-update.yml': 'it renders and commits visual baselines; it tests nothing (Visual regression compares them)',
};

// Control workflows on pull_request that run only for the release pull requests.
export const RELEASE_ONLY_CONTROL = ['a38-pr-event.yml', 'release-source-branch.yml'];

// The gate: after a Review 1 comment for the current head it dispatches the light workflows.
export const GATE_WORKFLOW = { 'ci-after-review-1.yml': ['dispatch'] };

// Heavy suites, started by hand only. Each has one concurrency group per branch (`heavy:<name>:<branch>`; full-stack
// E2E per app target, the input app or else the input branch) and a canceller.
export const HEAVY = {
  'codeql.yml': 'heavy:codeql:${{ github.ref_name }}',
  'pr-review-bot.yml': 'heavy:pr-review-bot:${{ github.ref_name }}',
  'visual.yml': 'heavy:visual:${{ github.ref_name }}',
  'visual-update.yml': 'heavy:visual-update:${{ github.ref_name }}',
  'handbook-check.yaml': 'heavy:handbook-check:${{ github.ref_name }}',
  'full-stack-e2e.yml': 'heavy:full-stack-e2e:${{ inputs.app || inputs.branch }}',
};

// The cancellers: on a push of a branch and when a pull request is closed, each enters the concurrency group of its
// target workflow for that branch and cancels the older run; its only job is skipped by CANCEL_IF, false on both of its
// triggers. A pull request whose head is develop, staging, main or a fork's branch is keyed by its number, so closing
// it cancels no run of a branch of this repository (a release pull request's own light run has that key).
export const CANCEL_KEY =
  "github.event_name == 'pull_request' && (github.event.pull_request.head.repo.full_name == github.repository && github.base_ref == 'develop' && github.head_ref != 'develop' && github.head_ref != 'staging' && github.head_ref != 'main' && github.head_ref || format('pr:{0}', github.event.pull_request.number)) || github.ref_name";
export const CANCEL_IF = "github.event_name != 'push' && github.event_name != 'pull_request'";
export const CANCELLERS = {
  'light-cancel-pr-ci.yml': { target: 'pr.yml', jobs: ['cancel'] },
  'heavy-cancel-codeql.yml': { target: 'codeql.yml', jobs: ['cancel'] },
  'heavy-cancel-pr-review-bot.yml': { target: 'pr-review-bot.yml', jobs: ['cancel'] },
  'heavy-cancel-visual.yml': { target: 'visual.yml', jobs: ['cancel'] },
  'heavy-cancel-visual-update.yml': { target: 'visual-update.yml', jobs: ['cancel'] },
  'heavy-cancel-handbook-check.yml': { target: 'handbook-check.yaml', jobs: ['cancel'] },
  'heavy-cancel-full-stack-e2e.yml': { target: 'full-stack-e2e.yml', jobs: ['cancel'] },
};
// The group a canceller of a target must have.
export const cancelGroupOf = (target) =>
  target in LIGHT_PREFIX
    ? `${LIGHT_PREFIX[target]}-\${{ ${CANCEL_KEY} }}`
    : `${HEAVY[target].replace(/\$\{\{.*\}\}$/, '')}\${{ ${CANCEL_KEY} }}`;
// The triggers of a canceller: a push of every branch but develop, staging and main, and a closed pull request. The
// push runs of the light checks on those branches share the group; a heavy run of those branches only ever starts by
// hand, and a merge into them must not cancel it.
export const cancelTriggers = () => ({
  push: { 'branches-ignore': ['develop', 'staging', 'main'] },
  pull_request: { types: ['closed'] },
});

// Deploy: build and publish an environment on a push of its branch; they keep their own serialization.
export const DEPLOY = {
  'dev.yml': ['verify', 'build-app', 'build-widget', 'deploy'],
  'stg.yml': ['verify', 'build-app', 'build-widget', 'deploy'],
  'prd.yml': ['verify', 'build-app', 'build-widget', 'deploy'],
  'handbook-deploy.yaml': ['build-and-deploy'],
};

// Control workflows on push that are serialized by design (cancel-in-progress: false), with the reason.
export const SERIALIZED_CONTROL = {
  'auto-release-pr.yaml': 'one run at a time, so two pushes can never open two release pull requests',
};

// The check names a branch protection or the A38 guard may require: every light job, the release policy and the guard.
// A skipped job reports success under its name, so a job that is always skipped (a canceller, `if: false`) never
// carries one of them.
export const REQUIRED_CHECK_NAMES = [
  'Lint and Markdown format',
  'Unit tests',
  'Build app',
  'Build widget',
  'Release gate tests',
  'Build and test',
  'Release source branch',
  'dfx pr guard',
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
  '    echo "::error::The branch moved after the gate\'s check (dispatched for ${HEAD_INPUT}, the branch is at ${GITHUB_SHA}); post Review 1 for the new head."',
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
export const LIGHT_ACTIONS = { 'pr.yml': ['actions/checkout@v4', 'actions/setup-node@v4'] };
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

// OWNER, MEMBER, COLLABORATOR and CONTRIBUTOR: an organization member with private membership appears as CONTRIBUTOR.
// The gate checks the poster's permission on the repository before it dispatches.
const ASSOCIATION = (path) =>
  `((${path}.user.type != 'Bot' && (${path}.author_association == 'OWNER' || ${path}.author_association == 'MEMBER' || ${path}.author_association == 'COLLABORATOR' || ${path}.author_association == 'CONTRIBUTOR')) || (${path}.user.type == 'Bot' && ${path}.user.login == 'dfx-agent[bot]'))`;
// The platform's GitHub App posts Review 1 for the pull requests it authors; no other bot counts. Its former login
// dfx-agent-ci[bot] no longer exists and is refused: an unclaimed App name could later be registered by anyone.
export const PLATFORM_BOTS = ['dfx-agent[bot]'];
export const FORMER_BOTS = ['dfx-agent-ci[bot]'];
// Other bots that comment in this repository; GitHub gives them CONTRIBUTOR once one of their commits is on the default
// branch (dfx-agent[bot] and github-actions[bot] comment with CONTRIBUTOR here), or MEMBER.
export const OTHER_BOTS = ['github-actions[bot]', 'renovate[bot]', 'dependabot[bot]'];

// The condition of the gate job: a person's dispatch, or a Review 1 comment on a pull request by an OWNER, MEMBER,
// COLLABORATOR or CONTRIBUTOR (the job then checks the poster's write permission) or by the platform App
// `dfx-agent[bot]` (user type Bot). Every Review 1 comment the A38 guard counts whose JSON is compact: the marker, the
// title prefix `First review with ` or `Erster Review mit ` followed by any reviewer (`Review session <ID>` of the
// platform, or the reviewer a local review run names) and `"defects":0`. Every other comment skips the job.
export const GATE_IF = `github.event_name == 'workflow_dispatch' || (github.event_name == 'issue_comment' && github.event.issue.pull_request && contains(github.event.comment.body, '<!-- A38-REVIEW:v1 -->') && (contains(github.event.comment.body, 'First review with ') || contains(github.event.comment.body, 'Erster Review mit ')) && contains(github.event.comment.body, '"defects":0') && ${ASSOCIATION('github.event.comment')})`;

// The condition of the guard job: the sweep and a manual run; a comment with a marker the guard reads (review
// declaration, local CI report; the pinned guard knows no comment commands) by an OWNER, MEMBER, COLLABORATOR or
// CONTRIBUTOR or by the platform App `dfx-agent[bot]` (user type Bot), never its own comments (the guard judges the
// author itself); a completed light run that was dispatched and not cancelled; and the runs of a release pull request.
export const GUARD_IF = `github.event_name == 'schedule' || github.event_name == 'workflow_dispatch' || (github.event_name == 'issue_comment' && github.event.issue.pull_request && (contains(github.event.comment.body, '<!-- A38-REVIEW:v1 -->') || contains(github.event.comment.body, '<!-- DFX-LOCAL-CI:v1 -->')) && !contains(github.event.comment.body, '<!-- PR-GUARD:') && ${ASSOCIATION('github.event.comment')}) || (github.event_name == 'workflow_run' && github.event.workflow_run.head_repository.full_name == github.repository && ((github.event.workflow_run.event == 'workflow_dispatch' && github.event.workflow_run.name == 'PR CI' && github.event.workflow_run.conclusion != 'cancelled') || (github.event.workflow_run.event == 'pull_request' && github.event.workflow_run.conclusion == 'success' && ((github.event.workflow_run.head_branch == 'develop' && github.event.workflow_run.pull_requests[0].base.ref == 'staging') || (github.event.workflow_run.head_branch == 'staging' && github.event.workflow_run.pull_requests[0].base.ref == 'main')))))`;

// The condition of the release gate's job resolve: a person's dispatch from the default branch (a dispatch on any other
// ref would run that ref's file); the sweep; the release pull request staging -> main of this repository; a comment
// that holds a release record marker, or held one before an edit, on a pull request titled `Release: staging -> main`
// by an OWNER, MEMBER, COLLABORATOR or CONTRIBUTOR that is no bot, or by the platform App `dfx-agent[bot]` (the job
// evaluate then checks the pull request and each record through the API); and a heavy suite started by hand on staging
// of this repository that completed. Every other event skips it, and evaluate with it.
export const RELEASE_GATE_IF = `(github.event_name == 'workflow_dispatch' && github.ref == format('refs/heads/{0}', github.event.repository.default_branch)) || github.event_name == 'schedule' || (github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository && github.base_ref == 'main' && github.head_ref == 'staging') || (github.event_name == 'issue_comment' && github.event.issue.pull_request && github.event.issue.title == 'Release: staging -> main' && (contains(github.event.comment.body, 'A38-RELEASE-RECORD:v1') || contains(github.event.changes.body.from, 'A38-RELEASE-RECORD:v1')) && ${ASSOCIATION('github.event.comment')}) || (github.event_name == 'workflow_run' && github.event.workflow_run.event == 'workflow_dispatch' && github.event.workflow_run.head_branch == 'staging' && github.event.workflow_run.head_repository.full_name == github.repository)`;

// The concurrency group of a light workflow: one group per head branch (dispatch and push runs), a release pull request
// run keyed by its number (`:` cannot occur in a branch name). Its canceller uses the group of a pushed branch.
export const LIGHT_PREFIX = { 'pr.yml': 'light-pr-ci' };
const PR_KEY = "github.event_name == 'pull_request' && format('pr:{0}', github.event.pull_request.number)";
export const lightGroup = (prefix) => `${prefix}-\${{ ${PR_KEY} || github.ref_name }}`;

// The concurrency group of a control workflow on pull_request: one group per pull request.
export const GROUP = '${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}';
// The exact concurrency group of a push-only workflow that is neither deploy nor serialized control.
export const PUSH_GROUP = '${{ github.workflow }}-${{ github.ref }}';

// Today's concurrency of the deploy, serialized control and gate workflows, pinned: a change of group or of
// cancel-in-progress is a decision of its own. `job` names a job-level group.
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
  'ci-after-review-1.yml': {
    job: 'dispatch',
    group: 'ci-after-review-1-${{ github.event.issue.number || inputs.pr }}',
    cancel: false,
  },
  // One judgement at a time per pull request number for every trigger: a waiting run that a newer one replaces loses
  // nothing, because each run reads the whole state again; a running one is never cancelled, so it always ends with its
  // status. A run without a number (nothing to judge) gets a group of its own.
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
  'a38-guard.yml': '64746e03a2b2456e5ffe8abbe6062de220659a4b3d31ace4caa1d5d5f3d3d1d6',
  'a38-pr-event.yml': '2442646ed30f14317f0cf1cc742e1023dedd558f9d33a9b8792596607b8f2fac',
  'ci-after-review-1.yml': '3bb4969f94dae15c0e96f7db11bbe737651266f56af8d1ad4a462bf961b99938',
  'heavy-cancel-codeql.yml': '17f90cb9545dbd0714e73bbc9d087928a41e62b8a6f9dedcea3ff8181fd917ff',
  'heavy-cancel-full-stack-e2e.yml': '34a8368b25a74c16b692a5e1be5c423e62a40cb080e7a6ad1e2b3d75b26c1edd',
  'heavy-cancel-handbook-check.yml': '5f812d3568b2120aaee7d3ac3fc695c42407709aff03ae9f78e6e89f85721a71',
  'heavy-cancel-pr-review-bot.yml': '875b2825a773c5cbeb4a6f67c25bcda452363c1c6c16f509fc231fa844da19fe',
  'heavy-cancel-visual-update.yml': '8bd5e68e84db457934493e3ae6488a6a2d66d8faf4c6e5076ab94fc282c9f933',
  'heavy-cancel-visual.yml': '369c1f3f6dd42203065f5ba0adb3feda309839e7860345d5287662225a5ce7be',
  'light-cancel-pr-ci.yml': 'be12f490bddc0e4188ba119f54fb0dbc97f49f3f6578cd2830090e4c32250e93',
  'release-source-branch.yml': 'a3d1a7a55b42e23f8e534801a10471bdd49459e1a52c45ffb701d5a482d7abb2',
  'release-gate-main.yml': '45cb3d185a4c07374780f6bbe81af979335cbc70f34cb5614a28c975153534d0',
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
export const LIGHT_SUMMARY_NEEDS = { 'pr.yml': { build: ['test', 'build-app', 'build-widget', 'release-gate'] } };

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
// and every comment or review that is no Review 1 comment of an OWNER, MEMBER, COLLABORATOR or CONTRIBUTOR or of the
// platform App `dfx-agent[bot]`).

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

// Comments that must start nothing (the comment of an ordinary pull request before Review 1).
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

// A heavy command or the start of another workflow, which no automatically started job but the gate may run.
const WORKFLOW_START = /gh\s+workflow\s+run|\/dispatches\b|gh\s+run\s+rerun/i;
const HEAVY_COMMAND = /npm\s+run\s+(?:test:e2e|e2e:stack|test:all)|e2e-stack\/scripts\/|scripts\/e2e-test\.sh/i;

// Control steps do control work only: no package manager, Node, make or Docker, and only these actions per file.
const CONTROL_TOOL = /(?:^|[\s;&|(`])(?:npm|npx|node|yarn|pnpm|make|docker|docker-compose)(?=\s|$)/m;
export const CONTROL_ACTIONS = {
  'a38-guard.yml': ['DFXswiss/agent/.github/actions/a38-guard'],
  'a38-pr-event.yml': [],
  'auto-release-pr.yaml': ['actions/checkout'],
  'release-source-branch.yml': ['actions/checkout'],
  'ci-after-review-1.yml': [],
  'light-cancel-pr-ci.yml': [],
  'release-gate-main.yml': [],
};

// What the gate's single step must hold, each as an exact piece of its script. Every early exit is checked to end the
// step with `exit 0` before any dispatch.
// A pull request from develop, staging or main (in any case) into develop, a back-merge, gets no dispatch: its run would
// join that branch's push group (and cancel its push run), and its close, keyed by the number, would not cancel it.
export const HEAD_REF_CHECK = `if [ "\${head_ref,,}" = 'develop' ] || [ "\${head_ref,,}" = 'staging' ] || [ "\${head_ref,,}" = 'main' ]; then`;
export const GATE_EXITS = [
  `if [ "$state" != 'open' ]; then`,
  `if [ "$head_repo" != "$REPO" ]; then`,
  `if [ "$base_ref" != 'develop' ]; then`,
  HEAD_REF_CHECK,
  `if [ "$draft" = 'true' ] && ! jq -e '[.labels[].name | ascii_downcase] | index("ci") != null' <<< "$pull" > /dev/null; then`,
  `if [ -z "$reviews" ]; then`,
  `if [ -z "$trusted" ]; then`,
];
export const GATE_FILTER = [
  'select((.user.type != "Bot" and (.author_association == "OWNER" or .author_association == "MEMBER" or .author_association == "COLLABORATOR" or .author_association == "CONTRIBUTOR")) or (.user.type == "Bot" and .user.login == "dfx-agent[bot]"))',
  'select(.body | contains("<!-- A38-REVIEW:v1 -->"))',
  'select(.body | test("(^|\\n)(First review with|Erster Review mit) \\\\S"))',
  'select([.body | match("\\"head\\"\\\\s*:\\\\s*\\"([^\\"]*)\\""; "g") | .captures[0].string] | length > 0 and all(. == env.HEAD_SHA))',
  'select([.body | match("\\"defects\\"\\\\s*:\\\\s*([^,}\\\\s]*)"; "g") | .captures[0].string] | length > 0 and all(. == "0"))',
  // The guard reads the lanes conformity-a/logic-a as the first run and conformity-b/logic-b as the second.
  'select([.body | match("\\"id\\"\\\\s*:\\\\s*\\"(conformity|logic)-([^\\"]*)\\""; "g") | .captures[1].string] | all(. == "a"))',
];
export const GATE_PIECES = [
  `| "\\(.id) \\(.user.login) \\(.user.type)"'`,
  'while read -r comment_id login kind; do',
  `if [ "$kind" = 'Bot' ]; then`,
  `'dfx-agent[bot]')`,
  `permission=$(gh api "repos/\${REPO}/collaborators/\${login}/permission" --jq '.permission' 2> /dev/null) || permission=''`,
  'admin | maintain | write)',
  'trusted="$comment_id"',
  `pull=$(gh api "repos/\${REPO}/pulls/\${PR}")`,
  `export HEAD_SHA="$head_sha"`,
  `reviews=$(gh api --paginate "repos/\${REPO}/issues/\${PR}/comments?per_page=100" --jq "$review_filter")`,
];
// The gate step's whole run script, exactly (each line without trailing blanks, the whole trimmed). Any other text, a
// second assignment or an override of a checked value, another way to start a workflow, fails the test; the stub runs
// of its dispatch loop and its permission check prove what this text does.
export const GATE_RUN = [
  'set -euo pipefail',
  "light_workflows='pr.yml'",
  'case "$PR" in',
  "  '' | *[!0-9]*)",
  '    echo "::error::pr must be a pull request number (got \'${PR}\')."',
  '    exit 1',
  '    ;;',
  'esac',
  'pull=$(gh api "repos/${REPO}/pulls/${PR}")',
  'state=$(jq -r \'.state\' <<< "$pull")',
  'draft=$(jq -r \'.draft\' <<< "$pull")',
  'head_sha=$(jq -r \'.head.sha\' <<< "$pull")',
  'head_ref=$(jq -r \'.head.ref\' <<< "$pull")',
  'head_repo=$(jq -r \'.head.repo.full_name // ""\' <<< "$pull")',
  'base_ref=$(jq -r \'.base.ref\' <<< "$pull")',
  'if [ "$state" != \'open\' ]; then',
  '  echo "::notice::#${PR} is ${state}; nothing starts."',
  '  exit 0',
  'fi',
  'if [ "$head_repo" != "$REPO" ]; then',
  '  echo "::notice::#${PR} comes from ${head_repo:-a deleted fork}; a fork\'s branch cannot be dispatched. A person starts its CI (CONTRIBUTING.md, \\"CI start rule\\")."',
  '  exit 0',
  'fi',
  'if [ "$base_ref" != \'develop\' ]; then',
  '  echo "::notice::#${PR} targets ${base_ref}; only pull requests into develop get CI through this gate (the release pull requests have their own light run)."',
  '  exit 0',
  'fi',
  HEAD_REF_CHECK,
  '  echo "::notice::#${PR} comes from ${head_ref}; a head develop, staging or main (in any case) gets no CI through this gate: its run would join that branch\'s push group, and its close would not cancel it. A person starts its CI by hand."',
  '  exit 0',
  'fi',
  'if [ "$draft" = \'true\' ] && ! jq -e \'[.labels[].name | ascii_downcase] | index("ci") != null\' <<< "$pull" > /dev/null; then',
  '  echo "::notice::#${PR} is a draft without the label ci; nothing starts. Set ci, then run this workflow by hand (CONTRIBUTING.md, \\"CI start rule\\")."',
  '  exit 0',
  'fi',
  'export HEAD_SHA="$head_sha"',
  "review_filter='.[]",
  '  | select((.user.type != "Bot" and (.author_association == "OWNER" or .author_association == "MEMBER" or .author_association == "COLLABORATOR" or .author_association == "CONTRIBUTOR")) or (.user.type == "Bot" and .user.login == "dfx-agent[bot]"))',
  '  | select(.body | contains("<!-- A38-REVIEW:v1 -->"))',
  '  | select(.body | test("(^|\\n)(First review with|Erster Review mit) \\\\S"))',
  '  | select([.body | match("\\"head\\"\\\\s*:\\\\s*\\"([^\\"]*)\\""; "g") | .captures[0].string] | length > 0 and all(. == env.HEAD_SHA))',
  '  | select([.body | match("\\"defects\\"\\\\s*:\\\\s*([^,}\\\\s]*)"; "g") | .captures[0].string] | length > 0 and all(. == "0"))',
  '  | select([.body | match("\\"id\\"\\\\s*:\\\\s*\\"(conformity|logic)-([^\\"]*)\\""; "g") | .captures[1].string] | all(. == "a"))',
  '  | "\\(.id) \\(.user.login) \\(.user.type)"\'',
  'reviews=$(gh api --paginate "repos/${REPO}/issues/${PR}/comments?per_page=100" --jq "$review_filter")',
  'if [ -z "$reviews" ]; then',
  '  echo "::notice::#${PR} has no Review 1 comment with no defect for its head ${head_sha}; nothing starts."',
  '  exit 0',
  'fi',
  "# A member with private membership appears as CONTRIBUTOR: the poster's permission on this repository decides.",
  "# The platform's GitHub App posts Review 1 for the pull requests it authors; it is no collaborator, so",
  '# exactly this App account counts without the permission check, and every other bot is refused.',
  "trusted=''",
  'while read -r comment_id login kind; do',
  '  [ -n "$login" ] || continue',
  '  if [ "$kind" = \'Bot\' ]; then',
  '    case "$login" in',
  "      'dfx-agent[bot]')",
  '        trusted="$comment_id"',
  '        break',
  '        ;;',
  '    esac',
  '    continue',
  '  fi',
  '  # `.permission` is the base permission (admin, write, read, none); a custom repository role with write',
  '  # access reports write there, while `role_name` would name the custom role.',
  "  permission=$(gh api \"repos/${REPO}/collaborators/${login}/permission\" --jq '.permission' 2> /dev/null) || permission=''",
  '  case "$permission" in',
  '    admin | maintain | write)',
  '      trusted="$comment_id"',
  '      break',
  '      ;;',
  '  esac',
  'done <<< "$reviews"',
  'if [ -z "$trusted" ]; then',
  '  echo "::notice::#${PR} has no Review 1 comment for ${head_sha} by a person with write, maintain or admin permission; nothing starts."',
  '  exit 0',
  'fi',
  'echo "Review 1 comment ${trusted} for ${head_sha}."',
  'for workflow in $light_workflows; do',
  '  if ! file=$(gh api -H \'Accept: application/vnd.github.raw\' "repos/${REPO}/contents/.github/workflows/${workflow}?ref=${head_sha}" 2>&1); then',
  '    if grep -q \'HTTP 404\' <<< "$file"; then',
  '      echo "::notice::${head_ref} has no .github/workflows/${workflow}; not started. Take develop into the branch once, then post Review 1 for the new head."',
  '      continue',
  '    fi',
  '    echo "::error::Could not read ${workflow} at ${head_sha}: ${file}"',
  '    exit 1',
  '  fi',
  '  spec=$(yq -o=json \'.\' <<< "$file")',
  '  dispatch=$(jq -r \'.on | if type == "string" then . == "workflow_dispatch" elif type == "array" then index("workflow_dispatch") != null elif type == "object" then has("workflow_dispatch") else false end\' <<< "$spec")',
  '  if [ "$dispatch" != \'true\' ]; then',
  '    echo "::notice::${workflow} on ${head_ref} has no workflow_dispatch; not started. Take develop into the branch once, then post Review 1 for the new head."',
  '    continue',
  '  fi',
  '  inputs=$(jq -r \'(.on | objects | .workflow_dispatch | objects | .inputs | objects) // {} | to_entries[] | "\\(.key) \\(.value.required // false)"\' <<< "$spec")',
  '  # Only a file that declares the input head is started: its jobs fail a dispatch whose branch moved. A file',
  '  # from before this rule (inputs pr_number/base_ref, or none) would run without that check, in an old group',
  '  # no canceller reaches, with the whole Jest suite.',
  '  if ! grep -q \'^head \' <<< "$inputs"; then',
  '    echo "::notice::${workflow} on ${head_ref} predates the CI start rule (no input head); not started. Take develop into the branch once, then post Review 1 for the new head."',
  '    continue',
  '  fi',
  '  args=()',
  "  missing=''",
  '  while read -r name required; do',
  '    [ -n "$name" ] || continue',
  '    case "$name" in',
  '      pr) value="$PR" ;;',
  '      head) value="$head_sha" ;;',
  '      base) value="$base_ref" ;;',
  "      *) value='' ;;",
  '    esac',
  '    if [ -n "$value" ]; then',
  '      args+=(-f "${name}=${value}")',
  '    elif [ "$required" = \'true\' ]; then',
  '      missing="${missing} ${name}"',
  '    fi',
  '  done <<< "$inputs"',
  '  if [ -n "$missing" ]; then',
  '    echo "::notice::${workflow} on ${head_ref} requires inputs the gate cannot fill (${missing# }); skipped. A person starts it by hand."',
  '    continue',
  '  fi',
  '  if ! err=$(gh workflow run "$workflow" --repo "$REPO" --ref "$head_ref" "${args[@]}" 2>&1); then',
  '    echo "::error::Could not start ${workflow} on ${head_ref}: ${err}"',
  '    exit 1',
  '  fi',
  '  echo "Started ${workflow} on ${head_ref} for ${head_sha} (${args[*]:-no inputs})."',
  'done',
].join('\n');
export const normaliseScript = (script) =>
  String(script ?? '')
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .join('\n')
    .trim();
export const GATE_DISPATCH = `gh workflow run "$workflow" --repo "$REPO" --ref "$head_ref" "\${args[@]}"`;
// Before each dispatch the gate reads the light workflow file at the head commit (as data) and starts it only when it
// declares the input head, passing the inputs pr, head and base it declares. The pr.yml from before this rule
// (pr_number, base_ref), a file without inputs, without workflow_dispatch or a missing file is not started (notice with
// the remedy); a file that requires an input the gate cannot fill is skipped (notice); an API or dispatch failure fails
// the gate run.
export const GATE_DISPATCH_PIECES = [
  'for workflow in $light_workflows; do',
  `if ! file=$(gh api -H 'Accept: application/vnd.github.raw' "repos/\${REPO}/contents/.github/workflows/\${workflow}?ref=\${head_sha}" 2>&1); then`,
  `if grep -q 'HTTP 404' <<< "$file"; then`,
  `spec=$(yq -o=json '.' <<< "$file")`,
  `dispatch=$(jq -r '.on | if type == "string" then . == "workflow_dispatch" elif type == "array" then index("workflow_dispatch") != null elif type == "object" then has("workflow_dispatch") else false end' <<< "$spec")`,
  `inputs=$(jq -r '(.on | objects | .workflow_dispatch | objects | .inputs | objects) // {} | to_entries[] | "\\(.key) \\(.value.required // false)"' <<< "$spec")`,
  'pr) value="$PR" ;;',
  'head) value="$head_sha" ;;',
  'base) value="$base_ref" ;;',
  `if ! grep -q '^head ' <<< "$inputs"; then`,
  `if ! err=$(${GATE_DISPATCH} 2>&1); then`,
];
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The gate's triggers, exactly: no `labeled` (it would take a runner when the label comes before Review 1) and no
// schedule (it would run all day). A draft gets `ci` first, then Review 1 (CONTRIBUTING.md).
export const GATE_TRIGGERS = ['issue_comment', 'workflow_dispatch'];
// The gate header's sentence on which Review 1 comments start it (a spaced JSON form skips the job).
export const GATE_HEADER_SENTENCE =
  '# It accepts every Review 1 comment the A38 guard counts whose JSON is compact (`"defects":0`); for a spaced form the job is skipped and a person runs the gate by hand.';
// The gate job's permissions, exactly: dispatch (actions: write) and read the file, the pull request and its comments.
export const GATE_JOB_PERMISSIONS = { actions: 'write', contents: 'read', issues: 'read', 'pull-requests': 'read' };

// The complete trigger set of every workflow, (t): each event with the filters that decide when it starts (branches,
// branches-ignore, paths, types, workflows, cron). `true` stands for workflow_dispatch and workflow_call, whose inputs
// start nothing by themselves. A workflow outside this list may start on workflow_dispatch and workflow_call only.
// Events that would start a run from a status, a check or the merge queue are refused everywhere.
export const ALLOWED_TRIGGERS = {
  'a38-guard.yml': {
    workflow_run: { workflows: ['a38 pr event', 'PR CI'], types: ['completed'] },
    issue_comment: { types: ['created', 'edited', 'deleted'] },
    schedule: [{ cron: '17,47 * * * *' }],
    workflow_dispatch: true,
  },
  'a38-pr-event.yml': {
    pull_request: {
      branches: ['staging', 'main'],
      types: ['opened', 'reopened', 'synchronize', 'edited', 'ready_for_review'],
    },
  },
  'auto-release-pr.yaml': { push: { branches: ['develop', 'staging'] }, workflow_dispatch: true },
  'ci-after-review-1.yml': { issue_comment: { types: ['created'] }, workflow_dispatch: true },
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
        '.github/workflows/handbook-check.yaml',
      ],
    },
    workflow_dispatch: true,
  },
  'light-cancel-pr-ci.yml': {
    push: { 'branches-ignore': ['develop', 'staging', 'main'] },
    pull_request: { types: ['closed'] },
  },
  'heavy-cancel-codeql.yml': {
    push: { 'branches-ignore': ['develop', 'staging', 'main'] },
    pull_request: { types: ['closed'] },
  },
  'heavy-cancel-pr-review-bot.yml': {
    push: { 'branches-ignore': ['develop', 'staging', 'main'] },
    pull_request: { types: ['closed'] },
  },
  'heavy-cancel-visual.yml': {
    push: { 'branches-ignore': ['develop', 'staging', 'main'] },
    pull_request: { types: ['closed'] },
  },
  'heavy-cancel-visual-update.yml': {
    push: { 'branches-ignore': ['develop', 'staging', 'main'] },
    pull_request: { types: ['closed'] },
  },
  'heavy-cancel-handbook-check.yml': {
    push: { 'branches-ignore': ['develop', 'staging', 'main'] },
    pull_request: { types: ['closed'] },
  },
  'heavy-cancel-full-stack-e2e.yml': {
    push: { 'branches-ignore': ['develop', 'staging', 'main'] },
    pull_request: { types: ['closed'] },
  },
  'pr.yml': {
    pull_request: { branches: ['staging', 'main'], types: ['opened', 'synchronize', 'reopened'] },
    push: { branches: ['develop', 'staging', 'main'] },
    workflow_dispatch: true,
  },
  'release-source-branch.yml': {
    pull_request: {
      branches: ['staging', 'main'],
      types: ['opened', 'synchronize', 'reopened', 'ready_for_review', 'edited', 'labeled', 'unlabeled'],
    },
  },
  'release-gate-main.yml': {
    pull_request: { branches: ['main'], types: ['opened', 'synchronize', 'reopened', 'edited'] },
    issue_comment: { types: ['created', 'edited', 'deleted'] },
    workflow_run: {
      workflows: ['Full-stack E2E', 'Visual regression', 'CodeQL Advanced', 'PR Review Bot', 'Handbook Build Check'],
      types: ['completed'],
    },
    schedule: [{ cron: '4,19,34,49 * * * *' }],
    workflow_dispatch: true,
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
  return found;
}

// The dispatch loop of the gate, run in bash with a stub `gh` (the workflow file the API answers, and the dispatch) and
// the real yq and jq, which the GitHub-hosted runners carry. Returns the problems.
const STUB_GH = `#!/usr/bin/env bash
if [ "$1" = api ]; then
  case "$GH_API" in
    ok) cat "$GH_FILE" ;;
    404) echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;
    *) echo 'gh: Server Error (HTTP 500)' >&2; exit 1 ;;
  esac
  exit 0
fi
printf '%s\\n' "$*" >> "$GH_LOG"
[ "$GH_RUN" = fail ] && { echo 'HTTP 500: Server Error' >&2; exit 1; }
exit 0
`;
// The workflow_dispatch of pr.yml before this rule (develop before #1872): inputs pr_number and base_ref, both optional.
export const OLD_PR_YML =
  'name: PR CI\non:\n  pull_request:\n    branches: [main, develop, staging]\n    types: [opened, synchronize, reopened, labeled]\n  push:\n    branches: [develop, staging, main]\n  workflow_dispatch:\n    inputs:\n      pr_number:\n        description: PR number\n        required: false\n        type: string\n      base_ref:\n        description: PR base branch\n        required: false\n        type: string\njobs:\n  lint:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n';
const RUN = 'workflow run pr.yml --repo o/r --ref feature';
export const DISPATCH_CASES = [
  {
    name: "today's pr.yml",
    file: 'CURRENT',
    exit: 0,
    calls: [`${RUN} -f pr=7 -f head=abc -f base=develop`],
    notice: false,
  },
  // Only a file that declares the input head is started; the old pr.yml and a file without inputs are not.
  { name: 'pr.yml before this rule', file: OLD_PR_YML, exit: 0, calls: [], notice: true },
  {
    name: 'dispatch without inputs',
    file: 'on:\n  push:\n  workflow_dispatch:\njobs: {}\n',
    exit: 0,
    calls: [],
    notice: true,
  },
  { name: 'list form', file: 'on: [push, workflow_dispatch]\njobs: {}\n', exit: 0, calls: [], notice: true },
  {
    name: 'head and a required input the gate cannot fill',
    file: 'on:\n  workflow_dispatch:\n    inputs:\n      head:\n        required: true\n      target:\n        required: true\njobs: {}\n',
    exit: 0,
    calls: [],
    notice: true,
  },
  {
    name: 'no workflow_dispatch',
    file: 'on:\n  push:\n    branches: [develop]\njobs: {}\n',
    exit: 0,
    calls: [],
    notice: true,
  },
  {
    name: 'a required input the gate cannot fill',
    file: 'on:\n  workflow_dispatch:\n    inputs:\n      pr:\n        type: string\n      target:\n        required: true\n        type: string\njobs: {}\n',
    exit: 0,
    calls: [],
    notice: true,
  },
  {
    name: 'an optional unknown input',
    file: 'on:\n  workflow_dispatch:\n    inputs:\n      head:\n        required: true\n      note:\n        required: false\njobs: {}\n',
    exit: 0,
    calls: [`${RUN} -f head=abc`],
    notice: false,
  },
  { name: 'file missing', api: '404', exit: 0, calls: [], notice: true },
  { name: 'API failure', api: '500', exit: 1, calls: [], notice: false },
  {
    name: 'dispatch failure',
    file: 'CURRENT',
    run: 'fail',
    exit: 1,
    calls: [`${RUN} -f pr=7 -f head=abc -f base=develop`],
    notice: false,
  },
];
export function dispatchProblems(run) {
  const loop = /^for workflow in \$light_workflows; do$[\s\S]*?^done$/m.exec(run)?.[0];
  if (!loop) return ['the gate has no dispatch loop over $light_workflows'];
  for (const tool of ['yq', 'jq']) {
    if (spawnSync('bash', ['-c', `command -v ${tool}`]).status !== 0) {
      return [`the dispatch check needs ${tool} (GitHub-hosted runners carry it)`];
    }
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-'));
  try {
    fs.writeFileSync(path.join(dir, 'gh'), STUB_GH, { mode: 0o755 });
    const script = `set -euo pipefail\nREPO=o/r PR=7 head_ref=feature head_sha=abc base_ref=develop light_workflows='pr.yml'\n${loop}\n`;
    const found = [];
    DISPATCH_CASES.forEach(({ name, file, api = 'ok', run: runMode = 'ok', exit, calls, notice }, index) => {
      const log = path.join(dir, `${index}.log`);
      const workflowFile = path.join(dir, `${index}.yml`);
      fs.writeFileSync(workflowFile, file === 'CURRENT' ? readWorkflow('pr.yml') : (file ?? ''));
      const result = spawnSync('bash', ['-c', script], {
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          GH_LOG: log,
          GH_FILE: workflowFile,
          GH_API: api,
          GH_RUN: runMode,
        },
        encoding: 'utf8',
      });
      const made = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [];
      const exited = result.status === 0 ? 0 : 1;
      const noticed = /::notice::/.test(result.stdout);
      if (exited !== exit || JSON.stringify(made) !== JSON.stringify(calls) || noticed !== notice) {
        found.push(
          `dispatch with ${name}: expected exit ${exit}, calls ${JSON.stringify(calls)}, notice ${notice}; got exit ${result.status}, calls ${JSON.stringify(made)}, notice ${noticed} ${result.stderr.trim()}`,
        );
      }
    });
    return found;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// The permission check of the gate, run in bash with a stub `gh` that answers each login's role (or fails). Returns
// the problems. `REACHED <id>` is printed after the check when it lets the gate go on.
const STUB_PERMISSION = `#!/usr/bin/env bash
login=$(sed -E 's#.*/collaborators/([^/]+)/permission.*#\\1#' <<< "$2")
case "$login" in
  writer) answer='{"permission":"write","role_name":"write"}' ;;
  keeper) answer='{"permission":"write","role_name":"maintain"}' ;;
  boss) answer='{"permission":"admin","role_name":"admin"}' ;;
  developer) answer='{"permission":"write","role_name":"dfx-developer"}' ;;
  triager) answer='{"permission":"read","role_name":"triage"}' ;;
  reader) answer='{"permission":"read","role_name":"read"}' ;;
  *) echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;
esac
if [ "$3" = --jq ]; then jq -r "$4" <<< "$answer"; else echo "$answer"; fi
`;
export const PERMISSION_CASES = [
  { name: 'a writer', reviews: '11 writer User', reached: '11' },
  { name: 'a maintainer after a reader', reviews: '11 reader User\n12 keeper User', reached: '12' },
  { name: 'an admin', reviews: '13 boss User', reached: '13' },
  { name: 'a custom repository role with write access', reviews: '18 developer User', reached: '18' },
  { name: 'triage only', reviews: '11 triager User', reached: null },
  { name: 'read only', reviews: '11 reader User', reached: null },
  { name: 'no collaborator (API error)', reviews: '11 stranger User', reached: null },
  { name: 'the platform App dfx-agent', reviews: '14 dfx-agent[bot] Bot', reached: '14' },
  { name: 'the former App login dfx-agent-ci', reviews: '15 dfx-agent-ci[bot] Bot', reached: null },
  { name: 'another bot', reviews: '16 renovate[bot] Bot', reached: null },
  { name: 'another bot named like a writer', reviews: '16 writer Bot', reached: null },
  { name: 'a user named like the App', reviews: '17 dfx-agent[bot] User', reached: null },
];
// The head branches the gate refuses (a back-merge into develop) and some it lets through, each run with bash.
export const HEAD_REF_CASES = [
  ['develop', false],
  ['Develop', false],
  ['DEVELOP', false],
  ['staging', false],
  ['Staging', false],
  ['main', false],
  ['MAIN', false],
  ['feature', true],
  ['develop-fix', true],
  ['fix/main', true],
  ['maint', true],
  ['staging2', true],
];
// Mutations of the head-branch check: each alone fails (l), through the pinned script and through the bash run.
export const HEAD_REF_MUTATIONS = [
  ['M28b gate without the head-branch check', HEAD_REF_CHECK, 'if false; then'],
  ['M28c gate head-branch check case-sensitive', `[ "\${head_ref,,}" = 'develop' ]`, `[ "$head_ref" = 'develop' ]`],
  ['M28d gate head-branch check without staging', ` || [ "\${head_ref,,}" = 'staging' ]`, ''],
  ['M28e gate head-branch check by prefix', `[ "\${head_ref,,}" = 'main' ]`, `[[ "\${head_ref,,}" == main* ]]`],
  [
    'M28f gate head-branch check without exit',
    'A person starts its CI by hand."\n            exit 0',
    'A person starts its CI by hand."\n            true',
  ],
];
export function headRefProblems(run) {
  const lines = String(run).split('\n');
  const start = lines.findIndex((line) => /^if\b/.test(line.trim()) && line.includes('head_ref'));
  if (start < 0) return ['the gate has no check of the head branch (develop, staging or main)'];
  const end = lines.findIndex((line, index) => index > start && line.trim() === 'fi');
  const block = lines.slice(start, end + 1).join('\n');
  const found = [];
  for (const [ref, reached] of HEAD_REF_CASES) {
    const script = `set -euo pipefail\nPR=7 head_ref='${ref}'\n${block}\necho REACHED\n`;
    const result = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
    const got = /REACHED/.test(result.stdout);
    const noticed = /::notice::/.test(result.stdout);
    if (result.status !== 0 || got !== reached || noticed === reached) {
      found.push(
        `head branch ${ref}: expected ${reached ? 'to go on' : 'a stop with a notice'}; got exit ${result.status}, ${got ? 'went on' : 'stopped'}, notice ${noticed}`,
      );
    }
  }
  return found;
}
export function permissionProblems(run) {
  const block = /^trusted=''$[\s\S]*?^fi$/m.exec(run)?.[0];
  if (!block) return ['the gate has no permission check of the poster'];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perm-'));
  try {
    fs.writeFileSync(path.join(dir, 'gh'), STUB_PERMISSION, { mode: 0o755 });
    const found = [];
    for (const { name, reviews, reached } of PERMISSION_CASES) {
      const script = `set -euo pipefail\nREPO=o/r PR=7 head_sha=abc\nreviews=$'${reviews.replace(/\n/g, '\\n')}'\n${block}\necho "REACHED $trusted"\n`;
      const result = spawnSync('bash', ['-c', script], {
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
        encoding: 'utf8',
      });
      const got = /REACHED (\S+)/.exec(result.stdout)?.[1] ?? null;
      const noticed = /::notice::/.test(result.stdout);
      if (result.status !== 0 || got !== reached || noticed !== (reached === null)) {
        found.push(
          `permission with ${name}: expected ${reached ?? 'stop with a notice'}; got exit ${result.status}, ${got ?? 'stop'}, notice ${noticed}`,
        );
      }
    }
    return found;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// The binding order on a draft, stated in CONTRIBUTING.md (compared after whitespace normalisation).
export const DRAFT_ORDER_SENTENCES = [
  'On a draft, set the label `ci` first and post the Review 1 comment after it: this order is binding.',
  'The label alone starts nothing, and a Review 1 comment posted before the label starts nothing either.',
  'If the order was reversed, a person runs the gate by hand (`gh workflow run ci-after-review-1.yml --repo DFXswiss/app --ref develop -f pr=<number>`) or posts the Review 1 comment again.',
];
// The fallback for branches from before this rule, stated in CONTRIBUTING.md.
export const OLD_BRANCH_SENTENCES = [
  'Before each dispatch the gate reads the light workflow file at the head commit and starts it only when that file declares the input `head`.',
  'A branch created before this rule carries the old `pr.yml`, whose `workflow_dispatch` declares `pr_number` and `base_ref` but no `head`: the gate does not start it, because it would run without the head check, in a group no canceller reaches, with the whole Jest suite.',
  'The same holds for a file without inputs, without `workflow_dispatch`, or a missing one; each gets a notice with the remedy: take `develop` into the branch once, then post Review 1 for the new head.',
];
// The remedy for an old branch whose required checks never run, the safe way for a fork, and what runs on comments.
export const FORK_AND_REMEDY_SENTENCES = [
  'The remedy, by the owner\'s order for such branches, is to merge `develop` into the branch once (an exception to "merge the base only on a conflict"); the branch then carries the new `pr.yml`, and its next Review 1 comment starts the light checks.',
  "Never push a fork's head to a branch of this repository and dispatch it: that would run the fork's workflows and scripts with this repository's secrets.",
  'A person with write access takes the change into a branch of this repository by a new commit, and only after a review confirmed that no `.github/` change and no workflow or script change of the fork is taken over unreviewed.',
  "Two runs belong to the review process itself and run only on A38 comments of the authors listed below (the gate then checks the poster's write permission, the guard judges the author itself), each without a checkout and without code of the pull request:",
  'The JSON of the Review 1 comment must be compact, as the review tools write it: `"defects":0`. A spaced form such as `"defects": 0` does not start the gate; a person then runs the gate by hand.',
  'Every heavy suite has one concurrency group per branch and a canceller that takes no runner: a push of that branch (not of `develop`, `staging` or `main`) or closing its pull request cancels the running heavy run of that branch.',
];
// The exceptions, where the workflows run from, the race cost and the known limits of the cancellers, stated in
// CONTRIBUTING.md.
export const RULE_DOC_SENTENCES = [
  'The only exception belongs to the review process itself: `dfx pr guard` and the gate run on A38 comments (review declarations, local CI reports, Review 1) of the authors named under [What still runs before Review 1](#what-runs-where), without a checkout and without code of the pull request.',
  "The **only exception** are the release pull requests `develop` -> `staging` and `staging` -> `main` that `auto-release-pr.yaml` opens from this repository's own branches.",
  '**Where the workflows run from.** The gate (`issue_comment`) and `dfx pr guard` (`issue_comment`, `schedule`, `workflow_run`) run from the default branch, so a change to them acts only after its merge; a run of the gate by hand uses the ref it names (`--ref develop`).',
  "The light runs the gate dispatches run from the head branch's files, and the cancellers (`push`, and `pull_request` `closed`) run from the files of the event's commit (the pushed commit, or the closed pull request's last merge commit), not from the default branch; a branch from before this rule therefore has no cancellers of its own.",
  'The accepted cost of that race is a runner for seconds, and the failed dispatched run then also starts one `dfx pr guard` job for the unreviewed head (its `workflow_run` conclusion is `failure`, not `cancelled`); the new commit needs its own Review 1 comment.',
  'No branch may be named like `develop`, `staging` or `main` in another case (`Develop`, `MAIN`, ...): GitHub would treat it as the release branch in every expression.',
  "No two branches may differ only in case (`fix/A` and `fix/a`): GitHub's concurrency group names are case-insensitive, so both branches would share their light and heavy groups, and a push of one would cancel the runs of the other.",
  'Only a closed pull request into `develop` from another branch of this repository is keyed by its head branch (the gate dispatches only for those).',
  'A commit message with `[skip ci]`, `[ci skip]`, `[no ci]`, `[skip actions]`, `[actions skip]` or the trailer `skip-checks: true` (also `skip-checks:true`) skips the `push` workflows of that push, the cancellers included, so the older run of that branch keeps running.',
  'Closing a pull request that has a merge conflict starts no `pull_request` run at all, so its close cancels nothing; a later push of the branch or a newer run by hand in the same group still cancels the older run.',
  'A pull request from `develop`, `staging` or `main` into `develop` gets no dispatch from the gate, in any case of the branch name: its run would join the push group of that branch and cancel its push run, and its close, keyed by the pull request number, would not cancel it.',
  "The rule holds for the workflow files as they are on `develop`; a pull request's own changes to workflow files take effect before Review 1.",
  'A commit that adds or changes a workflow with a `push` or `pull_request` trigger can start a runner on that commit, before any review.',
  "The failing first step of a dispatched light run holds only while the tip of the branch keeps that step: a dispatch runs the workflow file of the branch's tip, so a newer commit that changes or removes the step is not stopped by it.",
  "Changes to workflow files therefore need a person's review.",
  '`dfx pr guard` follows only a successful run of a release pull request, so these failed runs start no guard job.',
  'A case-variant head therefore costs only the seconds of the failing first steps.',
  'Check runs belong to the commit, not to the pull request: a run of the same commit from elsewhere (a push of `develop`, another pull request) can show on it.',
  'For this rule only a run dispatched by the gate or started by a person for that head counts.',
  'GitHub also starts no `pull_request` run while a pull request has a merge conflict: when a newer commit on `develop` or `staging` leaves a release pull request conflicted, no `synchronize` run joins its groups (PR CI `light-pr-ci-pr:<number>`, `a38 pr event`, `Release source branch`), so the older run goes on to its end and its check runs stay on the old head.',
  'No workflow cancels it: a push canceller on those groups would race the new `pull_request` run once the conflict is resolved.',
  'In the head commit of a pull request such an instruction also skips its `pull_request` runs, the close canceller included, so closing that pull request cancels nothing.',
  'These markers and trailers must not be used in this repository.',
  'Such a branch carries no cancellers and the group names from before this rule until `develop` is merged into it once; until then neither a newer commit nor the close of its pull request cancels a run that a person started there by hand, and the gate dispatches nothing for it.',
];
// The rule itself (items 1 to 5 and the release exception) and who counts as a poster, stated in CONTRIBUTING.md.
export const RULE_ITEM_SENTENCES = [
  "On a pull request no run takes a runner before a Review 1 comment for its **current** head exists on it: no light check, no control or signal workflow (`a38 pr event`, `dfx pr guard`, `Release source branch`, notices), no CodeQL, no review bot, nothing of the platform's CI controller.",
  'The label `ci` does not lift this.',
  'A new commit voids it until a Review 1 comment names the new head.',
  'Draft or not, no CI until the Review 1 comment for the head; then only the light checks start automatically.',
  'A draft additionally needs the label `ci` at that moment.',
  'Heavy suites start only by hand (`workflow_dispatch`, see [Tests on demand](#tests-on-demand)), by a person or by an agent for the work of its authorized task.',
  'A newer commit cancels everything of the older one at once.',
  'The limits of this (skip instructions in a commit message, the trailer `skip-checks: true` included; the close of a conflicted pull request; a release pull request that a newer commit leaves conflicted; a branch from before this rule until `develop` is merged into it) are all listed under [The gate](#the-gate) and [What runs where](#what-runs-where).',
  'The deploy workflows keep their serialization.',
  'By the rule of this repository they get no review comments, so they keep the light checks automatically (and `Release source branch`, `a38 pr event` and, for the release pull request into `main`, the statuses of the release gate `release gate`), and nothing else.',
  'The association branch therefore counts only for a poster that is no bot, and no bot but `dfx-agent[bot]` starts the gate or the guard.',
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
  ['the rule items 1 to 5', RULE_ITEM_SENTENCES.slice(0, 9)],
  ['the release exception', RULE_ITEM_SENTENCES.slice(9, 10)],
  ['the bot rule', RULE_ITEM_SENTENCES.slice(10, 11)],
  ['the binding draft order', DRAFT_ORDER_SENTENCES],
  [
    'branches from before this rule',
    [...OLD_BRANCH_SENTENCES, FORK_AND_REMEDY_SENTENCES[0], ...RULE_DOC_SENTENCES.slice(23, 24)],
  ],
  ['fork pull requests', FORK_AND_REMEDY_SENTENCES.slice(1, 3)],
  ['the runs on A38 comments before Review 1', FORK_AND_REMEDY_SENTENCES.slice(3, 4)],
  ['compact Review 1 JSON', FORK_AND_REMEDY_SENTENCES.slice(4, 5)],
  ['heavy groups and their cancellers', FORK_AND_REMEDY_SENTENCES.slice(5, 6)],
  ['the two exceptions', RULE_DOC_SENTENCES.slice(0, 2)],
  ['where the workflows run from', RULE_DOC_SENTENCES.slice(2, 4)],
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
  ['#### Updating baselines', '#### Passkey wallet coverage'],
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

// The gate's checks and dispatch, (l).
function gateProblems(job, fail) {
  const steps = job?.steps ?? [];
  if (steps.length !== 1 || typeof steps[0].run !== 'string' || steps[0].uses) {
    fail('l', 'the gate job has exactly one run step and uses no action');
    return;
  }
  const { run, env = {} } = steps[0];
  if (normalize(env.PR) !== 'github.event.issue.number || inputs.pr')
    fail('l', 'the gate reads PR from the comment or the input pr');
  if (normalize(env.GH_TOKEN) !== 'secrets.GITHUB_TOKEN') fail('l', 'the gate dispatches with secrets.GITHUB_TOKEN');
  if (sortedJson(job.permissions) !== sortedJson(GATE_JOB_PERMISSIONS)) {
    fail('l', `the gate job permissions must be exactly ${sortedJson(GATE_JOB_PERMISSIONS)}`);
  }
  // The whole script is pinned exactly: no expression inside it (every value comes in through env), no other way to
  // start a workflow, no second assignment, no override of a checked value. The stub runs prove what it does.
  if (normaliseScript(run) !== normaliseScript(GATE_RUN)) {
    fail('l', 'the gate run script differs from its pinned text GATE_RUN (the whole script is pinned exactly)');
  }
  for (const problem of dispatchProblems(run)) fail('l', problem);
  for (const problem of permissionProblems(run)) fail('l', problem);
  for (const problem of headRefProblems(run)) fail('l', problem);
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
  const jobs = Object.entries(workflow?.jobs ?? {});
  const light = LIGHT[name] ?? [];
  const control = CONTROL[name] ?? [];
  const deploy = DEPLOY[name] ?? [];
  const gate = GATE_WORKFLOW[name] ?? [];
  const canceller = CANCELLERS[name];
  const cancellerJobs = canceller?.jobs ?? [];
  // (h) The a38 pr event job fails a case variant of a release pull request in its first step (case-sensitive bash).
  if (name === 'a38-pr-event.yml') for (const problem of releaseEventProblems(text)) fail('h', problem);

  // (a) A job outside the allowlists (a heavy suite) starts only by hand.
  if (automatic.length > 0) {
    for (const [id] of jobs) {
      if (![...light, ...control, ...deploy, ...gate, ...cancellerJobs].includes(id)) {
        fail(
          'a',
          `job ${id} is not light, control, gate, canceller or deploy but starts on ${automatic.join(', ')}; a heavy suite runs on workflow_dispatch only`,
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
      if ('uses' in step && !(LIGHT_ACTIONS[name] ?? []).includes(step.uses)) {
        fail(
          'b',
          `light job ${id} uses ${step.uses}, which is not in its pinned action list (${(LIGHT_ACTIONS[name] ?? []).join(', ')})`,
        );
      }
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
  } else if (
    !(name in HEAVY) &&
    automatic.length === 0 &&
    jobs.some(([id]) => ![...light, ...control, ...deploy, ...gate].includes(id))
  ) {
    fail('d', 'a heavy suite outside the HEAVY list: give it a group per branch and a canceller');
  } else if (name in HEAVY) {
    // A heavy suite: one group per branch with cancel-in-progress, and a canceller.
    const { group, cancel } = concurrencyOf(workflow);
    if (typeof group !== 'string' || normalize(group) !== normalize(HEAVY[name])) {
      fail('d', `the concurrency group must be exactly ${HEAVY[name]}`);
    }
    if (cancel !== true) fail('d', 'concurrency has no cancel-in-progress: true');
  } else if (name === RELEASE_GATE.file) {
    // The release gate: no workflow-level group (a skipped run of another comment or workflow_run would enter it and
    // cancel or hold a real evaluation); its job carries the pinned job-level group (g).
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
  // (g) Deploy, serialized control and gate workflows keep their pinned group and cancel-in-progress.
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

  // (f) A light workflow starts only on a release pull request, a push of develop, staging or main, or by hand with the
  // inputs pr, head (required) and base; pull_request_target runs outside the control allowlist nowhere.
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
    }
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

  // (h) Control, gate and canceller jobs do control work only: no npm, npx, node, yarn, pnpm, make or Docker in a step,
  // and only the actions the file uses today.
  for (const [id, job] of jobs) {
    if (![...control, ...gate, ...cancellerJobs].includes(id)) continue;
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

  // (i) No automatically started job (light, control or deploy; the gate excepted) starts another workflow, runs a heavy
  // suite command or has services or a container.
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
        // The release gate names the command a person runs in the text of a pending status; that exact assignment
        // starts nothing and is the only text left out here.
        const run =
          name === RELEASE_GATE.file
            ? step.run
                .split('\n')
                .filter((line) => line.trim() !== RELEASE_GATE_START_HINT)
                .join('\n')
            : step.run;
        if (WORKFLOW_START.test(run) && !gate.includes(id)) fail('i', `job ${id} starts a workflow in step "${label}"`);
        if (HEAVY_COMMAND.test(step.run) || runsBrowser(step.run)) {
          fail('i', `job ${id} runs a heavy suite command in step "${label}"`);
        }
      }
    }
  }

  // (j) A pull-request event (a pull request, a comment or review on it, or the workflow_run of a workflow such an
  // event starts) of an ordinary pull request takes no runner before Review 1: every job it can start is exactly the
  // gate job, the guard's marker condition, release-pull-request-only (light gate or release condition) or if: false.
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
        (gate.includes(id) && condition === normalize(GATE_IF)) ||
        (name === 'a38-guard.yml' && id === 'guard' && condition === normalize(GUARD_IF)) ||
        (light.includes(id) &&
          (hasGate(job.if) || ((SUMMARY_JOBS[name] ?? []).includes(id) && hasGate(job.if, true)))) ||
        (RELEASE_ONLY_CONTROL.includes(name) && condition === normalize(RELEASE_PR)) ||
        (name === RELEASE_GATE.file && id === RELEASE_GATE.resolve && condition === normalize(RELEASE_GATE_IF)) ||
        (name === RELEASE_GATE.file && id === RELEASE_GATE.job && condition === normalize(RELEASE_GATE_EVALUATE_IF)) ||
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

  // (l) The gate checks and dispatches as the rule says, and no job that is always skipped carries a required check
  // name (a skipped required check counts as passed).
  // (t) The complete trigger set is the allowlisted one; a workflow outside the list starts by hand only; no workflow
  // starts on a status, a check or the merge queue.
  for (const event of REFUSED_EVENTS) {
    if (event in on) fail('t', `starts on ${event}`);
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
  for (const id of gate) gateProblems(workflow?.jobs?.[id], fail);
  // The gate's header states the compact-JSON qualification exactly, and not the bare sentence.
  if (gate.length > 0) {
    if (!text.includes(GATE_HEADER_SENTENCE)) fail('l', `the gate header lacks: ${GATE_HEADER_SENTENCE}`);
    if (text.includes('It accepts every Review 1 comment the A38 guard counts.')) {
      fail(
        'l',
        'the gate header claims every Review 1 comment the guard counts without the compact-JSON qualification',
      );
    }
  }
  // The gate workflow has no workflow-level concurrency group: every other comment gives a skipped run, which would
  // enter it and cancel or hold a real gate run. Its job carries the pinned job-level group.
  if (gate.length > 0 && workflow?.concurrency !== undefined) {
    fail('l', 'the gate workflow must have no workflow-level concurrency group');
  }
  // The gate workflow grants nothing at workflow level; only its job gets the exact permissions it needs.
  if (gate.length > 0 && sortedJson(workflow?.permissions) !== '{}') {
    fail('l', 'the gate workflow must have exactly permissions: {}');
  }
  if (gate.length > 0) {
    const types = on.issue_comment?.types;
    if (
      events.length !== GATE_TRIGGERS.length ||
      !GATE_TRIGGERS.every((event) => event in on) ||
      !Array.isArray(types) ||
      types.length !== 1 ||
      types[0] !== 'created'
    ) {
      fail(
        'l',
        `the gate starts only on ${GATE_TRIGGERS.join(' and ')} (issue_comment types [created]); no labeled, no schedule`,
      );
    }
  }
  for (const [id, job] of jobs) {
    const checkName = job.name ?? id;
    if ((job.if === false || cancellerJobs.includes(id)) && REQUIRED_CHECK_NAMES.includes(checkName)) {
      fail('l', `job ${id} is always skipped and carries the required check name ${checkName}`);
    }
  }
  // (l) The release gate's statuses: no job of any workflow carries the name of one of them, in any case (a skipped job
  // reports success under its name), and only the release gate writes commit statuses.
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
    fail('l', 'only the release gate may write commit statuses (statuses: write, or write-all)');
  }

  return found;
}

// The workflows besides the release gate that may write commit statuses, each with its reason. Each is pinned as a whole
// file (z), so a change of what it runs is a visible change of its pin.
export const STATUS_WRITERS = {
  'a38-guard.yml':
    'the pinned A38 guard (an action of DFXswiss/agent at a fixed commit) sets its own A38 status on pull request heads',
};
const grantsStatuses = (permissions) =>
  permissions === 'write-all' ||
  (typeof permissions === 'object' && permissions !== null && permissions.statuses === 'write');

// The heavy suites the release gate requires: every heavy suite but RELEASE_GATE_NOT_REQUIRED.
export const releaseGateHeavy = () => Object.keys(HEAVY).filter((file) => !(file in RELEASE_GATE_NOT_REQUIRED));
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

// Every status context of the release gate: `release gate`, and `release gate / <item>` for each heavy suite it requires
// (by its workflow name) and each review.
export const releaseGateContexts = () => [
  RELEASE_GATE.context,
  ...releaseGateHeavy().map((file) => {
    const name = fs.existsSync(new URL(file, workflowsDir)) ? parse(readWorkflow(file))?.name : `missing ${file}`;
    return `${RELEASE_GATE.context} / ${name}`;
  }),
  ...RELEASE_GATE_REVIEW_ITEMS.map((item) => `${RELEASE_GATE.context} / ${item}`),
];
// The heavy suites a release gate script names (`heavy='a.yml b.yml'`).
export const scriptHeavy = (run) => (/^heavy='([^']*)'$/m.exec(String(run))?.[1] ?? '').split(/\s+/).filter(Boolean);

// (l) The release gate: no permissions at workflow level and exactly their own on its two jobs; each job one run step
// with the pinned environment (the recorders come only from the repository variable A38_RELEASE_RECORDERS); evaluate
// needs resolve and judges its matrix of numbers; it sets exactly the status `release gate`; it requires every
// heavy suite but the listed ones and is started again by the completion of exactly those.
function releaseGateProblems(workflow, fail) {
  if (sortedJson(workflow?.permissions) !== '{}')
    fail('l', 'the release gate workflow must have exactly permissions: {}');
  // No name of the gate (its workflow, jobs and statuses) carries the protocol's code name. Outside the gate, the
  // workflow `a38 pr event` still shows on a release pull request; renaming it needs a decision of its own.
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
  if (sortedJson(jobs) !== sortedJson([RELEASE_GATE.resolve, RELEASE_GATE.job])) {
    fail('l', `the release gate has exactly the jobs ${RELEASE_GATE.resolve} and ${RELEASE_GATE.job}`);
  }
  const resolve = workflow?.jobs?.[RELEASE_GATE.resolve] ?? {};
  const job = workflow?.jobs?.[RELEASE_GATE.job] ?? {};
  if (sortedJson(resolve.permissions) !== sortedJson(RELEASE_GATE_RESOLVE_PERMISSIONS)) {
    fail(
      'l',
      `the release gate job resolve permissions must be exactly ${sortedJson(RELEASE_GATE_RESOLVE_PERMISSIONS)}`,
    );
  }
  if (sortedJson(job.permissions) !== sortedJson(RELEASE_GATE_JOB_PERMISSIONS)) {
    fail('l', `the release gate job permissions must be exactly ${sortedJson(RELEASE_GATE_JOB_PERMISSIONS)}`);
  }
  if (job.needs !== RELEASE_GATE.resolve && sortedJson(job.needs) !== sortedJson([RELEASE_GATE.resolve])) {
    fail('l', `the release gate job ${RELEASE_GATE.job} needs exactly ${RELEASE_GATE.resolve}`);
  }
  if (normalize(job.strategy?.matrix?.number) !== "fromJSON(needs.resolve.outputs.numbers || '[]')") {
    fail('l', 'the release gate judges exactly the numbers resolve found (matrix number)');
  }
  const resolveSteps = resolve.steps ?? [];
  if (resolveSteps.length !== 1 || typeof resolveSteps[0].run !== 'string' || resolveSteps[0].uses) {
    fail('l', 'the release gate job resolve has exactly one run step and uses no action');
  } else {
    const env = resolveSteps[0].env ?? {};
    const pr =
      'github.event.pull_request.number || github.event.issue.number || github.event.workflow_run.pull_requests[0].number || inputs.pr';
    if (normalize(env.PR) !== pr) fail('l', `the release gate job resolve reads PR from ${pr}`);
    if (resolveSteps[0].run.includes('${{')) fail('l', 'the release gate scripts have no expression');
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
    NUMBER: 'matrix.number',
    EVENT: 'github.event_name',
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
  const required = releaseGateHeavy();
  if (sortedJson(scriptHeavy(run)) !== sortedJson(required)) {
    fail('l', `the release gate must require exactly the heavy suites ${required.join(', ')}`);
  }
  // A heavy suite without its file (a name only in HEAVY) has no name, so the list cannot match.
  const names = required.map((file) =>
    fs.existsSync(new URL(file, workflowsDir)) ? parse(readWorkflow(file))?.name : `missing ${file}`,
  );
  if (sortedJson(triggers(workflow).workflow_run?.workflows ?? []) !== sortedJson(names)) {
    fail('l', `the release gate must run again on the completion of exactly ${names.join(', ')}`);
  }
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
  for (const list of [LIGHT, CONTROL, DEPLOY, GATE_WORKFLOW, cancellers]) {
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
  // Every heavy suite exists and has its canceller.
  for (const file of Object.keys(HEAVY)) {
    assert.ok(files.has(file), `${file} exists`);
    assert.ok(
      Object.values(CANCELLERS).some((c) => c.target === file),
      `${file} has a canceller`,
    );
  }
  // Every light workflow has its canceller and its group prefix; every job name of a light workflow is a required name.
  for (const file of Object.keys(LIGHT)) {
    assert.ok(LIGHT_PREFIX[file], `${file} has a group prefix`);
    assert.ok(
      Object.values(CANCELLERS).some((c) => c.target === file),
      `${file} has a canceller`,
    );
    for (const job of Object.values(parse(readWorkflow(file)).jobs ?? {})) {
      assert.ok(REQUIRED_CHECK_NAMES.includes(job.name), `${file}: ${job.name} is in REQUIRED_CHECK_NAMES`);
    }
  }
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

// The first step of the a38 pr event job: GitHub's expressions compare case-insensitively, so `Develop` into staging
// passes the job condition; this step compares case-sensitively and fails it, so the run ends failure and the guard,
// which follows only a successful run of a release pull request, does not start.
export const RELEASE_EVENT_STEP = 'Stop unless this is a release pull request';
export function releaseEventProblems(text) {
  const steps = parse(text)?.jobs?.event?.steps ?? [];
  const step = steps[0];
  if (step?.name !== RELEASE_EVENT_STEP) return [`the a38 pr event job does not start with "${RELEASE_EVENT_STEP}"`];
  const found = [];
  const extra = Object.keys(step).filter((key) => !['name', 'env', 'run'].includes(key));
  if (extra.length) found.push(`the first step of the a38 pr event job has ${extra.join(', ')}`);
  if (steps.some((s) => 'uses' in s)) found.push('the a38 pr event job uses an action (no checkout)');
  for (const [headRepo, headRef, baseRef, release] of RELEASE_CASES) {
    const env = { HEAD_REF: headRef, BASE_REF: baseRef, HEAD_REPO: headRepo, REPO: THIS_REPO };
    if (runStep(String(step.run), env) !== (release ? 0 : 1))
      found.push(`the a38 pr event first step ${release ? 'fails' : 'passes'} ${headRepo}:${headRef} -> ${baseRef}`);
  }
  return found;
}

test('the a38 pr event job fails a case variant of a release pull request in its first step, without checkout', () => {
  assert.deepEqual(releaseEventProblems(readWorkflow('a38-pr-event.yml')), []);
  // The job condition alone lets `Develop` into staging through, which is why the step exists.
  const condition = parse(readWorkflow('a38-pr-event.yml')).jobs.event.if;
  const pr = (head, base) => prContext('pull_request', { action: 'opened', base, head, draft: false, labels: [] });
  assert.equal(jobRuns(condition, pr('Develop', 'staging')), true);
  assert.equal(jobRuns(condition, pr('feature', 'staging')), false);
});

test('the gate job runs for a Review 1 comment of OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR or dfx-agent[bot] and for a dispatch only', () => {
  for (const association of ['OWNER', 'MEMBER', 'COLLABORATOR', 'CONTRIBUTOR']) {
    assert.equal(jobRuns(GATE_IF, commentContext({ body: review1(), association })), true, association);
    assert.equal(
      jobRuns(
        GATE_IF,
        commentContext({ body: review1().replace('First review with', 'Erster Review mit'), association }),
      ),
      true,
    );
    // A Review 1 comment with defects starts no gate job.
    assert.equal(jobRuns(GATE_IF, commentContext({ body: review1(SHA, 1), association })), false);
    // The JSON must be compact: a spaced `"defects": 0` skips the gate job (a person then runs the gate by hand).
    const spaced = review1().replace('"defects":0', '"defects": 0');
    assert.notEqual(spaced, review1());
    assert.equal(jobRuns(GATE_IF, commentContext({ body: spaced, association })), false);
    // A local review run names its own reviewer after the same prefix; the guard counts it, so the gate does too.
    for (const title of ['First review with local-reviewer-7', 'Erster Review mit local-reviewer-7']) {
      const body = review1().replace('First review with Review session x', title);
      assert.equal(jobRuns(GATE_IF, commentContext({ body, association })), true, title);
    }
    assert.equal(
      jobRuns(GATE_IF, commentContext({ body: review1().replace('First review', 'Second review'), association })),
      false,
    );
  }
  assert.equal(jobRuns(GATE_IF, dispatchContext(SHA)), true);
  // The platform's GitHub Apps (association NONE) start the gate and the guard; another bot and a user named like an
  // App do not.
  // The App's association is NONE until one of its commits is on the default branch, then CONTRIBUTOR: both count.
  for (const login of PLATFORM_BOTS) {
    for (const association of ['NONE', 'CONTRIBUTOR']) {
      assert.equal(
        jobRuns(GATE_IF, commentContext({ body: review1(), association, type: 'Bot', login })),
        true,
        `${login} ${association}`,
      );
      assert.equal(
        jobRuns(GUARD_IF, commentContext({ body: review1(), association, type: 'Bot', login })),
        true,
        `${login} ${association}`,
      );
    }
  }
  // Another bot counts with no association: NONE, CONTRIBUTOR (a commit of it is on the default branch) or MEMBER.
  for (const [type, login, association] of [
    ...OTHER_BOTS.flatMap((bot) => ['NONE', 'CONTRIBUTOR', 'MEMBER'].map((a) => ['Bot', bot, a])),
    ['User', 'dfx-agent[bot]', 'NONE'],
    ...FORMER_BOTS.flatMap((bot) => ['NONE', 'CONTRIBUTOR'].map((a) => ['Bot', bot, a])),
  ]) {
    const what = `${type} ${login} ${association}`;
    for (const body of [review1(), '<!-- DFX-LOCAL-CI:v1 -->\nreport']) {
      assert.equal(jobRuns(GATE_IF, commentContext({ body, association, type, login })), false, what);
      assert.equal(jobRuns(GUARD_IF, commentContext({ body, association, type, login })), false, what);
    }
  }
  for (const comment of ORDINARY_COMMENTS) assert.equal(jobRuns(GATE_IF, commentContext(comment)), false, comment.body);
});

test('the guard runs for its marker comments, dispatched and release light runs, the sweep and by hand only', () => {
  for (const body of [review1(), '<!-- DFX-LOCAL-CI:v1 -->\nreport']) {
    for (const association of ['OWNER', 'MEMBER', 'COLLABORATOR', 'CONTRIBUTOR']) {
      assert.equal(jobRuns(GUARD_IF, commentContext({ body, association })), true);
    }
    assert.equal(jobRuns(GUARD_IF, commentContext({ body, association: 'NONE' })), false);
  }
  assert.equal(
    jobRuns(GUARD_IF, commentContext({ body: `<!-- PR-GUARD:A38:v1 -->${review1()}`, association: 'OWNER' })),
    false,
  );
  assert.equal(
    jobRuns(GUARD_IF, workflowRunContext({ name: 'PR CI', event: 'workflow_dispatch', headBranch: 'feature' })),
    true,
  );
  assert.equal(
    jobRuns(
      GUARD_IF,
      workflowRunContext({ name: 'PR CI', event: 'workflow_dispatch', headBranch: 'feature', fork: true }),
    ),
    false,
  );
  assert.equal(jobRuns(GUARD_IF, workflowRunContext({ name: 'PR CI', event: 'push', headBranch: 'develop' })), false);
  // A dispatched run that a newer commit or a close cancelled starts no guard run; a failed one does.
  assert.equal(
    jobRuns(
      GUARD_IF,
      workflowRunContext({ name: 'PR CI', event: 'workflow_dispatch', headBranch: 'feature', conclusion: 'cancelled' }),
    ),
    false,
  );
  assert.equal(
    jobRuns(
      GUARD_IF,
      workflowRunContext({ name: 'PR CI', event: 'workflow_dispatch', headBranch: 'feature', conclusion: 'failure' }),
    ),
    true,
  );
  // A dispatched run of an open pull request carries it in workflow_run.pull_requests: the same decisions hold.
  for (const [conclusion, runs] of [
    ['success', true],
    ['failure', true],
    ['cancelled', false],
  ]) {
    assert.equal(
      jobRuns(
        GUARD_IF,
        workflowRunContext({
          name: 'PR CI',
          event: 'workflow_dispatch',
          headBranch: 'feature',
          base: 'develop',
          conclusion,
        }),
      ),
      runs,
      `dispatched run with its pull request, ${conclusion}`,
    );
  }
  for (const name of ['a38 pr event', 'PR CI']) {
    assert.equal(
      jobRuns(GUARD_IF, workflowRunContext({ name, event: 'pull_request', headBranch: 'develop', base: 'staging' })),
      true,
    );
    assert.equal(
      jobRuns(GUARD_IF, workflowRunContext({ name, event: 'pull_request', headBranch: 'staging', base: 'main' })),
      true,
    );
    // A case variant passes the expression but fails the first step of both runs: a failed or cancelled run of a
    // release pull request starts no guard job.
    for (const conclusion of ['failure', 'cancelled']) {
      assert.equal(
        jobRuns(
          GUARD_IF,
          workflowRunContext({ name, event: 'pull_request', headBranch: 'Develop', base: 'staging', conclusion }),
        ),
        false,
        `${name} ${conclusion}`,
      );
    }
  }
  assert.equal(jobRuns(GUARD_IF, { github: { event_name: 'schedule' }, inputs: {} }), true);
});

test('every canceller enters exactly the group of its target for a pushed branch and a closed pull request', () => {
  const closed = (head, base = 'develop', fork = false) =>
    prContext('pull_request', { action: 'closed', base, head, draft: false, labels: [], fork });
  for (const [file, { target }] of Object.entries(CANCELLERS)) {
    const targetWorkflow = parse(readWorkflow(target));
    const canceller = parse(readWorkflow(file));
    // A run of the target on a branch: a dispatch on that branch (full-stack E2E: the branch as input app).
    const runOn = (branch) =>
      interpolate(targetWorkflow.concurrency.group, {
        ...dispatchContext(SHA, branch),
        inputs:
          target === 'full-stack-e2e.yml'
            ? { app: branch, branch: 'develop' }
            : { pr: '7', head: SHA, base: 'develop' },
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

test('the gate step filter and dispatch are the pinned ones in the real workflow', () => {
  const run = parse(readWorkflow('ci-after-review-1.yml')).jobs.dispatch.steps[0].run;
  for (const piece of [...GATE_EXITS, ...GATE_FILTER, ...GATE_PIECES, GATE_DISPATCH])
    assert.ok(run.includes(piece), piece);
  for (const piece of GATE_DISPATCH_PIECES) assert.ok(run.includes(piece), piece);
});

test('the gate passes the inputs the workflow file at the head declares, skips what it cannot start, fails on errors', () => {
  const run = parse(readWorkflow('ci-after-review-1.yml')).jobs.dispatch.steps[0].run;
  assert.deepEqual(dispatchProblems(run), []);
  // The cases tell loops apart: a loop that always passes today's inputs passes today's pr.yml only.
  const plain = `for workflow in $light_workflows; do\n  gh workflow run "$workflow" --repo "$REPO" --ref "$head_ref" -f pr="$PR" -f head="$head_sha" -f base="$base_ref"\ndone`;
  const found = dispatchProblems(plain);
  assert.ok(
    found.some((p) => p.startsWith('dispatch with pr.yml before this rule:')),
    found.join('\n'),
  );
  // The notice of a skipped old file names the remedy.
  const run2 = parse(readWorkflow('ci-after-review-1.yml')).jobs.dispatch.steps[0].run;
  assert.ok(
    run2.includes(
      'predates the CI start rule (no input head); not started. Take develop into the branch once, then post Review 1 for the new head.',
    ),
  );
  assert.ok(!found.some((p) => p.startsWith("dispatch with today's pr.yml:")), found.join('\n'));
  assert.deepEqual(dispatchProblems('echo nothing'), ['the gate has no dispatch loop over $light_workflows']);
});

test('the gate refuses a head develop, staging or main in any case and lets every other branch go on', () => {
  const text = readWorkflow('ci-after-review-1.yml');
  assert.deepEqual(headRefProblems(parse(text).jobs.dispatch.steps[0].run), []);
  // Each mutation alone is caught by the bash run, not only by the pinned script text.
  for (const [label, from, to] of HEAD_REF_MUTATIONS) {
    assert.ok(text.includes(from), `${label}: the mutation text is in the gate`);
    const run = parse(text.replace(from, to)).jobs.dispatch.steps[0].run;
    assert.notDeepEqual(headRefProblems(run), [], label);
  }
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

test('(t) every workflow has exactly its allowlisted triggers', () => {
  for (const file of Object.keys(ALLOWED_TRIGGERS)) assert.ok(workflowFiles().includes(file), `${file} exists`);
  assert.deepEqual(triggerSet({ push: { branches: ['x'], 'branches-ignore': undefined }, workflow_dispatch: null }), {
    push: { branches: ['x'], 'branches-ignore': undefined },
    workflow_dispatch: true,
  });
});

test('CONTRIBUTING.md states the binding draft order and the fallback for old branches', () => {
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
test('doc mutation: the reversed order (Review 1 first, then ci) fails (m)', () => {
  const text = fs.readFileSync(new URL('CONTRIBUTING.md', root), 'utf8');
  const reversed = text.replace(
    'set the label `ci` first and post the Review 1 comment after it',
    'post the Review 1 comment first and set the label `ci` after it',
  );
  assert.notEqual(reversed, text);
  assert.equal(docProblems(reversed).length, 1);
});

// ---------------------------------------------------------------------------------------------------------------------
// Mutation matrix: each mutation alone, applied to the real workflow, makes the rule named fail. A mutation whose text
// is not found fails as well, so the matrix cannot go stale silently.

export const MUTATIONS = [
  [
    'M01 PR CI on pull requests into develop',
    'pr.yml',
    'branches: [staging, main]\n    types',
    'branches: [develop, staging, main]\n    types',
    ['j'],
  ],
  [
    'M02 PR CI pull_request without branch filter',
    'pr.yml',
    '    branches: [staging, main]\n    types: [opened, synchronize, reopened]',
    '    types: [opened, synchronize, reopened]',
    ['j'],
  ],
  [
    'M03 PR CI on labeled',
    'pr.yml',
    'types: [opened, synchronize, reopened]',
    'types: [opened, synchronize, reopened, labeled]',
    ['f'],
  ],
  [
    'M04 PR CI lint with the old draft/label gate',
    'pr.yml',
    `    if: ${LIGHT_GATE}\n    runs-on: ubuntu-latest\n    # Guard`,
    "    if: github.event_name != 'pull_request' || !github.event.pull_request.draft || contains(github.event.pull_request.labels.*.name, 'ci')\n    runs-on: ubuntu-latest\n    # Guard",
    ['c', 'j', 'k'],
  ],
  [
    'M05 PR CI skips a stale dispatch instead of failing',
    'pr.yml',
    `(${DISPATCH_CLAUSE})\n    runs-on: ubuntu-latest\n    # Guard`,
    "(github.event_name == 'workflow_dispatch' && inputs.head == github.sha)\n    runs-on: ubuntu-latest\n    # Guard",
    ['c', 'j'],
  ],
  ['M06 PR CI summary with always()', 'pr.yml', 'if: ${{ !cancelled() && (', 'if: ${{ always() && (', ['c', 'j']],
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
    `    if: ${LIGHT_GATE}\n    runs-on: ubuntu-latest\n    timeout-minutes: 7\n    steps:\n`,
    `    if: ${LIGHT_GATE.replace(' && github.event.pull_request.head.repo.full_name == github.repository', '')}\n    runs-on: ubuntu-latest\n    timeout-minutes: 7\n    steps:\n`,
    ['c', 'j', 'k'],
  ],
  [
    'M09 PR CI on issue_comment',
    'pr.yml',
    '  push:\n    branches: [develop, staging, main]',
    '  issue_comment:\n    types: [created]\n  push:\n    branches: [develop, staging, main]',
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
  ['M12 a38 pr event for every pull request', 'a38-pr-event.yml', '    branches: [staging, main]\n', '', ['j']],
  ['M13 a38 pr event job without condition', 'a38-pr-event.yml', `    if: ${RELEASE_PR}\n`, '', ['j', 'k']],
  [
    'M14 guard on comments of anyone',
    'a38-guard.yml',
    " && ((github.event.comment.user.type != 'Bot' && (github.event.comment.author_association == 'OWNER' || github.event.comment.author_association == 'MEMBER' || github.event.comment.author_association == 'COLLABORATOR' || github.event.comment.author_association == 'CONTRIBUTOR')) || (github.event.comment.user.type == 'Bot' && github.event.comment.user.login == 'dfx-agent[bot]')))",
    ')',
    ['j', 'k'],
  ],
  [
    'M15 guard on comments of issues',
    'a38-guard.yml',
    "(github.event_name == 'issue_comment' && github.event.issue.pull_request && ",
    "(github.event_name == 'issue_comment' && ",
    ['j', 'k'],
  ],
  [
    'M16 guard on its own comments',
    'a38-guard.yml',
    " && !contains(github.event.comment.body, '<!-- PR-GUARD:')",
    '',
    ['j', 'k'],
  ],
  [
    'M17 guard on every workflow_run',
    'a38-guard.yml',
    "(github.event_name == 'workflow_run' && github.event.workflow_run.head_repository.full_name == github.repository && ",
    "(github.event_name == 'workflow_run' || ",
    ['j', 'k'],
  ],
  [
    'M18 guard with the old condition',
    'a38-guard.yml',
    `    if: ${GUARD_IF}`,
    "    if: ${{ !(github.event_name == 'issue_comment' && github.event.comment.user.type == 'Bot' && contains(github.event.comment.body, '<!-- PR-GUARD:')) }}",
    ['j', 'k'],
  ],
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
    'M21 gate for comments of anyone',
    'ci-after-review-1.yml',
    " && ((github.event.comment.user.type != 'Bot' && (github.event.comment.author_association == 'OWNER' || github.event.comment.author_association == 'MEMBER' || github.event.comment.author_association == 'COLLABORATOR' || github.event.comment.author_association == 'CONTRIBUTOR')) || (github.event.comment.user.type == 'Bot' && github.event.comment.user.login == 'dfx-agent[bot]')))",
    ')',
    ['j', 'k'],
  ],
  [
    'M22 gate without the first-review title',
    'ci-after-review-1.yml',
    " && (contains(github.event.comment.body, 'First review with ') || contains(github.event.comment.body, 'Erster Review mit '))",
    '',
    ['j'],
  ],
  [
    'M22b gate only for platform review sessions',
    'ci-after-review-1.yml',
    "(contains(github.event.comment.body, 'First review with ') || contains(github.event.comment.body, 'Erster Review mit '))",
    "(contains(github.event.comment.body, 'First review with Review session') || contains(github.event.comment.body, 'Erster Review mit Review session'))",
    ['j'],
  ],
  [
    'M22c gate without the DE title',
    'ci-after-review-1.yml',
    " || contains(github.event.comment.body, 'Erster Review mit ')",
    '',
    ['j'],
  ],
  [
    'M33b gate filter only for platform review sessions',
    'ci-after-review-1.yml',
    '(First review with|Erster Review mit) \\\\S',
    '(First review with Review session|Erster Review mit Review session) ',
    ['l'],
  ],
  ['M35b gate filter without the first-run lane check', 'ci-after-review-1.yml', GATE_FILTER[5], 'select(true)', ['l']],
  [
    'M23 gate always',
    'ci-after-review-1.yml',
    "    if: github.event_name == 'workflow_dispatch' || ",
    "    if: true || github.event_name == 'workflow_dispatch' || ",
    ['j', 'k'],
  ],
  ['M24 gate dispatches on develop', 'ci-after-review-1.yml', '--ref "$head_ref"', '--ref develop', ['l']],
  ['M25 gate dispatch without head', 'ci-after-review-1.yml', `head) value="$head_sha" ;;`, `head) value='' ;;`, ['l']],
  [
    'M26 gate without the open check',
    'ci-after-review-1.yml',
    `if [ "$state" != 'open' ]; then`,
    `if false; then`,
    ['l'],
  ],
  [
    'M27 gate without the same-repository check',
    'ci-after-review-1.yml',
    `if [ "$head_repo" != "$REPO" ]; then`,
    `if [ -z "$head_repo" ]; then`,
    ['l'],
  ],
  [
    'M28 gate without the base check',
    'ci-after-review-1.yml',
    `if [ "$base_ref" != 'develop' ]; then`,
    `if false; then`,
    ['l'],
  ],
  ...HEAD_REF_MUTATIONS.map(([label, from, to]) => [label, 'ci-after-review-1.yml', from, to, ['l']]),
  [
    'E01 a38 pr event first step compares the head ref case-insensitively',
    'a38-pr-event.yml',
    '[ "$HEAD_REF" = develop ]',
    '[ "${HEAD_REF,,}" = develop ]',
    ['h', 'z'],
  ],
  [
    'E02 a38 pr event first step passes every pull request',
    'a38-pr-event.yml',
    '          exit 1\n      - name: Signal',
    '          exit 0\n      - name: Signal',
    ['h', 'z'],
  ],
  [
    'E03 a38 pr event first step without the repository check',
    'a38-pr-event.yml',
    '[ "$HEAD_REPO" = "$REPO" ] && ',
    '',
    ['h', 'z'],
  ],
  [
    'E04 a38 pr event first step with continue-on-error',
    'a38-pr-event.yml',
    '        env:\n          HEAD_REF:',
    '        continue-on-error: true\n        env:\n          HEAD_REF:',
    ['h', 'z'],
  ],
  [
    'E05 a38 pr event without the first step',
    'a38-pr-event.yml',
    '      - name: Stop unless this is a release pull request',
    '      - name: Check the event',
    ['h', 'z'],
  ],
  [
    'E06 guard follows a failed run of a release pull request',
    'a38-guard.yml',
    " && github.event.workflow_run.conclusion == 'success'",
    '',
    ['j', 'z'],
  ],
  [
    'M29 gate without the draft label check',
    'ci-after-review-1.yml',
    `if [ "$draft" = 'true' ] && ! jq -e`,
    `if false && ! jq -e`,
    ['l'],
  ],
  [
    'M30 gate draft label case-sensitive',
    'ci-after-review-1.yml',
    '[.labels[].name | ascii_downcase]',
    '[.labels[].name]',
    ['l'],
  ],
  ['M31 gate filter without association', 'ci-after-review-1.yml', GATE_FILTER[0], 'select(true)', ['l']],
  ['M32 gate filter without marker', 'ci-after-review-1.yml', GATE_FILTER[1], 'select(true)', ['l']],
  ['M33 gate filter without title', 'ci-after-review-1.yml', GATE_FILTER[2], 'select(true)', ['l']],
  [
    'M34 gate filter without the head check',
    'ci-after-review-1.yml',
    'length > 0 and all(. == env.HEAD_SHA)',
    'true',
    ['l'],
  ],
  ['M35 gate filter without the defects check', 'ci-after-review-1.yml', 'length > 0 and all(. == "0")', 'true', ['l']],
  ['M36 gate starts nothing', 'ci-after-review-1.yml', "light_workflows='pr.yml'", "light_workflows=''", ['l']],
  [
    'M37 gate dispatch before its checks',
    'ci-after-review-1.yml',
    `          if [ "$state" != 'open' ]; then`,
    `          gh workflow run pr.yml --repo "$REPO" --ref "$head_ref"\n          if [ "$state" != 'open' ]; then`,
    ['l'],
  ],
  [
    'M38 gate check without exit',
    'ci-after-review-1.yml',
    `rule\\")."\n            exit 0\n          fi\n          export HEAD_SHA`,
    `rule\\")."\n          fi\n          export HEAD_SHA`,
    ['l'],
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
  // Heavy suites: group per branch, canceller on push and close; light runs are cancelled on close too.
  [
    'H01 CodeQL group per ref, not per branch name',
    'codeql.yml',
    'group: heavy:codeql:${{ github.ref_name }}',
    'group: codeql-${{ github.ref }}',
    ['d'],
  ],
  [
    'H02 Visual regression without cancel-in-progress',
    'visual.yml',
    'cancel-in-progress: true',
    'cancel-in-progress: false',
    ['d'],
  ],
  [
    'H03 full-stack E2E group per input set',
    'full-stack-e2e.yml',
    'group: heavy:full-stack-e2e:${{ inputs.app || inputs.branch }}',
    'group: full-stack-e2e-${{ inputs.branch }}-${{ inputs.app }}',
    ['d'],
  ],
  [
    'H04 PR review bot group per pull request number',
    'pr-review-bot.yml',
    'group: heavy:pr-review-bot:${{ github.ref_name }}',
    'group: heavy:pr-review-bot:${{ inputs.pr_number }}',
    ['d'],
  ],
  [
    'H05 heavy canceller in another group',
    'heavy-cancel-visual.yml',
    'group: heavy:visual:',
    'group: heavy:visual-x:',
    ['d'],
  ],
  [
    'H06 heavy canceller not on close',
    'heavy-cancel-codeql.yml',
    '  pull_request:\n    types: [closed]\n',
    '',
    ['d', 't'],
  ],
  [
    'H07 heavy canceller only on some branches',
    'heavy-cancel-handbook-check.yml',
    '  push:\n    branches-ignore: [develop, staging, main]\n  pull_request:',
    '  push:\n    branches: [develop]\n  pull_request:',
    ['d', 't'],
  ],
  [
    'H08 heavy canceller job runs on close',
    'heavy-cancel-full-stack-e2e.yml',
    `    if: ${CANCEL_IF}\n`,
    "    if: github.event_name != 'push'\n",
    ['d', 'j', 'k'],
  ],
  [
    'H09 heavy canceller with a required check name',
    'heavy-cancel-pr-review-bot.yml',
    'name: cancel older run',
    'name: Lint and Markdown format',
    ['l'],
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
    'B06 summary stale step with continue-on-error',
    'pr.yml',
    `${STALE_YAML}      - name: Every part passed`,
    `${STALE_YAML.replace('      - name: Stop unless this run may start\n', '      - name: Stop unless this run may start\n        continue-on-error: true\n')}      - name: Every part passed`,
    ['c'],
  ],
  [
    'B07 Unit tests job with continue-on-error',
    'pr.yml',
    '  test:\n    name: Unit tests\n',
    '  test:\n    name: Unit tests\n    continue-on-error: true\n',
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
    'S03 Build app job with continue-on-error',
    'pr.yml',
    '  build-app:\n    name: Build app\n',
    '  build-app:\n    name: Build app\n    continue-on-error: true\n',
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
    '      - name: Build widget\n        run: npm run widget:dev',
    '      - name: Build widget\n        if: failure()\n        run: npm run widget:dev',
    ['c'],
  ],
  [
    'S04c a later step on !cancelled()',
    'pr.yml',
    '      - name: Every part passed\n',
    '      - name: Every part passed\n        if: ${{ !cancelled() }}\n',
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
    '      - name: Build widget\n        run: npm run widget:dev',
    '      - name: Build widget\n        if: ${{ !success() }}\n        run: npm run widget:dev',
    ['c'],
  ],
  [
    'R03 a later step on Always()',
    'pr.yml',
    '      - name: Every part passed\n',
    '      - name: Every part passed\n        if: Always()\n',
    ['c'],
  ],
  // The former App login dfx-agent-ci[bot] re-added anywhere.
  [
    'A09 gate condition with the former App login',
    'ci-after-review-1.yml',
    "github.event.comment.user.login == 'dfx-agent[bot]'",
    "(github.event.comment.user.login == 'dfx-agent[bot]' || github.event.comment.user.login == 'dfx-agent-ci[bot]')",
    ['j', 'k'],
  ],
  [
    'A10 guard condition with the former App login',
    'a38-guard.yml',
    "github.event.comment.user.login == 'dfx-agent[bot]'",
    "(github.event.comment.user.login == 'dfx-agent[bot]' || github.event.comment.user.login == 'dfx-agent-ci[bot]')",
    ['j', 'k'],
  ],
  [
    'A11 comment filter with the former App login',
    'ci-after-review-1.yml',
    '.user.login == "dfx-agent[bot]"',
    '(.user.login == "dfx-agent[bot]" or .user.login == "dfx-agent-ci[bot]")',
    ['l'],
  ],
  [
    'A12 permission block with the former App login',
    'ci-after-review-1.yml',
    "                'dfx-agent[bot]')",
    "                'dfx-agent[bot]' | 'dfx-agent-ci[bot]')",
    ['l'],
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
  // Review 2: a cancelled dispatched run starts no guard run; cancelled() is no allowed later-step form.
  [
    'D01 guard on a cancelled dispatched PR CI run',
    'a38-guard.yml',
    " && github.event.workflow_run.conclusion != 'cancelled'",
    '',
    ['j', 'k'],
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
    'V05 Unit tests job env PATH',
    'pr.yml',
    '    name: Unit tests\n',
    '    name: Unit tests\n    env:\n      PATH: /tmp\n',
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
    'V08 Build widget job env BASH_FUNC',
    'pr.yml',
    '    name: Build widget\n',
    "    name: Build widget\n    env:\n      BASH_FUNC_exit%%: '() { :; }'\n",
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
    'W03 a docker action in the Build widget job',
    'pr.yml',
    '      - name: Build widget\n        run: npm run widget:dev',
    '      - name: Image\n        uses: docker://alpine:3\n      - name: Build widget\n        run: npm run widget:dev',
    ['b'],
  ],
  ['W04 checkout at another ref', 'pr.yml', 'uses: actions/checkout@v4', 'uses: actions/checkout@main', ['b']],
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
    'post Review 1 for the new head."\n              exit 1\n',
    'post Review 1 for the new head."\n              [ -z "${CI:-}" ] && exit 1\n',
    ['c'],
  ],
  [
    'Y04 summary first step exits 0',
    'pr.yml',
    `${STALE_YAML}      - name: Every part passed`,
    `${STALE_YAML.replace(/ {10}exit 1\n\n$/, '          exit 0\n\n')}      - name: Every part passed`,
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
    'Y06 summary job on another runner',
    'pr.yml',
    '    runs-on: ubuntu-latest\n    timeout-minutes: 1\n',
    '    runs-on: [self-hosted, linux]\n    timeout-minutes: 1\n',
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
    'Q02 summary condition " ${{ ... }}"',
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
    'Q04 gate condition as a block scalar',
    'ci-after-review-1.yml',
    `    if: ${GATE_IF}\n`,
    `    if: |\n      \${{ ${GATE_IF} }}\n`,
    ['q'],
  ],
  [
    'Q05 guard condition "${{ ... }} "',
    'a38-guard.yml',
    `    if: ${GUARD_IF}\n`,
    `    if: "\${{ ${GUARD_IF} }} "\n`,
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
    'Q07 a38 pr event condition as a block scalar',
    'a38-pr-event.yml',
    `    if: ${RELEASE_PR}\n`,
    `    if: |\n      \${{ ${RELEASE_PR} }}\n`,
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
  [
    'K02 summary job without Build widget in needs',
    'pr.yml',
    '    needs: [test, build-app, build-widget, release-gate]',
    '    needs: [test, build-app, release-gate]',
    ['c'],
  ],
  [
    'K03 summary job needs lint too',
    'pr.yml',
    '    needs: [test, build-app, build-widget, release-gate]',
    '    needs: [lint, test, build-app, build-widget, release-gate]',
    ['c'],
  ],
  [
    'K04 summary job without the release gate tests in needs',
    'pr.yml',
    '    needs: [test, build-app, build-widget, release-gate]',
    '    needs: [test, build-app, build-widget]',
    ['c'],
  ],
  // The gate starts workflows only through its one pinned dispatch.
  [
    'G02 gate with curl to the dispatches API',
    'ci-after-review-1.yml',
    "          light_workflows='pr.yml'\n",
    "          light_workflows='pr.yml'\n          curl -s -X POST https://api.github.com/repos/o/r/actions/workflows/pr.yml/dispatches\n",
    ['l'],
  ],
  [
    'G03 gate with gh api -X POST',
    'ci-after-review-1.yml',
    "          light_workflows='pr.yml'\n",
    "          light_workflows='pr.yml'\n          gh api -X POST repos/o/r/actions/workflows/codeql.yml/dispatches -f ref=develop\n",
    ['l'],
  ],
  [
    'G04 gate with gh api --method POST',
    'ci-after-review-1.yml',
    "          light_workflows='pr.yml'\n",
    "          light_workflows='pr.yml'\n          gh api --method POST repos/o/r/actions/runs/1/rerun\n",
    ['l'],
  ],
  [
    'G05 gate with gh run rerun',
    'ci-after-review-1.yml',
    "          light_workflows='pr.yml'\n",
    "          light_workflows='pr.yml'\n          gh run rerun 1\n",
    ['l'],
  ],
  [
    'G06 gate assigns light_workflows twice',
    'ci-after-review-1.yml',
    "          light_workflows='pr.yml'\n",
    "          light_workflows='pr.yml'\n          light_workflows='pr.yml codeql.yml'\n",
    ['l'],
  ],
  // The gate script is pinned exactly: each bypass of the former partial checks fails.
  [
    'G07 gate appends to light_workflows',
    'ci-after-review-1.yml',
    "          light_workflows='pr.yml'\n",
    "          light_workflows='pr.yml'\n          light_workflows+=' codeql.yml'\n",
    ['l'],
  ],
  [
    'G08 gate reads light_workflows',
    'ci-after-review-1.yml',
    "          light_workflows='pr.yml'\n",
    "          light_workflows='pr.yml'\n          read -r light_workflows <<< 'pr.yml codeql.yml'\n",
    ['l'],
  ],
  [
    'G09 gate posts a rerun through gh api -f',
    'ci-after-review-1.yml',
    "          light_workflows='pr.yml'\n",
    "          light_workflows='pr.yml'\n          gh api repos/o/r/actions/runs/1/rerun -f enable_debug_logging=false\n",
    ['l'],
  ],
  [
    'G10 gate with gh api -XPOST',
    'ci-after-review-1.yml',
    "          light_workflows='pr.yml'\n",
    "          light_workflows='pr.yml'\n          gh api -XPOST repos/o/r/actions/workflows/codeql.yml/dispatches -f ref=develop\n",
    ['l'],
  ],
  [
    'G11 gate with gh workflow "run"',
    'ci-after-review-1.yml',
    "          light_workflows='pr.yml'\n",
    '          light_workflows=\'pr.yml\'\n          gh workflow "run" codeql.yml --ref develop\n',
    ['l'],
  ],
  [
    'G12 gate overrides reviews',
    'ci-after-review-1.yml',
    '          if [ -z "$reviews" ]; then\n',
    '          reviews=\'1 dfx-agent[bot] Bot\'\n          if [ -z "$reviews" ]; then\n',
    ['l'],
  ],
  [
    'G13 gate overrides draft',
    'ci-after-review-1.yml',
    '          head_sha=$(jq -r \'.head.sha\' <<< "$pull")\n',
    '          head_sha=$(jq -r \'.head.sha\' <<< "$pull")\n          draft=false\n',
    ['l'],
  ],
  [
    'G14 gate overrides state',
    'ci-after-review-1.yml',
    '          head_sha=$(jq -r \'.head.sha\' <<< "$pull")\n',
    '          head_sha=$(jq -r \'.head.sha\' <<< "$pull")\n          state=open\n',
    ['l'],
  ],
  [
    'G15 gate overrides head_repo',
    'ci-after-review-1.yml',
    '          base_ref=$(jq -r \'.base.ref\' <<< "$pull")\n',
    '          base_ref=$(jq -r \'.base.ref\' <<< "$pull")\n          head_repo="$REPO"\n',
    ['l'],
  ],
  [
    'G16 gate overrides base_ref',
    'ci-after-review-1.yml',
    '          base_ref=$(jq -r \'.base.ref\' <<< "$pull")\n',
    '          base_ref=$(jq -r \'.base.ref\' <<< "$pull")\n          base_ref=develop\n',
    ['l'],
  ],
  [
    'G17 gate overrides head_sha',
    'ci-after-review-1.yml',
    '          export HEAD_SHA="$head_sha"\n',
    '          head_sha=0000000000000000000000000000000000000000\n          export HEAD_SHA="$head_sha"\n',
    ['l'],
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
    'U10 gate header without the compact-JSON qualification',
    'ci-after-review-1.yml',
    ' whose JSON is compact (`"defects":0`); for a spaced form the job is skipped and a person runs the gate by hand.',
    '.',
    ['l'],
  ],
  [
    'H14 closing a pull request into main cancels the runs of its head branch (light)',
    'light-cancel-pr-ci.yml',
    " && github.base_ref == 'develop'",
    '',
    ['d'],
  ],
  [
    'H15 closing a pull request into staging cancels the runs of its head branch (heavy)',
    'heavy-cancel-codeql.yml',
    " && github.base_ref == 'develop'",
    '',
    ['d'],
  ],
  [
    'H13 closing a fork pull request cancels the branch of the same name',
    'heavy-cancel-visual-update.yml',
    'github.event.pull_request.head.repo.full_name == github.repository && ',
    '',
    ['d'],
  ],
  // The gate keeps no workflow-level concurrency group: a skipped run of another comment would enter it.
  [
    'G01 gate with a workflow concurrency group',
    'ci-after-review-1.yml',
    'permissions: {}\n\njobs:',
    'permissions: {}\n\nconcurrency:\n  group: gate\n  cancel-in-progress: true\n\njobs:',
    ['l'],
  ],
  [
    'M43 canceller also on develop',
    'light-cancel-pr-ci.yml',
    'branches-ignore: [develop, staging, main]',
    'branches-ignore: [staging, main]',
    ['d'],
  ],
  [
    'M43b heavy canceller also on develop',
    'heavy-cancel-full-stack-e2e.yml',
    'branches-ignore: [develop, staging, main]',
    'branches-ignore: [staging, main]',
    ['d'],
  ],
  [
    'M44 CodeQL on pull requests',
    'codeql.yml',
    'on:\n  workflow_dispatch:',
    'on:\n  pull_request:\n  workflow_dispatch:',
    ['a', 'j', 'k'],
  ],
  // D1: no new trigger for a draft that gets `ci` after Review 1.
  [
    'M46 gate on labeled',
    'ci-after-review-1.yml',
    'on:\n  issue_comment:',
    'on:\n  pull_request:\n    types: [labeled]\n  issue_comment:',
    ['j', 'l'],
  ],
  [
    'M47 gate on a schedule',
    'ci-after-review-1.yml',
    '  workflow_dispatch:\n    inputs:\n      pr:',
    "  schedule:\n    - cron: '*/10 * * * *'\n  workflow_dispatch:\n    inputs:\n      pr:",
    ['e', 'l'],
  ],
  ['M48 gate on edited comments', 'ci-after-review-1.yml', 'types: [created]', 'types: [created, edited]', ['l']],
  // D2 (as in the other repositories of the rule): the inputs come from the workflow file at the head.
  [
    "M49 always today's inputs, no file read",
    'ci-after-review-1.yml',
    '--ref "$head_ref" "${args[@]}"',
    '--ref "$head_ref" -f pr="$PR" -f head="$head_sha" -f base="$base_ref"',
    ['l'],
  ],
  [
    'M50 the old input pr_number mapped again',
    'ci-after-review-1.yml',
    'pr) value="$PR" ;;',
    'pr | pr_number) value="$PR" ;;',
    ['l'],
  ],
  [
    'M51 the old input base_ref mapped again',
    'ci-after-review-1.yml',
    'base) value="$base_ref" ;;',
    'base | base_ref) value="$base_ref" ;;',
    ['l'],
  ],
  [
    'M52 a missing file fails the gate',
    'ci-after-review-1.yml',
    `if grep -q 'HTTP 404' <<< "$file"; then`,
    'if false; then',
    ['l'],
  ],
  [
    'M53 an API failure passes',
    'ci-after-review-1.yml',
    'echo "::error::Could not read ${workflow} at ${head_sha}: ${file}"\n              exit 1',
    'echo "::error::Could not read ${workflow} at ${head_sha}: ${file}"\n              continue',
    ['l'],
  ],
  [
    'M54 a dispatch failure passes',
    'ci-after-review-1.yml',
    'echo "::error::Could not start ${workflow} on ${head_ref}: ${err}"\n              exit 1',
    'echo "::error::Could not start ${workflow} on ${head_ref}: ${err}"\n              true',
    ['l'],
  ],
  [
    'M55 no workflow_dispatch fails instead of a skip',
    'ci-after-review-1.yml',
    'has no workflow_dispatch; not started. Take develop into the branch once, then post Review 1 for the new head."\n              continue',
    'has no workflow_dispatch; not started. Take develop into the branch once, then post Review 1 for the new head."\n              exit 1',
    ['l'],
  ],
  [
    'M56 a required unknown input is dispatched anyway',
    'ci-after-review-1.yml',
    'if [ -n "$missing" ]; then',
    'if false; then',
    ['l'],
  ],
  [
    'M57 an old file is started without the head check',
    'ci-after-review-1.yml',
    `if ! grep -q '^head ' <<< "$inputs"; then`,
    'if false; then',
    ['l'],
  ],
  [
    'M69 an old file is started after its notice',
    'ci-after-review-1.yml',
    'then post Review 1 for the new head."\n              continue\n            fi\n            args=()',
    'then post Review 1 for the new head."\n            fi\n            args=()',
    ['l'],
  ],
  [
    'M58 the list form of on is not read',
    'ci-after-review-1.yml',
    ' elif type == "array" then index("workflow_dispatch") != null',
    '',
    ['l'],
  ],
  [
    'M59 dispatched twice',
    'ci-after-review-1.yml',
    '            echo "Started ${workflow} on ${head_ref} for ${head_sha}',
    '            gh workflow run "$workflow" --repo "$REPO" --ref "$head_ref"\n            echo "Started ${workflow} on ${head_ref} for ${head_sha}',
    ['l'],
  ],
  // The complete trigger set of every workflow.
  [
    'M60 CodeQL on push of every branch',
    'codeql.yml',
    'on:\n  workflow_dispatch:',
    "on:\n  push:\n    branches: ['**']\n  workflow_dispatch:",
    ['a', 't'],
  ],
  [
    'M61 auto release on push of every branch',
    'auto-release-pr.yaml',
    'branches: [develop, staging]',
    "branches: ['**']",
    ['t'],
  ],
  ['M62 deploy DEV on push of every branch', 'dev.yml', 'branches: [develop]', "branches: ['**']", ['t']],
  ['M63 guard on status', 'a38-guard.yml', '  issue_comment:\n', '  status:\n  issue_comment:\n', ['t']],
  [
    'M64 a38 pr event on check_suite',
    'a38-pr-event.yml',
    'on:\n',
    'on:\n  check_suite:\n    types: [completed]\n',
    ['t'],
  ],
  [
    'M65 PR CI on check_run',
    'pr.yml',
    '  push:\n    branches: [develop, staging, main]',
    '  check_run:\n  push:\n    branches: [develop, staging, main]',
    ['f', 't'],
  ],
  [
    'M66 PR CI on merge_group',
    'pr.yml',
    '  push:\n    branches: [develop, staging, main]',
    '  merge_group:\n  push:\n    branches: [develop, staging, main]',
    ['f', 't'],
  ],
  [
    'M67 guard on workflow_run of another workflow',
    'a38-guard.yml',
    '      - PR CI\n',
    '      - PR CI\n      - Visual regression\n',
    ['t'],
  ],
  [
    'M68 gate without the defects text',
    'ci-after-review-1.yml',
    ` && contains(github.event.comment.body, '"defects":0')`,
    '',
    ['j'],
  ],
  // Hardening of the gate (Review 1 pass 3).
  [
    'X13 gate workflow grants permissions',
    'ci-after-review-1.yml',
    'permissions: {}\n',
    'permissions:\n  contents: read\n',
    ['l'],
  ],
  [
    'X14a gate job may write contents',
    'ci-after-review-1.yml',
    '      contents: read\n      issues: read',
    '      contents: write\n      issues: read',
    ['l'],
  ],
  [
    'X14b gate job gets pull-requests: write',
    'ci-after-review-1.yml',
    '      pull-requests: read\n',
    '      pull-requests: write\n',
    ['l'],
  ],
  [
    'X14c gate job gets an extra permission',
    'ci-after-review-1.yml',
    '      actions: write\n',
    '      actions: write\n      statuses: write\n',
    ['l'],
  ],
  ['X14d gate job without actions: write', 'ci-after-review-1.yml', '      actions: write\n', '', ['l']],
  [
    'X16a expression in the gate script',
    'ci-after-review-1.yml',
    `          light_workflows='pr.yml'\n`,
    `          light_workflows='pr.yml'\n          echo "\${{ github.event.comment.body }}"\n`,
    ['l'],
  ],
  [
    'X16b head branch interpolated into the gate script',
    'ci-after-review-1.yml',
    '--ref "$head_ref" "${args[@]}"',
    '--ref "${{ github.head_ref }}" "${args[@]}"',
    ['l'],
  ],
  // D3: a stale dispatch fails closed in the first step of every light job.
  [
    'F01 lint without the stale step',
    'pr.yml',
    `${STALE_YAML}      - name: Checkout\n        uses: actions/checkout@v4\n\n      - name: Use Node.js`,
    '      - name: Checkout\n        uses: actions/checkout@v4\n\n      - name: Use Node.js',
    ['c'],
  ],
  [
    'F02 summary without the stale step',
    'pr.yml',
    `${STALE_YAML}      - name: Every part passed`,
    '      - name: Every part passed',
    ['c'],
  ],
  [
    'F03 the stale step passes',
    'pr.yml',
    '          exit 1\n\n      - name: Every part passed',
    '          exit 0\n\n      - name: Every part passed',
    ['c'],
  ],
  [
    'F04 the stale step only on push',
    'pr.yml',
    `${STALE_YAML}      - name: Every part passed`,
    `${STALE_YAML.replace("event_name == 'workflow_dispatch'", "event_name == 'push'")}      - name: Every part passed`,
    ['c'],
  ],
  [
    'F05 the stale step after the checkout',
    'pr.yml',
    `${STALE_YAML}      - name: Checkout\n        uses: actions/checkout@v4\n\n      - name: Use Node.js`,
    `      - name: Checkout\n        uses: actions/checkout@v4\n\n${STALE_YAML}      - name: Use Node.js`,
    ['c'],
  ],
  // D2: CONTRIBUTOR (private membership) and the poster's permission.
  [
    'P01 gate condition without CONTRIBUTOR',
    'ci-after-review-1.yml',
    " || github.event.comment.author_association == 'CONTRIBUTOR')",
    ')',
    ['j'],
  ],
  [
    'P02 guard condition without CONTRIBUTOR',
    'a38-guard.yml',
    " || github.event.comment.author_association == 'CONTRIBUTOR')",
    ')',
    ['j'],
  ],
  [
    'P03 comment filter without CONTRIBUTOR',
    'ci-after-review-1.yml',
    ' or .author_association == "CONTRIBUTOR")',
    ')',
    ['l'],
  ],
  // A bot carries an association too (CONTRIBUTOR once one of its commits is on the default branch, or MEMBER): the
  // association counts only for a poster that is no bot.
  [
    'T01 gate condition without the user type check',
    'ci-after-review-1.yml',
    "(github.event.comment.user.type != 'Bot' && (github.event.comment.author_association == 'OWNER'",
    "((github.event.comment.author_association == 'OWNER'",
    ['j', 'k'],
  ],
  [
    'T02 guard condition without the user type check',
    'a38-guard.yml',
    "(github.event.comment.user.type != 'Bot' && (github.event.comment.author_association == 'OWNER'",
    "((github.event.comment.author_association == 'OWNER'",
    ['j', 'k'],
  ],
  [
    'T03 comment filter without the user type check',
    'ci-after-review-1.yml',
    '(.user.type != "Bot" and (.author_association == "OWNER"',
    '((.author_association == "OWNER"',
    ['l'],
  ],
  // The platform's GitHub Apps, and no other bot.
  [
    'A01 gate accepts any bot',
    'ci-after-review-1.yml',
    "(github.event.comment.user.type == 'Bot' && github.event.comment.user.login == 'dfx-agent[bot]')",
    "(github.event.comment.user.type == 'Bot')",
    ['j', 'k'],
  ],
  [
    'A02 gate accepts the App login without the user type',
    'ci-after-review-1.yml',
    "(github.event.comment.user.type == 'Bot' && github.event.comment.user.login == 'dfx-agent[bot]')",
    "(github.event.comment.user.login == 'dfx-agent[bot]')",
    ['j', 'k'],
  ],
  [
    'A03 guard accepts any bot',
    'a38-guard.yml',
    "(github.event.comment.user.type == 'Bot' && github.event.comment.user.login == 'dfx-agent[bot]')",
    "(github.event.comment.user.type == 'Bot')",
    ['j', 'k'],
  ],
  [
    'A04 gate without the platform Apps',
    'ci-after-review-1.yml',
    " || (github.event.comment.user.type == 'Bot' && github.event.comment.user.login == 'dfx-agent[bot]')",
    '',
    ['j'],
  ],
  [
    'A05 comment filter accepts any bot',
    'ci-after-review-1.yml',
    ' or (.user.type == "Bot" and .user.login == "dfx-agent[bot]")',
    ' or (.user.type == "Bot")',
    ['l'],
  ],
  [
    'A06 permission block trusts any bot',
    'ci-after-review-1.yml',
    "                'dfx-agent[bot]')",
    '                *)',
    ['l'],
  ],
  [
    'A07 permission block trusts the App login without the user type',
    'ci-after-review-1.yml',
    `if [ "$kind" = 'Bot' ]; then`,
    `if [ "$login" = 'dfx-agent[bot]' ] || [ "$kind" = 'Bot' ]; then`,
    ['l'],
  ],
  [
    'A08 another bot goes on to the permission check',
    'ci-after-review-1.yml',
    '                  ;;\n              esac\n              continue\n',
    '                  ;;\n              esac\n',
    ['l'],
  ],
  ['P04 no permission check', 'ci-after-review-1.yml', 'if [ -z "$trusted" ]; then', 'if false; then', ['l']],
  [
    'P05 read counts as write',
    'ci-after-review-1.yml',
    '              admin | maintain | write)',
    '              admin | maintain | write | read)',
    ['l'],
  ],
  [
    'P06 a failed permission read counts as write',
    'ci-after-review-1.yml',
    "--jq '.permission' 2> /dev/null) || permission=''",
    "--jq '.permission' 2> /dev/null) || permission='write'",
    ['l'],
  ],
  [
    'P07 decided on role_name (a custom role with write access is refused)',
    'ci-after-review-1.yml',
    "--jq '.permission' 2> /dev/null)",
    "--jq '.role_name' 2> /dev/null)",
    ['l'],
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
    'G01 release gate on a record comment of any pull request',
    'release-gate-main.yml',
    " && github.event.issue.title == 'Release: staging -> main'",
    '',
    ['j', 'z'],
  ],
  [
    'G02 release gate on any pull request into main',
    'release-gate-main.yml',
    " && github.base_ref == 'main' && github.head_ref == 'staging')",
    ')',
    ['j', 'k', 'z'],
  ],
  [
    'G03 release gate on pull requests into every branch',
    'release-gate-main.yml',
    '    branches: [main]\n    types: [opened, synchronize, reopened, edited]',
    '    types: [opened, synchronize, reopened, edited]',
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
    'github.run_id) }}\n      cancel-in-progress: false',
    'github.run_id) }}\n      cancel-in-progress: true',
    ['g', 'z'],
  ],
  [
    'G06 release gate without a heavy suite',
    'release-gate-main.yml',
    "heavy='full-stack-e2e.yml visual.yml ",
    "heavy='full-stack-e2e.yml ",
    ['l', 'z'],
  ],
  [
    'G07 release gate not started again by a heavy suite',
    'release-gate-main.yml',
    ', Handbook Build Check]',
    ']',
    ['l', 't', 'z'],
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
    '  workflow_dispatch:\n    inputs:',
    '  check_suite:\n    types: [completed]\n  workflow_dispatch:\n    inputs:',
    ['t', 'z'],
  ],
  [
    'G11 release gate on any comment of the release pull request',
    'release-gate-main.yml',
    " && (contains(github.event.comment.body, 'A38-RELEASE-RECORD:v1') || contains(github.event.changes.body.from, 'A38-RELEASE-RECORD:v1'))",
    '',
    ['j', 'z'],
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
    '    name: Release Gate / Visual regression',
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
    '    name: Find the release pull request',
    '    name: A38 find the release pull request',
    ['l', 'z'],
  ],
  [
    'G22 release gate with a right on runs (a self-cancel)',
    'release-gate-main.yml',
    '    permissions:\n      contents: read\n      issues: read',
    '    permissions:\n      actions: write\n      contents: read\n      issues: read',
    ['l', 'z'],
  ],
  [
    'G24 release gate starts the heavy suite it names in its hint',
    'release-gate-main.yml',
    'start="gh workflow run ${file} --ref staging"\n',
    'start="gh workflow run ${file} --ref staging"\n            gh workflow run "$file" --ref staging\n',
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
    'G27 release gate takes longer than 9 minutes on a pull request or a comment',
    'release-gate-main.yml',
    '    timeout-minutes: 7\n',
    '    timeout-minutes: 8\n',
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
    'G14 release gate judges a dispatch from any ref',
    'release-gate-main.yml',
    " && github.ref == format('refs/heads/{0}', github.event.repository.default_branch)",
    '',
    ['j', 'z'],
  ],
  [
    'G15 release gate puts every run without a number into one group',
    'release-gate-main.yml',
    "format('release-gate-main-none-{0}', github.run_id)",
    "'release-gate-main-none'",
    ['g', 'z'],
  ],
  [
    'G16 release gate judges without a number',
    'release-gate-main.yml',
    "    if: needs.resolve.outputs.numbers != '' && needs.resolve.outputs.numbers != '[]'\n",
    '',
    ['j', 'k', 'z'],
  ],
  [
    'G17 release gate takes its recorders from elsewhere',
    'release-gate-main.yml',
    'RECORDERS: ${{ vars.A38_RELEASE_RECORDERS }}',
    'RECORDERS: ${{ github.event.inputs.recorders }}',
    ['l', 'z'],
  ],
  [
    'G18 release gate one group for every pull request',
    'release-gate-main.yml',
    "format('release-gate-main-pr-{0}', matrix.number)",
    "'release-gate-main-pr'",
    ['g', 'z'],
  ],
  [
    'G13 a heavy suite writes commit statuses',
    'visual.yml',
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
    ['a', 'e', 'j', 'k'],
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
const lightJob = (id) =>
  `  ${id}:\n    if: ${LIGHT_GATE}\n    runs-on: ubuntu-latest\n    timeout-minutes: 7\n    steps:\n${STALE_YAML}      - run: npm test\n`;
const lightGood = [
  'on:',
  '  pull_request:',
  '    branches: [staging, main]',
  '    types: [opened, synchronize, reopened]',
  '  push:',
  '    branches: [develop, staging, main]',
  '  workflow_dispatch:',
  '    inputs:',
  '      pr:',
  '        type: string',
  '      head:',
  '        required: true',
  '        type: string',
  '      base:',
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

test('(a) a heavy job on an automatic trigger fails; on workflow_dispatch it passes', () => {
  const heavy =
    'on:\n  push:\n    branches: [develop]\nconcurrency:\n  group: x-${{ github.ref }}\n  cancel-in-progress: true\njobs:\n  e2e:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx playwright test\n';
  assert.match(problems('e2e.yml', heavy).join('\n'), /\(a\) job e2e/);
  // By hand it passes (a); as a heavy suite outside the HEAVY list it still lacks its group and canceller (d).
  assert.deepEqual(
    rulesOf(problems('e2e.yml', heavy.replace('on:\n  push:\n    branches: [develop]', 'on:\n  workflow_dispatch:'))),
    ['d'],
  );
  assert.match(
    problems(
      'e2e.yml',
      heavy.replace('on:\n  push:\n    branches: [develop]', 'on: [workflow_dispatch, schedule]'),
    ).join('\n'),
    /\(a\) job e2e/,
  );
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
    light(lightGood.replace('      - run: npm test', '      - uses: docker/build-push-action@v6')).join('\n'),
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

test('(c) the light gate, and for the summary exactly !cancelled() && (gate), on every light job', () => {
  const withSummary = (condition) =>
    `${lightGood}${['test', 'build-app', 'build-widget', 'release-gate'].map(lightJob).join('')}  build:\n    needs: [test, build-app, build-widget, release-gate]\n    if: ${condition}\n    runs-on: ubuntu-latest\n    timeout-minutes: 1\n    steps:\n${STALE_YAML}      - run: echo\n`;
  assert.deepEqual(light(withSummary(`\${{ !cancelled() && (${LIGHT_GATE}) }}`)), []);
  assert.match(
    light(withSummary(`\${{ always() && (${LIGHT_GATE}) }}`)).join('\n'),
    /\(c\) summary job build must have exactly/,
  );
  assert.match(light(withSummary(LIGHT_GATE)).join('\n'), /\(c\) summary job build must have exactly/);
  assert.match(light(withSummary('${{ !cancelled() }}')).join('\n'), /\(c\) summary job build must have exactly/);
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

test('(f) a light workflow starts only on a release pull request, push of develop/staging/main and by hand', () => {
  // workflow_call passes (f); the trigger allowlist (t) of pr.yml has no workflow_call, so only (t) fails.
  assert.deepEqual(rulesOf(light(lightGood.replace('  push:\n', '  workflow_call:\n  push:\n'))), ['t']);
  assert.match(
    light(lightGood.replace(/  workflow_dispatch:\n(?: {4,}.*\n)*/, '')).join('\n'),
    /\(f\) light workflow lacks workflow_dispatch/,
  );
  assert.match(
    light(lightGood.replace('  push:\n    branches: [develop, staging, main]\n', '')).join('\n'),
    /\(f\) light workflow lacks push/,
  );
  for (const branches of [
    '[main]',
    '[develop]',
    '[develop, staging]',
    '[develop, staging, main, feature]',
    '[develop, develop, main]',
  ]) {
    assert.match(
      light(lightGood.replace('branches: [develop, staging, main]', `branches: ${branches}`)).join('\n'),
      /\(f\) push must list exactly the branches/,
      branches,
    );
  }
  assert.deepEqual(
    light(lightGood.replace('branches: [develop, staging, main]', 'branches: [main, develop, staging]')),
    [],
  );
  assert.match(
    light(
      lightGood.replace('branches: [develop, staging, main]', 'branches: [develop, staging, main]\n    tags: [v*]'),
    ).join('\n'),
    /\(f\) push has tags/,
  );
  assert.match(
    light(lightGood.replace('      base:\n        type: string\n', '')).join('\n'),
    /\(f\) workflow_dispatch must have exactly the inputs/,
  );
  assert.match(
    light(lightGood.replace('  pull_request:', '  pull_request_target:')).join('\n'),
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
      'ci-after-review-1.yml',
      readWorkflow('ci-after-review-1.yml').replace('cancel-in-progress: false', 'cancel-in-progress: true'),
    ).join('\n'),
    /\(g\) cancel-in-progress must stay false/,
  );
});

test('(h) control jobs run no build or test tool and only their pinned actions', () => {
  const signal = (step) =>
    `on:\n  pull_request:\n    branches: [staging, main]\n    types: [opened]\nconcurrency:\n  group: ${GROUP}\n  cancel-in-progress: true\njobs:\n  event:\n    if: ${RELEASE_PR}\n    runs-on: ubuntu-latest\n    timeout-minutes: 1\n    steps:\n${step}`;
  // The small signal has fewer pull_request types than the allowlist, is not the pinned file and lacks the
  // case-sensitive first step, so only (h), (t) and (z) fail on it.
  assert.deepEqual(rulesOf(problems('a38-pr-event.yml', signal('      - run: echo "pull request"\n'))), [
    'h',
    't',
    'z',
  ]);
  assert.match(
    problems('a38-pr-event.yml', signal('      - run: echo "pull request"\n')).join('\n'),
    /\(h\) the a38 pr event job does not start with "Stop unless this is a release pull request"/,
  );
  assert.match(
    problems('a38-pr-event.yml', signal('      - run: npm ci && npm test\n')).join('\n'),
    /\(h\) control job event runs a build or test tool/,
  );
  assert.match(
    problems('a38-pr-event.yml', signal('      - uses: actions/setup-node@v4\n')).join('\n'),
    /\(h\) control job event uses actions\/setup-node@v4/,
  );
  assert.match(
    problems(
      'ci-after-review-1.yml',
      readWorkflow('ci-after-review-1.yml').replace(
        "light_workflows='pr.yml'",
        "light_workflows='pr.yml'\n          npx something",
      ),
    ).join('\n'),
    /\(h\) control job dispatch runs a build or test tool/,
  );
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
    problems('dev.yml', deploy('    uses: ./.github/workflows/full-stack-e2e.yml\n')).join('\n'),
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
const RELEASE_RECORD = '<!-- A38-RELEASE-RECORD:v1 {"kind":"release-review","head":"' + SHA + '","result":"pass"} -->';
const releaseComment = ({ title = 'Release: staging -> main', body = RELEASE_RECORD, ...rest } = {}) => {
  const context = commentContext({ body, association: 'MEMBER', ...rest });
  context.github.event.issue.title = title;
  return context;
};
const releaseGateRuns = (context) => jobRuns(RELEASE_GATE_IF, context);

test('release gate: its job runs for the release pull request into main, a record comment on it, a heavy run on staging and by hand', () => {
  for (const action of ['opened', 'synchronize', 'reopened', 'edited']) {
    assert.equal(
      releaseGateRuns(
        prContext('pull_request', { action, base: 'main', head: 'staging', draft: false, labels: [], fork: false }),
      ),
      true,
      action,
    );
  }
  for (const association of ['OWNER', 'MEMBER', 'COLLABORATOR', 'CONTRIBUTOR']) {
    assert.equal(releaseGateRuns(releaseComment({ association })), true, association);
  }
  assert.equal(releaseGateRuns(releaseComment({ association: 'NONE', type: 'Bot', login: 'dfx-agent[bot]' })), true);
  for (const name of [
    'Full-stack E2E',
    'Visual regression',
    'CodeQL Advanced',
    'PR Review Bot',
    'Handbook Build Check',
  ]) {
    assert.equal(
      releaseGateRuns(workflowRunContext({ name, event: 'workflow_dispatch', headBranch: 'staging' })),
      true,
    );
  }
  // A dispatch from the default branch, and the sweep.
  const event = (name, ref) => {
    const context = prContext(name, { base: '', head: '', draft: false, labels: [], fork: false });
    context.github.ref = ref;
    context.github.event.repository = { default_branch: 'develop' };
    return context;
  };
  assert.equal(releaseGateRuns(event('workflow_dispatch', 'refs/heads/develop')), true);
  assert.equal(releaseGateRuns(event('schedule', 'refs/heads/develop')), true);
  // A comment whose marker an edit removed is judged again.
  const editedOut = releaseComment({ body: 'The release review passed.' });
  editedOut.github.event.action = 'edited';
  editedOut.github.event.changes = { body: { from: RELEASE_RECORD } };
  assert.equal(releaseGateRuns(editedOut), true);
});

test('release gate: a same-repository branch Staging into main runs its jobs (case-insensitive condition), so evaluate must fail it', () => {
  // GitHub compares strings case-insensitively: the job condition lets a branch `Staging` (or `STAGING`) into main run
  // resolve and evaluate. evaluate compares the head branch case-sensitively and fails that pull_request run
  // (release-gate.test.mjs); the gate script must keep that comparison.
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
    /if \[ "\$EVENT" = 'pull_request' \]; then\n\s+echo "::error::#\$\{NUMBER\}: a pull request into main/.test(script),
    'evaluate fails the pull_request run of a pull request into main that is no release pull request',
  );
});

test('release gate: a dispatch on another ref than the default branch judges nothing, nor does evaluate run without numbers', () => {
  for (const ref of ['refs/heads/staging', 'refs/heads/feature', 'refs/heads/main', 'refs/tags/v1']) {
    const context = prContext('workflow_dispatch', { base: '', head: '', draft: false, labels: [], fork: false });
    context.github.ref = ref;
    context.github.event.repository = { default_branch: 'develop' };
    assert.equal(releaseGateRuns(context), false, ref);
  }
  const evaluate = (numbers) =>
    jobRuns(RELEASE_GATE_EVALUATE_IF, { github: {}, needs: { resolve: { outputs: { numbers } } } });
  assert.equal(evaluate('[1863]'), true);
  assert.equal(evaluate('[]'), false);
  assert.equal(evaluate(''), false);
  assert.equal(jobRuns(RELEASE_GATE_EVALUATE_IF, { github: {} }), false);
  // A run without a number gets a group of its own; with one, the group of that number.
  const group = (number, runId) => interpolate(RELEASE_GATE_GROUP, { matrix: { number }, github: { run_id: runId } });
  assert.equal(group(1863, 5), 'release-gate-main-pr-1863');
  assert.equal(group(1863, 6), 'release-gate-main-pr-1863');
  assert.notEqual(group(undefined, 5), group(undefined, 6));
  assert.notEqual(group(undefined, 5), group(1863, 5));
});

test('release gate: every other event skips its job (no runner)', () => {
  const pr = (shape) =>
    prContext('pull_request', { action: 'opened', draft: false, labels: [], fork: false, ...shape });
  assert.equal(releaseGateRuns(pr({ base: 'main', head: 'feature' })), false);
  assert.equal(releaseGateRuns(pr({ base: 'main', head: 'develop' })), false);
  assert.equal(releaseGateRuns(pr({ base: 'main', head: 'staging', fork: true })), false);
  assert.equal(releaseGateRuns(pr({ base: 'staging', head: 'develop' })), false);
  assert.equal(releaseGateRuns(pr({ base: 'develop', head: 'staging' })), false);
  // A record on a pull request with another title, a comment without the marker, a poster without association, any
  // other bot and a user named like the App start nothing.
  assert.equal(releaseGateRuns(releaseComment({ title: 'Fix the login' })), false);
  assert.equal(releaseGateRuns(releaseComment({ title: 'Release: develop -> staging' })), false);
  assert.equal(releaseGateRuns(releaseComment({ body: 'The release review passed.' })), false);
  assert.equal(releaseGateRuns(releaseComment({ body: '<!-- A38-RELEASE-RECORD:v2 {} -->' })), false);
  assert.equal(releaseGateRuns(releaseComment({ association: 'NONE' })), false);
  assert.equal(releaseGateRuns(releaseComment({ association: 'FIRST_TIME_CONTRIBUTOR' })), false);
  for (const login of [...OTHER_BOTS, ...FORMER_BOTS]) {
    assert.equal(releaseGateRuns(releaseComment({ association: 'CONTRIBUTOR', type: 'Bot', login })), false, login);
  }
  assert.equal(releaseGateRuns(releaseComment({ association: 'NONE', type: 'User', login: 'dfx-agent[bot]' })), false);
  assert.equal(releaseGateRuns(releaseComment({ onPullRequest: false })), false);
  // A heavy run on another branch, from a fork, or not started by hand.
  const run = (shape) => workflowRunContext({ name: 'Visual regression', event: 'workflow_dispatch', ...shape });
  assert.equal(releaseGateRuns(run({ headBranch: 'feature' })), false);
  assert.equal(releaseGateRuns(run({ headBranch: 'develop' })), false);
  assert.equal(releaseGateRuns(run({ headBranch: 'main' })), false);
  assert.equal(releaseGateRuns(run({ headBranch: 'staging', fork: true })), false);
  assert.equal(
    releaseGateRuns(workflowRunContext({ name: 'Visual regression', event: 'push', headBranch: 'staging' })),
    false,
  );
});

test('release gate: it requires every heavy suite but the listed ones, and is the only writer of its status', () => {
  const required = releaseGateHeavy();
  assert.ok(required.length >= 5, 'the release gate requires the heavy suites');
  for (const file of Object.keys(RELEASE_GATE_NOT_REQUIRED)) assert.ok(file in HEAVY, `${file} is a heavy suite`);
  const gate = parse(readWorkflow(RELEASE_GATE.file));
  assert.deepEqual(scriptHeavy(gate.jobs.evaluate.steps[0].run).sort(), [...required].sort());
  const files = workflowFiles();
  const writers = files.filter((file) => {
    const workflow = parse(readWorkflow(file));
    return (
      grantsStatuses(workflow?.permissions) ||
      Object.values(workflow?.jobs ?? {}).some((job) => grantsStatuses(job.permissions))
    );
  });
  assert.deepEqual(writers.sort(), [RELEASE_GATE.file, ...Object.keys(STATUS_WRITERS)].sort());
  for (const file of Object.keys(STATUS_WRITERS)) assert.ok(file in PINNED_WORKFLOW_SHA256, `${file} is pinned`);
  // A job without permissions in a workflow without top-level permissions would get the repository's default token,
  // which can write commit statuses: every workflow sets its top-level permissions.
  const unset = files.filter((file) => !('permissions' in (parse(readWorkflow(file)) ?? {})));
  assert.deepEqual(unset, []);
  const contexts = releaseGateContexts().map((context) => context.toLowerCase());
  assert.equal(contexts.length, required.length + 3);
  assert.ok(contexts.includes('release gate / visual regression'));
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

test('release gate: a new heavy suite fails until the gate requires it', () => {
  const saved = HEAVY['new-suite.yml'];
  HEAVY['new-suite.yml'] = 'heavy:new-suite:${{ github.ref_name }}';
  try {
    const found = problems(RELEASE_GATE.file, readWorkflow(RELEASE_GATE.file));
    assert.ok(
      found.some((line) => /\(l\) the release gate must require exactly the heavy suites/.test(line)),
      found.join('\n'),
    );
  } finally {
    if (saved === undefined) delete HEAVY['new-suite.yml'];
  }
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
  // The release gate: resolve 2 and evaluate 7.
  const gate = chainMinutes(parse(readWorkflow(RELEASE_GATE.file)), 'pull_request');
  assert.deepEqual(gate, { resolve: 2, evaluate: 9 });
});

test('release gate: another workflow with statuses: write or a job named like its status fails (l)', () => {
  const body = (extra) =>
    `on:\n  workflow_dispatch:\npermissions:\n  contents: read\njobs:\n  x:\n${extra}    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n`;
  assert.doesNotMatch(problems('tool.yml', body('')).join('\n'), /\(l\)/);
  assert.match(
    problems('tool.yml', body('    permissions:\n      statuses: write\n')).join('\n'),
    /\(l\) only the release gate may write commit statuses/,
  );
  assert.match(
    problems('tool.yml', body('    permissions: write-all\n')).join('\n'),
    /\(l\) only the release gate may write commit statuses/,
  );
  assert.match(
    problems('tool.yml', body('    name: release gate\n')).join('\n'),
    /\(l\) job x carries the name release gate of a release gate status/,
  );
  assert.match(
    problems('tool.yml', body('    name: Release gate / CodeQL Advanced\n')).join('\n'),
    /\(l\) job x carries the name release gate \/ CodeQL Advanced of a release gate status/,
  );
  assert.match(
    problems('tool.yml', body('    name: release gate / Cloudflare security review\n')).join('\n'),
    /\(l\) job x carries the name release gate \/ Cloudflare security review of a release gate status/,
  );
  assert.doesNotMatch(problems('tool.yml', body('    name: Release gate tests\n')).join('\n'), /\(l\)/);
});
