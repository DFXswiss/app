// The CI workflow table (docs/ci-workflows.md) against the workflow files (.github/workflows/*.yml and *.yaml).
//
// The file is one table and one line below it, nothing else. The table has the columns Workflow, PR, develop, staging
// and main. A cell holds the mean time of a run there from its start to its end, as a person waits for it:
// - `5.9 min`: checks, tests and control work; the time counts in the last row, `Total`;
// - `(5.8 min)`: the jobs that carry out a deployment (DEPLOY_JOBS); the time does not count in `Total`. A workflow with
//   both kinds of jobs shows both, `0.9 min (4.1 min)`;
// - `not measured`: it runs there, but no recorded run gave its time;
// - `–`: nothing runs there by itself.
// The PR column holds what a pull request into develop starts. What a release pull request starts stands in the column
// of its target branch, beside what a push of that branch starts. `Total` is the sum of the counting times of a column;
// it carries `≥` when a cell of the column is not measured, and says `not measured` when no cell is.
// The line below the table names the workflows that start nothing by themselves: started by hand, disabled on GitHub,
// or a canceller (every job skipped, no runner). DFXswiss/agent#5757 writes this shape into rule 8 of
// docs/a38.md there, with the two limits: RUN_LIMIT per run and TOTAL_LIMIT per column, for the times without brackets.
// A value over a limit is an open defect; overLimits() names them, and the test prints them without failing.
//
// WORKFLOWS holds for every file its name, what starts it on each branch, its times and the digest of its triggers and
// job conditions. renderLines() makes the document from it. checkTable() fails when
// - the document differs from that in anything but the padding of the cells and the colons of the line below the header,
//   an indented row, a blank line inside the table or a missing one below it included;
// - a workflow file has no entry or an entry no file (a one-to-one match);
// - the digest of a file's `on` and the `if` of each of its jobs (digestOf) differs from WORKFLOWS: any change of an
//   event, activity type, branch, path, cron, input or job condition, that is of the startup logic, fails until its
//   starts are reviewed and its digest updated;
// - the starts contradict the YAML (checkEntry). Their labels, joined by ` + `:
//   - `push`: a push to that branch;
//   - `PR`: a pull request into that branch (the target branch); `release PR`: only the release pull request into it
//     (develop → staging, staging → main), as its job conditions require;
//   - `PR after Review 1`: a pull request into develop once the Review 1 record of its head exists (the Hub of
//     agent.dfx.swiss dispatches a light workflow, one with workflow_dispatch and the input head, by itself, so it
//     counts as automatic);
//   - `schedule`, `comment`, `CI run`: schedule, issue_comment and workflow_run, which GitHub takes from the default
//     branch's file only, so they belong to develop;
// - a time is missing for a place where the workflow runs, or given for one where it does not;
// - a time has neither its number of runs nor the reason why that is unknown;
// - a time in brackets belongs to a workflow without a deployment job, a deployment job has a step that checks something
//   (CHECK_COMMAND, CHECK_STEP), a workflow whose every job is a deployment job has a time without brackets, or one with
//   another job as well has only a time in brackets.
//
// The live settings below are no part of the repository and were read from the GitHub API on 2026-12-17:
// GET /repos/DFXswiss/app (default_branch) and GET /repos/DFXswiss/app/actions/workflows (state). Registrations of
// workflows whose file no longer exists (for example chromatic.yml, visual-regression.yml, e2e-paired-push-event.yml,
// and the GitHub-managed dynamic/github-code-scanning/codeql) are not listed: they have no file and no run that counts.
import { createHash } from 'node:crypto';

export const DEFAULT_BRANCH = 'develop';
export const BRANCHES = ['main', 'staging', 'develop'];
export const COLUMNS = ['PR', 'develop', 'staging', 'main'];
export const HEADER = ['Workflow', ...COLUMNS];
export const DISABLED = new Set(['handbook-deploy.yaml', 'prd.yml']);

export const RUN_LIMIT = 3;
export const TOTAL_LIMIT = 10;

