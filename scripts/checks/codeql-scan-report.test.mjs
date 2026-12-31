import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { findingLine, main, resultsOf, runEntry } from './codeql-scan-report.mjs';

const script = fileURLToPath(new URL('codeql-scan-report.mjs', import.meta.url));

const finding = (ruleId, uri, startLine) => ({
  ruleId,
  locations: [{ physicalLocation: { artifactLocation: { uri }, ...(startLine && { region: { startLine } }) } }],
});
const sarif = (runs) => JSON.stringify({ version: '2.1.0', runs });

// The report over a SARIF file with this text: its exit code and what it printed.
function report(text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codeql-scan-report-'));
  try {
    const file = path.join(dir, 'actions.sarif');
    if (text !== null) fs.writeFileSync(file, text);
    const out = [];
    const err = [];
    const code = main({ argv: [file, 'actions'], log: (line) => out.push(line), error: (line) => err.push(line) });
    return { code, out, err };
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}

test('a scan that found nothing is green: a run with an empty list of results', () => {
  assert.deepEqual(report(sarif([{ results: [] }])), { code: 0, out: ['CodeQL actions: 0 findings'], err: [] });
});

test('findings are printed with their place and never fail the run', () => {
  const runs = [
    { results: [finding('js/xss', 'src/a.ts', 7), finding('js/eval', 'src/b.ts')] },
    { results: [{ ruleId: 'js/no-place' }] },
  ];
  assert.deepEqual(report(sarif(runs)), {
    code: 0,
    out: ['js/xss src/a.ts:7', 'js/eval src/b.ts:1', 'js/no-place', 'CodeQL actions: 3 findings'],
    err: [],
  });
  assert.equal(findingLine({ ruleId: 'js/empty', locations: [] }), 'js/empty');
});

test('a file that is no evidence of a scan is red, not zero findings', () => {
  for (const [text, reason] of [
    [sarif([]), /the SARIF file has no run$/],
    [JSON.stringify({ version: '2.1.0' }), /the SARIF file has no run$/],
    [sarif({}), /the SARIF file has no run$/],
    ['null', /the SARIF file has no run$/],
    [sarif([{}]), /a run of the SARIF file has no results list$/],
    [sarif([{ results: null }]), /a run of the SARIF file has no results list$/],
    [sarif([null]), /a run of the SARIF file has no results list$/],
    [sarif([{ results: [] }, {}]), /a run of the SARIF file has no results list$/],
    ['', /JSON/],
    [null, /ENOENT/],
  ]) {
    const { code, out, err } = report(text);
    assert.equal(code, 1, String(text));
    assert.deepEqual(out, [], String(text));
    assert.equal(err.length, 1, String(text));
    assert.match(err[0], /^CodeQL actions: no usable result of the scan: /, String(text));
    assert.match(err[0], reason, String(text));
  }
  assert.throws(() => resultsOf(sarif([])), /no run/);
});

test('the report runs only as the entry point and gives its exit code', () => {
  assert.equal(runEntry(undefined), null);
  assert.equal(runEntry(fileURLToPath(import.meta.url)), null);
  const processRef = {};
  assert.equal(
    runEntry(script, () => 1, processRef),
    1,
  );
  assert.equal(processRef.exitCode, 1);
  const { status, stderr } = spawnSync(process.execPath, [script, '/nonexistent.sarif', 'actions'], {
    encoding: 'utf8',
  });
  assert.equal(status, 1);
  assert.match(stderr, /^CodeQL actions: no usable result of the scan: /);
});

test('the scan judges the file of every language with this report, and a red report ends it', () => {
  const scan = fs.readFileSync(new URL('codeql-scan.sh', import.meta.url), 'utf8');
  assert.match(scan, /^set -euo pipefail$/m);
  assert.match(
    scan,
    /\nfor language in actions javascript-typescript; do\n[\s\S]*\n {2}node scripts\/checks\/codeql-scan-report\.mjs "\$WORK\/\$language\.sarif" "\$language"\ndone\n$/,
  );
});
