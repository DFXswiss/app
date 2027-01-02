import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { REPO_ROOT } from '../design/generate.mjs';
import {
  BLOCKS,
  LIST,
  RULES,
  argsOfWorkflow,
  growth,
  importsOf,
  main,
  problemsOfList,
  reachedFrom,
  readNames,
  ruleOfClass,
  scan,
} from './design-rules.mjs';

const INVENTORY = 'docs/page-inventory.csv';
// The tokens of one kind, as tailwind.design-tokens.js has them.
const tokensOf = (kind, tokens) =>
  Object.fromEntries(tokens.split(' ').map((name) => [`ds-${name}`, `var(--ds-${kind}-${name})`]));
const LEVEL = { lineHeight: 'var(--ds-leading-label)', fontWeight: 'var(--ds-weight-label)' };
const THEME = {
  colors: { white: '#fff', dfxBlue: { 800: '#072440' } },
  fontSize: { huge: '90px' },
  borderRadius: { DEFAULT: '4px', soft: '5px' },
  extend: {
    colors: tokensOf('color', 'ink ground surface hover line accent brand brand-strong danger-ink danger-tint'),
    fontFamily: tokensOf('font', 'label'),
    fontSize: { 'ds-label': ['var(--ds-text-label)', LEVEL] },
    borderRadius: tokensOf('radius', 'card sheet'),
    spacing: tokensOf('space', 'hair gutter'),
    boxShadow: { dfx: '0 0 1px', ...tokensOf('shadow', 'menu') },
  },
};
const CONFIG = `module.exports = ${JSON.stringify({ theme: THEME })};`;
const OLD_SHEET =
  '/* .in-a-comment { } */ .dfx-wallet-shell .p-2\\.5.flex, .\\!h-9 { padding: 1.5px } .plain-look:hover { top: 0 }';

const names = readNames(THEME, [OLD_SHEET]);

test('reads the names of the Tailwind theme, its tokens, and the classes of the old style sheets', () => {
  const some = ['--ds-color-ink', '--ds-weight-label', '--ds-space-gutter', '--ds-shadow-menu'];
  assert.deepEqual(
    some.filter((token) => !names.tokens.includes(token)),
    [],
  );
  assert.deepEqual(readNames({ extend: {} }, []).tokens, []);
  assert.deepEqual([...names.colors], ['white', 'dfxBlue']);
  assert.ok(names.fontSize.has('huge') && names.fontSize.has('sm'));
  assert.ok(names.borderRadius.has('soft') && !names.borderRadius.has('DEFAULT'));
  assert.ok(names.boxShadow.has('dfx') && !names.boxShadow.has('ds-menu'));
  assert.deepEqual([...names.oldLook], ['dfx-wallet-shell', 'p-2.5', '!h-9', 'plain-look']);
});

const CLASSES = {
  color: [
    [
      'bg-white',
      'text-dfxBlue-800',
      'hover:bg-dfxBlue-800/50',
      'border-t-white',
      '!text-white',
      'text-[#fff]',
      'bg-[rgb(1,2,3)]',
      'bg-[oklch(0.7_0.1_200)]',
      'bg-[color-mix(in_srgb,var(--ds-color-ink)_50%,transparent)]',
      '[color:color-mix(in_srgb,var(--ds-color-ink)_50%,transparent)]',
      'bg-[white]',
      'hover:bg-[white]/50',
      'bg-[linear-gradient(white,_black)]',
      'bg-[var(--glass-fill)]',
      'bg-(--glass-fill)',
      'text-[color:var(--glass-ink)]',
      '[color:white]',
      '[background:var(--glass-fill)]',
      '[border:1px_solid_black]',
      // Invented names, and tokens of another kind.
      'bg-ds-blue',
      'hover:text-ds-inky',
      'border-t-ds-card',
      'text-[var(--ds-text-label)]',
      'bg-[var(--ds-color-blue)]',
      'bg-(--ds-space-hair)',
      'border-[var(--ds-radius-card)]',
      '[color:var(--ds-space-hair)]',
    ],
    [
      'bg-ds-surface',
      'hover:text-ds-ink',
      'bg-transparent',
      'text-center',
      'border-t',
      'bg-[url(#mark)]',
      'bg-[url(/white.png)]',
      'bg-[var(--ds-color-ground)]',
      'bg-(--ds-color-ground)',
      'bg-[length:var(--size)]',
      'border-[3px]',
      'border-[length:3px]',
      'border-[var(--ds-space-hair)]',
      'text-ds-danger-ink',
      // The fixed part before a hole of a template.
      'bg-ds-',
      'text-ds-danger-',
      '[color:var(--ds-color-ink)]',
      '[overflow-wrap:anywhere]',
    ],
  ],
  radius: [
    [
      'rounded',
      'rounded-full',
      'rounded-t-lg',
      'rounded-soft',
      'rounded-[7px]',
      'rounded-(--corner)',
      'sm:rounded-md',
      '[border-radius:7px]',
      'rounded-ds-round',
      'rounded-[var(--ds-radius-round)]',
      'rounded-(--ds-space-gutter)',
    ],
    ['rounded-ds-card', 'rounded-t-ds-sheet', 'rounded-none', 'rounded-[0]', 'rounded-[var(--ds-radius-card)]'],
  ],
  shadow: [
    [
      'shadow',
      'shadow-lg',
      'shadow-dfx',
      'drop-shadow-md',
      'shadow-[0_1px_2px_black]',
      'text-shadow-sm',
      'blur-sm',
      'backdrop-blur-[2px]',
      'shadow-ds-deep',
      'shadow-[var(--ds-shadow-deep)]',
      'shadow-(--ds-radius-card)',
    ],
    [
      'shadow-ds-menu',
      'shadow-ds-line',
      'shadow-none',
      'shadow-[var(--ds-shadow-menu)]',
      'shadow-[inset_0_1px_var(--ds-color-line)]',
    ],
  ],
  'font-size': [
    [
      'text-sm',
      'text-huge',
      'text-lg/7',
      'text-[15px]',
      'text-[clamp(1rem,2vw,3rem)]',
      'text-[length:var(--size)]',
      'text-(length:--size)',
      '[font-size:15px]',
      'text-[length:var(--ds-text-giant)]',
      '[font-size:var(--ds-space-gutter)]',
    ],
    ['text-ds-label', 'text-right', 'text-ellipsis', 'text-[length:var(--ds-text-label)]'],
  ],
  opacity: [
    [
      'text-ds-ink/50',
      'bg-ds-surface/[0.3]',
      'bg-ds-surface/(--half)',
      'hover:bg-ds-hover/80',
      'opacity-50',
      'disabled:opacity-40',
      'opacity-[.5]',
      'opacity-(--half)',
      '[opacity:.5]',
      'bg-opacity-50',
      'text-opacity-40',
      'hover:border-opacity-30',
    ],
    [
      'text-ds-ink',
      'w-1/2',
      'opacity-0',
      'group-open:opacity-100',
      'opacity-[1]',
      'opacity-[100%]',
      '[opacity:0]',
      '[opacity:1]',
      'transition-opacity',
    ],
  ],
  dark: [
    ['dark:bg-ds-surface', 'dark:hover:flex', 'md:dark:hidden'],
    ['dark', 'hover:flex', 'data-[mode=dark]:flex'],
  ],
  'old-look': [
    ['plain-look', 'p-2.5', 'hover:p-2.5', '!h-9', 'passkey-row', 'wtk-menu', 'dfx-wallet-glass'],
    ['flex', 'p-ds-gutter', 'min-h-ds-size-touch'],
  ],
};

