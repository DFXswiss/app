/**
 * Unit tests of e2e-stack/test-environments.json, e2e-stack/allowed-requests.json and the run mode on a real
 * environment (fixtures/test-environments.ts, fixtures/environment.ts, fixtures/environment-reporter.ts,
 * playwright.environments.config.ts). Each check is proven with a failing example. No stack, no browser and nothing
 * sent to dev, stg or prd: the run mode runs as a child process against a local stand-in with a test-only
 * configuration (fixtures/environment-stand-in.ts); environment-run.spec.ts proves the browser half.
 *
 * Runs in the coverage-gate project, so the light checks run it on every pull request (step `Check route ownership`).
 */

import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { expect, test } from '@playwright/test';
import {
  runStandIn,
  STAND_IN_COMMIT,
  STAND_IN_SECRET,
  standInListOf,
  standInReads,
  startAppStandIn,
  startStandIn,
  type StandIn,
  type StandInRun,
} from './fixtures/environment-stand-in';
import { evmSigner, randomPrivateKey } from './fixtures/evm-signer';
import { PREFLIGHTS } from './fixtures/preflight';
import { newRunId, RUN_ID_ENV, runId, runOutputDir, syncsChain, WALLET_SLOT_MS } from './fixtures/run-wallet';
import {
  claimSignIn,
  expectPdfBlockchains,
  expectPersonalIbans,
  SIGN_IN_MARKER_KEPT_MS,
  SIGN_IN_MARKERS,
  signInMarker,
  signInMessage,
} from './fixtures/test-customer';
import {
  abortOrRejected,
  ALLOWED_LOCAL_MODULES,
  ALLOWED_WRITES,
  allowedEntry,
  answerBegun,
  checkAllowedList,
  checkEnvironmentSpecs,
  checkTestEnvironments,
  checkTestLog,
  CONNECT_ATTEMPT_MS,
  CONNECTIONS_PER_HOST,
  CREDENTIAL_HEADERS,
  credentialRedirect,
  entryLine,
  environmentCheckedSpecs,
  defaultMaximum,
  errorDetail,
  fulfilOrAborted,
  GuardTimeout,
  hasGlobalIpv6,
  IDLE_CONNECTION_MS,
  keepsConnection,
  keptConnectionClosed,
  loadAllowedRequests,
  loadRunTestEnvironments,
  loadTestEnvironments,
  MISSING_ENVIRONMENT,
  MISSING_LINE_PLACES,
  NOTHING_SWITCHED_ON_EXIT_CODE,
  reachableAddresses,
  REAL_ENVIRONMENTS,
  redactText,
  redactUrl,
  refusal,
  removeOldRunOutputs,
  REQUEST_KEYS,
  requestRecord,
  resolveEnvironmentRun,
  RUN_OUTPUT_KEPT_MS,
  selectedSpecs,
  SLOW_MS,
  socketUsedBefore,
  specFilesIn,
  SPECS_DIR,
  STOPPED_TEST_MS,
  unansweredRecord,
  uncheckedRecord,
  withLimit,
  writeNotices,
  WRITING_ENVIRONMENTS,
  type AllowedRequest,
  type SpecPlaces,
} from './fixtures/test-environments';

const FILE_TEXT = (lines: string[]): string => `{\n${lines.join('\n')}\n}\n`;

test.describe("the desk of the run's new wallet (fixtures/run-wallet-desk.ts)", () => {
  test('only a tip height says that wallet-api syncs the chain, only 503 ChainNotSynced that it does not', () => {
    expect(syncsChain(200, '982316')).toBe(true);
    expect(syncsChain(503, '{"statusCode":503,"code":"ChainNotSynced","message":"not synced"}')).toBe(false);
    // Anything else decides neither desk: a failing or changed wallet-api never turns the welcome view off.
    for (const [status, body, named] of [
      [503, '{"code":"PricesNotSynced"}', '503 PricesNotSynced'],
      [503, 'backend-api unavailable', '503, neither'],
      // Only the code itself counts, not the same word elsewhere in a malformed answer.
      [503, '{"message":"ChainNotSynced"}', '503 ChainNotSynced, neither'],
      [503, '{"error":"ChainNotSynced"}', '503 ChainNotSynced, neither'],
      [503, '{"code":["ChainNotSynced"]}', '503 ChainNotSynced, neither'],
      [503, '"ChainNotSynced"', '503, neither'],
      [503, 'null', '503, neither'],
      [500, '{"code":"ChainNotSynced"}', '500 ChainNotSynced'],
      [404, '', '404, neither'],
      [200, '', '200, neither'],
      [200, '<!doctype html>', '200, neither'],
    ] as const) {
      expect(() => syncsChain(status, body), `${status} ${body}`).toThrow(named);
    }
  });

  test('the read of the tip is on the list of dev', () => {
    const url = 'https://dev.api.dfx.swiss/v1/wallet/esplora/Bitcoin/blocks/tip/height';
    expect(allowedEntry(loadAllowedRequests().dev, 'GET', url, true)).toBeDefined();
  });
});

test.describe('test-environments.json', () => {
  test('the versioned file names every spec file once with the four places', () => {
    // The light check is strict: a spec file without its line fails here, named with the line to add, although a run
    // takes it as ci only (loadRunTestEnvironments).
    const entries = loadTestEnvironments();
    expect([...entries.keys()].sort()).toEqual(specFilesIn(SPECS_DIR));
    // Each place selects exactly the files whose line sets it true, whatever the values are today.
    for (const place of ['ci', ...REAL_ENVIRONMENTS] as const) {
      const selected = selectedSpecs(entries, place);
      for (const [spec, places] of entries) expect(selected.includes(spec), `${spec} in ${place}`).toBe(places[place]);
    }
  });

  test('a spec file without a line fails, named with the line to add', () => {
    // As when two pull requests each add a spec file: whichever merges second is told the exact line.
    const text = FILE_TEXT([entryLine('a.spec.ts').replace(/,$/, '')]);
    const { errors } = checkTestEnvironments(text, ['a.spec.ts', 'new-case.spec.ts']);
    expect(errors).toEqual([
      expect.stringContaining(
        'has no line for the spec file e2e-stack/specs/new-case.spec.ts. Add this line to it, in the order of the' +
          ' file names (as the last line, without its comma):\n' +
          '  "new-case.spec.ts": { "ci": true, "dev": false, "stg": false, "prd": false },',
      ),
    ]);
  });

  test('a line without a spec file fails', () => {
    const text = FILE_TEXT([entryLine('a.spec.ts'), entryLine('gone.spec.ts').replace(/,$/, '')]);
    const { errors } = checkTestEnvironments(text, ['a.spec.ts']);
    expect(errors).toEqual([
      expect.stringContaining('has a line for "gone.spec.ts", but e2e-stack/specs/gone.spec.ts does not exist'),
    ]);
  });

  test('a missing key, an unknown key and a value other than true or false fail', () => {
    const text = [
      '{',
      '  "a.spec.ts": { "ci": true, "dev": false, "stg": false },',
      '  "b.spec.ts": { "ci": true, "dev": false, "stg": false, "prd": false, "qa": false },',
      '  "c.spec.ts": { "ci": true, "dev": "yes", "stg": false, "prd": false }',
      '}',
    ].join('\n');
    const { errors, entries } = checkTestEnvironments(text, ['a.spec.ts', 'b.spec.ts', 'c.spec.ts']);
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('"a.spec.ts" has no key "prd"'),
        expect.stringContaining('"b.spec.ts" has the unknown key "qa"'),
        expect.stringContaining('"c.spec.ts" sets "dev" to "yes". It must be true or false.'),
      ]),
    );
    expect(entries.size).toBe(0);
  });

  test('two lines for one file, and an entry on several lines, fail', () => {
    const twice = FILE_TEXT([entryLine('a.spec.ts'), entryLine('a.spec.ts').replace(/,$/, '')]);
    expect(checkTestEnvironments(twice, ['a.spec.ts']).errors).toEqual([
      expect.stringContaining('names "a.spec.ts" 2 times'),
    ]);
    const spread = '{\n  "a.spec.ts": {\n    "ci": true, "dev": false, "stg": false, "prd": false\n  }\n}\n';
    expect(checkTestEnvironments(spread, ['a.spec.ts']).errors.join('\n')).toContain('is not one entry on one line');
  });

  test('a file outside specs/shared/ that is true for dev, stg or prd fails; a shared file may be true', () => {
    const on = (environment: 'dev' | 'stg' | 'prd'): SpecPlaces => ({
      ci: true,
      dev: environment === 'dev',
      stg: environment === 'stg',
      prd: environment === 'prd',
    });
    const text = FILE_TEXT([
      entryLine('ci-only.spec.ts'),
      entryLine('login.spec.ts', on('dev')),
      entryLine('nested/start.spec.ts', on('stg')),
      entryLine('shared/start.spec.ts', { ci: true, dev: true, stg: true, prd: true }).replace(/,$/, ''),
    ]);
    const files = ['ci-only.spec.ts', 'login.spec.ts', 'nested/start.spec.ts', 'shared/start.spec.ts'];
    const { errors, entries } = checkTestEnvironments(text, files);
    expect(errors).toEqual([
      expect.stringContaining(
        '"login.spec.ts" sets dev to true, but only a spec file in e2e-stack/specs/shared/ may run on dev, stg or prd',
      ),
      expect.stringContaining(
        '"nested/start.spec.ts" sets stg to true, but only a spec file in e2e-stack/specs/shared/ may run on dev, stg or prd',
      ),
    ]);
    // The line is still read, so the error is the only effect; prd alone is refused the same way.
    expect(entries.get('login.spec.ts')).toEqual(on('dev'));
    const prd = FILE_TEXT([entryLine('login.spec.ts', on('prd')).replace(/,$/, '')]);
    expect(checkTestEnvironments(prd, ['login.spec.ts']).errors).toEqual([
      expect.stringContaining('"login.spec.ts" sets prd to true, but only a spec file in e2e-stack/specs/shared/'),
    ]);
  });

  test('every file of specs/shared/ is checked for a real environment, also while all its values are false', () => {
    const entries = new Map<string, SpecPlaces>([
      ['shared/off.spec.ts', { ci: true, dev: false, stg: false, prd: false }],
      ['shared/on.spec.ts', { ci: true, dev: false, stg: false, prd: true }],
      ['ci-only.spec.ts', { ci: true, dev: false, stg: false, prd: false }],
    ]);
    expect(environmentCheckedSpecs(entries)).toEqual(['shared/off.spec.ts', 'shared/on.spec.ts']);
    // The versioned file: the shared files are its files of specs/shared/, and each of them passes the check.
    const versioned = loadTestEnvironments();
    const shared = environmentCheckedSpecs(versioned);
    expect(shared).toEqual(specFilesIn(SPECS_DIR).filter((spec) => spec.startsWith('shared/')));
    expect(shared.length).toBeGreaterThan(0);
    expect(checkEnvironmentSpecs(shared)).toEqual([]);
  });

  test('lines out of the order of the file names fail', () => {
    const text = FILE_TEXT([entryLine('b.spec.ts'), entryLine('a.spec.ts').replace(/,$/, '')]);
    expect(checkTestEnvironments(text, ['a.spec.ts', 'b.spec.ts']).errors).toEqual([
      expect.stringContaining(
        'line 3 ("a.spec.ts") comes after "b.spec.ts": keep the lines in the order of the file names',
      ),
    ]);
  });
});

test.describe('a spec file without its line in test-environments.json', () => {
  let root: string;
  let specsDir: string;

  /** A test-environments.json with these lines over a specs directory with exactly `files`. */
  const harness = (lines: string[], files: string[]): string => {
    fs.rmSync(specsDir, { recursive: true, force: true });
    fs.mkdirSync(specsDir, { recursive: true });
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(specsDir, file)), { recursive: true });
      fs.writeFileSync(path.join(specsDir, file), '');
    }
    const file = path.join(root, 'test-environments.json');
    fs.writeFileSync(file, FILE_TEXT(lines));
    return file;
  };
  const NEW_LINE = '  "new-case.spec.ts": { "ci": true, "dev": false, "stg": false, "prd": false },';

  test.beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-environments-'));
    specsDir = path.join(root, 'specs');
  });
  test.afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  test('the ci run takes it, with a notice naming it and the line to add', () => {
    const file = harness([entryLine('a.spec.ts').replace(/,$/, '')], ['a.spec.ts', 'new-case.spec.ts']);
    const { entries, notices } = loadRunTestEnvironments(file, specsDir);
    expect(entries.get('new-case.spec.ts')).toEqual(MISSING_LINE_PLACES);
    expect(selectedSpecs(entries, 'ci')).toEqual(['a.spec.ts', 'new-case.spec.ts']);
    const written: string[] = [];
    writeNotices(notices, (text) => written.push(text));
    expect(written).toEqual([
      'Notice: e2e-stack/test-environments.json has no line for the spec file e2e-stack/specs/new-case.spec.ts. This' +
        ' run takes it as ci only (dev, stg and prd off). The light check fails until this line is added, in the order' +
        ` of the file names:\n${NEW_LINE}\n`,
    ]);
  });

  test('a run on dev, stg or prd leaves it off, with the same notice', () => {
    // Only a file of specs/shared/ may be switched on (checkTestEnvironments).
    const file = harness(
      ['  "shared/a.spec.ts": { "ci": true, "dev": true, "stg": true, "prd": true }'],
      ['shared/a.spec.ts', 'new-case.spec.ts'],
    );
    const { entries, notices } = loadRunTestEnvironments(file, specsDir);
    for (const environment of REAL_ENVIRONMENTS) {
      expect(selectedSpecs(entries, environment)).toEqual(['shared/a.spec.ts']);
    }
    expect(notices).toEqual([
      expect.stringContaining('e2e-stack/specs/new-case.spec.ts. This run takes it as ci only'),
    ]);
  });

  test('the light check fails on it, naming the file and the line to add', () => {
    const file = harness([entryLine('a.spec.ts').replace(/,$/, '')], ['a.spec.ts', 'new-case.spec.ts']);
    expect(() => loadTestEnvironments(file, specsDir)).toThrow(
      'has no line for the spec file e2e-stack/specs/new-case.spec.ts. Add this line to it, in the order of the file' +
        ` names (as the last line, without its comma):\n${NEW_LINE}`,
    );
  });

  test('every other error still stops a run', () => {
    const files = ['a.spec.ts', 'b.spec.ts'];
    const cases: Array<[string[], string]> = [
      [
        [entryLine('a.spec.ts'), entryLine('b.spec.ts'), entryLine('gone.spec.ts').replace(/,$/, '')],
        'gone.spec.ts", but',
      ],
      [
        [entryLine('b.spec.ts'), entryLine('a.spec.ts').replace(/,$/, '')],
        'keep the lines in the order of the file names',
      ],
      [[entryLine('a.spec.ts'), '  "b.spec.ts": { "ci": true, "dev": false, "stg": false }'], 'has no key "prd"'],
      [
        [
          entryLine('a.spec.ts'),
          '  "b.spec.ts": { "ci": true, "dev": false, "stg": false, "prd": false, "qa": false }',
        ],
        'the unknown key "qa"',
      ],
      [
        [entryLine('a.spec.ts'), '  "b.spec.ts": { "ci": true, "dev": "yes", "stg": false, "prd": false }'],
        'must be true or false',
      ],
      [
        [entryLine('a.spec.ts'), entryLine('a.spec.ts'), entryLine('b.spec.ts').replace(/,$/, '')],
        'names "a.spec.ts" 2 times',
      ],
      [
        [entryLine('a.spec.ts'), '  "b.spec.ts": {', '"ci": true, "dev": false, "stg": false, "prd": false }'],
        'is not one entry on one line',
      ],
    ];
    for (const [lines, error] of cases) {
      expect(() => loadRunTestEnvironments(harness(lines, files), specsDir), error).toThrow(error);
    }
  });
});

