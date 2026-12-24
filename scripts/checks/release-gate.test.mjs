// The release gate into main (.github/workflows/release-gate-main.yml; CONTRIBUTING.md, "Test and review protocol"):
// the scripts of its two jobs run here in bash, with the real jq and a stub `gh` that answers from fixtures and records
// every request. The cases prove what passes and what fails closed; MUTATIONS removes or widens each condition of the
// scripts in turn and checks that a case fails, so no condition can go without a test noticing. Its job conditions,
// permissions, triggers, concurrency and its place in the CI start rule are checked in ci-start-rule.test.mjs.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const root = new URL('../../', import.meta.url);
const GATE_YML = fs.readFileSync(new URL('.github/workflows/release-gate-main.yml', root), 'utf8');
export const resolveScript = (text = GATE_YML) => parse(text).jobs.resolve.steps[0].run;
export const gateScript = (text = GATE_YML) => parse(text).jobs.evaluate.steps[0].run;

const REPO = 'DFXswiss/app';
const PR = 1863;
const HEAD = 'c'.repeat(40);
const OLD = 'd'.repeat(40);
const CONTEXT = 'release gate';
// The item contexts `release gate / <name>`: each heavy suite by its workflow name, and the two reviews.
export const SUITE_NAMES = {
  'full-stack-e2e.yml': 'Full-stack E2E',
  'visual.yml': 'Visual regression',
  'codeql.yml': 'CodeQL Advanced',
  'pr-review-bot.yml': 'PR Review Bot',
  'handbook-check.yaml': 'Handbook Build Check',
  'pr.yml': 'PR CI full',
  // The full-stack E2E of the switch set prd: a suite of its own, read from the runs of full-stack-e2e.yml.
  'full-stack-e2e.yml:prd': 'Full-stack E2E (switch set prd)',
};
export const KIND_NAMES = {
  'release-review': 'release review',
  'cloudflare-security-review': 'Cloudflare security review',
};
// The load times of the pages, judged by scripts/response-times/check.js.
const RESPONSE_TIMES = 'response-times';
const itemContext = (key) =>
  `${CONTEXT} / ${key === RESPONSE_TIMES ? 'response times' : (SUITE_NAMES[key] ?? KIND_NAMES[key])}`;
export const ITEM_CONTEXTS = [...Object.keys(SUITE_NAMES), ...Object.keys(KIND_NAMES), RESPONSE_TIMES].map(itemContext);
// The status the gate set before `release gate`; no rule may require it any more, so only a judged head that carries it
// as success gets it once as error with this text.
export const OLD_CONTEXT = 'Release gate (main)';
const REPLACED_TEXT = 'replaced by release gate';
const RUN_ID = '1';
const RUN_URL = `https://github.com/${REPO}/actions/runs/${RUN_ID}`;
const runUrl = (id) => `https://github.com/${REPO}/actions/runs/${id}`;
// What a status description may hold: fixed words, numbers, file names and commands, never other text.
const SAFE_TEXT = /^[A-Za-z0-9 .,:;()/=_-]*$/;
const CREATED = '2026-12-12T10:00:00Z';
const EDITED = '2026-12-12T10:05:00Z';
export const HEAVY = [
  'full-stack-e2e.yml',
  'visual.yml',
  'codeql.yml',
  'pr-review-bot.yml',
  'handbook-check.yaml',
  'pr.yml',
];
const LIST = `repos/${REPO}/pulls?state=open&base=main&per_page=100`;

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
if [ -f "$GH_FIXTURES/$key.fail" ]; then
  if [ -s "$GH_FIXTURES/$key.fail" ]; then cat "$GH_FIXTURES/$key.fail" >&2; else echo 'gh: Server Error (HTTP 500)' >&2; fi
  exit 1
fi
if [ -f "$GH_FIXTURES/$key" ]; then cat "$GH_FIXTURES/$key"; exit 0; fi
echo "gh: Not Found (HTTP 404) $target" >&2
exit 1
`;
const keyOf = (target) => target.replace(/[^A-Za-z0-9]/g, '_');
// `sleep` only records that it was called: no run of the gate may wait, so a recorded sleep fails every case.
const STUB_SLEEP = `#!/usr/bin/env bash
printf 'SLEEP\\t%s\\t\\n' "$1" >> "$GH_LOG"
`;
// `npm ci --prefix <directory> --ignore-scripts ...` links the compiler of this repository instead of loading it, and
// `node` is the real one; both refuse to run with the token.
const STUB_NPM = `#!/usr/bin/env bash
[ -z "\${GH_TOKEN:-}" ] || { echo 'stub npm: it got the token' >&2; exit 9; }
[ "$1" = ci ] && [ "$2" = --prefix ] && [ "$4" = --ignore-scripts ] || { echo "stub npm: $*" >&2; exit 9; }
jq -e '.lockfileVersion == 3 and (.packages["node_modules/typescript"].integrity | startswith("sha512-"))' "$3/package-lock.json" > /dev/null || exit 9
[ "$(jq -r .dependencies.typescript "$3/package.json")" = "$(jq -r '.packages[""].dependencies.typescript' "$3/package-lock.json")" ] || exit 9
mkdir -p "$3/node_modules" && ln -s '${fileURLToPath(new URL('node_modules/typescript', root))}' "$3/node_modules/typescript"
`;
const STUB_NODE = `#!/usr/bin/env bash
[ -z "\${GH_TOKEN:-}" ] || { echo 'stub node: it got the token' >&2; exit 9; }
exec '${process.execPath}' "$@"
`;

export const record = (kind, result = 'pass', head = HEAD) =>
  `<!-- A38-RELEASE-RECORD:v1 {"kind":"${kind}","head":"${head}","result":"${result}"} -->`;
const comment = (login, body, extra = {}) => ({
  user: { login, type: 'User' },
  body,
  created_at: CREATED,
  updated_at: CREATED,
  performed_via_github_app: null,
  ...extra,
});
const bot = (login) => ({ user: { login, type: 'Bot' } });
const viaApp = { performed_via_github_app: { slug: 'dfx-agent' } };
const edited = { updated_at: EDITED };
const run = (id, extra = {}) => ({
  id,
  head_sha: HEAD,
  event: 'workflow_dispatch',
  status: 'completed',
  conclusion: 'success',
  head_repository: { full_name: REPO },
  ...extra,
});
const job = (name, conclusion = 'success') => ({ name, conclusion });
// The run names (display_title) of full-stack-e2e.yml and pr-review-bot.yml, and the summary job name of
// full-stack-e2e.yml, as their run-name and job name templates make them.
export const stackTitle = ({ branch = 'staging', app = '-', walletApi = '-', frontApi = '-', backend = '-' } = {}) =>
  `Full-stack E2E (branch ${branch}, app ${app}, wallet-api ${walletApi}, front-api ${frontApi}, backend ${backend})`;
export const stackJob = ({ branch = 'staging', app = HEAD, api = 'a'.repeat(40) } = {}) =>
  `Full-stack E2E (branch ${branch}, app ${app}, api ${api}, wallet-api ${'b'.repeat(40)}, front-api ${'e'.repeat(40)})`;
export const botTitle = (number = PR, base = 'main') => `PR Review Bot #${number} into ${base}`;
const TITLES = { 'full-stack-e2e.yml': stackTitle(), 'pr-review-bot.yml': botTitle(), 'pr.yml': 'PR CI full' };
// The full-stack E2E of the switch set prd: a suite of its own in the gate (item `Full-stack E2E (switch set prd)`),
// read from the runs of full-stack-e2e.yml, whose run name and summary job name end in ` switch set prd`. The worlds
// keep its runs under PRD, apart from the runs of the set test, so a case that replaces the runs of the set test leaves
// the run of the set prd as it was. Its run in the passing world is PRD_RUN.
const PRD = 'full-stack-e2e.yml:prd';
const PRD_RUN = 106;
// Every item of a heavy suite, in the order the gate judges them.
export const SUITES = [...HEAVY, PRD];
export const prdTitle = (inputs) => `${stackTitle(inputs)} switch set prd`;
export const prdJob = (heads) => `${stackJob(heads)} switch set prd`;
// full-stack-e2e.yml at the judged head, as the contents API gives it: the gate requires the set prd only while the file
// declares the workflow_dispatch input switch_set. STACK_YML declares it (the passing world); STACK_YML_WITHOUT does not,
// and STACK_YML_ELSEWHERE has the key switch_set only outside on.workflow_dispatch.inputs.
const STACK_INPUTS = `name: Full-stack E2E
on:
  workflow_dispatch:
    inputs:
      branch:
        description: 'Branch: staging or develop'
        required: false
        type: string
      app:
        description: App commit
        required: false
        type: string
`;
const STACK_JOBS = `
permissions:
  contents: read

jobs:
  heads:
    runs-on: ubuntu-latest
    steps:
      - run: echo heads
`;
// A blank line and a comment at column 0 between two inputs leave the keys around them as they are.
export const STACK_YML = `${STACK_INPUTS}
# The switch set of a run.
      switch_set:
        description: 'Switch set: test or prd'
        required: false
        type: choice
        options: [test, prd]
${STACK_JOBS}`;
export const STACK_YML_WITHOUT = `${STACK_INPUTS}${STACK_JOBS}`;
const STACK_YML_ELSEWHERE = `name: Full-stack E2E
on:
  workflow_dispatch:
    # switch_set: not yet
    inputs:
      branch:
        description: Branch
        type: string
      app:
        description: App commit
        type: string
        default:
          switch_set: prd
    defaults:
      switch_set: prd
  workflow_call:
    inputs:
      switch_set:
        type: string
switch_set: prd
jobs:
  heads:
    runs-on: ubuntu-latest
    outputs:
      switch_set: prd
    steps:
      - run: echo heads
`;
const STACK_CONTENTS = `repos/${REPO}/contents/.github/workflows/full-stack-e2e.yml?ref=${HEAD}`;
// The contents API answers base64 in lines of 60 characters.
const contentsOf = (text) => ({
  type: 'file',
  encoding: 'base64',
  content: `${Buffer.from(text).toString('base64').replace(/.{60}/g, '$&\n')}\n`,
});

// The response times: the script and the lock file as the default branch has them (this checkout), and a router of two
// pages with their rows at the head, measured an hour ago, one of them over 100 ms.
const DEFAULT_BRANCH_FILES = [
  'scripts/response-times/check.js',
  'scripts/response-times/update.js',
  'scripts/response-times/routes.js',
  'e2e-stack/package-lock.json',
];
const HOUR_MS = 60 * 60 * 1000;
const START = Date.now();
const hoursAgo = (hours) => new Date(START - hours * HOUR_MS).toISOString();
const ROUTER = `export const Routes = [
  { path: '/', element: <Home /> },
  { path: '/tx/:id', element: <Transaction /> },
];
`;
const TABLE_TARGET = `repos/${REPO}/contents/docs/response-times.csv?ref=${HEAD}`;
const table = (...rows) => `${['endpoint,duration_ms,measured_at', ...rows].join('\n')}\n`;
const MEASURED_ROWS = [`/,12.3,${hoursAgo(1)}`, `/tx/{id},140.2,${hoursAgo(2)}`];
const MEASURED_TEXT = `All 2 pages measured within 72 h, 1 over 100 ms; valid until ${hoursAgo(2 - 72)}`;

// A world in which the gate passes; each case changes one part.
export function passingWorld() {
  return {
    list: [{ number: PR, head: { ref: 'staging', repo: { full_name: REPO } } }],
    pull: { state: 'open', base: { ref: 'main' }, head: { ref: 'staging', sha: HEAD, repo: { full_name: REPO } } },
    runs: {
      ...Object.fromEntries(
        HEAVY.map((file, index) => [file, [run(100 + index, { display_title: TITLES[file] ?? `${file} run` })]]),
      ),
      [PRD]: [run(PRD_RUN, { display_title: prdTitle() })],
    },
    jobs: {
      100: [job('Resolve heads'), job('Shard 1'), job(stackJob())],
      101: [job('Visual shard 1/10'), job('Visual regression')],
      102: [job('Analyze (actions)'), job('Analyze (javascript-typescript)')],
      103: [job('review')],
      104: [job('Build handbook image + container smoke')],
      105: [job('Lint and Markdown format'), job('Build and test')],
      [PRD_RUN]: [job('Resolve heads'), job('Shard 1'), job(prdJob())],
    },
    comments: [
      comment('alice', `The release review of ${HEAD} found no defect.\n${record('release-review')}`),
      comment('bob', `Cloudflare security review, complete.\n${record('cloudflare-security-review')}`),
      comment('carol', 'Looks fine to me.'),
    ],
    permissions: {
      alice: 'write',
      bob: 'admin',
      carol: 'read',
      erin: 'maintain',
      frank: 'write',
      ghost: 'none',
      'dfx-agent[bot]': 'none',
    },
    recorders: '["alice", "bob", "carol", "erin"]',
    // The answer of the contents API for full-stack-e2e.yml at the head.
    stack: contentsOf(STACK_YML),
    // docs/response-times.csv (null: no such file) and src/App.tsx at the head, and files of the default branch that
    // differ from this checkout.
    table: table(...MEASURED_ROWS),
    router: ROUTER,
    defaultBranch: {},
    fail: [],
  };
}

