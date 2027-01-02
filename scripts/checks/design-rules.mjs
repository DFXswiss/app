/*
 * A migrated page is built from the tokens and the shared components of DESIGN.md. This check names what is not: values
 * outside the tokens, classes the shell look or the dark mode match, and home-made controls.
 *
 *   node scripts/checks/design-rules.mjs [--base-ref <commit>]   (npm run design:check)
 *
 * Checked are src/components/design and BLOCKS, always, and every file a migrated page reaches by its imports. A page is
 * migrated once docs/page-inventory.csv calls it `pilot` or `done` and its screen no longer stands in LIST. That list
 * names every file that is not migrated yet: the screens of the open pages and the components they show. A file of it is not read, so
 * the old look of a page that lives on in the widget stays where it is, and the new look gets a file of its own.
 *
 * The list only shrinks. A file leaves it with its migration; what is not in it, as a new file, is checked as soon as a
 * migrated page uses it. With --base-ref the list is compared with that commit: an entry more is red, and so is a page
 * that was migrated there and is not any more. An open page whose screen is not in the list is red without a base.
 *
 * A page that is `done` shows no file of the list. One import is allowed: where a page keeps its old look in some
 * renderings, its screen is a new file that picks the look, and that file loads the old screen, which stays in the list,
 * on demand (`import()`). For a `pilot` such files are only named.
 *
 * A class in a constant is found where the same file puts the constant into a class attribute, where the constant's name
 * says it is one (`...Class`, `...Look`), and where the text reads as a list of classes. A single word such as "rounded"
 * in a constant of any other name that only another file uses is not found.
 *
 * `npm run lint` runs the check without a base. In the light checks the base branch is fetched only after that, so there a
 * test of design-rules.test.mjs runs it again with the arguments of argsOfWorkflow. page-inventory.test.mjs runs that file,
 * and asks that it covers every line, branch and function of this one.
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
// What stands around every page: the router, and the context of the wallet with the question of a sign-in link and the
// lock of the passkey wallet. What a page takes from them is no part of the page.
const AROUND = new Set(['src/App.tsx', 'src/contexts/wallet.context.tsx']);
// The blocks without a look which the shared components and the wallet are built on. They hold nothing of the wallet, are
// the only file of its folder the shared components import, and reach a page only through those.
export const BLOCKS = 'src/components/home/wallet/passkey-glass/blocks.tsx';
const BLOCK_MODULES = ['react', 'react-router-dom'];
const WALLET_FOLDER = 'src/components/home/wallet';
// The one overlay of both looks. Only the shared sheet may open it: its variant `sheet` has classes of design.css alone,
// which src/__tests__/modal.test.tsx proves. The classes of its other variants keep it in the list.
const OVERLAY = { from: `${SHARED}sheet.tsx`, file: 'src/components/modal.tsx' };
const SCREEN = /^src\/screens\/.+\.screen\.tsx$/;
const OLD_LOOKS = ['src/wallet-design.css', 'src/styles/dark-mode.css'];
const ENDINGS = ['', '.tsx', '.ts', '.css', '/index.tsx', '/index.ts'];

export const RULES = {
  color: '"Colors": use a colour by its role, as a `ds-` token',
  radius: '"Shapes": use a radius of the table, as `rounded-ds-card`',
  shadow: '"Elevation & Depth": use `raised`, `menu` or `sheet`',
  'font-size': '"Typography": use a level of the table, as `text-ds-label`',
  opacity: '"Colors": use the tokens without an opacity modifier, and `opacity` only as 0 or 1',
  dark: '"Colors", dark mode: a token needs no `dark:` variant',
  'old-look': '"Where this design applies": use no class the shell look, the dark mode or the wallet matches',
  'home-made': '"Components": take the shared component of src/components/design',
  import: 'its first part: the blocks import only React and the router, and only src/components/design imports them',
};

const COLOR_UTILITY =
  /^(?:bg|text|border|ring|outline|fill|stroke|from|via|to|divide|accent|caret|decoration|shadow|placeholder)(?:-(?:[trblxyse]|offset))?-(.+)$/;
const COLOR_VALUE =
  /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|\b(?:(?:rgb|hsl)a?|hwb|(?:ok)?(?:lab|lch)|color(?:-mix)?)\(/i;
// The named colours of CSS. `transparent` and the system colours are none.
const COLOR_NAME = new RegExp(
  `(?<![\\w-])(?:${[
    'aliceblue|antiquewhite|aqua|aquamarine|azure|beige|bisque|black|blanchedalmond|blue|blueviolet|brown|burlywood',
    'cadetblue|chartreuse|chocolate|coral|cornflowerblue|cornsilk|crimson|cyan|dark(?:blue|cyan|goldenrod|gr[ae]y|green)',
    'dark(?:khaki|magenta|olivegreen|orange|orchid|red|salmon|seagreen|slateblue|slategr[ae]y|turquoise|violet)',
    'deep(?:pink|skyblue)|dimgr[ae]y|dodgerblue|firebrick|floralwhite|forestgreen|fuchsia|gainsboro|ghostwhite|gold',
    'goldenrod|gr[ae]y|green|greenyellow|honeydew|hotpink|indianred|indigo|ivory|khaki|lavender|lavenderblush|lawngreen',
    'lemonchiffon|light(?:blue|coral|cyan|goldenrodyellow|gr[ae]y|green|pink|salmon|seagreen|skyblue|slategr[ae]y)',
    'light(?:steelblue|yellow)|lime|limegreen|linen|magenta|maroon|medium(?:aquamarine|blue|orchid|purple|seagreen)',
    'medium(?:slateblue|springgreen|turquoise|violetred)|midnightblue|mintcream|mistyrose|moccasin|navajowhite|navy',
    'oldlace|olive|olivedrab|orange|orangered|orchid|pale(?:goldenrod|green|turquoise|violetred)|papayawhip|peachpuff',
    'peru|pink|plum|powderblue|purple|rebeccapurple|red|rosybrown|royalblue|saddlebrown|salmon|sandybrown|seagreen',
    'seashell|sienna|silver|skyblue|slateblue|slategr[ae]y|snow|springgreen|steelblue|tan|teal|thistle|tomato|turquoise',
    'violet|wheat|white|whitesmoke|yellow|yellowgreen',
  ].join('|')})(?![\\w-])`,
  'i',
);
const TOKEN = /var\(\s*--ds-[\w-]+\s*\)/g;
const FOREIGN_VARIABLE = /(?<![\w-])--(?!ds-)[\w-]+/;
const LENGTH = /^\[(?:length:)?-?[\d.]+(?:px|rem|em|pt|%|vw|cqi)?\]$|^\[(?:length:)?(?:clamp|calc|min|max)\(/;
// A class with a value of its own, `bg-[value]` or `bg-(--variable)`, without the type such a value may name.
const OWN_VALUE = /^[[(](?:(?<type>[a-z]+):)?(?<value>.+)[\])]$/;
// Names of Tailwind's own scales, beside those of tailwind.config.js. `none` is no value, as `border-radius: 0`.
const SCALES = {
  fontSize: ['xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl', '4xl', '5xl', '6xl', '7xl', '8xl', '9xl'],
  borderRadius: ['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl', 'full'],
  boxShadow: ['2xs', 'xs', 'sm', 'md', 'lg', 'xl', '2xl', 'inner'],
};
// What the two old style sheets match only to find an element, and every look may use.
const LAYOUT = new Set(['dark', 'flex', 'flex-col', 'h-[58px]', 'h-min', 'leading-none', 'relative', 'sr-only']);
const WALLET = /^(?:passkey-|wtk-|dfx-wallet-)/;
// A name that says its value is classes, as `className`, `ROW_CLASS` or `look`.
const CLASS_NAME = /(?:class(?:es|names?)?|looks?)$/i;
const CLASS_WORD = /^[a-z0-9![-][\w!:[\]()./%#*,&>'=+-]*$/;
// A class that is no word of a sentence.
const UTILITY = /^!?-?(?:flex|grid|.*[:[].+|(?:[mpwh][trblxyse]?|gap|text|bg|border|font|items|justify|size)-.+)$/;
const CONTROLS = new Set(['button', 'input', 'select', 'textarea', 'table']);
const STYLES = {
  color: /^(?:color|fill|stroke|(?:[a-z]+-)+color)$/,
  radius: /^border-(?:[a-z]+-){0,2}radius$/,
  shadow: /^(?:(?:box|text)-shadow|(?:-webkit-)?(?:backdrop-)?filter)$/,
  'font-size': /^font(?:-size)?$/,
  opacity: /^(?:(?:fill|stroke)-)?opacity$/,
};
// Hidden and shown, the two ends of an opacity; 0 as the class `opacity-0` and 1 as `opacity-100`.
const OPACITY_END = /^(?:0|1|0%|100%)(?:\s*!important)?$/;
const OPACITY_CLASS_END = /^(?:0|100|\[(?:0|1|0%|100%)\])$/;
// Properties whose value may hold a colour among other things, and variables of any name.
const WITH_COLOR = /^(?:background(?:-image)?|border(?:-[a-z]+){0,2}|outline|column-rule|text-decoration|--[\w-]+)$/;
// No value of its own, or a system colour DESIGN.md names for forced colours.
const NO_VALUE =
  /^(?:0(?:px)?|none|inherit|initial|unset|transparent|currentcolor|highlight(?:text)?|graytext)(?:\s*!important)?$/i;

/** The names the check compares with: the keys of the Tailwind theme and the classes of the old style sheets. */
export function readNames(theme, sheets) {
  const keys = (name) =>
    Object.keys({ ...theme[name], ...theme.extend[name] }).filter(
      (key) => !['DEFAULT', 'none'].includes(key) && !key.startsWith('ds-'),
    );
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

// Whether a value names a colour, or a variable that is no token. An address or a quoted text is neither.
function namesColor(value) {
  const words = value.replace(/url\([^)]*\)|'[^']*'|"[^"]*"/g, ' ');
  return COLOR_NAME.test(words) || FOREIGN_VARIABLE.test(words);
}

