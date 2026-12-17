// The CI workflow table (docs/ci-workflows.md) against the workflow files (.github/workflows/*.yml and *.yaml).
//
// The file is one table and nothing else, of three columns: the workflow (a short name linked to its YAML; one row may
// link several files that share the other two cells, as the cancellers do), when it starts automatically, and its mean
// active runtime. WORKFLOWS below holds for every file the canonical text of the second column and the digest of its
// full triggers and job conditions; the sample sizes are in MEASUREMENTS. checkTable() fails when
// - a workflow file is linked by no row or by two, a link names no workflow file, or a row without a link is no
//   GitHub-managed workflow of DYNAMIC (a one-to-one match); also a file without a WORKFLOWS entry and an entry
//   without a file;
// - the digest of a file's `on` and the `if` of each of its jobs (digestOf) differs from WORKFLOWS: any change of an
//   event, activity type, branch, path, cron, input or job condition, that is of the startup logic, fails until its
//   text is reviewed and its digest updated;
// - the text contradicts the YAML: a push branch is not named, `disabled` does not start the text of exactly the
//   workflows disabled on GitHub, or `manual` is not the text of exactly the workflows that start only by hand;
// - the runtime cell is not `skipped` for exactly the cancellers (every job skipped on every trigger, no runner time),
//   or not mm:ss of the file's entry in MEASUREMENTS (rounded to the nearest second, half up) for every other file;
// - anything but the table is in the file.
//
// The live settings below are no part of the repository and were read from the GitHub API on 2026-12-17:
// GET /repos/DFXswiss/app (default_branch) and GET /repos/DFXswiss/app/actions/workflows (state). Registrations of
// workflows whose file no longer exists (for example chromatic.yml, visual-regression.yml, e2e-paired-push-event.yml,
// and the GitHub-managed dynamic/github-code-scanning/codeql) are not listed: they have no file and no run that counts.
// The default branch develop is where GitHub takes issue_comment, schedule and workflow_run workflows from.
import { createHash } from 'node:crypto';

export const DEFAULT_BRANCH = 'develop';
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
  'a38-guard.yml': { mean: 31.2, n: 20 },
  'a38-pr-event.yml': { mean: 3.6, n: 20 },
  'auto-release-pr.yaml': { mean: 23.6, n: 20 },
  'ci-after-review-1.yml': { mean: 6.6, n: 20 },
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

// GitHub-managed workflows without a file that run today: the workflow cell and the text of their row. Code Quality
// was observed on pull request refs.
export const DYNAMIC = {
  'dynamic/github-code-quality/codeql': { name: 'Code Quality (GitHub-managed)', auto: 'PR' },
};

const MANUAL = 'manual';
const CANCEL = 'push, PR closed';
const RELEASE_PRS = 'PR develop → staging, staging → main';

// The text of the column "Automatic on" and the digest (digestOf) of every workflow file.
export const WORKFLOWS = {
  'a38-guard.yml': { auto: 'A38 comment, PR CI run, every 30 min', digest: '43166e4db5577b37' },
  'a38-pr-event.yml': { auto: RELEASE_PRS, digest: 'bf8423f37e8d705b' },
  'auto-release-pr.yaml': { auto: 'push develop, staging', digest: '1752b9f8c6e0f52b' },
  'ci-after-review-1.yml': { auto: 'PR → develop (Review 1; draft: ci)', digest: 'e83e7c840736bf48' },
  'codeql.yml': { auto: MANUAL, digest: 'ff6b21ca1ecafe83' },
  'dev.yml': { auto: 'push develop', digest: '163a2f0290b60338' },
  'full-stack-e2e.yml': { auto: MANUAL, digest: '9b77f3811ef2c106' },
  'handbook-check.yaml': { auto: MANUAL, digest: 'c4a313e3701a4505' },
  'handbook-deploy.yaml': { auto: 'disabled (push develop)', digest: 'c1d3944fec7a0c99' },
  'heavy-cancel-codeql.yml': { auto: CANCEL, digest: 'e4189889b237fecb' },
  'heavy-cancel-full-stack-e2e.yml': { auto: CANCEL, digest: 'e4189889b237fecb' },
  'heavy-cancel-handbook-check.yml': { auto: CANCEL, digest: 'e4189889b237fecb' },
  'heavy-cancel-pr-review-bot.yml': { auto: CANCEL, digest: 'e4189889b237fecb' },
  'heavy-cancel-visual-update.yml': { auto: CANCEL, digest: 'e4189889b237fecb' },
  'heavy-cancel-visual.yml': { auto: CANCEL, digest: 'e4189889b237fecb' },
  'light-cancel-pr-ci.yml': { auto: 'push (not develop, staging, main), PR closed', digest: 'c3a733b550af8b5e' },
  'pr-review-bot.yml': { auto: MANUAL, digest: 'fefa3d20db4db215' },
  'pr.yml': { auto: 'push develop, staging, main; PR → develop (Review 1); release PRs', digest: '5a60c0c8bf7cbb49' },
  'prd.yml': { auto: 'disabled (push main)', digest: '33fd63b22ec94cbd' },
  'release-gate-main.yml': { auto: 'PR staging → main, release record, every 15 min', digest: 'e63e045325110b32' },
  'release-source-branch.yml': { auto: RELEASE_PRS, digest: '3072d6a8cdfbb813' },
  'stg.yml': { auto: 'push staging', digest: '7bcdcf9ad0b56ba2' },
  'visual-update.yml': { auto: MANUAL, digest: 'f2139db40aa0b782' },
  'visual.yml': { auto: MANUAL, digest: '1555e158341f9d73' },
};

