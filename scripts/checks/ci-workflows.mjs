// The CI workflow table (docs/ci-workflows.md) against the workflow files (.github/workflows/*.yml and *.yaml).
//
// The file is one table and nothing else, of five columns: the workflow (a short name linked to its YAML; one row may
// link several files that share the other cells, as the cancellers do), what starts it automatically for each of the
// branches main, staging and develop, and its mean active runtime. A branch cell names only automatic starts that do
// work, as labels joined by ` + `, or is `—`:
// - `push`: a push to that branch;
// - `PR`: a pull request into that branch (the target branch); `release PR`: only the release pull request into it
//   (develop → staging, staging → main), as its job conditions require;
// - `PR after Review 1`: a pull request into develop once the Review 1 record of its head exists (the Hub of
//   agent.dfx.swiss dispatches a light workflow, one with workflow_dispatch and the input head, by itself, so it
//   counts as automatic);
// - `schedule`, `comment`, `CI run`: schedule, issue_comment and workflow_run, which GitHub takes from the default
//   branch's file only, so they belong to the develop cell.
// Every cell of a workflow that starts only by hand (workflow_dispatch), of a workflow disabled on GitHub and of a
// canceller (every job skipped on every trigger) is `—`; a canceller's runtime is `—` as well, the others keep theirs.
// WORKFLOWS holds the canonical cells of every file and the digest of its full triggers and job conditions; the sample
// sizes are in MEASUREMENTS. checkTable() fails when
// - a workflow file is linked by no row or by two, a link names no workflow file, or a row without a link is no
//   GitHub-managed workflow of DYNAMIC (a one-to-one match); also a file without a WORKFLOWS entry and an entry
//   without a file;
// - a branch cell differs from the canonical cell of a file of its row (a swapped or missing branch included);
// - the digest of a file's `on` and the `if` of each of its jobs (digestOf) differs from WORKFLOWS: any change of an
//   event, activity type, branch, path, cron, input or job condition, that is of the startup logic, fails until its
//   cells are reviewed and its digest updated;
// - the canonical cells contradict the YAML by the rules of the labels above (checkEntry);
// - the runtime cell is not `—` for exactly the cancellers (every job skipped on every trigger, no runner time),
//   or not mm:ss of the file's entry in MEASUREMENTS (rounded to the nearest second, half up) for every other file;
// - anything but the table is in the file.
//
// The live settings below are no part of the repository and were read from the GitHub API on 2026-12-17:
// GET /repos/DFXswiss/app (default_branch) and GET /repos/DFXswiss/app/actions/workflows (state). Registrations of
// workflows whose file no longer exists (for example chromatic.yml, visual-regression.yml, e2e-paired-push-event.yml,
// and the GitHub-managed dynamic/github-code-scanning/codeql) are not listed: they have no file and no run that counts.
import { createHash } from 'node:crypto';

export const DEFAULT_BRANCH = 'develop';
export const BRANCHES = ['main', 'staging', 'develop'];
export const DISABLED = new Set(['handbook-deploy.yaml', 'prd.yml']);

// Measurements (mean seconds, sample size n). Method: GitHub Actions REST API, queried 2026-12-17 19:39 UTC.
// Per workflow GET /repos/DFXswiss/app/actions/workflows/<file>/runs?status=success&per_page=100; of these the most
// recent up to 20 runs with run_attempt = 1 (re-runs excluded) created from 2026-11-18 to the cutoff; for a workflow
// that starts only by hand only runs with event workflow_dispatch; for the disabled handbook-deploy.yaml from
// 2026-10-01, and a disabled workflow counts its historical runs only. Per run GET /actions/runs/<id>/jobs?per_page=100;
// the active time of a run is the length of the union of the start-to-end intervals of its successful jobs, so queue
// time and gaps between jobs are not counted and parallel jobs are not counted twice. Cancelled runs, runs whose jobs
// were all skipped (no runner time) and failed runs do not count. The mean is the arithmetic mean of these active times.
// The cancellers have no successful runner job (every job skipped, no runner time) and no entry.
// Reproduce: repeat both queries with the same filters and cutoff; later runs change the sample, so a new measurement
// replaces a whole entry (mean and n) here and the table cell together. Limits: the sample is small for workflows that
// run rarely (n below 20), runner speed varies between runs, and a run's work depends on its change (for example the
// Jest scope of pr.yml), so the mean is no limit and no estimate of one run.
export const MEASUREMENTS = {
  'auto-release-pr.yaml': { mean: 23.6, n: 20 },
  'codeql.yml': { mean: 123.8, n: 5 },
  'dev.yml': { mean: 299.2, n: 20 },
  'dynamic/github-code-quality/codeql': { mean: 121.8, n: 20 },
  'full-stack-e2e.yml': { mean: 2040.2, n: 4 },
  'handbook-check.yaml': { mean: 57, n: 5 },
  'handbook-deploy.yaml': { mean: 45.5, n: 20 },
  'pr-review-bot.yml': { mean: 130, n: 5 },
  'pr.yml': { mean: 251.4, n: 20 },
  'prd.yml': { mean: 304.2, n: 4 },
  'release-gate-main.yml': { mean: 11.9, n: 20 },
  'release-source-branch.yml': { mean: 20.8, n: 20 },
  'stg.yml': { mean: 318.1, n: 16 },
  'visual-update.yml': { mean: 576.1, n: 20 },
  'visual.yml': { mean: 439.1, n: 20 },
};

