/**
 * An offline start of the app under the app-shell service worker (switches pwaAppShell, walletReload and
 * walletOfflineView, followed in the switch set of the run; CONTRIBUTING.md "Installable app": "an offline start: the app starts, and the
 * wallet shows its data once wallet-api answers again").
 *
 * The bug this covers: offline, every load of the start from the DFX API fails ("Failed to fetch": /v1/language,
 * /v1/country, /v1/asset, /v1/fiat, /v1/setting/infoBanner). The start page waited for the languages, which the
 * package @dfx.swiss/react loads once and never again, so `/` and `/wallet` showed a loading circle that never ended,
 * also after the network came back. Now the start page shows without the languages, and back online the app loads
 * them, the countries and the info banner by itself, without a reload.
 *
 * Covered:
 * - the loc app (http://localhost:3001, the loc relying party, as pwa-shell.spec.ts): an offline start of `/wallet`
 *   shows the wallet's sign-in and an offline start of `/` (no DFX session) what rootLoginRedirect selects: the
 *   login card at /login, or the start page with its tiles when it is off; back online without a reload, the page
 *   asks the DFX API for the languages and the countries again and gets them, and the screen stays;
 * - a PRF wallet on the isolated loc build (http://localhost:3005, as passkey-reload.spec.ts: only wallet-api's `dev`
 *   environment has `sessionReloadSecret` on, so only there a PRF wallet keeps its reload entry and display copy): a
 *   reload while the browser is offline shows the offline view ("Last synchronized on") from the kept state, and back
 *   online, without a reload, the wallet opens again from wallet-api.
 *
 * Not covered end to end here: a password account. Its reload keeps the display copy only while "Keep the wallet
 * unlocked on this device" is kept, and the harness of develop has no helper for a password account's reload yet (the
 * open pull request #1979 adds it). The fix lies before any wallet code (the start page of the feature tree and the
 * loads of the settings context), the same for both factors; the unit tests of passkey-reload.ts cover the password
 * account's restore. Also not here: /v1/asset and /v1/fiat, which the package loads once and does not load again (named
 * in the pull request as work for DFXswiss/packages).
 *
 * Owns no route: `/` and the /wallet routes are claimed elsewhere (registry/auth-account.ts).
 *
 * What the tests plant: nothing. The network is taken away with Playwright's `setOffline`, which also sets
 * `navigator.onLine` and fires the browser's offline and online events.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { followSwitch } from './fixtures/follow-switch';
import { IF_APP_SHELL } from './fixtures/switch-positions';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  expectDesk,
  expectSignInUnreachable,
  installPrfAuthenticator,
  registerWallet,
} from './fixtures/passkey-wallet';
import { expectNoWorker } from './fixtures/pages-host';
import { walletApiFeatureOn } from './fixtures/password-wallet';
import { setPriceMockMode, setWalletApiReachable } from './fixtures/wallet-api';
import { keptDisplayCopy } from './fixtures/wallet-device';
import {
  ensurePasskeyPage,
  installVirtualPasskey,
  PASSKEY_PAGE_ORIGIN,
  SIGN_IN,
} from './passkey-virtual-authenticator';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** Waits until the app-shell worker of `origin` is active and controls the page (after a reload under it). */
async function controlledByWorker(page: Page, origin: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL ?? null), {
      timeout: 30_000,
    })
    .toBe(`${origin}/service-worker.js`);
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null), { timeout: 30_000 })
    .toBe(`${origin}/service-worker.js`);
}

/** Records the answers of the DFX API to the start loads from now on: path and status. */
function recordStartLoads(page: Page): { path: string; status: number }[] {
  const answers: { path: string; status: number }[] = [];
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname;
    if (/\/v1\/(language|country)$/.test(path)) answers.push({ path, status: response.status() });
  });
  return answers;
}

/**
 * The start of `/` without a DFX session: with rootLoginRedirect the login card of the main app at /login, otherwise
 * the start page with its tiles (their images cannot load offline, the elements are there).
 */
async function expectRootStart(page: Page): Promise<void> {
  if (followSwitch('rootLoginRedirect')) {
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).toBe('/login');
    await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 30_000 });
  } else {
    await expect(page.locator('img[src*="/images/app/kaufen_"]')).toHaveCount(1, { timeout: 30_000 });
  }
}

/** The loading circle of the start (StyledLoadingSpinner) is gone and the given text shows. */
async function expectStarted(page: Page, shown: ReturnType<Page['getByText']>): Promise<void> {
  await expect(shown).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Loading ...')).toHaveCount(0);
}

