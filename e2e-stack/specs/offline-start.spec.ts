/**
 * An offline start of the app under the app-shell service worker (switches pwaAppShell, walletReload and
 * walletOfflineView; CONTRIBUTING.md "Installable app": "an offline start: the app starts, and the wallet shows its data
 * once wallet-api answers again"). The cases follow these switches in the switch set of the run
 * (fixtures/feature-switches.ts): while one is off they prove that its part is not there instead (no worker answers
 * offline, no offline view of a kept state).
 *
 * The bug this covers: offline, every load of the start from the DFX API fails ("Failed to fetch": /v1/language,
 * /v1/country, /v1/asset, /v1/fiat, /v1/setting/infoBanner). The start page waited for the languages, which the
 * package @dfx.swiss/react loads once and never again, so `/` and `/wallet` showed a loading circle that never ended,
 * also after the network came back. Now the start page shows without the languages, and back online the app loads
 * them, the countries and the info banner by itself, without a reload.
 *
 * Covered:
 * - the loc app (http://localhost:3001, the loc relying party, as pwa-shell.spec.ts): an offline start of `/wallet`
 *   shows the wallet's sign-in and an offline start of `/` (no DFX session) what rootLoginRedirect (followed in the
 *   switch set of the run) selects: the login card at /login, or the start page with its tiles when it is off; back
 *   online without a reload, the page asks the DFX API for the languages and the countries again and gets them, and
 *   the screen stays;
 * - a PRF wallet on the build of the feature pair (fixtures/hosted-wallet.ts featureLocPair, as passkey-reload.spec.ts; a
 *   PRF wallet keeps its reload entry and display copy only where wallet-api has its feature `sessionReloadSecret` on,
 *   whose position in the pair the case reads at runtime): a reload while the browser is offline shows the offline view
 *   ("Last synchronized on") from the kept state, and back online, without a reload, the wallet opens again from
 *   wallet-api. While the feature is off, the case proves that wallet-api refuses the reload secret (403) and that the
 *   offline reload shows no offline view.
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

import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import {
  allowHostedNames,
  controlledByWorker,
  ensureLocalBuildPage,
  featureLocPair,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './fixtures/hosted-wallet';
import {
  expectDesk,
  expectSignInUnreachable,
  installPrfAuthenticator,
  registerWallet,
} from './fixtures/passkey-wallet';
import { setPriceMockMode, setWalletApiReachable, walletApiFeatures } from './fixtures/wallet-api';
import {
  ensurePasskeyPage,
  installVirtualPasskey,
  PASSKEY_PAGE_ORIGIN,
  SIGN_IN,
} from './passkey-virtual-authenticator';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** The switch rootLoginRedirect in the switch set of the run, followed and recorded for the running case. */
function rootLoginRedirect(): boolean {
  return followSwitch('rootLoginRedirect');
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
  if (rootLoginRedirect()) {
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).toBe('/login');
    await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 30_000 });
  } else {
    await expect(page.locator('img[src*="/images/app/kaufen_"]')).toHaveCount(1, { timeout: 30_000 });
  }
}

/**
 * The switch pwaAppShell in the switch set of the run. While it is off the app registers no service worker, also after a
 * second start, so nothing answers an offline start: the page does not load without the network. Returns whether the
 * case goes on with the offline start.
 */
async function appShellOn(page: Page, context: BrowserContext): Promise<boolean> {
  if (followSwitch('pwaAppShell')) return true;
  await page.reload();
  await expectStarted(page, page.getByText(SIGN_IN));
  await page.waitForTimeout(3_000);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null)).toBeNull();
  await context.setOffline(true);
  try {
    const start = await page.goto(page.url()).then(
      () => 'loaded',
      () => 'failed',
    );
    expect(start, 'an offline start without the app-shell worker').toBe('failed');
  } finally {
    await context.setOffline(false);
  }
  return false;
}

/**
 * The display copies of the offline view the browser keeps in the wallet's IndexedDB (an entry with `syncedAt` and
 * `accountId`, as passkey-offline.spec.ts and passkey-reload.spec.ts read it). The desk writes the copy after its data
 * loaded, so a case waits for it before it takes the network away.
 */
