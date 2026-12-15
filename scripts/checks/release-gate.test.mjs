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
import { parse } from 'yaml';

const root = new URL('../../', import.meta.url);
const GATE_YML = fs.readFileSync(new URL('.github/workflows/release-gate-main.yml', root), 'utf8');
export const resolveScript = (text = GATE_YML) => parse(text).jobs.resolve.steps[0].run;
export const gateScript = (text = GATE_YML) => parse(text).jobs.evaluate.steps[0].run;

const REPO = 'DFXswiss/app';
const PR = 1863;
const HEAD = 'c'.repeat(40);
const OLD = 'd'.repeat(40);
const CONTEXT = 'Release gate (main)';
const CREATED = '2026-12-12T10:00:00Z';
const EDITED = '2026-12-12T10:05:00Z';
export const HEAVY = ['full-stack-e2e.yml', 'visual.yml', 'codeql.yml', 'pr-review-bot.yml', 'handbook-check.yaml'];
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
const TITLES = { 'full-stack-e2e.yml': stackTitle(), 'pr-review-bot.yml': botTitle() };
// The full-stack E2E of the switch set prd: a suite of its own in the gate, read from the runs of full-stack-e2e.yml,
// whose run name and summary job name end in ` switch set prd`. The worlds keep its runs under PRD, apart from the runs
// of the set test, so a case that replaces the runs of the set test leaves the run of the set prd as it was.
const PRD = 'full-stack-e2e.yml:prd';
const PRD_NAME = 'full-stack-e2e.yml (switch set prd)';
export const prdTitle = (inputs) => `${stackTitle(inputs)} switch set prd`;
export const prdJob = (heads) => `${stackJob(heads)} switch set prd`;