test.describe('spec files of a real environment', () => {
  let root: string;

  test.beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'environment-imports-'));
    const write = (file: string, text: string): void => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    };
    write('specs/fixtures/environment.ts', "export { test, expect } from '@playwright/test';\n");
    write('specs/fixtures/db.ts', "import { Client } from 'pg';\nexport const db = Client;\n");
    write('specs/fixtures/factories.ts', 'export const createUser = () => 1;\n');
    write('specs/helper.ts', "import { db } from './fixtures/db';\nexport const helper = db;\n");
    write('specs/deep.ts', "export * from './helper';\n");
    // A module on the list that imports one that is not: the check follows the chain through the list.
    write('specs/fixtures/routes.ts', "export { db as normPath } from './db';\n");
    write('specs/fixtures/regtest.ts', 'export const payTo = () => 1;\nexport const mineBlocks = () => 1;\n');
    write('specs/fixtures/api-client.ts', 'export const apiPost = () => 1;\n');
    write('specs/fixtures/new-helper.ts', 'export const newHelper = () => 1;\n');
    const fixtureSpec = (name: string, value: string): string =>
      `import { test } from './fixtures/environment';\nimport { ${value} } from './fixtures/${name}';\ntest('x', async () => ${value}());\n`;
    write('specs/regtest.spec.ts', fixtureSpec('regtest', 'payTo'));
    write('specs/api-client.spec.ts', fixtureSpec('api-client', 'apiPost'));
    write('specs/new-helper.spec.ts', fixtureSpec('new-helper', 'newHelper'));
    write(
      'specs/via-list.spec.ts',
      "import { test } from './fixtures/environment';\nimport { normPath } from './fixtures/routes';\ntest('x', async () => normPath);\n",
    );
    write('specs/clean.spec.ts', "import { test } from './fixtures/environment';\ntest('x', async () => {});\n");
    write(
      'specs/db.spec.ts',
      "import { test } from './fixtures/environment';\nimport { helper } from './deep';\ntest('x', async () => helper);\n",
    );
    write(
      'specs/factory.spec.ts',
      "import { test } from './fixtures/environment';\nimport { createUser } from './fixtures/factories';\ntest('x', async () => createUser());\n",
    );
    write(
      'specs/pg.spec.ts',
      "import { test } from './fixtures/environment';\nimport * as pg from 'pg';\ntest('x', async () => pg);\n",
    );
    write(
      'specs/unroute.spec.ts',
      "import { test } from './fixtures/environment';\ntest('x', async ({ page }) => { await page.unroute('**'); });\n",
    );
    write(
      'specs/worker.spec.ts',
      "import { test } from './fixtures/environment';\ntest.use({ serviceWorkers: 'allow' });\n",
    );
    write('specs/plain.spec.ts', "import { test } from '@playwright/test';\ntest('x', async () => {});\n");
    write(
      'specs/type-only.spec.ts',
      "import { test } from './fixtures/environment';\nimport type { helper } from './helper';\ntest('x', async () => undefined as unknown as typeof helper);\n",
    );
    // The ways around the guard the static check refuses (fixtures/node-guard.cjs stops them at run time as well).
    const guarded = (body: string): string => `import { test } from './fixtures/environment';\n${body}\n`;
    write('specs/builtin.spec.ts', guarded("const https = process.getBuiltinModule('node:https');"));
    write(
      'specs/binding.spec.ts',
      guarded("(process as unknown as { binding(n: string): unknown }).binding('tcp_wrap');"),
    );
    write('specs/bracket.spec.ts', guarded("test('x', async ({ browser }) => { await browser['newContext'](); });"));
    write(
      'specs/computed.spec.ts',
      guarded(
        "const name = 'new' + 'Context';\ntest('x', async ({ browser }) => { await (browser as any)[name](); });",
      ),
    );
    write('specs/destructure.spec.ts', guarded("test('x', async ({ page }) => { const { route } = page; });"));
    write('specs/evaluate.spec.ts', guarded("eval('1');\nconst run = new Function('return 1');"));
    write('specs/global.spec.ts', guarded('const keep = globalThis.fetch;'));
    write('specs/stack.spec.ts', guarded("Error.prepareStackTrace = () => 'forged';"));
    write('specs/require.spec.ts', guarded("const load = require;\nload('ht' + 'tp');"));
    write('specs/dynamic.spec.ts', guarded("const name = 'http';\ntest('x', async () => { await import(name); });"));
    write(
      'specs/packages.spec.ts',
      guarded(
        "import { chromium } from 'playwright-core';\nimport WebSocket from 'ws';\nexport { chromium, WebSocket };",
      ),
    );
    // A function's constructor (Function) without the names: a computed key, used or taken out, called or not.
    write('specs/constructor-key.spec.ts', guarded("const F = (() => 1)['constr' + 'uctor'];"));
    write('specs/constructor-take.spec.ts', guarded("const { ['constr' + 'uctor']: F } = () => 1;"));
    write('specs/constructor-name.spec.ts', guarded('const F = (() => 1).constructor;\nconst P = Object.prototype;'));
    write('specs/constructor-literal.spec.ts', guarded("const { 'constructor': F } = () => 1;"));
    // Packages that write files or load code.
    write(
      'specs/writes.spec.ts',
      guarded(
        "import * as fs from 'fs';\nimport * as vm from 'node:vm';\nimport { createRequire } from 'module';\nimport * as ts from 'typescript';\nexport { fs, vm, createRequire, ts };",
      ),
    );
    write(
      'specs/route-log.spec.ts',
      "import { test } from './fixtures/environment';\nimport { recordVisitedRoute } from './fixtures/routes';\ntest('x', async () => recordVisitedRoute('/x', 'y'));\n",
    );
    // Playwright's internals and the reflection that would find them.
    write(
      'specs/internals.spec.ts',
      guarded(
        [
          "test('x', async ({ request }) => {",
          "  await (request as any)._innerFetch({ url: 'http://127.0.0.1/', method: 'POST' });",
          '  const channel = (request as any)._channel;',
          "  const bracket = (request as any)['_innerFetch'];",
          '  const { _connection } = request as any;',
          "  const has = '_channel' in request;",
          "  const described = Object.getOwnPropertyDescriptor(request, 'get');",
          '  const names = Object.getOwnPropertyNames(request);',
          '});',
          "test('y', async ({ _contextFactory }: any) => _contextFactory);",
        ].join('\n'),
      ),
    );
    write('specs/clean-early.ts', 'export const early = 1;\n');
    write(
      'specs/order.spec.ts',
      "import { early } from './clean-early';\nimport { test } from './fixtures/environment';\ntest('x', async () => early);\n",
    );
  });

  test.afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  const check = (spec: string): string[] => checkEnvironmentSpecs([spec], path.join(root, 'specs'), root);

  test('a spec without database, factories or seeding passes', () => {
    expect(check('clean.spec.ts')).toEqual([]);
    // A type-only import runs nothing.
    expect(check('type-only.spec.ts')).toEqual([]);
  });

  test('a local module outside the list fails with the chain, also an unknown one and one behind a listed module', () => {
    const outside = (name: string, kind: string): string =>
      `${name} is ${kind} (ALLOWED_LOCAL_MODULES in specs/fixtures/test-environments.ts: ${ALLOWED_LOCAL_MODULES.join(', ')}). ` +
      'Keep the spec ci only, or move what it needs into a module that only reads and add that module to the list in a reviewed change.';
    const unknown = 'a local module outside the list a spec of dev, stg or prd may import';
    const seeding = 'a database, test-data or seeding module, which writes to a system or plants state';
    // An unknown module, here a helper that would lead on to the database helpers.
    expect(check('db.spec.ts')).toEqual([
      `db.spec.ts may run on a real environment (specs/shared/ or switched on), but specs/db.spec.ts -> specs/deep.ts: ${outside('specs/deep.ts', unknown)}`,
    ]);
    expect(check('new-helper.spec.ts')).toEqual([
      `new-helper.spec.ts may run on a real environment (specs/shared/ or switched on), but specs/new-helper.spec.ts -> specs/fixtures/new-helper.ts: ${outside('specs/fixtures/new-helper.ts', unknown)}`,
    ]);
    // Chain funding and mining, and the writing API client.
    expect(check('regtest.spec.ts')).toEqual([
      `regtest.spec.ts may run on a real environment (specs/shared/ or switched on), but specs/regtest.spec.ts -> specs/fixtures/regtest.ts: ${outside('specs/fixtures/regtest.ts', seeding)}`,
    ]);
    expect(check('api-client.spec.ts')).toEqual([
      `api-client.spec.ts may run on a real environment (specs/shared/ or switched on), but specs/api-client.spec.ts -> specs/fixtures/api-client.ts: ${outside('specs/fixtures/api-client.ts', seeding)}`,
    ]);
    // A listed module is followed: what it imports must be on the list as well.
    expect(check('via-list.spec.ts')).toEqual([
      `via-list.spec.ts may run on a real environment (specs/shared/ or switched on), but specs/via-list.spec.ts -> specs/fixtures/routes.ts -> specs/fixtures/db.ts: ${outside('specs/fixtures/db.ts', seeding)}`,
    ]);
  });

  test('an import of the test-data factories or of pg fails', () => {
    expect(check('factory.spec.ts').join('\n')).toContain(
      'specs/fixtures/factories.ts: specs/fixtures/factories.ts is a database, test-data or seeding module',
    );
    expect(check('pg.spec.ts').join('\n')).toContain('imports pg');
  });

  test('a spec that would switch the guard off, or does not use it, fails', () => {
    expect(check('unroute.spec.ts').join('\n')).toContain('calls .unroute()');
    expect(check('worker.spec.ts').join('\n')).toContain('uses serviceWorkers');
    const plain = check('plain.spec.ts').join('\n');
    expect(plain).toContain('does not take test from ./fixtures/environment');
    expect(plain).toContain('imports test from @playwright/test');
  });

  test('a way around the guard the code names fails: no import, brackets, computed calls, eval, global object, stack', () => {
    const found = (spec: string): string => check(spec).join('\n');
    expect(found('builtin.spec.ts')).toContain('uses getBuiltinModule');
    expect(found('binding.spec.ts')).toContain('uses binding');
    expect(found('bracket.spec.ts')).toContain("uses ['newContext']");
    expect(found('computed.spec.ts')).toContain('uses a computed member');
    expect(found('destructure.spec.ts')).toContain('takes route out of an object');
    const evaluate = found('evaluate.spec.ts');
    expect(evaluate).toContain('uses eval');
    expect(evaluate).toContain('uses Function');
    expect(found('global.spec.ts')).toContain('uses globalThis');
    expect(found('stack.spec.ts')).toContain('uses prepareStackTrace');
    expect(found('require.spec.ts')).toContain('uses require as a value');
    expect(found('dynamic.spec.ts')).toContain('imports a computed module name');
    const packages = found('packages.spec.ts');
    expect(packages).toContain('imports playwright-core, a package outside the list');
    expect(packages).toContain('imports ws, a package outside the list');
    expect(found('order.spec.ts')).toContain(
      'its first import is ./clean-early, not ./fixtures/environment (the guard loads first)',
    );
  });

  test("a function's constructor, a package that writes or loads code, and a listed module's writing export fail", () => {
    const found = (spec: string): string => check(spec).join('\n');
    // (() => 1)['constr' + 'uctor'] yields Function: refused although it is not called.
    expect(found('constructor-key.spec.ts')).toContain(
      'uses a computed member, which this check cannot follow (line 2)',
    );
    expect(found('constructor-take.spec.ts')).toContain('takes a computed member out of an object (line 2)');
    const named = found('constructor-name.spec.ts');
    expect(named).toContain('uses constructor (line 2)');
    expect(named).toContain('uses prototype (line 3)');
    expect(found('constructor-literal.spec.ts')).toContain("takes 'constructor' out of an object (line 2)");
    const writes = found('writes.spec.ts');
    for (const name of ['fs', 'node:vm', 'module', 'typescript']) {
      expect(writes).toContain(`imports ${name}, a package outside the list a spec of dev, stg or prd may use`);
    }
    expect(found('route-log.spec.ts')).toContain(
      'imports recordVisitedRoute from specs/fixtures/routes.ts, which may write; a spec of dev, stg or prd may take only normPath',
    );
  });

  test("Playwright's internals fail in any form: _innerFetch, _channel, brackets, taken out, in, reflection", () => {
    const found = check('internals.spec.ts').join('\n');
    for (const expected of [
      'uses _innerFetch, a name starting with _ (line 3)',
      'uses _channel, a name starting with _ (line 4)',
      "uses '_innerFetch', a name starting with _ (line 5)",
      'uses _connection, a name starting with _ (line 6)',
      "uses '_channel', a name starting with _ (line 7)",
      'uses getOwnPropertyDescriptor (line 8)',
      'uses getOwnPropertyNames (line 9)',
      'uses _contextFactory, a name starting with _ (line 11)',
    ]) {
      expect(found).toContain(expected);
    }
  });

  test('the Node guard trusts only the Playwright files it found at its start, by real path and stamp', async () => {
    // A copy of node-guard.cjs next to a stand-in of Playwright's lib directories, in a Node process of its own.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'node-guard-'));
    let hits = 0;
    const server = net.createServer((socket) => {
      hits += 1;
      socket.destroy();
    });
    try {
      const put = (file: string, text: string): void => {
        fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        fs.writeFileSync(path.join(dir, file), text);
      };
      fs.mkdirSync(path.join(dir, 'guard'));
      fs.copyFileSync(path.join(SPECS_DIR, 'fixtures', 'node-guard.cjs'), path.join(dir, 'guard', 'node-guard.cjs'));
      const opener =
        "module.exports = (port) => new Promise((resolve) => { try { const s = require('net').connect(port, '127.0.0.1', () => { s.destroy(); resolve('sent'); }); s.on('error', () => resolve('error')); } catch (error) { resolve(String(error.message).startsWith('Blocked') ? 'refused' : 'error'); } });\n";
      put('node_modules/playwright-core/package.json', '{"name":"playwright-core"}');
      put('node_modules/playwright-core/lib/known.js', opener);
      put('node_modules/playwright/package.json', '{"name":"playwright"}');
      put('node_modules/playwright/lib/runner.js', opener);
      put(
        'probe.js',
        [
          "require('./guard/node-guard.cjs');",
          "const fs = require('fs');",
          "const path = require('path');",
          "const lib = path.join(__dirname, 'node_modules', 'playwright-core', 'lib');",
          'const port = Number(process.argv[2]);',
          '(async () => {',
          '  const result = {};',
          "  result.known = await require(path.join(lib, 'known.js'))(port);",
          // A file written into playwright-core/lib after the guard started: not loaded.
          "  fs.writeFileSync(path.join(lib, 'added.js'), fs.readFileSync(path.join(lib, 'known.js')));",
          "  try { await require(path.join(lib, 'added.js'))(port); result.added = 'loaded'; } catch (error) { result.added = String(error.message).startsWith('Blocked loading') ? 'not loaded' : String(error.message); }",
          // A file of the snapshot changed after the start: its code, loaded before, no longer counts as Playwright's.
          "  fs.appendFileSync(path.join(lib, 'known.js'), '// changed\\n');",
          "  result.changed = await require(path.join(lib, 'known.js'))(port);",
          // A link below lib to a file outside is no file of Playwright's own.
          "  fs.writeFileSync(path.join(__dirname, 'outside.js'), fs.readFileSync(path.join(__dirname, 'node_modules', 'playwright', 'lib', 'runner.js')));",
          "  fs.symlinkSync(path.join(__dirname, 'outside.js'), path.join(lib, 'linked.js'));",
          "  try { result.linked = await require(path.join(lib, 'linked.js'))(port); } catch (error) { result.linked = 'error ' + error.message; }",
          '  process.stdout.write(JSON.stringify(result));',
          '})();',
        ].join('\n'),
      );
      const port = await new Promise<number>((resolve) =>
        server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port)),
      );
      const output = await new Promise<string>((resolve, reject) =>
        execFile(process.execPath, [path.join(dir, 'probe.js'), String(port)], { env: {} }, (error, stdout, stderr) =>
          error ? reject(new Error(`${error.message}\n${stderr}`)) : resolve(stdout),
        ),
      );
      expect(JSON.parse(output)).toEqual({ known: 'sent', added: 'not loaded', changed: 'refused', linked: 'refused' });
      // Only the connection of the unchanged file of the snapshot reached the server.
      expect(hits).toBe(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the real modules on the list pass, and the real regtest.ts and api-client.ts are refused', () => {
    // A copy of the harness's own files at their paths, so the check reads exactly what a spec would import.
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'environment-modules-'));
    try {
      const real = path.join(SPECS_DIR, '..');
      // routes.ts imports the claim types of the route registry as types only: present, not followed.
      const extra = ['specs/registry/types.ts', 'specs/fixtures/regtest.ts', 'specs/fixtures/api-client.ts'];
      for (const file of [...ALLOWED_LOCAL_MODULES, ...extra]) {
        fs.mkdirSync(path.dirname(path.join(copy, file)), { recursive: true });
        fs.copyFileSync(path.join(real, file), path.join(copy, file));
      }
      // Every module of the list; from routes.ts, which also writes, only a read-only export, and from environment.ts
      // not all of it, because the claimed write is no spec's to send.
      const listed = ALLOWED_LOCAL_MODULES.map((file, index) => {
        const named = new Map([
          ['specs/fixtures/routes.ts', '{ normPath }'],
          ['specs/fixtures/environment.ts', '{ runEnvironment }'],
        ]);
        const what = named.get(file) ?? `* as m${index}`;
        return `import ${what} from './${path.posix.relative('specs', file).replace(/\.ts$/, '')}';`;
      });
      fs.writeFileSync(
        path.join(copy, 'specs/listed.spec.ts'),
        `import { test } from './fixtures/environment';\n${listed.join('\n')}\ntest('x', async () => undefined);\n`,
      );
      for (const name of ['regtest', 'api-client']) {
        fs.writeFileSync(
          path.join(copy, `specs/${name}.spec.ts`),
          `import { test } from './fixtures/environment';\nimport * as fixture from './fixtures/${name}';\ntest('x', async () => fixture);\n`,
        );
      }
      const check = (spec: string): string[] => checkEnvironmentSpecs([spec], path.join(copy, 'specs'), copy);
      expect(check('listed.spec.ts')).toEqual([]);
      for (const [name, what] of [
        ['sendClaimedWrite', '{ sendClaimedWrite, test }'],
        ['*', '* as guard'],
      ]) {
        fs.writeFileSync(
          path.join(copy, 'specs/claims.spec.ts'),
          `import { test } from './fixtures/environment';\nimport ${what} from './fixtures/environment';\n`,
        );
        expect(check('claims.spec.ts').join('\n')).toContain(
          `imports ${name} from specs/fixtures/environment.ts; sendClaimedWrite is for specs/fixtures/test-customer.ts only`,
        );
      }
      for (const name of ['regtest', 'api-client']) {
        expect(check(`${name}.spec.ts`).join('\n')).toContain(
          `specs/${name}.spec.ts -> specs/fixtures/${name}.ts: specs/fixtures/${name}.ts is a database, test-data or seeding module`,
        );
      }
    } finally {
      fs.rmSync(copy, { recursive: true, force: true });
    }
  });

  test('a file of specs/shared/ that writes or plants state is refused while all its values are false', () => {
    // The same file at the top level, with everything but ci false, is not checked: it is a ci-only file.
    const write = (file: string, text: string): void => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    };
    const seeding =
      "import { test } from '../fixtures/environment';\nimport { createUser } from '../fixtures/factories';\ntest('x', async () => createUser());\n";
    write('specs/shared/seeds.spec.ts', seeding);
    write(
      'specs/shared/reads.spec.ts',
      "import { test } from '../fixtures/environment';\ntest('x', async () => {});\n",
    );
    const entries = new Map<string, SpecPlaces>([
      ['factory.spec.ts', { ci: true, dev: false, stg: false, prd: false }],
      ['shared/reads.spec.ts', { ci: true, dev: false, stg: false, prd: false }],
      ['shared/seeds.spec.ts', { ci: true, dev: false, stg: false, prd: false }],
    ]);
    const errors = checkEnvironmentSpecs(environmentCheckedSpecs(entries), path.join(root, 'specs'), root);
    expect(errors).toEqual([
      expect.stringContaining(
        'shared/seeds.spec.ts may run on a real environment (specs/shared/ or switched on), but specs/shared/seeds.spec.ts -> specs/fixtures/factories.ts: specs/fixtures/factories.ts is a database, test-data or seeding module',
      ),
    ]);

    // A shared file names the guard as it imports it from specs/shared/.
    write(
      'specs/shared/late.spec.ts',
      "import { expect } from '@playwright/test';\nimport { test } from '../fixtures/environment';\ntest('x', async () => expect(1).toBe(1));\n",
    );
    write('specs/shared/plain.spec.ts', "import { test } from '@playwright/test';\ntest('x', async () => {});\n");
    const late = checkEnvironmentSpecs(['shared/late.spec.ts', 'shared/plain.spec.ts'], path.join(root, 'specs'), root);
    expect(late).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'shared/late.spec.ts: its first import is @playwright/test, not ../fixtures/environment (the guard loads first)',
        ),
        expect.stringContaining(
          'shared/plain.spec.ts: does not take test from ../fixtures/environment (the request guard)',
        ),
      ]),
    );
  });

  test('the spec files of specs/shared/ and price-quote.spec.ts may be switched on for a real environment', () => {
    expect(
      checkEnvironmentSpecs(['shared/app-start.spec.ts', 'shared/front-api-version.spec.ts', 'price-quote.spec.ts']),
    ).toEqual([]);
    // auth.spec.ts, where the app start case came from, may not: it seeds and reads the database.
    expect(checkEnvironmentSpecs(['auth.spec.ts']).join('\n')).toContain('database, test-data or seeding module');
  });
});