async function keptDisplayCopies(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('dfx-wallet');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const names = Array.from(db.objectStoreNames);
          if (names.length === 0) return resolve(0);
          const transaction = db.transaction(names, 'readonly');
          let count = 0;
          let pending = names.length;
          for (const name of names) {
            const all = transaction.objectStore(name).getAll();
            all.onerror = () => reject(all.error);
            all.onsuccess = () => {
              for (const row of all.result as unknown[]) {
                const value = ((row as { value?: unknown })?.value ?? row) as Record<string, unknown> | undefined;
                if (typeof value?.syncedAt === 'number' && typeof value?.accountId === 'string') count += 1;
              }
              pending -= 1;
              if (pending === 0) resolve(count);
            };
          }
        };
      }),
  );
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

  test('an offline start of /wallet and of / shows the app, and back online the start loads run again without a reload', async ({
    page,
    context,
  }) => {
    test.setTimeout(180_000);
    await ensurePasskeyPage();
    await installVirtualPasskey(page);
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`);
    await expectStarted(page, page.getByText(SIGN_IN));
    if (!(await appShellOn(page, context))) return;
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
    if (rootLoginRedirect()) {
      // The login card stays (its texts are English offline and online).
      await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible();
    } else {
      // With the languages back, the tiles take the app language: the image of English.
      await expect(page.locator('img[src*="/images/app/kaufen_en.jpg"]')).toHaveCount(1, { timeout: 30_000 });
    }
  });

  test.describe('PRF wallet on the build of the feature pair', () => {
    // The isolated loc build on DEV's profile with the switch set `test`, on STG's with `prd` (fixtures/hosted-wallet.ts,
    // featureLocPair).
    const ENV = featureLocPair();

    test.beforeEach(async () => {
      await setWalletApiReachable(true, ENV);
      await setPriceMockMode('ok');
    });

    test('a reload while offline shows the offline view from the kept state; back online the wallet opens without a reload', async ({
      page,
      context,
    }) => {
      test.setTimeout(300_000);
      // wallet-api's answers to the page's requests for the session's reload secret, by status.
      const secretAnswers: number[] = [];
      page.on('response', (response) => {
        if (new URL(response.url()).pathname.endsWith('/v1/wallet/session/reload-secret'))
          secretAnswers.push(response.status());
      });
      await allowHostedNames(page);
      await installPrfAuthenticator(page);
      const origin = await ensureLocalBuildPage(ENV);
      await openWalletAt(page, origin);
      await registerWallet(page, 'E2E offline start');
      await expect(page.getByRole('button', { name: /^Total balance/ })).toBeVisible({ timeout: 30_000 });

      const shell = followSwitch('pwaAppShell');
      const reload = followSwitch('walletReload');
      const offlineView = followSwitch('walletOfflineView');
      // A PRF wallet keeps its words for a reload only under the session's reload secret, which wallet-api hands out
      // only with its feature sessionReloadSecret, read here in the pair.
      const secret = followWalletApiFeature(await walletApiFeatures(ENV), 'sessionReloadSecret');
      if (reload && !secret) {
        // The restore's precondition is refused: wallet-api answers the request for the reload secret with 403.
        await expect.poll(() => secretAnswers, { timeout: 30_000 }).toContain(403);
        expect(secretAnswers).not.toContain(200);
      }
      // The next load runs under the worker.
      if (shell) await controlledByWorker(page, origin);
      if (!shell || !reload || !offlineView || !secret) {
        // A part of the offline start is off: no offline view of a kept state. Without the worker nothing answers the
        // offline reload; under the worker, without the kept state (walletReload, wallet-api's sessionReloadSecret) or
        // its display copy (walletOfflineView), the started app shows no wallet offline.
        await context.setOffline(true);
        try {
          const reloaded = await page.reload().then(
            () => 'loaded',
            () => 'failed',
          );
          if (!shell) {
            expect(reloaded, 'an offline reload without the app-shell worker').toBe('failed');
          } else {
            expect(reloaded, 'an offline reload under the app-shell worker').toBe('loaded');
            await expect(page.getByText('Loading ...')).toHaveCount(0, { timeout: 60_000 });
            await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
            await expect(page.getByText(/^Last synchronized on/)).toHaveCount(0);
            await expect(page.getByRole('button', { name: /^Total balance/ })).toHaveCount(0);
          }
        } finally {
          await context.setOffline(false);
        }
        return;
      }

      // The reload under the worker keeps the open wallet (walletReload), and the desk keeps its display copy beside the
      // reload entry once its data loaded: the state the offline view shows.
      await expectDesk(page);
      await expect
        .poll(() => keptDisplayCopies(page), {
          timeout: 60_000,
          message: 'the display copy of the open wallet is kept',
        })
        .toBe(1);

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
