/*
 * A migrated page is built from the tokens and the shared components of DESIGN.md. This check names what is not: values
 * outside the tokens, classes the shell look or the dark mode match, and home-made controls.
 *
 *   node scripts/checks/design-rules.mjs [--base-ref <commit>]   (npm run design:check)
 *
 * Checked are src/components/design, always, and every file a migrated page reaches by its imports. A page is migrated
 * once docs/page-inventory.csv calls it `pilot` or `done` and its screen no longer stands in LIST. That list names every
 * file that is not migrated yet: the screens of the open pages and the components they show. A file of it is not read, so
 * the old look of a page that lives on in the widget stays where it is, and the new look gets a file of its own.
 *
 * The list only shrinks. A file leaves it with its migration; what is not in it, as a new file, is checked as soon as a
 * migrated page uses it. With --base-ref the list is compared with that commit: an entry more is red, and so is a page
 * that was migrated there and is not any more. An open page whose screen is not in the list is red without a base.
 *
 * `npm run lint` runs the check without a base. In the light checks the base branch is fetched only after that, so there a
 * test of design-rules.test.mjs, which page-inventory.test.mjs loads, runs it again with the arguments of argsOfWorkflow.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, posix } from 'node:path';
import ts from 'typescript';
import { REPO_ROOT, runEntry } from '../design/generate.mjs';
import routes from '../response-times/routes.js';
import { isScanned, listFiles } from './frontend-authority.mjs';
import { LIST as INVENTORY, readRows } from './page-inventory.mjs';

export const LIST = 'scripts/checks/design-rules-open.json';
export const SHARED = 'src/components/design/';
// The router holds every page; what a page takes from it is no part of the page.
const ROUTER = 'src/App.tsx';
const OLD_LOOKS = ['src/wallet-design.css', 'src/styles/dark-mode.css'];
const ENDINGS = ['', '.tsx', '.ts', '.css', '/index.tsx', '/index.ts'];

export const RULES = {
  color: '"Colors": use a colour by its role, as a `ds-` token',
  radius: '"Shapes": use a radius of the table, as `rounded-ds-card`',
  shadow: '"Elevation & Depth": use `raised`, `menu` or `sheet`',
  'font-size': '"Typography": use a level of the table, as `text-ds-label`',
  opacity: '"Colors": use the tokens without an opacity modifier',
  dark: '"Colors", dark mode: a token needs no `dark:` variant',
  'old-look': '"Where this design applies": use no class the shell look, the dark mode or the wallet matches',
  'home-made': '"Components": take the shared component of src/components/design',
};

const COLOR_UTILITY =
  /^(?:bg|text|border|ring|outline|fill|stroke|from|via|to|divide|accent|caret|decoration|shadow|placeholder)(?:-(?:[trblxyse]|offset))?-(.+)$/;
const COLOR_VALUE = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|\b(?:rgb|hsl)a?\(/i;
const LENGTH = /^\[(?:length:)?-?[\d.]+(?:px|rem|em|pt|%|vw|cqi)?\]$|^\[(?:clamp|calc|min|max)\(/;
// Names of Tailwind's own scales, beside those of tailwind.config.js.
const SCALES = {
  fontSize: ['xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl', '4xl', '5xl', '6xl', '7xl', '8xl', '9xl'],
  borderRadius: ['none', 'xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl', 'full'],
  boxShadow: ['2xs', 'xs', 'sm', 'md', 'lg', 'xl', '2xl', 'inner'],
};
// What the two old style sheets match only to find an element, and every look may use.
const LAYOUT = new Set(['dark', 'flex', 'flex-col', 'h-[58px]', 'h-min', 'leading-none', 'relative', 'sr-only']);
const WALLET = /^(?:passkey-|wtk-|dfx-wallet-)/;
const CONTROLS = new Set(['button', 'input', 'select', 'textarea', 'table']);
const STYLES = {
  color:
    /^(?:color|fill|stroke|background|backgroundColor|(?:border|outline)\w*Color|border(?:Top|Right|Bottom|Left)?|outline)$/,
  radius: /^border\w*Radius$/,
  shadow: /^(?:boxShadow|textShadow|filter)$/,
  'font-size': /^(?:fontSize|font)$/,
};
const CSS_STYLES = {
  color: /^(?:color|fill|stroke|(?:[a-z]+-)+color)$/,
  radius: /^border-(?:[a-z]+-){0,2}radius$/,
  shadow: /^box-shadow$/,
  'font-size': /^font(?:-size)?$/,
};
// No value of its own, or a system colour DESIGN.md names for forced colours.
const NO_VALUE =
  /^(?:0|none|inherit|initial|unset|transparent|currentcolor|highlight(?:text)?|graytext)(?:\s*!important)?$/i;

/** The names the check compares with: the keys of the Tailwind theme and the classes of the old style sheets. */
export function readNames(theme, sheets) {
  const keys = (name) =>
    Object.keys({ ...theme[name], ...theme.extend[name] }).filter((key) => key !== 'DEFAULT' && !key.startsWith('ds-'));
  const classes = sheets.flatMap((css) =>
    Array.from(css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g), ([, selector]) =>
      Array.from(selector.matchAll(/\.((?:\\.|[a-z_-])(?:\\.|[\w-])*)/gi), ([, name]) => name.replace(/\\/g, '')),
    ).flat(),
  );
  return {
    colors: new Set(keys('colors')),
    fontSize: new Set([...keys('fontSize'), ...SCALES.fontSize]),
    borderRadius: new Set([...keys('borderRadius'), ...SCALES.borderRadius]),
    boxShadow: new Set([...keys('boxShadow'), ...SCALES.boxShadow]),
    oldLook: new Set(classes.filter((name) => !LAYOUT.has(name))),
  };
}