for (const [rule, [failing, passing]] of Object.entries(CLASSES)) {
  test(`${rule}: names a class that breaks the rule and lets the others pass`, () => {
    for (const name of failing) assert.equal(ruleOfClass(name, names), rule, name);
    for (const name of passing) assert.equal(ruleOfClass(name, names), undefined, name);
  });
}

test('takes no word of a sentence and no code for a class, but a class in a constant', () => {
  for (const word of ['rounded', 'shadow', 'passkey-refused', ':']) {
    assert.equal(ruleOfClass(word, names, false), undefined, word);
  }
  assert.equal(ruleOfClass('bg-white', names, false), 'color');
  assert.equal(ruleOfClass(':', names), undefined);
});

const code = (text, file = 'src/screens/a.screen.tsx') =>
  scan(file, text, names).map(({ line, rule, text: found }) => `${line} ${rule} ${found}`);

test('finds classes in attributes, constants and templates, each with its line', () => {
  assert.deepEqual(
    code(`const look = 'flex bg-white';
// a comment may name bg-white and #ffffff
export const A = ({ on }) => (
  <p className={\`rounded \${on ? 'text-sm' : ''} gap-2 \${on} shadow\`}>The rounded value of bg-ds-ink</p>
);`),
    ['1 color bg-white', '4 radius rounded', '4 font-size text-sm', '4 shadow shadow'],
  );
});

test('finds a single word in a constant that holds classes, by its use, by its name or beside other classes', () => {
  assert.deepEqual(
    code(`const PLAIN = 'rounded';
const PART = { row: 'shadow' };
const MORE = \`\${PLAIN} p-4\`;
const byKind = (kind) => (kind ? 'passkey-row' : '');
function late() { return 'passkey-fold'; }
export const ROW_CLASS = 'rounded';
export const OTHER = 'passkey-card mt-6';
const props = { className: 'shadow', look: 'passkey-tile' };
let empty;
export const A = ({ on }) => (
  <p className={on && PART.row} titleClass>
    <B look={on ? MORE : byKind(1)} className={empty} /> <i className={late()} />
  </p>
);`),
    [
      '1 radius rounded',
      '2 shadow shadow',
      '4 old-look passkey-row',
      '5 old-look passkey-fold',
      '6 radius rounded',
      '7 old-look passkey-card',
      '8 shadow shadow',
      '8 old-look passkey-tile',
    ],
  );
  assert.deepEqual(
    code(`const state = 'passkey-refused';
const error = 'rounded';
const word = state === 'rounded' ? 'shadow' : 'the value is rounded, with a shadow';
const Look = () => 'rounded';
export const A = () => <p className={error ? 'flex' : 'grid'} title={word}>{state}</p>;`),
    [],
  );
});

test('takes a number for no colour, and digits alone as a whole text for one', () => {
  assert.deepEqual(
    code(`const a = '#1234';
const b = 'Ticket #123456, and #42';
const c = '(#123)';
const d = '#000';
const e = <path fill="#123456" />;
const f = 'Use #fff here';
const g = <p className="bg-[#123]" />;`),
    ['4 color #000', '5 color #123456', '6 color #fff', '7 color bg-[#123]'],
  );
});

