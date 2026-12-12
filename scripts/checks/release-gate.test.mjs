// The release gate into main (.github/workflows/release-gate-main.yml; CONTRIBUTING.md, "Test and review protocol"):
// its script runs here in bash, with the real jq and a stub `gh` that answers from fixtures and records every request.
// The cases prove what passes and what fails closed; MUTATIONS removes each condition of the script in turn and checks
// that a case fails, so no condition can go without a test noticing. Its job condition, permissions, triggers and its
// place in the CI start rule are checked in ci-start-rule.test.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';

const root = new URL('../../', import.meta.url);
const GATE_YML = fs.readFileSync(new URL('.github/workflows/release-gate-main.yml', root), 'utf8');
export const gateScript = (text = GATE_YML) => parse(text).jobs.evaluate.steps[0].run;

const REPO = 'DFXswiss/app';
const PR = 1863;
const HEAD = 'c'.repeat(40);
const OLD = 'd'.repeat(40);
const CONTEXT = 'Release gate (main)';
export const HEAVY = ['full-stack-e2e.yml', 'visual.yml', 'codeql.yml', 'pr-review-bot.yml', 'handbook-check.yaml'];

// The stub: `gh api [-X POST] [-f k=v ...] [--paginate] <path>`. Every request goes to $GH_LOG; a GET answers the file
// of its path in $GH_FIXTURES (`<key>.fail` answers an error), and a path without a file answers 404.
const STUB_GH = `#!/usr/bin/env bash
[ "$1" = api ] || { echo "stub gh: only api ($*)" >&2; exit 2; }
shift
method=GET; target=''; fields=''
while [ $# -gt 0 ]; do
  case "$1" in
    -X) method=$2; shift ;;
    -f) fields="$fields|$2"; shift ;;
    --paginate) ;;
    *) target=$1 ;;
  esac
  shift
done
printf '%s\\t%s\\t%s\\n' "$method" "$target" "$fields" >> "$GH_LOG"
[ "$method" = POST ] && exit 0
key=$(printf '%s' "$target" | tr -c 'A-Za-z0-9' '_')
if [ -f "$GH_FIXTURES/$key.fail" ]; then echo 'gh: Server Error (HTTP 500)' >&2; exit 1; fi
if [ -f "$GH_FIXTURES/$key" ]; then cat "$GH_FIXTURES/$key"; exit 0; fi
echo "gh: Not Found (HTTP 404) $target" >&2
exit 1
`;
const keyOf = (target) => target.replace(/[^A-Za-z0-9]/g, '_');

export const record = (kind, result = 'pass', head = HEAD) =>
  `<!-- A38-RELEASE-RECORD:v1 {"kind":"${kind}","head":"${head}","result":"${result}"} -->`;
const comment = (login, body, type = 'User') => ({ user: { login, type }, body });
const run = (id, extra = {}) => ({
  id,
  head_sha: HEAD,
  event: 'workflow_dispatch',
  conclusion: 'success',
  head_repository: { full_name: REPO },
  ...extra,
});

// A world in which the gate passes; each case changes one part.
export function passingWorld() {
  return {
    list: [{ number: PR, head: { ref: 'staging', repo: { full_name: REPO } } }],
    pull: { state: 'open', base: { ref: 'main' }, head: { ref: 'staging', sha: HEAD, repo: { full_name: REPO } } },
    runs: Object.fromEntries(HEAVY.map((file, index) => [file, [run(100 + index)]])),
    jobs: { 100: [{ name: `Full-stack E2E (app ${HEAD})`, conclusion: 'success' }] },
    comments: [
      comment('alice', `The release review of ${HEAD} found no defect.\n${record('release-review')}`),
      comment('bob', `Cloudflare security review, complete.\n${record('cloudflare-security-review')}`),
      comment('carol', 'Looks fine to me.'),
    ],
    permissions: { alice: 'write', bob: 'admin', carol: 'read', dave: 'read', erin: 'maintain', ghost: 'none' },
    fail: [],
  };
}