// The jobs that carry out a deployment: the build of what is deployed, its publication and the rollout. A job that also
// checks something is none. So the jobs that deploy PRD and the handbook are missing here: each ends with a smoke test.
export const DEPLOY_JOBS = {
  'dev.yml': ['build', 'deploy'],
  'stg.yml': ['build', 'deploy'],
  'prd.yml': ['build-app', 'build-widget'],
};
// What a step that checks something runs, and how it is named.
const CHECK_COMMAND = new RegExp(
  [
    String.raw`\b(?:npm|npx)\s+(?:-\S+\s+)*(?:run\s+(?:-\S+\s+)*)?(?:lint|test|format|type)`,
    String.raw`\b(?:eslint|jest|tsc|playwright\s+test)\b`,
    String.raw`\bprettier\b.*--check\b`,
    String.raw`\bnode\b.*\s--test\b`,
    'type-check',
  ].join('|'),
);
const CHECK_STEP = /\b(?:verify|smoke|test|tests|lint|linter|check|checks)\b/i;

const NONE = '–';
const NOT_MEASURED = 'not measured';
const OFF_LINE = 'Starts nothing by itself: ';
const LABELS = ['push', 'PR', 'release PR', 'PR after Review 1', 'schedule', 'comment', 'CI run'];

const starts = (main, staging, develop) => ({ main, staging, develop });
const OFF = starts('', '', '');

// The entries in the order of the rows. `times`: per column `{ checks, deploy, n }`, the means in minutes with one
// decimal and the number of runs, or null where no recorded run gave a time. Where that number is unknown, `n` is null and
// `unknown` says what is not known about the time. The means were read on 2027-01-02 from the newest successful runs on
// GitHub, from the start of a run to its end, waiting for a runner included. The 5.8 of
// dev.yml is a whole run from before its checks and its deployment became jobs of their own: lint, build and deploy
// together. Only part of it is checks, but no run gave the two parts, so all of it counts until one does. The times of
// pr.yml are from before its work was split into jobs that run side by side.
// A new measurement replaces the time here; the document then follows from renderLines().
const ONE_READING = 'one reading for the whole workflow: its branch is assumed, its number of runs was not given';
export const WORKFLOWS = {
  'pr.yml': {
    name: 'PR CI',
    ...starts('push', '', 'push + PR after Review 1'),
    times: { PR: { checks: 6.6, n: 151 }, develop: { checks: 5.9, n: 28 }, main: null },
    digest: '46a86baa17c16c2e',
  },
  // GitHub-managed, without a file. Code Quality was observed on pull request refs; it analyses pull requests into the
  // default branch.
  'dynamic/github-code-quality/codeql': {
    name: 'Code Quality (GitHub-managed)',
    ...starts('', '', 'PR'),
    times: { PR: null },
  },
  'dev.yml': {
    name: 'DEV CI/CD',
    ...starts('', '', 'push'),
    times: { develop: { checks: 5.8, n: 30 } },
    digest: 'ae4f06c45b679ff6',
  },
  'stg.yml': {
    name: 'STG CI/CD',
    ...starts('', 'push', ''),
    times: { staging: null },
    digest: 'ea4c82b35823db0f',
  },
  'auto-release-pr.yaml': {
    name: 'Auto Release PR',
    ...starts('', 'push', 'push'),
    times: { develop: { checks: 0.7, n: null, unknown: ONE_READING }, staging: null },
    digest: '1752b9f8c6e0f52b',
  },
  'release-source-branch.yml': {
    name: 'Release source branch',
    note: 'release PR only',
    ...starts('release PR', 'release PR', ''),
    times: { staging: { checks: 0.8, n: null, unknown: ONE_READING }, main: null },
    digest: '3072d6a8cdfbb813',
  },
  'release-gate-main.yml': {
    name: 'release gate',
    note: 'release PR into main only',
    ...starts('release PR', '', ''),
    times: { main: null },
    digest: '8b5d80b540a2d5a8',
  },
  // Disabled on GitHub (DISABLED).
  'prd.yml': { name: 'PRD CI/CD', ...OFF, digest: '33fd63b22ec94cbd' },
  'handbook-deploy.yaml': { name: 'Handbook Deploy', ...OFF, digest: '91fb264ddce55baa' },
  // Every job skipped, no runner.
  'light-cancel-pr-ci.yml': { name: 'cancel light PR CI', ...OFF, digest: 'c3a733b550af8b5e' },
};