test('finds a colour that is a call with spaces in it, also in a constant', () => {
  assert.deepEqual(
    code(`const a = 'rgba(0, 0, 0, 0.5)';
const b = 'color-mix(in srgb, var(--ds-color-ink) 50%, transparent)';
const c = 'The entry(ies) of a colour (or none), and an open( bracket';`),
    ['1 color rgba(0, 0, 0, 0.5)', '2 color color-mix(in srgb, var(--ds-color-ink) 50%, transparent)'],
  );
});

test('home-made: finds raw controls and the styled components of the library', () => {
  for (const tag of ['button', 'input', 'select', 'textarea', 'table']) {
    assert.deepEqual(code(`const a = <${tag} />;\nconst b = <${tag}></${tag}>;`), [
      `1 home-made <${tag}>`,
      `2 home-made <${tag}>`,
    ]);
  }
  assert.deepEqual(
    code(`import {
  StyledButton,
  StyledInput as Field,
  useForm,
} from '@dfx.swiss/react-components';
import * as Library from '@dfx.swiss/react-components';`),
    ['2 home-made StyledButton', '3 home-made StyledInput', '6 home-made * as Library'],
  );
});

test('home-made: lets the shared components pass, and raw controls inside them', () => {
  assert.deepEqual(
    code(`import '@dfx.swiss/react-components';
import { useForm } from '@dfx.swiss/react-components';
import { StyledThing } from './thing';
import { Button } from 'src/components/design';
export const A = () => <div><Button kind="primary">Go on</Button></div>;`),
    [],
  );
  for (const file of ['src/components/design/button.tsx', BLOCKS]) {
    assert.deepEqual(code('const a = <button type="button" />;', file), []);
    assert.deepEqual(code('const a = <p className="bg-white" />;', file), ['1 color bg-white']);
  }
  assert.deepEqual(code('const a = <button />;', BLOCKS.replace('blocks', 'switch')), ['1 home-made <button>']);
});

test('home-made: finds a class of a shared component on an element of a page', () => {
  const text = `const a = <p className="mt-2 ds-card sm:!ds-button" />;
const LOOK = 'ds-row';
const b = <p className={on ? LOOK : 'flex'} title="ds-row" />;
const c = <Card className="bg-ds-surface p-ds-gutter" />;`;
  assert.deepEqual(code(text), ['1 home-made ds-card', '1 home-made sm:!ds-button', '2 home-made ds-row']);
  assert.deepEqual(code("export const look = 'ds-card';", 'src/util/a.ts'), ['1 home-made ds-card']);
  assert.deepEqual(code(text, 'src/components/design/card.tsx'), []);
});

test('home-made: finds the role of a control on an element of a page', () => {
  const text = `const a = <div role="button" />;
const b = <div role={on ? 'presentation' : ROLE} />;
const ROLE = 'tab';
const c = <ul role={'none listbox'} />;`;
  assert.deepEqual(code(text), ['1 home-made role="button"', '2 home-made role="tab"', '4 home-made role="listbox"']);
  for (const file of ['src/components/design/menu.tsx', BLOCKS]) assert.deepEqual(code(text, file), []);
  assert.deepEqual(
    code(`const a = <p role="status" />; const b = <p role="img" aria-label="button" />;
const c = <p role={role} />; const d = <p role />; const e = <Card title="button" />;`),
    [],
  );
});

test('the blocks shared with the wallet hold nothing of it: no import and no class', () => {
  assert.deepEqual(
    code(
      `import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useWalletApi } from '@dfx.swiss/react';
import type { Look } from './context';
import { GlassRow } from 'src/components/home/wallet/passkey-glass/page-parts';
export { Card } from '../../../design/card';
const late = import('../wallet-client');
const old = require('./switch');
const name = 'passkey-row';`,
      BLOCKS,
    ),
    [
      '3 import @dfx.swiss/react',
      '4 import ./context',
      '5 import src/components/home/wallet/passkey-glass/page-parts',
      '6 import ../../../design/card',
      '7 import ../wallet-client',
      '8 import ./switch',
      '9 old-look passkey-row',
    ],
  );
});

test('only the shared components import the blocks, and nothing else of the wallet', () => {
  const shared = 'src/components/design/row.tsx';
  const own = `import { RowBlock } from '../home/wallet/passkey-glass/blocks';
import type { RowProps } from 'src/components/home/wallet/passkey-glass/blocks.tsx';
import { Icon } from './icon';`;
  assert.deepEqual(code(own, shared), []);
  assert.deepEqual(code("import { GlassRow } from '../home/wallet/passkey-glass/page-parts';", shared), [
    '1 import ../home/wallet/passkey-glass/page-parts',
  ]);
  assert.deepEqual(code("import { RowBlock } from '../components/home/wallet/passkey-glass/blocks';"), [
    '1 import ../components/home/wallet/passkey-glass/blocks',
  ]);
});

test('a page imports the folder of the shared components, which brings their styles, and no file in it', () => {
  assert.deepEqual(
    code(`import { Card } from '../components/design';
import { Button } from 'src/components/design/';
import { Row } from '../components/design/row';
import type { Sort } from 'src/components/design/table.tsx';
import '../components/design/design.css';
import { Old } from '../components/home/wallet/passkey-glass/blocks.js';`),
    [
      '3 import ../components/design/row',
      '4 import src/components/design/table.tsx',
      '5 import ../components/design/design.css',
      '6 import ../components/home/wallet/passkey-glass/blocks.js',
    ],
  );
});

