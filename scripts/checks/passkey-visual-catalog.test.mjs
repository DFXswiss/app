import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  BASELINE_DIR,
  CATALOG_FILE,
  ROUTES_FILE,
  WALLET_DIR,
  checkCatalog,
  isPasskeyUiFile,
  main,
  runEntry,
  splitBaseline,
} from './passkey-visual-catalog.mjs';

const SOURCE = `${WALLET_DIR}/passkey-desk.tsx`;
const SPEC = 'passkey-login.spec.ts';

function input(overrides = {}) {
  return {
    catalog: {
      specs: [SPEC],
      routes: { '/wallet': 'home' },
      states: [
        { id: 'home', source: SOURCE, baseline: `${SPEC}-passkey-home`, description: 'Home' },
        { id: 'never', source: SOURCE, unreachable: 'No visitor gets here.', description: 'Never' },
      ],
    },
    sources: [SOURCE],
    routes: ['/wallet'],
    baselines: [`${SPEC}-passkey-home-chromium-linux.png`, 'other.spec.ts-shot-chromium-linux.png', 'loose-chromium-linux.png'],
    specTexts: { [SPEC]: "toHaveScreenshot('passkey-home.png')" },
    ...overrides,
  };
}

test('a complete catalog has no problem', () => {
  assert.deepEqual(checkCatalog(input()), []);
});

test('recognises the passkey UI files and splits baseline names', () => {
  assert.equal(isPasskeyUiFile('connect-passkey.tsx'), true);
  assert.equal(isPasskeyUiFile('passkey-desk.tsx'), true);
  assert.equal(isPasskeyUiFile('passkey-bitcoin.ts'), false);
  assert.equal(isPasskeyUiFile('connect-mail.tsx'), false);
  assert.deepEqual(splitBaseline('a.spec.ts-b-c'), { spec: 'a.spec.ts', shot: 'b-c.png' });
  assert.equal(splitBaseline('loose'), undefined);
});

test('reports every kind of problem', () => {
  const problems = checkCatalog(
    input({
      catalog: {
        specs: [SPEC],
        routes: { '/wallet': 'gone', '/old': 'home' },
        states: [
          { id: 'home', source: SOURCE, baseline: `${SPEC}-passkey-home`, description: 'Home' },
          { id: 'home', source: 'src/other.tsx', baseline: `${SPEC}-missing`, description: '' },
          { source: SOURCE, description: 'No id, neither baseline nor reason' },
          { id: 'both', source: SOURCE, baseline: `${SPEC}-x`, unreachable: 'reason', description: 'Both' },
          { id: 'foreign', source: SOURCE, baseline: 'other.spec.ts-shot', description: 'Unlisted spec' },
          { id: 'loose', source: SOURCE, baseline: 'loose', description: 'No spec at all' },
        ],
      },
      sources: [SOURCE, `${WALLET_DIR}/passkey-sheet.tsx`],
      routes: ['/wallet', '/wallet/send'],
      baselines: [`${SPEC}-passkey-home-chromium-linux.png`, `${SPEC}-orphan-chromium-linux.png`],
      specTexts: {},
    }),
  );
  assert.deepEqual(problems, [
    `state "home": ${SPEC} takes no screenshot named 'passkey-home.png'`,
    'state "home" is listed twice',
    'state "home" has no description',
    'state "home" names "src/other.tsx", which is no passkey UI file',
    `state "home": ${BASELINE_DIR}/${SPEC}-missing-chromium-linux.png is not committed`,
    `state "home": ${SPEC} takes no screenshot named 'missing.png'`,
    'state "(no id)" needs either a baseline or the reason it is unreachable',
    'state "both" needs either a baseline or the reason it is unreachable',
    'state "foreign": baseline "other.spec.ts-shot" does not start with a spec listed in "specs"',
    'state "loose": baseline "loose" does not start with a spec listed in "specs"',
    `${WALLET_DIR}/passkey-sheet.tsx has no state in ${CATALOG_FILE}`,
    `route /wallet/send has no state in ${CATALOG_FILE}`,
    'route /wallet names the unknown state "gone"',
    `route /old of ${CATALOG_FILE} is no wallet route`,
    `${BASELINE_DIR}/${SPEC}-orphan-chromium-linux.png belongs to no state in ${CATALOG_FILE}`,
  ]);
});