test.describe('Offline start of the app', () => {
  test.afterEach(async ({ context }) => {
    await context.setOffline(false);
  });

  test(`${IF_APP_SHELL}an offline start of /wallet and of / shows the app, and back online the start loads run again without a reload`, async ({
    page,
    context,
  }) => {
    test.setTimeout(180_000);
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`);
    await expectStarted(page, page.getByText(SIGN_IN));
    if (!followSwitch('pwaAppShell')) {
      // Without the app shell the wallet registers no worker, so nothing answers an offline start.
      await expectNoWorker(page);
      await context.setOffline(true);
      await expect(page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet`)).rejects.toThrow(/ERR_INTERNET_DISCONNECTED/);
      return;
    }
    await controlledByWorker(page, PASSKEY_PAGE_ORIGIN);
    // `/` once under the worker, so its document and the files of the start page are kept.
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/`);
    await expectRootStart(page);

    // Offline start of /wallet: the sign-in of the wallet, not a loading circle. The prompt it opens by itself cannot
    // reach wallet-api, so its error card shows first.
    await context.setOffline(true);
    const offlineWallet = await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet`);
    expect(offlineWallet?.fromServiceWorker()).toBe(true);
    await expectSignInUnreachable(page);
    await expectStarted(page, page.getByText(SIGN_IN));

    // Back online without a reload: the page asks for the languages and the countries again and gets them.
    let answers = recordStartLoads(page);
    await context.setOffline(false);
    await expect
      .poll(
        () =>
          answers
            .filter((answer) => answer.status === 200)
            .map((answer) => answer.path)
            .sort(),
        {
          timeout: 30_000,
        },
      )
      .toEqual(['/v1/country', '/v1/language']);
    await expect(page.getByText(SIGN_IN)).toBeVisible();

    // Offline start of /: what rootLoginRedirect selects (the login card at /login, or the start page with its tiles,
    // whose images cannot load offline), not a loading circle.
    await context.setOffline(true);
    const offlineHome = await page.goto(`${PASSKEY_PAGE_ORIGIN}/`);
    expect(offlineHome?.fromServiceWorker()).toBe(true);
    await expectRootStart(page);
    await expect(page.getByText('Loading ...')).toHaveCount(0);

    answers = recordStartLoads(page);
    await context.setOffline(false);
    await expect
      .poll(
        () =>
          answers
            .filter((answer) => answer.status === 200)
            .map((answer) => answer.path)
            .sort(),
        {
          timeout: 30_000,
        },
      )
      .toEqual(['/v1/country', '/v1/language']);
    if (followSwitch('rootLoginRedirect')) {
      // The login card stays (its texts are English offline and online).
      await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible();
    } else {
      // With the languages back, the tiles take the app language: the image of English.
      await expect(page.locator('img[src*="/images/app/kaufen_en.jpg"]')).toHaveCount(1, { timeout: 30_000 });
    }
  });

  test.describe('PRF wallet on the isolated loc build', () => {
    const ENV = 'locdev';

    test.beforeEach(async () => {
      await setWalletApiReachable(true, ENV);
      await setPriceMockMode('ok');
    });

    test(`${IF_APP_SHELL}a reload while offline shows the offline view from the kept state; back online the wallet opens without a reload`, async ({
      page,
      context,
    }) => {
      test.setTimeout(300_000);
      const shell = followSwitch('pwaAppShell');
      const reload = followSwitch('walletReload');
      const offlineView = followSwitch('walletOfflineView');
      const secret = await walletApiFeatureOn('sessionReloadSecret');
      await allowHostedNames(page);
      await installPrfAuthenticator(page);
      const origin = await ensureLocalBuildPage(ENV);
      await openWalletAt(page, origin);
      await registerWallet(page, 'E2E offline start');
      await expect(page.getByRole('button', { name: /^Total balance/ })).toBeVisible({ timeout: 30_000 });

      // The next load runs under the worker, and the reload keeps the open wallet (walletReload).
      if (shell) await controlledByWorker(page, origin);
      if (!shell || !reload || !offlineView || !secret) {
        // A part of the offline start is off: without the worker nothing answers the offline reload; under it, without the
        // kept wallet or its display copy, the started app shows the sign-in, no wallet and no offline view.
        await context.setOffline(true);
        try {
          const reloaded = await page.reload().then(
            () => 'loaded',
            () => 'failed',
          );
          expect(reloaded, 'an offline reload').toBe(shell ? 'loaded' : 'failed');
          if (shell) {
            // The sign-in is the settled screen; what is checked below would hold before it only by chance.
            await expectSignInUnreachable(page);
            await expect(page.getByText('Loading ...')).toHaveCount(0);
            expect(await keptDisplayCopy(page)).toBeUndefined();
          }
          await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
          await expect(page.getByRole('button', { name: /^Total balance/ })).toHaveCount(0);
        } finally {
          await context.setOffline(false);
        }
        return;
      }
      await expectDesk(page);
      // The desk shows before its first load ended; the offline view needs the copy that load keeps.
      await expect.poll(async () => (await keptDisplayCopy(page)) !== undefined, { timeout: 30_000 }).toBe(true);

      // Offline reload: the offline view of the kept state, read-only, not a loading circle.
      await context.setOffline(true);
      await page.reload();
      const notice = page.getByTestId('passkey-offline');
      await expect(notice).toBeVisible({ timeout: 60_000 });
      await expect(notice.getByText(/^Last synchronized on .+/)).toBeVisible();
      await expect(page.getByText('Loading ...')).toHaveCount(0);

      // Back online without a reload: the restore runs again and the wallet opens from wallet-api.
      await context.setOffline(false);
      await expect(notice).toHaveCount(0, { timeout: 60_000 });
      await expectDesk(page);
    });
  });
});
