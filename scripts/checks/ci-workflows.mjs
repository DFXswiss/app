// The CI workflow table (docs/ci-workflows.md) against the workflow files (.github/workflows/*.yml and *.yaml).
//
// The table has one row per workflow file and nothing else but its heading. checkTable() fails when
// - a workflow file has no row, a row names no workflow file, or a file has two rows (a one-to-one match);
// - the trigger cell of a row differs from the triggers of its file as renderTriggers() writes them (event, activity
//   types, branches, branches-ignore, paths, cron, the workflows of workflow_run, and "from <default branch>" for the
//   events GitHub runs from the default branch's file), so a new, removed or changed trigger or branch fails;
// - the condition cell of a row lacks a fact the job conditions of its file hold: every pull request head and base
//   pair (`head -> base`), every branch a job is limited to (`github.ref == 'refs/heads/<branch>'`), every comment
//   marker (`<NAME>:v1`), a label a condition reads, the words "disabled on GitHub" for a disabled workflow, and for a
//   canceller (every job skipped on every trigger) the words "job always skipped" and its concurrency group prefix;
// - the mean or n of a row is not exactly the measurement of its file in MEASUREMENTS (mean in mm:ss, rounded to the
//   nearest second, half up; n a positive integer), or a canceller's row is not `skipped` with n `0`;
// - a row names a GitHub-managed workflow (`dynamic/...`) that DYNAMIC does not list, or one DYNAMIC lists is missing.
//
// The live settings below are no part of the repository and were read from the GitHub API on 2026-12-17:
// GET /repos/DFXswiss/app (default_branch) and GET /repos/DFXswiss/app/actions/workflows (state). Registrations of
// workflows whose file no longer exists (for example chromatic.yml, visual-regression.yml, e2e-paired-push-event.yml,
// and the GitHub-managed dynamic/github-code-scanning/codeql) are not listed: they have no file and no run that counts.
export const DEFAULT_BRANCH = 'develop';
export const DISABLED = new Set(['handbook-deploy.yaml', 'prd.yml']);

// Measurements (mean seconds, sample size). Method: GitHub Actions REST API, queried 2026-12-17 19:39 UTC.
// Per workflow GET /repos/DFXswiss/app/actions/workflows/<file>/runs?status=success&per_page=100; of these the most
// recent up to 20 runs with run_attempt = 1 (re-runs excluded) created from 2026-11-18 to the cutoff; for a workflow
// that starts only by hand only runs with event workflow_dispatch; for the disabled handbook-deploy.yaml from
// 2026-10-01, and a disabled workflow counts its historical runs only. Per run GET /actions/runs/<id>/jobs?per_page=100;
// the active time of a run is the length of the union of the start-to-end intervals of its successful jobs, so queue
// time and gaps between jobs are not counted and parallel jobs are not counted twice. Cancelled runs, runs whose jobs
// were all skipped (no runner time) and failed runs do not count. The mean is the arithmetic mean of these active times.
// Reproduce: repeat both queries with the same filters and cutoff; later runs change the sample, so a new measurement
// replaces a whole entry (mean and n) here and in the table together. Limits: the sample is small for workflows that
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

// GitHub-managed workflows without a file that run today (Code Quality, observed on pull request refs), with the
// exact trigger cell of their row.
export const DYNAMIC = { 'dynamic/github-code-quality/codeql': 'GitHub-managed, no YAML' };

export const HEADER = ['Workflow', 'Triggers', 'Job runs when', 'Mean (mm:ss)', 'n'];

// The job condition of every canceller: false on both of its triggers (push and pull_request closed).
const CANCELLER_IF = "github.event_name != 'push' && github.event_name != 'pull_request'";
const FROM_DEFAULT = new Set(['issue_comment', 'schedule', 'workflow_run']);
const KNOWN_KEYS = new Set(['types', 'branches', 'branches-ignore', 'paths', 'workflows', 'inputs']);

