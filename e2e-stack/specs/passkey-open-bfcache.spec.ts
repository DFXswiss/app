/**
 * Passkey on every opening (switch `walletPasskeyOnOpen`), the back/forward cache itself: Playwright starts Chromium
 * with the cache switched off (--disable-back-forward-cache), so the Back case of passkey-open.spec.ts loads the page
 * again. Here the full Chromium build runs with the cache allowed, as a visitor's browser does. These cases are in a
 * file of their own because Playwright takes `channel` and `launchOptions` only at the top level of a file (inside a
 * describe group they stop the loading of the file); the helpers are in fixtures/passkey-open.ts, and the header of
 * passkey-open.spec.ts describes the device, the clock and the hosted relying party they share.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 */

import type { Page, Request } from '@playwright/test';
import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import {
  declareWithoutReload,
  ENV,
  expectAsksForPasskey,
  keptToken,
  liveSessions,
  onOpenPositions,
  openNewWallet,
  PASSWORD_KEPT,
  PRF,
  setOnOpen,
  signInWithPasskey,
} from './fixtures/passkey-open';
import { countPasskeySignIns, expectDesk } from './fixtures/passkey-wallet';
import { setWalletApiReachable } from './fixtures/wallet-api';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS; the isolated loc build itself calls its local
// API http://localhost:3015); the full Chromium build with
// the back/forward cache allowed. At the top level of the file: inside a describe group Playwright refuses both.
test.use({
  channel: 'chromium',
  launchOptions: { args: [...HOSTED_RESOLVER_ARGS], ignoreDefaultArgs: ['--disable-back-forward-cache'] },
});

/**
 * Requests that stay out as long as the wallet is open: wallet-api's event stream and the Spark session's long poll for
 * sign requests (held up to 25 s and started again at once). They are left out of `trackLoads`, else the open wallet
 * would never be quiet.
 */
const LONG_LIVED = [/\/v1\/wallet\/events$/, /\/v1\/wallet\/spark\/sign-requests$/];

/**
 * Counts the requests of `page` from now on (start it before the wallet opens, so no load escapes it); `quiet()` then
 * waits until none of the counted ones is out and none started or ended for a second (at most 30 s). Run 51482715129
 * found the PRF case loaded again instead of restored; whether a load still out was the reason is not confirmed, so the
 * case leaves only once the opening's loads are done and names the browser's reasons if the page still is not restored.
 */
function trackLoads(page: Page): { quiet: () => Promise<void> } {
  const out = new Set<Request>();
  let changed = Date.now();
  const counted = (request: Request): boolean => !LONG_LIVED.some((path) => path.test(new URL(request.url()).pathname));
  const start = (request: Request): void => {
    if (!counted(request)) return;
    out.add(request);
    changed = Date.now();
  };
  const end = (request: Request): void => {
    if (!out.delete(request)) return;
    changed = Date.now();
  };
  page.on('request', start);
  page.on('requestfinished', end);
  page.on('requestfailed', end);
  return {
    quiet: async () => {
      try {
        await expect
          .poll(() => out.size === 0 && Date.now() - changed >= 1_000, { timeout: 30_000, intervals: [250] })
          .toBe(true);
      } finally {
        page.off('request', start);
        page.off('requestfinished', end);
        page.off('requestfailed', end);
      }
    },
  };
}

/** Why the browser did not restore the page from the back/forward cache, as its navigation entry names it. */
async function notRestored(page: Page): Promise<string> {
  return page
    .evaluate(() => {
      const [entry] = performance.getEntriesByType('navigation') as (PerformanceEntry & {
        notRestoredReasons?: unknown;
      })[];
      return JSON.stringify(entry?.notRestoredReasons ?? null);
    })
    .catch((error: unknown) => `unknown (${String(error)})`);
}

/** The positions of walletPasskeyOnOpen this run can reach. */
const ON_OPEN = onOpenPositions();