test('an empty catalog reports the missing sources and routes', () => {
  assert.deepEqual(checkCatalog(input({ catalog: {} })), [
    `${SOURCE} has no state in ${CATALOG_FILE}`,
    `route /wallet has no state in ${CATALOG_FILE}`,
  ]);
});

function repository({ withSpec = true, complete = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'passkey-catalog-'));
  fs.mkdirSync(path.join(root, WALLET_DIR), { recursive: true });
  fs.mkdirSync(path.join(root, BASELINE_DIR), { recursive: true });
  fs.mkdirSync(path.join(root, 'e2e/visual'), { recursive: true });
  fs.writeFileSync(path.join(root, SOURCE), '');
  fs.writeFileSync(path.join(root, `${WALLET_DIR}/passkey-bitcoin.ts`), '');
  fs.writeFileSync(path.join(root, ROUTES_FILE), "export const WALLET_ROUTES: string[] = ['/wallet'];\n");
  fs.writeFileSync(path.join(root, BASELINE_DIR, `${SPEC}-passkey-home-chromium-linux.png`), '');
  fs.writeFileSync(path.join(root, BASELINE_DIR, `${SPEC}-passkey-home-chromium-darwin.png`), '');
  if (withSpec) fs.writeFileSync(path.join(root, 'e2e', SPEC), "toHaveScreenshot('passkey-home.png')");
  const catalog = input().catalog;
  if (!complete) catalog.routes = {};
  fs.writeFileSync(path.join(root, CATALOG_FILE), JSON.stringify(catalog));
  return root;
}

test('main passes on a complete repository', async () => {
  const lines = [];
  assert.equal(await main({ root: repository(), log: (line) => lines.push(line), error: assert.fail }), 0);
  assert.deepEqual(lines, ['Every passkey wallet state has its baseline (2 states).']);
});

test('main fails and lists the problems', async () => {
  const lines = [];
  const code = await main({ root: repository({ withSpec: false, complete: false }), log: assert.fail, error: (line) => lines.push(line) });
  assert.equal(code, 1);
  assert.deepEqual(lines, [
    'The passkey wallet catalog is incomplete (2):',
    `  - state "home": ${SPEC} takes no screenshot named 'passkey-home.png'`,
    `  - route /wallet has no state in ${CATALOG_FILE}`,
    'See "Visual regression tests (Playwright)" in CONTRIBUTING.md.',
  ]);
});

test('main reads a catalog without specs', async () => {
  const root = repository();
  fs.writeFileSync(path.join(root, CATALOG_FILE), JSON.stringify({ states: [] }));
  const lines = [];
  assert.equal(await main({ root, log: assert.fail, error: (line) => lines.push(line) }), 1);
  assert.equal(lines[0], 'The passkey wallet catalog is incomplete (2):');
});

test('main defaults to the repository and the console', async () => {
  const code = await main({ log: () => undefined, error: () => undefined });
  assert.ok(code === 0 || code === 1);
});

test('runEntry runs only as the entry point', async () => {
  const processRef = { exitCode: undefined };
  assert.equal(await runEntry(undefined, async () => 0, processRef), null);
  assert.equal(await runEntry('/elsewhere.mjs', async () => 0, processRef), null);
  const self = new URL('./passkey-visual-catalog.mjs', import.meta.url).pathname;
  assert.equal(await runEntry(self, async () => 1, processRef), 1);
  assert.equal(processRef.exitCode, 1);
});
