/**
 * Every shared spec file (specs/shared/) in the run mode of a real environment, against a local stand-in made of the
 * test stack, never against dev, stg or prd.
 *
 * A shared file runs in `ci` like every other file (playwright.config.ts). This spec runs it a second time, the way
 * playwright.environments.config.ts runs it on dev, stg or prd: with the request guard, the shield and the log of
 * fixtures/environment.ts, as a child run with a test-only configuration (fixtures/environment-stand-in.ts). The
 * stand-in is the stack itself: the stack's app behind a loopback address (startAppStandIn, reads only) and the
 * stack's front-api at http://localhost:3000, where the tests container forwards it. The allowed list is the dev list
 * of allowed-requests.json carried onto those two addresses (standInListOf); the pictures dfx.swiss serves are answered
 * by the guard, because the stack has no route there, as in `ci`. So a pass shows that the file runs in the run mode,
 * that every request it and the app send is on the dev list, and that it asserts nothing the run mode does not give
 * it. Whether dev, stg and prd themselves pass is shown only by a run there, which the owner switches on.
 *
 * Needs the stack (the app and front-api) and a browser; runs in the chromium project of the Full-stack E2E workflow.
 * Owns no route: the child run records no navigation. What the test plants: nothing.
 */

import * as fs from 'fs';
import * as path from 'path';
import { expect, test } from '@playwright/test';
import { runStandIn, standInListOf, startAppStandIn, type AppStandIn } from './fixtures/environment-stand-in';
import {
  buildScriptFile,
  environmentAddresses,
  environmentCheckedSpecs,
  loadAllowedRequests,
  loadRunTestEnvironments,
  specFilesIn,
  SPECS_DIR,
} from './fixtures/test-environments';
import { readLiveTopics } from './fixtures/live-topics';

/** The stack's front-api as the app's bundle calls it in the tests container (images/playwright/entrypoint.sh). */
const STACK_API_URL = 'http://localhost:3000';
// As the run takes test-environments.json: a spec file without its line is ci only and does not stop the run.
const SHARED = environmentCheckedSpecs(loadRunTestEnvironments().entries);
const TOPICS = readLiveTopics(SPECS_DIR, specFilesIn(SPECS_DIR)).topics;
const DEV = environmentAddresses(fs.readFileSync(buildScriptFile(), 'utf8')).dev;
/**
 * Whether a spec file has a test that takes a passkey: the run's wallet (`runWallet`) or a passkey device
 * (`virtualPasskey`) in the parameter of its body. A file that only names a fixture in a comment has none.
 */
function takesPasskey(source: string): boolean {
  return /async\s*\(\s*\{[^}]*\b(runWallet|virtualPasskey)\b[^}]*\}/.test(source);
}

/**
 * The shared files with a test that takes a passkey. The installed wallet package (@dfx.swiss/wallet) runs a passkey
 * ceremony only on the page host that is the relying party of its environment: the app takes a page on 127.0.0.1 as
 * the environment `loc` (passkey-host.ts, walletEnvForHost), whose relying party is `localhost` (RP_IDS.loc), and the
 * package's platform check (checkPasskeyPlatform) answers `wrong-origin` for any other host before any ceremony, so
 * the app shows "The wallet is not available on this host." The stand-in's app is on a loopback address
 * (startAppStandIn), so no such test can run through it; these files run in ci and on dev.
 */
const PASSKEY_SPECS = new Set(
  SHARED.filter((spec) => takesPasskey(fs.readFileSync(path.join(SPECS_DIR, spec), 'utf8'))),
);