export function formatMean(seconds) {
  const s = Math.round(seconds);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function eventsOf(on) {
  if (typeof on === 'string') return [[on, null]];
  if (Array.isArray(on)) return on.map((e) => [e, null]);
  return Object.entries(on ?? {});
}

// One trigger item per event (one per cron of schedule), in the order of the file.
export function renderTriggers(doc, defaultBranch = DEFAULT_BRANCH) {
  const items = [];
  for (const [event, cfg] of eventsOf(doc.on)) {
    if (event === 'schedule') {
      for (const { cron } of cfg) items.push(`schedule ${cron} from ${defaultBranch}`);
      continue;
    }
    const c = cfg ?? {};
    const unknown = Object.keys(c).filter((k) => !KNOWN_KEYS.has(k));
    if (unknown.length) throw new Error(`${event}: unsupported trigger key ${unknown.join(', ')}`);
    let item = event;
    if (c.types) item += ` [${c.types.join(', ')}]`;
    if (event === 'push' || event === 'pull_request') {
      const into = event === 'pull_request' ? ' into' : ':';
      if (c.branches) item += `${into} ${c.branches.join(', ')}`;
      else if (c['branches-ignore']) item += `${into} all branches except ${c['branches-ignore'].join(', ')}`;
      else item += `${into} all branches`;
    }
    if (c.paths) item += `; paths: ${c.paths.join(', ')}`;
    if (c.workflows) item += ` of ${c.workflows.join(', ')}`;
    if (FROM_DEFAULT.has(event)) item += ` from ${defaultBranch}`;
    items.push(item);
  }
  return items;
}

function jobConditions(doc) {
  return Object.values(doc.jobs ?? {}).map((j) => (j.if === undefined ? '' : String(j.if)));
}

export function isCanceller(doc) {
  const conds = jobConditions(doc);
  return conds.length > 0 && conds.every((c) => c === CANCELLER_IF || c === 'false');
}

// The facts of the job conditions that the condition cell must name.
export function requiredFacts(doc, file) {
  const text = jobConditions(doc).join('\n');
  const facts = new Set();
  for (const m of text.matchAll(/github\.base_ref == '([^']+)' && github\.head_ref == '([^']+)'/g)) {
    facts.add(`${m[2]} -> ${m[1]}`);
  }
  for (const m of text.matchAll(
    /head_branch == '([^']+)' && github\.event\.workflow_run\.pull_requests\[0\]\.base\.ref == '([^']+)'/g,
  )) {
    facts.add(`${m[1]} -> ${m[2]}`);
  }
  for (const m of text.matchAll(/github\.ref == 'refs\/heads\/([^']+)'/g)) facts.add(m[1]);
  for (const m of text.matchAll(/([A-Z0-9][A-Z0-9-]*):v1/g)) facts.add(m[1]);
  if (/label/i.test(text)) facts.add('label');
  if (DISABLED.has(file)) facts.add('disabled on GitHub');
  if (isCanceller(doc)) {
    facts.add('job always skipped');
    facts.add(String(doc.concurrency?.group ?? '').split('${{')[0]);
  }
  facts.delete('');
  return [...facts];
}

const cellCode = (s) => s.replace(/^`|`$/g, '');

// The rows of the only table of the document; anything but a heading and the table is an error.
export function parseTable(md) {
  const errors = [];
  const lines = md.split('\n');
  const rows = [];
  let header = null;
  lines.forEach((line, i) => {
    if (line.trim() === '' || (i === 0 && line.startsWith('# '))) return;
    if (!line.startsWith('|')) {
      errors.push(`line ${i + 1}: only one heading and one table are allowed: ${line}`);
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

function workflowOf(cell) {
  const link = /^\[`([^`]+)`\]\(\.\.\/\.github\/workflows\/([^)]+)\)$/.exec(cell);
  if (link) return link[1] === link[2] ? { file: link[1] } : { error: `link target ${link[2]} differs` };
  const dyn = /^`(dynamic\/[^`]+)`$/.exec(cell);
  if (dyn) return { file: dyn[1] };
  return { error: 'the workflow cell must be [`<file>`](../.github/workflows/<file>) or `dynamic/<name>`' };
}

// files: { '<file name>': <parsed YAML> } of every *.yml and *.yaml under .github/workflows.
export function checkTable(md, files, opts = {}) {
  const measurements = opts.measurements ?? MEASUREMENTS;
  const dynamic = opts.dynamic ?? DYNAMIC;
  const { rows, errors } = parseTable(md);
  const seen = new Set();
  for (const { line, cells } of rows) {
    const at = `line ${line}`;
    if (cells.length !== HEADER.length) {
      errors.push(`${at}: ${cells.length} cells, expected ${HEADER.length}`);
      continue;
    }
    const [wfCell, trigCell, condCell, meanCell, nCell] = cells;
    const wf = workflowOf(wfCell);
    if (wf.error) {
      errors.push(`${at}: ${wf.error}`);
      continue;
    }
    const { file } = wf;
    if (seen.has(file)) {
      errors.push(`${at}: duplicate row for ${file}`);
      continue;
    }
    seen.add(file);
    const doc = files[file];
    const isDynamic = file.startsWith('dynamic/');
    if (isDynamic && !(file in dynamic)) {
      errors.push(`${at}: ${file} is no GitHub-managed workflow in use`);
      continue;
    }
    if (!isDynamic && !doc) {
      errors.push(`${at}: ${file} is no file under .github/workflows`);
      continue;
    }
    const triggers = trigCell.split('<br>').map((t) => cellCode(t.trim()));
    const expected = isDynamic ? [dynamic[file]] : renderTriggers(doc);
    if (triggers.join('\n') !== expected.join('\n')) {
      errors.push(`${at}: triggers of ${file} drifted; expected: ${expected.map((t) => `\`${t}\``).join('<br>')}`);
    }
    if (!isDynamic) {
      for (const fact of requiredFacts(doc, file)) {
        if (!condCell.includes(fact)) errors.push(`${at}: the condition cell of ${file} must name "${fact}"`);
      }
    }
    if (!isDynamic && isCanceller(doc)) {
      if (meanCell !== 'skipped' || nCell !== '0') errors.push(`${at}: ${file} has only skipped jobs: skipped | 0`);
      continue;
    }
    if (!/^\d{2,}:[0-5]\d$/.test(meanCell) || !/^[1-9]\d*$/.test(nCell)) {
      errors.push(`${at}: invalid duration "${meanCell}" or n "${nCell}" for ${file}`);
      continue;
    }
    const m = measurements[file];
    if (!m) errors.push(`${at}: no measurement for ${file}`);
    else if (meanCell !== formatMean(m.mean) || nCell !== String(m.n)) {
      errors.push(`${at}: ${file} must show ${formatMean(m.mean)} | ${m.n} (measured), not ${meanCell} | ${nCell}`);
    }
  }
  for (const file of Object.keys(files)) if (!seen.has(file)) errors.push(`missing row for ${file}`);
  for (const file of Object.keys(dynamic)) if (!seen.has(file)) errors.push(`missing row for ${file}`);
  for (const file of Object.keys(measurements)) {
    if (!(file in files) && !(file in dynamic)) errors.push(`measurement for ${file}, which is no workflow`);
    else if (file in files && isCanceller(files[file])) errors.push(`measurement for ${file}, whose jobs only skip`);
  }
  return errors;
}
