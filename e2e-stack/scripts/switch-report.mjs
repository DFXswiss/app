#!/usr/bin/env node
// The switch report of a whole full-stack run, from Playwright's JSON report merged over all shards
// (.github/workflows/full-stack-e2e.yml, the summary job; CONTRIBUTING.md, "The switch set of a run").
//
// A case that depends on a switch records its position on itself: the annotation `switch` with `<name>=on|off` for a
// switch of the app (followSwitch of specs/fixtures/follow-switch.ts) and with a prefix, such as `wallet-api:` or
// `dfx-api:`, for one of a backend, which the case reads at runtime. The report lists per switch the cases of each
// position, on stdout and in GitHub Actions in the job summary, and fails
// - when the report holds no case, or a case failed;
// - when a shard delivered no blob report, so its cases are missing here (only with SHARDS_DIR, the folder of the downloaded
//   shard artifacts `e2e-shard-<n>`, and SHARDS, their number, as the workflow sets them; a shard without a case has one);
// - when a case ran an app switch in another position than the set of the run has, or follows one the set does not hold;
// - when the sets test and prd differ in a switch and no case followed it: nothing then proves its position in this set;
// - when a case was skipped while an app switch it follows is off: such a case proves the off position instead. A shared
//   case (specs/shared/) also runs on real environments and skips there by rule (docs/test-environments.md): it is
//   listed, and counts for no position, so another case has to prove the off position;
// - when a case was skipped without a reason.
// A runtime switch-off is no position of the set: the annotation `runtime-switch-off` with `<name>=off`, or `switch` with
// `<name>=off (runtime override)`. Such a case counts for no position of that switch, also where it recorded the set's.
// Listed without failing: a switch with the same position in both sets that no case follows, a pending case (test.fixme)
// and a case skipped with a reason, such as a wallet-api without the feature or a measurement started on its own.
//
// Usage: node e2e-stack/scripts/switch-report.mjs <report.json> <test|prd> [<features dir>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [reportFile, set, featuresDirArg] = process.argv.slice(2);
if (!reportFile || !['test', 'prd'].includes(set)) {
  console.error('usage: switch-report.mjs <report.json> <test|prd> [<features dir>]');
  process.exit(2);
}
const featuresDir =
  featuresDirArg ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src/config/features');
const readSet = (name) => JSON.parse(fs.readFileSync(path.join(featuresDir, `${name}.json`), 'utf8'));
const sets = { test: readSet('test'), prd: readSet('prd') };
const switches = sets[set];
const onOff = (value) => (value ? 'on' : 'off');

/** Every case of the report with its file, its title, its status and its annotations, each annotation once. */
function collect(suite, titles, out) {
  for (const spec of suite.specs ?? []) {
    for (const entry of spec.tests ?? []) {
      // Playwright lists an annotation a case adds while it runs on the case and on its result.
      const all = [
        ...(entry.annotations ?? []),
        ...(entry.results ?? []).flatMap((result) => result.annotations ?? []),
      ];
      const annotations = [...new Map(all.map((a) => [`${a.type} ${a.description ?? ''}`, a])).values()];
      out.push({
        name: `${path.basename(spec.file ?? suite.file)} › ${[...titles, spec.title].join(' › ')}`,
        shared: /(^|\/)shared\//.test(spec.file ?? suite.file),
        status: entry.status,
        annotations,
      });
    }
  }
  for (const child of suite.suites ?? []) collect(child, [...titles, child.title], out);
  return out;
}

const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
// The outermost suites are the files, whose title is the file name.
const cases = (report.suites ?? []).flatMap((suite) => collect(suite, [], []));
const errors = [];
if (cases.length === 0) errors.push('the report holds no case');
if (process.env.SHARDS_DIR) {
  const count = Number(process.env.SHARDS);
  if (!Number.isInteger(count) || count < 1)
    errors.push(`SHARDS is no number of shards: '${process.env.SHARDS ?? ''}'`);
  for (let shard = 1; shard <= count; shard += 1) {
    const blobs = path.join(process.env.SHARDS_DIR, `e2e-shard-${shard}`, 'blob-report');
    if (!fs.existsSync(blobs) || !fs.readdirSync(blobs).some((file) => file.endsWith('.zip')))
      errors.push(`shard ${shard} of ${count} delivered no blob report: its cases are missing in this report`);
  }
}

const positions = new Map();
const pending = [];
const skipped = [];
for (const { name, shared, status, annotations } of cases) {
  const followed = [];
  const runtimeOff = new Set(
    annotations.filter((a) => a.type === 'runtime-switch-off').map((a) => (a.description ?? '').replace(/=off$/, '')),
  );
  for (const { description } of annotations.filter((a) => a.type === 'switch')) {
    if (description?.endsWith('(runtime override)')) continue;
    const [, key, position] = /^(\S.*?)=(on|off)\b/.exec(description ?? '') ?? [];
    if (!key) errors.push(`${name}: the switch annotation '${description}' names no position`);
    else followed.push({ key, position, app: !key.includes(':') });
  }
  for (const { key, position, app } of followed.filter((entry) => entry.app)) {
    if (!(key in switches)) errors.push(`${name} follows ${key}, which the set ${set} does not hold`);
    else if (onOff(switches[key]) !== position)
      errors.push(`${name} ran ${key} ${position}, the set ${set} has it ${onOff(switches[key])}`);
  }

  if (status === 'skipped') {
    const reason = annotations.find((a) => a.type === 'skip')?.description;
    const off = followed.filter((entry) => entry.app && entry.position === 'off').map((entry) => entry.key);
    if (annotations.some((a) => a.type === 'fixme')) pending.push(name);
    else if (off.length > 0 && !shared)
      errors.push(`${name} was skipped while ${off.join(', ')} is off: it proves nothing of it`);
    else if (!reason) errors.push(`${name} was skipped without a reason`);
    else skipped.push(`${name}: ${reason}`);
    continue;
  }
  if (status !== 'expected') errors.push(`${name} failed (${status})`);
  for (const { key, position } of followed.filter((entry) => !runtimeOff.has(entry.key))) {
    if (!positions.has(key)) positions.set(key, { on: new Set(), off: new Set() });
    positions.get(key)[position].add(name);
  }
}

const names = [...new Set([...Object.keys(sets.test), ...Object.keys(sets.prd)])].sort();
const unfollowed = names.filter((name) => !positions.has(name));
const differs = (name) => sets.test[name] !== sets.prd[name];
for (const name of unfollowed.filter(differs))
  errors.push(
    `no case followed ${name} (${name in switches ? onOff(switches[name]) : 'absent'} in ${set}), in which the sets differ`,
  );

const list = (title, entries) => (entries.length === 0 ? [] : ['', `${title}:`, '', ...entries.map((e) => `- ${e}`)]);
const text = [
  `### Switches of the set \`${set}\` (src/config/features/${set}.json)`,
  '',
  '| Switch | Position | Cases |',
  '| --- | --- | --- |',
  ...[...positions.keys()]
    .sort()
    .flatMap((key) =>
      ['on', 'off']
        .filter((position) => positions.get(key)[position].size > 0)
        .map((position) => `| \`${key}\` | ${position} | ${positions.get(key)[position].size} |`),
    ),
  ...list(
    'Followed by no case, the same in both sets',
    unfollowed.filter((name) => !differs(name)),
  ),
  ...list('Pending (test.fixme)', pending),
  ...list('Skipped with a reason, no evidence', skipped),
  ...list('**The switch report fails**', errors),
  '',
].join('\n');
process.stdout.write(text);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
process.exit(errors.length > 0 ? 1 : 0);
