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
// The item contexts `release gate / <name>`: the two reviews, and the two lists.
export const KIND_NAMES = {
  'release-review': 'release review',
  'cloudflare-security-review': 'Cloudflare security review',
};
// The lists a script judges: scripts/test-runs/check.js and scripts/response-times/check.js.
export const LIST_NAMES = { 'test-runs': 'test runs', 'response-times': 'response times' };
const TEST_RUNS = 'test-runs';
const RESPONSE_TIMES = 'response-times';
const itemContext = (key) => `${CONTEXT} / ${LIST_NAMES[key] ?? KIND_NAMES[key]}`;
export const ITEM_CONTEXTS = [TEST_RUNS, ...Object.keys(KIND_NAMES), RESPONSE_TIMES].map(itemContext);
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
// The run name and the summary job name of full-stack-e2e.yml, as their templates make them.
export const stackTitle = ({ branch = 'staging', app = '-', walletApi = '-', frontApi = '-', backend = '-' } = {}) =>
  `Full-stack E2E (branch ${branch}, app ${app}, wallet-api ${walletApi}, front-api ${frontApi}, backend ${backend})`;
export const stackJob = ({ branch = 'staging', app = HEAD, api = 'a'.repeat(40) } = {}) =>
  `Full-stack E2E (branch ${branch}, app ${app}, api ${api}, wallet-api ${'b'.repeat(40)}, front-api ${'e'.repeat(40)})`;
// The contents API answers base64 in lines of 60 characters.
const contentsOf = (text) => ({
  type: 'file',
  encoding: 'base64',
  content: `${Buffer.from(text).toString('base64').replace(/.{60}/g, '$&\n')}\n`,
});