test.describe('Shared spec files in the run mode (stand-in of the test stack)', () => {
  let app: AppStandIn;

  test.beforeAll(async () => {
    app = await startAppStandIn(process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test');
  });

  test.afterAll(async () => {
    await app.close();
  });

  test('specs/shared/ holds the files of this check', () => {
    expect(SHARED.length).toBeGreaterThan(0);
  });

  test('the files skipped for their passkey are those whose tests take runWallet or virtualPasskey', () => {
    expect(takesPasskey('test("t", async ({ runWallet }) => {})')).toBe(true);
    expect(takesPasskey('test("t", async ({ page, virtualPasskey }) => {})')).toBe(true);
    // Named in a comment or in another call only: no passkey.
    expect(takesPasskey('/** fixture `runWallet` */ test("t", async ({ page }) => {})')).toBe(false);
    expect(takesPasskey('test("t", async ({ page }) => { use(virtualPasskey); })')).toBe(false);
    expect(PASSKEY_SPECS.has('shared/wallet-signed-out.spec.ts')).toBe(true);
    expect(PASSKEY_SPECS.has('shared/wallet-desk.spec.ts')).toBe(true);
    expect(PASSKEY_SPECS.has('shared/login.spec.ts')).toBe(false);
  });

  for (const spec of SHARED) {
    test(`${spec} passes in the run mode with the reads of the dev list`, async () => {
      test.setTimeout(180_000);
      // On a real environment front-api always runs an image built from a full commit, and the spec requires one there.
      // A stack whose front-api image names no commit (scripts/up.sh outside a git checkout) cannot stand in for that.
      test.skip(
        spec === 'shared/front-api-version.spec.ts' && !/^[0-9a-f]{40}$/.test(process.env.E2E_FRONT_API_COMMIT ?? ''),
        'the stack names no front-api commit (E2E_FRONT_API_COMMIT), which a real environment always has',
      );
      // A passkey belongs to its relying party (PASSKEY_SPECS above): on the stand-in's loopback address the wallet
      // package refuses every ceremony (wrong-origin), and the stack's wallet-api takes passkeys of
      // http://localhost:3001 only (compose.yml, PASSKEY_ORIGIN). These files run in ci itself, and the run mode of the
      // fixture runWallet (budget, marker, fail fast, the shared page's logs and its event stream) is proven against a
      // stand-in wallet in environment-run.spec.ts.
      test.skip(
        PASSKEY_SPECS.has(spec),
        'a test of the file takes a passkey, and the wallet package runs no passkey ceremony on the stand-in’s loopback host (wrong-origin)',
      );
      // This check carries reads only and leaves no rows behind; the login of a fresh key pair writes a customer. In
      // the stack auth.spec.ts does the same login and tracks its rows.
      test.skip(
        spec === 'shared/key-pair-new-customer.spec.ts',
        'the login of a fresh key pair writes; auth.spec.ts does it in the stack',
      );
      // Every test of the file is skipped without the key of a customer, and the stand-in has none, so nothing of it
      // could pass here.
      test.skip(
        spec === 'shared/test-customer.spec.ts',
        'it needs the key of a test customer; test-customer-proof.spec.ts runs its checks in the stack',
      );
      const { allowed, answered } = standInListOf(loadAllowedRequests().dev, DEV, {
        appHost: app.host,
        apiHost: new URL(STACK_API_URL).host,
      });
      const result = await runStandIn({
        specs: { [spec]: true },
        specsDir: SPECS_DIR,
        appUrl: app.url,
        apiUrl: STACK_API_URL,
        allowed,
        answered,
      });
      const run = result.lines.find((line) => line.type === 'run') as
        { result?: string; tests?: Record<string, number>; problems?: string[] } | undefined;
      expect(run?.problems, result.stderr).toEqual([]);
      expect(run?.result, result.stderr).toBe('passed');
      expect(result.status, result.stderr).toBe(0);
      expect(run?.tests?.failed ?? 0).toBe(0);
      expect(run?.tests?.passed ?? 0, 'at least one test of the file ran and passed').toBeGreaterThan(0);
      // Every test line names the topic its annotations declare (live-topics.ts), with its order on the dashboard.
      const byOrder = (a: { order: number }, b: { order: number }): number => a.order - b.order;
      const declared = [...TOPICS.values()]
        .filter((topic) => topic.file === spec)
        .map(({ area, group, label, order }) => ({ area, group, label, order }))
        .sort(byOrder);
      const logged = result.lines
        .filter((line) => line.type === 'test')
        .map((line) => line.topic as { order: number })
        .sort(byOrder);
      expect(declared.length).toBeGreaterThan(0);
      expect(logged).toEqual(declared);
      // Nothing but reads reached the stack's app through the stand-in.
      expect(app.hits.filter((hit) => !/^(GET|HEAD) /.test(hit))).toEqual([]);
    });
  }
});
