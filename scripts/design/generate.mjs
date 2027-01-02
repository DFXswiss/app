/*
 * Writes the design tokens of DESIGN.md (its YAML front matter) as CSS variables and as Tailwind theme values:
 *
 *   node scripts/design/generate.mjs           writes the generated files (npm run design:tokens)
 *   node scripts/design/generate.mjs --check   fails when a committed file differs (npm run design:tokens:check)
 *
 * The DESIGN.md format has no place for shadows, forced colours, reduced motion and the pairs of colours to judge; they
 * are keys of their own there (`shadows`, `forced-colors`, `reduced-motion`, `contrast-pairs`), which its linter permits.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';

export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const SOURCE = 'DESIGN.md';
export const CSS_FILE = 'src/styles/design-tokens.css';
export const TAILWIND_FILE = 'tailwind.design-tokens.js';

// The four sets of colours, as groups of `colors`. A contrast group holds only what differs from the group it raises.
const CONTRAST_GROUPS = { light: 'light-contrast', dark: 'dark-contrast' };

// The widget lives in a shadow root (:host); an element with data-dfx-theme="light" stays light inside a dark page.
const LIGHT = [':root', ':host', "[data-dfx-theme='light']"];
const DARK = ['.dark'];

export function readTokens(text) {
  const frontMatter = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!frontMatter) throw new Error(`${SOURCE} has no front matter`);
  const tokens = parse(frontMatter[1]);

  assertSameNames('colors.dark', tokens.colors.dark, 'colors.light', tokens.colors.light);
  assertSameNames('shadows.dark', tokens.shadows.dark, 'shadows.light', tokens.shadows.light);
  // Both contrast groups are written for the same elements, so a name in only one of them would reach the other mode.
  assertSameNames(
    'colors.dark-contrast',
    tokens.colors['dark-contrast'],
    'colors.light-contrast',
    tokens.colors['light-contrast'],
  );
  assertKnown('colors.light-contrast', Object.keys(tokens.colors['light-contrast']), tokens.colors.light);
  assertKnown('forced-colors', Object.keys(tokens['forced-colors']), tokens.colors.light);
  assertKnown('reduced-motion.keeps', tokens['reduced-motion'].keeps, tokens.motion);
  return tokens;
}

function assertSameNames(name, group, otherName, other) {
  const differing = [
    ...Object.keys(group).filter((key) => !(key in other)),
    ...Object.keys(other).filter((key) => !(key in group)),
  ];
  if (differing.length) throw new Error(`${name} and ${otherName} differ in: ${differing.join(', ')}`);
}

function assertKnown(name, keys, group) {
  const unknown = keys.filter((key) => !(key in group));
  if (unknown.length) throw new Error(`${name} names unknown tokens: ${unknown.join(', ')}`);
}

// The colours of each of the four modes, complete: what a contrast group leaves out keeps its value.
export function colorModes({ colors }) {
  return Object.fromEntries(
    Object.entries(CONTRAST_GROUPS).flatMap(([mode, contrast]) => [
      [mode, colors[mode]],
      [contrast, { ...colors[mode], ...colors[contrast] }],
    ]),
  );
}

// { size: { touch: '44px' } } -> [['size-touch', '44px']]
function flatten(group, prefix = '') {
  return Object.entries(group).flatMap(([key, value]) =>
    typeof value === 'object' ? flatten(value, `${prefix}${key}-`) : [[`${prefix}${key}`, value]],
  );
}

const variables = (kind, entries) => entries.map(([name, value]) => `--ds-${kind}-${name}: ${value};`);

function rule(selectors, lines, indent = '') {
  return [
    `${indent}${selectors.join(`,\n${indent}`)} {`,
    ...lines.map((line) => `${indent}  ${line}`),
    `${indent}}`,
  ].join('\n');
}

const media = (query, rules) => `@media (${query}) {\n${rules.join('\n\n')}\n}`;

const header = (what) => `/* Generated from ${SOURCE} by scripts/design/generate.mjs: ${what}. Do not edit. */`;

export function renderCss(tokens) {
  const { colors, typography, rounded, spacing, motion, shadows } = tokens;
  const levels = Object.entries(typography);
  const moves = Object.entries(motion);
  const ofLevels = (property) => levels.map(([name, level]) => [name, level[property]]);
  const colorsOf = (group) => variables('color', Object.entries(group));
  const shadowsOf = (group) => variables('shadow', Object.entries(group));

  const fixed = [
    ...variables('font', ofLevels('fontFamily')),
    ...variables('text', ofLevels('fontSize')),
    ...variables('leading', ofLevels('lineHeight')),
    ...variables('weight', ofLevels('fontWeight')),
    ...variables('radius', flatten(rounded)),
    ...variables('space', flatten(spacing)),
    ...variables(
      'duration',
      moves.map(([name, { duration }]) => [name, duration]),
    ),
    ...variables(
      'ease',
      moves.map(([name, { timingFunction }]) => [name, timingFunction]),
    ),
  ];
  const still = moves.filter(([name]) => !tokens['reduced-motion'].keeps.includes(name)).map(([name]) => [name, '0ms']);

  return `${[
    header('the design tokens'),
    rule([':root', ':host'], fixed),
    rule(LIGHT, [...colorsOf(colors.light), ...shadowsOf(shadows.light)]),
    rule(DARK, [...colorsOf(colors.dark), ...shadowsOf(shadows.dark)]),
    media('prefers-contrast: more', [
      rule(LIGHT, colorsOf(colors[CONTRAST_GROUPS.light]), '  '),
      rule(DARK, colorsOf(colors[CONTRAST_GROUPS.dark]), '  '),
    ]),
    media('forced-colors: active', [rule([...LIGHT, ...DARK], colorsOf(tokens['forced-colors']), '  ')]),
    media('prefers-reduced-motion: reduce', [rule([':root', ':host'], variables('duration', still), '  ')]),
  ].join('\n\n')}\n`;
}

// `theme.extend` of a Tailwind configuration: the values are the variables, so a class follows the mode by itself.
export function tailwindTheme({ colors, typography, rounded, spacing, motion, shadows }) {
  const refer = (kind, names) => Object.fromEntries(names.map((name) => [`ds-${name}`, `var(--ds-${kind}-${name})`]));
  const levels = Object.keys(typography);
  const moves = Object.keys(motion);

  return {
    colors: refer('color', Object.keys(colors.light)),
    fontFamily: refer('font', levels),
    fontSize: Object.fromEntries(
      levels.map((name) => [
        `ds-${name}`,
        [`var(--ds-text-${name})`, { lineHeight: `var(--ds-leading-${name})`, fontWeight: `var(--ds-weight-${name})` }],
      ]),
    ),
    borderRadius: refer(
      'radius',
      flatten(rounded).map(([name]) => name),
    ),
    spacing: refer(
      'space',
      flatten(spacing).map(([name]) => name),
    ),
    boxShadow: refer('shadow', Object.keys(shadows.light)),
    transitionDuration: refer('duration', moves),
    transitionTimingFunction: refer('ease', moves),
  };
}

export function renderTailwind(tokens) {
  return [
    header('values for theme.extend of tailwind.config.js'),
    '// prettier-ignore',
    `module.exports = ${JSON.stringify(tailwindTheme(tokens), null, 2)};`,
    '',
  ].join('\n');
}

export function main(args = [], { root = REPO_ROOT, log = console.log, error = console.error } = {}) {
  const isCheck = args[0] === '--check';
  if (args.length > (isCheck ? 1 : 0)) {
    error('usage: generate.mjs [--check]');
    return 1;
  }

  const tokens = readTokens(readFileSync(join(root, SOURCE), 'utf8'));
  const files = { [CSS_FILE]: renderCss(tokens), [TAILWIND_FILE]: renderTailwind(tokens) };

  if (!isCheck) {
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), content);
      log(`wrote ${file}`);
    }
    return 0;
  }

  const stale = Object.keys(files).filter((file) => contentOf(join(root, file)) !== files[file]);
  for (const file of stale) error(`${file} is not what ${SOURCE} gives: run npm run design:tokens and commit it`);
  if (!stale.length) log(`design tokens: ${Object.keys(files).length} generated files match ${SOURCE}`);
  return stale.length ? 1 : 0;
}

// A missing file is a stale one.
function contentOf(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

export function runEntry(moduleUrl, entry, run = () => main(process.argv.slice(2)), processRef = process) {
  if (entry && moduleUrl === pathToFileURL(entry).href) processRef.exitCode = run();
}

runEntry(import.meta.url, process.argv[1]);