const NONE = '—';
const cells = (main, staging, develop) => ({ main, staging, develop });
const OFF = cells(NONE, NONE, NONE);
const DAILY = cells(NONE, NONE, 'schedule');
const RELEASE = cells('release PR', 'release PR', NONE);

// GitHub-managed workflows without a file that run today: the workflow cell and the branch cells of their row. Code
// Quality was observed on pull request refs; it analyses pull requests into the default branch.
export const DYNAMIC = {
  'dynamic/github-code-quality/codeql': { name: 'Code Quality (GitHub-managed)', ...cells(NONE, NONE, 'PR') },
};

// The canonical branch cells and the digest (digestOf) of every workflow file.
export const WORKFLOWS = {
  'auto-release-pr.yaml': { ...cells(NONE, 'push', 'push'), digest: '1752b9f8c6e0f52b' },
  'codeql.yml': { ...DAILY, digest: '1748fc5622a4e4ca' },
  'dev.yml': { ...cells(NONE, NONE, 'push'), digest: '98af066b5012525d' },
  'full-stack-e2e.yml': { ...OFF, digest: '03a4e2d5195e4114' },
  'handbook-check.yaml': { ...OFF, digest: 'c4a313e3701a4505' },
  'handbook-deploy.yaml': { ...OFF, digest: 'c1d3944fec7a0c99' },
  'heavy-cancel-codeql.yml': { ...OFF, digest: 'c3a733b550af8b5e' },
  'heavy-cancel-full-stack-e2e.yml': { ...OFF, digest: 'c3a733b550af8b5e' },
  'heavy-cancel-handbook-check.yml': { ...OFF, digest: 'c3a733b550af8b5e' },
  'heavy-cancel-pr-review-bot.yml': { ...OFF, digest: 'c3a733b550af8b5e' },
  'heavy-cancel-visual-update.yml': { ...OFF, digest: 'c3a733b550af8b5e' },
  'heavy-cancel-visual.yml': { ...OFF, digest: 'c3a733b550af8b5e' },
  'light-cancel-pr-ci.yml': { ...OFF, digest: 'c3a733b550af8b5e' },
  'pr-review-bot.yml': { ...DAILY, digest: '1f5dd966a150d840' },
  'pr.yml': { ...cells('push', NONE, 'push + PR after Review 1'), digest: '91046ae6906e6fbd' },
  'prd.yml': { ...OFF, digest: '33fd63b22ec94cbd' },
  'release-gate-main.yml': { ...cells('release PR', NONE, NONE), digest: '8b5d80b540a2d5a8' },
  'release-source-branch.yml': { ...RELEASE, digest: '3072d6a8cdfbb813' },
  'stg.yml': { ...cells(NONE, 'push', NONE), digest: 'ec4acf581509ea06' },
  'visual-update.yml': { ...OFF, digest: 'fcb2cda1b1424746' },
  'visual.yml': { ...OFF, digest: '6701a5035e452ff8' },
};

// The workflows the Hub of agent.dfx.swiss replaced, by file and name: the A38 guard and its pull request signal, and
// the gate that dispatched the light checks after Review 1. retiredProblems() fails when a file comes back, a workflow
// carries one of the names or a workflow_run lists one, and when a workflow the Hub starts after Review 1 (a
// `PR after Review 1` cell) lacks workflow_dispatch with the input head.
export const RETIRED = {
  'a38-guard.yml': 'dfx pr guard',
  'a38-pr-event.yml': 'a38 pr event',
  'ci-after-review-1.yml': 'ci after review 1',
};

export const HEADER = ['Workflow', ...BRANCHES, 'Ø mm:ss'];
const LABELS = ['push', 'PR', 'release PR', 'PR after Review 1', 'schedule', 'comment', 'CI run'];

// The job condition of every canceller: false on both of its triggers (push and pull_request closed).
const CANCELLER_IF = "github.event_name != 'push' && github.event_name != 'pull_request'";