// Prepares a run of a script of the gate in a world: the stub, the fixtures and the environment.
function prepareRun(world, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-gate-'));
  const bin = path.join(dir, 'bin');
  const fixtures = path.join(dir, 'fixtures');
  fs.mkdirSync(bin);
  fs.mkdirSync(fixtures);
  fs.writeFileSync(path.join(bin, 'gh'), STUB_GH, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'sleep'), STUB_SLEEP, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'npm'), STUB_NPM, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'node'), STUB_NODE, { mode: 0o755 });
  const put = (target, value) => fs.writeFileSync(path.join(fixtures, keyOf(target)), JSON.stringify(value));
  put(LIST, world.list);
  put(`repos/${REPO}/pulls/${PR}`, world.pull);
  const head = world.pull.head.sha;
  for (const file of HEAVY) {
    // GitHub lists the runs of both switch sets of full-stack-e2e.yml together.
    const prd = world.runs[PRD] ?? [];
    put(`repos/${REPO}/actions/workflows/${file}/runs?head_sha=${head}&event=workflow_dispatch&per_page=100`, {
      workflow_runs: [...(world.runs[file] ?? []), ...(file === 'full-stack-e2e.yml' ? prd : [])],
    });
  }
  put(`repos/${REPO}/contents/.github/workflows/full-stack-e2e.yml?ref=${head}`, world.stack);
  for (const file of DEFAULT_BRANCH_FILES) {
    const text = world.defaultBranch[file] ?? fs.readFileSync(new URL(file, root), 'utf8');
    put(`repos/${REPO}/contents/${file}`, contentsOf(text));
  }
  put(`repos/${REPO}/contents/src/App.tsx?ref=${head}`, contentsOf(world.router));
  if (world.table !== null) put(`repos/${REPO}/contents/docs/response-times.csv?ref=${head}`, contentsOf(world.table));
  for (const [id, jobs] of Object.entries(world.jobs)) {
    put(`repos/${REPO}/actions/runs/${id}/jobs?filter=latest&per_page=100`, { total_count: jobs.length, jobs });
  }
  // The statuses the commit has already: the combined status, the newest of each context first.
  put(`repos/${REPO}/commits/${head}/status?per_page=100`, { state: 'pending', statuses: world.statuses ?? [] });
  // Comment ids grow with their position, as on GitHub: a later comment is a newer one.
  put(
    `repos/${REPO}/issues/${PR}/comments?per_page=100`,
    world.comments.map((c, index) => ({ id: 9000 + index, ...c })),
  );
  for (const [login, permission] of Object.entries(world.permissions)) {
    put(`repos/${REPO}/collaborators/${login}/permission`, { permission, role_name: permission });
  }
  // A failure is a path (a plain HTTP 500) or [path, the text gh prints].
  for (const entry of world.fail) {
    const [target, message] = Array.isArray(entry) ? entry : [entry, ''];
    fs.writeFileSync(path.join(fixtures, `${keyOf(target)}.fail`), message);
  }
  const log = path.join(dir, 'log');
  const output = path.join(dir, 'output');
  fs.writeFileSync(log, '');
  fs.writeFileSync(output, '');
  const vars = {
    PATH: `${bin}:${process.env.PATH}`,
    HOME: dir,
    TMPDIR: dir,
    GH_TOKEN: 'stub-token',
    // The compiler is loaded once per run of the gate; its compiled code is kept between the runs.
    NODE_COMPILE_CACHE: path.join(os.tmpdir(), 'release-gate-compile-cache'),
    GH_LOG: log,
    GH_FIXTURES: fixtures,
    GITHUB_OUTPUT: output,
    REPO,
    RUN_ID,
    RUN_URL,
    ...env,
  };
  for (const [key, value] of Object.entries(vars)) if (value === undefined) delete vars[key];
  return { dir, log, output, vars };
}

