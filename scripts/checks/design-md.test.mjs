import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { REPO_ROOT, SOURCE, readTokens } from '../design/generate.mjs';
import { contrast, contrastRows, lintProblems, main } from './design-md.mjs';

const DESIGN = readFileSync(join(REPO_ROOT, SOURCE), 'utf8');

function run(t, text) {
  const root = mkdtempSync(join(tmpdir(), 'design-md-'));
  t.after(() => rmSync(root, { recursive: true }));
  writeFileSync(join(root, SOURCE), text);
  const output = [];
  const code = main({ root, log: (line) => output.push(line), error: (line) => output.push(line) });
  return { code, output: output.join('\n') };
}

// A wrong example: DESIGN.md with one text replaced, which must be in it.
function changed(from, to) {
  assert.ok(DESIGN.includes(from), from);
  return DESIGN.replace(from, to);
}

test('the committed DESIGN.md is valid', () => {
  const output = [];
  assert.equal(main({ log: (line) => output.push(line), error: (line) => output.push(line) }), 0, output.join('\n'));
  assert.match(output[0], /^DESIGN.md: valid, \d+ contrast ratios reach their minimum$/);
});

test('fails on an error of the format linter', (t) => {
  const { code, output } = run(t, changed("rounded: '{rounded.card}'", "rounded: '{rounded.missing}'"));
  assert.equal(code, 1);
  assert.match(output, /^error .*rounded\.missing/m);
});

test('fails on a warning of the format linter', (t) => {
  const { code, output } = run(t, changed('## Shapes', '## Overview of shapes').replace('## Colors', '## Shapes'));
  assert.equal(code, 1);
  assert.match(output, /^warning /m);
});

test('fails on a colour no component uses, and not on the other modes of one that is used', () => {
  const added = DESIGN.replace("    ink: '#000000'\n", "    ink: '#000000'\n    unused: '#123456'\n").replace(
    "    ink: '#ffffff'\n",
    "    ink: '#ffffff'\n    unused: '#654321'\n",
  );
  assert.deepEqual(lintProblems(added), [
    "warning colors.light.unused: 'light.unused' is defined but never referenced by any component.",
    "warning colors.dark.unused: 'dark.unused' is defined but never referenced by any component.",
  ]);
  assert.deepEqual(lintProblems(DESIGN), []);
});

test('names the file when a finding has no place', () => {
  const findings = lintProblems('# No tokens\n');
  assert.ok(findings.length > 0);
  for (const finding of findings) assert.match(finding, /^(error|warning) \S+: /);
});

test('fails on a pair below its minimum, in the mode where it is', (t) => {
  const { code, output } = run(t, changed("secondary: '#b8c4d8'", "secondary: '#566278'"));
  assert.equal(code, 1);
  assert.match(output, /^contrast of secondary on ground \(dark\) is \d\.\d\d, below 4\.5$/m);
  assert.doesNotMatch(output, /\(light\)|contrast\)/);
});

test('fails on a fill that cannot be told from its ground', (t) => {
  const { code, output } = run(t, changed("    hover: '#e3e3e9'", "    hover: '#f2f2f7'"));
  assert.equal(code, 1);
  assert.match(output, /^contrast of ground on hover \(light\) is 1\.00, below 1\.1$/m);
  assert.doesNotMatch(output, /dark/);
});

test('computes the contrast of WCAG', () => {
  assert.equal(contrast('#000000', '#ffffff').toFixed(2), '21.00');
  assert.equal(contrast('#ffffff', '#000000').toFixed(2), '21.00');
  assert.equal(contrast('#777777', '#ffffff').toFixed(2), '4.48');
  assert.throws(() => contrast('rgba(0, 0, 0, 0.5)', '#ffffff'), /its contrast cannot be computed/);
});

test('refuses a pair of an unknown colour', () => {
  assert.throws(() => withPairs({ text: { ink: ['floor'] } }), /contrast-pairs names no colour of colors.light: floor/);
});

// The committed tokens with other groups of pairs; undefined takes a group away.
function withPairs(groups) {
  const tokens = readTokens(DESIGN);
  const pairs = Object.entries({ ...tokens['contrast-pairs'], ...groups }).filter(([, marks]) => marks !== undefined);
  return contrastRows({ ...tokens, 'contrast-pairs': Object.fromEntries(pairs) });
}

test('refuses an unknown kind of pair, which has no minimum and would pass at any ratio', (t) => {
  assert.throws(() => withPairs({ marks: { ink: ['ink'] } }), /has the unknown kind marks, not text, mark, fill$/);
  assert.throws(() => run(t, changed('\n  mark:\n', '\n  marks:\n')), /has the unknown kind marks/);
});

test('refuses a missing or empty kind and a colour without a ground', () => {
  for (const kind of ['text', 'mark', 'fill']) {
    for (const marks of [undefined, null, {}]) {
      assert.throws(() => withPairs({ [kind]: marks }), new RegExp(`contrast-pairs.${kind} names no pair$`));
    }
    for (const grounds of [null, []]) {
      assert.throws(() => withPairs({ [kind]: { ink: grounds } }), new RegExp(`${kind}.ink names no ground$`));
    }
  }
  const tokens = { ...readTokens(DESIGN), 'contrast-pairs': undefined };
  assert.throws(() => contrastRows(tokens), /contrast-pairs.text names no pair$/);
});