/**
 * The rule a class breaks, or undefined. Outside a class attribute a text may be a sentence or a code, so a single plain
 * word such as "rounded", and a name of the wallet such as "passkey-refused", is no class there.
 */
export function ruleOfClass(name, names, inAttribute = true) {
  if (!inAttribute && (/^[a-z]+$/.test(name) || WALLET.test(name))) return undefined;
  const variants = name.match(/(?:\[[^\]]*\]|\([^)]*\)|[^:[(])+/g) ?? [];
  const utility = (variants[variants.length - 1] ?? '').replace(/^[!-]+|!$/g, '');
  const [, color = ''] = COLOR_UTILITY.exec(utility) ?? [];
  const textValue = /^text-(.+)$/.exec(utility)?.[1].replace(/\/[^/]*$/, '');
  const radius = /^rounded(?:-(?:[trblse]|[trblse]{2}))?(?:-(.+))?$/.exec(utility);
  const shadow = /^(?:inset-|drop-)?shadow(?:-(.+))?$/.exec(utility);

  if (variants.slice(0, -1).includes('dark')) return 'dark';
  if (/-ds-[\w-]+\/(?:\d|\[)/.test(utility)) return 'opacity';
  if (radius && (!radius[1] || radius[1].startsWith('[') || names.borderRadius.has(radius[1]))) return 'radius';
  if (shadow && (!shadow[1] || shadow[1].startsWith('[') || names.boxShadow.has(shadow[1]))) return 'shadow';
  if (textValue && (names.fontSize.has(textValue) || LENGTH.test(textValue))) return 'font-size';
  if (COLOR_VALUE.test(utility) || names.colors.has(color.split(/[-/]/)[0])) return 'color';
  if (names.oldLook.has(name) || names.oldLook.has(utility) || WALLET.test(utility)) return 'old-look';
  return undefined;
}

// The rule a literal value of a style breaks: one that is neither a token nor no value at all.
const ruleOfStyle = (property, value, styles) =>
  value.includes('var(--ds-') || NO_VALUE.test(value)
    ? undefined
    : Object.keys(styles).find((rule) => styles[rule].test(property));

/** The findings of one TypeScript file: [{file, line, rule, text}], in the order of the text. */
export function scanCode(file, text, names) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const findings = [];
  const add = (node, rule, found) =>
    findings.push({
      file,
      line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      rule,
      text: found,
    });

  function scanText(node, inClass) {
    for (const word of node.text.split(/\s+/).filter(Boolean)) {
      const rule = ruleOfClass(word, names, inClass);
      if (rule) add(node, rule, word);
    }
  }

  function scanStyle(object) {
    for (const property of object.properties.filter(ts.isPropertyAssignment)) {
      const value = property.initializer;
      if (!ts.isStringLiteralLike(value) && !ts.isNumericLiteral(value)) continue;
      const rule = ruleOfStyle(property.name.getText(source), value.text, STYLES);
      // A colour by its value is found as any other text.
      if (rule && !COLOR_VALUE.test(value.text)) add(property, rule, property.getText(source));
    }
  }

  function scanImport({ moduleSpecifier, importClause }) {
    if (moduleSpecifier.text !== '@dfx.swiss/react-components') return;
    const bindings = importClause?.namedBindings;
    for (const element of bindings?.elements ?? []) {
      const name = (element.propertyName ?? element.name).text;
      if (name.startsWith('Styled')) add(element, 'home-made', name);
    }
    if (bindings && ts.isNamespaceImport(bindings)) add(bindings, 'home-made', bindings.getText(source));
  }

  function visit(node, inClass) {
    if (ts.isImportDeclaration(node)) return scanImport(node);
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
      scanText(node, inClass);
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      if (CONTROLS.has(tag) && !file.startsWith(SHARED)) add(node, 'home-made', `<${tag}>`);
    }
    if (ts.isJsxAttribute(node) && node.name.getText(source) === 'style') {
      const value = node.initializer?.expression;
      if (value && ts.isObjectLiteralExpression(value)) scanStyle(value);
    }
    const holdsClass = inClass || (ts.isJsxAttribute(node) && /class/i.test(node.name.getText(source)));
    return ts.forEachChild(node, (child) => visit(child, holdsClass));
  }
  visit(source, false);
  return findings;
}