test('finds the values of an inline style, and lets tokens and sizes pass', () => {
  assert.deepEqual(
    code(`const a = <p style={{
  color: 'red',
  borderRadius: 4,
  boxShadow: '0 1px 2px black',
  fontSize: '15px',
  backgroundColor: '#ffffff',
  background: 'white',
  borderTop: '1px solid black',
  textShadow: '0 1px 2px',
  '--tone': 'red',
  outline: '1px solid #123456',
  fill: 'color-mix(in srgb, var(--ds-color-ink) 50%, transparent)',
  opacity: 0.5,
  strokeOpacity: '50%',
}} />;`),
    [
      "2 color color: 'red'",
      '3 radius borderRadius: 4',
      "4 shadow boxShadow: '0 1px 2px black'",
      "5 font-size fontSize: '15px'",
      "6 color backgroundColor: '#ffffff'",
      "7 color background: 'white'",
      "8 color borderTop: '1px solid black'",
      "9 shadow textShadow: '0 1px 2px'",
      "10 color '--tone': 'red'",
      "11 color outline: '1px solid #123456'",
      "12 color fill: 'color-mix(in srgb, var(--ds-color-ink) 50%, transparent)'",
      '13 opacity opacity: 0.5',
      "14 opacity strokeOpacity: '50%'",
    ],
  );
  assert.deepEqual(
    code(`const a = <p style={{ width: 12, color: 'var(--ds-color-ink)', background: 'none', height: size, ...rest }} />;
const d = <p style={{ borderRadius: 0, border: '1px solid var(--ds-color-line)', '--ds-segments': '3' }} />;
const b = <p style={look} />; const e = <p style={{ opacity: 0 }}><i style={{ opacity: 1 }} /></p>;
const c = <p style="" />;`),
    [],
  );
});

test('judges both branches of a condition and the fixed parts of a template in an inline style', () => {
  assert.deepEqual(
    code(`const a = <p style={{
  opacity: off ? 0.5 : 1,
  color: off ? 'red' : 'blue',
  background: \`color-mix(in srgb, \${x} 50%, transparent)\`,
  backgroundColor: \`#\${hex}\`,
  fontSize: \`\${size}px\`,
  borderRadius: size + 'px',
  borderColor: (on && 'white') || (tone as string) ?? 'black',
}} />;`),
    [
      '2 opacity opacity: off ? 0.5 : 1',
      "3 color color: off ? 'red' : 'blue'",
      '4 color background: `color-mix(in srgb, ${x} 50%, transparent)`',
      '5 color backgroundColor: `#${hex}`',
      '6 font-size fontSize: `${size}px`',
      "7 radius borderRadius: size + 'px'",
      "8 color borderColor: (on && 'white') || (tone as string) ?? 'black'",
    ],
  );
  assert.deepEqual(
    code(`const a = <p style={{
  opacity: off ? 0 : 1,
  color: on ? 'var(--ds-color-ink)' : \`var(--ds-color-\${tone})\`,
  border: \`1px solid \${line}\`,
  width: \`\${part}%\`,
  height: count * 4,
  background: 'red' === tone && 'none',
}} />;`),
    [],
  );
});

test('a token in an inline style is one of DESIGN.md, and of the kind the property takes', () => {
  assert.deepEqual(
    code(`const a = <p style={{
  color: 'var(--ds-color-blue)',
  borderRadius: \`var(--ds-space-\${size})\`,
  fontSize: 'var(--ds-weight-label)',
  boxShadow: '0 1px var(--ds-tone)',
  border: \`1px solid var(--ds-colour-\${tone})\`,
  opacity: 'calc(1 - var(--ds-color-ink))',
  background: \`var(--ds-color-\${tone}-tinted)\`,
}} />;`),
    [
      "2 color color: 'var(--ds-color-blue)'",
      '3 radius borderRadius: `var(--ds-space-${size})`',
      "4 font-size fontSize: 'var(--ds-weight-label)'",
      "5 shadow boxShadow: '0 1px var(--ds-tone)'",
      '6 color border: `1px solid var(--ds-colour-${tone})`',
      "7 opacity opacity: 'calc(1 - var(--ds-color-ink))'",
      '8 color background: `var(--ds-color-${tone}-tinted)`',
    ],
  );
  assert.deepEqual(
    code(`const a = <p style={{
  color: \`var(--ds-color-\${tone}-ink)\`,
  background: \`var(--ds-\${name})\`,
  borderRadius: \`\${radius}\`,
  font: 'var(--ds-weight-label) var(--ds-text-label) / var(--ds-leading-label) var(--ds-font-label)',
  border: 'var(--ds-space-hair) solid var(--ds-color-line)',
  '--ds-part': 'var(--ds-space-gutter)',
  width: 'calc(2 * var(--ds-part))',
}} />;`),
    [],
  );
});

test('finds an inline style in a constant: by its use, its name or its type', () => {
  assert.deepEqual(
    code(`const s = { color: 'red', fontSize: 15 };
const LOOK = { row: { borderRadius: 4 }, list: [{ color: 'var(--ds-color-ink)' }] };
const base = { ...s, opacity: 0.5 };
function late(on) { return on ? { boxShadow: '0 1px' } : LOOK.row; }
const TONE = 'white';
const color = TONE;
export const rowStyle = { fontSize: '15px' };
export const other: CSSProperties = { color: '#fff' };
const loop = loop;
let empty;
export const A = ({ on }) => (
  <p style={s}>
    <b style={on ? base : LOOK.row} /> <i style={late(on)} /> <u style={{ color, backgroundColor: loop, ...empty }} />
    <Chart contentStyle={{ borderColor: 'navy' }} />
  </p>
);`),
    [
      "1 color color: 'red'",
      '1 font-size fontSize: 15',
      '2 radius borderRadius: 4',
      '3 opacity opacity: 0.5',
      "4 shadow boxShadow: '0 1px'",
      "7 font-size fontSize: '15px'",
      "8 color color: '#fff'",
      '13 color color',
      "14 color borderColor: 'navy'",
    ],
  );
  // No styles: the list whose length is a width, the object a page shows, and a text of that name.
  assert.deepEqual(
    code(`const SERIES = [{ color: 'red' }];
const entry = { color: 'red' };
const format = { style: 'currency' };
export const A = () => <p style={{ width: SERIES.length, hover() {} }} title={entry.color}>{format.style}</p>;`),
    [],
  );
});

