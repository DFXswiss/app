#!/usr/bin/env node
// The switch report of a full-stack run, from Playwright's JSON report (merged over all shards in CI):
//
// 1. Per switch, which cases ran in which position: every case that depends on a switch records its position on itself
//    (annotation `switch`, `<name>=on|off`, specs/fixtures/feature-switches.ts followSwitch; `wallet-api:<feature>=...`
//    for the wallet-api side). The table goes to stdout and, in GitHub Actions, to the job summary.
// 2. Fails when a switch of the run's set (src/config/features/<set>.json) was followed by no case: a switch no case
//    follows is a switch whose positions nothing proves.
// 3. Fails on a skipped case. A skipped case is no evidence, whatever its reason: a case that depends on a switch runs
//    its function while the switch is on and proves the feature unreachable while it is off. Only two kinds of skip
//    stay, and both are listed: a pending case (`test.fixme`, a gap the spec declares in every switch set) and a skip
//    named in specs/registry/expected-skips.json with its reason (a limit of the harness that is no switch).
// 4. Fails when a case failed, or when the report holds no case at all.
//
// Usage: node e2e-stack/scripts/switch-report.mjs <report.json> <switch set> [<features dir>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const [reportFile, set, featuresDirArg] = process.argv.slice(2);
if (!reportFile || !set) {
  console.error('usage: switch-report.mjs <report.json> <switch set> [<features dir>]');
  process.exit(2);
}
if (!['test', 'prd'].includes(set)) {
  console.error(`switch-report: the switch set must be test or prd (got '${set}')`);
  process.exit(2);
}
const featuresDir = featuresDirArg ?? path.join(here, '../../src/config/features');
const switches = JSON.parse(fs.readFileSync(path.join(featuresDir, `${set}.json`), 'utf8'));
const expectedSkips = JSON.parse(fs.readFileSync(path.join(here, '../specs/registry/expected-skips.json'), 'utf8'));
const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));

/** Every test of the report with its file, its title path and its outcome. */
function collect(suite, titles, file, out) {
  const suiteFile = suite.file ?? file;
  const suiteTitles = suite.title && suite.title !== suiteFile ? [...titles, suite.title] : titles;
  for (const spec of suite.specs ?? []) {
    for (const t of spec.tests ?? []) {
      // Playwright lists an annotation added while the case runs on the case and on its result: each once.
      const annotations = [
        ...new Map(
          [...(t.annotations ?? []), ...(t.results ?? []).flatMap((r) => r.annotations ?? [])].map((a) => [
            `${a.type}\n${a.description ?? ''}`,
            a,
          ]),
        ).values(),
      ];
      out.push({
        file: spec.file ?? suiteFile,
        title: [...suiteTitles.filter((title) => !/\.ts$/.test(title)), spec.title].join(' › '),
        project: t.projectName,
        status: t.status,
        annotations,
      });
    }
  }
  for (const child of suite.suites ?? []) collect(child, suiteTitles, suiteFile, out);
  return out;
}

const tests = (report.suites ?? []).flatMap((suite) => collect(suite, [], suite.file, []));
const errors = [];
if (tests.length === 0) errors.push('the report holds no case');

const failed = tests.filter((t) => t.status === 'unexpected' || t.status === 'flaky');
for (const t of failed) errors.push(`failed: ${t.file} › ${t.title} (${t.status})`);

const pending = [];
const allowed = [];
for (const t of tests.filter((entry) => entry.status === 'skipped')) {
  if (t.annotations.some((a) => a.type === 'fixme')) {
    pending.push(t);
    continue;
  }
  const entry = expectedSkips.find((skip) => skip.file === path.basename(t.file) && skip.title === t.title);
  if (entry) {
    allowed.push({ ...t, reason: entry.reason });
    continue;
  }
  const reason = t.annotations.find((a) => a.type === 'skip')?.description ?? 'no reason given';
  errors.push(`skipped: ${t.file} › ${t.title} (${reason}); a skipped case is no evidence`);
}

// Per switch: the cases in each position.
const positions = new Map();
for (const t of tests.filter((entry) => entry.status !== 'skipped')) {
  for (const a of t.annotations.filter((entry) => entry.type === 'switch')) {
    const match = /^((?:wallet-api:)?\w+)=(on|off)$/.exec(a.description ?? '');
    if (!match) {
      errors.push(`malformed switch annotation '${a.description}' on ${t.file} › ${t.title}`);
      continue;
    }
    const [, name, position] = match;
    if (!name.startsWith('wallet-api:') && !(name in switches)) {
      errors.push(`${t.file} › ${t.title} follows ${name}, which the set ${set} does not hold`);
      continue;
    }
    if (!name.startsWith('wallet-api:') && (switches[name] ? 'on' : 'off') !== position) {
      errors.push(
        `${t.file} › ${t.title} ran ${name} ${position}, the set ${set} has it ${switches[name] ? 'on' : 'off'}`,
      );
    }
    const byPosition = positions.get(name) ?? { on: new Set(), off: new Set() };
    byPosition[position].add(`${path.basename(t.file)} › ${t.title}`);
    positions.set(name, byPosition);
  }
}
for (const name of Object.keys(switches)) {
  if (!positions.has(name))
    errors.push(`no case followed the switch ${name} (${switches[name] ? 'on' : 'off'} in ${set})`);
}

const lines = [];
lines.push(`### Switches of the set \`${set}\` (src/config/features/${set}.json)`, '');
lines.push('| Switch | Position | Cases |', '| --- | --- | --- |');
for (const name of [...positions.keys()].sort()) {
  const byPosition = positions.get(name);
  for (const position of ['on', 'off']) {
    if (byPosition[position].size === 0) continue;
    lines.push(`| \`${name}\` | ${position} | ${[...byPosition[position]].sort().join('<br>')} |`);
  }
}
lines.push(
  '',
  `Cases: ${tests.length}, failed: ${failed.length}, pending (test.fixme): ${pending.length}, expected skips: ${allowed.length}.`,
);
for (const t of pending) lines.push(`- pending: ${path.basename(t.file)} › ${t.title}`);
for (const t of allowed) lines.push(`- expected skip: ${path.basename(t.file)} › ${t.title}: ${t.reason}`);
if (errors.length > 0) {
  lines.push('', '#### The switch report fails', '');
  for (const error of errors) lines.push(`- ${error}`);
}
const text = `${lines.join('\n')}\n`;
process.stdout.write(text);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
process.exit(errors.length > 0 ? 1 : 0);