// The scripts and the lock file as the default branch has them (this checkout). At the head, two test runs that passed
// one and two hours ago, and a router of two pages with their rows of the same times, one of them over 100 ms.
const DEFAULT_BRANCH_FILES = [
  'scripts/test-runs/check.js',
  'scripts/test-runs/list.js',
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
const atHead = (file) => `repos/${REPO}/contents/${file}?ref=${HEAD}`;
const RUNS = JSON.stringify({ runs: [{ name: 'codeql' }, { name: 'jest/buy' }] });
const testList = (...rows) => `${['test,last_run,duration_seconds,cpu_cores,result', ...rows].join('\n')}\n`;
const ranAt = (hours) => `${hoursAgo(hours).slice(0, 19)}Z`;
const RAN_ROWS = [`codeql,${ranAt(1)},61.500,4,pass`, `jest/buy,${ranAt(2)},12.000,4,pass`];
const RAN_TEXT = `All 2 test runs passed within 72 h; valid until ${ranAt(2 - 72).replace('Z', '.000Z')}`;
const TABLE_TARGET = `repos/${REPO}/contents/docs/response-times.csv?ref=${HEAD}`;
const table = (...rows) => `${['endpoint,duration_ms,measured_at', ...rows].join('\n')}\n`;
const MEASURED_ROWS = [`/,12.3,${hoursAgo(1)}`, `/tx/{id},140.2,${hoursAgo(2)}`];
const MEASURED_TEXT = `All 2 pages measured within 72 h, 1 over 100 ms; valid until ${hoursAgo(2 - 72)}`;

// A world in which the gate passes; each case changes one part.
export function passingWorld() {
  return {
    list: [{ number: PR, head: { ref: 'staging', repo: { full_name: REPO } } }],
    pull: { state: 'open', base: { ref: 'main' }, head: { ref: 'staging', sha: HEAD, repo: { full_name: REPO } } },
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
    // scripts/test-runs/runs.json, docs/test-results.csv, docs/response-times.csv (null: no such file) and src/App.tsx
    // at the head, and files of the default branch that differ from this checkout.
    runs: RUNS,
    tests: testList(...RAN_ROWS),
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
  for (const file of DEFAULT_BRANCH_FILES) {
    const text = world.defaultBranch[file] ?? fs.readFileSync(new URL(file, root), 'utf8');
    put(`repos/${REPO}/contents/${file}`, contentsOf(text));
  }
  put(`repos/${REPO}/contents/src/App.tsx?ref=${head}`, contentsOf(world.router));
  for (const [file, text] of [
    ['scripts/test-runs/runs.json', world.runs],
    ['docs/test-results.csv', world.tests],
    ['docs/response-times.csv', world.table],
  ]) {
    if (text !== null) put(`repos/${REPO}/contents/${file}?ref=${head}`, contentsOf(text));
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
const withComments = (...comments) => change((w) => (w.comments = comments));
const withRecorders = (recorders) => change((w) => (w.recorders = recorders));
const passRecords = [comment('alice', record('release-review')), comment('bob', record('cloudflare-security-review'))];
const EDITED_TEXT = 'edited record - post a new record comment';
const MALFORMED_TEXT = 'malformed record - post a new record comment';
const REVIEW_TEXT = 'record in a review comment - post a new record comment';
const SUCCESS_TEXT = 'The test runs, both reviews and the response times passed on this head';
const ERROR_TEXT = 'The release gate could not judge this head; see the run';
const status = (state, description, context = CONTEXT, target_url = RUN_URL) => ({
  context,
  state,
  description,
  target_url,
});
const RECORDED_TEXT = 'recorded as passed';
const NOT_RECORDED_TEXT = 'not recorded yet';
// The statuses a run of the passing world sets, as the combined status of the commit lists them afterwards.
const passingStatuses = () => [
  status('success', RAN_TEXT, itemContext(TEST_RUNS)),
  ...Object.keys(KIND_NAMES).map((kind) => status('success', RECORDED_TEXT, itemContext(kind))),
  status('success', MEASURED_TEXT, itemContext(RESPONSE_TIMES)),
  status('success', SUCCESS_TEXT),
];

// Each case of the job evaluate: its world, the number, event and environment, and what must happen: `final` the state
// of the overall status `release gate` on HEAD (`none` when no status may be set at all, `unchanged` when the overall
// status may not be posted), `exit` the exit status, `missing` the item that is not success (a
// review kind, `<kind> failed` for a fail record, `<kind>: <reason>` for a blocked entry), `items` exact expectations of
// item statuses ({context, state, description, target_url}), `posts` the number of statuses it may post, `retire`
// whether it must set the old status `Release gate (main)` to error (once; without `retire` it may not post that status
// at all). No case may cancel a run, wait or write anything but a commit status.
export const CASES = [
  { name: 'everything recorded on the head passes', world: passingWorld(), final: 'success' },
  { name: 'it passes on a pull_request event too', world: passingWorld(), event: 'pull_request', final: 'success' },
  {
    name: 'each item has its own status',
    world: passingWorld(),
    final: 'success',
    items: passingStatuses().slice(0, -1),
  },
  // The full-stack E2E of the switch set prd is a suite of its own: a run of the set test never stands in for it, and
  // it never stands in for a run of the set test.
  // The set prd is required only once full-stack-e2e.yml at the head declares the workflow_dispatch input switch_set.
  {
    name: 'without a record the overall status names both reviews',
    world: withComments(),
    final: 'pending',
    description: 'waiting for: release review, Cloudflare security review',
  },
  {
    name: 'a pending item next to a failed one: the overall status fails and names the failed one',
    world: withComments(comment('alice', record('release-review', 'fail'))),
    final: 'failure',
    description: 'failed: release review',
    items: [status('pending', NOT_RECORDED_TEXT, itemContext('cloudflare-security-review'))],
  },
  {
    name: 'every item failed: the overall status names them all',
    world: change((w) => {
      w.tests = null;
      w.table = null;
      w.comments = [comment('alice', record('release-review')), comment('bob', 'x', edited)];
    }),
    final: 'failure',
    description: 'failed: test runs, release review, Cloudflare security review, response times',
  },
  // The test runs: scripts/test-runs/check.test.js holds the rules; here what the gate makes of them.
  ...[
    ['no list', (w) => (w.tests = null), 'No file docs/test-results.csv: 2 test runs without a result'],
    ['no runs', (w) => (w.runs = null), 'No file scripts/test-runs/runs.json: no test run is known'],
    ['a run without a row', (w) => (w.tests = testList(RAN_ROWS[0])), '2 test runs: 1 without a row'],
    ['a run that never ran', (w) => (w.tests = testList(RAN_ROWS[0], 'jest/buy,0,0,0,')), '2 test runs: 1 never run'],
    ['a red run', (w) => (w.tests = testList(RAN_ROWS[0], RAN_ROWS[1].replace('pass', 'fail'))), '2 test runs: 1 red'],
    [
      'a run older than 72 hours',
      (w) => (w.tests = testList(RAN_ROWS[0], `jest/buy,${ranAt(73)},12.000,4,pass`)),
      '2 test runs: 1 older than 72 h',
    ],
  ].map(([what, edit, description]) => ({
    name: `the test runs with ${what} fail`,
    world: change(edit),
    final: 'failure',
    description: 'failed: test runs',
    items: [status('failure', description, itemContext(TEST_RUNS))],
  })),
  ...['scripts/test-runs/runs.json', 'docs/test-results.csv'].map((file) => ({
    name: `an error reading ${file} sets the status error and fails, never no file`,
    world: change((w) => w.fail.push(atHead(file))),
    final: 'error',
    exit: 1,
    notPosted: [itemContext(TEST_RUNS)],
  })),
  {
    name: 'runs the script cannot read set the status error and fail',
    world: change((w) => (w.runs = '{}')),
    final: 'error',
    exit: 1,
    notPosted: [itemContext(TEST_RUNS)],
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
  ...['issue_comment', 'schedule', 'workflow_dispatch', 'pull_request'].map((event) => ({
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
  // A status is posted only when its state or text differs from the newest status of its context on the commit.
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
    name: 'a changed verdict is posted',
    world: change((w) => (w.statuses = [status('pending', 'waiting for: release review')])),
    final: 'success',
  },
  // The link is the gate's own run, which changes with every run, so it is not compared.
  {
    name: 'statuses that link an earlier run of the gate are not posted again',
    world: change((w) => {
      w.statuses = passingStatuses().map((s) => ({ ...s, target_url: `https://github.com/${REPO}/actions/runs/7` }));
    }),
    final: 'unchanged',
    posts: 0,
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
    if (s.target_url !== RUN_URL) problems.push(`a link that is not this run: ${s.target_url}`);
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

test('release gate: no status context, workflow name or job name of the gate names the protocol code', () => {
  const workflow = parse(GATE_YML);
  assert.equal(workflow.name, 'release gate');
  for (const job of Object.values(workflow.jobs)) assert.doesNotMatch(job.name, /a38/i);
  for (const context of [CONTEXT, ...ITEM_CONTEXTS]) assert.doesNotMatch(context, /a38/i);
  // No job is named like a status of the gate: a skipped job would report success under that name.
  for (const job of Object.values(workflow.jobs)) assert.ok(![CONTEXT, ...ITEM_CONTEXTS].includes(job.name.trim()));
});

test('release gate: it starts no workflow, checks out nothing and reads the recorders only from the variable', () => {
  for (const script of [resolveScript(), gateScript()]) {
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

// The release gates of other repositories read the run name and the summary job name of the full-stack run (also through the log line of "Resolve heads", which stays as it is).
const readWorkflowFile = (file) => fs.readFileSync(new URL(`.github/workflows/${file}`, root), 'utf8');
const render = (template, values) =>
  template.replace(/\$\{\{\s*([\w.]+)(?:\s*\|\|\s*'-')?\s*\}\}/g, (_m, name) => values[name] || '-');

test('release gate: the run name and the summary job of the full-stack run stay as other gates read them', () => {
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
  // The guard of the set prd: required only once full-stack-e2e.yml at the head declares the input switch_set.
  [
    'the head of a pull_request event',
    `if [ "$EVENT" = 'pull_request' ] && [ "$head" != "\${PR_HEAD:-}" ]; then`,
    'if false; then',
  ],
  // The old required status `Release gate (main)`.
  ['the replacement of the old status', `post "$head" "$old_context" error 'replaced by release gate'`, 'true'],
  [
    'only an old success',
    `if [ "$old_state" = 'success' ]; then`,
    `if [ "$old_state" != 'none' ] && [ "$old_state" != 'error' ]; then`,
  ],
  ['only an old status that exists', `if [ "$old_state" = 'success' ]; then`, 'if true; then'],
  ['the context of the old status', ' | map(select(.context == $context))', ''],
  // The item statuses.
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
  ['each item its own status', 'post "$sha" "${context} / ${name}" "$state" "$description"', 'true'],
  ['a failed item counts as failed', 'failure) failed="${failed:+${failed}, }${name}" ;;', 'failure) ;;'],
  ['a waiting item counts as waiting', '*) waiting="${waiting:+${waiting}, }${name}" ;;', '*) ;;'],
  ['a failed item fails the overall status', 'if [ -n "$failed" ]; then', 'if false; then'],
  ['a waiting item keeps the overall status pending', 'elif [ -n "$waiting" ]; then', 'elif false; then'],
  ['the number of this run', 'if ! [[ "${RUN_ID:-}" =~ ^[1-9][0-9]*$ ]] || ', 'if '],
  ['the link of this run', ' || [ "${RUN_URL:-}" != "https://github.com/${REPO}/actions/runs/${RUN_ID}" ]', ''],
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
    `post "$judging" "$context" error 'The release gate could not judge this head; see the run' || true`,
    'true',
  ],
  ['the comparison with the newest status', `if [ "$same" = 'true' ]; then`, 'if false; then'],
  ['only the newest status of the context', ' | select(.context == $context)', ''],
  ['the state of a status', '.state == $state and ', ''],
  ['the text of a status', ' and .description == $description', ''],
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
  // The lists.
  ['the test runs', 'judge_list test-runs scripts/test-runs/check.js', 'true'],
  ['the response times', 'judge_list response-times scripts/response-times/check.js', 'true'],
  ['a read error of the test runs stops the run', '${file}" || [ "$?" = 44 ]', '${file}" || true'],
  ['the head of the test runs', 'fetch "$file" "$head"', `fetch "$file" ''`],
  [
    'the script of the test runs of the default branch',
    `fetch "scripts/test-runs/\${script}" ''`,
    'fetch "scripts/test-runs/${script}" "$head"',
  ],
  ['a red table fails its item', '"$name" failure "$verdict"', '"$name" success "$verdict"'],
  ['a green table passes its item', 'if [ "$code" = 0 ]; then', 'if false; then'],
  [
    'the exit code of the response times script',
    '{ [ "$code" != 0 ] && [ "$code" != 1 ]; } || ! [[ "$verdict"',
    '! [[ "$verdict"',
  ],
  ['the plain text of the verdict', ' || ! [[ "$verdict" =~ $verdict_re ]]; then', '; then'],
  ['a read error of the response times stops the run', 'times.csv" || [ "$?" = 44 ]', 'times.csv" || true'],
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
// before it. Whether a mutant is caught does not depend on the order. The test checks only
// that the named case catches its mutant, not that it is the first: it fails when the named case no longer catches
// the mutant (it then runs every case and names the first that fails), when an entry is missing or names an unknown
// mutation or case, or when a mutation or case name is duplicated.
export const CAUGHT_BY = {
  'the head of a pull_request event':
    'on a pull_request event a head that moved since the event fails the job without a status',
  // The old required status.
  'the replacement of the old status': 'an old Release gate (main) = success on the head is set to error once',
  'only an old success': 'an old Release gate (main) = pending is left as it is: no legacy false red',
  'only an old status that exists': 'everything recorded on the head passes',
  'the context of the old status':
    'an old Release gate (main) = success behind a newer status of another context is set to error',
  // The item statuses.
  'not recorded is pending': 'no release review record is pending, never failure',
  'a fail record fails its item': 'a fail record beside a pass record fails',
  'the reason of a blocked item': 'a blocked entry fails its item with the fixed reason',
  'each item its own status': 'each item has its own status',
  'a failed item counts as failed': 'a failing gate fails the job on a pull_request event',
  'a waiting item counts as waiting': 'without a record the overall status names both reviews',
  'a failed item fails the overall status':
    'a pending item next to a failed one: the overall status fails and names the failed one',
  'a waiting item keeps the overall status pending': 'without a record the overall status names both reviews',
  'the number of this run': 'a run whose RUN_ID is no number judges nothing',
  'the link of this run': 'a run whose RUN_URL names another run judges nothing',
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
  'only the newest status of the context': 'a status of another context does not count',
  'the state of a status': 'the same text with another state is posted',
  'the text of a status': 'the same state with another text is posted',
  'the end of judging after the overall status': 'a failing gate fails the job on a pull_request event',
  // The release pull request's own pull_request run.
  'the failed job on a pull_request event': 'a failing gate fails the job on a pull_request event',
  'only a failure fails the job (no false red on pending)':
    'a pending gate on pull_request publishes its pending statuses and ends normally: exit 0',
  'the exit of a failed job': 'a failing gate fails the job on a pull_request event',
  'only the pull_request run fails': 'a failing gate on issue_comment only posts statuses: exit 0',
  'the failed job of a case variant of the release pull request':
    'a same-repository branch Staging into main fails its pull_request run without a status',
  // The lists.
  'the test runs': 'the test runs with no list fail',
  'the response times': 'the response times with no file fail',
  'a read error of the test runs stops the run':
    'an error reading docs/test-results.csv sets the status error and fails, never no file',
  'the head of the test runs': 'everything recorded on the head passes',
  'the script of the test runs of the default branch': 'everything recorded on the head passes',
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
  'the stop on errors': 'an error while reading the comments sets the status error and fails',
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
