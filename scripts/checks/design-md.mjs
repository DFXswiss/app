/*
 * DESIGN.md is valid: the linter of the DESIGN.md format (@google/design.md) finds no error and no warning, and every
 * pair of `contrast-pairs` reaches the minimum of its kind in each of the four modes (light and dark, each also with
 * more contrast).
 *
 *   node scripts/checks/design-md.mjs   (npm run design:lint)
 *
 * The format knows no modes: a component names the light token and the others follow by name. So the linter calls a
 * colour of another group unused although its light one is used; only that warning is left out.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lint } from '@google/design.md/linter';
import { REPO_ROOT, SOURCE, colorModes, readTokens, runEntry } from '../design/generate.mjs';

// WCAG AA: text (1.4.3), and marks that are no text (1.4.11). A fill says nothing alone, so WCAG asks nothing of it; but
// one that equals its ground is not there, and the lightest step of the design, a card on its ground, is 1.12.
const MINIMUM = { text: 4.5, mark: 3, fill: 1.1 };

const HEX = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/;

// The relative luminance of WCAG 2.2.
function luminance(color) {
  const channels = HEX.exec(color);
  if (!channels) throw new Error(`${color} is no colour of the form #rrggbb, so its contrast cannot be computed`);
  const [r, g, b] = channels.slice(1).map((channel) => {
    const value = parseInt(channel, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(one, other) {
  const [low, high] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

// The pairs of `contrast-pairs`. Without exactly the kinds that have a minimum, or with a group that names no pair, the
// check would pass without having compared anything.
function pairsOf(groups = {}) {
  const kinds = Object.keys(MINIMUM);
  const unknown = Object.keys(groups).filter((kind) => !kinds.includes(kind));
  if (unknown.length) throw new Error(`contrast-pairs has the unknown kind ${unknown[0]}, not ${kinds.join(', ')}`);
  return kinds.flatMap((kind) => {
    const marks = Object.entries(groups[kind] ?? {});
    if (!marks.length) throw new Error(`contrast-pairs.${kind} names no pair`);
    return marks.flatMap(([mark, grounds]) => {
      if (!grounds?.length) throw new Error(`contrast-pairs.${kind}.${mark} names no ground`);
      return grounds.map((ground) => ({ kind, mark, ground }));
    });
  });
}

// Every pair in every mode, with its ratio.
export function contrastRows(tokens) {
  const pairs = pairsOf(tokens['contrast-pairs']);
  return Object.entries(colorModes(tokens)).flatMap(([mode, colors]) =>
    pairs.map(({ kind, mark, ground }) => {
      for (const name of [mark, ground]) {
        if (!colors[name]) throw new Error(`contrast-pairs names no colour of colors.light: ${name}`);
      }
      const ratio = contrast(colors[mark], colors[ground]);
      return { pair: `${mark} on ${ground}`, mode, minimum: MINIMUM[kind], ratio };
    }),
  );
}

export function lintProblems(text) {
  const { findings } = lint(text);
  const isUnused = ({ message }) => message.endsWith('never referenced by any component.');
  const unused = new Set(findings.filter(isUnused).map(({ path }) => path));
  const followsLight = ({ path }) => {
    const light = path.replace(/^colors\.[^.]+\./, 'colors.light.');
    return light !== path && !unused.has(light);
  };
  return findings
    .filter(({ severity }) => severity !== 'info')
    .filter((finding) => !(isUnused(finding) && followsLight(finding)))
    .map(({ severity, path, message }) => `${severity} ${path ?? SOURCE}: ${message}`);
}

export function main({ root = REPO_ROOT, log = console.log, error = console.error } = {}) {
  const text = readFileSync(join(root, SOURCE), 'utf8');
  const problems = lintProblems(text);
  if (!problems.length) {
    const rows = contrastRows(readTokens(text));
    for (const { pair, mode, minimum, ratio } of rows.filter((row) => row.ratio < row.minimum)) {
      problems.push(`contrast of ${pair} (${mode}) is ${ratio.toFixed(2)}, below ${minimum}`);
    }
    if (!problems.length) log(`${SOURCE}: valid, ${rows.length} contrast ratios reach their minimum`);
  }
  for (const problem of problems) error(problem);
  return problems.length ? 1 : 0;
}

runEntry(import.meta.url, process.argv[1], main);