export const HEADER = ['Workflow', 'Automatic on', 'Ø mm:ss'];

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
  if (typeof on === 'string') return [[on, null]];
  if (Array.isArray(on)) return on.map((e) => [e, null]);
  return Object.entries(on ?? {});
}

export function isCanceller(doc) {
  const conds = Object.values(doc.jobs ?? {}).map((j) => String(j.if));
  return conds.length > 0 && conds.every((c) => c === CANCELLER_IF || c === 'false');
}

export function isManualOnly(doc) {
  const events = eventsOf(doc.on);
  return events.length > 0 && events.every(([e]) => e === 'workflow_dispatch');
}

export function pushBranches(doc) {
  return eventsOf(doc.on).flatMap(([event, cfg]) => (event === 'push' ? (cfg?.branches ?? []) : []));
}

// The errors of a WORKFLOWS entry against its YAML.
export function checkEntry(file, doc, { auto, digest }) {
  const errors = [];
  const actual = digestOf(doc);
  if (digest !== actual) {
    errors.push(`${file}: triggers or job conditions changed (digest ${actual}); review its text and digest`);
  }
  for (const branch of pushBranches(doc)) {
    if (!auto.includes(branch)) errors.push(`${file}: the text must name the push branch "${branch}"`);
  }
  if (DISABLED.has(file) !== auto.startsWith('disabled')) {
    errors.push(`${file}: "disabled" starts the text exactly when the workflow is disabled on GitHub`);
  }
  if (isManualOnly(doc) !== (auto === MANUAL)) {
    errors.push(`${file}: "${MANUAL}" is the text exactly when the workflow starts only by hand`);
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
    const cells = line
      .slice(1, line.endsWith('|') ? -1 : undefined)
      .split('|')
      .map((c) => c.trim());
    if (!header) header = cells;
    else if (cells.every((c) => /^:?-+:?$/.test(c))) return;
    else rows.push({ line: i + 1, cells });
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

// files: { '<file name>': <parsed YAML> } of every *.yml and *.yaml under .github/workflows.
export function checkTable(md, files, opts = {}) {
  const measurements = opts.measurements ?? MEASUREMENTS;
  const dynamic = opts.dynamic ?? DYNAMIC;
  const workflows = opts.workflows ?? WORKFLOWS;
  const { rows, errors } = parseTable(md);
  const seen = new Set();
  for (const { line, cells } of rows) {
    const at = `line ${line}`;
    if (cells.length !== HEADER.length) {
      errors.push(`${at}: ${cells.length} cells, expected ${HEADER.length}`);
      continue;
    }
    const [wfCell, autoCell, meanCell] = cells;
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
      const auto = isDynamic ? dynamic[file].auto : workflows[file]?.auto;
      if (auto === undefined) errors.push(`${at}: WORKFLOWS has no entry for ${file}`);
      else if (autoCell !== auto) errors.push(`${at}: "Automatic on" of ${file} must be: ${auto}`);
      if (!isDynamic && isCanceller(files[file])) {
        if (meanCell !== 'skipped') errors.push(`${at}: ${file} has only skipped jobs: skipped`);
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
