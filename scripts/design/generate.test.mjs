import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  CSS_FILE,
  REPO_ROOT,
  SOURCE,
  TAILWIND_FILE,
  colorModes,
  main,
  readTokens,
  renderCss,
  renderTailwind,
  runEntry,
  tailwindTheme,
} from './generate.mjs';

const DESIGN = `---
colors:
  light: { ink: '#000000', ground: '#ffffff' }
  dark: { ink: '#ffffff', ground: '#000000' }
  light-contrast: { ink: '#111111' }
  dark-contrast: { ink: '#eeeeee' }
typography:
  body: { fontFamily: 'Inter, sans-serif', fontSize: 16px, fontWeight: 400, lineHeight: 1.5 }
rounded: { card: 26px }
spacing: { gutter: 16px, size: { touch: 44px } }
motion:
  fold: { duration: 420ms, delay: 0ms, timingFunction: linear }
  state: { duration: 90ms, delay: 0ms, timingFunction: ease-out }
shadows:
  light: { menu: 0 1px 2px gray }
  dark: { menu: 0 1px 2px black }
forced-colors: { ink: CanvasText }
reduced-motion: { keeps: [state] }
---

# Design
`;

const CSS = `/* Generated from DESIGN.md by scripts/design/generate.mjs: the design tokens. Do not edit. */

:root,
:host {
  --ds-font-body: Inter, sans-serif;
  --ds-text-body: 16px;
  --ds-leading-body: 1.5;
  --ds-weight-body: 400;
  --ds-radius-card: 26px;
  --ds-space-gutter: 16px;
  --ds-space-size-touch: 44px;
  --ds-duration-fold: 420ms;
  --ds-duration-state: 90ms;
  --ds-ease-fold: linear;
  --ds-ease-state: ease-out;
}

:root,
:host,
[data-dfx-theme='light'] {
  --ds-color-ink: #000000;
  --ds-color-ground: #ffffff;
  --ds-shadow-menu: 0 1px 2px gray;
}

.dark {
  --ds-color-ink: #ffffff;
  --ds-color-ground: #000000;
  --ds-shadow-menu: 0 1px 2px black;
}

@media (prefers-contrast: more) {
  :root,
  :host,
  [data-dfx-theme='light'] {
    --ds-color-ink: #111111;
  }

  .dark {
    --ds-color-ink: #eeeeee;
  }
}

@media (forced-colors: active) {
  :root,
  :host,
  [data-dfx-theme='light'],
  .dark {
    --ds-color-ink: CanvasText;
  }
}

@media (prefers-reduced-motion: reduce) {
  :root,
  :host {
    --ds-duration-fold: 0ms;
  }
}
`;

function repository(t, design = DESIGN) {
  const root = mkdtempSync(join(tmpdir(), 'design-tokens-'));
  t.after(() => rmSync(root, { recursive: true }));
  writeFileSync(join(root, SOURCE), design);
  const run = (...args) => {
    const output = [];
    const code = main(args, { root, log: (line) => output.push(line), error: (line) => output.push(line) });
    return { code, output };
  };
  return { root, run };
}

test('writes every token as a CSS variable, for each mode', () => {
  assert.equal(renderCss(readTokens(DESIGN)), CSS);
});

test('gives Tailwind the variables, so a class follows the mode', (t) => {
  const { root } = repository(t);
  const file = join(root, 'theme.cjs');
  writeFileSync(file, renderTailwind(readTokens(DESIGN)));

  const theme = createRequire(import.meta.url)(file);
  assert.deepEqual(theme, tailwindTheme(readTokens(DESIGN)));
  assert.deepEqual(theme, {
    colors: { 'ds-ink': 'var(--ds-color-ink)', 'ds-ground': 'var(--ds-color-ground)' },
    fontFamily: { 'ds-body': 'var(--ds-font-body)' },
    fontSize: {
      'ds-body': ['var(--ds-text-body)', { lineHeight: 'var(--ds-leading-body)', fontWeight: 'var(--ds-weight-body)' }],
    },
    borderRadius: { 'ds-card': 'var(--ds-radius-card)' },
    spacing: { 'ds-gutter': 'var(--ds-space-gutter)', 'ds-size-touch': 'var(--ds-space-size-touch)' },
    boxShadow: { 'ds-menu': 'var(--ds-shadow-menu)' },
    transitionDuration: { 'ds-fold': 'var(--ds-duration-fold)', 'ds-state': 'var(--ds-duration-state)' },
    transitionTimingFunction: { 'ds-fold': 'var(--ds-ease-fold)', 'ds-state': 'var(--ds-ease-state)' },
  });
});

test('completes the colours of a contrast mode with those of its ground', () => {
  assert.deepEqual(colorModes(readTokens(DESIGN))['dark-contrast'], { ink: '#eeeeee', ground: '#000000' });
});