// Runs the script in a world; returns the exit status, the statuses it set and the requests it made.
export function runGate(world, { pr = '', script = gateScript() } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-gate-'));
  const bin = path.join(dir, 'bin');
  const fixtures = path.join(dir, 'fixtures');
  fs.mkdirSync(bin);
  fs.mkdirSync(fixtures);
  fs.writeFileSync(path.join(bin, 'gh'), STUB_GH, { mode: 0o755 });
  const put = (target, value) => fs.writeFileSync(path.join(fixtures, keyOf(target)), JSON.stringify(value));
  put(`repos/${REPO}/pulls?state=open&base=main&per_page=100`, world.list);
  put(`repos/${REPO}/pulls/${PR}`, world.pull);
  const head = world.pull.head.sha;
  for (const file of HEAVY) {
    put(`repos/${REPO}/actions/workflows/${file}/runs?head_sha=${head}&event=workflow_dispatch&status=success&per_page=100`, {
      workflow_runs: world.runs[file] ?? [],
    });
  }
  for (const [id, jobs] of Object.entries(world.jobs)) put(`repos/${REPO}/actions/runs/${id}/jobs?per_page=100`, { jobs });
  put(`repos/${REPO}/issues/${PR}/comments?per_page=100`, world.comments);
  for (const [login, permission] of Object.entries(world.permissions)) {
    put(`repos/${REPO}/collaborators/${login}/permission`, { permission, role_name: permission });
  }
  for (const target of world.fail) fs.writeFileSync(path.join(fixtures, `${keyOf(target)}.fail`), '');
  const log = path.join(dir, 'log');
  fs.writeFileSync(log, '');
  const result = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: dir,
      GH_LOG: log,
      GH_FIXTURES: fixtures,
      REPO,
      PR: pr,
      RUN_URL: 'https://github.com/DFXswiss/app/actions/runs/1',
    },
  });
  const requests = fs
    .readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'));
  const statuses = requests
    .filter(([method]) => method === 'POST')
    .map(([, target, fields]) => {
      const values = Object.fromEntries(
        fields
          .split('|')
          .filter(Boolean)
          .map((field) => [field.slice(0, field.indexOf('=')), field.slice(field.indexOf('=') + 1)]),
      );
      return { sha: target.replace(/^repos\/[^/]+\/[^/]+\/statuses\//, ''), ...values };
    });
  fs.rmSync(dir, { recursive: true, force: true });
  return { status: result.status, statuses, requests, out: result.stdout + result.stderr };
}

const change = (edit) => {
  const world = passingWorld();
  edit(world);
  return world;
};
const withRun = (file, runs) => change((w) => (w.runs[file] = runs));
const withComments = (...comments) => change((w) => (w.comments = comments));
const passRecords = [comment('alice', record('release-review')), comment('bob', record('cloudflare-security-review'))];

// Each case: its world, the PR input, and what must happen: `final` the last status state on HEAD (or `none` when the
// script must set no status at all), `exit` the exit status, `missing` a text the failure's description names.
export const CASES = [
  { name: 'everything recorded on the head passes', world: passingWorld(), final: 'success' },
  { name: 'the PR input of the release pull request passes', world: passingWorld(), pr: String(PR), final: 'success' },
  ...HEAVY.map((file) => ({
    name: `no run of ${file} fails`,
    world: withRun(file, []),
    final: 'failure',
    missing: file,
  })),
  { name: 'a heavy run on another head fails', world: withRun('visual.yml', [run(1, { head_sha: OLD })]), final: 'failure' },
  { name: 'a failed heavy run fails', world: withRun('codeql.yml', [run(2, { conclusion: 'failure' })]), final: 'failure' },
  { name: 'a heavy run not started by hand fails', world: withRun('handbook-check.yaml', [run(3, { event: 'push' })]), final: 'failure' },
  {
    name: 'a heavy run of a fork fails',
    world: withRun('pr-review-bot.yml', [run(4, { head_repository: { full_name: 'someone/app' } })]),
    final: 'failure',
  },
  {
    name: 'a full-stack run of another app commit fails',
    world: change((w) => (w.jobs[100] = [{ name: `Full-stack E2E (app ${OLD})`, conclusion: 'success' }])),
    final: 'failure',
    missing: 'full-stack-e2e.yml',
  },
  {
    name: 'a full-stack run whose summary job failed fails',
    world: change((w) => (w.jobs[100] = [{ name: `Full-stack E2E (app ${HEAD})`, conclusion: 'failure' }])),
    final: 'failure',
  },
  {
    name: 'a second successful full-stack run of the head passes',
    world: change((w) => {
      w.runs['full-stack-e2e.yml'] = [run(100), run(200)];
      w.jobs[100] = [{ name: `Full-stack E2E (app ${OLD})`, conclusion: 'success' }];
      w.jobs[200] = [{ name: `Full-stack E2E (app ${HEAD})`, conclusion: 'success' }];
    }),
    final: 'success',
  },
  {
    name: 'no release review record fails',
    world: withComments(comment('bob', record('cloudflare-security-review'))),
    final: 'failure',
    missing: 'release-review',
  },
  {
    name: 'no Cloudflare security review record fails',
    world: withComments(comment('alice', record('release-review'))),
    final: 'failure',
    missing: 'cloudflare-security-review',
  },
  {
    name: 'both records in one comment pass',
    world: withComments(comment('erin', `${record('release-review')}\n${record('cloudflare-security-review')}`)),
    final: 'success',
  },
  {
    name: 'records for an older head fail',
    world: withComments(
      comment('alice', record('release-review', 'pass', OLD)),
      comment('bob', record('cloudflare-security-review', 'pass', OLD)),
    ),
    final: 'failure',
  },
  {
    name: 'a fail record beside a pass record fails',
    world: withComments(...passRecords, comment('erin', record('cloudflare-security-review', 'fail'))),
    final: 'failure',
    missing: 'cloudflare-security-review failed',
  },
  {
    name: 'a fail record of an account without write access changes nothing',
    world: withComments(...passRecords, comment('dave', record('release-review', 'fail'))),
    final: 'success',
  },
  {
    name: 'a record of an account with read access fails',
    world: withComments(comment('carol', record('release-review')), comment('bob', record('cloudflare-security-review'))),
    final: 'failure',
    missing: 'release-review',
  },
  {
    name: 'a record of an account with no access fails',
    world: withComments(comment('ghost', record('release-review')), comment('bob', record('cloudflare-security-review'))),
    final: 'failure',
  },
  {
    name: 'records of the platform App pass',
    world: withComments(
      comment('dfx-agent[bot]', record('release-review'), 'Bot'),
      comment('dfx-agent[bot]', record('cloudflare-security-review'), 'Bot'),
    ),
    final: 'success',
  },
  {
    name: 'a record of another bot fails',
    world: withComments(comment('renovate[bot]', record('release-review'), 'Bot'), passRecords[1]),
    final: 'failure',
  },
  {
    name: 'a record of a user named like the App fails',
    world: change((w) => {
      w.comments = [comment('dfx-agent[bot]', record('release-review'), 'User'), passRecords[1]];
      w.permissions['dfx-agent[bot]'] = 'none';
    }),
    final: 'failure',
  },
  {
    name: 'a record with another kind, result or head form fails',
    world: withComments(
      comment('alice', record('release review')),
      comment('alice', record('release-review', 'PASS')),
      comment('alice', record('release-review', 'pass', HEAD.toUpperCase())),
      comment('alice', '<!-- A38-RELEASE-RECORD:v1 {"kind":"release-review","head":"' + HEAD + '","result":"pass" -->'),
      passRecords[1],
    ),
    final: 'failure',
    missing: 'release-review',
  },
  { name: 'a release pull request without records fails', world: withComments(), final: 'failure' },
  {
    name: 'no open release pull request sets no status',
    world: change((w) => (w.list = [])),
    final: 'none',
  },
  {
    name: 'the list of open pull requests keeps only staging of this repository',
    world: change(
      (w) =>
        (w.list = [
          { number: 5, head: { ref: 'feature', repo: { full_name: REPO } } },
          { number: 6, head: { ref: 'staging', repo: { full_name: 'someone/app' } } },
        ]),
    ),
    final: 'none',
  },
  {
    name: 'a pull request from another branch gets no status',
    world: change((w) => (w.pull.head.ref = 'feature')),
    pr: String(PR),
    final: 'none',
  },
  {
    name: 'a pull request into another base gets no status',
    world: change((w) => (w.pull.base.ref = 'staging')),
    pr: String(PR),
    final: 'none',
  },
  {
    name: 'a closed pull request gets no status',
    world: change((w) => (w.pull.state = 'closed')),
    pr: String(PR),
    final: 'none',
  },
  {
    name: 'a pull request from a fork gets no status',
    world: change((w) => (w.pull.head.repo.full_name = 'someone/app')),
    pr: String(PR),
    final: 'none',
  },
  {
    name: 'a pull request number that is no number makes no request and fails',
    world: passingWorld(),
    pr: '0',
    final: 'none',
    exit: 1,
    requests: 0,
  },
  {
    name: 'an error while reading a heavy run leaves the status pending and fails',
    world: change((w) =>
      w.fail.push(`repos/${REPO}/actions/workflows/visual.yml/runs?head_sha=${HEAD}&event=workflow_dispatch&status=success&per_page=100`),
    ),
    final: 'pending',
    exit: 1,
  },
  {
    name: 'an error while reading a permission leaves the status pending and fails',
    world: change((w) => w.fail.push(`repos/${REPO}/collaborators/alice/permission`)),
    final: 'pending',
    exit: 1,
  },
  {
    name: 'an error while reading the comments leaves the status pending and fails',
    world: change((w) => w.fail.push(`repos/${REPO}/issues/${PR}/comments?per_page=100`)),
    final: 'pending',
    exit: 1,
  },
];

// Whether a case holds for a script, with the reason when it does not.
export function check(c, script) {
  const got = runGate(c.world, { pr: c.pr ?? '', script });
  const expectedExit = c.exit ?? 0;
  const problems = [];
  if (got.status !== expectedExit) problems.push(`exit ${got.status}, expected ${expectedExit}`);
  const onHead = got.statuses.filter((s) => s.sha === HEAD);
  if (got.statuses.some((s) => s.context !== CONTEXT)) problems.push('a status with another context');
  if (c.final === 'none') {
    if (got.statuses.length > 0) problems.push(`statuses were set: ${JSON.stringify(got.statuses)}`);
  } else {
    if (onHead[0]?.state !== 'pending') problems.push('the first status of the head is not pending');
    const last = onHead[onHead.length - 1];
    if (last?.state !== c.final) problems.push(`the last status is ${last?.state}, expected ${c.final}`);
    if (c.missing && !String(last?.description).includes(c.missing)) {
      problems.push(`the description "${last?.description}" does not name ${c.missing}`);
    }
    if (got.statuses.some((s) => s.sha !== HEAD)) problems.push('a status on another commit');
  }
  if (c.requests !== undefined && got.requests.length !== c.requests) {
    problems.push(`${got.requests.length} requests, expected ${c.requests}`);
  }
  return { ok: problems.length === 0, problems, got };
}

for (const c of CASES) {
  test(`release gate: ${c.name}`, () => {
    const { ok, problems, got } = check(c);
    assert.ok(ok, `${problems.join('; ')}\n${got.out}`);
  });
}

test('release gate: the success description and the failure description fit a commit status (140 characters)', () => {
  const failing = runGate(withComments());
  for (const status of failing.statuses) assert.ok(status.description.length <= 140, status.description);
  assert.ok(failing.statuses.at(-1).description.startsWith('Missing on this head: '));
});

test('release gate: it starts no workflow and checks out nothing', () => {
  const script = gateScript();
  assert.doesNotMatch(script, /gh\s+workflow\s+run|\/dispatches|gh\s+run\s+rerun|git\s+(clone|checkout|fetch)/);
  assert.equal(parse(GATE_YML).jobs.evaluate.steps.length, 1);
});

// Each mutation removes or widens one condition of the script; at least one case must fail on it.
export const MUTATIONS = [
  ...HEAVY.map((file) => [`the heavy suite ${file}`, `heavy='${HEAVY.join(' ')}'`, `heavy='${HEAVY.filter((f) => f !== file).join(' ')}'`]),
  ['the app commit of the full-stack run', `if [ "$file" = 'full-stack-e2e.yml' ]; then`, 'if false; then'],
  ['the head of a heavy run', 'select(.head_sha == $head and ', 'select('],
  ['the start by hand of a heavy run', '.event == "workflow_dispatch" and .conclusion', '.conclusion'],
  ['the success of a heavy run', ' and .conclusion == "success" and .head_repository', ' and .head_repository'],
  ['the repository of a heavy run', ' and .head_repository.full_name == $repo) | .id', ') | .id'],
  ['the success of the full-stack summary job', 'select(.name == $name and .conclusion == "success")', 'select(.name == $name)'],
  ['the release review', "kinds='release-review cloudflare-security-review'", "kinds='cloudflare-security-review'"],
  ['the Cloudflare security review', "kinds='release-review cloudflare-security-review'", "kinds='release-review'"],
  ['the fail records', 'if [ "$fails" != 0 ]; then', 'if false; then'],
  ['the head of a record', ' and $r.head == $head)', ')'],
  ['the write permission', 'write | maintain | admin)', 'write | maintain | admin | read | none)'],
  ['the allowlist of bots', `if [ "$login" = 'dfx-agent[bot]' ]; then`, 'if true; then'],
  ['the trust of a record', '.kind == $kind and (.login as $l | $trusted | any(.[]; . == $l))', '.kind == $kind'],
  ['the state of the pull request', `[ "$state" != 'open' ] || `, ''],
  ['the base of the pull request', `[ "$base_ref" != 'main' ] || `, ''],
  ['the head branch of the pull request', `[ "$head_ref" != 'staging' ] || `, ''],
  ['the head repository of the pull request', ` || [ "$head_repo" != "$REPO" ]`, ''],
  ['the list filter of the head branch', '.head.ref == "staging" and ', ''],
  ['the list filter of the head repository', ' and .head.repo.full_name == $repo', ''],
  ['the pull request number', 'if ! [[ "$number" =~ ^[1-9][0-9]*$ ]]; then', 'if false; then'],
  ['the pending status first', `post "$head" pending 'Evaluating the heavy suites and the release records of this head'\n`, ''],
  ['the outcome', 'if [ "${#missing[@]}" -eq 0 ]; then', 'if true; then'],
  ['the status context', "context='Release gate (main)'", "context='Release gate'"],
  ['the stop on errors', 'set -euo pipefail\n', 'set -uo pipefail\n'],
];

test('mutation proof: removing or widening any condition of the release gate makes a case fail', () => {
  const script = gateScript();
  const survived = [];
  for (const [name, from, to] of MUTATIONS) {
    assert.equal(script.split(from).length, 2, `the mutation "${name}" finds its text exactly once`);
    const mutated = script.replace(from, to);
    if (CASES.every((c) => check(c, mutated).ok)) survived.push(name);
  }
  assert.deepEqual(survived, [], 'every mutation is caught by a case');
});
