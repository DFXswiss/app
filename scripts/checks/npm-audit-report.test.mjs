import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  EXCEPTIONS_FILE,
  MAX_ROWS,
  MAX_TITLES,
  advisoryId,
  escapeText,
  evaluate,
  main,
  parseArgs,
  parseExceptions,
  render,
  runEntry,
} from './npm-audit-report.mjs';

const GHSA_A = 'GHSA-5vhg-9xg4-cv9m';
const GHSA_B = 'GHSA-7mc2-6phr-23xc';
const GHSA_C = 'GHSA-qj3p-xc97-xw74';
const GHSA_D = 'GHSA-wpg7-2c88-r8xv';

const advisory = (name, id, severity, title = `${name} issue`, source = 1000) => ({
  source,
  name,
  dependency: name,
  title,
  url: `https://github.com/advisories/${id}`,
  severity,
  range: '<9',
});

/** An npm audit report in the npm 7+ shape: {vulnerabilities, metadata.vulnerabilities}. */
const report = (vulnerabilities, counts = {}) => ({
  auditReportVersion: 2,
  vulnerabilities,
  metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, ...counts } },
});

const entry = (name, severity, isDirect, via, nodes = [`node_modules/${name}`]) => ({
  name,
  severity,
  isDirect,
  via,
  nodes,
});

// leaf-high has a high advisory; middle depends on it; app-dep is a direct dependency on middle.
// crit has a critical and a high advisory; low-only has only a low one; cyc-a and cyc-b depend on
// each other, and cyc-a also names a package that is not in the report.
const sample = () =>
  report(
    {
      'leaf-high': entry('leaf-high', 'high', false, [advisory('leaf-high', GHSA_A, 'high', 'Key | leak\nhere')]),
      middle: entry('middle', 'high', false, ['leaf-high']),
      'app-dep': entry('app-dep', 'high', true, ['middle', 'leaf-high']),
      crit: entry('crit', 'critical', true, [advisory('crit', GHSA_C, 'critical'), advisory('crit', GHSA_B, 'high')]),
      'low-only': entry('low-only', 'low', true, [advisory('low-only', GHSA_D, 'low')]),
      'cyc-a': entry('cyc-a', 'moderate', false, ['cyc-b', 'gone']),
      'cyc-b': entry('cyc-b', 'moderate', false, ['cyc-a', advisory('cyc-b', GHSA_D, 'moderate')]),
    },
    { high: 3, critical: 1, low: 1, moderate: 2 },
  );

const exception = (pkg, id, extra = {}) => ({
  advisory: id,
  package: pkg,
  paths: [`node_modules/${pkg}`],
  inDependencies: true,
  reason: 'Build tooling only | never shipped',
  decision: 'Owner, 2026-12-09',
  ...extra,
});

function lintStep(name) {
  const workflow = fs.readFileSync(new URL('../../.github/workflows/pr.yml', import.meta.url), 'utf8');
  const start = workflow.indexOf(`      - name: ${name}\n`);
  assert.ok(start >= 0, `pr.yml has the step "${name}"`);
  const lint = workflow.indexOf('\n  lint:\n');
  const build = workflow.indexOf('\n  build:\n');
  assert.ok(lint < start && start < build, 'the step belongs to the lint job, which every pull request runs');
  return workflow.slice(start, workflow.indexOf('\n      - name:', start + 1));
}

test('the PR workflow runs these tests at full coverage in the lint job and checks the exceptions file', () => {
  const stepText = lintStep('Check the npm audit report');
  assert.doesNotMatch(stepText, /\n {8}if:/, 'the step has no condition');
  for (const flag of ['lines', 'branches', 'functions'])
    assert.match(stepText, new RegExp(`--test-coverage-${flag}=100`));
  assert.match(stepText, /--test-coverage-include='scripts\/checks\/npm-audit-report\.mjs'/);
  assert.match(stepText, /scripts\/checks\/npm-audit-report\.test\.mjs/);
  assert.match(
    stepText,
    /\n {10}node scripts\/checks\/npm-audit-report\.mjs --check-exceptions \.github\/npm-audit-exceptions\.json/,
  );
});