test('finds the values of a style sheet outside its comments, and lets tokens and system colours pass', () => {
  const css = `/* color: #fff;
*/
.a { color: #072440; border-radius: 7px; }
.b {
  box-shadow: 0 1px 2px
    black;
  font-size: 15px;
  background: rgba(0, 0, 0, 0.5);
  border-top-color: red;
}`;
  assert.deepEqual(code(css, 'src/a.css'), [
    '3 color color: #072440',
    '3 radius border-radius: 7px',
    '5 shadow box-shadow: 0 1px 2px black',
    '7 font-size font-size: 15px',
    '8 color background: rgba(0, 0, 0, 0.5)',
    '9 color border-top-color: red',
  ]);
  const fine = `.a { color: var(--ds-color-ink); border-radius: 0; box-shadow: none; padding: 3px; }
@media (forced-colors: active) { .a { color: GrayText; border-color: HighlightText !important; } }`;
  assert.deepEqual(code(fine, 'src/a.css'), []);
});

test('finds a colour inside a longer value of a style sheet, a foreign variable, and every shadow and filter', () => {
  const failing = {
    'background: white': 'color',
    'background-image: linear-gradient(var(--ds-color-brand), navy)': 'color',
    'background: var(--glass-fill)': 'color',
    'border: 1px solid black': 'color',
    'border-block-start: 1px solid lab(50% 40 59)': 'color',
    'outline: 2px solid darkslategrey': 'color',
    'outline: 2px solid Red !important': 'color',
    'border-color: var(--ds-color-line) red': 'color',
    'box-shadow: 0 1px var(--ds-color-line), 0 2px black': 'color',
    '--tone: red': 'color',
    'text-shadow: 0 1px 2px': 'shadow',
    'filter: blur(3px)': 'shadow',
    '-webkit-backdrop-filter: blur(3px)': 'shadow',
    'background: color-mix(in srgb, var(--ds-color-accent) 20%, transparent)': 'color',
    '--tint: color-mix(in srgb, var(--ds-color-accent) 20%, transparent)': 'color',
    'opacity: .5': 'opacity',
    'opacity: 50% !important': 'opacity',
    'fill-opacity: var(--half)': 'opacity',
    'color: var(--ds-color-blue)': 'color',
    'color: var(--ds-tone)': 'color',
    'background: linear-gradient(var(--ds-color-brand), var(--ds-color-blue))': 'color',
    'background: var(--ds-space-gutter)': 'color',
    'border-block-end: 2px solid var(--ds-tone)': 'color',
    'border-start-start-radius: var(--ds-space-gutter)': 'radius',
    'box-shadow: var(--ds-shadow-deep)': 'shadow',
    'font-size: var(--ds-leading-label)': 'font-size',
    'font: var(--ds-weight-label) var(--ds-text-giant) / 1.2 var(--ds-font-label)': 'font-size',
  };
  for (const [declaration, rule] of Object.entries(failing)) {
    // Also as the last declaration, and after a nested rule.
    assert.deepEqual(
      code(`.a { .b { top: 0 } ${declaration} }`, 'src/a.css'),
      [`1 ${rule} ${declaration}`],
      declaration,
    );
  }
  const passing = [
    'background: var(--ds-color-ground)',
    'background: url(white.png) no-repeat',
    'background: linear-gradient(var(--ds-color-brand), var(--ds-color-brand-strong))',
    'border: solid transparent',
    'border-block-end: 2px solid CanvasText',
    'outline: 2px solid var(--ds-color-ink) !important',
    'box-shadow: inset 0 -2px var(--ds-color-accent)',
    'transition: color 90ms',
    'content: "white"',
    'text-shadow: none',
    'filter: none',
    '--ds-segments: 3',
    'transform: translateX(calc(100% * var(--ds-segment)))',
    'border-radius: var(--ds-radius-card) var(--ds-radius-card) 0 0',
    'font: var(--ds-weight-label) var(--ds-text-label) / var(--ds-leading-label) var(--ds-font-label)',
    'border: var(--ds-space-hair) solid var(--ds-color-line)',
    'opacity: 0',
    'opacity: 1',
    'opacity: 100% !important',
    'transition: opacity var(--ds-duration-fold) var(--ds-ease-fold)',
  ];
  for (const declaration of passing) assert.deepEqual(code(`.a { ${declaration}; }`, 'src/a.css'), [], declaration);
});

test('finds only classes and styles in code without a component that lies outside the components and screens', () => {
  const text = `export const a = 'bg-white';
export const b = '#ffffff';
export const c = 'mt-2 rounded-lg shadow-dfx opacity-50';
export const style = { color: 'red' };
export const d = 'The colour #fff of the code';`;
  const found = [
    '1 color bg-white',
    '3 radius rounded-lg',
    '3 shadow shadow-dfx',
    '3 opacity opacity-50',
    "4 color color: 'red'",
  ];
  assert.deepEqual(code(text, 'src/util/a.ts'), found);
  assert.deepEqual(code(text, 'src/components/a.ts'), [found[0], '2 color #ffffff', ...found.slice(1), '5 color #fff']);
});