test('the check passes on what the generator wrote and fails when a file is stale or missing', (t) => {
  const { root, run } = repository(t);
  const stale = (file) => `${file} is not what DESIGN.md gives: run npm run design:tokens and commit it`;

  assert.deepEqual(run('--check'), { code: 1, output: [stale(CSS_FILE), stale(TAILWIND_FILE)] });
  assert.deepEqual(run(), { code: 0, output: [`wrote ${CSS_FILE}`, `wrote ${TAILWIND_FILE}`] });
  assert.deepEqual(run('--check'), { code: 0, output: ['design tokens: 2 generated files match DESIGN.md'] });

  writeFileSync(join(root, SOURCE), DESIGN.replace("ink: '#000000'", "ink: '#222222'"));
  assert.deepEqual(run('--check'), { code: 1, output: [stale(CSS_FILE)] });

  run();
  writeFileSync(join(root, TAILWIND_FILE), `${readFileSync(join(root, TAILWIND_FILE), 'utf8')}// by hand\n`);
  assert.deepEqual(run('--check'), { code: 1, output: [stale(TAILWIND_FILE)] });
});

test('refuses an unknown option', (t) => {
  const { run } = repository(t);
  assert.deepEqual(run('--wrong'), { code: 1, output: ['usage: generate.mjs [--check]'] });
  assert.deepEqual(run('--check', 'more'), { code: 1, output: ['usage: generate.mjs [--check]'] });
});

test('refuses tokens that would leave a mode incomplete', () => {
  const read = (from, to) => () => readTokens(DESIGN.replace(from, to));

  assert.throws(() => readTokens('# Design\n'), /DESIGN.md has no front matter/);
  assert.throws(
    read("dark: { ink: '#ffffff', ground", "dark: { ink: '#ffffff', floor"),
    /colors.dark and colors.light differ in: floor, ground/,
  );
  assert.throws(read('dark: { menu', 'dark: { sheet'), /shadows.dark and shadows.light differ in: sheet, menu/);
  assert.throws(
    read("dark-contrast: { ink: '#eeeeee'", "dark-contrast: { ground: '#eeeeee'"),
    /colors.dark-contrast and colors.light-contrast differ in: ground, ink/,
  );
  assert.throws(
    () => readTokens(DESIGN.replace("{ ink: '#111111'", "{ inc: '#111111'").replace("{ ink: '#eee", "{ inc: '#eee")),
    /colors.light-contrast names unknown tokens: inc/,
  );
  assert.throws(read('{ ink: CanvasText', '{ inc: CanvasText'), /forced-colors names unknown tokens: inc/);
  assert.throws(read('keeps: [state]', 'keeps: [spin]'), /reduced-motion.keeps names unknown tokens: spin/);
});

test('runs only as the called script', () => {
  const entry = join(REPO_ROOT, 'scripts/design/generate.mjs');
  const url = pathToFileURL(entry).href;
  const called = {};
  runEntry(url, entry, () => 1, called);
  assert.deepEqual(called, { exitCode: 1 });

  const imported = {};
  runEntry(url, join(REPO_ROOT, 'other.mjs'), () => 1, imported);
  runEntry(url, undefined, () => 1, imported);
  assert.deepEqual(imported, {});

  const withoutChange = { exitCode: undefined };
  const { argv } = process;
  process.argv = [argv[0], entry, '--check'];
  try {
    runEntry(url, entry, undefined, withoutChange);
  } finally {
    process.argv = argv;
  }
  assert.deepEqual(withoutChange, { exitCode: 0 }, 'the committed files match DESIGN.md');
});

test('the light checks run the design checks', () => {
  const workflow = readFileSync(join(REPO_ROOT, '.github/workflows/pr.yml'), 'utf8');
  const lint = workflow.slice(workflow.indexOf('\n  lint:\n'), workflow.indexOf('\n  build:\n'));
  const step = lint.split('\n      - name: ').find((text) => text.startsWith('Check the design system'));

  assert.ok(step, 'the job lint has the step');
  assert.doesNotMatch(step, /\n {8}if:/);
  for (const part of [
    '--test-coverage-lines=100 --test-coverage-branches=100 --test-coverage-functions=100',
    'node scripts/design/generate.mjs --check\n',
    'node scripts/checks/design-md.mjs\n',
    'node scripts/checks/page-inventory.mjs\n',
  ]) {
    assert.ok(step.includes(part), part);
  }
  for (const script of ['scripts/design/generate', 'scripts/checks/design-md', 'scripts/checks/page-inventory']) {
    assert.ok(step.includes(`--test-coverage-include='${script}.mjs'`), script);
    assert.ok(step.includes(` ${script}.test.mjs`), script);
  }
  // The design rules have no command of their own in the workflow. The linter runs them, and with the base branch, which is
  // fetched after it, the tests of the inventory do, with the same minimum of coverage.
  const { scripts } = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.ok(lint.includes('\n        run: npm run lint\n'));
  assert.match(scripts.lint, /^npm run design:check && eslint /);
  assert.equal(scripts['design:check'], 'node scripts/checks/design-rules.mjs');
  const inventoryTest = readFileSync(join(REPO_ROOT, 'scripts/checks/page-inventory.test.mjs'), 'utf8');
  for (const part of [
    "'--test-coverage-lines=100',\n  '--test-coverage-branches=100',\n  '--test-coverage-functions=100',",
    "'--test-coverage-include=scripts/checks/design-rules.mjs',\n  'scripts/checks/design-rules.test.mjs',",
    'spawnSync(process.execPath, DESIGN_RULES',
  ]) {
    assert.ok(inventoryTest.includes(part), part);
  }
});