// Code without a component shows nothing, except where it holds the classes of one.
const showsSomething = (file) => /\.(?:tsx|css)$/.test(file) || /^src\/(?:components|screens)\//.test(file);

/** The findings of one style sheet. */
export function scanStyles(file, text) {
  const findings = [];
  const code = text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
  for (const match of code.matchAll(/(?<=[{;]\s*)([a-z-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
    const [found, property, value] = match;
    const rule = COLOR_VALUE.test(value) ? 'color' : ruleOfStyle(property, value.trim(), CSS_STYLES);
    const line = code.slice(0, match.index).split('\n').length;
    if (rule) findings.push({ file, line, rule, text: found.replace(/\s+/g, ' ') });
  }
  return findings;
}

/** The findings of a file. */
export function scan(file, text, names) {
  if (!showsSomething(file)) return [];
  return file.endsWith('.css') ? scanStyles(file, text) : scanCode(file, text, names);
}

/** The files of src/ that code imports, also on demand, types aside. */
export function importsOf(file, text, exists) {
  const modules = file.endsWith('.css') ? [] : routes.importsOfSource(text).map(({ module }) => module);
  for (const [, module] of text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) modules.push(module);
  return modules
    .filter((module) => module.startsWith('.') || module.startsWith('src/'))
    .map((module) => (module.startsWith('.') ? posix.join(dirname(file), module) : module))
    .map((base) => ENDINGS.map((ending) => base + ending).find((name) => /\.(?:tsx?|css)$/.test(name) && exists(name)))
    .filter(Boolean);
}

/**
 * What the pages reach by their imports: the files to check, and those of the list. A file of the list is not read, so
 * what only it imports is in neither.
 */
export function reachedFrom(screens, open, { read, exists }) {
  const reached = new Set();
  const left = new Set();
  const waiting = [...screens];
  while (waiting.length) {
    const file = waiting.pop();
    if (open.has(file)) left.add(file);
    if (reached.has(file) || open.has(file) || file === ROUTER) continue;
    reached.add(file);
    waiting.push(...importsOf(file, read(file), exists));
  }
  return { files: [...reached].sort(), left: [...left].sort() };
}

const isMigrated = (open) => (row) => ['pilot', 'done'].includes(row.status) && !open.has(row.screen);

/** What is wrong with the list itself. */
export function problemsOfList(list, rows, exists) {
  const open = new Set(list);
  return [
    ...list.filter((file, index) => list.indexOf(file) !== index).map((file) => `${file}: twice in ${LIST}`),
    ...list.filter((file) => !exists(file)).map((file) => `${file}: gone, remove it from ${LIST}`),
    ...rows
      .filter(({ status, screen }) => status === 'done' && open.has(screen))
      .map(({ route, screen }) => `${route}: is done, so its screen ${screen} leaves ${LIST}`),
    ...rows
      .filter(({ status, screen }) => status === 'open' && screen && !open.has(screen))
      .map(
        ({ route, screen }) =>
          `${route}: is open, but its screen ${screen} is not in ${LIST}; a new page is built from DESIGN.md and is done`,
      ),
  ];
}

/** What grew since the base: the list, or the pages that are not migrated. */
export function growth(base, list, rows) {
  const before = new Set(base.list);
  const open = new Set(list);
  const status = new Map(rows.map((row) => [row.route, row]));
  return [
    ...list
      .filter((file) => !before.has(file))
      .map((file) => `${file}: added to ${LIST}, which only shrinks; build it from DESIGN.md`),
    ...base.rows
      .filter(isMigrated(before))
      .filter(({ route }) => status.has(route) && !isMigrated(open)(status.get(route)))
      .map(({ route }) => `${route}: was migrated, and ${INVENTORY} takes it back`),
  ];
}

const parseList = (text) => {
  const { open } = JSON.parse(text);
  if (!Array.isArray(open) || open.some((file) => typeof file !== 'string')) {
    throw new Error(`${LIST}: "open" is no list of files`);
  }
  return open;
};

const gitIn =
  (root) =>
  (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe', maxBuffer: 1 << 26 });

/**
 * The arguments for a run of the workflow: the commit the branch forked from, where the run has a base branch. That is
 * the one of a pull request, or the input `base` of the gate's dispatch, which only the event file names. The authority
 * check before it in the job has fetched the branch. A push and a run outside the workflow have no base.
 */
export function argsOfWorkflow(root, { GITHUB_BASE_REF, GITHUB_EVENT_PATH }) {
  const event = GITHUB_EVENT_PATH ? JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8')) : {};
  const base = GITHUB_BASE_REF || event.inputs?.base;
  return base ? ['--base-ref', gitIn(root)('merge-base', 'HEAD', `refs/remotes/origin/${base}`).trim()] : [];
}

/** The list and the inventory of a commit; undefined while it has no list yet. */
export function readBase(root, ref) {
  const git = gitIn(root);
  git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
  if (!git('ls-tree', '--name-only', ref, LIST)) return undefined;
  return { list: parseList(git('show', `${ref}:${LIST}`)), rows: readRows(git('show', `${ref}:${INVENTORY}`)) };
}

export function main(
  args = process.argv.slice(2),
  { root = REPO_ROOT, log = console.log, error = console.error } = {},
) {
  const [option, ref] = args;
  if (args.length && (option !== '--base-ref' || !ref || args.length > 2)) {
    throw new Error('usage: node scripts/checks/design-rules.mjs [--base-ref <commit>]');
  }
  const files = {
    read: (file) => readFileSync(join(root, file), 'utf8'),
    exists: (file) => existsSync(join(root, file)),
  };
  const { theme } = createRequire(import.meta.url)(join(root, 'tailwind.config.js'));
  const names = readNames(
    theme,
    OLD_LOOKS.map((file) => files.read(file)),
  );
  const list = parseList(files.read(LIST));
  const rows = readRows(files.read(INVENTORY));
  const problems = problemsOfList(list, rows, files.exists);

  const open = new Set(list);
  const migrated = rows.filter(isMigrated(open));
  const shared = listFiles(root, SHARED.slice(0, -1)).filter((file) => file.endsWith('.css') || isScanned(file));
  const { files: reached, left } = reachedFrom(
    migrated.map(({ screen }) => screen),
    open,
    files,
  );
  const checked = [...new Set([...shared, ...reached])];
  for (const file of checked) {
    for (const { line, rule, text } of scan(file, files.read(file), names)) {
      problems.push(`${file}:${line}: ${rule} ${text} - DESIGN.md, ${RULES[rule]}`);
    }
  }

  if (ref) {
    const base = readBase(root, ref);
    if (base) problems.push(...growth(base, list, rows));
    else log(`${ref} has no ${LIST} yet; its growth is not compared`);
  }
  // A component of the list that several pages show is migrated when the last of them is, so this is no finding.
  if (left.length) log(`migrated pages still show ${left.length} files of ${LIST}: ${left.join(', ')}`);
  for (const problem of problems) error(problem);
  if (!problems.length) {
    log(`design rules: ${checked.length} files of ${migrated.length} migrated pages and the shared components hold`);
  }
  return problems.length ? 1 : 0;
}

runEntry(import.meta.url, process.argv[1], main);