const A = 'src/screens/a.screen.tsx';
const B = 'src/screens/b.screen.tsx';

// The files of a small repository, for what follows imports.
const files = (texts) => ({ read: (file) => texts[file], exists: (file) => file in texts });

test('follows the imports of a page, and stops at the list and at the router', () => {
  const at = files({
    'src/screens/a.screen.tsx': `import { B } from '../components/b';
import c from 'src/components/c';
import { type D } from './not-there';
import React from 'react';
import '../a.css';
const Late = lazy(() => import(/* webpackChunkName: 'late' */ './late'));
const Plain = lazy(() => import(\`./plain\`));
const any = (name) => import(name);
// const Gone = lazy(() => import('./gone'));
type Module = typeof import('./gone');`,
    'src/a.css': `/* @import './in-a-comment.css'; */ @import './b.css'; @import url("more/c.css") print;
@import 'tailwindcss'; .a { top: 0 }`,
    'src/b.css': '',
    'src/in-a-comment.css': '',
    'src/more/c.css': "@import '../b.css';",
    'src/components/b.tsx': "import '../screens/a.screen'; import { routes } from '../App';",
    'src/components/c/index.ts': "export * from './listed';",
    'src/components/c/listed.tsx': "import './behind';",
    'src/components/c/behind.tsx': '',
    'src/screens/late.tsx': '',
    'src/screens/plain.ts': "const old = <Old>value; import('./late');",
    'src/screens/gone.tsx': '',
    'src/App.tsx': "import './not-of-the-page';",
  });
  const page = 'src/screens/a.screen.tsx';
  const listed = 'src/components/c/listed.tsx';
  assert.deepEqual(importsOf(page, at.read(page), at.exists), [
    { file: 'src/components/b.tsx', late: false },
    { file: 'src/components/c/index.ts', late: false },
    { file: 'src/a.css', late: false },
    { file: 'src/screens/late.tsx', late: true },
    { file: 'src/screens/plain.ts', late: true },
  ]);
  assert.deepEqual(reachedFrom([page], new Set([listed]), at), {
    files: [
      'src/a.css',
      'src/b.css',
      'src/components/b.tsx',
      'src/components/c/index.ts',
      'src/more/c.css',
      page,
      'src/screens/late.tsx',
      'src/screens/plain.ts',
    ],
    left: [{ from: 'src/components/c/index.ts', file: listed, late: false }],
  });
});

test('follows the imports of plain JavaScript, and into it', () => {
  const at = files({
    [A]: "import './a'; import './b'; import './c.jsx';",
    'src/screens/a.jsx': "const Late = lazy(() => import('./late'));",
    'src/screens/b/index.js': '',
    'src/screens/c.jsx': '',
    'src/screens/late/index.jsx': '',
  });
  assert.deepEqual(reachedFrom([A], new Set(), at), {
    files: ['src/screens/a.jsx', A, 'src/screens/b/index.js', 'src/screens/c.jsx', 'src/screens/late/index.jsx'],
    left: [],
  });
});

test('only the shared sheet may open the overlay of the app', () => {
  const sheet = 'src/components/design/sheet.tsx';
  const modal = 'src/components/modal.tsx';
  const page = 'src/screens/a.screen.tsx';
  const at = (text) => files({ [page]: text, [sheet]: "import { Modal } from '../modal';", [modal]: '' });
  assert.deepEqual(reachedFrom([page], new Set([modal]), at("import '../components/design/sheet';")).left, []);
  assert.deepEqual(reachedFrom([page], new Set([modal]), at("import '../components/modal';")).left, [
    { from: page, file: modal, late: false },
  ]);
});

const row = (route, status) => ({ route, status, screen: route === '/old' ? '' : `src/screens${route}.screen.tsx` });

test('the list names every open page, no migrated one, and no file twice or gone', () => {
  const rows = [row('/a', 'open'), row('/b', 'pilot'), row('/old', 'excluded')];
  assert.deepEqual(
    problemsOfList([A, B], rows, () => true),
    [],
  );
  assert.deepEqual(
    problemsOfList([A], rows, () => true),
    [],
  );
  assert.deepEqual(
    problemsOfList([A, A], rows, () => true),
    [`${A}: twice in ${LIST}`],
  );
  assert.deepEqual(
    problemsOfList([A], rows, () => false),
    [`${A}: gone, remove it from ${LIST}`],
  );
  assert.deepEqual(
    problemsOfList([A], [row('/a', 'done')], () => true),
    [`/a: is done, so its screen ${A} leaves ${LIST}`],
  );
  assert.deepEqual(
    problemsOfList([], [row('/a', 'open')], () => true),
    [`/a: is open, but its screen ${A} is not in ${LIST}; a new page is built from DESIGN.md and is done`],
  );
});

