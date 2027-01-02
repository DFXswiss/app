import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { REPO_ROOT } from '../design/generate.mjs';
import {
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
const CONFIG = `module.exports = { theme: {
  colors: { white: '#fff', dfxBlue: { 800: '#072440' } },
  fontSize: { huge: '90px' },
  borderRadius: { DEFAULT: '4px', soft: '5px' },
  extend: { colors: { 'ds-ink': 'var(--ds-color-ink)' }, boxShadow: { dfx: '0 0 1px', 'ds-menu': 'var(--ds-shadow-menu)' } },
} };`;
const OLD_SHEET =
  '/* .in-a-comment { } */ .dfx-wallet-shell .p-2\\.5.flex, .\\!h-9 { padding: 1.5px } .plain-look:hover { top: 0 }';

const names = readNames(
  {
    colors: { white: '#fff', dfxBlue: {} },
    fontSize: { huge: '90px' },
    borderRadius: { DEFAULT: '4px', soft: '5px' },
    extend: { colors: { 'ds-ink': '' }, boxShadow: { dfx: '', 'ds-menu': '' } },
  },
  [OLD_SHEET],
);

test('reads the names of the Tailwind theme and the classes of the old style sheets, without the tokens', () => {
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
    ],
    ['bg-ds-surface', 'hover:text-ds-ink', 'bg-transparent', 'text-center', 'border-t', 'bg-[url(#mark)]'],
  ],
  radius: [
    ['rounded', 'rounded-full', 'rounded-t-lg', 'rounded-soft', 'rounded-[7px]', 'sm:rounded-md'],
    ['rounded-ds-card', 'rounded-t-ds-sheet'],
  ],
  shadow: [['shadow', 'shadow-lg', 'shadow-dfx', 'drop-shadow-md', 'shadow-[0_1px_2px_black]'], ['shadow-ds-menu']],
  'font-size': [
    ['text-sm', 'text-huge', 'text-lg/7', 'text-[15px]', 'text-[clamp(1rem,2vw,3rem)]'],
    ['text-ds-label', 'text-right', 'text-ellipsis'],
  ],
  opacity: [
    ['text-ds-ink/50', 'bg-ds-surface/[0.3]', 'hover:bg-ds-hover/80'],
    ['text-ds-ink', 'w-1/2'],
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
  assert.deepEqual(code('const a = <button type="button" />;', 'src/components/design/button.tsx'), []);
  assert.deepEqual(code('const a = <p className="bg-white" />;', 'src/components/design/button.tsx'), [
    '1 color bg-white',
  ]);
});

test('finds the values of an inline style, and lets tokens and sizes pass', () => {
  assert.deepEqual(
    code(`const a = <p style={{
  color: 'red',
  borderRadius: 4,
  boxShadow: '0 1px 2px black',
  fontSize: '15px',
  backgroundColor: '#ffffff',
}} />;`),
    [
      "2 color color: 'red'",
      '3 radius borderRadius: 4',
      "4 shadow boxShadow: '0 1px 2px black'",
      "5 font-size fontSize: '15px'",
      '6 color #ffffff',
    ],
  );
  assert.deepEqual(
    code(`const a = <p style={{ width: 12, color: 'var(--ds-color-ink)', background: 'none', height: size, ...rest }} />;
const b = <p style={look} />;
const c = <p style="" />;`),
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

test('reads no code that shows nothing', () => {
  assert.deepEqual(code("export const a = 'bg-white';", 'src/util/a.ts'), []);
  assert.deepEqual(code("export const a = 'bg-white';", 'src/components/a.ts'), ['1 color bg-white']);
});

// The files of a small repository, for what follows imports.
const files = (texts) => ({ read: (file) => texts[file], exists: (file) => file in texts });

test('follows the imports of a page, and stops at the list and at the router', () => {
  const at = files({
    'src/screens/a.screen.tsx': `import { B } from '../components/b';
import c from 'src/components/c';
import { type D } from './not-there';
import React from 'react';
import '../a.css';
const Late = lazy(() => import('./late'));`,
    'src/a.css': "@import './b.css'; .a { top: 0 }",
    'src/components/b.tsx': "import '../screens/a.screen'; import { routes } from '../App';",
    'src/components/c/index.ts': "export * from './listed';",
    'src/components/c/listed.tsx': "import './behind';",
    'src/components/c/behind.tsx': '',
    'src/screens/late.tsx': '',
    'src/App.tsx': "import './not-of-the-page';",
  });
  const page = 'src/screens/a.screen.tsx';
  assert.deepEqual(importsOf(page, at.read(page), at.exists), [
    'src/components/b.tsx',
    'src/components/c/index.ts',
    'src/a.css',
    'src/screens/late.tsx',
  ]);
  assert.deepEqual(reachedFrom([page], new Set(['src/components/c/listed.tsx']), at), {
    files: ['src/a.css', 'src/components/b.tsx', 'src/components/c/index.ts', page, 'src/screens/late.tsx'],
    left: ['src/components/c/listed.tsx'],
  });
});

const row = (route, status) => ({ route, status, screen: route === '/old' ? '' : `src/screens${route}.screen.tsx` });
const A = 'src/screens/a.screen.tsx';
const B = 'src/screens/b.screen.tsx';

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
const PAGE = "import { Card } from '../components/design/card';\nexport const Page = () => <Card />;\n";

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
const HOLDS = 'design rules: 3 files of 1 migrated pages and the shared components hold';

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

test('names the files of the list a migrated page still shows', (t) => {
  const { run } = repository(t, { [A]: `${PAGE}import '${B.replace('.tsx', '')}';\n` });
  assert.deepEqual(run(), { code: 0, output: [`migrated pages still show 1 files of ${LIST}: ${B}`, HOLDS] });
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
  assert.deepEqual(run('--base-ref', 'HEAD'), { code: 0, output: [HOLDS.replace('3 files of 1', '4 files of 2')] });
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
  assert.deepEqual(Object.keys(RULES).sort(), [...Object.keys(CLASSES), 'home-made'].sort());
});