/** The rule a declaration breaks, or undefined: its value is neither made of tokens nor no value at all. */
export function ruleOfStyle(property, value) {
  if (NO_VALUE.test(value)) return undefined;
  const rest = value.replace(TOKEN, ' ');
  if (COLOR_VALUE.test(rest)) return 'color';
  const rule = Object.keys(STYLES).find((name) => STYLES[name].test(property));
  if (rule === 'opacity' && OPACITY_END.test(value)) return undefined;
  if (rule && rest === value) return rule;
  return (['color', 'shadow'].includes(rule) || WITH_COLOR.test(property)) && namesColor(rest) ? 'color' : undefined;
}

// The value a class brings itself, as `7px` of `rounded-[7px]`, where it is no token; else undefined.
function ownValueOf(text) {
  const { type, value } = OWN_VALUE.exec(text.replace(/\/(?:\d+|\[[^\]]*\])$/, ''))?.groups ?? {};
  return value === undefined || NO_VALUE.test(value) || /--ds-/.test(value) ? undefined : { type, value };
}

/**
 * The rule a class breaks, or undefined. Outside a class a text may be a sentence or a code, so a single plain word such
 * as "rounded", and a name of the wallet such as "passkey-refused", is no class there.
 */
export function ruleOfClass(name, names, inClass = true) {
  if (!inClass && (/^[a-z]+$/.test(name) || WALLET.test(name))) return undefined;
  const variants = name.match(/(?:\[[^\]]*\]|\([^)]*\)|[^:[(])+/g) ?? [];
  const utility = (variants[variants.length - 1] ?? '').replace(/^[!-]+|!$/g, '');
  const [, color = ''] = COLOR_UTILITY.exec(utility) ?? [];
  const textValue = /^text-(.+)$/.exec(utility)?.[1].replace(/\/[^/]*$/, '');
  const radius = /^rounded(?:-(?:[trblse]|[trblse]{2}))?(?:-(.+))?$/.exec(utility);
  const shadow = /^(?:(?:inset-|drop-|text-)?shadow|(?:backdrop-)?blur)(?:-(.+))?$/.exec(utility);
  const opacity = /^opacity-(\d.*|[[(].+)$/.exec(utility)?.[1];
  const own = ownValueOf(color);
  const [, property, value] = /^\[([a-z-]+):(.+)\]$/.exec(utility) ?? [];

  if (variants.slice(0, -1).includes('dark')) return 'dark';
  if (/-ds-[\w-]+\/[\d[(]/.test(utility) || (opacity && !OPACITY_CLASS_END.test(opacity))) return 'opacity';
  if (property) return ruleOfStyle(property, value.replace(/_/g, ' '));
  if (radius && (!radius[1] || ownValueOf(radius[1]) || names.borderRadius.has(radius[1]))) return 'radius';
  if (shadow && (!shadow[1] || ownValueOf(shadow[1]) || names.boxShadow.has(shadow[1]))) return 'shadow';
  if (textValue && (names.fontSize.has(textValue) || LENGTH.test(textValue) || own?.type === 'length')) {
    return 'font-size';
  }
  if (COLOR_VALUE.test(utility) || names.colors.has(color.split(/[-/]/)[0])) return 'color';
  if (own && own.type !== 'length' && namesColor(own.value.replace(/_/g, ' '))) return 'color';
  if (names.oldLook.has(name) || names.oldLook.has(utility) || WALLET.test(utility)) return 'old-look';
  return undefined;
}

function isClassList(text) {
  const words = text.split(/\s+/).filter(Boolean);
  return words.length > 1 && words.every((word) => CLASS_WORD.test(word)) && words.some((word) => UTILITY.test(word));
}

// The words of a text. A call is one of them with its spaces, as `rgba(0, 0, 0, 0.5)`.
const WORD = /(?:(?<=[\w-])\((?:[^()]|\([^()]*\))*\)|\S)+/g;

// "#1234" is a number in a text. As the whole text, digits in the length of a colour are one, as '#000'.
const isNumber = (word, text) => /^\W*#\d+\W*$/.test(word) && !/^#(?:\d{3}|\d{6}|\d{8})$/.test(text);

// The names whose value an expression takes: not those it only asks about, as `on` in `on ? LOOK.row : other`.
function namesTaken(node, add) {
  if (ts.isIdentifier(node)) add(node.text);
  const asked = ts.isConditionalExpression(node)
    ? node.condition
    : ts.isPropertyAccessExpression(node)
      ? node.name
      : ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && node.left;
  ts.forEachChild(node, (child) => {
    if (child !== asked) namesTaken(child, add);
  });
}

const isClassAttribute = (node, source) =>
  ts.isJsxAttribute(node) && /class|look$/i.test(node.name.getText(source)) && Boolean(node.initializer);

// The declarations of a file whose value ends in a class attribute, also by way of another constant.
function classDeclarations(source) {
  const declared = new Map();
  const taken = new Set();
  const collect = (node) => {
    if ((ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name) {
      declared.set(node.name.getText(source), node);
    }
    if (isClassAttribute(node, source)) namesTaken(node.initializer, (name) => taken.add(name));
    ts.forEachChild(node, collect);
  };
  collect(source);
  const found = new Set();
  // A set also visits what is added to it on the way.
  for (const name of taken) {
    const node = declared.get(name);
    if (!node) continue;
    found.add(node);
    if (node.initializer) namesTaken(node.initializer, (other) => taken.add(other));
  }
  return found;
}

// Whether a file must not name this module, also not for a type alone.
function isForeignImport(file, module) {
  if (file === BLOCKS) return !BLOCK_MODULES.includes(module);
  const path = (module.startsWith('.') ? posix.join(dirname(file), module) : module).replace(/\.tsx?$/, '');
  const isBlocks = path === BLOCKS.replace('.tsx', '');
  return file.startsWith(SHARED) ? path.startsWith(WALLET_FOLDER) && !isBlocks : isBlocks;
}

/** The findings of one TypeScript file: [{file, line, rule, text}], in the order of the text. */
export function scanCode(file, text, names) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const classes = classDeclarations(source);
  const findings = [];
  // The values of an inline style that are named with their property, and not once more as a text.
  const named = new Set();
  const add = (node, rule, found) =>
    findings.push({
      file,
      line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      rule,
      text: found,
    });

  function scanText(node, inClass) {
    const isClass = inClass || isClassList(node.text);
    for (const [word] of node.text.matchAll(WORD)) {
      const rule = !isClass && isNumber(word, node.text) ? undefined : ruleOfClass(word, names, isClass);
      if (rule) add(node, rule, word);
    }
  }

  // A constant or a property that holds classes, by its use in this file or by its name. A component is none.
  const holdsClasses = (node) =>
    classes.has(node) ||
    ((ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) &&
      CLASS_NAME.test(node.name.getText(source)) &&
      node.initializer &&
      !ts.isArrowFunction(node.initializer));

  function scanStyle(object) {
    for (const property of object.properties.filter(ts.isPropertyAssignment)) {
      const value = property.initializer;
      if (!ts.isStringLiteralLike(value) && !ts.isNumericLiteral(value)) continue;
      const name = property.name.getText(source).replace(/['"]/g, '');
      const kebab = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
      const rule = ruleOfStyle(kebab, value.text);
      if (!rule) continue;
      add(property, rule, property.getText(source));
      named.add(value);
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
    if (named.has(node)) return undefined;
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
      scanText(node, inClass);
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      if (CONTROLS.has(tag) && !file.startsWith(SHARED) && file !== BLOCKS) add(node, 'home-made', `<${tag}>`);
    }
    if (ts.isJsxAttribute(node) && node.name.getText(source) === 'style') {
      const value = node.initializer?.expression;
      if (value && ts.isObjectLiteralExpression(value)) scanStyle(value);
    }
    const isClass = inClass || isClassAttribute(node, source) || holdsClasses(node);
    return ts.forEachChild(node, (child) => visit(child, isClass));
  }
  // The blocks take every class name from their caller, so there any text is read as a class.
  visit(source, file === BLOCKS);
  for (const { fileName, pos } of ts.preProcessFile(text, true, true).importedFiles) {
    if (!isForeignImport(file, fileName)) continue;
    findings.push({ file, line: source.getLineAndCharacterOfPosition(pos).line + 1, rule: 'import', text: fileName });
  }
  return findings.sort((one, other) => one.line - other.line);
}

// Code without a component shows nothing, except where it holds the classes of one.
const showsSomething = (file) => /\.(?:tsx|css)$/.test(file) || /^src\/(?:components|screens)\//.test(file);

// A style sheet without its comments, its lines kept.
const withoutComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));

/** The findings of one style sheet. */
export function scanStyles(file, text) {
  const findings = [];
  const code = withoutComments(text);
  for (const match of code.matchAll(/(?<=[{};]\s*)([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
    const [found, property, value] = match;
    const rule = ruleOfStyle(property, value.trim());
    const line = code.slice(0, match.index).split('\n').length;
    if (rule) findings.push({ file, line, rule, text: found.trim().replace(/\s+/g, ' ') });
  }
  return findings;
}

/** The findings of a file. */
export function scan(file, text, names) {
  if (!showsSomething(file)) return [];
  return file.endsWith('.css') ? scanStyles(file, text) : scanCode(file, text, names);
}

const IMPORT_ON_DEMAND = /\bimport\(\s*(?:\/\*[\s\S]*?\*\/\s*)*['"]([^'"]+)['"]\s*\)/g;
const STYLE_IMPORT = /@import\s+(?:url\(\s*)?['"]?([^'")\s;]+)/g;

// The modules a file names. The address in a style sheet is relative to it, also without a dot.
function modulesOf(file, text) {
  if (file.endsWith('.css')) {
    return Array.from(withoutComments(text).matchAll(STYLE_IMPORT), ([, module]) => ({
      module: module.startsWith('.') ? module : `./${module}`,
      late: false,
    }));
  }
  return [
    ...routes.importsOfSource(text).map(({ module }) => ({ module, late: false })),
    ...Array.from(text.matchAll(IMPORT_ON_DEMAND), ([, module]) => ({ module, late: true })),
  ];
}

/** The files of src/ that code or a style sheet imports, types aside; `late`: only on demand. */
export function importsOf(file, text, exists) {
  return modulesOf(file, text)
    .filter(({ module }) => module.startsWith('.') || module.startsWith('src/'))
    .map(({ module, late }) => {
      const base = module.startsWith('.') ? posix.join(dirname(file), module) : module;
      const names = ENDINGS.map((ending) => base + ending);
      return { file: names.find((name) => /\.(?:tsx?|css)$/.test(name) && exists(name)), late };
    })
    .filter((found) => found.file);
}

/**
 * What the pages reach by their imports: the files to check, and as `left` each import of a file of the list. Such a file
 * is not read, so what only it imports is in neither.
 */
export function reachedFrom(screens, open, { read, exists }) {
  const reached = new Set();
  const left = [];
  const waiting = [...screens];
  while (waiting.length) {
    const from = waiting.pop();
    if (reached.has(from) || AROUND.has(from)) continue;
    reached.add(from);
    for (const { file, late } of importsOf(from, read(from), exists)) {
      if (!open.has(file)) waiting.push(file);
      else if (from !== OVERLAY.from || file !== OVERLAY.file) left.push({ from, file, late });
    }
  }
  return { files: [...reached].sort(), left };
}

/**
 * The imports of the list that a page which is done must not have: all but the one by which its screen, a file that picks
 * the look, loads the old screen on demand.
 */
export function refusedOf(left, screens) {
  const picks = ({ from, file, late }) => late && screens.has(from) && SCREEN.test(file);
  return left.filter(
    (one) => !picks(one) || left.some((other) => other !== one && other.from === one.from && picks(other)),
  );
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
  const shared = [
    ...listFiles(root, SHARED.slice(0, -1)).filter((file) => file.endsWith('.css') || isScanned(file)),
    ...[BLOCKS].filter(files.exists),
  ];
  const screensOf = (pages) => new Set(pages.map(({ screen }) => screen));
  const { files: reached, left } = reachedFrom(screensOf(migrated), open, files);
  const done = screensOf(migrated.filter(({ status }) => status === 'done'));
  const refused = refusedOf(reachedFrom(done, open, files).left, done);
  for (const { from, file } of refused) {
    problems.push(
      `${from}: imports ${file} of ${LIST}, but belongs to a page that is done; only the page's screen may load one ` +
        'old screen, with import()',
    );
  }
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
  // For a pilot this is no finding yet, and for a page that is done it is the one allowed import.
  const named = new Set(refused.map(({ from, file }) => `${from} ${file}`));
  const still = left.filter(({ from, file }) => !named.has(`${from} ${file}`)).map(({ file }) => file);
  const shown = [...new Set(still)].sort();
  if (shown.length) log(`migrated pages still show ${shown.length} files of ${LIST}: ${shown.join(', ')}`);
  for (const problem of problems) error(problem);
  if (!problems.length) {
    log(`design rules: ${checked.length} files of ${migrated.length} migrated pages and the shared components hold`);
  }
  return problems.length ? 1 : 0;
}

runEntry(import.meta.url, process.argv[1], main);