const isDynamic = (file) => file.startsWith('dynamic/');

// The workflows the Hub of agent.dfx.swiss replaced, by file and name: the A38 guard and its pull request signal, and
// the gate that dispatched the light checks after Review 1. retiredProblems() fails when a file comes back, a workflow
// carries one of the names or a workflow_run lists one, and when a workflow the Hub starts after Review 1 (the start
// `PR after Review 1`) lacks workflow_dispatch with the input head.
export const RETIRED = {
  'a38-guard.yml': 'dfx pr guard',
  'a38-pr-event.yml': 'a38 pr event',
  'ci-after-review-1.yml': 'ci after review 1',
};

// The job condition of every canceller: false on both of its triggers (push and pull_request closed).
const CANCELLER_IF = "github.event_name != 'push' && github.event_name != 'pull_request'";

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k])]),
    );
  }
  return value ?? null;
}

// SHA-256 (first 16 hex digits) of the canonical JSON of `on` and the `if` of every job (null without one).
export function digestOf(doc) {
  const ifs = Object.fromEntries(Object.entries(doc.jobs ?? {}).map(([id, j]) => [id, j.if ?? null]));
  const text = JSON.stringify(canonical({ on: doc.on, ifs }));
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

function eventsOf(on) {
  if (typeof on === 'string') return { [on]: null };
  if (Array.isArray(on)) return Object.fromEntries(on.map((e) => [e, null]));
  return on ?? {};
}

const conditionsOf = (doc) => Object.values(doc.jobs ?? {}).map((j) => String(j.if));

export function isCanceller(doc) {
  const conds = conditionsOf(doc);
  return conds.length > 0 && conds.every((c) => c === CANCELLER_IF || c === 'false');
}

export function isManualOnly(doc) {
  const events = Object.keys(eventsOf(doc.on));
  return events.length > 0 && events.every((e) => e === 'workflow_dispatch');
}

// Whether a push or pull_request filter of a trigger matches a branch.
function matches(cfg, branch) {
  if (cfg?.branches) return cfg.branches.includes(branch);
  return !(cfg?.['branches-ignore'] ?? []).includes(branch);
}

// The labels the YAML gives a branch, by the rules at the top of this file: none for a workflow that starts only by
// hand, is disabled on GitHub or only skips.
export function expectedLabels(file, doc, branch) {
  const on = eventsOf(doc.on);
  const ifs = conditionsOf(doc).join('\n');
  const labels = new Set();
  if (isManualOnly(doc) || DISABLED.has(file) || isCanceller(doc)) return labels;
  if ('push' in on && matches(on.push, branch)) labels.add('push');
  if ('pull_request' in on && matches(on.pull_request, branch)) {
    labels.add(
      new RegExp(`github\\.base_ref == '${branch}' && github\\.head_ref == '`).test(ifs) ? 'release PR' : 'PR',
    );
  }
  if (branch === DEFAULT_BRANCH) {
    const gate = ifs.includes('First review with ') || 'head' in (on.workflow_dispatch?.inputs ?? {});
    if (gate) labels.add('PR after Review 1');
    if ('schedule' in on) labels.add('schedule');
    if ('issue_comment' in on && !gate) labels.add('comment');
    if ('workflow_run' in on) labels.add('CI run');
  }
  return labels;
}

export function parseStarts(text) {
  if (text === '') return { labels: new Set() };
  const parts = text.split(' + ');
  const bad = parts.find((p) => !LABELS.includes(p));
  if (bad !== undefined) return { error: `unknown label "${bad}" (allowed: ${LABELS.join(', ')})` };
  if (new Set(parts).size !== parts.length) return { error: `a label repeats in "${text}"` };
  return { labels: new Set(parts) };
}

// The columns an entry runs in, in the order of the table.
export function columnsOf(entry) {
  const found = new Set();
  for (const branch of BRANCHES) {
    for (const label of parseStarts(entry[branch]).labels ?? []) {
      found.add(label === 'PR' || label === 'PR after Review 1' ? 'PR' : branch);
    }
  }
  return COLUMNS.filter((column) => found.has(column));
}

// The errors of an entry's starts against its YAML.
export function checkEntry(file, doc, entry) {
  const errors = [];
  const actual = digestOf(doc);
  if (entry.digest !== actual) {
    errors.push(`${file}: triggers or job conditions changed (digest ${actual}); review its starts and digest`);
  }
  for (const branch of BRANCHES) {
    const cell = parseStarts(entry[branch]);
    if (cell.error) {
      errors.push(`${file} ${branch}: ${cell.error}`);
      continue;
    }
    const want = [...expectedLabels(file, doc, branch)].sort().join(' + ');
    const got = [...cell.labels].sort().join(' + ');
    if (want !== got) errors.push(`${file} ${branch}: the YAML gives "${want}", the entry "${entry[branch]}"`);
  }
  return errors;
}

const isMinutes = (value) => value > 0 && Math.abs(value * 10 - Math.round(value * 10)) < 1e-9;

// The errors of an entry's times: one per column it runs in, brackets only for deployment jobs.
export function checkTimes(file, doc, entry, deployJobs = []) {
  const errors = [];
  const times = entry.times ?? {};
  const columns = columnsOf(entry);
  for (const column of columns) if (!(column in times)) errors.push(`${file} ${column}: no time`);
  for (const id of deployJobs) {
    const job = doc.jobs[id];
    if (!job) errors.push(`${file}: the deployment job ${id} does not exist`);
    else if (
      (job.steps ?? []).some(({ run, name }) => CHECK_COMMAND.test(String(run)) || CHECK_STEP.test(String(name)))
    ) {
      errors.push(`${file}: the job ${id} checks something, so it is no deployment job`);
    }
  }
  const onlyDeploys = deployJobs.length > 0 && Object.keys(doc.jobs).every((id) => deployJobs.includes(id));
  for (const [column, time] of Object.entries(times)) {
    if (!columns.includes(column)) errors.push(`${file} ${column}: a time, but nothing starts there`);
    if (time === null) continue;
    const values = [time.checks, time.deploy].filter((value) => value !== undefined);
    if (values.length === 0 || !values.every(isMinutes)) {
      errors.push(`${file} ${column}: a time is a number of minutes over 0 with one decimal`);
    }
    const isExplained = typeof time.unknown === 'string' && time.unknown.trim() !== '';
    if (!(Number.isInteger(time.n) && time.n > 0) && !(time.n === null && isExplained)) {
      errors.push(`${file} ${column}: a time needs its number of runs n, or n: null and what is unknown about it`);
    }
    if (time.deploy !== undefined && deployJobs.length === 0) {
      errors.push(`${file} ${column}: brackets, but no deployment job`);
    }
    if (time.deploy !== undefined && time.checks === undefined && !onlyDeploys) {
      errors.push(`${file} ${column}: only a time in brackets, but a job that is no deployment job`);
    }
    if (time.checks !== undefined && onlyDeploys) {
      errors.push(`${file} ${column}: every job is a deployment job, so its time stands in brackets`);
    }
  }
  return errors;
}

const minutes = (value) => `${value.toFixed(1)} min`;

export function formatTime(time) {
  if (time === undefined) return NONE;
  if (time === null) return NOT_MEASURED;
  return [
    time.checks === undefined ? [] : minutes(time.checks),
    time.deploy === undefined ? [] : `(${minutes(time.deploy)})`,
  ]
    .flat()
    .join(' ');
}

// The cell of the row Total of a column, from the times of its cells (undefined for a dash). A time in brackets counts
// nothing and is no missing time either.
export function formatTotal(times) {
  const cells = times.filter((time) => time !== undefined);
  const isPartial = cells.includes(null);
  if (!cells.some((time) => time?.checks !== undefined)) return isPartial ? NOT_MEASURED : NONE;
  return `${isPartial ? '≥ ' : ''}${minutes(sumOf(cells))}`;
}

// The sum of the times without brackets, in minutes with one decimal.
function sumOf(times) {
  return Math.round(times.reduce((all, time) => all + (time?.checks ?? 0), 0) * 10) / 10;
}

// The values over a limit, each an open defect. A time in brackets has no limit.
export function overLimits(workflows = WORKFLOWS) {
  const entries = Object.values(workflows);
  return COLUMNS.flatMap((column) => {
    const total = sumOf(entries.map((entry) => entry.times?.[column]));
    return [
      ...entries
        .filter((entry) => entry.times?.[column]?.checks > RUN_LIMIT)
        .map(({ name, times }) => `${name}, ${column}: ${minutes(times[column].checks)}, at most ${RUN_LIMIT}`),
      ...(total > TOTAL_LIMIT ? [`Total, ${column}: ${minutes(total)}, at most ${TOTAL_LIMIT}`] : []),
    ];
  });
}

const label = (file, { name, note }) =>
  `${isDynamic(file) ? name : `[${name}](../.github/workflows/${file})`}${note ? ` (${note})` : ''}`;

const tableLine = (cells) => `| ${cells.join(' | ')} |`;

// The lines of the document, each cell of a table line with one space on both sides.
export function renderLines(workflows = WORKFLOWS) {
  const entries = Object.entries(workflows);
  const rows = entries.filter(([, entry]) => columnsOf(entry).length > 0);
  const off = entries.filter(([, entry]) => columnsOf(entry).length === 0);
  return [
    HEADER,
    HEADER.map(() => '---'),
    ...rows.map(([file, entry]) => [label(file, entry), ...COLUMNS.map((c) => formatTime(entry.times?.[c]))]),
    ['Total', ...COLUMNS.map((c) => formatTotal(rows.map(([, entry]) => entry.times?.[c])))],
  ]
    .map(tableLine)
    .concat(off.length > 0 ? ['', `${OFF_LINE}${off.map(([file]) => `\`${file}\``).join(', ')}.`] : []);
}

// The lines of a document in the form of renderLines(): a table line without the padding of its cells, every other line
// as it stands. Padding is spaces only. A line that does not begin and end with a pipe is no table line, so an indented
// row and a row without its outer pipes stay different.
export function readLines(md) {
  return md
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => {
      if (!/^\|.*\|$/.test(line)) return line;
      const cells = line.slice(1, -1).split('|');
      return tableLine(cells.map((cell) => cell.replace(/^ +| +$/g, '').replace(/^:?-+:?$/, '---')));
    });
}

// The errors of the retired workflows (RETIRED) in files: { '<file name>': <parsed YAML> }.
export function retiredProblems(files, workflows = WORKFLOWS) {
  const errors = [];
  const names = Object.values(RETIRED);
  for (const [file, doc] of Object.entries(files)) {
    const on = eventsOf(doc.on);
    if (file in RETIRED) errors.push(`${file} is retired; the Hub of agent.dfx.swiss does its work`);
    const name = String(doc.name).toLowerCase();
    if (names.includes(name)) errors.push(`${file} carries the retired workflow name ${name}`);
    for (const listed of [on.workflow_run?.workflows ?? []].flat()) {
      if (names.includes(String(listed).toLowerCase()))
        errors.push(`${file}: workflow_run lists the retired ${listed}`);
    }
    const afterReview1 = workflows[file]?.develop.split(' + ').includes('PR after Review 1');
    if (afterReview1 && !on.workflow_dispatch?.inputs?.head) {
      errors.push(`${file}: the Hub starts it after Review 1, so it keeps workflow_dispatch with the input head`);
    }
  }
  return errors;
}

// files: { '<file name>': <parsed YAML> } of every *.yml and *.yaml under .github/workflows.
export function checkTable(md, files, { workflows = WORKFLOWS, deployJobs = DEPLOY_JOBS } = {}) {
  const errors = [];
  const want = renderLines(workflows);
  const got = readLines(md);
  for (const line of want) if (!got.includes(line)) errors.push(`missing line: ${line}`);
  for (const line of got) if (!want.includes(line)) errors.push(`unexpected line: ${line}`);
  if (errors.length === 0 && want.join('\n') !== got.join('\n')) errors.push('a line repeats or is out of order');
  for (const file of Object.keys(files)) if (!workflows[file]) errors.push(`WORKFLOWS has no entry for ${file}`);
  for (const [file, entry] of Object.entries(workflows)) {
    const doc = files[file];
    if (!doc && !isDynamic(file)) {
      errors.push(`WORKFLOWS entry ${file} has no file`);
      continue;
    }
    if (doc) errors.push(...checkEntry(file, doc, entry));
    errors.push(...checkTimes(file, doc, entry, deployJobs[file]));
  }
  return errors;
}