// The exit status, the statuses the run set, its requests and its outputs; removes the run's directory.
function collectRun({ dir, log, output }, result) {
  const requests = fs
    .readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'));
  const statuses = requests
    .filter(([method, target]) => method === 'POST' && /^repos\/[^/]+\/[^/]+\/statuses\//.test(target))
    .map(([, target, fields]) => {
      const values = Object.fromEntries(
        fields
          .split('|')
          .filter(Boolean)
          .map((field) => [field.slice(0, field.indexOf('=')), field.slice(field.indexOf('=') + 1)]),
      );
      return { sha: target.replace(/^repos\/[^/]+\/[^/]+\/statuses\//, ''), ...values };
    });
  const outputs = fs.readFileSync(output, 'utf8');
  fs.rmSync(dir, { recursive: true, force: true });
  return { status: result.status, statuses, requests, outputs, out: result.stdout + result.stderr };
}

// Runs a script of the gate in a world; returns the exit status, the statuses it set, its requests and its outputs.
export function runScript(script, world, env = {}) {
  const run = prepareRun(world, env);
  return collectRun(run, spawnSync('bash', ['-c', script], { encoding: 'utf8', env: run.vars }));
}

// The same without blocking, so the mutation proof can run several mutants side by side.
export async function runScriptAsync(script, world, env = {}) {
  const run = prepareRun(world, env);
  const result = await new Promise((resolve, reject) => {
    const child = spawn('bash', ['-c', script], { env: run.vars });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => (stdout += data));
    child.stderr.on('data', (data) => (stderr += data));
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
  return collectRun(run, result);
}

// PR_HEAD is the event's head on a pull_request event (by default the pull request's head) and empty otherwise.
const gateEnv = (world, number, event, prHead, env) => ({
  NUMBER: number,
  EVENT: event,
  PR_HEAD: prHead ?? (event === 'pull_request' ? world.pull.head.sha : ''),
  RECORDERS: world.recorders,
  ...env,
});
export const runGate = (
  world,
  { number = String(PR), event = 'issue_comment', prHead, env = {}, script = gateScript() } = {},
) => runScript(script, world, gateEnv(world, number, event, prHead, env));
const runGateAsync = (
  world,
  { number = String(PR), event = 'issue_comment', prHead, env = {}, script = gateScript() } = {},
) => runScriptAsync(script, world, gateEnv(world, number, event, prHead, env));

const change = (edit) => {
  const world = passingWorld();
  edit(world);
  return world;
};
const withRun = (file, runs) => change((w) => (w.runs[file] = runs));
const withJobs = (id, jobs) => change((w) => (w.jobs[id] = jobs));
const withComments = (...comments) => change((w) => (w.comments = comments));
const withRecorders = (recorders) => change((w) => (w.recorders = recorders));
const passRecords = [comment('alice', record('release-review')), comment('bob', record('cloudflare-security-review'))];
const EDITED_TEXT = 'edited record - post a new record comment';
const MALFORMED_TEXT = 'malformed record - post a new record comment';
const REVIEW_TEXT = 'record in a review comment - post a new record comment';
const SUCCESS_TEXT = 'Every heavy suite, both reviews and the response times passed on this head';
const ERROR_TEXT = 'The release gate could not judge this head; see the run';
// What the overall text adds while full-stack-e2e.yml at the head has no input switch_set.
const PRD_NOTE = '; prd set not required yet: no switch_set input';
const status = (state, description, context = CONTEXT, target_url = RUN_URL) => ({
  context,
  state,
  description,
  target_url,
});
const PASSED_TEXT = 'passed on this head';
const RECORDED_TEXT = 'recorded as passed';
const NOT_RECORDED_TEXT = 'not recorded yet';
const startText = (suite) =>
  `not started - start by hand: gh workflow run ${suite.split(':')[0]} --ref staging${
    {
      'full-stack-e2e.yml': ' -f branch=staging',
      [PRD]: ' -f branch=staging -f switch_set=prd',
      'pr-review-bot.yml': ` -f pr_number=${PR} -f base_ref=main`,
      'pr.yml': ` -f head=${HEAD}`,
    }[suite] ?? ''
  }`;
// The statuses a run of the passing world sets, as the combined status of the commit lists them afterwards.
const passingStatuses = () => [
  ...SUITES.map((suite, index) => status('success', PASSED_TEXT, itemContext(suite), runUrl(100 + index))),
  ...Object.keys(KIND_NAMES).map((kind) => status('success', RECORDED_TEXT, itemContext(kind))),
  status('success', MEASURED_TEXT, itemContext(RESPONSE_TIMES)),
  status('success', SUCCESS_TEXT),
];

// Each case of the job evaluate: its world, the number, event and environment, and what must happen: `final` the state
// of the overall status `release gate` on HEAD (`none` when no status may be set at all, `unchanged` when the overall
// status may not be posted), `exit` the exit status, `missing` the item that is not success (a heavy suite by file, a
// review kind, `<kind> failed` for a fail record, `<kind>: <reason>` for a blocked entry), `items` exact expectations of
// item statuses ({context, state, description, target_url}), `posts` the number of statuses it may post, `retire`
// whether it must set the old status `Release gate (main)` to error (once; without `retire` it may not post that status
// at all). No case may cancel a run, wait or write anything but a commit status.
export const CASES = [
  { name: 'everything recorded on the head passes', world: passingWorld(), final: 'success' },
  { name: 'it passes on a pull_request event too', world: passingWorld(), event: 'pull_request', final: 'success' },
  {
    name: 'each item has its own status with the link of the run that decides it',
    world: passingWorld(),
    final: 'success',
    items: passingStatuses().slice(0, -1),
  },
  ...HEAVY.map((file) => ({
    name: `no run of ${file} is pending, never failure`,
    world: withRun(file, []),
    final: 'pending',
    missing: file,
    items: [status('pending', startText(file), itemContext(file))],
  })),
  {
    name: 'a heavy run on another head is pending (not started on this head)',
    world: withRun('visual.yml', [run(101, { head_sha: OLD })]),
    final: 'pending',
    items: [status('pending', startText('visual.yml'), itemContext('visual.yml'))],
  },
  {
    name: 'a queued run is pending with its attempt and link',
    world: withRun('visual.yml', [run(101, { status: 'queued', conclusion: null })]),
    final: 'pending',
    items: [status('pending', 'running (attempt 1)', itemContext('visual.yml'), runUrl(101))],
  },
  {
    name: 'a running re-run is pending with its attempt and link',
    world: withRun('codeql.yml', [run(102, { status: 'in_progress', conclusion: null, run_attempt: 3 })]),
    final: 'pending',
    items: [status('pending', 'running (attempt 3)', itemContext('codeql.yml'), runUrl(102))],
  },
  {
    name: 'a waiting run is pending',
    world: withRun('handbook-check.yaml', [run(104, { status: 'waiting', conclusion: null, run_attempt: 1 })]),
    final: 'pending',
    items: [status('pending', 'running (attempt 1)', itemContext('handbook-check.yaml'), runUrl(104))],
  },
  {
    name: 'a failed newest run fails its item with its conclusion and link',
    world: withRun('visual.yml', [run(101, { conclusion: 'failure' })]),
    final: 'failure',
    items: [status('failure', 'failed: failure; start a new run by hand', itemContext('visual.yml'), runUrl(101))],
  },
  ...['cancelled', 'timed_out', 'skipped', 'startup_failure'].map((conclusion) => ({
    name: `a newest run that ended ${conclusion} fails its item`,
    world: withRun('codeql.yml', [run(102, { conclusion })]),
    final: 'failure',
    items: [
      status('failure', `failed: ${conclusion}; start a new run by hand`, itemContext('codeql.yml'), runUrl(102)),
    ],
  })),
  {
    name: 'a conclusion that is no word of GitHub is named unknown',
    world: withRun('codeql.yml', [run(102, { conclusion: 'x\n::warning::forged' })]),
    final: 'failure',
    items: [status('failure', 'failed: unknown; start a new run by hand', itemContext('codeql.yml'), runUrl(102))],
  },
  {
    name: 'a pending item next to a failed one: the overall status fails',
    world: change((w) => {
      w.runs['visual.yml'] = [];
      w.runs['codeql.yml'] = [run(102, { conclusion: 'failure' })];
    }),
    final: 'failure',
    missing: 'codeql.yml',
  },
  {
    name: 'every item pending: the overall status names them all',
    world: change((w) => {
      w.runs = {};
      w.comments = [];
    }),
    final: 'pending',
    description: `waiting for: ${[...Object.values(SUITE_NAMES), ...Object.values(KIND_NAMES)].join(', ')}`.slice(
      0,
      140,
    ),
  },
  {
    name: 'a failed item and the overall status name it',
    world: withRun('visual.yml', [run(101, { conclusion: 'failure' })]),
    final: 'failure',
    description: 'failed: Visual regression',
  },
  {
    name: 'a failed heavy run fails',
    world: withRun('codeql.yml', [run(102, { conclusion: 'failure' })]),
    final: 'failure',
  },
  {
    name: 'a heavy run not started by hand does not count: pending',
    world: withRun('handbook-check.yaml', [run(104, { event: 'push' })]),
    final: 'pending',
    missing: 'handbook-check.yaml',
  },
  {
    name: 'a heavy run of a fork does not count: pending',
    world: withRun('pr-review-bot.yml', [
      run(103, { display_title: botTitle(), head_repository: { full_name: 'someone/app' } }),
    ]),
    final: 'pending',
    missing: 'pr-review-bot.yml',
  },
  {
    name: 'a successful heavy run with a skipped job fails',
    world: withJobs(101, [job('Visual shard 1/10', 'skipped'), job('Visual regression')]),
    final: 'failure',
    missing: 'visual.yml',
    items: [
      status(
        'failure',
        'failed: a job did not succeed; start a new run by hand',
        itemContext('visual.yml'),
        runUrl(101),
      ),
    ],
  },
  {
    name: 'a successful heavy run with a neutral job fails',
    world: withJobs(102, [job('Analyze (actions)', 'neutral'), job('Analyze (javascript-typescript)')]),
    final: 'failure',
    missing: 'codeql.yml',
  },
  {
    name: 'a heavy run without jobs fails',
    world: withJobs(104, []),
    final: 'failure',
    missing: 'handbook-check.yaml',
  },
  {
    name: 'a full-stack run of another app commit fails',
    world: withJobs(100, [job('Resolve heads'), job(stackJob({ app: OLD }))]),
    final: 'failure',
    missing: 'full-stack-e2e.yml',
    items: [
      status(
        'failure',
        'failed: did not test branch staging with the app at this head; start a new run by hand',
        itemContext('full-stack-e2e.yml'),
        runUrl(100),
      ),
    ],
  },
  {
    name: 'a full-stack run whose summary job names another branch fails',
    world: withJobs(100, [job('Resolve heads'), job(stackJob({ branch: 'develop' }))]),
    final: 'failure',
    missing: 'full-stack-e2e.yml',
  },
  {
    name: 'a full-stack run with the old summary job name fails',
    world: withJobs(100, [job('Resolve heads'), job(`Full-stack E2E (app ${HEAD})`)]),
    final: 'failure',
    missing: 'full-stack-e2e.yml',
  },
  {
    name: 'a full-stack run whose summary job failed fails',
    world: withJobs(100, [job('Resolve heads'), job(stackJob(), 'failure')]),
    final: 'failure',
  },
  ...[
    ['on branch develop', { branch: 'develop' }],
    ['on branch main', { branch: 'main' }],
    ['with a wallet-api override', { walletApi: '107' }],
    ['with a front-api override', { frontApi: 'f'.repeat(40) }],
    ['with a backend override', { backend: 'develop' }],
    ['with an app override of another commit', { app: OLD }],
    ['with an app override of a pull request', { app: '1953' }],
    ['with an app override of a branch', { app: 'staging' }],
  ].map(([what, title]) => ({
    name: `a full-stack run ${what} does not count, whatever its summary job says: pending`,
    world: withRun('full-stack-e2e.yml', [run(100, { display_title: stackTitle(title) })]),
    final: 'pending',
    missing: 'full-stack-e2e.yml',
  })),
  {
    name: 'a full-stack run without a run name does not count: pending',
    world: withRun('full-stack-e2e.yml', [run(100)]),
    final: 'pending',
    missing: 'full-stack-e2e.yml',
  },
  {
    name: 'a full-stack run with the app override = this head passes',
    world: withRun('full-stack-e2e.yml', [run(100, { display_title: stackTitle({ app: HEAD }) })]),
    final: 'success',
  },
  {
    name: 'a second successful full-stack run of the head passes',
    world: change((w) => {
      w.runs['full-stack-e2e.yml'] = [
        run(100, { display_title: stackTitle() }),
        run(200, { display_title: stackTitle() }),
      ];
      w.jobs[100] = [job(stackJob({ app: OLD }))];
      w.jobs[200] = [job('Resolve heads'), job(stackJob())];
    }),
    final: 'success',
  },
  // The full-stack E2E of the switch set prd is a suite of its own: a run of the set test never stands in for it, and
  // it never stands in for a run of the set test.
  {
    name: 'no full-stack run of the switch set prd is pending, never failure',
    world: withRun(PRD, []),
    final: 'pending',
    missing: PRD,
    items: [status('pending', startText(PRD), itemContext(PRD))],
  },
  {
    name: 'a full-stack run of the switch set test with the app override = this head does not count for the set prd',
    world: change((w) => {
      w.runs['full-stack-e2e.yml'] = [run(100, { display_title: stackTitle({ app: HEAD }) })];
      w.runs[PRD] = [];
    }),
    final: 'pending',
    missing: PRD,
    items: [
      status('success', PASSED_TEXT, itemContext('full-stack-e2e.yml'), runUrl(100)),
      status('pending', startText(PRD), itemContext(PRD)),
    ],
  },
  {
    name: 'a full-stack run of the switch set prd does not count for the set test',
    world: change((w) => {
      w.runs['full-stack-e2e.yml'] = [];
      w.runs[PRD] = [run(PRD_RUN, { display_title: prdTitle() }), run(206, { display_title: prdTitle({ app: HEAD }) })];
      w.jobs[206] = [job('Resolve heads'), job(prdJob())];
    }),
    final: 'pending',
    missing: 'full-stack-e2e.yml',
    items: [
      status('pending', startText('full-stack-e2e.yml'), itemContext('full-stack-e2e.yml')),
      status('success', PASSED_TEXT, itemContext(PRD), runUrl(206)),
    ],
  },
  {
    name: 'a full-stack run of the switch set prd of another app commit fails',
    world: withJobs(PRD_RUN, [job('Resolve heads'), job(prdJob({ app: OLD }))]),
    final: 'failure',
    missing: PRD,
    items: [
      status(
        'failure',
        'failed: did not test branch staging with the app at this head; start a new run by hand',
        itemContext(PRD),
        runUrl(PRD_RUN),
      ),
    ],
  },
  {
    name: 'a full-stack run of the switch set prd with a failed job fails',
    world: withJobs(PRD_RUN, [job('Resolve heads'), job('Shard 1', 'failure'), job(prdJob())]),
    final: 'failure',
    missing: PRD,
  },
  ...[
    ['on branch develop', { branch: 'develop' }],
    ['with a wallet-api override', { walletApi: '107' }],
    ['with an app override of another commit', { app: OLD }],
  ].map(([what, title]) => ({
    name: `a full-stack run of the switch set prd ${what} does not count, whatever its summary job says: pending`,
    world: withRun(PRD, [run(PRD_RUN, { display_title: prdTitle(title) })]),
    final: 'pending',
    missing: PRD,
  })),
  {
    name: 'a full-stack run of the switch set prd with the app override = this head passes',
    world: withRun(PRD, [run(PRD_RUN, { display_title: prdTitle({ app: HEAD }) })]),
    final: 'success',
  },
  {
    name: 'a newer failed full-stack run of the switch set prd fails, whatever an older success says',
    world: withRun(PRD, [
      run(PRD_RUN, { display_title: prdTitle() }),
      run(206, { display_title: prdTitle(), conclusion: 'failure' }),
    ]),
    final: 'failure',
    missing: PRD,
    items: [status('failure', 'failed: failure; start a new run by hand', itemContext(PRD), runUrl(206))],
  },
  {
    name: 'a running full-stack run of the switch set prd is pending while the set test passed',
    world: change((w) =>
      w.runs[PRD].push(run(206, { display_title: prdTitle(), status: 'in_progress', conclusion: null })),
    ),
    final: 'pending',
    missing: PRD,
    items: [
      status('success', PASSED_TEXT, itemContext('full-stack-e2e.yml'), runUrl(100)),
      status('pending', 'running (attempt 1)', itemContext(PRD), runUrl(206)),
    ],
  },
  {
    name: 'a newer successful full-stack run of the switch set prd does not hide a failed run of the set test',
    world: change((w) => {
      w.runs['full-stack-e2e.yml'].push(run(200, { display_title: stackTitle(), conclusion: 'failure' }));
      w.runs[PRD] = [run(300, { display_title: prdTitle() })];
      w.jobs[300] = w.jobs[PRD_RUN];
    }),
    final: 'failure',
    missing: 'full-stack-e2e.yml',
    items: [status('success', PASSED_TEXT, itemContext(PRD), runUrl(300))],
  },
  // The set prd is required only once full-stack-e2e.yml at the head declares the workflow_dispatch input switch_set.
  {
    name: 'without the input switch_set in full-stack-e2e.yml the set prd is not required: the set test alone passes',
    world: change((w) => {
      w.stack = contentsOf(STACK_YML_WITHOUT);
      w.runs[PRD] = [];
    }),
    final: 'success',
    description: `${SUCCESS_TEXT}${PRD_NOTE}`,
    notPosted: [itemContext(PRD)],
    posts: ITEM_CONTEXTS.length,
  },
  {
    name: 'without the input switch_set a pending item names the set prd as not required',
    world: change((w) => {
      w.stack = contentsOf(STACK_YML_WITHOUT);
      w.runs['visual.yml'] = [];
    }),
    final: 'pending',
    missing: 'visual.yml',
    description: `waiting for: Visual regression${PRD_NOTE}`,
    notPosted: [itemContext(PRD)],
  },
  {
    name: 'a key switch_set outside on.workflow_dispatch.inputs does not make the set prd required',
    world: change((w) => {
      w.stack = contentsOf(STACK_YML_ELSEWHERE);
      w.runs[PRD] = [];
    }),
    final: 'success',
    description: `${SUCCESS_TEXT}${PRD_NOTE}`,
    notPosted: [itemContext(PRD)],
  },
  {
    name: 'with the input switch_set and without a run of the set prd the gate is pending',
    world: withRun(PRD, []),
    final: 'pending',
    description: `waiting for: ${SUITE_NAMES[PRD]}`,
    missing: PRD,
  },
  {
    name: 'an error reading full-stack-e2e.yml at the head sets the status error and fails, never not required',
    world: change((w) => {
      w.fail.push(STACK_CONTENTS);
      w.runs[PRD] = [];
    }),
    final: 'error',
    exit: 1,
    notPosted: [itemContext(PRD)],
  },
  {
    name: 'a contents answer of full-stack-e2e.yml that is no base64 file sets the status error and fails',
    world: change((w) => {
      w.stack = { type: 'file', encoding: 'none', content: '' };
      w.runs[PRD] = [];
    }),
    final: 'error',
    // The exit status of jq's error().
    exit: 5,
  },
  // The response times: scripts/response-times/check.test.js holds the rules; here what the gate makes of them.
  ...[
    ['no file', null, 'No file docs/response-times.csv: 2 pages not measured'],
    ['a page without a row', table(MEASURED_ROWS[0]), '2 pages: 1 without a row; 0 over 100 ms'],
    ['a page without a measurement', table(MEASURED_ROWS[0], '/tx/{id},0,0'), '2 pages: 1 not measured; 0 over 100 ms'],
    [
      'a measurement older than 72 hours',
      table(MEASURED_ROWS[0], `/tx/{id},140.2,${hoursAgo(75)}`),
      '2 pages: 1 older than 72 h; 1 over 100 ms',
    ],
    [
      'a measurement in the future',
      table(MEASURED_ROWS[0], `/tx/{id},20.0,${hoursAgo(-24)}`),
      '2 pages: 1 in the future; 0 over 100 ms',
    ],
    ['an unreadable row', table(MEASURED_ROWS[0], '/tx/{id},fast,yesterday'), '2 pages: 1 unreadable; 0 over 100 ms'],
  ].map(([what, text, description]) => ({
    name: `the response times with ${what} fail`,
    world: change((w) => (w.table = text)),
    final: 'failure',
    description: 'failed: response times',
    items: [status('failure', description, itemContext(RESPONSE_TIMES))],
  })),
  {
    name: 'a page the router of the head adds fails until it is measured',
    world: change((w) => (w.router = ROUTER.replace('];', "  { path: '/new', element: <New /> },\n];"))),
    final: 'failure',
    items: [status('failure', '3 pages: 1 without a row; 1 over 100 ms', itemContext(RESPONSE_TIMES))],
  },
  {
    name: 'an error reading the response times sets the status error and fails, never no file',
    world: change((w) => w.fail.push(TABLE_TARGET)),
    final: 'error',
    exit: 1,
    notPosted: [itemContext(RESPONSE_TIMES)],
  },
  {
    name: 'a router the script cannot read sets the status error and fails',
    world: change((w) => (w.router = 'export const Routes = readRoutes();\n')),
    final: 'error',
    exit: 1,
    notPosted: [itemContext(RESPONSE_TIMES)],
  },
  {
    name: 'a script that ends without a verdict of plain text sets the status error and fails',
    world: change((w) => (w.defaultBranch['scripts/response-times/check.js'] = "console.log('<b>passed</b>');\n")),
    final: 'error',
    exit: 1,
    notPosted: [itemContext(RESPONSE_TIMES)],
  },
  // Review 1 (wallet-api): only the newest counted run at the head decides, and a counted run that has not completed
  // keeps the suite pending; no older success hides a failed, cancelled, queued or running newer run.
  {
    name: 'a newer failed run at the head fails, whatever an older success says',
    world: withRun('visual.yml', [run(101), run(201, { conclusion: 'failure' })]),
    final: 'failure',
    missing: 'visual.yml',
  },
  {
    name: 'a newer failed run fails also when GitHub lists it first',
    world: withRun('visual.yml', [run(201, { conclusion: 'failure' }), run(101)]),
    final: 'failure',
    missing: 'visual.yml',
  },
  {
    name: 'a cancelled newest run is not dropped: it fails, whatever an older success says',
    world: withRun('codeql.yml', [run(102), run(202, { conclusion: 'cancelled' })]),
    final: 'failure',
    missing: 'codeql.yml',
  },
  {
    name: 'a re-run in progress of a failed run is pending, whatever an older success says',
    world: withRun('handbook-check.yaml', [
      run(104, { run_started_at: '2026-12-12T09:00:00Z' }),
      run(204, { status: 'in_progress', conclusion: null, run_attempt: 2, run_started_at: '2026-12-12T11:00:00Z' }),
    ]),
    final: 'pending',
    items: [status('pending', 'running (attempt 2)', itemContext('handbook-check.yaml'), runUrl(204))],
  },
  {
    name: 'a queued re-run of an older run is pending while the newest run succeeded',
    world: change((w) => {
      w.runs['visual.yml'] = [
        run(101, { status: 'queued', conclusion: null, run_attempt: 2, run_started_at: '2026-12-12T09:00:00Z' }),
        run(201, { run_started_at: '2026-12-12T10:00:00Z' }),
      ];
      w.jobs[201] = w.jobs[101];
    }),
    final: 'pending',
    items: [status('pending', 'running (attempt 2)', itemContext('visual.yml'), runUrl(101))],
  },
  {
    name: 'a queued re-run of an older run is pending while the newest run failed',
    world: change((w) => {
      w.runs['visual.yml'] = [
        run(101, { status: 'queued', conclusion: null, run_attempt: 2, run_started_at: '2026-12-12T09:00:00Z' }),
        run(201, { conclusion: 'failure', run_started_at: '2026-12-12T10:00:00Z' }),
      ];
    }),
    final: 'pending',
    items: [status('pending', 'running (attempt 2)', itemContext('visual.yml'), runUrl(101))],
  },
  {
    name: 'a successful re-run of an older run, started after a newer failed run, counts as the newest',
    world: withRun('visual.yml', [
      run(101, { run_attempt: 2, run_started_at: '2026-12-12T11:00:00Z' }),
      run(201, { conclusion: 'failure', run_started_at: '2026-12-12T10:00:00Z' }),
    ]),
    final: 'success',
  },
  {
    name: 'a failed re-run of an older run, started after a newer success, fails',
    world: change((w) => {
      w.runs['visual.yml'] = [
        run(101, { conclusion: 'failure', run_attempt: 2, run_started_at: '2026-12-12T11:00:00Z' }),
        run(201, { run_started_at: '2026-12-12T10:00:00Z' }),
      ];
      w.jobs[201] = w.jobs[101];
    }),
    final: 'failure',
    missing: 'visual.yml',
  },
  {
    name: 'a run with another run name neither counts nor blocks, also when newer, failed or running',
    world: change((w) => {
      w.runs['full-stack-e2e.yml'].push(
        run(200, { display_title: stackTitle({ walletApi: '107' }), conclusion: 'failure' }),
      );
      w.runs['pr-review-bot.yml'].push(
        run(203, { display_title: botTitle(1865), status: 'in_progress', conclusion: null }),
      );
    }),
    final: 'success',
  },
  ...[
    ['for another pull request', botTitle(1865)],
    ['into develop', botTitle(PR, 'develop')],
    ['into staging', botTitle(PR, 'staging')],
    ['without a run name', undefined],
    ['named only by the workflow', 'PR Review Bot'],
  ].map(([what, title]) => ({
    name: `a review bot run ${what} does not count: pending`,
    world: withRun('pr-review-bot.yml', [run(103, title === undefined ? {} : { display_title: title })]),
    final: 'pending',
    missing: 'pr-review-bot.yml',
  })),
  {
    name: 'on a pull_request event a head that moved since the event fails the job without a status',
    world: passingWorld(),
    event: 'pull_request',
    prHead: OLD,
    final: 'none',
    exit: 1,
  },
  {
    name: 'on a pull_request event without the event head the job fails without a status',
    world: passingWorld(),
    event: 'pull_request',
    prHead: '',
    final: 'none',
    exit: 1,
  },
  {
    name: 'on another event the event head is not compared',
    world: passingWorld(),
    event: 'schedule',
    prHead: OLD,
    final: 'success',
  },
  {
    name: 'no release review record is pending, never failure',
    world: withComments(passRecords[1]),
    final: 'pending',
    missing: 'release-review',
    items: [status('pending', NOT_RECORDED_TEXT, itemContext('release-review'))],
  },
  {
    name: 'no Cloudflare security review record is pending, never failure',
    world: withComments(passRecords[0]),
    final: 'pending',
    missing: 'cloudflare-security-review',
    items: [status('pending', NOT_RECORDED_TEXT, itemContext('cloudflare-security-review'))],
  },
  {
    name: 'both records in one comment pass',
    world: withComments(comment('erin', `${record('release-review')}\n${record('cloudflare-security-review')}`)),
    final: 'success',
  },
  {
    name: 'records for an older head do not count: pending',
    world: withComments(
      comment('alice', record('release-review', 'pass', OLD)),
      comment('bob', record('cloudflare-security-review', 'pass', OLD)),
    ),
    final: 'pending',
    missing: 'release-review',
  },
  {
    name: 'a fail record beside a pass record fails',
    world: withComments(...passRecords, comment('erin', record('cloudflare-security-review', 'fail'))),
    final: 'failure',
    missing: 'cloudflare-security-review failed',
    items: [status('failure', 'recorded as failed', itemContext('cloudflare-security-review'))],
  },
  {
    name: 'a blocked entry fails its item with the fixed reason',
    world: withComments(comment('alice', record('release-review'), edited), passRecords[1]),
    final: 'failure',
    items: [status('failure', EDITED_TEXT, itemContext('release-review'))],
  },
  {
    name: 'a fail record of an account that is no recorder changes nothing',
    world: withComments(...passRecords, comment('frank', record('release-review', 'fail'))),
    final: 'success',
  },
  {
    name: 'an edited record of a recorder blocks its kind until a newer record follows',
    world: withComments(comment('alice', record('release-review'), edited), passRecords[1]),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  {
    name: 'an edited comment of a listed recorder blocks both kinds, whatever passes before it',
    world: withComments(...passRecords, comment('erin', record('cloudflare-security-review'), edited)),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  {
    name: 'an edited comment of a listed recorder without write access still blocks',
    world: withComments(...passRecords, comment('carol', record('release-review', 'fail'), edited)),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  {
    name: 'a newer fail whose marker an edit removed does not let the older passes count',
    world: withComments(...passRecords, comment('erin', 'Nothing to see here.', edited)),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  {
    name: 'a newer fail whose marker an edit broke does not let the older passes count',
    world: withComments(
      ...passRecords,
      comment('erin', '<!-- A38-RELEASE-RECORD:v1 {"kind":"release-review","head":"broken" -->', edited),
    ),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  {
    name: 'an App-posted comment of a listed recorder without a record blocks too',
    world: withComments(...passRecords, comment('alice', 'Posted through an App.', viaApp)),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  {
    name: "a recorder's newer records of both kinds lift their own block",
    world: withComments(
      comment('alice', record('release-review'), edited),
      comment('alice', record('release-review')),
      comment('alice', record('cloudflare-security-review')),
    ),
    final: 'success',
  },
  {
    name: "a recorder's newer record lifts their block only for its kind",
    world: withComments(
      comment('alice', record('release-review'), edited),
      comment('bob', record('cloudflare-security-review')),
      comment('alice', record('release-review')),
    ),
    final: 'failure',
    missing: `cloudflare-security-review: ${EDITED_TEXT}`,
  },
  {
    name: "another recorder's record does not lift a block",
    world: withComments(
      comment('alice', record('release-review')),
      comment('erin', 'edited', edited),
      comment('bob', record('cloudflare-security-review')),
    ),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  {
    name: 'a newer record of an account that is no recorder does not clear a block',
    world: withComments(
      comment('erin', 'edited', edited),
      comment('frank', record('release-review')),
      comment('bob', record('cloudflare-security-review')),
    ),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  {
    name: 'a newer fail record clears the block and fails its kind',
    world: withComments(
      comment('erin', 'edited', edited),
      comment('alice', record('release-review', 'fail')),
      comment('bob', record('cloudflare-security-review')),
    ),
    final: 'failure',
    missing: 'release-review failed',
  },
  {
    name: 'a newer record that was itself edited does not clear the block',
    world: withComments(
      comment('erin', 'edited', edited),
      comment('alice', record('release-review'), edited),
      comment('bob', record('cloudflare-security-review')),
    ),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  {
    name: 'a record between two blocking comments does not clear the newer block',
    world: withComments(
      comment('erin', 'edited once', edited),
      comment('alice', record('release-review')),
      comment('erin', 'edited again', edited),
      comment('bob', record('cloudflare-security-review')),
    ),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  // Review 2: only runs started by hand in this repository count.
  {
    name: 'a green pull_request run at the head does not count for a heavy suite',
    world: withRun('visual.yml', [run(300, { event: 'pull_request' })]),
    final: 'pending',
    missing: 'visual.yml',
  },
  {
    name: 'a green pull_request run before a failed dispatch run does not count',
    world: withRun('codeql.yml', [run(300, { event: 'pull_request' }), run(102, { conclusion: 'failure' })]),
    final: 'failure',
    missing: 'codeql.yml',
  },
  {
    name: 'a green pull_request run of the full-stack E2E with the right names does not count',
    world: change((w) => {
      w.runs['full-stack-e2e.yml'] = [run(301, { event: 'pull_request', display_title: stackTitle() })];
      w.jobs[301] = [job('Resolve heads'), job(stackJob())];
    }),
    final: 'pending',
    missing: 'full-stack-e2e.yml',
  },
  {
    name: 'a green pull_request run of the review bot with the right name does not count',
    world: change((w) => {
      w.runs['pr-review-bot.yml'] = [run(302, { event: 'pull_request', display_title: botTitle() })];
      w.jobs[302] = [job('review')];
    }),
    final: 'pending',
    missing: 'pr-review-bot.yml',
  },
  // Review 2: a permission answer of HTTP 404 is no write access; any other error stops the run.
  {
    name: 'a recorder GitHub answers with HTTP 404 has no write access',
    world: change((w) => w.fail.push([`repos/${REPO}/collaborators/alice/permission`, 'gh: Not Found (HTTP 404)'])),
    final: 'pending',
    missing: 'release-review',
  },
  {
    name: 'an HTTP 500 whose text holds 404 stops the run with the status error',
    world: change((w) =>
      w.fail.push([
        `repos/${REPO}/collaborators/alice/permission`,
        'gh: Server Error (HTTP 500): {"message":"upstream answered 404"}',
      ]),
    ),
    final: 'error',
    exit: 1,
  },
  // Review 2: a listed recorder's comment that names the marker where a record does not parse blocks both kinds.
  ...[
    ['an unclosed record', '<!-- A38-RELEASE-RECORD:v1 {"kind":"release-review" -->'],
    ['an unknown kind', record('release review')],
    ['a result other than pass or fail', record('release-review', 'PASS')],
    ['a head that is no string', '<!-- A38-RELEASE-RECORD:v1 {"kind":"release-review","head":7,"result":"pass"} -->'],
    ['a head that is no 40-character SHA', record('release-review', 'pass', 'abc123')],
    ['a mention of the marker without a record', 'See A38-RELEASE-RECORD:v1 above.'],
    ['an object without kind, head and result', '<!-- A38-RELEASE-RECORD:v1 {"a":[1]} -->'],
  ].map(([what, body]) => ({
    name: `a recorder comment with ${what} blocks both kinds`,
    world: withComments(...passRecords, comment('erin', body)),
    final: 'failure',
    missing: `release-review: ${MALFORMED_TEXT}`,
  })),
  {
    name: 'a marker the parser does not match next to valid records makes the whole comment malformed',
    world: withComments(
      comment(
        'alice',
        `${record('release-review')}\n<!-- A38-RELEASE-RECORD:v1 { -->\n${record('cloudflare-security-review')}`,
      ),
    ),
    final: 'failure',
    missing: `release-review: ${MALFORMED_TEXT}`,
  },
  {
    name: 'a marker the parser does not match next to valid records also blocks the records of others before it',
    world: withComments(
      ...passRecords,
      comment('erin', `${record('release-review')}\n<!-- A38-RELEASE-RECORD:v1 { -->`),
    ),
    final: 'failure',
    missing: `release-review: ${MALFORMED_TEXT}`,
  },
  // A record in a comment that also holds the A38 review marker is never skipped: of a listed recorder it blocks.
  {
    name: 'a record of a recorder in an A38 review comment blocks both kinds',
    world: withComments(
      ...passRecords,
      comment('erin', `<!-- A38-REVIEW:v1 -->\n{"head":"${HEAD}","defects":0}\n${record('release-review')}`),
    ),
    final: 'failure',
    missing: `release-review: ${REVIEW_TEXT}`,
  },
  {
    name: 'an A38 review comment of a recorder without a record blocks nothing',
    world: withComments(...passRecords, comment('erin', `<!-- A38-REVIEW:v1 -->\n{"head":"${HEAD}","defects":0}`)),
    final: 'success',
  },
  {
    name: 'a record in an A38 review comment of a stranger blocks nothing',
    world: withComments(
      ...passRecords,
      comment('mallory', `<!-- A38-REVIEW:v1 -->\n${record('release-review', 'fail')}`),
    ),
    final: 'success',
  },
  {
    name: "the recorder's newer records lift a record in a review comment",
    world: withComments(
      comment('alice', `<!-- A38-REVIEW:v1 -->\n${record('release-review')}`),
      comment('alice', record('release-review')),
      comment('alice', record('cloudflare-security-review')),
    ),
    final: 'success',
  },
  {
    name: 'a record in a review comment newer than an edit names the review comment',
    world: withComments(
      ...passRecords,
      comment('alice', 'x', edited),
      comment('erin', `<!-- A38-REVIEW:v1 -->\n${record('release-review')}`),
    ),
    final: 'failure',
    missing: `release-review: ${REVIEW_TEXT}`,
  },
  {
    name: 'a malformed record of a stranger blocks nothing',
    world: withComments(...passRecords, comment('mallory', '<!-- A38-RELEASE-RECORD:v1 {"kind" -->')),
    final: 'success',
  },
  {
    name: 'a well-formed record of a recorder for another head is ignored',
    world: withComments(...passRecords, comment('erin', record('release-review', 'fail', OLD))),
    final: 'success',
  },
  {
    name: "the recorder's newer records lift their malformed record",
    world: withComments(
      comment('erin', '<!-- A38-RELEASE-RECORD:v1 {"kind" -->'),
      comment('erin', record('release-review')),
      comment('erin', record('cloudflare-security-review')),
    ),
    final: 'success',
  },
  {
    name: "other recorders' records do not lift a malformed record",
    world: withComments(
      comment('erin', '<!-- A38-RELEASE-RECORD:v1 {"kind" -->'),
      comment('alice', record('release-review')),
      comment('bob', record('cloudflare-security-review')),
    ),
    final: 'failure',
    missing: `release-review: ${MALFORMED_TEXT}`,
  },
  {
    name: 'a malformed record newer than an edit names the malformed record',
    world: withComments(...passRecords, comment('alice', 'x', edited), comment('erin', 'A38-RELEASE-RECORD:v1 ?')),
    final: 'failure',
    missing: `release-review: ${MALFORMED_TEXT}`,
  },
  {
    name: 'an edit newer than a malformed record names the edit',
    world: withComments(...passRecords, comment('erin', 'A38-RELEASE-RECORD:v1 ?'), comment('alice', 'x', edited)),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  // Review 1 of 36b32eef: per recorder the newest clean record counts; a fail is never dropped by a block, and another
  // recorder's pass never overrides it.
  {
    name: 'an older clean fail stays after an unrelated edited comment and a newer pass of another recorder',
    world: withComments(
      comment('alice', record('release-review', 'fail')),
      comment('erin', 'unrelated', edited),
      comment('bob', record('release-review')),
      comment('bob', record('cloudflare-security-review')),
    ),
    final: 'failure',
    missing: 'release-review failed',
  },
  {
    name: 'a recorder corrects their own fail with a newer pass',
    world: withComments(
      comment('alice', record('release-review', 'fail')),
      comment('alice', record('release-review')),
      comment('bob', record('cloudflare-security-review')),
    ),
    final: 'success',
  },
  {
    name: "another recorder's pass does not override a fail",
    world: withComments(
      comment('alice', record('release-review', 'fail')),
      comment('bob', record('release-review')),
      comment('bob', record('cloudflare-security-review')),
    ),
    final: 'failure',
    missing: 'release-review failed',
  },
  {
    name: "a recorder's newer fail replaces their own pass",
    world: withComments(...passRecords, comment('alice', record('release-review', 'fail'))),
    final: 'failure',
    missing: 'release-review failed',
  },
  {
    name: 'an edited pass does not correct an older clean fail: it blocks',
    world: withComments(
      comment('alice', record('release-review', 'fail')),
      comment('alice', record('release-review'), edited),
      comment('bob', record('cloudflare-security-review')),
    ),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  {
    name: 'an App-posted pass does not correct an older clean fail: it blocks',
    world: withComments(
      comment('alice', record('release-review', 'fail')),
      comment('alice', record('release-review'), viaApp),
      comment('bob', record('cloudflare-security-review')),
    ),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  {
    name: "a recorder who edits their own fail away blocks: another recorder's pass does not pass",
    world: withComments(
      comment('alice', 'edited away', edited),
      comment('bob', record('release-review')),
      comment('bob', record('cloudflare-security-review')),
    ),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  {
    name: 'A fail, then B pass, then A edits the fail: the kind fails',
    world: withComments(
      comment('alice', record('release-review', 'fail'), edited),
      comment('bob', record('release-review')),
      comment('bob', record('cloudflare-security-review')),
    ),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  {
    name: 'a fail and a pass of one kind in one comment: the fail counts',
    world: withComments(
      comment('alice', `${record('release-review')}\n${record('release-review', 'fail')}`),
      passRecords[1],
    ),
    final: 'failure',
    missing: 'release-review failed',
  },
  {
    name: 'a fail beside a block: the fail decides the message',
    world: withComments(
      comment('alice', record('release-review', 'fail')),
      comment('erin', 'edited', edited),
      passRecords[1],
    ),
    final: 'failure',
    missing: 'release-review failed',
  },
  {
    name: 'an older fail record still fails its kind after newer passes',
    world: withComments(comment('erin', record('release-review', 'fail')), ...passRecords),
    final: 'failure',
    missing: 'release-review failed',
  },
  {
    name: 'an edited record of a stranger cannot block a release',
    world: withComments(...passRecords, comment('mallory', record('cloudflare-security-review', 'fail'), edited)),
    final: 'success',
  },
  {
    name: 'an edited record of a writer who is no recorder cannot block a release',
    world: withComments(...passRecords, comment('frank', record('release-review'), edited)),
    final: 'success',
  },
  {
    name: 'a record posted through an App by an account that is no recorder cannot block a release',
    world: withComments(
      ...passRecords,
      comment('dfx-agent[bot]', record('release-review'), { ...bot('dfx-agent[bot]'), ...viaApp }),
    ),
    final: 'success',
  },
  {
    name: 'an App-posted record of a stranger does not count either',
    world: withComments(
      passRecords[1],
      comment('dfx-agent[bot]', record('release-review'), { ...bot('dfx-agent[bot]'), ...viaApp }),
    ),
    final: 'pending',
    missing: 'release-review',
  },
  {
    name: 'a user record posted through an App blocks its kind',
    world: withComments(comment('alice', record('release-review'), viaApp), passRecords[1]),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  {
    name: 'an edited comment of a recorder blocks whatever head it names',
    world: withComments(...passRecords, comment('alice', record('release-review', 'pass', OLD), edited)),
    final: 'failure',
    missing: `release-review: ${EDITED_TEXT}`,
  },
  {
    name: 'a record of a bot account without an App does not count: pending',
    world: withComments(comment('erin', record('release-review'), bot('erin')), passRecords[1]),
    final: 'pending',
    missing: 'release-review',
  },
  {
    name: 'a record of a recorder with read access does not count: pending',
    world: withComments(comment('carol', record('release-review')), passRecords[1]),
    final: 'pending',
    missing: 'release-review',
  },
  {
    name: 'a record of an account with write access that is no recorder does not count: pending',
    world: withComments(comment('frank', record('release-review')), passRecords[1]),
    final: 'pending',
    missing: 'release-review',
  },
  {
    name: 'a record of an account with no access does not count: pending',
    world: change((w) => {
      w.comments = [comment('ghost', record('release-review')), passRecords[1]];
      w.recorders = '["ghost", "bob"]';
    }),
    final: 'pending',
    missing: 'release-review',
  },
  { name: 'recorders as a comma-separated list pass', world: withRecorders(' alice , bob '), final: 'success' },
  { name: 'recorders compare without case', world: withRecorders('["Alice", "BOB"]'), final: 'success' },
  ...[
    ['unset recorders let no record count', undefined],
    ['empty recorders let no record count', ''],
    ['an empty recorder list lets no record count', '[]'],
    ['malformed recorder JSON lets no record count', '["alice", "bob"'],
    ['a recorder JSON object lets no record count', '{"alice": true, "bob": true}'],
    ['a recorder entry that is no string spoils the list', '["alice", "bob", 7]'],
    ['a recorder entry that is no login spoils the list', '["alice", "bob", "x y"]'],
    ['an empty entry spoils a comma-separated list', 'alice,,bob'],
    ['a bot entry spoils a comma-separated list', 'alice,bob,dfx-agent[bot]'],
  ].map(([name, recorders]) => ({
    name,
    world: withRecorders(recorders),
    final: 'pending',
    items: [
      status('pending', NOT_RECORDED_TEXT, itemContext('release-review')),
      status('pending', NOT_RECORDED_TEXT, itemContext('cloudflare-security-review')),
    ],
  })),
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
    missing: `release-review: ${MALFORMED_TEXT}`,
  },
  { name: 'a release pull request without records is pending', world: withComments(), final: 'pending' },
  // The release pull request's own pull_request run: it fails on a real failure of the gate and on an error; pending
  // and success end it normally. The verdict is the status `release gate`, never the run: a pending gate publishes its
  // pending statuses and ends without cancelling itself, waiting or failing, so it shows no false red (#2213).
  {
    name: 'a failing gate fails the job on a pull_request event',
    world: withComments(...passRecords, comment('alice', record('release-review', 'fail'))),
    event: 'pull_request',
    final: 'failure',
    exit: 1,
  },
  {
    name: 'mixed: a pending item next to a failed one fails the pull_request run with the overall status failure',
    world: change((w) => {
      w.runs['visual.yml'] = [];
      w.runs['codeql.yml'] = [run(102, { conclusion: 'failure' })];
    }),
    event: 'pull_request',
    final: 'failure',
    exit: 1,
    items: [
      status('pending', startText('visual.yml'), itemContext('visual.yml')),
      status('failure', 'failed: failure; start a new run by hand', itemContext('codeql.yml'), runUrl(102)),
    ],
  },
  ...['issue_comment', 'workflow_run', 'schedule', 'workflow_dispatch', 'pull_request'].map((event) => ({
    name: `a pending gate on ${event} publishes its pending statuses and ends normally: exit 0`,
    world: withComments(),
    event,
    final: 'pending',
    description: 'waiting for: release review, Cloudflare security review',
    items: [
      status('pending', NOT_RECORDED_TEXT, itemContext('release-review')),
      status('pending', NOT_RECORDED_TEXT, itemContext('cloudflare-security-review')),
    ],
  })),
  {
    name: 'a pending gate with every item pending publishes every status on its pull_request run and ends normally',
    world: change((w) => {
      w.runs = {};
      w.comments = [];
    }),
    event: 'pull_request',
    final: 'pending',
    posts: 1 + ITEM_CONTEXTS.length,
    items: [
      ...SUITES.map((suite) => status('pending', startText(suite), itemContext(suite))),
      ...Object.keys(KIND_NAMES).map((kind) => status('pending', NOT_RECORDED_TEXT, itemContext(kind))),
    ],
  },
  {
    name: 'a heavy suite still running ends the pull_request run normally too',
    world: withRun('visual.yml', [run(101, { status: 'in_progress', conclusion: null })]),
    event: 'pull_request',
    final: 'pending',
    items: [status('pending', 'running (attempt 1)', itemContext('visual.yml'), runUrl(101))],
  },
  {
    name: 'a passing gate ends the pull_request run green',
    world: passingWorld(),
    event: 'pull_request',
    final: 'success',
  },
  {
    name: 'an error while judging on a pull_request event sets the status error and fails the run',
    world: change((w) => w.fail.push(`repos/${REPO}/issues/${PR}/comments?per_page=100`)),
    event: 'pull_request',
    final: 'error',
    exit: 1,
  },
  ...['issue_comment', 'schedule'].map((event) => ({
    name: `a failing gate on ${event} only posts statuses: exit 0`,
    world: withComments(...passRecords, comment('alice', record('release-review', 'fail'))),
    event,
    final: 'failure',
  })),
  {
    name: 'a run whose RUN_ID is no number judges nothing',
    world: passingWorld(),
    env: { RUN_ID: 'x', RUN_URL: `https://github.com/${REPO}/actions/runs/x` },
    final: 'none',
    exit: 1,
    requests: 0,
  },
  {
    name: 'a run whose RUN_URL names another run judges nothing',
    world: passingWorld(),
    env: { RUN_URL: `https://github.com/${REPO}/actions/runs/2` },
    final: 'none',
    exit: 1,
    requests: 0,
  },
  {
    name: 'a pull request from another branch gets no status',
    world: change((w) => (w.pull.head.ref = 'feature')),
    final: 'none',
  },
  {
    name: 'a same-repository branch Staging into main fails its pull_request run without a status',
    world: change((w) => (w.pull.head.ref = 'Staging')),
    event: 'pull_request',
    final: 'none',
    exit: 1,
  },
  {
    name: 'a branch STAGING into main fails its pull_request run without a status',
    world: change((w) => (w.pull.head.ref = 'STAGING')),
    event: 'pull_request',
    final: 'none',
    exit: 1,
  },
  {
    name: 'a case variant of the release pull request gets no status on a comment and the run ends',
    world: change((w) => (w.pull.head.ref = 'Staging')),
    final: 'none',
  },
  {
    name: 'a pull request into another base gets no status',
    world: change((w) => (w.pull.base.ref = 'staging')),
    final: 'none',
  },
  { name: 'a closed pull request gets no status', world: change((w) => (w.pull.state = 'closed')), final: 'none' },
  {
    name: 'a pull request from a fork gets no status',
    world: change((w) => (w.pull.head.repo.full_name = 'someone/app')),
    final: 'none',
  },
  {
    name: 'a number that is no pull request number makes no request and fails',
    world: passingWorld(),
    number: '0',
    final: 'none',
    exit: 1,
    requests: 0,
  },
  {
    name: 'an error while reading a heavy run sets the status error and fails',
    world: change((w) =>
      w.fail.push(
        `repos/${REPO}/actions/workflows/visual.yml/runs?head_sha=${HEAD}&event=workflow_dispatch&per_page=100`,
      ),
    ),
    final: 'error',
    exit: 1,
  },
  {
    name: 'an error while reading the jobs of a heavy run sets the status error and fails',
    world: change((w) => w.fail.push(`repos/${REPO}/actions/runs/101/jobs?filter=latest&per_page=100`)),
    final: 'error',
    exit: 1,
  },
  {
    name: 'an error while reading a permission sets the status error and fails',
    world: change((w) => w.fail.push(`repos/${REPO}/collaborators/alice/permission`)),
    final: 'error',
    exit: 1,
  },
  {
    name: 'an error while reading the comments sets the status error and fails',
    world: change((w) => w.fail.push(`repos/${REPO}/issues/${PR}/comments?per_page=100`)),
    final: 'error',
    exit: 1,
  },
  // A status is posted only when its state, text or link differs from the newest status of its context on the commit.
  {
    name: 'unchanged statuses are not posted again',
    world: change((w) => (w.statuses = passingStatuses())),
    final: 'unchanged',
    posts: 0,
  },
  {
    name: 'an unchanged overall verdict is not posted again, a changed item is',
    world: change((w) => (w.statuses = [status('success', SUCCESS_TEXT)])),
    final: 'unchanged',
    posts: ITEM_CONTEXTS.length,
  },
  {
    name: 'an unchanged pending verdict is not posted again',
    world: change((w) => {
      w.comments = [];
      w.statuses = [status('pending', 'waiting for: release review, Cloudflare security review')];
    }),
    final: 'unchanged',
  },
  {
    name: 'a description cut to 140 characters that is unchanged is not posted again',
    world: change((w) => {
      w.runs = {};
      w.comments = [];
      w.statuses = [
        status(
          'pending',
          `waiting for: ${[...Object.values(SUITE_NAMES), ...Object.values(KIND_NAMES)].join(', ')}`.slice(0, 140),
        ),
      ];
    }),
    final: 'unchanged',
  },
  {
    name: 'a changed verdict is posted',
    world: change((w) => (w.statuses = [status('pending', 'waiting for: release review')])),
    final: 'success',
  },
  // The link is compared only where it is the item's own (the run that decides a heavy suite); a link to the gate's own
  // run (overall, not started, records) changes with every run and is not compared.
  {
    name: 'statuses that link an earlier run of the gate are not posted again',
    world: change((w) => {
      w.statuses = passingStatuses().map((s) => (s.target_url === RUN_URL ? { ...s, target_url: runUrl(7) } : s));
    }),
    final: 'unchanged',
    posts: 0,
  },
  {
    name: 'a not started item that links an earlier run of the gate is not posted again',
    world: change((w) => {
      w.runs['visual.yml'] = [];
      w.statuses = [status('pending', startText('visual.yml'), itemContext('visual.yml'), runUrl(7))];
    }),
    final: 'pending',
    notPosted: [itemContext('visual.yml')],
  },
  {
    name: 'a running item that links a run that no longer decides is posted with the deciding run',
    world: change((w) => {
      w.runs['visual.yml'] = [run(201, { status: 'in_progress', conclusion: null })];
      w.statuses = [status('pending', 'running (attempt 1)', itemContext('visual.yml'), runUrl(101))];
    }),
    final: 'pending',
    items: [status('pending', 'running (attempt 1)', itemContext('visual.yml'), runUrl(201))],
  },
  {
    name: 'a failed item that links a run that no longer decides is posted with the deciding run',
    world: change((w) => {
      w.runs['visual.yml'] = [run(201, { conclusion: 'failure' })];
      w.statuses = [
        status('failure', 'failed: failure; start a new run by hand', itemContext('visual.yml'), runUrl(101)),
      ];
    }),
    final: 'failure',
    items: [status('failure', 'failed: failure; start a new run by hand', itemContext('visual.yml'), runUrl(201))],
  },
  {
    name: 'an item with the same state and text but the link of another run is posted again',
    world: change((w) => {
      w.statuses = passingStatuses().map((s) =>
        s.context === itemContext('visual.yml') ? { ...s, target_url: runUrl(7) } : s,
      );
    }),
    final: 'unchanged',
    posts: 1,
    items: [status('success', PASSED_TEXT, itemContext('visual.yml'), runUrl(101))],
  },
  {
    name: 'only the newest status of the context counts',
    world: change((w) => (w.statuses = [status('failure', 'failed: x'), status('success', SUCCESS_TEXT)])),
    final: 'success',
  },
  {
    name: 'a status of another context does not count',
    world: change((w) => (w.statuses = [{ ...status('success', SUCCESS_TEXT), context: 'Build and test' }])),
    final: 'success',
  },
  {
    name: 'the same text with another state is posted',
    world: change((w) => (w.statuses = [status('failure', SUCCESS_TEXT)])),
    final: 'success',
  },
  {
    name: 'the same state with another text is posted',
    world: change((w) => (w.statuses = [status('success', 'an older text')])),
    final: 'success',
  },
  {
    name: 'an unchanged error is not posted again',
    world: change((w) => {
      w.fail.push(`repos/${REPO}/issues/${PR}/comments?per_page=100`);
      w.statuses = [status('error', ERROR_TEXT)];
    }),
    final: 'unchanged',
    exit: 1,
  },
  {
    name: 'an error replaces an earlier success',
    world: change((w) => {
      w.fail.push(`repos/${REPO}/issues/${PR}/comments?per_page=100`);
      w.statuses = [status('success', SUCCESS_TEXT)];
    }),
    final: 'error',
    exit: 1,
  },
  // The old status `Release gate (main)`: no rule may require it any more, but a success of it left on the judged head
  // could still read as a pass, so only a success gets it once as error, whatever the gate judges now. Any other state
  // stays as it is: a pending or failed legacy status is never turned red (no legacy false red).
  {
    name: 'an old Release gate (main) = success on the head is set to error once',
    world: change((w) => (w.statuses = [status('success', SUCCESS_TEXT, OLD_CONTEXT)])),
    final: 'success',
    retire: true,
  },
  {
    name: 'an old Release gate (main) = success behind a newer status of another context is set to error',
    world: change((w) => {
      w.comments = [];
      w.statuses = [status('error', ERROR_TEXT), status('success', SUCCESS_TEXT, OLD_CONTEXT)];
    }),
    final: 'pending',
    retire: true,
  },
  ...['pending', 'failure'].map((state) => ({
    name: `an old Release gate (main) = ${state} is left as it is: no legacy false red`,
    world: change((w) => {
      w.comments = [];
      w.statuses = [status(state, 'set before', OLD_CONTEXT)];
    }),
    event: 'pull_request',
    final: 'pending',
    notPosted: [OLD_CONTEXT],
  })),
  {
    name: 'an old Release gate (main) that is already error is not posted again, whatever its text',
    world: change((w) => (w.statuses = [status('error', 'set by hand', OLD_CONTEXT)])),
    final: 'success',
  },
  // On a pull_request event the job never ends green without a passing judgement.
  {
    name: 'a closed pull request fails its pull_request run without a status',
    world: change((w) => (w.pull.state = 'closed')),
    event: 'pull_request',
    final: 'none',
    exit: 1,
  },
  {
    name: 'a pull request into staging fails its pull_request run without a status',
    world: change((w) => (w.pull.base.ref = 'staging')),
    event: 'pull_request',
    final: 'none',
    exit: 1,
  },
  {
    name: 'a pull request from a fork fails its pull_request run without a status',
    world: change((w) => (w.pull.head.repo.full_name = 'someone/app')),
    event: 'pull_request',
    final: 'none',
    exit: 1,
  },
];

// Whether a case holds for a script, with the reason when it does not.
const caseOptions = (c, script) => ({
  number: c.number ?? String(PR),
  event: c.event ?? 'issue_comment',
  prHead: c.prHead,
  env: c.env ?? {},
  script,
});
export const check = (c, script) => judge(c, runGate(c.world, caseOptions(c, script)));
const checkAsync = async (c, script) => judge(c, await runGateAsync(c.world, caseOptions(c, script)));
// `missing` of a case: the item that is not success, and what it must say when that is fixed.
function missingItem(missing) {
  if (missing in SUITE_NAMES) return { context: itemContext(missing), name: SUITE_NAMES[missing] };
  const m = /^(release-review|cloudflare-security-review)(?: (failed)|: (.+))?$/.exec(missing);
  if (!m) throw new Error(`a case names an unknown missing item: ${missing}`);
  return {
    context: itemContext(m[1]),
    name: KIND_NAMES[m[1]],
    state: m[2] || m[3] ? 'failure' : undefined,
    description: m[2] ? 'recorded as failed' : m[3],
  };
}
function judge(c, got) {
  const expectedExit = c.exit ?? 0;
  const problems = [];
  if (got.status !== expectedExit) problems.push(`exit ${got.status}, expected ${expectedExit}`);
  const contexts = [CONTEXT, ...ITEM_CONTEXTS, OLD_CONTEXT];
  for (const s of got.statuses) {
    if (!contexts.includes(s.context)) problems.push(`a status with another context: ${s.context}`);
    if (/a38/i.test(s.context)) problems.push(`a context names the protocol's code name: ${s.context}`);
    if (s.sha !== HEAD) problems.push('a status on another commit');
    if (!SAFE_TEXT.test(s.description ?? '') || s.description.length > 140) {
      problems.push(`a description that is not fixed text of at most 140 characters: ${JSON.stringify(s.description)}`);
    }
    if (
      s.target_url !== RUN_URL &&
      !/^https:\/\/github\.com\/DFXswiss\/app\/actions\/runs\/[0-9]+$/.test(s.target_url)
    ) {
      problems.push(`a link that is no run of this repository: ${s.target_url}`);
    }
  }
  const byContext = (context) => got.statuses.filter((s) => s.context === context);
  for (const context of contexts) {
    if (byContext(context).length > 1) problems.push(`${context} was posted ${byContext(context).length} times`);
  }
  // The old required status: only ever set to error with its fixed text and the gate's run, and only where a case says.
  const old = byContext(OLD_CONTEXT);
  for (const s of old) {
    if (s.state !== 'error' || s.description !== REPLACED_TEXT || s.target_url !== RUN_URL) {
      problems.push(
        `the old status ${OLD_CONTEXT} was set otherwise than to error "${REPLACED_TEXT}": ${JSON.stringify(s)}`,
      );
    }
  }
  if (c.retire && old.length !== 1) problems.push(`the old status ${OLD_CONTEXT} was not set to error once`);
  if (!c.retire && old.length > 0) problems.push(`the old status ${OLD_CONTEXT} was posted: ${JSON.stringify(old)}`);
  const overall = byContext(CONTEXT)[0];
  if (c.final === 'none') {
    if (got.statuses.length > 0) problems.push(`statuses were set: ${JSON.stringify(got.statuses)}`);
  } else if (c.final === 'unchanged') {
    if (overall) problems.push(`the overall status was posted again: ${JSON.stringify(overall)}`);
  } else {
    if (overall?.state !== c.final) problems.push(`the overall status is ${overall?.state}, expected ${c.final}`);
    if (c.description !== undefined && overall?.description !== c.description) {
      problems.push(`the overall description is "${overall?.description}", expected "${c.description}"`);
    }
    // The overall status follows its items: success only when all are success, failure when one is failure.
    const items = ITEM_CONTEXTS.map((context) => byContext(context)[0]);
    if (overall && overall.state !== 'error' && items.every(Boolean)) {
      const expected = items.every((s) => s.state === 'success')
        ? 'success'
        : items.some((s) => s.state === 'failure')
          ? 'failure'
          : 'pending';
      if (overall.state !== expected)
        problems.push(`the overall status is ${overall.state}, its items say ${expected}`);
    }
  }
  if (c.missing) {
    const want = missingItem(c.missing);
    const item = byContext(want.context)[0];
    if (!item || item.state === 'success') problems.push(`${want.context} is ${item?.state ?? 'not posted'}`);
    if (want.state && item?.state !== want.state)
      problems.push(`${want.context} is ${item?.state}, expected ${want.state}`);
    if (want.description && item?.description !== want.description) {
      problems.push(`${want.context} says "${item?.description}", expected "${want.description}"`);
    }
    if (overall && overall.state !== 'error' && !String(overall.description).includes(want.name)) {
      problems.push(`the overall description "${overall.description}" does not name ${want.name}`);
    }
  }
  for (const want of c.items ?? []) {
    const item = byContext(want.context)[0];
    for (const key of ['state', 'description', 'target_url']) {
      if (item?.[key] !== want[key])
        problems.push(`${want.context} ${key} is "${item?.[key]}", expected "${want[key]}"`);
    }
  }
  for (const context of c.notPosted ?? []) {
    if (byContext(context).length > 0)
      problems.push(`${context} was posted again: ${JSON.stringify(byContext(context))}`);
  }
  if (c.posts !== undefined && got.statuses.length !== c.posts) {
    problems.push(`${got.statuses.length} statuses posted, expected ${c.posts}`);
  }
  // The only request that writes is a commit status: no run cancels itself (or any run) and none waits.
  const posts = got.requests.filter(([method]) => method !== 'GET');
  if (posts.some(([method, target]) => method !== 'POST' || !/^repos\/[^/]+\/[^/]+\/statuses\//.test(target))) {
    problems.push(`a request that writes no status, or a wait: ${JSON.stringify(posts)}`);
  }
  if (got.requests.some(([, target]) => /\/cancel\b/.test(target))) problems.push('the run cancelled a run');
  // The overall status is the last status the run posts: every item is published before it.
  if (overall && got.statuses.at(-1)?.context !== CONTEXT) {
    problems.push(`the overall status was not the last status posted: ${JSON.stringify(got.statuses.at(-1))}`);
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

// The job resolve: the pull request of the event, or else the open release pull request staging -> main of this
// repository found through the API; a value that is no number fails it.
export const RESOLVE_CASES = [
  { name: 'the number of the event', world: passingWorld(), pr: String(PR), numbers: [PR], requests: 0 },
  { name: 'without a number, the open release pull request', world: passingWorld(), pr: '', numbers: [PR] },
  {
    name: 'without a number, only staging of this repository',
    world: change(
      (w) =>
        (w.list = [
          { number: 5, head: { ref: 'feature', repo: { full_name: REPO } } },
          { number: 6, head: { ref: 'staging', repo: { full_name: 'someone/app' } } },
          { number: PR, head: { ref: 'staging', repo: { full_name: REPO } } },
        ]),
    ),
    pr: '',
    numbers: [PR],
  },
  { name: 'nothing open, nothing to judge', world: change((w) => (w.list = [])), pr: '', numbers: [] },
  { name: 'a value that is no pull request number fails', world: passingWorld(), pr: '0', exit: 1, requests: 0 },
  { name: 'a value with letters fails', world: passingWorld(), pr: '18a63', exit: 1, requests: 0 },
  { name: 'an error of the list fails', world: change((w) => w.fail.push(LIST)), pr: '', exit: 1 },
];

export function checkResolve(c, script = resolveScript()) {
  const got = runScript(script, c.world, { PR: c.pr });
  const problems = [];
  const expectedExit = c.exit ?? 0;
  if (got.status !== expectedExit) problems.push(`exit ${got.status}, expected ${expectedExit}`);
  if (c.numbers !== undefined && got.outputs.trim() !== `numbers=${JSON.stringify(c.numbers)}`) {
    problems.push(`outputs ${JSON.stringify(got.outputs)}, expected numbers=${JSON.stringify(c.numbers)}`);
  }
  if (c.requests !== undefined && got.requests.length !== c.requests) {
    problems.push(`${got.requests.length} requests, expected ${c.requests}`);
  }
  if (got.statuses.length > 0) problems.push('resolve set a status');
  return { ok: problems.length === 0, problems, got };
}

for (const c of RESOLVE_CASES) {
  test(`release gate resolve: ${c.name}`, () => {
    const { ok, problems, got } = checkResolve(c);
    assert.ok(ok, `${problems.join('; ')}\n${got.out}`);
  });
}

test('release gate: the descriptions fit a commit status (140 characters)', () => {
  const waiting = runGate(change((w) => (w.runs = {})));
  for (const status of waiting.statuses) assert.ok(status.description.length <= 140, status.description);
  assert.equal(waiting.statuses.at(-1).context, CONTEXT);
  assert.ok(waiting.statuses.at(-1).description.startsWith('waiting for: '));
  const failing = runGate(
    change((w) => {
      for (const file of HEAVY) w.runs[file] = [run(500, { conclusion: 'failure', display_title: TITLES[file] })];
      w.comments = [comment('alice', record('release-review', 'fail')), comment('bob', 'x', edited)];
    }),
  );
  for (const status of failing.statuses) assert.ok(status.description.length <= 140, status.description);
  assert.equal(failing.statuses.at(-1).state, 'failure');
  assert.ok(failing.statuses.at(-1).description.startsWith('failed: Full-stack E2E, Visual regression'));
});

test('release gate: a description over 140 characters is cut, and the cut text counts as unchanged', () => {
  const world = change((w) => {
    w.runs = {};
    w.comments = [];
  });
  const first = runGate(world);
  const posted = first.statuses.at(-1);
  assert.equal(posted.context, CONTEXT);
  assert.equal(posted.state, 'pending');
  assert.equal(posted.description.length, 140);
  const again = runGate({
    ...world,
    statuses: first.statuses.map((s) => status(s.state, s.description, s.context, s.target_url)),
  });
  assert.deepEqual(again.statuses, []);
});

test('release gate: no status context, workflow name or job name of the gate names the protocol code', () => {
  const workflow = parse(GATE_YML);
  assert.equal(workflow.name, 'release gate');
  for (const job of Object.values(workflow.jobs)) assert.doesNotMatch(job.name, /a38/i);
  for (const context of [CONTEXT, ...ITEM_CONTEXTS]) assert.doesNotMatch(context, /a38/i);
  // No job is named like a status of the gate: a skipped job would report success under that name.
  for (const job of Object.values(workflow.jobs)) assert.ok(![CONTEXT, ...ITEM_CONTEXTS].includes(job.name.trim()));
});

test('release gate: it starts no workflow, checks out nothing and reads the recorders only from the variable', () => {
  // `gh workflow run` appears only as the text of the hint a pending item shows (`start="gh workflow run ..."`).
  const hint = /^\s*start="gh workflow run \$\{file\} --ref staging"$/m;
  assert.match(gateScript(), hint);
  // `.github/` appears only in the one read of full-stack-e2e.yml at the head through the contents API (whether it
  // declares the input switch_set), never as a path of a checkout.
  const stackRead =
    /^\s*stack="\$\(gh api "repos\/\$\{REPO\}\/contents\/\.github\/workflows\/full-stack-e2e\.yml\?ref=\$\{head\}"\)"$/m;
  assert.match(gateScript(), stackRead);
  for (const script of [resolveScript(), gateScript().replace(hint, '').replace(stackRead, '')]) {
    assert.doesNotMatch(
      script,
      /gh\s+workflow\s+run|\/dispatches|gh\s+run\s+(rerun|cancel)|git\s+(clone|checkout|fetch)/,
    );
    // No run cancels itself or any other run, and none waits or times itself (#2213).
    assert.doesNotMatch(script, /\/cancel\b|\/force-cancel\b|\brerun\b|\bsleep\b|date \+%s/);
    assert.doesNotMatch(script, /recorders\.(json|txt|ya?ml)|GITHUB_WORKSPACE|\.github\//);
  }
  const workflow = parse(GATE_YML);
  // It reads and writes commit statuses only: no right on runs (actions), which only a self-cancel needed.
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(workflow.jobs.resolve.permissions, { 'pull-requests': 'read' });
  assert.deepEqual(workflow.jobs.evaluate.permissions, {
    contents: 'read',
    issues: 'read',
    'pull-requests': 'read',
    statuses: 'write',
  });
  assert.equal(workflow.jobs.evaluate.steps[0].env.RECORDERS, '${{ vars.A38_RELEASE_RECORDERS }}');
  assert.equal(workflow.jobs.resolve.steps.length, 1);
  assert.equal(workflow.jobs.evaluate.steps.length, 1);
});

// The run names and the summary job name the gate reads come from these templates; the release gates of the other
// repositories read the same run (also through the log line of "Resolve heads", which stays as it is).
const readWorkflowFile = (file) => fs.readFileSync(new URL(`.github/workflows/${file}`, root), 'utf8');
const render = (template, values) =>
  template.replace(/\$\{\{\s*([\w.]+)(?:\s*\|\|\s*'-')?\s*\}\}/g, (_m, name) => values[name] || '-');

test('release gate: the run names and the summary job it reads are those of the heavy workflows', () => {
  const stackText = readWorkflowFile('full-stack-e2e.yml');
  const stack = parse(stackText);
  assert.equal(
    stack['run-name'],
    "Full-stack E2E (branch ${{ inputs.branch }}, app ${{ inputs.app || '-' }}, wallet-api ${{ inputs.wallet_api || '-' }}, front-api ${{ inputs.front_api || '-' }}, backend ${{ inputs.backend || '-' }})",
  );
  assert.equal(
    stack.jobs.result.name,
    'Full-stack E2E (branch ${{ needs.heads.outputs.branch }}, app ${{ needs.heads.outputs.app }}, api ${{ needs.heads.outputs.api }}, wallet-api ${{ needs.heads.outputs.wallet_api }}, front-api ${{ needs.heads.outputs.front_api }})',
  );
  assert.ok(
    stackText.includes(
      'echo "Branch ${BRANCH}: app ${app}, API ${api}, wallet-api ${wallet_api}, front-api ${front_api}"',
    ),
    'the log line of Resolve heads stays as it is',
  );
  assert.equal(render(stack['run-name'], { 'inputs.branch': 'staging' }), stackTitle());
  assert.equal(
    render(stack['run-name'], { 'inputs.branch': 'staging', 'inputs.app': HEAD }),
    stackTitle({ app: HEAD }),
  );
  assert.equal(
    render(stack.jobs.result.name, {
      'needs.heads.outputs.branch': 'staging',
      'needs.heads.outputs.app': HEAD,
      'needs.heads.outputs.api': 'a'.repeat(40),
      'needs.heads.outputs.wallet_api': 'b'.repeat(40),
      'needs.heads.outputs.front_api': 'e'.repeat(40),
    }),
    stackJob(),
  );
  const bot = parse(readWorkflowFile('pr-review-bot.yml'));
  assert.equal(bot['run-name'], 'PR Review Bot #${{ inputs.pr_number }} into ${{ inputs.base_ref }}');
  assert.equal(render(bot['run-name'], { 'inputs.pr_number': String(PR), 'inputs.base_ref': 'main' }), botTitle());
});

// "Resolve heads" of full-stack-e2e.yml refuses an override of exactly '-', which the run name could not tell from an
// empty one, before it reads the key or resolves anything.
test('release gate: the full-stack run refuses an override of exactly "-"', () => {
  const step = parse(readWorkflowFile('full-stack-e2e.yml')).jobs.heads.steps.find(
    (s) => s.name === 'Resolve the four commits',
  );
  const runHeads = (overrides) =>
    spawnSync('bash', ['-c', step.run], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        BRANCH: 'staging',
        APP: '',
        WALLET_API: '',
        FRONT_API: '',
        BACKEND: '',
        KEY: '',
        GH_TOKEN: '',
        ...overrides,
      },
    });
  const REFUSED = "An override of exactly '-' is not allowed";
  for (const name of ['APP', 'WALLET_API', 'FRONT_API', 'BACKEND']) {
    const got = runHeads({ [name]: '-' });
    assert.equal(got.status, 1, name);
    assert.match(got.stdout, new RegExp(REFUSED), name);
  }
  // Without '-' the step goes on to the next check (here the missing key), so the refusal is the override's.
  for (const value of ['', '--', 'staging', 'a-b']) {
    const got = runHeads({ APP: value });
    assert.doesNotMatch(got.stdout, new RegExp(REFUSED), value);
    assert.match(got.stdout, /E2E_API_CHECKOUT_KEY is not available/, value);
  }
});

// Each mutation removes or widens one condition of the job evaluate; at least one case must fail on it.
export const MUTATIONS = [
  ...HEAVY.map((file) => [
    `the heavy suite ${file}`,
    `heavy='${HEAVY.join(' ')}'`,
    `heavy='${HEAVY.filter((f) => f !== file).join(' ')}'`,
  ]),
  ['the app commit of the full-stack run', `if [ "$file" = 'full-stack-e2e.yml' ] && ! jq`, 'if false && ! jq'],
  [
    'the branch in the summary job of the full-stack run',
    '.name | startswith($prefix)',
    '.name | contains($prefix | sub("^Full-stack E2E \\\\(branch staging, "; ""))',
  ],
  ['the run names of the full-stack run', 'full-stack-e2e.yml)\n', 'full-stack-e2e-unknown.yml)\n'],
  ['the switch set prd of the full-stack run', 'suites="${suites} full-stack-e2e.yml:prd"', 'true'],
  // The guard of the set prd: required only once full-stack-e2e.yml at the head declares the input switch_set.
  ['the guard of the switch set prd', 'if [ "$prd_required" = true ]; then', 'if true; then'],
  ['the input switch_set makes the set prd required', '  prd_required=true\n', '  true\n'],
  ['the trigger of the input switch_set', 'name[2] == "workflow_dispatch" && ', ''],
  ['the inputs of the input switch_set', 'name[3] == "inputs" && ', ''],
  ['the depth of the input switch_set', 'depth == 4 && ', ''],
  ['the indentation of a key', 'while (depth > 0 && indent <= ind[depth]) depth--', 'depth = 0'],
  ['only key lines', '  if (key !~ /^[A-Za-z_][A-Za-z0-9_-]*:([ \\t]|$)/) next\n', ''],
  [
    'a read error of full-stack-e2e.yml stops the run',
    'stack="$(gh api "repos/${REPO}/contents/.github/workflows/full-stack-e2e.yml?ref=${head}")"',
    'stack="$(gh api "repos/${REPO}/contents/.github/workflows/full-stack-e2e.yml?ref=${head}" || true)"',
  ],
  [
    'the head of the read of full-stack-e2e.yml',
    'full-stack-e2e.yml?ref=${head}")"',
    'full-stack-e2e.yml?ref=staging")"',
  ],
  [
    'only a base64 file of full-stack-e2e.yml',
    'then .content else error("full-stack-e2e.yml is no base64 file") end',
    'then .content else "" end',
  ],
  [
    'the note of the set prd in the overall text',
    "prd_note='; prd set not required yet: no switch_set input'",
    "prd_note=''",
  ],
  [
    'the note of the set prd in a pending overall text',
    '"waiting for: ${waiting}${prd_note}"',
    '"waiting for: ${waiting}"',
  ],
  ['the run name suffix of the switch set prd', "suffix=' switch set prd'", "suffix=''"],
  [
    'the suffix of the run name without an app override',
    'backend -)\\($suffix)", "Full-stack',
    'backend -)", "Full-stack',
  ],
  ['the suffix of the run name with the app override', 'backend -)\\($suffix)"]', 'backend -)"]'],
  [
    'the switch set in the start of the switch set prd',
    '[ -z "$suffix" ] || start="${start} -f switch_set=prd"',
    'true',
  ],
  ['the item name of the switch set prd', "full-stack-e2e.yml:prd) echo 'Full-stack E2E (switch set prd)' ;;", ''],
  ['the run name of the review bot', 'pr-review-bot.yml)\n', 'pr-review-bot-unknown.yml)\n'],
  ['the run name filter', ' and ($titles == null or (.display_title as $t | $titles | any(.[]; . == $t)))', ''],
  [
    'the head of a pull_request event',
    `if [ "$EVENT" = 'pull_request' ] && [ "$head" != "\${PR_HEAD:-}" ]; then`,
    'if false; then',
  ],
  [
    'the skipped jobs',
    'all(.jobs[]; .conclusion == "success")',
    'all(.jobs[]; .conclusion == "success" or .conclusion == "skipped")',
  ],
  ['the neutral jobs', 'all(.jobs[]; .conclusion == "success")', 'all(.jobs[]; .conclusion != "failure")'],
  ['a run without jobs', '(.jobs | length) > 0 and ', ''],
  ['the head of a heavy run', 'select(.head_sha == $head and ', 'select('],
  ['the start by hand of a heavy run', '.event == "workflow_dispatch" and .head_repository', '.head_repository'],
  ['a counted run that has not completed', 'select(.status != "completed")', 'select(false)'],
  ['the order of the counted runs', 'sort_by([(.run_started_at // ""), .id]) | last', 'last'],
  ['only the newest counted run', '| last // empty |', '| first // empty |'],
  ['the start of the latest attempt', '[(.run_started_at // ""), .id]', '[.id]'],
  ['the success of the newest heavy run', `if [ "$conclusion" != 'success' ]; then`, 'if false; then'],
  // The old required status `Release gate (main)`.
  [
    'the replacement of the old status',
    `post "$head" "$old_context" error 'replaced by release gate' "$RUN_URL"`,
    'true',
  ],
  [
    'only an old success',
    `if [ "$old_state" = 'success' ]; then`,
    `if [ "$old_state" != 'none' ] && [ "$old_state" != 'error' ]; then`,
  ],
  ['only an old status that exists', `if [ "$old_state" = 'success' ]; then`, 'if true; then'],
  ['the context of the old status', ' | map(select(.context == $context))', ''],
  // The item statuses.
  ['not started is pending', `item "$head" "$name" pending "not started`, `item "$head" "$name" failure "not started`],
  [
    'running is pending',
    `item "$head" "$name" pending "running (attempt`,
    `item "$head" "$name" failure "running (attempt`,
  ],
  ['the attempt of a running run', '"running (attempt ${attempt})"', '"running (attempt 1)"'],
  [
    'the link of a running run',
    '"running (attempt ${attempt})" "${runs_url}/${id}"',
    '"running (attempt ${attempt})" "$RUN_URL"',
  ],
  [
    'the link of the deciding run',
    `item "$head" "$name" success 'passed on this head' "\${runs_url}/\${id}"`,
    `item "$head" "$name" success 'passed on this head' "$RUN_URL"`,
  ],
  ['the conclusion words of GitHub only', `[[ "$conclusion" =~ ^[a-z_]{1,30}$ ]] || conclusion='unknown'`, 'true'],
  [
    'not recorded is pending',
    `item "$head" "$name" pending 'not recorded yet'`,
    `item "$head" "$name" failure 'not recorded yet'`,
  ],
  [
    'a fail record fails its item',
    `item "$head" "$name" failure 'recorded as failed'`,
    `item "$head" "$name" pending 'recorded as failed'`,
  ],
  [
    'the reason of a blocked item',
    `item "$head" "$name" failure "\${verdict#*$'\\t'}"`,
    `item "$head" "$name" failure 'blocked'`,
  ],
  ['each item its own status', 'post "$sha" "${context} / ${name}" "$state" "$description" "$target"', 'true'],
  ['a failed item counts as failed', 'failure) failed="${failed:+${failed}, }${name}" ;;', 'failure) ;;'],
  ['a waiting item counts as waiting', '*) waiting="${waiting:+${waiting}, }${name}" ;;', '*) ;;'],
  ['a failed item fails the overall status', 'if [ -n "$failed" ]; then', 'if false; then'],
  ['a waiting item keeps the overall status pending', 'elif [ -n "$waiting" ]; then', 'elif false; then'],
  ['the number of this run', 'if ! [[ "${RUN_ID:-}" =~ ^[1-9][0-9]*$ ]] || ', 'if '],
  ['the link of this run', ' || [ "${RUN_URL:-}" != "https://github.com/${REPO}/actions/runs/${RUN_ID}" ]', ''],
  ['the repository of a heavy run', ' and .head_repository.full_name == $repo and ($titles', ' and ($titles'],
  ['the release review', "kinds='release-review cloudflare-security-review'", "kinds='cloudflare-security-review'"],
  ['the Cloudflare security review', "kinds='release-review cloudflare-security-review'", "kinds='release-review'"],
  // The entries of the recorders.
  [
    'skip tainted comments',
    'if $blocked != null then {id: $id, login: $l, type: $type, kind: "*", result: "blocked", reason: $blocked}',
    'if $blocked != null then empty',
  ],
  ['the recorder scope of an entry', 'select($recorders | any(.[]; . == $l))', 'select(true)'],
  ['the edit time of a comment', 'if (.updated_at != .created_at or ', 'if ('],
  ['the App of a comment', ' or .performed_via_github_app != null) then', ') then'],
  [
    'the malformed comment',
    'elif ([$b | scan("A38-RELEASE-RECORD:v1")] | length) != ($records | length) then',
    'elif false then',
  ],
  ['every mention of the marker', '[$b | scan("A38-RELEASE-RECORD:v1")]', '[]'],
  [
    'only markers the parser matches',
    '[$b | scan("A38-RELEASE-RECORD:v1")]',
    '[$b | scan("<!-- A38-RELEASE-RECORD:v1 \\\\{[^{}]*\\\\} -->")]',
  ],
  ['the kind of a well-formed record', '(.kind == "release-review" or .kind == "cloudflare-security-review") and ', ''],
  ['the result of a well-formed record', '(.result == "pass" or .result == "fail") and ', ''],
  [
    'the head of a well-formed record',
    ' and (.head | if type == "string" then test("^[0-9a-f]{40}$") else false end)',
    '',
  ],
  [
    'the record in a review comment',
    'elif ($b | contains("A38-RELEASE-RECORD:v1") and contains("A38-REVIEW:v1")) then',
    'elif false then',
  ],
  ['the review marker of a blocking comment', ' and contains("A38-REVIEW:v1")) then', ') then'],
  ['the head of a record', '($records[] | select(.head == $head) |', '($records[] | select(true) |'],
  ['the exact HTTP 404', `grep -qF '(HTTP 404)' "$error"`, `grep -q '404' "$error"`],
  ['a recorder unknown to GitHub', `elif grep -qF '(HTTP 404)' "$error"; then`, 'elif false; then'],
  // The verdict per kind.
  ['the fail of a newest entry', 'if any($n[]; .result == "fail") then "fail"', 'if false then "fail"'],
  ['the block of a newest entry', 'elif any($n[]; .result == "blocked") then', 'elif false then'],
  ['the block for both kinds', '(.kind == $kind or .kind == "*")', '(.kind == $kind)'],
  ["another recorder's pass overrides a fail or block", 'group_by(.login) | map(', '[.] | map('],
  [
    "only each recorder's newest entry",
    'map(max_by([.id, (.result as $r | {"pass": 0, "fail": 1, "blocked": 2}[$r])])) as $n',
    'map(.[]) as $n',
  ],
  [
    'a fail beats a pass in one comment',
    '{"pass": 0, "fail": 1, "blocked": 2}',
    '{"pass": 1, "fail": 0, "blocked": 2}',
  ],
  ['the reason of the newest block', '| max_by(.id) | .reason)', '| min_by(.id) | .reason)'],
  ['the write permission', 'write | maintain | admin)', 'write | maintain | admin | read | none)'],
  ['the user type of a recorder', `if [ "$type" != 'User' ]; then`, 'if false; then'],
  ['the trust of a record', '(.result == "blocked" or (.login as $l | $trusted | any(.[]; . == $l)))', 'true'],
  ['the logins of a JSON recorder list', 'all(.[]; type == "string" and test($re))', 'all(.[]; type == "string")'],
  ['the logins of a comma-separated recorder list', 'if all(.[]; test($re)) then', 'if true then'],
  [
    'the case of a recorder',
    'then map(ascii_downcase) else [] end\' <<< "$RECORDERS" 2>',
    'then . else [] end\' <<< "$RECORDERS" 2>',
  ],
  ['the state of the pull request', `[ "$state" != 'open' ] || `, ''],
  ['the base of the pull request', `[ "$base_ref" != 'main' ] || `, ''],
  ['the head branch of the pull request', `[ "$head_ref" != 'staging' ] || `, ''],
  ['the head repository of the pull request', ` || [ "$head_repo" != "$REPO" ]`, ''],
  ['the pull request number', 'if ! [[ "${NUMBER:-}" =~ ^[1-9][0-9]*$ ]]; then', 'if false; then'],
  [
    'the error status of a run that stops while it judges',
    `post "$judging" "$context" error 'The release gate could not judge this head; see the run' "$RUN_URL" || true`,
    'true',
  ],
  ['the comparison with the newest status', `if [ "$same" = 'true' ]; then`, 'if false; then'],
  ['the cut of the compared text', 'description="${4:0:140}" target=$5', 'description="$4" target=$5'],
  ['only the newest status of the context', ' | select(.context == $context)', ''],
  ['the state of a status', '.state == $state and ', ''],
  ['the text of a status', ' and .description == $description', ''],
  ['the own link of a status', ' and ($own == "false" or .target_url == $target)', ''],
  ['only an own link is compared', '$own == "false" or ', ''],
  ['an own link', '[ "$target" = "$RUN_URL" ] || own=true', 'true'],
  [
    'the end of judging after the overall status',
    `judging=''\necho "#\${NUMBER} \${head}: the release gate is`,
    `echo "#\${NUMBER} \${head}: the release gate is`,
  ],
  // The release pull request's own pull_request run.
  ['the failed job on a pull_request event', ` && [ "$overall" = 'failure' ]; then`, ' && false; then'],
  [
    'only a failure fails the job (no false red on pending)',
    `[ "$overall" = 'failure' ]; then\n  echo "::error::`,
    `[ "$overall" != 'success' ]; then\n  echo "::error::`,
  ],
  ['the exit of a failed job', 'this run fails."\n  exit 1', 'this run fails."\n  exit 0'],
  [
    'only the pull_request run fails',
    `if [ "$EVENT" = 'pull_request' ] && [ "$overall" = 'failure' ]`,
    `if [ "$overall" = 'failure' ]`,
  ],
  [
    'the failed job of a case variant of the release pull request',
    `if [ "$EVENT" = 'pull_request' ]; then\n    echo "::error::#\${NUMBER}: a pull request into main`,
    'if false; then\n    echo "::error::#${NUMBER}: a pull request into main',
  ],
  // The response times.
  ['a red table fails its item', '"$name" failure "$verdict"', '"$name" success "$verdict"'],
  ['a green table passes its item', 'if [ "$code" = 0 ]; then', 'if false; then'],
  [
    'the exit code of the response times script',
    '{ [ "$code" != 0 ] && [ "$code" != 1 ]; } || ! [[ "$verdict"',
    '! [[ "$verdict"',
  ],
  ['the plain text of the verdict', ' || ! [[ "$verdict" =~ $verdict_re ]]; then', '; then'],
  ['a read error of the response times stops the run', '|| [ "$?" = 44 ]', '|| true'],
  ['only HTTP 404 is no file', `if [[ "$(< "$error")" == *'(HTTP 404)'* ]]; then`, 'if true; then'],
  ['the head of the response times', 'fetch docs/response-times.csv "$head"', "fetch docs/response-times.csv ''"],
  ['the head of the router', 'fetch src/App.tsx "$head"', "fetch src/App.tsx ''"],
  [
    'the script of the default branch',
    `fetch "scripts/response-times/\${script}" ''`,
    'fetch "scripts/response-times/${script}" "$head"',
  ],
  ['the token is not given to the package manager', 'env -u GH_TOKEN npm', 'npm'],
  ['the token is not given to the script', 'env -u GH_TOKEN node', 'node'],
  ['no install scripts', ' --ignore-scripts', ''],
  ['the status context', "context='release gate'", "context='Release gate'"],
  ['the stop on errors', 'set -euo pipefail\n', 'set -uo pipefail\n'],
];

// The case that catches each mutation of the job evaluate: a case of CASES that fails on it (the first one when it was
// measured). The proof runs that case first, so a mutant costs one run of the script and not a run of every case
// before it: in CASES order the 67 mutants took 4067 runs, 161 s in a 4-CPU work VM and 407 s on a GitHub-hosted
// runner, at the limit of the light job. Whether a mutant is caught does not depend on the order. The test checks only
// that the named case catches its mutant, not that it is the first: it fails when the named case no longer catches
// the mutant (it then runs every case and names the first that fails), when an entry is missing or names an unknown
// mutation or case, or when a mutation or case name is duplicated.
export const CAUGHT_BY = {
  ...Object.fromEntries(
    HEAVY.map((file) => [`the heavy suite ${file}`, `no run of ${file} is pending, never failure`]),
  ),
  'the app commit of the full-stack run': 'a full-stack run of another app commit fails',
  'the branch in the summary job of the full-stack run':
    'a full-stack run whose summary job names another branch fails',
  'the run names of the full-stack run':
    'a full-stack run on branch develop does not count, whatever its summary job says: pending',
  'the switch set prd of the full-stack run': 'no full-stack run of the switch set prd is pending, never failure',
  'the guard of the switch set prd':
    'without the input switch_set in full-stack-e2e.yml the set prd is not required: the set test alone passes',
  'the input switch_set makes the set prd required':
    'no full-stack run of the switch set prd is pending, never failure',
  'the trigger of the input switch_set':
    'a key switch_set outside on.workflow_dispatch.inputs does not make the set prd required',
  'the inputs of the input switch_set':
    'a key switch_set outside on.workflow_dispatch.inputs does not make the set prd required',
  'the depth of the input switch_set':
    'a key switch_set outside on.workflow_dispatch.inputs does not make the set prd required',
  'the indentation of a key': 'no full-stack run of the switch set prd is pending, never failure',
  'only key lines': 'no full-stack run of the switch set prd is pending, never failure',
  'a read error of full-stack-e2e.yml stops the run':
    'an error reading full-stack-e2e.yml at the head sets the status error and fails, never not required',
  'the head of the read of full-stack-e2e.yml': 'everything recorded on the head passes',
  'only a base64 file of full-stack-e2e.yml':
    'a contents answer of full-stack-e2e.yml that is no base64 file sets the status error and fails',
  'the note of the set prd in the overall text':
    'without the input switch_set in full-stack-e2e.yml the set prd is not required: the set test alone passes',
  'the note of the set prd in a pending overall text':
    'without the input switch_set a pending item names the set prd as not required',
  'the run name suffix of the switch set prd': 'no full-stack run of the switch set prd is pending, never failure',
  'the suffix of the run name without an app override':
    'no full-stack run of the switch set prd is pending, never failure',
  'the suffix of the run name with the app override':
    'a full-stack run of the switch set test with the app override = this head does not count for the set prd',
  'the switch set in the start of the switch set prd':
    'no full-stack run of the switch set prd is pending, never failure',
  'the item name of the switch set prd': 'everything recorded on the head passes',
  'the run name of the review bot':
    'a run with another run name neither counts nor blocks, also when newer, failed or running',
  'the run name filter': 'a full-stack run on branch develop does not count, whatever its summary job says: pending',
  'the head of a pull_request event':
    'on a pull_request event a head that moved since the event fails the job without a status',
  'the skipped jobs': 'a successful heavy run with a skipped job fails',
  'the neutral jobs': 'a successful heavy run with a skipped job fails',
  'a run without jobs': 'a heavy run without jobs fails',
  'the head of a heavy run': 'a heavy run on another head is pending (not started on this head)',
  'the start by hand of a heavy run': 'a heavy run not started by hand does not count: pending',
  'a counted run that has not completed': 'a queued re-run of an older run is pending while the newest run succeeded',
  'the order of the counted runs': 'a newer failed run fails also when GitHub lists it first',
  'only the newest counted run': 'a second successful full-stack run of the head passes',
  'the start of the latest attempt':
    'a successful re-run of an older run, started after a newer failed run, counts as the newest',
  'the success of the newest heavy run': 'a failed heavy run fails',
  // The old required status.
  'the replacement of the old status': 'an old Release gate (main) = success on the head is set to error once',
  'only an old success': 'an old Release gate (main) = pending is left as it is: no legacy false red',
  'only an old status that exists': 'everything recorded on the head passes',
  'the context of the old status':
    'an old Release gate (main) = success behind a newer status of another context is set to error',
  // The item statuses.
  'not started is pending': 'no run of full-stack-e2e.yml is pending, never failure',
  'running is pending': 'a queued run is pending with its attempt and link',
  'the attempt of a running run': 'a running re-run is pending with its attempt and link',
  'the link of a running run': 'a queued run is pending with its attempt and link',
  'the link of the deciding run': 'each item has its own status with the link of the run that decides it',
  'the conclusion words of GitHub only': 'a conclusion that is no word of GitHub is named unknown',
  'not recorded is pending': 'no release review record is pending, never failure',
  'a fail record fails its item': 'a fail record beside a pass record fails',
  'the reason of a blocked item': 'a blocked entry fails its item with the fixed reason',
  'each item its own status': 'each item has its own status with the link of the run that decides it',
  'a failed item counts as failed': 'a failed item and the overall status name it',
  'a waiting item counts as waiting': 'every item pending: the overall status names them all',
  'a failed item fails the overall status': 'a pending item next to a failed one: the overall status fails',
  'a waiting item keeps the overall status pending': 'every item pending: the overall status names them all',
  'the number of this run': 'a run whose RUN_ID is no number judges nothing',
  'the link of this run': 'a run whose RUN_URL names another run judges nothing',
  'the repository of a heavy run': 'a heavy run of a fork does not count: pending',
  'the release review': 'no release review record is pending, never failure',
  'the Cloudflare security review': 'no Cloudflare security review record is pending, never failure',
  'skip tainted comments': 'an edited record of a recorder blocks its kind until a newer record follows',
  'the recorder scope of an entry': 'a fail record of an account that is no recorder changes nothing',
  'the edit time of a comment': 'an edited record of a recorder blocks its kind until a newer record follows',
  'the App of a comment': 'an App-posted comment of a listed recorder without a record blocks too',
  'the malformed comment': 'a recorder comment with an unclosed record blocks both kinds',
  'every mention of the marker': 'everything recorded on the head passes',
  'only markers the parser matches': 'a recorder comment with an unclosed record blocks both kinds',
  'the kind of a well-formed record': 'a recorder comment with an unknown kind blocks both kinds',
  'the result of a well-formed record': 'a recorder comment with a result other than pass or fail blocks both kinds',
  'the head of a well-formed record': 'a recorder comment with a head that is no string blocks both kinds',
  'the record in a review comment': 'a record of a recorder in an A38 review comment blocks both kinds',
  'the review marker of a blocking comment': 'everything recorded on the head passes',
  'the head of a record': 'records for an older head do not count: pending',
  'the exact HTTP 404': 'an HTTP 500 whose text holds 404 stops the run with the status error',
  'a recorder unknown to GitHub': 'a recorder GitHub answers with HTTP 404 has no write access',
  'the fail of a newest entry': 'a fail record beside a pass record fails',
  'the block of a newest entry': 'an edited record of a recorder blocks its kind until a newer record follows',
  'the block for both kinds': 'an edited record of a recorder blocks its kind until a newer record follows',
  "another recorder's pass overrides a fail or block": "a recorder's newer record lifts their block only for its kind",
  "only each recorder's newest entry": "a recorder's newer records of both kinds lift their own block",
  'a fail beats a pass in one comment': 'a fail and a pass of one kind in one comment: the fail counts',
  'the reason of the newest block': 'a record in a review comment newer than an edit names the review comment',
  'the write permission': 'a record of a recorder with read access does not count: pending',
  'the user type of a recorder': 'a record of a bot account without an App does not count: pending',
  'the trust of a record': 'a recorder GitHub answers with HTTP 404 has no write access',
  'the logins of a JSON recorder list': 'a recorder entry that is no login spoils the list',
  'the logins of a comma-separated recorder list': 'an empty entry spoils a comma-separated list',
  'the case of a recorder': 'recorders compare without case',
  'the state of the pull request': 'a closed pull request gets no status',
  'the base of the pull request': 'a pull request into another base gets no status',
  'the head branch of the pull request': 'a pull request from another branch gets no status',
  'the head repository of the pull request': 'a pull request from a fork gets no status',
  'the pull request number': 'a number that is no pull request number makes no request and fails',
  'the error status of a run that stops while it judges':
    'an HTTP 500 whose text holds 404 stops the run with the status error',
  'the comparison with the newest status': 'unchanged statuses are not posted again',
  'the cut of the compared text': 'a description cut to 140 characters that is unchanged is not posted again',
  'only the newest status of the context': 'a status of another context does not count',
  'the state of a status': 'the same text with another state is posted',
  'the text of a status': 'the same state with another text is posted',
  'the own link of a status': 'an item with the same state and text but the link of another run is posted again',
  'only an own link is compared': 'statuses that link an earlier run of the gate are not posted again',
  'an own link': 'an item with the same state and text but the link of another run is posted again',
  'the end of judging after the overall status': 'a failing gate fails the job on a pull_request event',
  // The release pull request's own pull_request run.
  'the failed job on a pull_request event': 'a failing gate fails the job on a pull_request event',
  'only a failure fails the job (no false red on pending)':
    'a pending gate on pull_request publishes its pending statuses and ends normally: exit 0',
  'the exit of a failed job': 'a failing gate fails the job on a pull_request event',
  'only the pull_request run fails': 'a failing gate on issue_comment only posts statuses: exit 0',
  'the failed job of a case variant of the release pull request':
    'a same-repository branch Staging into main fails its pull_request run without a status',
  // The response times.
  'a red table fails its item': 'the response times with no file fail',
  'a green table passes its item': 'everything recorded on the head passes',
  'the exit code of the response times script': 'a router the script cannot read sets the status error and fails',
  'the plain text of the verdict': 'a script that ends without a verdict of plain text sets the status error and fails',
  'a read error of the response times stops the run':
    'an error reading the response times sets the status error and fails, never no file',
  'only HTTP 404 is no file': 'an error reading the response times sets the status error and fails, never no file',
  'the head of the response times': 'everything recorded on the head passes',
  'the head of the router': 'everything recorded on the head passes',
  'the script of the default branch': 'everything recorded on the head passes',
  'the token is not given to the package manager': 'everything recorded on the head passes',
  'the token is not given to the script': 'everything recorded on the head passes',
  'no install scripts': 'everything recorded on the head passes',
  'the status context': 'everything recorded on the head passes',
  'the stop on errors': 'an error while reading a heavy run sets the status error and fails',
};

// And the same for the job resolve.
export const RESOLVE_MUTATIONS = [
  ['the number check', 'if ! [[ "$number" =~ ^[1-9][0-9]*$ ]]; then', 'if false; then'],
  ['the head branch of the list', '.head.ref == "staging" and ', ''],
  ['the head repository of the list', ' and .head.repo.full_name == $repo', ''],
  ['the number of the event', 'if [ -n "${PR:-}" ]; then', 'if false; then'],
  ['the stop on errors', 'set -euo pipefail\n', 'set -uo pipefail\n'],
];

const survivors = (script, mutations, holds) =>
  mutations
    .filter(([name, from, to]) => {
      assert.equal(script.split(from).length, 2, `the mutation "${name}" finds its text exactly once`);
      return holds(script.replace(from, to));
    })
    .map(([name]) => name);

// The mutants of the job evaluate run side by side. Each runs its case of CAUGHT_BY first; only when that case does not
// catch it, it runs its cases one after another and stops at the first that fails.
const PARALLEL_MUTANTS = Math.max(2, os.cpus().length * 2);
test('mutation proof: removing or widening any condition of the job evaluate makes a case fail', async () => {
  const script = gateScript();
  for (const [name, from] of MUTATIONS) {
    assert.equal(script.split(from).length, 2, `the mutation "${name}" finds its text exactly once`);
  }
  const caseByName = new Map(CASES.map((c) => [c.name, c]));
  assert.equal(caseByName.size, CASES.length, 'every case has a name of its own');
  const names = new Set(MUTATIONS.map(([name]) => name));
  assert.equal(names.size, MUTATIONS.length, 'every mutation has a name of its own');
  assert.deepEqual(
    Object.keys(CAUGHT_BY).filter((name) => !names.has(name)),
    [],
    'every entry of CAUGHT_BY names a mutation',
  );
  const firstCatch = async (mutated) => {
    for (const c of CASES) if (!(await checkAsync(c, mutated)).ok) return c.name;
    return undefined;
  };
  const survived = [];
  const misnamed = [];
  const queue = [...MUTATIONS];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [name, from, to] = next;
      const mutated = script.replace(from, to);
      const named = caseByName.get(CAUGHT_BY[name]);
      if (named && !(await checkAsync(named, mutated)).ok) continue;
      const by = await firstCatch(mutated);
      if (by === undefined) survived.push(name);
      else misnamed.push(`${JSON.stringify(name)}: ${JSON.stringify(by)}`);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_MUTANTS }, worker));
  assert.deepEqual(survived.sort(), [], 'every mutation is caught by a case');
  assert.deepEqual(misnamed.sort(), [], 'CAUGHT_BY names the case that catches each mutation (mutation: case)');
});

test('mutation proof: removing any condition of the job resolve makes a case fail', () => {
  const survived = survivors(resolveScript(), RESOLVE_MUTATIONS, (mutated) =>
    RESOLVE_CASES.every((c) => checkResolve(c, mutated).ok),
  );
  assert.deepEqual(survived, [], 'every mutation is caught by a case');
});
