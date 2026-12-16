/**
 * Passkey on every opening (switch `walletPasskeyOnOpen`), the back/forward cache itself: Playwright starts Chromium
 * with the cache switched off (--disable-back-forward-cache), so the Back case of passkey-open.spec.ts loads the page
 * again. Here the full Chromium build runs with the cache allowed, as a visitor's browser does. These cases are in a
 * file of their own because Playwright takes `channel` and `launchOptions` only at the top level of a file (inside a
 * describe group they stop the loading of the file); the helpers are in fixtures/passkey-open.ts, and the header of
 * passkey-open.spec.ts describes the device, the clock and the hosted relying party they share.
 *
 * The cases run on the build and wallet-api pair featurePair() picks from the switch set of the run, and each follows
 * the switches it depends on as every case of passkey-open.spec.ts does (openingOn, fixtures/passkey-open.ts):
 * `walletPasskeyOnOpen` and `walletReload` of the switch set of the run, wallet-api's `sessionReloadSecret` of the pair
 * for a PRF wallet, and the password wallet of the app and of wallet-api for a password wallet. While all are on the
 * case runs the cache case; while one is off it proves the off position of that switch and ends: with
 * `walletPasskeyOnOpen` off a reopened tab opens the kept wallet without the passkey, with `walletReload` or the reload
 * secret off a reload of the open tab shows the sign-in, with the password wallet off a passkey without PRF holds no
 * wallet. Each position is recorded on the case for the switch report; no case skips.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 */

import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import {
  ENV,
  expectAsksForPasskey,
  openingOn,
  openNewWallet,
  PASSWORD_KEPT,
  PRF,
  signInWithPasskey,
} from './fixtures/passkey-open';
import { countPasskeySignIns } from './fixtures/passkey-wallet';
import { setWalletApiReachable } from './fixtures/wallet-api';

// The build of the pair calls its API host (dev.api.dfx.swiss or stg.api.dfx.swiss), which only this browser resolves,
// to tls-edge; the full Chromium build with the back/forward cache allowed. At the top level of the file: inside a
// describe group Playwright refuses both.
test.use({
  channel: 'chromium',
  launchOptions: { args: [...HOSTED_RESOLVER_ARGS], ignoreDefaultArgs: ['--disable-back-forward-cache'] },
});

// The case checks that the page really came back from the cache (pageshow with `persisted`): the page locked the
// wallet when it went into the cache, so it shows the sign-in.
for (const kind of [PRF, PASSWORD_KEPT]) {
  test.describe(`Passkey on every opening, the back/forward cache, ${kind.name}`, () => {
    test.beforeEach(async () => {
      await setWalletApiReachable(true, ENV);
    });

    test('a page that comes back from the back/forward cache asks for the passkey', async ({ page }) => {
      test.setTimeout(240_000);
      await page.addInitScript(() => {
        window.addEventListener('pageshow', (event) => {
          (window as unknown as { __e2eFromCache?: boolean }).__e2eFromCache = event.persisted;
        });
      });
      if (!(await openingOn(page, kind))) return;
      const { accountId } = await openNewWallet(page, kind, 'E2E open bfcache');
      await page.evaluate(() => ((window as unknown as { __e2eDocument?: string }).__e2eDocument = 'before Back'));
      const signIns = countPasskeySignIns(page);
      await page.goto('https://example.org/');
      await page.goBack({ waitUntil: 'commit' });
      // The same document, restored from the cache.
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { __e2eFromCache?: boolean }).__e2eFromCache))
        .toBe(true);
      expect(await page.evaluate(() => (window as unknown as { __e2eDocument?: string }).__e2eDocument)).toBe(
        'before Back',
      );
      // The page kept that session itself: it ends at once when the page goes into the cache.
      await expectAsksForPasskey(page, accountId, signIns, { session: 'own' });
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
      if (!(await openingOn(page, kind))) return;
      const { accountId } = await openNewWallet(page, kind, 'E2E open restore bfcache');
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