test('the list only shrinks, and a migrated page stays migrated', () => {
  const base = { list: [A], rows: [row('/a', 'open'), row('/b', 'done'), row('/gone', 'done')] };
  assert.deepEqual(growth(base, [A], [row('/a', 'open'), row('/b', 'done')]), []);
  assert.deepEqual(growth(base, [], [row('/a', 'done'), row('/b', 'pilot')]), []);
  assert.deepEqual(growth(base, [A, 'src/new.tsx'], [row('/b', 'done')]), [
    `src/new.tsx: added to ${LIST}, which only shrinks; build it from DESIGN.md`,
  ]);
  assert.deepEqual(growth(base, [A, B], [row('/b', 'open')]), [
    `${B}: added to ${LIST}, which only shrinks; build it from DESIGN.md`,
    `/b: was migrated, and ${INVENTORY} takes it back`,
  ]);
});

const HEAD =
  'route,screen,audience,states,visual_tests,stack_test,screen_lines,component_lines,contains,risks,status,reason,order';
const inventory = (pages) =>
  [
    HEAD,
    ...Object.entries(pages).map(
      ([route, status]) => `${route},${row(route, '').screen},customer,,,,1,0,,,${status},,1`,
    ),
  ].join('\n') + '\n';
const PAGE = "import { Card } from '../components/design';\nexport const Page = () => <Card />;\n";

// A repository with a migrated page /a and an open page /b.
function repository(t, changes = {}) {
  const root = mkdtempSync(join(tmpdir(), 'design-rules-'));
  t.after(() => rmSync(root, { recursive: true }));
  const write = (texts) => {
    for (const [file, text] of Object.entries(texts)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
  };
  write({
    'tailwind.config.js': CONFIG,
    'src/wallet-design.css': OLD_SHEET,
    'src/styles/dark-mode.css': '.dark .bg-white { color: #fff }',
    'src/components/design/index.ts': "export { Card } from './card';",
    'src/components/design/card.tsx': 'export const Card = () => <div className="ds-card" />;',
    'src/components/design/card.css': '.ds-card { color: var(--ds-color-ink) }',
    'src/components/design/readme.txt': 'bg-white',
    [A]: PAGE,
    [B]: 'export const Page = () => <button className="bg-white" />;',
    [INVENTORY]: inventory({ '/a': 'done', '/b': 'open' }),
    [LIST]: JSON.stringify({ open: [B] }),
    ...changes,
  });
  const run = (...args) => {
    const output = [];
    const code = main(args, { root, log: (line) => output.push(line), error: (line) => output.push(line) });
    return { code, output };
  };
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, stdio: 'pipe' });
  const commit = () => {
    git('add', '.');
    git('-c', 'commit.gpgsign=false', 'commit', '-qm', 'state');
  };
  return { root, run, write, git, commit };
}

// This is the check itself in the light checks: its findings are the message of the failure.
test('the repository holds the design rules', () => {
  const output = [];
  const options = { log: (line) => output.push(line), error: (line) => output.push(line) };
  assert.equal(main(argsOfWorkflow(REPO_ROOT, process.env), options), 0, output.join('\n'));
});

test('compares with the commit the branch forked from, where the run of the workflow has a base', (t) => {
  const { root, run, write, git, commit } = repository(t);
  git('init', '-q');
  commit();
  const fork = git('rev-parse', 'HEAD').toString().trim();
  git('update-ref', 'refs/remotes/origin/develop', 'HEAD');
  write({ [LIST]: JSON.stringify({ open: [B, A] }), [INVENTORY]: inventory({ '/a': 'open', '/b': 'open' }) });
  commit();

  const GITHUB_EVENT_PATH = join(root, 'event.json');
  const dispatched = (event) => {
    writeFileSync(GITHUB_EVENT_PATH, JSON.stringify(event));
    return argsOfWorkflow(root, { GITHUB_BASE_REF: '', GITHUB_EVENT_PATH });
  };
  assert.deepEqual(argsOfWorkflow(root, { GITHUB_BASE_REF: 'develop' }), ['--base-ref', fork]);
  assert.deepEqual(dispatched({ inputs: { base: 'develop' } }), ['--base-ref', fork]);
  assert.deepEqual(dispatched({ ref: 'refs/heads/develop' }), []);
  assert.deepEqual(argsOfWorkflow(root, {}), []);
  assert.throws(() => argsOfWorkflow(root, { GITHUB_BASE_REF: 'not-fetched' }), /Command failed: git merge-base/);

  assert.equal(run().code, 0);
  assert.deepEqual(run(...argsOfWorkflow(root, { GITHUB_BASE_REF: 'develop' })), {
    code: 1,
    output: [
      `${A}: added to ${LIST}, which only shrinks; build it from DESIGN.md`,
      `/a: was migrated, and ${INVENTORY} takes it back`,
    ],
  });
});
const HOLDS = 'design rules: 4 files of 1 migrated pages and the shared components hold';

test('passes on a migrated page and does not read an open one', (t) => {
  assert.deepEqual(repository(t).run(), { code: 0, output: [HOLDS] });
});

test('fails on a finding of a migrated page or a shared component, with file, line and rule', (t) => {
  const shared = 'src/components/design/card.tsx';
  const { run } = repository(t, {
    [A]: `${PAGE}export const Old = () => <button />;\n`,
    [shared]: '<div className="text-ds-ink/50" />;',
  });
  assert.deepEqual(run(), {
    code: 1,
    output: [
      `${shared}:1: opacity text-ds-ink/50 - DESIGN.md, ${RULES.opacity}`,
      `${A}:3: home-made <button> - DESIGN.md, ${RULES['home-made']}`,
    ],
  });
});