for (const kind of [PRF, PASSWORD_KEPT]) {
  test.describe(`Passkey on every opening, the back/forward cache, ${kind.name}`, () => {
    if (declareWithoutReload(kind)) return;

    test.beforeEach(async () => {
      await setWalletApiReachable(true, ENV);
    });

    // With the switch off nothing locks the wallet when the page is left (passkey-guard.ts listens to pagehide only with
    // it on). Whether the browser keeps the page in its cache or loads it again on Back is the browser's choice (an open
    // wallet holds its tab claim); either way the wallet is open again without the passkey. The case records which.
    if (ON_OPEN.includes('off')) {
      test('with the switch off Back from another site shows the open wallet without the passkey', async ({ page }) => {
        test.setTimeout(240_000);
        await page.addInitScript(() => {
          window.addEventListener('pageshow', (event) => {
            (window as unknown as { __e2eFromCache?: boolean }).__e2eFromCache = event.persisted;
          });
        });
        const loads = trackLoads(page);
        await setOnOpen(page.context(), 'off');
        const opened = await openNewWallet(page, kind, 'E2E open bfcache off');
        if (!opened) return;
        const { accountId } = opened;
        await loads.quiet();
        const token = await keptToken(page);
        expect(token).toBeDefined();
        const signIns = countPasskeySignIns(page);
        await page.goto('https://example.org/');
        await page.goBack({ waitUntil: 'commit' });
        await expectDesk(page);
        const fromCache = await page.evaluate(() => (window as unknown as { __e2eFromCache?: boolean }).__e2eFromCache);
        test.info().annotations.push({ type: 'back/forward cache', description: String(fromCache ?? false) });
        expect(signIns()).toBe(0);
        expect(await keptToken(page)).toBe(token);
        expect(await liveSessions(accountId)).toBe(1);
      });
    }

    // Every case below is an opening, which asks for the passkey only with the switch on.
    if (!ON_OPEN.includes('on')) return;

    // The case checks that the page really came back from the cache (pageshow with `persisted`): the page locked the
    // wallet when it went into the cache, so it shows the sign-in.
    test('a page that comes back from the back/forward cache asks for the passkey', async ({ page }) => {
      test.setTimeout(240_000);
      await page.addInitScript(() => {
        window.addEventListener('pageshow', (event) => {
          (window as unknown as { __e2eFromCache?: boolean }).__e2eFromCache = event.persisted;
        });
      });
      const loads = trackLoads(page);
      await setOnOpen(page.context(), 'on');
      const opened = await openNewWallet(page, kind, 'E2E open bfcache');
      if (!opened) return;
      const { accountId } = opened;
      await page.evaluate(() => ((window as unknown as { __e2eDocument?: string }).__e2eDocument = 'before Back'));
      // The visitor leaves once the opening's loads are done (see trackLoads).
      await loads.quiet();
      const signIns = countPasskeySignIns(page);
      await page.goto('https://example.org/');
      await page.goBack({ waitUntil: 'commit' });
      // The same document, restored from the cache; else the browser's reasons why not (notRestoredReasons).
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { __e2eFromCache?: boolean }).__e2eFromCache))
        .toBe(true)
        .catch(async (error: unknown) => {
          throw new Error(
            `the page did not come back from the back/forward cache: ${await notRestored(page)}\n${String(error)}`,
          );
        });
      expect(await page.evaluate(() => (window as unknown as { __e2eDocument?: string }).__e2eDocument)).toBe(
        'before Back',
      );
      // The page kept that session itself: it ends at once when the page goes into the cache. The same document is no new
      // opening of /wallet: it asks for no prompt by itself.
      await expectAsksForPasskey(page, accountId, signIns, { session: 'own', asked: 0 });
      await signInWithPasskey(page, kind, signIns);
    });

    // The restore of a reload waits for wallet-api's token check (held here by the page's route until the visitor came
    // back). The visitor leaves for another site meanwhile and comes back with Back: whether the browser kept the page
    // in its cache (the restore then goes on in it) or loads it again, only the sign-in shows, never the wallet or the
    // offline view, and the entry and its session are gone. Chromium may keep no page with a request still out; the case
    // records which way the page came back.
    test('a reload whose restore still waits for wallet-api asks for the passkey after Back', async ({ page }) => {
      test.setTimeout(240_000);
      await page.addInitScript(() => {
        window.addEventListener('pageshow', (event) => {
          (window as unknown as { __e2eFromCache?: boolean }).__e2eFromCache = event.persisted;
        });
      });
      await setOnOpen(page.context(), 'on');
      const opened = await openNewWallet(page, kind, 'E2E open restore bfcache');
      if (!opened) return;
      const { accountId } = opened;
      const hold: { release?: () => Promise<void> } = {};
      await page.route('**/v1/wallet/credentials', async (route) => {
        if (hold.release !== undefined) return route.continue();
        hold.release = () => route.continue().catch(() => undefined);
      });
      await page.reload({ waitUntil: 'commit' });
      await expect.poll(() => hold.release !== undefined, { timeout: 30_000 }).toBe(true);
      const signIns = countPasskeySignIns(page);
      await page.goto('https://example.org/');
      await page.goBack({ waitUntil: 'commit' });
      // wallet-api answers the token check only now.
      await hold.release?.();
      await expectAsksForPasskey(page, accountId, signIns);
      await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
      await expect(page.getByText(/^Last synchronized on .+/)).toHaveCount(0);
      const fromCache = await page.evaluate(() => (window as unknown as { __e2eFromCache?: boolean }).__e2eFromCache);
      test.info().annotations.push({ type: 'back/forward cache', description: String(fromCache ?? false) });
      await page.unroute('**/v1/wallet/credentials');
      await signInWithPasskey(page, kind, signIns);
    });
  });
}