test.describe('allowed-requests.json', () => {
  test('the versioned lists load and allow only what they name', () => {
    const lists = loadAllowedRequests();
    expect(Object.keys(lists).sort()).toEqual([...REAL_ENVIRONMENTS].sort());
    // Whatever the lists name today: reads only on stg; on prd besides them the one write of ALLOWED_WRITES; on dev and
    // prd a write only as an entry that says so and names the owner's decision. Each entry allows what it names, over
    // HTTPS, and no write it does not name.
    expect(WRITING_ENVIRONMENTS).toEqual(['dev']);
    expect(ALLOWED_WRITES).toEqual({ prd: ['POST api.dfx.swiss/v1/auth/signIn'] });
    for (const environment of REAL_ENVIRONMENTS) {
      for (const entry of lists[environment]) {
        const at = `${environment} ${entry.method} ${entry.host}${entry.path}`;
        const read = ['GET', 'HEAD', 'OPTIONS'].includes(entry.method);
        if (environment === 'stg') expect(read, at).toBe(true);
        else if (environment === 'prd' && !read) {
          expect(entry.why, at).toContain('a write (owner decision of 2026-12-31, prd: this one write only)');
        } else if (!read) {
          expect(entry.why, at).toMatch(
            /a write \((owner decision of 2026-12-(27|29)|owner order of 2026-12-28), dev only\)/,
          );
        }
        const named = `${entry.host}${entry.path.endsWith('/*') ? entry.path.slice(0, -1) + 'x' : entry.path}`;
        expect(allowedEntry(lists[environment], entry.method, `https://${named}?q=1`, true)).toBeDefined();
        const postNamed = lists[environment].some(
          (other) => other.method === 'POST' && other.host === entry.host && other.path === entry.path,
        );
        if (!postNamed) expect(allowedEntry(lists[environment], 'POST', `https://${named}`, true)).toBeUndefined();
        expect(allowedEntry(lists[environment], entry.method, `http://${named}`, true)).toBeUndefined();
      }
    }
    // How an entry matches, on a list of this test: an exact path, a path below /*, nothing else.
    const list = [
      { method: 'GET', host: 'app.example', path: '/*', why: 'the app' },
      { method: 'GET', host: 'api.example', path: '/v1/fiat', why: 'the currencies' },
    ];
    expect(allowedEntry(list, 'GET', 'https://app.example/static/js/main.js', true)).toBeDefined();
    expect(allowedEntry(list, 'GET', 'https://api.example/v1/fiat?x=1', true)).toBeDefined();
    // Blocked: another method, another path, another host, plain HTTP.
    expect(allowedEntry(list, 'POST', 'https://api.example/v1/fiat', true)).toBeUndefined();
    expect(allowedEntry(list, 'GET', 'https://api.example/v1/user', true)).toBeUndefined();
    expect(allowedEntry(list, 'GET', 'https://dev.api.example/v1/fiat', true)).toBeUndefined();
    expect(allowedEntry(list, 'GET', 'http://app.example/', true)).toBeUndefined();
  });

  test('a wrong entry fails and is named', () => {
    const { errors } = checkAllowedList(
      [
        { method: 'GET', host: 'api.dfx.swiss', path: '/v1/fiat' },
        { method: 'FETCH', host: 'api.dfx.swiss', path: '/v1/*/x', why: 'x' },
      ],
      'prd',
    );
    expect(errors).toEqual([
      expect.stringContaining('prd[0] must have exactly the keys method, host, path and why'),
      expect.stringContaining('prd[0].why must say what the request reads'),
      expect.stringContaining('prd[1].method must be one of'),
      expect.stringContaining('prd[1].path must start with /'),
    ]);
  });

  test('the lists of stg and prd allow reads only, but for the one write of prd', () => {
    const quote = { method: 'PUT', host: 'api.dfx.swiss', path: '/v1/buy/quote', why: 'the price quote' };
    expect(checkAllowedList([quote], 'stg', true).errors).toEqual([
      'stg[0] allows PUT /v1/buy/quote: this list allows reads only (GET, HEAD, OPTIONS). A request that may write' +
        " or trigger anything needs the owner's decision first.",
    ]);
    expect(checkAllowedList([quote], 'prd', true, ALLOWED_WRITES.prd).errors).toEqual([
      'prd[0] allows PUT /v1/buy/quote: this list allows reads only (GET, HEAD, OPTIONS), and of the writes only' +
        ' POST api.dfx.swiss/v1/auth/signIn. A request that may write' +
        " or trigger anything needs the owner's decision first.",
    ]);
    // A test-only stand-in list may name it.
    expect(checkAllowedList([quote], 'allowedRequests').errors).toEqual([]);
    // The versioned file: stg and prd refuse this write, dev may name one (WRITING_ENVIRONMENTS).
    const reads = { method: 'GET', host: 'api.dfx.swiss', path: '/v1/fiat', why: 'the currencies' };
    const file = (lists: Record<string, unknown[]>): string => {
      const target = path.join(os.tmpdir(), `allowed-requests-${process.pid}-${Object.keys(lists).join('')}.json`);
      fs.writeFileSync(target, JSON.stringify(lists));
      return target;
    };
    expect(() => loadAllowedRequests(file({ dev: [reads], stg: [quote], prd: [reads] }))).toThrow(
      /stg\[0\] allows PUT \/v1\/buy\/quote: this list allows reads only/,
    );
    expect(() => loadAllowedRequests(file({ dev: [reads], stg: [reads], prd: [quote] }))).toThrow(
      /prd\[0\] allows PUT \/v1\/buy\/quote: this list allows reads only/,
    );
    const three = file({ dev: [quote], stg: [reads], prd: [reads] });
    expect(loadAllowedRequests(three).dev).toEqual([quote]);
    // The one write of prd (ALLOWED_WRITES) loads there, exactly as it is named: not on stg, and on prd with no other
    // method, host or path, nor below a wildcard.
    const signIn = { method: 'POST', host: 'api.dfx.swiss', path: '/v1/auth/signIn', why: 'the test customer' };
    expect(loadAllowedRequests(file({ dev: [reads], stg: [reads], prd: [signIn] })).prd).toEqual([signIn]);
    expect(() => loadAllowedRequests(file({ dev: [reads], stg: [signIn], prd: [reads] }))).toThrow(
      /stg\[0\] allows POST \/v1\/auth\/signIn: this list allows reads only/,
    );
    for (const other of [
      { ...signIn, method: 'PUT' },
      { ...signIn, host: 'stg.api.dfx.swiss' },
      { ...signIn, path: '/v1/auth' },
      { ...signIn, path: '/v1/auth/signUp' },
      { ...signIn, path: '/v1/auth/signIn/*' },
      { ...signIn, path: '/v1/auth/*' },
    ]) {
      expect(
        () => loadAllowedRequests(file({ dev: [reads], stg: [reads], prd: [signIn, other] })),
        `${other.method} ${other.host}${other.path}`,
      ).toThrow(/prd\[1\] allows (PUT|POST) \S+: this list allows reads only/);
    }
    fs.rmSync(three, { force: true });
  });

  test('the OPTIONS requests of the lists are the preflights of the preflight test, and nothing else', () => {
    const lists = loadAllowedRequests();
    const preflights = (environment: 'dev' | 'stg' | 'prd') =>
      lists[environment].filter((entry) => entry.method === 'OPTIONS').map((entry) => `${entry.host}${entry.path}`);
    // OPTIONS counts as a read (REAL_ENVIRONMENT_METHODS), so no rule of the lists stops a new entry: this list does.
    const paths = PREFLIGHTS.map((check) => check.path);
    expect(paths).toEqual(['/v1/language', '/v1/country', '/v1/fiat', '/v1/asset', '/v1/setting/infoBanner']);
    expect(preflights('dev')).toEqual(paths.map((pathname) => `dev.api.dfx.swiss${pathname}`));
    expect(preflights('prd')).toEqual(paths.map((pathname) => `api.dfx.swiss${pathname}`));
    expect(preflights('stg')).toEqual([]);
    for (const environment of ['dev', 'prd'] as const) {
      for (const entry of lists[environment].filter((listed) => listed.method === 'OPTIONS')) {
        expect(entry.why, `${environment} ${entry.path}`).toContain('the CORS preflight a browser sends');
      }
    }

    // On prd, which sends reads only, the preflight leaves at its exact path; every other OPTIONS stays blocked.
    const prd = resolveEnvironmentRun({ E2E_RUN_ENVIRONMENT: 'prd' });
    const refused = (pathname: string) => refusal(prd, 'OPTIONS', `https://api.dfx.swiss${pathname}`);
    expect(refused('/v1/country')).toBeUndefined();
    expect(refused('/v1/asset?includePrivate=true')).toBeUndefined();
    for (const pathname of ['/v1/country/x', '/v2/user', '/v1/auth/signIn', '/v1/buy/quote']) {
      expect(refused(pathname)?.reason, pathname).toContain('not in the allowed requests');
    }
  });

  test('the one write of prd is the sign-in of the test customer, and every other write stays blocked', () => {
    const lists = loadAllowedRequests();
    const writes = (environment: 'stg' | 'prd') =>
      lists[environment]
        .filter((entry) => !['GET', 'HEAD', 'OPTIONS'].includes(entry.method))
        .map((entry) => `${entry.method} ${entry.host}${entry.path}`);
    // The whole exception: a new write is a decision of the owner and a change of this list.
    expect(writes('prd')).toEqual(['POST api.dfx.swiss/v1/auth/signIn']);
    expect(writes('stg')).toEqual([]);

    const sent = (method: string, pathname: string) =>
      allowedEntry(lists.prd, method, `https://api.dfx.swiss${pathname}`, true);
    expect(sent('POST', '/v1/auth/signIn')).toBeDefined();
    // What the signed-in pages of shared/test-customer.spec.ts read passes, at its exact path.
    for (const pathname of [
      '/v2/user',
      '/v1/transaction/detail',
      '/v1/transaction/unassigned',
      '/v2/kyc',
      '/v1/mailPreference',
    ]) {
      expect(sent('GET', pathname), pathname).toBeDefined();
      expect(sent('GET', `${pathname}/x`), `${pathname}/x`).toBeUndefined();
    }
    // Blocked before it leaves: every way to open an account, everything a signed-in page could store or start (also by
    // a GET), and the error report.
    for (const [method, pathname] of [
      ['POST', '/v1/auth'],
      ['POST', '/v1/auth/signUp'],
      ['POST', '/v1/auth/mail'],
      ['POST', '/v1/auth/keyPair'],
      ['POST', '/v1/auth/keyPair/challenge'],
      ['POST', '/v1/auth/signIn/x'],
      ['PUT', '/v1/auth/signIn'],
      ['PUT', '/v1/buy/quote'],
      ['PUT', '/v1/buy/paymentInfos'],
      ['POST', '/v1/buy/personalIban'],
      ['PUT', '/v1/sell/quote'],
      ['PUT', '/v1/sell/paymentInfos'],
      ['GET', '/v1/sell/address-check'],
      ['PUT', '/v1/swap/quote'],
      ['PUT', '/v1/swap/paymentInfos'],
      ['POST', '/v1/user/change'],
      ['PUT', '/v2/user'],
      ['DELETE', '/v2/user'],
      ['PUT', '/v2/user/mail'],
      ['PUT', '/v2/user/reactivate'],
      ['PUT', '/v2/kyc'],
      ['GET', '/v2/kyc/ContactData'],
      ['POST', '/v1/bankAccount'],
      ['PUT', '/v1/mailPreference'],
      ['POST', '/v1/support/issue'],
      ['POST', '/v1/log/clientError'],
      ['GET', '/v1/balance/pdf'],
      ['POST', '/v1/wallet/register/begin'],
      ['POST', '/v1/wallet/authenticate/begin'],
    ] as const) {
      expect(sent(method, pathname), `${method} ${pathname}`).toBeUndefined();
    }

    // The sign-in itself is refused too where nothing claimed it, as from a page, and a claim lets no other write pass.
    const prd = resolveEnvironmentRun({ E2E_RUN_ENVIRONMENT: 'prd' });
    const refused = (method: string, pathname: string, claimed?: boolean) =>
      refusal(prd, method, `https://api.dfx.swiss${pathname}`, claimed);
    expect(refused('POST', '/v1/auth/signIn')?.text).toMatch(
      /^POST https:\/\/api\.dfx\.swiss\/v1\/auth\/signIn, a write, and a run on prd sends reads only/,
    );
    expect(refused('POST', '/v1/auth/signIn', true)).toBeUndefined();
    expect(refused('GET', '/v2/user')).toBeUndefined();
    for (const [method, pathname] of [
      ['PUT', '/v1/auth/signIn'],
      ['POST', '/v1/auth/signUp'],
      ['PUT', '/v2/user'],
    ]) {
      expect(refused(method, pathname, true)?.reason, `${method} ${pathname}`).toContain('not in the allowed requests');
    }
    // dev: a write of its list leaves from wherever it is sent, as before.
    const dev = resolveEnvironmentRun({ E2E_RUN_ENVIRONMENT: 'dev' });
    expect(refusal(dev, 'POST', 'https://dev.api.dfx.swiss/v1/auth/signIn')).toBeUndefined();
  });

  test('the writes of dev are exactly those of the passkey wallet, key pair login, company and test customer sign-in tests, and every other write stays blocked', () => {
    const dev = loadAllowedRequests().dev;
    const writes = dev
      .filter((entry) => !['GET', 'HEAD', 'OPTIONS'].includes(entry.method))
      .map((entry) => `${entry.method} ${entry.host}${entry.path}`);
    // The whole exception, entry by entry: a new write is a decision of the owner and a change of this list.
    expect(writes.sort()).toEqual(
      [
        'DELETE dev.api.dfx.swiss/v1/historyGrant/*',
        'DELETE dev.api.dfx.swiss/v1/wallet/spark/session',
        'POST dev.api.dfx.swiss/v1/auth',
        'POST dev.api.dfx.swiss/v1/auth/keyPair',
        'POST dev.api.dfx.swiss/v1/auth/keyPair/challenge',
        // the company sign-in of the WalletPartner dashboard (shared/wallet-partner-dashboard.spec.ts) and the sign-in
        // of dev's test customer (shared/test-customer.spec.ts)
        'POST dev.api.dfx.swiss/v1/auth/signIn',
        'POST dev.api.dfx.swiss/v1/historyGrant',
        'POST dev.api.dfx.swiss/v1/wallet/authenticate/begin',
        // the wallet functions of the run's one wallet (owner order of 2026-12-28): Log in again after Sign out
        // (shared/wallet-unlock.spec.ts), the destination check of Send (shared/wallet-send.spec.ts), Record a
        // diagnostic and the settings changed and restored (shared/wallet-settings.spec.ts)
        'POST dev.api.dfx.swiss/v1/wallet/authenticate/finish',
        'POST dev.api.dfx.swiss/v1/wallet/bitcoin/Bitcoin/account',
        'POST dev.api.dfx.swiss/v1/wallet/destination',
        'POST dev.api.dfx.swiss/v1/wallet/diagnostics',
        'POST dev.api.dfx.swiss/v1/wallet/logout',
        'POST dev.api.dfx.swiss/v1/wallet/register/begin',
        'POST dev.api.dfx.swiss/v1/wallet/register/finish',
        'POST dev.api.dfx.swiss/v1/wallet/session/activity',
        'POST dev.api.dfx.swiss/v1/wallet/session/reload-secret',
        'POST dev.api.dfx.swiss/v1/wallet/settings',
        'POST dev.api.dfx.swiss/v1/wallet/spark/identity-challenge',
        'POST dev.api.dfx.swiss/v1/wallet/spark/sign-requests/*',
        // the page of DFX Ultra reads the multisig wallets of the account (shared/wallet-security.spec.ts; owner decision
        // of 2026-12-29)
        'POST dev.api.dfx.swiss/v1/wallet/ultra/Bitcoin/account',
        'PUT dev.api.dfx.swiss/v1/wallet/addresses',
        'PUT dev.api.dfx.swiss/v1/wallet/dfx-link',
        'PUT dev.api.dfx.swiss/v1/wallet/spark/session',
      ].sort(),
    );
    // No write of dev covers all of wallet-api or all of the API.
    for (const entry of dev) {
      if (['GET', 'HEAD', 'OPTIONS'].includes(entry.method)) continue;
      expect([
        '/*',
        '/v1/*',
        '/v1/wallet/*',
        '/v1/wallet/bitcoin/*',
        '/v1/wallet/spark/*',
        '/v1/wallet/ultra/*',
      ]).not.toContain(entry.path);
    }
    const sent = (method: string, pathname: string) =>
      allowedEntry(dev, method, `https://dev.api.dfx.swiss${pathname}`, true);
    // What the tests send passes.
    expect(sent('POST', '/v1/auth/keyPair/challenge')).toBeDefined();
    expect(sent('POST', '/v1/auth/keyPair')).toBeDefined();
    expect(sent('POST', '/v1/wallet/register/finish')).toBeDefined();
    expect(sent('POST', '/v1/wallet/bitcoin/Bitcoin/account')).toBeDefined();
    expect(sent('POST', '/v1/wallet/spark/sign-requests/3b1ab3bc-554e-4e8b-9e05-c3a90d226854/answer')).toBeDefined();
    expect(sent('POST', '/v1/wallet/ultra/Bitcoin/account')).toBeDefined();
    expect(sent('POST', '/v1/wallet/settings')).toBeDefined();
    expect(sent('POST', '/v1/wallet/diagnostics')).toBeDefined();
    expect(sent('POST', '/v1/wallet/destination')).toBeDefined();
    expect(sent('POST', '/v1/wallet/logout')).toBeDefined();
    expect(sent('POST', '/v1/wallet/authenticate/finish')).toBeDefined();
    // Blocked before it leaves: everything of wallet-api that moves coins, changes a transaction, blocks a passkey,
    // stores keys, words or addresses of another wallet, or changes a setting by another route.
    for (const [method, pathname] of [
      ['POST', '/v1/wallet/bitcoin/Bitcoin/submit'],
      ['POST', '/v1/wallet/bitcoin/Bitcoin/prepare'],
      ['POST', '/v1/wallet/bitcoin/Bitcoin/prepare/1/confirm/begin'],
      ['POST', '/v1/wallet/bitcoin/Bitcoin/prepare/1/cancel'],
      ['POST', '/v1/wallet/bitcoin/Bitcoin/incoming/abc/speed-up'],
      ['POST', '/v1/wallet/bitcoin/Bitcoin/outgoing/abc/speed-up'],
      ['POST', '/v1/wallet/bitcoin/Testnet/account'],
      ['POST', '/v1/wallet/bitcoin/Bitcoin/account/x'],
      ['POST', '/v1/wallet/ultra/Bitcoin/account/x'],
      ['POST', '/v1/wallet/ultra/BitcoinTestnet3/account'],
      ['POST', '/v1/wallet/ultra/Bitcoin/descriptor'],
      ['POST', '/v1/wallet/ultra/Bitcoin/descriptor/challenge'],
      ['POST', '/v1/wallet/ultra/Bitcoin/descriptor/delete'],
      ['POST', '/v1/wallet/ultra/Bitcoin/prepare'],
      ['POST', '/v1/wallet/settings/x'],
      ['POST', '/v1/wallet/revoke/begin'],
      ['POST', '/v1/wallet/revoke/finish'],
      ['POST', '/v1/wallet/imported-seeds'],
      ['POST', '/v1/wallet/wallets/xpub'],
      ['POST', '/v1/wallet/wallets/1/name'],
      ['POST', '/v1/wallet/wallets/addresses'],
      ['POST', '/v1/wallet/wallets/private-key'],
      ['POST', '/v1/wallet/seed'],
      ['POST', '/v1/wallet/dfx-link/delete'],
      ['POST', '/v1/wallet/diagnostics/x'],
      ['POST', '/v1/wallet/destination/x'],
      ['POST', '/v1/wallet/spark/sends'],
      ['POST', '/v1/wallet/spark/payments'],
      ['PUT', '/v1/wallet/settings'],
      ['PUT', '/v1/wallet/spark/session/x'],
      ['DELETE', '/v1/wallet/addresses'],
      ['DELETE', '/v1/wallet/dfx-link'],
      ['PATCH', '/v1/wallet/settings'],
      ['POST', '/v1/auth/keyPair/x'],
      ['PUT', '/v1/auth/keyPair'],
      ['DELETE', '/v1/auth/keyPair'],
      ['POST', '/v1/auth/mail'],
      ['POST', '/v1/buy/personalIban'],
      ['PUT', '/v2/user'],
      ['POST', '/v1/bankAccount'],
      ['PUT', '/v1/sell/quote'],
      ['PUT', '/v1/sell/paymentInfos'],
      ['PUT', '/v1/buy/quote'],
      // the wallet's buy form, a ticket, its e-mail address, the KYC flow and the error report stay off dev
      ['PUT', '/v1/buy/paymentInfos'],
      ['POST', '/v1/support/issue'],
      ['PUT', '/v2/user/mail'],
      ['PUT', '/v2/kyc'],
      ['POST', '/v1/log/clientError'],
      // of auth only the sign-ins of the company wallet, the test customer and the passkey wallet: no sign-up, mail
      // login or account change
      ['POST', '/v1/auth/signUp'],
      ['POST', '/v1/auth/mail'],
      ['POST', '/v1/auth/signIn/x'],
      ['PUT', '/v1/auth/signIn'],
      ['POST', '/v1/admin/wallet'],
    ] as const) {
      expect(sent(method, pathname), `${method} ${pathname}`).toBeUndefined();
    }
    // The sign-in of the company wallet and the test customer passes, exactly at its path.
    expect(sent('POST', '/v1/auth/signIn')).toBeDefined();
  });
});