test('fails on a finding of a component in plain JavaScript that a migrated page shows', (t) => {
  const part = 'src/components/part.jsx';
  const { run } = repository(t, {
    [A]: `${PAGE}import '../components/part';\n`,
    [part]: 'export const Part = () => (\n  <button className="bg-white">Go on</button>\n);',
  });
  assert.deepEqual(run(), {
    code: 1,
    output: [
      `${part}:2: home-made <button> - DESIGN.md, ${RULES['home-made']}`,
      `${part}:2: color bg-white - DESIGN.md, ${RULES.color}`,
    ],
  });
});

const OLD_A = 'src/screens/a-old.screen.tsx';
const PARTS = 'src/components/old-parts.tsx';
const LAZY = "const Old = lazy(() => import('./a-old.screen'));\n";
const still = (...left) => `migrated pages still show ${left.length} files of ${LIST}: ${left.join(', ')}`;
const refused = (from, file) =>
  `${from}: imports ${file} of ${LIST}, but belongs to a page that is done; only the page's screen may load one ` +
  'old screen, with import()';
// The migrated page /a with these texts, beside an old screen and an old component that stay in the list.
const withOldLook = (t, changes, status = 'done') =>
  repository(t, {
    [OLD_A]: 'export default () => <button className="bg-white" />;',
    [PARTS]: 'export const Old = () => <button className="bg-white" />;',
    [LIST]: JSON.stringify({ open: [B, OLD_A, PARTS] }),
    [INVENTORY]: inventory({ '/a': status, '/b': 'open' }),
    ...changes,
  });

test('lets the screen of a done page load its old screen on demand, and nothing else of the list', (t) => {
  const picks = withOldLook(t, { [A]: PAGE + LAZY });
  assert.deepEqual(picks.run(), { code: 0, output: [still(OLD_A), HOLDS] });

  const failing = [
    // At once, and with it the old look is part of every visit.
    { [A]: `${PAGE}import './a-old.screen';\n`, expected: [[A, OLD_A]] },
    { [A]: `${PAGE}${LAZY}import './a-old.screen';\n`, expected: [[A, OLD_A]] },
    // A component instead of a screen, also on demand.
    { [A]: `${PAGE}import '../components/old-parts';\n`, expected: [[A, PARTS]] },
    { [A]: `${PAGE}const Old = lazy(() => import('../components/old-parts'));\n`, expected: [[A, PARTS]] },
    // A second old screen.
    {
      [A]: `${PAGE}${LAZY}const Other = lazy(() => import('./b.screen'));\n`,
      expected: [
        [A, OLD_A],
        [A, B],
      ],
    },
    // From another file than the screen.
    {
      [A]: "import './a-part';",
      'src/screens/a-part.tsx': LAZY,
      expected: [['src/screens/a-part.tsx', OLD_A]],
    },
  ];
  for (const { expected, ...changes } of failing) {
    const { code, output } = withOldLook(t, changes).run();
    assert.equal(code, 1);
    assert.deepEqual(
      output.filter((line) => line.includes(': imports ')),
      expected.map(([from, file]) => refused(from, file)),
    );
  }
});

test('only names the files of the list a pilot still shows', (t) => {
  const { run } = withOldLook(
    t,
    { [A]: `${PAGE}import '../components/old-parts';\nimport './a-old.screen';\n` },
    'pilot',
  );
  assert.deepEqual(run(), { code: 0, output: [still(PARTS, OLD_A), HOLDS] });
});

test('compares with a base: a longer list fails, a shorter one passes, and a base without a list is named', (t) => {
  const { run, write, git, commit } = repository(t);
  git('init', '-q');
  commitWithoutList(git, commit);
  assert.deepEqual(run('--base-ref', 'HEAD'), {
    code: 0,
    output: [`HEAD has no ${LIST} yet; its growth is not compared`, HOLDS],
  });

  commit();
  assert.deepEqual(run('--base-ref', 'HEAD'), { code: 0, output: [HOLDS] });

  write({ [LIST]: JSON.stringify({ open: [B, A] }), [INVENTORY]: inventory({ '/a': 'open', '/b': 'open' }) });
  assert.deepEqual(run('--base-ref', 'HEAD'), {
    code: 1,
    output: [
      `${A}: added to ${LIST}, which only shrinks; build it from DESIGN.md`,
      `/a: was migrated, and ${INVENTORY} takes it back`,
    ],
  });

  write({ [LIST]: '{"open":[]}', [INVENTORY]: inventory({ '/a': 'done', '/b': 'done' }), [B]: PAGE });
  assert.deepEqual(run('--base-ref', 'HEAD'), { code: 0, output: [HOLDS.replace('4 files of 1', '5 files of 2')] });
  assert.throws(() => run('--base-ref', 'no-such-commit'), /Command failed: git rev-parse/);
});

// A first commit from before the list existed.
function commitWithoutList(git, commit) {
  commit();
  git('rm', '-q', '--cached', LIST);
  git('-c', 'commit.gpgsign=false', 'commit', '-qm', 'without the list');
}

test('refuses a wrong call and a list that is none', (t) => {
  const { run } = repository(t);
  for (const args of [['--wrong'], ['--base-ref'], ['--base-ref', 'a', 'b']]) {
    assert.throws(() => run(...args), /usage: node scripts\/checks\/design-rules.mjs \[--base-ref <commit>\]/);
  }
  for (const list of ['{}', '{"open":[1]}']) {
    assert.throws(() => repository(t, { [LIST]: list }).run(), /"open" is no list of files/);
  }
});

test('every rule names its section of DESIGN.md', () => {
  assert.deepEqual(Object.keys(RULES).sort(), [...Object.keys(CLASSES), 'home-made', 'import'].sort());
});