// A world in which the gate passes; each case changes one part.
export function passingWorld() {
  return {
    list: [{ number: PR, head: { ref: 'staging', repo: { full_name: REPO } } }],
    pull: { state: 'open', base: { ref: 'main' }, head: { ref: 'staging', sha: HEAD, repo: { full_name: REPO } } },
    runs: {
      ...Object.fromEntries(
        HEAVY.map((file, index) => [file, [run(100 + index, { display_title: TITLES[file] ?? `${file} run` })]]),
      ),
      [PRD]: [run(105, { display_title: prdTitle() })],
    },
    jobs: {
      100: [job('Resolve heads'), job('Shard 1'), job(stackJob())],
      101: [job('Visual shard 1/10'), job('Visual regression')],
      102: [job('Analyze (actions)'), job('Analyze (javascript-typescript)')],
      103: [job('review')],
      104: [job('Build handbook image + container smoke')],
      105: [job('Resolve heads'), job('Shard 1'), job(prdJob())],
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
  for (const [id, jobs] of Object.entries(world.jobs)) {
    put(`repos/${REPO}/actions/runs/${id}/jobs?filter=latest&per_page=100`, { total_count: jobs.length, jobs });
  }
  // The statuses the commit has already, newest first, as GitHub lists them.
  put(`repos/${REPO}/commits/${head}/statuses?per_page=100`, world.statuses ?? []);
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
    GH_LOG: log,
    GH_FIXTURES: fixtures,
    GITHUB_OUTPUT: output,
    REPO,
    RUN_URL: 'https://github.com/DFXswiss/app/actions/runs/1',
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
const gateEnv = (world, number, event, prHead) => ({
  NUMBER: number,
  EVENT: event,
  PR_HEAD: prHead ?? (event === 'pull_request' ? world.pull.head.sha : ''),
  RECORDERS: world.recorders,
});
export const runGate = (world, { number = String(PR), event = 'issue_comment', prHead, script = gateScript() } = {}) =>
  runScript(script, world, gateEnv(world, number, event, prHead));
const runGateAsync = (world, { number = String(PR), event = 'issue_comment', prHead, script = gateScript() } = {}) =>
  runScriptAsync(script, world, gateEnv(world, number, event, prHead));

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
const SUCCESS_TEXT = 'Every heavy suite, the release review and the Cloudflare security review passed on this head';
const ERROR_TEXT = 'The release gate could not judge this head; see the run';
const status = (state, description) => ({ context: CONTEXT, state, description });

// Each case of the job evaluate: its world, the number and event, and what must happen: `final` the last status state
// on HEAD (or `none` when no status may be set), `exit` the exit status, `missing` a text the failure names.
export const CASES = [
  { name: 'everything recorded on the head passes', world: passingWorld(), final: 'success' },
  { name: 'it passes on a pull_request event too', world: passingWorld(), event: 'pull_request', final: 'success' },
  ...HEAVY.map((file) => ({
    name: `no run of ${file} fails`,
    world: withRun(file, []),
    final: 'failure',
    missing: file,
  })),
  {
    name: 'a heavy run on another head fails',
    world: withRun('visual.yml', [run(101, { head_sha: OLD })]),
    final: 'failure',
  },
  {
    name: 'a failed heavy run fails',
    world: withRun('codeql.yml', [run(102, { conclusion: 'failure' })]),
    final: 'failure',
  },
  {
    name: 'a heavy run not started by hand fails',
    world: withRun('handbook-check.yaml', [run(104, { event: 'push' })]),
    final: 'failure',
  },
  {
    name: 'a heavy run of a fork fails',
    world: withRun('pr-review-bot.yml', [
      run(103, { display_title: botTitle(), head_repository: { full_name: 'someone/app' } }),
    ]),
    final: 'failure',
  },
  {
    name: 'a successful heavy run with a skipped job fails',
    world: withJobs(101, [job('Visual shard 1/10', 'skipped'), job('Visual regression')]),
    final: 'failure',
    missing: 'visual.yml',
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
    name: `a full-stack run ${what} fails, whatever its summary job says`,
    world: withRun('full-stack-e2e.yml', [run(100, { display_title: stackTitle(title) })]),
    final: 'failure',
    missing: 'full-stack-e2e.yml',
  })),
  {
    name: 'a full-stack run without a run name fails',
    world: withRun('full-stack-e2e.yml', [run(100)]),
    final: 'failure',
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
    name: 'no full-stack run of the switch set prd fails',
    world: withRun(PRD, []),
    final: 'failure',
    missing: PRD_NAME,
  },
  {
    name: 'a full-stack run of the switch set test with the app override = this head does not count for the set prd',
    world: change((w) => {
      w.runs['full-stack-e2e.yml'] = [run(100, { display_title: stackTitle({ app: HEAD }) })];
      w.runs[PRD] = [];
    }),
    final: 'failure',
    missing: PRD_NAME,
  },
  {
    name: 'a full-stack run of the switch set prd does not count for the set test',
    world: change((w) => {
      w.runs['full-stack-e2e.yml'] = [];
      w.runs[PRD] = [run(105, { display_title: prdTitle() }), run(205, { display_title: prdTitle({ app: HEAD }) })];
      w.jobs[205] = [job('Resolve heads'), job(prdJob())];
    }),
    final: 'failure',
    missing: 'full-stack-e2e.yml',
  },
  {
    name: 'a full-stack run of the switch set prd of another app commit fails',
    world: withJobs(105, [job('Resolve heads'), job(prdJob({ app: OLD }))]),
    final: 'failure',
    missing: PRD_NAME,
  },
  {
    name: 'a full-stack run of the switch set prd with a failed job fails',
    world: withJobs(105, [job('Resolve heads'), job('Shard 1', 'failure'), job(prdJob())]),
    final: 'failure',
    missing: PRD_NAME,
  },
  ...[
    ['on branch develop', { branch: 'develop' }],
    ['with a wallet-api override', { walletApi: '107' }],
    ['with an app override of another commit', { app: OLD }],
  ].map(([what, title]) => ({
    name: `a full-stack run of the switch set prd ${what} fails, whatever its summary job says`,
    world: withRun(PRD, [run(105, { display_title: prdTitle(title) })]),
    final: 'failure',
    missing: PRD_NAME,
  })),
  {
    name: 'a full-stack run of the switch set prd with the app override = this head passes',
    world: withRun(PRD, [run(105, { display_title: prdTitle({ app: HEAD }) })]),
    final: 'success',
  },
  {
    name: 'a newer failed full-stack run of the switch set prd fails, whatever an older success says',
    world: withRun(PRD, [
      run(105, { display_title: prdTitle() }),
      run(205, { display_title: prdTitle(), conclusion: 'failure' }),
    ]),
    final: 'failure',
    missing: PRD_NAME,
  },
  {
    name: 'a running full-stack run of the switch set prd fails while the set test passed',
    world: change((w) =>
      w.runs[PRD].push(run(205, { display_title: prdTitle(), status: 'in_progress', conclusion: null })),
    ),
    final: 'failure',
    missing: PRD_NAME,
  },
  {
    name: 'a newer successful full-stack run of the switch set prd does not hide a failed run of the set test',
    world: change((w) => {
      w.runs['full-stack-e2e.yml'].push(run(200, { display_title: stackTitle(), conclusion: 'failure' }));
      w.runs[PRD] = [run(300, { display_title: prdTitle() })];
      w.jobs[300] = w.jobs[105];
    }),
    final: 'failure',
    missing: 'full-stack-e2e.yml',
  },
  // Review 1 (wallet-api): only the newest counted run at the head decides, and a counted run that has not completed
  // fails the suite; no older success hides a failed, cancelled, queued or running newer run.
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
    name: 'a re-run in progress of a failed run fails, whatever an older success says',
    world: withRun('handbook-check.yaml', [
      run(104, { run_started_at: '2026-12-12T09:00:00Z' }),
      run(204, { status: 'in_progress', conclusion: null, run_attempt: 2, run_started_at: '2026-12-12T11:00:00Z' }),
    ]),
    final: 'failure',
    missing: 'handbook-check.yaml',
  },
  {
    name: 'a queued re-run of an older run fails while the newest run succeeded',
    world: change((w) => {
      w.runs['visual.yml'] = [
        run(101, { status: 'queued', conclusion: null, run_attempt: 2, run_started_at: '2026-12-12T09:00:00Z' }),
        run(201, { run_started_at: '2026-12-12T10:00:00Z' }),
      ];
      w.jobs[201] = w.jobs[101];
    }),
    final: 'failure',
    missing: 'visual.yml',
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
    name: `a review bot run ${what} fails`,
    world: withRun('pr-review-bot.yml', [run(103, title === undefined ? {} : { display_title: title })]),
    final: 'failure',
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
    name: 'no release review record fails',
    world: withComments(passRecords[1]),
    final: 'failure',
    missing: 'release-review',
  },
  {
    name: 'no Cloudflare security review record fails',
    world: withComments(passRecords[0]),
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
    final: 'failure',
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
    final: 'failure',
    missing: 'full-stack-e2e.yml',
  },
  {
    name: 'a green pull_request run of the review bot with the right name does not count',
    world: change((w) => {
      w.runs['pr-review-bot.yml'] = [run(302, { event: 'pull_request', display_title: botTitle() })];
      w.jobs[302] = [job('review')];
    }),
    final: 'failure',
    missing: 'pr-review-bot.yml',
  },
  // Review 2: a permission answer of HTTP 404 is no write access; any other error stops the run.
  {
    name: 'a recorder GitHub answers with HTTP 404 has no write access',
    world: change((w) => w.fail.push([`repos/${REPO}/collaborators/alice/permission`, 'gh: Not Found (HTTP 404)'])),
    final: 'failure',
    missing: 'release-review',
  },
  {
    name: 'an HTTP 500 whose text holds 404 stops the run with the status pending',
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
    final: 'failure',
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
    name: 'a record of a bot account without an App fails',
    world: withComments(comment('erin', record('release-review'), bot('erin')), passRecords[1]),
    final: 'failure',
    missing: 'release-review',
  },
  {
    name: 'a record of a recorder with read access fails',
    world: withComments(comment('carol', record('release-review')), passRecords[1]),
    final: 'failure',
    missing: 'release-review',
  },
  {
    name: 'a record of an account with write access that is no recorder fails',
    world: withComments(comment('frank', record('release-review')), passRecords[1]),
    final: 'failure',
    missing: 'release-review',
  },
  {
    name: 'a record of an account with no access fails',
    world: change((w) => {
      w.comments = [comment('ghost', record('release-review')), passRecords[1]];
      w.recorders = '["ghost", "bob"]';
    }),
    final: 'failure',
  },
  { name: 'recorders as a comma-separated list pass', world: withRecorders(' alice , bob '), final: 'success' },
  { name: 'recorders compare without case', world: withRecorders('["Alice", "BOB"]'), final: 'success' },
  { name: 'unset recorders let no record count', world: withRecorders(undefined), final: 'failure' },
  { name: 'empty recorders let no record count', world: withRecorders(''), final: 'failure' },
  { name: 'an empty recorder list lets no record count', world: withRecorders('[]'), final: 'failure' },
  { name: 'malformed recorder JSON lets no record count', world: withRecorders('["alice", "bob"'), final: 'failure' },
  {
    name: 'a recorder JSON object lets no record count',
    world: withRecorders('{"alice": true, "bob": true}'),
    final: 'failure',
  },
  {
    name: 'a recorder entry that is no string spoils the list',
    world: withRecorders('["alice", "bob", 7]'),
    final: 'failure',
  },
  {
    name: 'a recorder entry that is no login spoils the list',
    world: withRecorders('["alice", "bob", "x y"]'),
    final: 'failure',
  },
  { name: 'an empty entry spoils a comma-separated list', world: withRecorders('alice,,bob'), final: 'failure' },
  {
    name: 'a bot entry spoils a comma-separated list',
    world: withRecorders('alice,bob,dfx-agent[bot]'),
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
    name: 'a failing gate fails the job on a pull_request event',
    world: withComments(),
    event: 'pull_request',
    final: 'failure',
    exit: 1,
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
  // A status is posted only when it differs from the newest status of the context on the commit.
  {
    name: 'an unchanged verdict is not posted again',
    world: change((w) => (w.statuses = [status('success', SUCCESS_TEXT)])),
    final: 'unchanged',
  },
  {
    name: 'an unchanged failure is not posted again',
    world: change((w) => {
      w.comments = [];
      w.statuses = [status('failure', 'Missing on this head: release-review cloudflare-security-review')];
    }),
    final: 'unchanged',
  },
  {
    name: 'a description cut to 140 characters that is unchanged is not posted again',
    world: change((w) => {
      w.runs = {};
      w.comments = [];
      const all = [...HEAVY, PRD_NAME, 'release-review', 'cloudflare-security-review'];
      w.statuses = [status('failure', `Missing on this head: ${all.join(' ')}`.slice(0, 140))];
    }),
    final: 'unchanged',
  },
  {
    name: 'a changed verdict is posted',
    world: change((w) => (w.statuses = [status('failure', 'Missing on this head: release-review')])),
    final: 'success',
  },
  {
    name: 'only the newest status of the context counts',
    world: change(
      (w) => (w.statuses = [status('failure', 'Missing on this head: x'), status('success', SUCCESS_TEXT)]),
    ),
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
  script,
});
export const check = (c, script) => judge(c, runGate(c.world, caseOptions(c, script)));
const checkAsync = async (c, script) => judge(c, await runGateAsync(c.world, caseOptions(c, script)));
function judge(c, got) {
  const expectedExit = c.exit ?? 0;
  const problems = [];
  if (got.status !== expectedExit) problems.push(`exit ${got.status}, expected ${expectedExit}`);
  const onHead = got.statuses.filter((s) => s.sha === HEAD);
  if (got.statuses.some((s) => s.context !== CONTEXT)) problems.push('a status with another context');
  if (c.final === 'none' || c.final === 'unchanged') {
    if (got.statuses.length > 0) problems.push(`statuses were set: ${JSON.stringify(got.statuses)}`);
  } else {
    if (onHead.length !== 1) problems.push(`${onHead.length} statuses on the head, expected exactly one`);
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
  const failing = runGate(change((w) => (w.runs = {})));
  for (const status of failing.statuses) assert.ok(status.description.length <= 140, status.description);
  assert.ok(failing.statuses.at(-1).description.startsWith('Missing on this head: '));
});

test('release gate: a description over 140 characters is cut, and the cut text counts as unchanged', () => {
  const world = change((w) => {
    w.runs = {};
    w.comments = [];
  });
  const first = runGate(world);
  const posted = first.statuses.at(-1);
  assert.equal(posted.state, 'failure');
  assert.equal(posted.description.length, 140);
  const again = runGate({ ...world, statuses: [status(posted.state, posted.description)] });
  assert.deepEqual(again.statuses, []);
});

test('release gate: it starts no workflow, checks out nothing and reads the recorders only from the variable', () => {
  for (const script of [resolveScript(), gateScript()]) {
    assert.doesNotMatch(script, /gh\s+workflow\s+run|\/dispatches|gh\s+run\s+rerun|git\s+(clone|checkout|fetch)/);
    assert.doesNotMatch(script, /recorders\.(json|txt|ya?ml)|GITHUB_WORKSPACE|\.github\//);
  }
  const workflow = parse(GATE_YML);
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
  [
    'the switch set prd of the full-stack run',
    'for suite in $heavy full-stack-e2e.yml:prd; do',
    'for suite in $heavy; do',
  ],
  ['the run name suffix of the switch set prd', "suffix=' switch set prd'", "suffix=''"],
  [
    'the suffix of the run name without an app override',
    'backend -)\\($suffix)", "Full-stack',
    'backend -)", "Full-stack',
  ],
  ['the suffix of the run name with the app override', 'backend -)\\($suffix)"]', 'backend -)"]'],
  ['the run name of the review bot', 'pr-review-bot.yml) titles=', 'pr-review-bot-unknown.yml) titles='],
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
  ['the success of the newest heavy run', `elif [ "$conclusion" != 'success' ]; then`, 'elif false; then'],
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
    `post "$judging" error 'The release gate could not judge this head; see the run' || true`,
    'true',
  ],
  ['the comparison with the newest status', 'if [ "$current" = "$wanted" ]; then', 'if false; then'],
  ['the cut of the compared text', 'description="${3:0:140}" current wanted', 'description="$3" current wanted'],
  [
    'only the newest status of the context',
    "'[.[] | select(.context == $context)][0] // {} | {state, description}'",
    "'[.[]][0] // {} | {state, description}'",
  ],
  [
    'the end of judging after a failure',
    `post "$head" failure "Missing on this head: \${missing[*]}"\n  judging=''`,
    `post "$head" failure "Missing on this head: \${missing[*]}"`,
  ],
  ['the outcome', 'if [ "${#missing[@]}" -eq 0 ]; then', 'if true; then'],
  [
    'the failed job on a pull_request event',
    `if [ "$EVENT" = 'pull_request' ]; then\n    exit 1`,
    'if false; then\n    exit 1',
  ],
  [
    'the failed job of a case variant of the release pull request',
    `if [ "$EVENT" = 'pull_request' ]; then\n    echo "::error::#\${NUMBER}: a pull request into main`,
    'if false; then\n    echo "::error::#${NUMBER}: a pull request into main',
  ],
  ['the status context', "context='Release gate (main)'", "context='Release gate'"],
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
  ...Object.fromEntries(HEAVY.map((file) => [`the heavy suite ${file}`, `no run of ${file} fails`])),
  'the app commit of the full-stack run': 'a full-stack run of another app commit fails',
  'the branch in the summary job of the full-stack run': 'a full-stack run whose summary job names another branch fails',
  'the run names of the full-stack run': 'a full-stack run on branch develop fails, whatever its summary job says',
  'the switch set prd of the full-stack run': 'no full-stack run of the switch set prd fails',
  'the run name suffix of the switch set prd': 'no full-stack run of the switch set prd fails',
  'the suffix of the run name without an app override': 'no full-stack run of the switch set prd fails',
  'the suffix of the run name with the app override':
    'a full-stack run of the switch set test with the app override = this head does not count for the set prd',
  'the run name of the review bot':
    'a run with another run name neither counts nor blocks, also when newer, failed or running',
  'the run name filter': 'a full-stack run on branch develop fails, whatever its summary job says',
  'the head of a pull_request event':
    'on a pull_request event a head that moved since the event fails the job without a status',
  'the skipped jobs': 'a successful heavy run with a skipped job fails',
  'the neutral jobs': 'a successful heavy run with a skipped job fails',
  'a run without jobs': 'a heavy run without jobs fails',
  'the head of a heavy run': 'a heavy run on another head fails',
  'the start by hand of a heavy run': 'a heavy run not started by hand fails',
  'a counted run that has not completed': 'a queued re-run of an older run fails while the newest run succeeded',
  'the order of the counted runs': 'a newer failed run fails also when GitHub lists it first',
  'only the newest counted run': 'a second successful full-stack run of the head passes',
  'the start of the latest attempt':
    'a successful re-run of an older run, started after a newer failed run, counts as the newest',
  'the success of the newest heavy run': 'a failed heavy run fails',
  'the repository of a heavy run': 'a heavy run of a fork fails',
  'the release review': 'no release review record fails',
  'the Cloudflare security review': 'no Cloudflare security review record fails',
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
  'the head of a record': 'records for an older head fail',
  'the exact HTTP 404': 'an HTTP 500 whose text holds 404 stops the run with the status pending',
  'a recorder unknown to GitHub': 'a recorder GitHub answers with HTTP 404 has no write access',
  'the fail of a newest entry': 'a fail record beside a pass record fails',
  'the block of a newest entry': 'an edited record of a recorder blocks its kind until a newer record follows',
  'the block for both kinds': 'an edited record of a recorder blocks its kind until a newer record follows',
  "another recorder's pass overrides a fail or block": "a recorder's newer record lifts their block only for its kind",
  "only each recorder's newest entry": "a recorder's newer records of both kinds lift their own block",
  'a fail beats a pass in one comment': 'a fail and a pass of one kind in one comment: the fail counts',
  'the reason of the newest block': 'a record in a review comment newer than an edit names the review comment',
  'the write permission': 'a record of a recorder with read access fails',
  'the user type of a recorder': 'a record of a bot account without an App fails',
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
    'an HTTP 500 whose text holds 404 stops the run with the status pending',
  'the comparison with the newest status': 'an unchanged verdict is not posted again',
  'the cut of the compared text': 'a description cut to 140 characters that is unchanged is not posted again',
  'only the newest status of the context': 'a status of another context does not count',
  'the end of judging after a failure': 'a failing gate fails the job on a pull_request event',
  'the outcome': 'no run of full-stack-e2e.yml fails',
  'the failed job on a pull_request event': 'a failing gate fails the job on a pull_request event',
  'the failed job of a case variant of the release pull request':
    'a same-repository branch Staging into main fails its pull_request run without a status',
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