// Runs scripts/checks/npm-audit.sh with an npm that answers each call with the next text, and exits with 1 as npm does
// when it finds something. Gives the exit code, the output and the calls with their cache.
function runAudit(answers) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'npm-audit-'));
  try {
    const calls = path.join(dir, 'calls');
    fs.writeFileSync(calls, '');
    answers.forEach((text, index) => fs.writeFileSync(path.join(dir, `answer-${index + 1}`), text));
    fs.writeFileSync(
      path.join(dir, 'npm'),
      `#!/usr/bin/env bash
echo "$*|$npm_config_cache" >> '${calls}'
cat "${dir}/answer-$(grep -c '' '${calls}')"
exit 1
`,
      { mode: 0o755 },
    );
    const script = fileURLToPath(new URL('npm-audit.sh', import.meta.url));
    const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, TMPDIR: dir };
    const { status, stdout, stderr } = spawnSync('bash', [script], { encoding: 'utf8', env });
    const made = fs.readFileSync(calls, 'utf8').trim().split('\n');
    const left = fs.readdirSync(dir).filter((name) => !/^(npm|calls|answer-\d)$/.test(name));
    return { status, stdout, stderr, calls: made.map((line) => line.split('|')), left };
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}

test('the test run security/npm audit reports the findings of both trees and stays green with them', () => {
  const text = JSON.stringify(sample());
  const { status, stdout, calls, left } = runAudit([text, text]);
  assert.equal(status, 0);
  assert.match(stdout, /^npm audit: 1 critical, 3 high after 0 accepted exceptions/);
  assert.match(stdout, /\n## ❌ Security: 1 critical, 3 high npm audit findings\n/);
  assert.match(stdout, /\| Package \| Severity \| In dependencies \| Advisories \|/);
  assert.deepEqual(
    calls.map(([call]) => call),
    ['audit --json', 'audit --json --omit=dev'],
  );
  // Every audit of a run reads one new, empty cache, and nothing of the run stays behind.
  assert.equal(new Set(calls.map(([, cache]) => cache)).size, 1);
  assert.match(calls[0][1], /\/npm-audit-[^/]+\/[^/]+\/cache$/);
  assert.deepEqual(left, []);
});

test('the test run security/npm audit says so when there is nothing to report', () => {
  // The run reads the committed exceptions, so npm finds what they accept and nothing else.
  const { exceptions } = parseExceptions(fs.readFileSync(new URL(`../../${EXCEPTIONS_FILE}`, import.meta.url), 'utf8'));
  const vulnerabilities = {};
  for (const { package: name, advisory: id, paths } of exceptions) {
    vulnerabilities[name] ??= entry(name, 'high', false, [], paths);
    vulnerabilities[name].via.push(advisory(name, id, 'high'));
  }
  const accepted = JSON.stringify(report(vulnerabilities, { high: Object.keys(vulnerabilities).length }));
  const { status, stdout } = runAudit([accepted, accepted]);
  assert.equal(status, 0);
  assert.match(stdout, new RegExp(`^npm audit: 0 critical, 0 high after ${exceptions.length} accepted exceptions `));
  assert.match(stdout, /\nnpm audit: no high or critical finding beyond the accepted exceptions\.\n$/);
});

test('the test run security/npm audit asks twice and is red without a usable report', () => {
  const clean = JSON.stringify(report({}));
  const failed = '{"error": {"code": "ENOAUDIT"}}';
  assert.equal(runAudit([failed, clean, clean]).status, 0);
  for (const answer of [failed, 'not json', '']) {
    const { status, stdout, stderr, calls } = runAudit([answer, answer, answer]);
    assert.equal(status, 1);
    assert.equal(calls.length, 3);
    assert.doesNotMatch(stdout, /no high or critical finding/);
    assert.match(stderr, /npm audit gave no usable report, so this run analysed no dependency\./);
  }
});

test('the committed exceptions file fits the contract', () => {
  const text = fs.readFileSync(new URL(`../../${EXCEPTIONS_FILE}`, import.meta.url), 'utf8');
  assert.deepEqual(parseExceptions(text).problems, []);
});

test('advisoryId takes the GitHub advisory id from the URL, else the npm source number', () => {
  assert.equal(advisoryId(advisory('x', GHSA_A, 'high')), GHSA_A);
  assert.equal(advisoryId({ source: 1234, url: 'https://npmjs.com/advisories/1234' }), '1234');
  assert.equal(advisoryId({ source: 77 }), '77');
});

test('parseExceptions accepts a valid file and an empty list', () => {
  const file = { description: 'Accepted npm audit findings', exceptions: [exception('crit', GHSA_C)] };
  assert.deepEqual(parseExceptions(JSON.stringify(file)), { exceptions: file.exceptions, problems: [] });
  assert.deepEqual(parseExceptions('{"exceptions": []}'), { exceptions: [], problems: [] });
});

test('parseExceptions refuses a file that does not fit, and then applies no exception', () => {
  assert.match(parseExceptions('{').problems[0], /^not valid JSON: /);
  for (const text of ['[]', 'null', '{"exceptions": {}}']) {
    assert.deepEqual(parseExceptions(text).problems, ['the file is not an object with an array "exceptions"']);
  }

  const paths =
    'needs "paths": the install paths it is accepted for, like "node_modules/a" or "node_modules/a/node_modules/b"';
  const file = {
    extra: true,
    exceptions: [
      exception('crit', GHSA_C),
      'text',
      exception('crit', GHSA_C),
      { ...exception('x', 'CVE-2024-1'), note: 'n' },
      { advisory: GHSA_A, package: ' ', reason: 1, paths: [] },
      exception('y', GHSA_A, { paths: 'node_modules/y' }),
      exception('z', GHSA_A, { paths: ['node_modules/z', 'z'] }),
      exception('w', GHSA_A, { paths: [' '] }),
      exception('v', GHSA_A, { inDependencies: 'yes' }),
      exception('bad`name\n', GHSA_A, { paths: ['node_modules/a`b'] }),
      exception('@scope/Old.Name_1', GHSA_A, {
        paths: ['node_modules/@scope/Old.Name_1', 'node_modules/x/node_modules/@scope/Old.Name_1'],
      }),
    ],
  };
  const result = parseExceptions(JSON.stringify(file));
  assert.deepEqual(result.exceptions, []);
  assert.deepEqual(result.problems, [
    'unknown key "extra"',
    'exceptions[1] is not an object',
    `exceptions[2] repeats crit ${GHSA_C}`,
    'exceptions[3] has the unknown key "note"',
    'exceptions[3]: "CVE-2024-1" is not a GitHub advisory id (GHSA-xxxx-xxxx-xxxx)',
    'exceptions[4] needs a non-empty "package"',
    'exceptions[4] needs a non-empty "reason"',
    'exceptions[4] needs a non-empty "decision"',
    `exceptions[4] ${paths}`,
    'exceptions[4] needs "inDependencies": true or false',
    `exceptions[5] ${paths}`,
    `exceptions[6] ${paths}`,
    `exceptions[7] ${paths}`,
    'exceptions[8] needs "inDependencies": true or false',
    'exceptions[9]: "bad`name\n" is not an npm package name',
    `exceptions[9] ${paths}`,
  ]);
});

test('evaluate counts like npm audit when there is no exception', () => {
  const result = evaluate(sample(), []);
  assert.equal(result.high, 3);
  assert.equal(result.critical, 1);
  assert.equal(result.npmHigh, 3);
  assert.equal(result.npmCritical, 1);
  assert.deepEqual(result.direct, ['app-dep', 'crit']);
  assert.deepEqual(result.applied, []);
  assert.deepEqual(result.uncovered, []);
  assert.deepEqual(result.stale, []);
  assert.deepEqual(result.findings, [
    {
      name: 'crit',
      severity: 'critical',
      inDependencies: null,
      advisories: [
        { id: GHSA_C, severity: 'critical', title: 'crit issue' },
        { id: GHSA_B, severity: 'high', title: 'crit issue' },
      ],
    },
    {
      name: 'leaf-high',
      severity: 'high',
      inDependencies: null,
      advisories: [{ id: GHSA_A, severity: 'high', title: 'Key | leak\nhere' }],
    },
  ]);
});

test('evaluate leaves out accepted advisories at their paths, also from the packages that depend on them', () => {
  const exceptions = [exception('leaf-high', GHSA_A), exception('crit', GHSA_C), exception('gone', GHSA_B)];
  const result = evaluate(sample(), exceptions);
  assert.equal(result.high, 1, 'crit stays high through its second advisory; leaf-high, middle and app-dep drop');
  assert.equal(result.critical, 0);
  assert.deepEqual(result.direct, ['crit']);
  assert.deepEqual(result.applied, [exceptions[0], exceptions[1]]);
  assert.deepEqual(result.uncovered, []);
  assert.deepEqual(result.stale, [exceptions[2]]);
  assert.deepEqual(
    result.findings.map((finding) => [finding.name, finding.severity]),
    [['crit', 'high']],
  );
});

test('evaluate counts an accepted advisory again where the package is installed at a path the exception does not name', () => {
  const audit = sample();
  audit.vulnerabilities['leaf-high'].nodes = ['node_modules/leaf-high', 'node_modules/app-dep/node_modules/leaf-high'];
  audit.vulnerabilities['leaf-high'].via.push(advisory('leaf-high', GHSA_A, 'high', 'Key leak', 1001));
  const accepted = exception('leaf-high', GHSA_A);
  const result = evaluate(audit, [accepted]);
  assert.equal(result.high, 3);
  assert.deepEqual(result.applied, []);
  assert.deepEqual(result.uncovered, [
    { exception: accepted, reason: 'paths', nodes: ['node_modules/app-dep/node_modules/leaf-high'] },
  ]);
  assert.deepEqual(evaluate(audit, [{ ...accepted, paths: audit.vulnerabilities['leaf-high'].nodes }]).applied, [
    { ...accepted, paths: audit.vulnerabilities['leaf-high'].nodes },
  ]);
});

test('evaluate applies an exception for dev tooling only while its advisory stays out of the dependencies tree', () => {
  const devOnly = exception('leaf-high', GHSA_A, { inDependencies: false });
  const otherAdvisory = report({
    'leaf-high': entry('leaf-high', 'low', false, [advisory('leaf-high', GHSA_D, 'low')]),
  });
  for (const runtime of [report({}), otherAdvisory]) {
    const result = evaluate(sample(), [devOnly], runtime);
    assert.deepEqual(result.applied, [devOnly]);
    assert.deepEqual(result.uncovered, []);
    assert.equal(result.high, 0);
  }
});

test('evaluate counts an exception for dev tooling only again when its advisory reaches the dependencies tree', () => {
  const devOnly = exception('leaf-high', GHSA_A, { inDependencies: false });
  const runtime = report({ 'leaf-high': entry('leaf-high', 'high', false, [advisory('leaf-high', GHSA_A, 'high')]) });
  const result = evaluate(sample(), [devOnly], runtime);
  assert.deepEqual(result.applied, []);
  assert.deepEqual(result.uncovered, [{ exception: devOnly, reason: 'dependencies' }]);
  assert.equal(result.high, 3);
  const unknown = evaluate(sample(), [devOnly], null);
  assert.deepEqual(unknown.uncovered, [{ exception: devOnly, reason: 'unknown' }]);
  assert.equal(unknown.high, 3);
  const accepted = evaluate(sample(), [{ ...devOnly, inDependencies: true }], runtime);
  assert.deepEqual(accepted.uncovered, []);
  assert.equal(accepted.high, 0);
});

test('evaluate treats a package without nodes as installed nowhere, so its exception applies', () => {
  const audit = report({
    bare: { name: 'bare', severity: 'high', isDirect: true, via: [advisory('bare', GHSA_A, 'high')] },
  });
  const result = evaluate(audit, [exception('bare', GHSA_A)]);
  assert.equal(result.high, 0);
  assert.equal(result.applied.length, 1);
});

test('evaluate lists an advisory once per package with its highest severity', () => {
  const audit = report({
    dup: entry('dup', 'high', true, [
      advisory('dup', GHSA_A, 'moderate', 'low range', 1),
      advisory('dup', GHSA_A, 'high', 'high range', 2),
      advisory('dup', GHSA_A, 'moderate', 'other range', 3),
    ]),
  });
  assert.deepEqual(evaluate(audit, []).findings[0].advisories, [{ id: GHSA_A, severity: 'high', title: 'high range' }]);
});

test('evaluate never counts a package above the severity npm gives it', () => {
  // safe-path reaches only a safe version of leaf-high, so npm rates it moderate; odd has no rating.
  const audit = report({
    'leaf-high': entry('leaf-high', 'high', false, [advisory('leaf-high', GHSA_A, 'high')]),
    'safe-path': entry('safe-path', 'moderate', true, ['leaf-high']),
    odd: { name: 'odd', isDirect: true, via: ['leaf-high'] },
  });
  const result = evaluate(audit, []);
  assert.equal(result.high, 1);
  assert.deepEqual(result.direct, []);
});

test('evaluate orders advisories of the same severity by id, and treats an unknown severity as none', () => {
  const audit = report({
    pkg: entry('pkg', 'high', true, [
      advisory('pkg', GHSA_D, 'high'),
      advisory('pkg', GHSA_A, 'high'),
      advisory('pkg', GHSA_B, 'weird'),
    ]),
  });
  const result = evaluate(audit, []);
  assert.deepEqual(
    result.findings[0].advisories.map((item) => item.id),
    [GHSA_A, GHSA_D],
  );
  assert.equal(result.high, 1);
});

test('evaluate marks a finding as in dependencies only when one of its high advisories is in the runtime report', () => {
  const runtime = report({
    crit: entry('crit', 'high', true, [advisory('crit', GHSA_B, 'high')]),
    'leaf-high': entry('leaf-high', 'low', false, [advisory('leaf-high', GHSA_D, 'low')]),
  });
  const result = evaluate(sample(), [], runtime);
  assert.deepEqual(
    result.findings.map((finding) => [finding.name, finding.inDependencies]),
    [
      ['crit', true],
      ['leaf-high', false],
    ],
  );
  const none = evaluate(sample(), [], report({}));
  assert.deepEqual(
    none.findings.map((finding) => finding.inDependencies),
    [false, false],
  );
  assert.equal(evaluate(sample(), [], { error: 'x' }).findings[0].inDependencies, null);
});

test('evaluate refuses what is not an npm audit report', () => {
  const values = [
    null,
    [],
    {},
    { vulnerabilities: {} },
    { vulnerabilities: {}, metadata: {} },
    { vulnerabilities: [], metadata: { vulnerabilities: {} } },
  ];
  for (const value of values) assert.throws(() => evaluate(value, []), /not an npm audit report/);
});

test('render shows critical and high findings with the dependencies column, the direct dependencies and the exceptions', () => {
  const exceptions = [exception('leaf-high', GHSA_B), exception('crit', GHSA_B), exception('gone', GHSA_A)];
  const runtime = report({ crit: entry('crit', 'critical', true, [advisory('crit', GHSA_C, 'critical')]) });
  const markdown = render(evaluate(sample(), exceptions, runtime));
  assert.match(markdown, /^## ❌ Security: 1 critical, 3 high npm audit findings\n\n/);
  assert.match(markdown, /`npm audit` counts 1 critical and 3 high, 1 accepted exceptions excluded\./);
  assert.match(
    markdown,
    /\| Package \| Severity \| In dependencies \| Advisories \|\n\| --- \| --- \| --- \| --- \|\n/,
  );
  assert.match(markdown, /\| `crit` \| critical \| yes \| GHSA-qj3p-xc97-xw74 crit issue \|/);
  assert.match(markdown, /\| `leaf-high` \| high \| no \| GHSA-5vhg-9xg4-cv9m Key \\\| leak here \|/);
  assert.match(markdown, /"In dependencies": the advisory is also in `npm audit --omit=dev`/);
  assert.match(markdown, /it is not the browser bundle\./);
  assert.match(markdown, /Direct dependencies that pull them in: `app-dep`, `crit`\./);
  assert.match(
    markdown,
    /record an accepted exception with its reason and decision in `\.github\/npm-audit-exceptions\.json`/,
  );
  assert.match(
    markdown,
    /<summary>Accepted exceptions \(1\)<\/summary>\n\n- `crit` GHSA-7mc2-6phr-23xc \(accepted in the dependencies tree\): Build tooling only \\\| never shipped \(Owner, 2026-12-09\)\n\n<\/details>/,
  );
  assert.match(markdown, /## ℹ️ Security: 2 audit exceptions match no finding any more\n\nRemove them from/);
  assert.match(markdown, /- `gone` GHSA-5vhg-9xg4-cv9m \(accepted in the dependencies tree\): /);
});

test('render shows high findings without the dependencies column, and no direct dependency line when none is direct', () => {
  const audit = report({ only: entry('only', 'high', false, [advisory('only', GHSA_A, 'high')]) }, { high: 1 });
  const markdown = render(evaluate(audit, []));
  assert.match(
    markdown,
    /^## ⚠️ Security: 0 critical, 1 high npm audit findings\n\n`npm audit` counts 0 critical and 1 high\.\n/,
  );
  assert.match(
    markdown,
    /\| Package \| Severity \| Advisories \|\n\| --- \| --- \| --- \|\n\| `only` \| high \| GHSA-5vhg-9xg4-cv9m only issue \|/,
  );
  assert.doesNotMatch(markdown, /In dependencies/);
  assert.doesNotMatch(markdown, /Direct dependencies/);
  assert.doesNotMatch(markdown, /Accepted exceptions/);
});

test('render names the first MAX_TITLES advisories of a package with their title, the rest by id', () => {
  const ids = [
    'GHSA-2222-2222-2222',
    'GHSA-3333-3333-3333',
    'GHSA-4444-4444-4444',
    'GHSA-5555-5555-5555',
    'GHSA-6666-6666-6666',
  ];
  assert.equal(MAX_TITLES, 3);
  const audit = report({
    many: entry(
      'many',
      'high',
      true,
      ids.map((id) => advisory('many', id, 'high', `title ${id}`)),
    ),
  });
  const markdown = render(evaluate(audit, []));
  assert.match(
    markdown,
    /\| `many` \| high \| GHSA-2222-2222-2222 title GHSA-2222-2222-2222<br>GHSA-3333-3333-3333 title GHSA-3333-3333-3333<br>GHSA-4444-4444-4444 title GHSA-4444-4444-4444<br>and GHSA-5555-5555-5555, GHSA-6666-6666-6666 \|/,
  );
});

test('render cuts the table after MAX_ROWS packages', () => {
  const vulnerabilities = {};
  for (let index = 0; index < MAX_ROWS + 2; index += 1) {
    const name = `pkg-${String(index).padStart(3, '0')}`;
    vulnerabilities[name] = entry(name, 'high', false, [advisory(name, GHSA_A, 'high')]);
  }
  const markdown = render(evaluate(report(vulnerabilities), []));
  assert.equal(markdown.split('\n').filter((line) => line.startsWith('| `pkg-')).length, MAX_ROWS);
  assert.match(markdown, /\n\n… and 2 more packages\./);
});

test('render is empty when everything high is accepted, and hides the accepted list then', () => {
  const allAccepted = [exception('leaf-high', GHSA_A), exception('crit', GHSA_C), exception('crit', GHSA_B)];
  assert.equal(render(evaluate(sample(), allAccepted)), '');
  assert.equal(render(evaluate(report({}), [])), '');
});

test('render reports why accepted exceptions do not apply as recorded', () => {
  const audit = sample();
  audit.vulnerabilities.crit.nodes = ['node_modules/crit', 'node_modules/x/node_modules/crit'];
  const accepted = [
    exception('crit', GHSA_C),
    exception('crit', GHSA_B, { inDependencies: false, paths: audit.vulnerabilities.crit.nodes }),
    exception('leaf-high', GHSA_A, { inDependencies: false }),
  ];
  const runtime = report({ crit: entry('crit', 'high', true, [advisory('crit', GHSA_B, 'high')]) });
  const markdown = render(evaluate(audit, accepted, runtime));
  assert.match(markdown, /^## ❌ Security: 1 critical, 0 high npm audit findings/);
  assert.match(
    markdown,
    /## ⚠️ Security: 2 accepted exceptions do not apply as recorded\n\nThese advisories count again until they are fixed or the owner accepts them as they are now:\n\n- `crit` GHSA-qj3p-xc97-xw74: the package has install paths the exception does not list: `node_modules\/x\/node_modules\/crit`\n- `crit` GHSA-7mc2-6phr-23xc: the advisory is now in the `dependencies` tree \(`npm audit --omit=dev`\), but the exception was accepted for dev tooling only/,
  );
  assert.match(
    markdown,
    /<summary>Accepted exceptions \(1\)<\/summary>\n\n- `leaf-high` GHSA-5vhg-9xg4-cv9m \(accepted for dev tooling only\): /,
  );
  const unknown = render(evaluate(sample(), [exception('leaf-high', GHSA_A, { inDependencies: false })], null));
  assert.match(
    unknown,
    /- `leaf-high` GHSA-5vhg-9xg4-cv9m: `npm audit --omit=dev` gave no usable report, so it is unknown whether the advisory reaches the `dependencies` tree/,
  );
});

test('render reports an invalid exceptions file first', () => {
  const markdown = render(evaluate(report({}), []), ['exceptions[0] needs a non-empty "reason"']);
  assert.equal(
    markdown,
    '## ❌ Security: `.github/npm-audit-exceptions.json` is invalid, so no exception applies\n\n- exceptions\\[0\\] needs a non-empty "reason"',
  );
});

test('escapeText keeps outside text on one line, without markdown formatting, HTML or mention', () => {
  assert.equal(
    escapeText('DOMPurify SAFE_FOR_TEMPLATES bypass: nested <form> makes a template expression'),
    'DOMPurify SAFE\\_FOR\\_TEMPLATES bypass: nested &lt;form&gt; makes a template expression',
  );
  assert.equal(
    escapeText('a </td></tr></table> **b** [x](http://e) @octocat `c` ~d~ e|f \\g & h\r\ni'),
    'a &lt;/td&gt;&lt;/tr&gt;&lt;/table&gt; \\*\\*b\\*\\* \\[x\\](http://e) @&#8203;octocat \\`c\\` \\~d\\~ e\\|f \\\\g &amp; h i',
  );
  assert.equal(escapeText('@github/docs and a@b'), '@&#8203;github/docs and a@&#8203;b');
});

test('render escapes advisory titles, reasons and decisions, and shows install paths as code', () => {
  const audit = report({
    evil: entry(
      'evil',
      'high',
      true,
      [advisory('evil', GHSA_A, 'high', 'nested <form> by @octocat **x**')],
      ['node_modules/evil', 'node_modules/y/node_modules/evil'],
    ),
    gone: entry('gone', 'high', false, [advisory('gone', GHSA_B, 'high')]),
  });
  const accepted = [
    exception('gone', GHSA_B, { reason: 'only <b>dev</b> @team', decision: 'Owner_1' }),
    exception('evil', GHSA_A),
  ];
  const markdown = render(evaluate(audit, accepted));
  assert.match(
    markdown,
    /\| `evil` \| high \| GHSA-5vhg-9xg4-cv9m nested &lt;form&gt; by @&#8203;octocat \\\*\\\*x\\\*\\\* \|/,
  );
  assert.match(markdown, /does not list: `node_modules\/y\/node_modules\/evil`/);
  assert.match(
    markdown,
    /- `gone` GHSA-7mc2-6phr-23xc \(accepted in the dependencies tree\): only &lt;b&gt;dev&lt;\/b&gt; @&#8203;team \(Owner\\_1\)/,
  );
  assert.doesNotMatch(markdown, /<form>|<b>|@octocat|@team/);
});

test('render lists at most MAX_ROWS accepted, stale, uncovered exceptions and problems, then the number of the rest', () => {
  const count = MAX_ROWS + 3;
  const vulnerabilities = {};
  const accepted = [];
  const uncovered = [];
  for (let index = 0; index < count; index += 1) {
    const name = `p${index}`;
    vulnerabilities[name] = entry(name, 'high', false, [advisory(name, GHSA_A, 'high')]);
    accepted.push(exception(name, GHSA_A));
    const moved = `m${index}`;
    vulnerabilities[moved] = entry(moved, 'high', false, [advisory(moved, GHSA_B, 'high')], ['node_modules/z']);
    uncovered.push(exception(moved, GHSA_B));
  }
  const stale = Array.from({ length: count }, (_, index) => exception(`s${index}`, GHSA_C));
  const result = evaluate(report(vulnerabilities), [...accepted, ...uncovered, ...stale]);
  const problems = Array.from({ length: count }, (_, index) => `problem ${index}`);
  const markdown = render(result, problems);
  for (const label of ['- `p', '- `m', '- `s', '- problem ']) {
    assert.equal(markdown.split('\n').filter((line) => line.startsWith(label)).length, MAX_ROWS, label);
  }
  assert.equal(markdown.split('\n').filter((line) => line === '- … and 3 more.').length, 4);
});

test('parseArgs reads the options and refuses what does not fit', () => {
  const base = ['--audit', 'a.json', '--exceptions', 'e.json', '--markdown', 'r.md'];
  assert.deepEqual(parseArgs(base), { audit: 'a.json', exceptions: 'e.json', markdown: 'r.md' });
  assert.equal(parseArgs([...base, '--github-output', 'o.txt']), null);
  assert.equal(parseArgs([...base, '--runtime', 'rt.json']).runtime, 'rt.json');
  assert.deepEqual(parseArgs(['--check-exceptions', 'e.json']), { checkExceptions: 'e.json' });
  assert.equal(parseArgs(['audit', 'a.json']), null);
  assert.equal(parseArgs(['--other', 'x']), null);
  assert.equal(parseArgs(['--audit']), null);
  assert.equal(parseArgs(base.slice(2)), null);
  assert.equal(parseArgs([]), null);
});

function withFiles(files, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'npm-audit-report-'));
  try {
    for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
    return run((name) => path.join(dir, name));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function collect() {
  const lines = { log: [], error: [] };
  return { lines, log: (line) => lines.log.push(line), error: (line) => lines.error.push(line) };
}

const args = (at, extra = []) => [
  '--audit',
  at('audit.json'),
  '--exceptions',
  at('exceptions.json'),
  '--markdown',
  at('report.md'),
  ...extra,
];

test('main writes the report', () => {
  withFiles(
    {
      'audit.json': JSON.stringify(sample()),
      'runtime.json': JSON.stringify(report({ crit: entry('crit', 'high', true, [advisory('crit', GHSA_B, 'high')]) })),
      'exceptions.json': JSON.stringify({ exceptions: [exception('crit', GHSA_C)] }),
    },
    (at) => {
      const io = collect();
      assert.equal(main({ argv: args(at, ['--runtime', at('runtime.json')]), ...io }), 0);
      const markdown = fs.readFileSync(at('report.md'), 'utf8');
      assert.match(markdown, /^## ⚠️ Security: 0 critical, 4 high npm audit findings\n/);
      assert.match(markdown, /\| `crit` \| high \| yes \|/);
      assert.ok(markdown.endsWith('</details>\n'));
      assert.deepEqual(io.lines.log, [
        'npm audit: 0 critical, 4 high after 1 accepted exceptions (npm counts 1 critical, 3 high).',
      ]);
      assert.deepEqual(io.lines.error, []);
    },
  );
});

test('main writes an empty report when nothing is to report', () => {
  withFiles({ 'audit.json': JSON.stringify(report({})), 'exceptions.json': '{"exceptions": []}' }, (at) => {
    const io = collect();
    assert.equal(main({ argv: args(at), ...io }), 0);
    assert.equal(fs.readFileSync(at('report.md'), 'utf8'), '');
  });
});

test('main reports a missing exceptions file and applies no exception', () => {
  withFiles({ 'audit.json': JSON.stringify(sample()) }, (at) => {
    const io = collect();
    assert.equal(main({ argv: args(at), ...io }), 0);
    const markdown = fs.readFileSync(at('report.md'), 'utf8');
    assert.match(
      markdown,
      /^## ❌ Security: `\.github\/npm-audit-exceptions\.json` is invalid, so no exception applies\n\n- not valid JSON: /,
    );
    assert.match(markdown, /## ❌ Security: 1 critical, 3 high npm audit findings/);
  });
});

test('main reports an unusable audit as failed', () => {
  for (const content of ['{"error": {"code": "ENOAUDIT"}}', 'not json']) {
    withFiles({ 'audit.json': content, 'exceptions.json': '{"exceptions": []}' }, (at) => {
      const io = collect();
      assert.equal(main({ argv: args(at), ...io }), 1);
      assert.deepEqual(io.lines.error, ['npm audit produced no usable report: not an npm audit report']);
      assert.equal(fs.existsSync(at('report.md')), false);
    });
  }
});

test('main checks an exceptions file on its own', () => {
  withFiles({ 'good.json': '{"exceptions": []}', 'bad.json': '{"exceptions": [{}]}' }, (at) => {
    const good = collect();
    assert.equal(main({ argv: ['--check-exceptions', at('good.json')], ...good }), 0);
    assert.deepEqual(good.lines.log, [`${at('good.json')}: 0 accepted exceptions, valid.`]);
    const bad = collect();
    assert.equal(main({ argv: ['--check-exceptions', at('bad.json')], ...bad }), 1);
    assert.equal(bad.lines.error[0], `${at('bad.json')} is invalid:`);
    assert.equal(bad.lines.error[1], '  - exceptions[0] needs a non-empty "advisory"');
    const missing = collect();
    assert.equal(main({ argv: ['--check-exceptions', at('missing.json')], ...missing }), 1);
    assert.match(missing.lines.error[1], /^ {2}- not valid JSON: /);
  });
});

test('main refuses wrong arguments', () => {
  const io = collect();
  assert.equal(main({ argv: ['--audit'], ...io }), 2);
  assert.match(io.lines.error[0], /^usage: npm-audit-report\.mjs /);
});

test('main falls back to the process arguments and the console', (t) => {
  const log = t.mock.method(console, 'log', () => {});
  const error = t.mock.method(console, 'error', () => {});
  const saved = process.argv;
  process.argv = ['node', 'npm-audit-report.mjs'];
  try {
    assert.equal(main(), 2);
  } finally {
    process.argv = saved;
  }
  assert.equal(error.mock.callCount(), 1);
  assert.equal(log.mock.callCount(), 0);
});

test('runEntry runs main only as the entry point and sets the exit code', () => {
  const file = path.resolve('scripts/checks/npm-audit-report.mjs');
  const url = pathToFileURL(file).href;
  const processRef = {};
  assert.equal(
    runEntry(url, undefined, () => 5, processRef),
    null,
  );
  assert.equal(
    runEntry(url, 'other.mjs', () => 5, processRef),
    null,
  );
  assert.equal(processRef.exitCode, undefined);
  assert.equal(
    runEntry(url, file, () => 3, processRef),
    3,
  );
  assert.equal(processRef.exitCode, 3);
});