export function formatMean(seconds) {
  const s = Math.round(seconds);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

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

// The labels the YAML gives a branch cell, by the rules at the top of this file: none for a workflow that starts only
// by hand, is disabled on GitHub or only skips.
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

export function parseCell(cell) {
  if (cell === NONE) return { labels: new Set() };
  const parts = cell.split(' + ');
  const bad = parts.find((p) => !LABELS.includes(p));
  if (bad !== undefined) return { error: `unknown label "${bad}" (allowed: ${LABELS.join(', ')}, ${NONE})` };
  if (new Set(parts).size !== parts.length) return { error: `a label repeats in "${cell}"` };
  return { labels: new Set(parts) };
}

// The errors of a WORKFLOWS entry against its YAML.
export function checkEntry(file, doc, entry) {
  const errors = [];
  const actual = digestOf(doc);
  if (entry.digest !== actual) {
    errors.push(`${file}: triggers or job conditions changed (digest ${actual}); review its cells and digest`);
  }
  for (const branch of BRANCHES) {
    const cell = parseCell(entry[branch]);
    if (cell.error) {
      errors.push(`${file} ${branch}: ${cell.error}`);
      continue;
    }
    const want = [...expectedLabels(file, doc, branch)].sort().join(' + ');
    const got = [...cell.labels].sort().join(' + ');
    if (want !== got) errors.push(`${file} ${branch}: the YAML gives "${want || NONE}", the cell "${entry[branch]}"`);
  }
  return errors;
}

// The rows of the table; the file holds nothing else.
export function parseTable(md) {
  const errors = [];
  const rows = [];
  let header = null;
  md.split('\n').forEach((line, i) => {
    if (line.trim() === '') return;
    if (!line.startsWith('|')) {
      errors.push(`line ${i + 1}: the file holds only the table: ${line}`);
      return;
    }
    const parts = line
      .slice(1, line.endsWith('|') ? -1 : undefined)
      .split('|')
      .map((c) => c.trim());
    if (!header) header = parts;
    else if (parts.every((c) => /^:?-+:?$/.test(c))) return;
    else rows.push({ line: i + 1, cells: parts });
  });
  if (!header || header.join('|') !== HEADER.join('|')) errors.push(`the table header must be: ${HEADER.join(' | ')}`);
  return { rows, errors };
}

// The files a workflow cell links, or the GitHub-managed workflow it names.
function filesOf(cell, dynamic) {
  const links = [...cell.matchAll(/\[[^\]]+\]\(([^)]*)\)/g)].map((m) => m[1]);
  if (links.length === 0) {
    const file = Object.keys(dynamic).find((f) => dynamic[f].name === cell);
    return file ? { files: [file] } : { error: `"${cell}" links no workflow file and is no GitHub-managed workflow` };
  }
  const bad = links.find((l) => !/^\.\.\/\.github\/workflows\/[^/]+\.ya?ml$/.test(l));
  if (bad) return { error: `link ${bad} is not ../.github/workflows/<file>.yml or .yaml` };
  return { files: links.map((l) => l.slice('../.github/workflows/'.length)) };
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
export function checkTable(md, files, opts = {}) {
  const measurements = opts.measurements ?? MEASUREMENTS;
  const dynamic = opts.dynamic ?? DYNAMIC;
  const workflows = opts.workflows ?? WORKFLOWS;
  const { rows, errors } = parseTable(md);
  const seen = new Set();
  for (const { line, cells: row } of rows) {
    const at = `line ${line}`;
    if (row.length !== HEADER.length) {
      errors.push(`${at}: ${row.length} cells, expected ${HEADER.length}`);
      continue;
    }
    const [wfCell, ...rest] = row;
    const meanCell = rest[BRANCHES.length];
    const linked = filesOf(wfCell, dynamic);
    if (linked.error) {
      errors.push(`${at}: ${linked.error}`);
      continue;
    }
    for (const file of linked.files) {
      if (seen.has(file)) {
        errors.push(`${at}: ${file} is in two rows`);
        continue;
      }
      seen.add(file);
      const isDynamic = file in dynamic;
      if (!isDynamic && !files[file]) {
        errors.push(`${at}: ${file} is no file under .github/workflows`);
        continue;
      }
      const entry = isDynamic ? dynamic[file] : workflows[file];
      if (!entry) errors.push(`${at}: WORKFLOWS has no entry for ${file}`);
      else {
        BRANCHES.forEach((branch, i) => {
          if (rest[i] !== entry[branch]) errors.push(`${at}: ${branch} of ${file} must be: ${entry[branch]}`);
        });
      }
      if (!isDynamic && isCanceller(files[file])) {
        if (meanCell !== NONE) errors.push(`${at}: ${file} has only skipped jobs: ${NONE}`);
        continue;
      }
      const m = measurements[file];
      if (!m) errors.push(`${at}: no measurement for ${file}`);
      else if (meanCell !== formatMean(m.mean)) {
        errors.push(`${at}: ${file} must show ${formatMean(m.mean)} as measured, not ${meanCell}`);
      }
    }
  }
  for (const file of Object.keys(files)) {
    if (!seen.has(file)) errors.push(`missing row for ${file}`);
    if (workflows[file]) errors.push(...checkEntry(file, files[file], workflows[file]));
  }
  for (const file of Object.keys(dynamic)) if (!seen.has(file)) errors.push(`missing row for ${file}`);
  for (const file of Object.keys(workflows)) if (!(file in files)) errors.push(`WORKFLOWS entry ${file} has no file`);
  for (const [file, m] of Object.entries(measurements)) {
    if (!(file in files) && !(file in dynamic)) errors.push(`measurement for ${file}, which is no workflow`);
    else if (file in files && isCanceller(files[file])) errors.push(`measurement for ${file}, whose jobs only skip`);
    if (!(m.mean > 0 && Number.isInteger(m.n) && m.n > 0)) errors.push(`invalid measurement for ${file}`);
  }
  return errors;
}