test.describe('the run and its log', () => {
  test('a missing, unknown or test-stack environment name stops the run, and a stand-in is never a real environment', () => {
    expect(() => resolveEnvironmentRun({})).toThrow(MISSING_ENVIRONMENT);
    expect(() => resolveEnvironmentRun({ E2E_RUN_ENVIRONMENT: 'qa' })).toThrow(
      'Unknown environment "qa". Name dev, stg or prd.',
    );
    expect(() => resolveEnvironmentRun({ E2E_RUN_ENVIRONMENT: 'ci' })).toThrow(
      /ci is the run in the Docker test stack/,
    );
    expect(() =>
      resolveEnvironmentRun({ E2E_RUN_ENVIRONMENT: 'prd', E2E_ENVIRONMENT_TEST_CONFIG: '/tmp/x.json' }),
    ).toThrow('A test-only configuration (E2E_ENVIRONMENT_TEST_CONFIG) never runs as prd.');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'environment-config-'));
    try {
      const config = path.join(dir, 'c.json');
      fs.writeFileSync(
        config,
        JSON.stringify({
          name: 'fake',
          appUrl: 'https://app.dfx.swiss/',
          apiUrl: 'https://api.dfx.swiss/',
          switchSet: 'prd',
          specsDir: dir,
          specs: {},
          allowedRequests: [{ method: 'GET', host: 'api.dfx.swiss', path: '/', why: 'x' }],
          outputDir: dir,
        }),
      );
      expect(() => resolveEnvironmentRun({ E2E_RUN_ENVIRONMENT: 'fake', E2E_ENVIRONMENT_TEST_CONFIG: config })).toThrow(
        /appUrl and apiUrl must be http addresses of 127\.0\.0\.1 or localhost[\s\S]*allowedRequests may name loopback hosts only/,
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('answeredByGuard of a test-only configuration takes reads only; dev, stg and prd answer nothing themselves', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'environment-config-'));
    try {
      const write = (answeredByGuard: unknown): string => {
        const config = path.join(dir, 'c.json');
        fs.writeFileSync(
          config,
          JSON.stringify({
            name: 'stand-in',
            appUrl: 'http://127.0.0.1:1/',
            apiUrl: 'http://127.0.0.1:1/',
            switchSet: 'test',
            specsDir: dir,
            specs: {},
            allowedRequests: [{ method: 'GET', host: '127.0.0.1:1', path: '/', why: 'x' }],
            outputDir: dir,
            answeredByGuard,
          }),
        );
        return config;
      };
      const env = (config: string) => ({ E2E_RUN_ENVIRONMENT: 'stand-in', E2E_ENVIRONMENT_TEST_CONFIG: config });
      const picture = { method: 'GET', host: 'dfx.swiss', path: '/images/app/*', why: 'pictures' };
      expect(resolveEnvironmentRun(env(write([picture]))).answered).toEqual([picture]);
      expect(resolveEnvironmentRun(env(write(undefined))).answered).toEqual([]);
      expect(() =>
        resolveEnvironmentRun(env(write([{ method: 'POST', host: 'dfx.swiss', path: '/x', why: 'a write' }]))),
      ).toThrow(/answeredByGuard/);
      for (const environment of REAL_ENVIRONMENTS) {
        expect(resolveEnvironmentRun({ E2E_RUN_ENVIRONMENT: environment }).answered).toEqual([]);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('only output directories of runs that started more than an hour ago are removed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-outputs-'));
    const base = path.join(dir, 'dev');
    const now = Date.now();
    const idAt = (start: number): string => newRunId(start, randomUUID());
    try {
      // Before the first run there is no directory at all.
      removeOldRunOutputs(base, now);
      expect(fs.existsSync(base)).toBe(false);

      const kept = [idAt(now), idAt(now - RUN_OUTPUT_KEPT_MS), 'notes'];
      const old = idAt(now - RUN_OUTPUT_KEPT_MS - 1);
      for (const name of [...kept, old]) {
        fs.mkdirSync(runOutputDir(base, name), { recursive: true });
        fs.writeFileSync(path.join(runOutputDir(base, name), 'evidence.json'), '{}');
      }
      // A file is no output directory, whatever its name.
      const file = idAt(now - 2 * RUN_OUTPUT_KEPT_MS);
      fs.writeFileSync(path.join(base, file), '');
      removeOldRunOutputs(base, now);
      expect(fs.readdirSync(base).sort()).toEqual([...kept, file].sort());
      for (const name of kept) expect(fs.readdirSync(runOutputDir(base, name))).toEqual(['evidence.json']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the limits of a test-only configuration are whole milliseconds; dev, stg and prd have the 200 s of a whole run and set no other', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'environment-config-'));
    try {
      const write = (limits: Record<string, unknown>): string => {
        const config = path.join(dir, 'c.json');
        fs.writeFileSync(
          config,
          JSON.stringify({
            name: 'stand-in',
            appUrl: 'http://127.0.0.1:1/',
            apiUrl: 'http://127.0.0.1:1/',
            switchSet: 'test',
            specsDir: dir,
            specs: {},
            allowedRequests: [{ method: 'GET', host: '127.0.0.1:1', path: '/', why: 'x' }],
            outputDir: dir,
            ...limits,
          }),
        );
        return config;
      };
      const env = (config: string) => ({ E2E_RUN_ENVIRONMENT: 'stand-in', E2E_ENVIRONMENT_TEST_CONFIG: config });
      expect(resolveEnvironmentRun(env(write({ settleLimitMs: 100, requestLimitMs: 1000 }))).requestLimitMs).toBe(1000);
      expect(resolveEnvironmentRun(env(write({ settleLimitMs: 100 }))).settleLimitMs).toBe(100);
      expect(resolveEnvironmentRun(env(write({ runLimitMs: 20_000 }))).runLimitMs).toBe(20_000);
      const names = ['runLimitMs', 'settleLimitMs', 'requestLimitMs'];
      const none = resolveEnvironmentRun(env(write({})));
      expect(names.filter((name) => name in none)).toEqual([]);
      for (const name of names) {
        for (const value of [0, -1, 1.5, 60_001, '1000', null]) {
          expect(() => resolveEnvironmentRun(env(write({ [name]: value }))), `${name} ${String(value)}`).toThrow(
            `${name} must be a whole number of milliseconds from 1 to 60000`,
          );
        }
      }
      for (const environment of REAL_ENVIRONMENTS) {
        const run = resolveEnvironmentRun({ E2E_RUN_ENVIRONMENT: environment });
        expect(run.runLimitMs, environment).toBe(200_000);
        // With the end of the stopped test it is over before the live check starts the next run.
        expect(200_000 + STOPPED_TEST_MS).toBeLessThan(WALLET_SLOT_MS);
        expect(run.settleLimitMs).toBeUndefined();
        expect(run.requestLimitMs).toBeUndefined();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('withLimit gives the work its result before the limit and a GuardTimeout with its message after it', async () => {
    expect(await withLimit(Promise.resolve('headers'), 1000, 'no headers')).toBe('headers');
    // A failure of the work itself stays that failure, no GuardTimeout.
    const failed = await withLimit(Promise.reject(new Error('closed')), 1000, 'no headers').catch((error) => error);
    expect(failed).not.toBeInstanceOf(GuardTimeout);
    expect((failed as Error).message).toBe('closed');
    // Work that never ends is ended by the limit, not before it (no upper bound: no test judges how long work took).
    const start = Date.now();
    const timedOut = await withLimit(new Promise<never>(() => undefined), 200, 'no headers within 200 ms').catch(
      (error) => error,
    );
    const waited = Date.now() - start;
    expect(timedOut).toBeInstanceOf(GuardTimeout);
    expect((timedOut as Error).message).toBe('no headers within 200 ms');
    expect(waited).toBeGreaterThanOrEqual(190);
  });

  test('a routed request the guard could not answer: timed_out for a limit of the guard, failed otherwise', () => {
    const url = 'https://app.example.test/images/picture.svg?token=secret-value';
    expect(unansweredRecord('GET', url, new GuardTimeout('no complete answer within 30000 ms'))).toEqual({
      record: requestRecord({
        source: 'browser',
        method: 'GET',
        url,
        timing: 'none',
        outcome: 'timed_out',
        reason: 'no complete answer within 30000 ms',
      }),
      abort: 'timedout',
    });
    const failed = unansweredRecord('GET', url, new Error('connect ECONNREFUSED'));
    expect(failed.abort).toBe('failed');
    expect(failed.record).toMatchObject({
      outcome: 'failed',
      reason: 'connect ECONNREFUSED',
      url: 'https://app.example.test/images/picture.svg?token=%5Bremoved%5D',
      status: null,
      timing: 'none',
    });
    expect(Object.keys(failed.record)).toEqual(REQUEST_KEYS);
    expect(unansweredRecord('GET', url, 'not an error').record.reason).toBe('not an error');
  });

  test('a routed request the guard failed names when it took it, how long it ran and how far its own client got', () => {
    const url = 'https://app.example.test/static/js/main.js';
    const taken = Date.parse('2026-12-29T01:19:19.743Z');
    const reset = Object.assign(new Error('aborted'), { code: 'ECONNRESET' });
    const cut = unansweredRecord('GET', url, reset, {
      taken,
      ranMs: 510.4,
      connected: true,
      sent: true,
      status: 200,
      bytes: 65_536,
    });
    expect(cut.abort).toBe('failed');
    expect(cut.record).toMatchObject({
      outcome: 'failed',
      status: 200,
      size: 65_536,
      start: '2026-12-29T01:19:19.743Z',
      total_ms: 510.4,
      timing: 'total-only',
      reason:
        'aborted (code ECONNRESET); the guard took it at 2026-12-29T01:19:19.743Z and failed it after 510 ms: ' +
        'connection open, request sent, answer 200 had begun, 65536 bytes of its body had arrived',
    });
    expect(Object.keys(cut.record)).toEqual(REQUEST_KEYS);
    // Before any answer: no status and no size, and the reason says what had not happened.
    const lookup = Object.assign(new Error('getaddrinfo EAI_AGAIN app.example.test'), {
      code: 'EAI_AGAIN',
      syscall: 'getaddrinfo',
    });
    const early = unansweredRecord('GET', url, lookup, {
      taken,
      ranMs: 12,
      connected: false,
      sent: false,
      status: null,
      bytes: 0,
    });
    expect(early.record).toMatchObject({ status: null, size: null, total_ms: 12, timing: 'total-only' });
    expect(early.record.reason).toBe(
      'getaddrinfo EAI_AGAIN app.example.test (code EAI_AGAIN, syscall getaddrinfo); the guard took it at ' +
        '2026-12-29T01:19:19.743Z and failed it after 12 ms: no connection open, request not sent, no answer had arrived',
    );
    // A limit of the guard stays timed_out with the same facts.
    const late = unansweredRecord('GET', url, new GuardTimeout('no complete answer within 30000 ms'), {
      taken,
      ranMs: 30_000,
      connected: true,
      sent: true,
      status: 200,
      bytes: 3,
    });
    expect(late.abort).toBe('timedout');
    expect(late.record).toMatchObject({ outcome: 'timed_out', status: 200, size: 3 });
  });

  test('an error is named with its code, its system call and its causes, at most three deep', () => {
    expect(errorDetail(new Error('socket hang up'))).toBe('socket hang up');
    expect(errorDetail(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET', syscall: 'read' }))).toBe(
      'read ECONNRESET (code ECONNRESET, syscall read)',
    );
    const zlibError = Object.assign(new Error('unexpected end of file'), { code: 'Z_BUF_ERROR', errno: -5 });
    const decodeError = Object.assign(new Error("the answer's body (br, 12 bytes) could not be decoded"), {
      cause: zlibError,
    });
    expect(errorDetail(decodeError)).toBe(
      "the answer's body (br, 12 bytes) could not be decoded; cause: unexpected end of file (code Z_BUF_ERROR)",
    );
    expect(errorDetail(new TypeError('fetch failed'))).toBe('TypeError: fetch failed');
    expect(errorDetail(Object.assign(new Error('outer'), { cause: 'a text' }))).toBe('outer; cause: a text');
    const deep = Object.assign(new Error('1'), {
      cause: Object.assign(new Error('2'), { cause: Object.assign(new Error('3'), { cause: new Error('4') }) }),
    });
    expect(errorDetail(deep)).toBe('1; cause: 2; cause: 3');
    expect(errorDetail(new Error(''))).toBe('(no message)');
    expect(errorDetail('not an error')).toBe('not an error');
  });

  test('an AggregateError names each attempt, at most four, as Node connects to a name with several addresses', () => {
    const attempt = (message: string, code: string): Error =>
      Object.assign(new Error(message), { code, syscall: 'connect' });
    const connect = Object.assign(
      new AggregateError(
        [
          attempt('connect ETIMEDOUT 192.0.2.1:443', 'ETIMEDOUT'),
          attempt('connect ENETUNREACH 2001:db8::1:443 - Local (:::0)', 'ENETUNREACH'),
        ],
        '',
      ),
      { code: 'ETIMEDOUT' },
    );
    expect(errorDetail(connect)).toBe(
      'AggregateError: (no message) (code ETIMEDOUT) [connect ETIMEDOUT 192.0.2.1:443 (code ETIMEDOUT, syscall connect) | ' +
        'connect ENETUNREACH 2001:db8::1:443 - Local (:::0) (code ENETUNREACH, syscall connect)]',
    );
    const many = new AggregateError(
      [1, 2, 3, 4, 5, 6].map((n) => attempt(`connect ETIMEDOUT 192.0.2.${n}:443`, 'ETIMEDOUT')),
      'all failed',
    );
    expect(errorDetail(many)).toMatch(
      /^AggregateError: all failed \[.*192\.0\.2\.4:443 \(code ETIMEDOUT, syscall connect\) \| 2 more\]$/,
    );
    // The line keeps the attempts: redactText removes nothing of them.
    const line = unansweredRecord('GET', 'https://app.example.test/', connect, {
      taken: Date.parse('2026-12-29T01:53:16.407Z'),
      ranMs: 1002.7,
      connected: false,
      sent: false,
      status: null,
      bytes: 0,
      hop: 2,
    });
    expect(line.record.reason).toBe(
      `${errorDetail(connect)}; the guard took it at 2026-12-29T01:53:16.407Z and failed it after 1003 ms at redirect 2: ` +
        'no connection open, request not sent, no answer had arrived',
    );
  });

  test("the guard's client gives an address time for one resent SYN, more than Node's own, and a dead one 2 s", () => {
    // The kernel sends a lost SYN again after 1 s: an attempt that ends before that cuts a connection a browser would
    // get, as Node's default (250 ms on the checker) did on dev. An address that does not answer costs this much before
    // the next one is tried; the last address has no such limit.
    expect(CONNECT_ATTEMPT_MS).toBeGreaterThan(1_000);
    expect(CONNECT_ATTEMPT_MS).toBeGreaterThan(net.getDefaultAutoSelectFamilyAttemptTimeout());
    expect(CONNECT_ATTEMPT_MS).toBeLessThanOrEqual(2_000);
  });

  test('without a global IPv6 address the guard connects to the IPv4 addresses only, so the last of them waits', () => {
    const lookup = [
      { address: '188.114.96.12', family: 4 },
      { address: '2a06:98c1:3121::c', family: 6 },
      { address: '188.114.97.12', family: 4 },
      { address: '2a06:98c1:3120::c', family: 6 },
    ];
    // dev's names on the checker: no IPv6 route, so an IPv6 address would be the last attempt and fail at once.
    expect(reachableAddresses(lookup, false)).toEqual([lookup[0], lookup[2]]);
    expect(reachableAddresses(lookup, true)).toEqual(lookup);
    // The loopback stays (a stand-in on localhost), and a name with IPv6 addresses only keeps them.
    const local = [
      { address: '::1', family: 6 },
      { address: '127.0.0.1', family: 4 },
    ];
    expect(reachableAddresses(local, false)).toEqual(local);
    const onlyV6 = [{ address: '2001:db8::1', family: 6 }];
    expect(reachableAddresses(onlyV6, false)).toEqual(onlyV6);

    const lo = { address: '::1', family: 'IPv6', internal: true };
    const linkLocal = { address: 'fe80::1', family: 'IPv6', internal: false };
    const v4 = { address: '192.168.5.15', family: 'IPv4', internal: false };
    const global = { address: '2001:db8::5', family: 'IPv6', internal: false };
    expect(hasGlobalIpv6({ lo: [lo], eth0: [v4, linkLocal] })).toBe(false);
    expect(hasGlobalIpv6({ eth0: [v4, global] })).toBe(true);
    expect(hasGlobalIpv6({ eth0: [{ ...global, family: 6 }], none: undefined })).toBe(true);
  });

  test("the guard's client keeps connections of reads only, at most 6 per host, and closes them first", () => {
    // Chromium keeps 6 per host over HTTP/1.1; a Node server closes an idle connection after 5 s by default.
    expect(CONNECTIONS_PER_HOST).toBe(6);
    expect(IDLE_CONNECTION_MS).toBeLessThan(5_000);
    expect(keepsConnection('GET', { accept: 'application/json' })).toBe(true);
    expect(keepsConnection('head', {})).toBe(true);
    expect(keepsConnection('OPTIONS', {})).toBe(true);
    // A write is never sent twice, so it never goes out on a kept connection the server may close as it is sent.
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(keepsConnection(method, {})).toBe(false);
    // An event stream would hold a kept connection for the guard's window.
    expect(keepsConnection('GET', { Accept: 'text/event-stream' })).toBe(false);
  });

  test('only a read on a kept connection that the server closed before any answer is sent once more', () => {
    const reset = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    expect(keptConnectionClosed(true, false, reset)).toBe('code ECONNRESET');
    const pipe = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
    expect(keptConnectionClosed(true, false, pipe)).toBe('code EPIPE');
    // A new connection, an answer that had begun, a timeout and any other error: never sent again.
    expect(keptConnectionClosed(false, false, reset)).toBeUndefined();
    expect(keptConnectionClosed(true, true, reset)).toBeUndefined();
    expect(keptConnectionClosed(true, false, new GuardTimeout('no answer within 30000 ms'))).toBeUndefined();
    expect(keptConnectionClosed(true, false, Object.assign(new Error('x'), { code: 'ETIMEDOUT' }))).toBeUndefined();
    expect(keptConnectionClosed(true, false, null)).toBeUndefined();
  });

  test('a read that waited for a free kept connection counts as on a used one, which Node does not mark', async () => {
    const server = http.createServer((_request, response) => response.end('ok'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    try {
      const { port } = server.address() as net.AddressInfo;
      const one = (): Promise<boolean> =>
        new Promise((resolve, reject) => {
          let usedBefore = false;
          const request = http.get({ host: '127.0.0.1', port, agent }, (response) => {
            response.resume();
            response.on('end', () => resolve(usedBefore));
          });
          request.on('socket', (socket) => {
            usedBefore = socketUsedBefore(socket);
          });
          request.on('error', reject);
        });
      // Three reads at once on one connection: the first opens it, the two queued ones get it as it is freed.
      expect(await Promise.all([one(), one(), one()])).toEqual([false, true, true]);
    } finally {
      agent.destroy();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test('a kept connection closed before any byte of the answer is sent once more; one closed in a 503 never', async () => {
    // A server that answers the first read of a connection and closes it at the second: silently, or after the start
    // of a 503 status line that never ends.
    const outcome = async (cut: string): Promise<string | undefined> => {
      const server = net.createServer((socket) => {
        let requests = 0;
        socket.on('data', (chunk) => {
          requests += chunk.toString().split('\r\n\r\n').length - 1;
          if (requests === 1) socket.write('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: keep-alive\r\n\r\nok');
          else socket.end(cut, () => socket.destroy());
        });
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
      const { port } = server.address() as net.AddressInfo;
      // As passOnce does: whether the connection was used before, and the answer's bytes since the read got it.
      const read = (): Promise<string | undefined> =>
        new Promise((resolve) => {
          let reused = false;
          let answerBytes = 0;
          let status: number | null = null;
          const request = http.get({ host: '127.0.0.1', port, agent }, (response) => {
            status = response.statusCode ?? 0;
            response.resume();
            response.on('end', () => resolve('answered'));
          });
          request.on('socket', (socket) => {
            reused = socketUsedBefore(socket);
            const counted = (chunk: Buffer): void => {
              answerBytes += chunk.length;
            };
            socket.on('data', counted);
            request.once('close', () => socket.removeListener('data', counted));
          });
          request.on('error', (error) => {
            const closed = keptConnectionClosed(reused, answerBegun(status, answerBytes), error);
            resolve(`${closed ?? 'not sent again'}, ${answerBytes} bytes`);
          });
        });
      try {
        expect(await read()).toBe('answered');
        return await read();
      } finally {
        agent.destroy();
        await new Promise((resolve) => server.close(resolve));
      }
    };
    expect(await outcome('')).toBe('code ECONNRESET, 0 bytes');
    // The 17 bytes of the cut status line count: the 503 is never hidden by a second attempt.
    expect(await outcome('HTTP/1.1 503 Serv')).toBe('not sent again, 17 bytes');
    expect(answerBegun(null, 0)).toBe(false);
    expect(answerBegun(503, 0)).toBe(true);
  });

  test('a request sent without the guard is logged unchecked with its start and wait; outside the list it is a violation', () => {
    const run = {
      name: 'stand-in',
      allowed: [
        { method: 'GET', host: '127.0.0.1:1', path: '/images/*', why: 'pictures' },
        { method: 'POST', host: '127.0.0.1:1', path: '/write', why: 'a write' },
      ],
      readsOnly: false,
      requireHttps: false,
    };
    const sent = (method: string, url: string, startTime: number) => ({
      method: () => method,
      url: () => url,
      timing: () => ({ startTime }),
    });
    const start = Date.parse('2026-12-26T10:00:00.000Z');
    const listed = uncheckedRecord(sent('GET', 'http://127.0.0.1:1/images/a.svg', start), run, start + 1234);
    expect(listed.violation).toBeNull();
    expect(listed.record).toMatchObject({
      source: 'browser',
      method: 'GET',
      url: 'http://127.0.0.1:1/images/a.svg',
      status: null,
      start: '2026-12-26T10:00:00.000Z',
      wait_ms: 1234,
      total_ms: null,
      timing: 'none',
      outcome: 'unchecked',
      reason: "the browser sent it without the guard's route",
    });
    expect(Object.keys(listed.record)).toEqual(REQUEST_KEYS);
    // Playwright gives no start time (0 or -1): no start and no wait, never an estimate.
    for (const none of [0, -1]) {
      expect(uncheckedRecord(sent('GET', 'http://127.0.0.1:1/images/a.svg', none), run, start).record).toMatchObject({
        start: null,
        wait_ms: null,
      });
    }
    const outside = uncheckedRecord(
      sent('POST', 'http://127.0.0.1:1/images/a.svg?token=secret-value', start),
      run,
      start,
    );
    expect(outside.violation).toBe('unchecked POST http://127.0.0.1:1/images/a.svg?token=%5Bremoved%5D');
    expect(outside.record.reason).toBe(
      "the browser sent it without the guard's route, to an address not in the allowed requests of stand-in " +
        '(e2e-stack/allowed-requests.json)',
    );
    // A write of the list is a violation only in a run that only reads.
    const write = sent('POST', 'http://127.0.0.1:1/write', start);
    expect(uncheckedRecord(write, run, start).violation).toBeNull();
    const unclaimed = uncheckedRecord(write, { ...run, readsOnly: true }, start);
    expect(unclaimed.violation).toBe('unchecked POST http://127.0.0.1:1/write');
    expect(unclaimed.record.reason).toContain("without the guard's route, a write, and a run on stand-in sends reads");
  });

  test('a fulfilled answer is finished; one the browser no longer waits for is aborted, logged and never thrown', async () => {
    const answers: unknown[] = [];
    const answered = await fulfilOrAborted(
      { fulfill: async (answer: { status: number }) => void answers.push(answer) },
      { status: 200 },
      'answered by the guard',
    );
    expect(answered).toEqual({ outcome: 'finished', reason: 'answered by the guard' });
    expect(answers).toEqual([{ status: 200 }]);
    const closed = await fulfilOrAborted(
      {
        fulfill: async () => {
          throw new Error('Target page, context or browser has been closed');
        },
      },
      { status: 200 },
      null,
    );
    expect(closed).toEqual({
      outcome: 'aborted',
      reason: 'the browser no longer waited for the answer: Target page, context or browser has been closed',
    });
  });

  test('only a fulfill or an abort the route took is reported as the end of its request', async () => {
    const reports: string[] = [];
    const rejects = async (): Promise<void> => {
      throw new Error('Route is already handled!');
    };
    const report = (what: string) => (): void => void reports.push(what);
    const codes: Array<string | undefined> = [];
    const takes = {
      fulfill: async (): Promise<void> => undefined,
      abort: async (code?: string) => void codes.push(code),
    };
    const refuses = { fulfill: rejects, abort: rejects };
    await fulfilOrAborted(takes, { status: 200 }, null, report('fulfilled'));
    await fulfilOrAborted(refuses, { status: 200 }, null, report('fulfill rejected'));
    expect(await abortOrRejected(takes, 'blockedbyclient', report('aborted'))).toBe(true);
    expect(await abortOrRejected(refuses, 'failed', report('abort rejected'))).toBe(false);
    // Without a report to give, the abort still answers and never throws.
    expect(await abortOrRejected(refuses, 'failed')).toBe(false);
    expect(await abortOrRejected(takes, 'failed')).toBe(true);
    expect(codes).toEqual(['blockedbyclient', 'failed']);
    expect(reports).toEqual(['fulfilled', 'aborted']);
  });

  test('a stand-in of the test stack: the list carried onto it, and its app passes on reads only', async () => {
    const dev = { appUrl: 'https://dev-app.example', apiUrl: 'https://dev.api.example' };
    const list: AllowedRequest[] = [
      { method: 'GET', host: 'dev-app.example', path: '/*', why: 'the app' },
      { method: 'GET', host: 'dev.api.example', path: '/version', why: 'the API version' },
      { method: 'GET', host: 'pictures.example', path: '/images/*', why: 'pictures' },
    ];
    expect(standInListOf(list, dev, { appHost: '127.0.0.1:1', apiHost: 'localhost:2' })).toEqual({
      allowed: [
        { method: 'GET', host: '127.0.0.1:1', path: '/*', why: 'the app' },
        { method: 'GET', host: 'localhost:2', path: '/version', why: 'the API version' },
      ],
      answered: [{ method: 'GET', host: 'pictures.example', path: '/images/*', why: 'pictures' }],
    });

    const upstream = await startStandIn();
    const app = await startAppStandIn(upstream.url);
    try {
      const read = await fetch(`${app.url}/v1/read?lang=en`);
      expect(read.status).toBe(200);
      expect(await read.json()).toEqual({ ok: true });
      const write = await fetch(`${app.url}/v1/write`, { method: 'POST', body: '{}' });
      expect(write.status).toBe(405);
      expect(app.hits).toEqual(['GET /v1/read', 'POST /v1/write']);
      expect(upstream.hits, 'the write never reached the app behind it').toEqual(['GET /v1/read']);
      // An absolute-form address is refused; a path that starts with // stays a path of the upstream.
      const port = Number(new URL(app.url).port);
      const rawGet = (requestPath: string): Promise<number> =>
        new Promise((resolve, reject) => {
          const sent = http.request({ host: '127.0.0.1', port, path: requestPath, method: 'GET' }, (answer) => {
            answer.resume();
            resolve(answer.statusCode ?? 0);
          });
          sent.on('error', reject);
          sent.end();
        });
      expect(await rawGet(`${upstream.outside.url}/elsewhere`)).toBe(400);
      // The upstream gets it on its own address (the synthetic stand-in reads its path as /v1/read).
      expect(await rawGet('//elsewhere.example/v1/read')).toBe(200);
      expect(upstream.outside.hits, 'nothing reached another host').toEqual([]);
      expect(upstream.hits).toEqual(['GET /v1/read', 'GET /v1/read']);
    } finally {
      await app.close();
      await upstream.close();
    }
    // Without the synthetic stand-in, a run needs its addresses and its list; nothing starts without them.
    const needs = 'runStandIn needs a stand-in, or appUrl, apiUrl and allowed';
    await expect(runStandIn({ specs: {} })).rejects.toThrow(needs);
    await expect(runStandIn({ specs: {}, appUrl: 'http://127.0.0.1:1', apiUrl: 'http://127.0.0.1:1' })).rejects.toThrow(
      needs,
    );
    await expect(runStandIn({ specs: {}, apiUrl: 'http://127.0.0.1:1', allowed: [] })).rejects.toThrow(needs);
    const unreachable = await startAppStandIn('http://127.0.0.1:1');
    try {
      expect((await fetch(`${unreachable.url}/`)).status).toBe(502);
    } finally {
      await unreachable.close();
    }
  });

  test('dev, stg and prd take their addresses from scripts/build.sh, their own switch set and their own files', () => {
    const expected = {
      dev: ['https://dev-app.dfx.swiss', 'https://dev.api.dfx.swiss'],
      stg: ['https://stg-app.dfx.swiss', 'https://stg.api.dfx.swiss'],
      prd: ['https://app.dfx.swiss', 'https://api.dfx.swiss'],
    };
    for (const environment of REAL_ENVIRONMENTS) {
      // Resolving reads the versioned files only; nothing is sent.
      const run = resolveEnvironmentRun({ E2E_RUN_ENVIRONMENT: environment });
      expect([run.appUrl, run.apiUrl]).toEqual(expected[environment]);
      expect(run.switchSet).toBe(environment);
      expect(run.requireHttps).toBe(true);
      expect(run.readsOnly, `${environment} only reads`).toBe(environment !== 'dev');
      // The files test-environments.json switches on for it, whatever they are today, and the environment's own list.
      expect(run.specs).toEqual(selectedSpecs(loadRunTestEnvironments().entries, environment));
      expect(run.allowed).toEqual(loadAllowedRequests()[environment]);
    }
  });

  test('tokens, cookies, authorization headers and sensitive query values never reach the log', () => {
    expect(redactUrl('https://user:pw@app.dfx.swiss/login?session=abc&lang=en&code=1#frag')).toBe(
      'https://app.dfx.swiss/login?session=%5Bremoved%5D&lang=en&code=%5Bremoved%5D',
    );
    // A parameter name in brackets, also encoded, is sensitive by name too.
    expect(
      redactUrl('https://example.test/login?auth[token]=private&auth%5Bkey%5D=private&token[]=private&lang=en'),
    ).toBe(
      'https://example.test/login?auth%5Btoken%5D=%5Bremoved%5D&auth%5Bkey%5D=%5Bremoved%5D&token%5B%5D=%5Bremoved%5D&lang=en',
    );
    const text = redactText(
      'Authorization: Bearer abc.def.ghi cookie=sid=1 at https://api.dfx.swiss/v1/x?otp=99 eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOjF9.sig',
    );
    for (const secret of ['abc.def.ghi', 'sid=1', 'otp=99', 'eyJhbGciOiJIUzI1NiJ9']) expect(text).not.toContain(secret);
    // A step title names a relative address: free text, so everything from the sensitive name on goes.
    expect(redactText('GET "/v1/read?token=abc&lang=en"')).toBe('GET "/v1/read?token=[removed]');
    // An absolute address before the end is redacted by name (no user name, password or fragment); a sensitive name
    // inside one ends the text there; a status name that is not sensitive stays.
    expect(redactText('see https://user:pw@example.test/a?lang=en#frag then token=abc, more')).toBe(
      'see https://example.test/a?lang=en then token=[removed]',
    );
    expect(redactText('request failed, status: 500, see https://example.test/a?otp=1&lang=en')).toBe(
      'request failed, status: 500, see https://example.test/a?otp=[removed]',
    );
    for (const text of [
      'see https://user:abc-secret@example.test/a?token=x',
      'see https://example.test/a?token:abc-secret',
      'see https://example.test/a?x=token=abc-secret',
      'see https://example.test/a?token="abc-secret"',
      'see https://example.test/a?token=Bearer abc-secret',
    ]) {
      expect(redactText(text), text).not.toContain('abc-secret');
    }
  });

  test('from the first sensitive name with a separator, the rest of a free text never reaches the log', () => {
    // [text, secret, what is logged]: every example collected so far.
    const cases: Array<[string, string, string]> = [
      ['{"tokens":["abc-secret"]}', 'abc-secret', '{"tokens":[removed]'],
      ['{"token":{"value":"abc-secret"}}', 'abc-secret', '{"token":[removed]'],
      [JSON.stringify(JSON.stringify({ token: 'abc-secret' })), 'abc-secret', '"{\\"token\\":[removed]'],
      ['token: "abc-secret', 'abc-secret', 'token: [removed]'],
      ['password: correct horse battery', 'correct horse battery', 'password: [removed]'],
      ['token => abc-secret', 'abc-secret', 'token => [removed]'],
      ['secret=<abc-secret>', 'abc-secret', 'secret=[removed]'],
      ['session: [abc-secret]', 'abc-secret', 'session: [removed]'],
      ['Error: session=AbcPinXyz0123456789qwerty= expired', 'AbcPinXyz0123456789qwerty', 'Error: session=[removed]'],
      ['/login?token=abcKEYdef=&lang=en', 'abcKEYdef', '/login?token=[removed]'],
      ['Warning: /login?token=private&lang=en', 'private', 'Warning: /login?token=[removed]'],
      ['Auth: otp = 123456', '123456', 'Auth: [removed]'],
      ['Authentication: token="private value"', 'private value', 'Authentication: [removed]'],
      [JSON.stringify({ password: 'foo"secret' }), 'foo', '{"password":[removed]'],
      ['Error: otp=123456', '123456', 'Error: otp=[removed]'],
      ['Error: token=example', 'example', 'Error: token=[removed]'],
      ['Error: password: 987654', '987654', 'Error: password: [removed]'],
      ["failed with token: 'private value'", 'private value', 'failed with token: [removed]'],
      ['TypeError: sessionId = abc-1 at load', 'abc-1', 'TypeError: sessionId = [removed]'],
      ['auth: Bearer private', 'private', 'auth: [removed]'],
      ['header Bearer private', 'private', 'header Bearer [removed]'],
      ['login with Basic dXNlcjpwYXNz', 'dXNlcjpwYXNz', 'login with Basic [removed]'],
      ['pin: 1234', '1234', 'pin: [removed]'],
      ['code=404', '404', 'code=[removed]'],
      ['fill the one-time code otp=123456', '123456', 'fill the one-time code otp=[removed]'],
      ['Error: login failed {"otp": 123456, "token": 42}', '123456', 'Error: login failed {"otp": [removed]'],
      ['password: 987654, code=123456, pin: 1234', '987654', 'password: [removed]'],
      ['Cookie: first=a; sid=private-value', 'private-value', 'Cookie: [removed]'],
      ['Set-Cookie: sid=private-value; Path=/; HttpOnly', 'private-value', 'Set-Cookie: [removed]'],
      ['sent {"cookie": "first=a; sid=private-value"}', 'private-value', 'sent {"cookie": [removed]'],
      ['Authorization: Basic dXNlcjpwYXNz', 'dXNlcjpwYXNz', 'Authorization: [removed]'],
      ['X-Api-Key: abc-secret', 'abc-secret', 'X-Api-Key: [removed]'],
      ['auth.token=abc-secret', 'abc-secret', 'auth.token=[removed]'],
      ['token:\tabc-secret', 'abc-secret', 'token:\t[removed]'],
      ['`token`: `abc-secret`', 'abc-secret', '`token`: [removed]'],
      ['%22token%22:%22abc-secret%22', 'abc-secret', '%22token%22:[removed]'],
      ['%22token%22%3A%22abc-secret%22', 'abc-secret', '%22token%22%3A[removed]'],
      // A name in brackets, also encoded.
      ['GET /login?auth[token]=private&lang=en', 'private', 'GET /login?auth[token]=[removed]'],
      ['GET /login?auth%5Btoken%5D=private&lang=en', 'private', 'GET /login?auth%5Btoken%5D=[removed]'],
      ['GET /login?auth%5btoken%5d=private&lang=en', 'private', 'GET /login?auth%5btoken%5d=[removed]'],
      ['token[]=private', 'private', 'token[]=[removed]'],
      [
        'Error: stand-in page error otp=123456 token=abc-secret auth: Bearer abc-secret',
        'abc-secret',
        'Error: stand-in page error otp=[removed]',
      ],
    ];
    for (const [text, secret, logged] of cases) {
      const redacted = redactText(text);
      expect(redacted, text).not.toContain(secret);
      expect(redacted, text).toBe(logged);
    }
    // A status name that is not sensitive keeps its number.
    expect(redactText('request failed, status: 500')).toBe('request failed, status: 500');
  });

  test('a failed check of the test customer keeps its reason in the log, and a secret after it does not', () => {
    // The form of the messages of fixtures/test-customer.ts: a comma after the path. Each path holds a sensitive word
    // (`sig`, `iban`, `mail`); with a colon behind it the reason was cut.
    for (const message of [
      'GET /v1/auth/signMessage, status',
      'POST /v1/auth/signIn, status (404 without an account)',
      'POST /v1/auth/signIn, a session',
      'GET /v1/buy/personalIban, a list',
      'GET /v1/transaction/unassigned, status',
      'GET /v1/mailPreference, the choice',
      'GET /v1/transaction/unassigned, an answer of the tested API',
      'GET /v1/buy/personalIban, an answer through a redirect',
      "GET /v1/asset, the app's request carries includePrivate=true",
    ]) {
      const failure = `Error: ${message}\n\nexpect(received).toBe(expected) // Object.is equality\n\nExpected: 200\nReceived: 503`;
      expect(redactText(failure)).toBe(failure);
      for (const name of ['accessToken', 'signature', 'key', 'Authorization']) {
        expect(redactText(`${failure}\n${name}: abc-secret`)).toBe(`${failure}\n${name}: [removed]`);
      }
    }
    expect(redactText('GET /v1/auth/signMessage: status')).toBe('GET /v1/auth/signMessage: [removed]');
  });

  test('a redirect is refused for a request with any credential header, and the reason names the header without its value', () => {
    expect(CREDENTIAL_HEADERS).toEqual(['authorization', 'proxy-authorization', 'cookie', 'x-kyc-code', 'x-api-key']);
    for (const name of ['Authorization', 'proxy-authorization', 'cookie', 'X-Kyc-Code', 'x-api-key']) {
      const reason = credentialRedirect(307, { accept: '*/*', [name]: 'abc-secret' });
      expect(reason, name).toContain(`(status 307), and the request carries a credential (${name.toLowerCase()})`);
      expect(reason, name).not.toContain('abc-secret');
      // The reason survives the redaction of the log behind an address that ends in a sensitive word.
      const logged = `blocked GET https://api.example.test/v1/buy/personalIban, ${reason}`;
      expect(redactText(logged), name).toBe(logged);
    }
    expect(credentialRedirect(302, { 'x-kyc-code': 'a', authorization: 'b' })).toContain('(x-kyc-code, authorization)');
    expect(credentialRedirect(302, { accept: '*/*', 'x-client': 'app', referer: 'https://a.test/' })).toBeUndefined();
  });

  test("the blockchains of the PDF and the personal IBANs need whole entries, and no message holds an entry's value", () => {
    const messageOf = (check: () => void): string => {
      try {
        check();
        return 'passed';
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect(messageOf(() => expectPdfBlockchains(['Ethereum', 'Bitcoin']))).toBe('passed');
    for (const body of [undefined, {}, []]) {
      expect(messageOf(() => expectPdfBlockchains(body))).toContain('blockchains, a list with entries');
    }
    for (const body of [[null], ['Ethereum', ' '], [{ name: 'abc-secret' }], ['abc-secret', 1]]) {
      const message = messageOf(() => expectPdfBlockchains(body));
      expect(message).toContain('GET /v1/balance/pdf/blockchains, entries that name no blockchain');
      expect(message).not.toContain('abc-secret');
    }

    const whole = { id: 1, iban: 'abc-secret', currency: 'CHF', bank: 'A bank', active: true, acceptsPayments: true };
    expect(messageOf(() => expectPersonalIbans([]))).toBe('passed');
    expect(messageOf(() => expectPersonalIbans([whole, { ...whole, id: 2, active: false }]))).toBe('passed');
    expect(messageOf(() => expectPersonalIbans({}))).toContain('personalIban, a list');
    const without = Object.keys(whole).map((name) => ({ ...whole, [name]: undefined }));
    for (const entry of [{}, null, 'abc-secret', ...without]) {
      const message = messageOf(() => expectPersonalIbans([whole, entry]));
      expect(message).toContain('GET /v1/buy/personalIban, entries without their fields');
      expect(message).not.toContain('abc-secret');
    }
    for (const change of [{ id: '1' }, { iban: '' }, { currency: 1 }, { bank: {} }, { active: 'true' }]) {
      const message = messageOf(() => expectPersonalIbans([{ ...whole, ...change }]));
      expect(message).toContain('GET /v1/buy/personalIban, entries with a field of another type');
      expect(message).not.toContain('abc-secret');
    }
  });

  test('no generated sensitive name with a separator keeps its value in the log', () => {
    // A seeded generator (mulberry32): the same combinations in every run.
    let seed = 2359;
    const next = (): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
    const words = [
      'token',
      'session',
      'secret',
      'password',
      'otp',
      'pin',
      'code',
      'sig',
      'key',
      'auth',
      'jwt',
      'cookie',
      'mail',
      'credential',
      'iban',
      'address',
      'invite',
    ];
    const casings = [
      (word: string) => word,
      (word: string) => word.toUpperCase(),
      (word: string) => word[0].toUpperCase() + word.slice(1),
    ];
    const before = ['', 'x-', 'api', 'user_', 'my.', 'X-Api-', 'data[', 'data%5B', 'data%5b'];
    const after = ['', 's', 'Id', '_value', '-x', '.v', ']', '[]', '[v]', '%5D', '%5B%5D', '%5bv%5d'];
    const quotes = ['', '"', "'", '`', '\\"', '%22'];
    const separators = ['=', ':', '=>', '%3A', '%3D'];
    const spaces = ['', ' ', '\t', '  ', ' \t '];
    const prefixes = [
      '',
      'Error: ',
      'TypeError: failed at load ',
      'GET /v1/read?',
      'see https://example.test/a?',
      '{',
      '[{',
      'warning [x] ',
      'status: 500, ',
      'see https://example.test/a?lang=en then ',
    ];
    const values = (secret: string): string[] => [
      secret,
      `"${secret}"`,
      `'${secret}'`,
      `\`${secret}\``,
      `[${secret}]`,
      `<${secret}>`,
      `{"v":"${secret}"}`,
      `Bearer ${secret}`,
      `${secret}= expired`,
      `${secret} and more`,
      `\\"${secret}\\"`,
      `%22${secret}%22`,
    ];
    for (let i = 0; i < 2000; i++) {
      const secret = `Zq${Math.floor(next() * 1e9).toString(36)}Xw`;
      const quote = pick(quotes);
      const name = `${pick(before)}${pick(casings)(pick(words))}${pick(after)}`;
      const text = `${pick(prefixes)}${quote}${name}${quote}${pick(spaces)}${pick(separators)}${pick(spaces)}${pick(values(secret))}`;
      expect(redactText(text), text).not.toContain(secret);
    }
  });

  test('slow is decided on the measured time, before it is rounded for the log', () => {
    const timed = (total: number): Record<string, unknown> =>
      requestRecord({
        source: 'request',
        method: 'GET',
        url: 'http://127.0.0.1:1/v1/read',
        total,
        timing: 'total-only',
        outcome: 'finished',
      });
    expect(timed(SLOW_MS - 0.04)).toMatchObject({ total_ms: SLOW_MS, slow: false });
    expect(timed(SLOW_MS)).toMatchObject({ total_ms: SLOW_MS, slow: false });
    expect(timed(SLOW_MS + 0.04)).toMatchObject({ total_ms: SLOW_MS, slow: true });
  });

  test('the time above which a request is slow is the default maximum of scripts/test-runs/entries.js', () => {
    expect(SLOW_MS).toBe(500);
    expect(defaultMaximum('// text\nconst DEFAULT_MAX_MS = 750;\n')).toBe(750);
    expect(() => defaultMaximum('const OTHER_MS = 500;\n')).toThrow('has no line "const DEFAULT_MAX_MS');
  });

  test('an incomplete test log is named', () => {
    expect(checkTestLog(undefined).problems).toEqual(['no log of the request guard']);
    const guard = JSON.stringify({ type: 'guard' });
    expect(checkTestLog(`${guard}\n{"type":"request","method":"GET"}\n`).problems).toEqual([
      'the log does not end with its complete line',
      `a request line has the keys type,method, not ${REQUEST_KEYS.join(',')}`,
    ]);
    expect(checkTestLog(`${guard}\n${JSON.stringify({ type: 'complete', records: 3 })}\n`).problems).toEqual([
      'the complete line counts 3 lines, the log has 0',
    ]);
  });
});

test.describe('the run mode against a local stand-in', () => {
  let standIn: StandIn;

  test.beforeAll(async () => {
    standIn = await startStandIn();
  });

  test.afterAll(async () => {
    await standIn.close();
  });

  test.beforeEach(() => {
    test.setTimeout(150_000);
    standIn.hits.length = 0;
  });

  const runLine = (lines: Array<Record<string, unknown>>): Record<string, unknown> | undefined =>
    lines.find((line) => line.type === 'run');

  test('a run without an environment name stops before anything is sent', async () => {
    const result = await runStandIn({
      standIn,
      specs: { 'reads.check.ts': true },
      env: { E2E_RUN_ENVIRONMENT: undefined },
    });
    expect(result.status, result.stderr).not.toBe(0);
    expect(result.stderr).toContain(MISSING_ENVIRONMENT);
    expect(standIn.hits).toEqual([]);
  });

  test('a run with nothing switched on says so and ends with its own exit code', async () => {
    const result = await runStandIn({ standIn, specs: { 'reads.check.ts': false } });
    expect(result.status, result.stderr).toBe(NOTHING_SWITCHED_ON_EXIT_CODE);
    expect(result.stderr).toContain('Nothing is switched on for stand-in');
    expect(runLine(result.lines)).toMatchObject({
      type: 'run',
      environment: 'stand-in',
      result: 'nothing_switched_on',
    });
    expect(standIn.hits).toEqual([]);
  });

  test('a passing run logs the run, each step and each request, without secrets', async () => {
    const result = await runStandIn({ standIn, specs: { 'reads.check.ts': true } });
    const run = runLine(result.lines);
    // The problems first: a failure names what failed the run, not only its exit code.
    expect(run?.problems, result.stderr).toEqual([]);
    expect(result.status, result.stderr).toBe(0);
    expect(
      result.lines.filter((line) => line.type === 'not-json'),
      'stdout holds JSON lines only',
    ).toEqual([]);
    expect(result.stdout).not.toContain(STAND_IN_SECRET);

    expect(run).toMatchObject({
      environment: 'stand-in',
      result: 'passed',
      app_version: { version: '0.0.0-stand-in', commit: STAND_IN_COMMIT },
      api_version: { frontApiCommit: STAND_IN_COMMIT, backendCommit: STAND_IN_COMMIT },
      problems: [],
    });
    for (const key of ['run', 'start', 'end', 'duration_ms']) expect(run?.[key], key).toBeDefined();
    expect(
      result.lines.every((line) => line.run === run?.run),
      'every line carries the run id',
    ).toBe(true);
    expect(result.lines.filter((line) => line.type === 'step').length).toBeGreaterThan(0);
    for (const step of result.lines.filter((line) => line.type === 'step')) {
      expect(Object.keys(step)).toEqual([
        'run',
        'type',
        'test',
        'name',
        'category',
        'start',
        'duration_ms',
        'result',
        'error',
      ]);
    }

    const requests = result.lines.filter((line) => line.type === 'request');
    for (const request of requests) expect(Object.keys(request)).toEqual(['run', 'test', ...REQUEST_KEYS]);
    const fromTest = requests.filter((line) => line.source === 'request');
    expect(fromTest.map((line) => line.url)).toEqual([
      `${standIn.url}/v1/read?token=%5Bremoved%5D&lang=en`,
      `${standIn.url}/v1/slow`,
    ]);
    for (const line of fromTest) {
      expect(line).toMatchObject({ method: 'GET', status: 200, outcome: 'finished', timing: 'total-only' });
      // The request fixture gives no phase times: null, never 0 or an estimate.
      expect([line.connect_ms, line.wait_ms, line.download_ms]).toEqual([null, null, null]);
      expect(typeof line.total_ms).toBe('number');
      expect(typeof line.size).toBe('number');
    }
    expect(fromTest[1].slow, 'a request above SLOW_MS is marked, the run does not fail on it').toBe(true);
    expect(requests.filter((line) => line.source === 'fetch')).toEqual([
      expect.objectContaining({ method: 'GET', url: `${standIn.url}/v1/read`, status: 200, outcome: 'finished' }),
    ]);
    // Exactly one line per version GET.
    expect(
      requests
        .filter((line) => line.source === 'reporter')
        .map((line) => `${String(line.outcome)} ${String(line.status)} ${String(line.url)}`)
        .sort(),
    ).toEqual([`finished 200 ${standIn.url}/version`, `finished 200 ${standIn.url}/version.json`]);
  });

  test('ws never loads its optional native modules in a run, also where a node_modules above e2e-stack has them', async () => {
    // The repository root installs bufferutil and utf-8-validate, and Node finds them above e2e-stack. Their stand-ins
    // here are found through NODE_PATH and load a native file through process.dlopen, as node-gyp-build does; a mark
    // records every time ws asks for one of them in a test worker.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'native-stand-in-'));
    const marks = path.join(dir, 'marks');
    fs.writeFileSync(marks, '');
    for (const name of ['bufferutil', 'utf-8-validate']) {
      fs.mkdirSync(path.join(dir, 'modules', name), { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'modules', name, 'index.js'),
        `process.dlopen({ exports: {} }, ${JSON.stringify(path.join(dir, `${name}.node`))});\n`,
      );
    }
    const marker = path.join(dir, 'mark.cjs');
    fs.writeFileSync(
      marker,
      [
        "const Module = require('module');",
        'const load = Module._load;',
        'Module._load = function (request, ...rest) {',
        "  if ((request === 'bufferutil' || request === 'utf-8-validate') && (process.env.TEST_WORKER_INDEX !== undefined || process.env.MARK_ALWAYS))",
        `    require('fs').appendFileSync(${JSON.stringify(marks)}, request + '\\n');`,
        '  return load.call(this, request, ...rest);',
        '};',
      ].join('\n'),
    );
    const NODE_PATH = path.join(dir, 'modules');
    try {
      // Without ws's switches, Playwright's ws asks for bufferutil when it loads: the check below is not empty.
      await new Promise<void>((resolve, reject) =>
        execFile(
          process.execPath,
          ['--require', marker, '-e', `require(${JSON.stringify(require.resolve('playwright-core/lib/utilsBundle'))})`],
          { env: { PATH: process.env.PATH, NODE_PATH, MARK_ALWAYS: '1' } },
          (error) => (error ? reject(error) : resolve()),
        ),
      );
      expect(fs.readFileSync(marks, 'utf8')).toContain('bufferutil');
      fs.writeFileSync(marks, '');

      const result = await runStandIn({
        standIn,
        specs: { 'reads.check.ts': true },
        env: {
          NODE_PATH,
          NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require ${JSON.stringify(marker)}`.trim(),
        },
      });
      expect(runLine(result.lines)?.problems, result.stderr).toEqual([]);
      expect(result.status, result.stderr).toBe(0);
      expect(fs.readFileSync(marks, 'utf8'), 'what ws asked for in the test worker').toBe('');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a request still running when the test ends is waited for and logged, so no line is missing', async () => {
    const result = await runStandIn({ standIn, specs: { 'delayed.check.ts': true } });
    expect(runLine(result.lines)?.problems, result.stderr).toEqual([]);
    expect(result.status, result.stderr).toBe(0);
    const delayed = result.lines.filter((line) => line.type === 'request' && String(line.url).includes('/v1/delayed'));
    // The stand-in answers 500 ms after the test body ended: the line has the answer.
    expect(delayed.filter((line) => line.source === 'fetch')).toEqual([
      expect.objectContaining({ url: `${standIn.url}/v1/delayed`, status: 200, outcome: 'finished' }),
    ]);
    expect(delayed.filter((line) => line.source === 'request')).toEqual([
      expect.objectContaining({ url: `${standIn.url}/v1/delayed?via=request` }),
    ]);
  });

  test('a version that cannot be read is logged once per GET and fails the run', async () => {
    const versions = (host: string): AllowedRequest[] => [
      { method: 'GET', host, path: '/version.json', why: 'the app version' },
      { method: 'GET', host, path: '/version', why: 'the API version' },
    ];
    const allowed = [
      ...standInReads(standIn.host),
      ...versions(standIn.broken.host),
      ...versions(standIn.unreachable.host),
    ];
    const versionLines = (run: StandInRun): string[] =>
      run.lines
        .filter((line) => line.type === 'request' && line.source === 'reporter')
        .map((line) => `${String(line.outcome)} ${String(line.status)} ${String(line.url)}`)
        .sort();
    const specs = { 'quiet.check.ts': true };

    // The app answers 200 without JSON, the API answers 503.
    const broken = standIn.broken.url;
    const answered = await runStandIn({ standIn, specs, allowed, appUrl: broken, apiUrl: broken });
    expect(answered.status, answered.stderr).toBe(1);
    expect(versionLines(answered)).toEqual([`finished 200 ${broken}/version.json`, `finished 503 ${broken}/version`]);
    const answeredRun = runLine(answered.lines);
    expect(answeredRun).toMatchObject({ result: 'failed', tests: { passed: 1 }, app_version: null, api_version: null });
    const answeredProblems = (answeredRun?.problems as string[]).join('\n');
    expect(answeredProblems).toContain(`no app version: GET ${broken}/version.json answered no JSON`);
    expect(answeredProblems).toContain(`no API version: GET ${broken}/version answered 503`);

    // Nothing listens at the API's address.
    const unreachable = standIn.unreachable.url;
    const failed = await runStandIn({ standIn, specs, allowed, apiUrl: unreachable });
    expect(failed.status, failed.stderr).toBe(1);
    expect(versionLines(failed)).toEqual([
      `failed null ${unreachable}/version`,
      `finished 200 ${standIn.url}/version.json`,
    ]);
    const failedRun = runLine(failed.lines);
    expect(failedRun).toMatchObject({ result: 'failed', app_version: { commit: STAND_IN_COMMIT }, api_version: null });
    expect((failedRun?.problems as string[]).join('\n')).toContain(
      `no API version: GET ${unreachable}/version failed: `,
    );

    // 200 with JSON that names no commit: `{}`, `[]`, an empty commit, an unrelated object.
    const withVersions = (server: { host: string }): AllowedRequest[] => [
      ...standInReads(standIn.host),
      ...versions(server.host),
    ];
    for (const [server, appWhy, apiWhy] of [
      [standIn.empty, 'answered no commit', 'answered no JSON object'],
      [standIn.unrelated, 'answered no commit', 'answered no commit'],
    ] as const) {
      const run = await runStandIn({
        standIn,
        specs,
        allowed: withVersions(server),
        appUrl: server.url,
        apiUrl: server.url,
      });
      expect(run.status, run.stderr).toBe(1);
      expect(versionLines(run)).toEqual([
        `finished 200 ${server.url}/version`,
        `finished 200 ${server.url}/version.json`,
      ]);
      const line = runLine(run.lines);
      expect(line).toMatchObject({ result: 'failed', tests: { passed: 1 }, app_version: null, api_version: null });
      expect(line?.problems).toEqual(
        expect.arrayContaining([
          `no app version: GET ${server.url}/version.json ${appWhy}`,
          `no API version: GET ${server.url}/version ${apiWhy}`,
        ]),
      );
    }
  });

  test('a request with maxRetries is refused, and a reset connection is logged once, not retried', async () => {
    const result = await runStandIn({ standIn, specs: { 'retries.check.ts': true } });
    expect(result.status, result.stderr).toBe(1);
    // The test's own assertions passed; the guard failed it for the refused request.
    const error = String(result.lines.find((line) => line.type === 'test')?.error);
    expect(error).toContain('The request guard of stand-in stopped requests');
    expect(error).not.toContain('expect(');
    expect(
      result.lines
        .filter((line) => line.type === 'request' && line.source === 'request')
        .map((line) => `${String(line.outcome)} ${String(line.url)}`),
    ).toEqual([`blocked ${standIn.url}/v1/reset`, `failed ${standIn.url}/v1/reset`]);
    expect((runLine(result.lines)?.problems as string[]).join('\n')).toContain(
      `blocked GET ${standIn.url}/v1/reset: maxRetries 2 is not allowed`,
    );
    // The refused one never left, and the reset one was sent once: no retry.
    expect(standIn.hits.filter((hit) => hit === 'GET /v1/reset')).toEqual(['GET /v1/reset']);
  });

  test('a run signs the test customer in once: after a failed test its retry and the next test fail without a request', async () => {
    const key = randomPrivateKey();
    const signer = evmSigner(key);
    const signature = signer.signMessage(signInMessage('stand-in', signer.address));
    const first = 'sign-in-once.check.ts > the first test signs in and fails';
    const next = 'sign-in-once.check.ts > the next test needs the customer';
    const ask = { method: 'GET', host: standIn.host, path: '/v1/auth/signMessage', why: 'the sign-in message' };
    const signIn = { method: 'POST', host: standIn.host, path: '/v1/auth/signIn', why: 'the sign-in' };
    for (const [extra, hits, failure] of [
      // The sign-in succeeds and the test fails after it.
      [[ask, signIn], ['GET /v1/auth/signMessage', 'POST /v1/auth/signIn'], 'a failure after the sign-in'],
      // The sign-in itself fails (the list lacks it): it counts as the run's one try all the same.
      [[ask], ['GET /v1/auth/signMessage'], 'Blocked POST'],
    ] as const) {
      standIn.hits.length = 0;
      const result = await runStandIn({
        standIn,
        specs: { 'sign-in-once.check.ts': true },
        allowed: [...standInReads(standIn.host), ...extra],
        // As on prd: the claimed sign-in is the one write that passes.
        readsOnly: true,
        env: { E2E_STAND_IN_CUSTOMER_KEY: key },
      });
      expect(result.status, result.stderr).toBe(1);
      // Four attempts in four workers, none of them green, and only the first one sent anything.
      const tests = result.lines.filter((line) => line.type === 'test');
      expect(
        tests.map((line) => line.result),
        result.stderr,
      ).toEqual(['failed', 'failed', 'failed', 'failed']);
      const names = tests.map((line) => String(line.test).replace(/^stand-in > /, ''));
      expect(names[0]).toBe(first);
      expect(names.sort(), 'each test and its retry').toEqual([first, first, next, next]);
      expect(String(tests[0].error)).toContain(failure);
      for (const line of tests.slice(1)) {
        expect(String(line.error)).toContain(
          'The test customer is not signed in again, this run used its one sign-in in "',
        );
        expect(String(line.error)).toContain(
          `${first}" and a failed test ended that worker. Each sign-in is stored, so a run makes at most one. This ` +
            'test sent nothing and checked nothing; the next run checks it.',
        );
      }
      expect(standIn.hits.filter((hit) => hit.includes('/v1/auth/'))).toEqual(hits);
      expect(result.lines.filter((line) => line.type === 'request' && line.source === 'request')).toHaveLength(2);

      // No key, signature or session in the marker, the log or the output.
      const markers = path.join(path.dirname(result.outputDir), SIGN_IN_MARKERS);
      const files = fs.readdirSync(markers);
      expect(files, 'one marker per run').toHaveLength(1);
      const marker = fs.readFileSync(path.join(markers, files[0]), 'utf8');
      expect(Object.keys(JSON.parse(marker) as object)).toEqual(['run', 'test', 'time']);
      for (const text of [marker, result.stdout, result.stderr]) {
        for (const secret of [key, key.slice(2), signature, STAND_IN_SECRET]) {
          expect(text.includes(secret), 'a secret of the sign-in').toBe(false);
        }
      }
    }
  });

  test('a run that overlaps another one in the same output directory signs the test customer in once all the same', async () => {
    test.setTimeout(180_000);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sign-in-overlap-'));
    const release = path.join(dir, 'release');
    const signIns = (): number => standIn.hits.filter((hit) => hit === 'POST /v1/auth/signIn').length;
    const start = (env: Record<string, string>): Promise<StandInRun> =>
      runStandIn({
        standIn,
        specs: { 'sign-in-once.check.ts': true },
        allowed: [
          ...standInReads(standIn.host),
          { method: 'GET', host: standIn.host, path: '/v1/auth/signMessage', why: 'the sign-in message' },
          { method: 'POST', host: standIn.host, path: '/v1/auth/signIn', why: 'the sign-in' },
        ],
        readsOnly: true,
        // Both runs use one output directory, as all runs against the same environment do.
        outputDir: path.join(dir, 'output'),
        env: { E2E_STAND_IN_CUSTOMER_KEY: randomPrivateKey(), ...env },
      });
    standIn.hits.length = 0;
    try {
      // The first run signs in and waits in its first test; the second one starts, signs in and ends meanwhile.
      const first = start({ E2E_STAND_IN_RELEASE: release });
      await expect.poll(signIns, { timeout: 45_000 }).toBe(1);
      const second = await start({});
      expect(signIns(), second.stderr).toBe(2);
      // Only now the first run's test fails, and its next workers ask for the customer again.
      fs.writeFileSync(release, '');
      const runs = [await first, second];
      expect(signIns(), 'one sign-in per run').toBe(2);
      for (const { status, lines, stderr } of runs) {
        expect(status, stderr).toBe(1);
        const errors = lines.filter((line) => line.type === 'test').map((line) => String(line.error));
        expect(errors, stderr).toHaveLength(4);
        expect(errors[0]).toContain('a failure after the sign-in');
        for (const error of errors.slice(1)) expect(error).toContain('this run used its one sign-in in "');
      }
    } finally {
      fs.writeFileSync(release, '');
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('two overlapping runs each take their own sign-in once, whatever the start of the other one empties', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sign-in-marker-'));
    const output = path.join(dir, 'output');
    // Started in the same millisecond: still two runs.
    const now = Date.now();
    const [a, b] = [newRunId(now, randomUUID()), newRunId(now, randomUUID())];
    // The worst a start could do: the whole output directory of the environment is gone.
    const runnerStarts = (): void => fs.rmSync(output, { recursive: true, force: true });
    try {
      runnerStarts();
      claimSignIn(output, a, 'a test of A');
      runnerStarts();
      claimSignIn(output, b, 'a test of B');
      expect(() => claimSignIn(output, a, 'the next test of A')).toThrow('used its one sign-in in "a test of A"');
      expect(() => claimSignIn(output, b, 'the next test of B')).toThrow('used its one sign-in in "a test of B"');
      // A refused claim changes nothing for the other run, and neither does a third start.
      runnerStarts();
      expect(() => claimSignIn(output, a, 'the next test of A')).toThrow('in "a test of A"');
      expect(() => claimSignIn(output, b, 'the next test of B')).toThrow('in "a test of B"');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a marker that says nothing counts as a taken sign-in, and only markers of runs older than a day are removed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sign-in-marker-'));
    const output = path.join(dir, 'output');
    const now = Date.now();
    const idAt = (start: number): string => newRunId(start, randomUUID());
    try {
      const run = idAt(now);
      const marker = signInMarker(output, run);
      fs.mkdirSync(path.dirname(marker));
      for (const text of ['', '{not json', 'null', '[]', '{"run":"a run"}', '{"test":1}']) {
        fs.writeFileSync(marker, text);
        expect(() => claimSignIn(output, run, 'the next test'), text).toThrow('cannot be read');
        expect(fs.readFileSync(marker, 'utf8')).toBe(text);
      }
      // A marker that is no file, and a directory that cannot be made: no sign-in either.
      fs.rmSync(marker);
      fs.mkdirSync(marker);
      expect(() => claimSignIn(output, run, 'the next test')).toThrow('cannot be read');
      fs.writeFileSync(path.join(dir, 'file'), '');
      expect(() => claimSignIn(path.join(dir, 'file', 'output'), run, 'the next test')).toThrow();

      // Kept: a run of exactly a day ago, and what is not named after a run. Removed: a run older than that.
      const kept = idAt(now - SIGN_IN_MARKER_KEPT_MS);
      const old = idAt(now - SIGN_IN_MARKER_KEPT_MS - 1);
      claimSignIn(output, kept, 'a test of a day ago', now);
      fs.writeFileSync(signInMarker(output, old), '{"test":"an old test"}');
      fs.writeFileSync(signInMarker(output, 'notes'), '{}');
      const next = idAt(now);
      claimSignIn(output, next, 'a test', now);
      const names = [run, kept, 'notes', next].map((name) => `${name}.json`);
      expect(fs.readdirSync(path.dirname(marker)).sort()).toEqual(names.sort());
      // So the run whose marker is gone may not sign in again.
      expect(() => claimSignIn(output, old, 'the next test', now)).toThrow('started more than a day ago');
      expect(fs.existsSync(signInMarker(output, old))).toBe(false);

      // Without an ID of its own a run has no sign-in.
      for (const id of [undefined, '', String(now), `${now}-x`, `../${run}`]) {
        expect(() => runId({ [RUN_ID_ENV]: id }), String(id)).toThrow(RUN_ID_ENV);
      }
      expect(runId({ [RUN_ID_ENV]: run })).toBe(run);
      expect(() => claimSignIn(output, `../${run}`, 'a test')).toThrow('has no ID');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('in a run that only reads, a write of the list leaves only as the claimed request, once', async () => {
    standIn.hits.length = 0;
    const result = await runStandIn({
      standIn,
      specs: { 'unclaimed-write.check.ts': true },
      allowed: [
        ...standInReads(standIn.host),
        { method: 'POST', host: standIn.host, path: '/v1/auth/signIn', why: 'the sign-in' },
        { method: 'POST', host: standIn.host, path: '/v1/auth/other', why: 'another write' },
      ],
      readsOnly: true,
    });
    // Of eight writes the stand-in got the claimed one.
    expect(
      standIn.hits.filter((hit) => hit.startsWith('POST ')),
      result.stderr,
    ).toEqual(['POST /v1/auth/signIn']);
    expect(result.status, result.stderr).toBe(1);
    const errors = result.lines.filter((line) => line.type === 'test').map((line) => String(line.error));
    expect(errors).toHaveLength(2);
    for (const error of errors) {
      // The checks' own assertions hold; the guard fails each test for what it refused.
      expect(error).not.toContain('expect(');
      expect(error).toContain(`blocked POST ${standIn.url}/v1/auth/signIn, a write, and a run on stand-in sends reads`);
    }
  });

  test('a request still running when the end of the test stops waiting is logged unfinished and fails the run', async () => {
    // The stand-in answers /v1/delayed after 500 ms; the end of the test waits 100 ms here.
    const result = await runStandIn({ standIn, specs: { 'unfinished.check.ts': true }, settleLimitMs: 100 });
    expect(result.status, result.stderr).toBe(1);
    const fetchLines = result.lines.filter(
      (line) => line.type === 'request' && line.source === 'fetch' && String(line.url).includes('/v1/delayed'),
    );
    expect(fetchLines).toEqual([
      expect.objectContaining({
        url: `${standIn.url}/v1/delayed`,
        outcome: 'unfinished',
        status: null,
        reason: 'still running 100 ms after the test ended',
        start: expect.any(String),
        wait_ms: expect.any(Number),
      }),
    ]);
    // The line says when the request started and how long it had waited for an answer when the end stopped waiting.
    expect(fetchLines[0].wait_ms as number).toBeGreaterThanOrEqual(100);
    const run = runLine(result.lines);
    expect(run?.result).toBe('failed');
    expect((run?.problems as string[]).join('\n')).toContain(`unfinished GET ${standIn.url}/v1/delayed`);
    expect(String(result.lines.find((line) => line.type === 'test')?.error)).toMatch(
      new RegExp(
        `unfinished GET ${standIn.url.replace(/[.]/g, '\\.')}/v1/delayed: still running 100 ms after the test ended, no answer after \\d+ ms`,
      ),
    );
  });

  test('an answer that keeps trickling is ended at the limit for the whole request and logged timed_out', async () => {
    // /v1/trickle sends a byte every 100 ms, so the idle limit of the connection never comes; the guard's client waits
    // 1000 ms here instead of its own 30 s.
    standIn.hits.length = 0;
    const result = await runStandIn({ standIn, specs: { 'trickle.check.ts': true }, requestLimitMs: 1000 });
    // The check's own assertion (the fetch failed with the guard's reason) passed, and the run with it.
    expect(
      result.lines.find((line) => line.type === 'test'),
      result.stderr,
    ).toMatchObject({ result: 'passed' });
    expect(result.status, result.stderr).toBe(0);
    expect(result.lines.filter((line) => line.type === 'request' && String(line.url).includes('/v1/trickle'))).toEqual([
      expect.objectContaining({
        source: 'fetch',
        method: 'GET',
        url: `${standIn.url}/v1/trickle`,
        status: null,
        timing: 'none',
        outcome: 'timed_out',
        reason: 'no complete answer within 1000 ms',
      }),
    ]);
    // Sent once, and the guard closed the connection: the stand-in saw it end.
    await expect
      .poll(() => standIn.hits.filter((hit) => hit.endsWith(' /v1/trickle')))
      .toEqual(['GET /v1/trickle', 'CLOSED /v1/trickle']);
  });

  test('a request refused in the final afterAll is logged and fails the run, also when the hook catches it', async () => {
    const result = await runStandIn({ standIn, specs: { 'after-all.check.ts': true } });
    expect(result.status, result.stderr).toBe(1);
    expect(result.lines.find((line) => line.type === 'test')).toMatchObject({ result: 'passed' });
    expect(result.lines.filter((line) => line.type === 'request' && line.source === 'fetch')).toEqual([
      expect.objectContaining({
        test: null,
        method: 'DELETE',
        url: `${standIn.url}/v1/read`,
        outcome: 'blocked',
        reason: 'fetch outside a test',
      }),
    ]);
    const run = runLine(result.lines);
    expect(run).toMatchObject({ result: 'failed', tests: { passed: 1 } });
    expect((run?.problems as string[]).join('\n')).toContain(
      `after the last test: blocked DELETE ${standIn.url}/v1/read: fetch outside a test`,
    );
    // The refused request never left.
    expect(standIn.hits.filter((hit) => hit.startsWith('DELETE '))).toEqual([]);
  });

  test('a request fixture of a test used in the final afterAll is logged and fails the run', async () => {
    const result = await runStandIn({ standIn, specs: { 'cleanup.check.ts': true } });
    expect(result.status, result.stderr).toBe(1);
    expect(result.lines.find((line) => line.type === 'test')).toMatchObject({ result: 'passed' });
    expect(result.lines.filter((line) => line.type === 'request' && line.source === 'request')).toEqual([
      expect.objectContaining({
        test: null,
        method: 'DELETE',
        url: `${standIn.url}/v1/read`,
        outcome: 'blocked',
      }),
    ]);
    const run = runLine(result.lines);
    expect(run).toMatchObject({ result: 'failed', tests: { passed: 1 } });
    expect((run?.problems as string[]).join('\n')).toContain(
      `after the last test: blocked DELETE ${standIn.url}/v1/read: not in the allowed requests`,
    );
    // The refused request never left.
    expect(standIn.hits.filter((hit) => hit.startsWith('DELETE '))).toEqual([]);
  });

  test('the params of a request are part of the address that is checked and logged', async () => {
    const result = await runStandIn({ standIn, specs: { 'params.check.ts': true } });
    expect(runLine(result.lines)?.problems, result.stderr).toEqual([]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).not.toContain(STAND_IN_SECRET);
    expect(
      result.lines.filter((line) => line.type === 'request' && line.source === 'request').map((line) => line.url),
    ).toEqual([
      `${standIn.url}/v1/read?lang=en&page=2`,
      `${standIn.url}/v1/read?token=%5Bremoved%5D`,
      `${standIn.url}/v1/read?otp=%5Bremoved%5D`,
    ]);
  });

  test('a request outside the list is blocked before it leaves, and the run fails naming it', async () => {
    const result = await runStandIn({ standIn, specs: { 'blocked.check.ts': true } });
    expect(result.status, result.stderr).toBe(1);
    expect(standIn.hits, 'the stand-in never got the write').not.toContain('POST /v1/write');
    expect(standIn.hits).not.toContain('DELETE /v1/write');
    const blocked = result.lines.filter((line) => line.type === 'request' && line.outcome === 'blocked');
    const problemsOf = (lines: Array<Record<string, unknown>>): string =>
      ((runLine(lines)?.problems as string[] | undefined) ?? []).join('\n');
    expect(
      blocked.map((line) => `${String(line.source)} ${String(line.method)} ${String(line.url)}`),
      problemsOf(result.lines),
    ).toEqual([`request POST ${standIn.url}/v1/write`, `fetch DELETE ${standIn.url}/v1/write`]);
    const run = runLine(result.lines);
    expect(run?.result).toBe('failed');
    expect((run?.problems as string[]).join('\n')).toContain(`blocked POST ${standIn.url}/v1/write`);
    expect(result.lines.find((line) => line.type === 'test')?.error).toEqual(
      expect.stringContaining('The request guard of stand-in stopped requests'),
    );
  });

  test('a test without the guard leaves the log incomplete, and the run fails', async () => {
    const result = await runStandIn({ standIn, specs: { 'unguarded.check.ts': true } });
    expect(result.status, result.stderr).toBe(1);
    const run = runLine(result.lines);
    expect(run?.result).toBe('failed');
    expect((run?.problems as string[]).join('\n')).toContain('a test without the guard": no log of the request guard');
  });

  test('price-quote.spec.ts runs in the run mode where its list allows the quote, and is stopped where it does not', async () => {
    const reads = [
      { method: 'GET', host: standIn.host, path: '/version.json', why: 'the app version' },
      { method: 'GET', host: standIn.host, path: '/version', why: 'the API version' },
      { method: 'GET', host: standIn.host, path: '/v1/fiat', why: 'the currencies' },
      { method: 'GET', host: standIn.host, path: '/v1/asset', why: 'the assets' },
    ];
    const quote = { method: 'PUT', host: standIn.host, path: '/v1/buy/quote', why: 'test-only: the quote' };
    const specs = { 'price-quote.spec.ts': true };

    const passing = await runStandIn({ standIn, specs, specsDir: SPECS_DIR, allowed: [...reads, quote] });
    expect(runLine(passing.lines)?.problems, passing.stderr).toEqual([]);
    expect(passing.status, passing.stderr).toBe(0);
    expect(runLine(passing.lines)).toMatchObject({ result: 'passed', tests: { passed: 1 }, problems: [] });
    expect(standIn.hits).toContain('PUT /v1/buy/quote');

    // With the reads only, without the quote, which no list of allowed-requests.json names: the quote never leaves.
    standIn.hits.length = 0;
    const stopped = await runStandIn({ standIn, specs, specsDir: SPECS_DIR, allowed: reads });
    expect(stopped.status, stopped.stderr).toBe(1);
    expect(standIn.hits).not.toContain('PUT /v1/buy/quote');
    expect((runLine(stopped.lines)?.problems as string[]).join('\n')).toContain(
      `blocked PUT ${standIn.url}/v1/buy/quote`,
    );
  });

  test('a request that goes around the guard in Node is stopped before it leaves, and the run fails naming it', async () => {
    const result = await runStandIn({ standIn, specs: { 'bypass.check.ts': true } });
    expect(result.status, result.stderr).toBe(1);
    // Every address is on the stand-in's list: only the Node guard stopped them, and none reached the stand-in.
    expect(
      standIn.hits.filter((hit) => hit.includes('/v1/bypass/')),
      'nothing went around the guard',
    ).toEqual([]);
    // The check's own assertions passed: each attempt failed where it was made.
    const testLine = result.lines.find((line) => line.type === 'test');
    expect(String(testLine?.error)).toContain('The request guard of stand-in stopped requests');
    expect(String(testLine?.error)).not.toContain('expect(');
    const run = runLine(result.lines);
    expect(run?.result).toBe('failed');
    const problems = (run?.problems as string[]).join('\n');
    // The saved fetch at module level and in the test, the saved WebSocket and the http module without an import:
    // one refused connection each, and the child process.
    const connections = problems.match(/blocked a network connection to 127\.0\.0\.1:\d+/g) ?? [];
    expect(connections.length, problems).toBeGreaterThanOrEqual(4);
    expect(problems).toContain('blocked a child process: true');
    const nodeLines = result.lines.filter((line) => line.type === 'request' && line.source === 'node');
    expect(nodeLines.length).toBeGreaterThanOrEqual(5);
    for (const line of nodeLines) expect(line).toMatchObject({ outcome: 'blocked', method: null, timing: 'none' });
  });

  test('a relative request is checked and logged at the address its baseURL gives it', async () => {
    const result = await runStandIn({ standIn, specs: { 'base-url.check.ts': true } });
    expect(result.status, result.stderr).toBe(1);
    const outside = standIn.outside.url;
    // The baseURL on no list (test.use and newContext): blocked, and the outside server got nothing.
    expect(standIn.outside.hits, 'requests that reached the address on no list').toEqual([]);
    const problems = (runLine(result.lines)?.problems as string[]).join('\n');
    expect(problems).toContain(`blocked GET ${outside}/v1/read`);
    expect(problems).toContain(`blocked GET ${outside}/other/new-context`);
    // The allowed baseURL: the log names the address that was sent, not one resolved against the app.
    const sent = result.lines.filter((line) => line.type === 'request' && line.source === 'request');
    expect(sent.map((line) => `${String(line.outcome)} ${String(line.url)}`)).toEqual(
      expect.arrayContaining([
        `blocked ${outside}/v1/read`,
        `blocked ${outside}/other/new-context`,
        `finished ${standIn.url}/v1/read`,
      ]),
    );
    expect(standIn.hits).toContain('GET /v1/read');
  });

  test('a spec cannot let service workers back in', async () => {
    const result = await runStandIn({ standIn, specs: { 'service-workers.check.ts': true } });
    expect(result.status, result.stderr).toBe(1);
    expect(result.lines.find((line) => line.type === 'test')?.error).toEqual(
      expect.stringContaining('serviceWorkers: allow is not allowed in a run on stand-in'),
    );
  });
});
