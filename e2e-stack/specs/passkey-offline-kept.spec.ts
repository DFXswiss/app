/**
 * The offline view of a kept passkey wallet (switches `walletOfflineView`, `walletReload` and `pwaAppShell`, their values
 * in `src/config/features/`; PW-OF-004, PW-OF-005, PW-OF-011 and PW-XI-003 of the passkey wallet catalogue, #1964): a
 * reload while wallet-api cannot be reached shows the display copy kept beside the reload entry, read-only, without an
 * open session; a new start does so only while the switch `walletPasskeyOnOpen` is off (PW-XI-003 below).
 *
 * The cases run on the isolated loc build of the app (compose.yml frontend-locdev: a local API, BitcoinRegtest, the switch set of the run) on
 * http://localhost:3005 against wallet-api-locdev behind front-api-locdev (compose.yml, "The isolated loc build on DEV's wallet-api profile"), as
 * passkey-reload.spec.ts does, because a reload entry of a PRF wallet needs wallet-api's feature `sessionReloadSecret`
 * (its value is in wallet-api's configuration).
 *
 * Covered:
 * - PW-OF-004: the offline view of a kept wallet ends when its entry becomes idle (SEC-260, CONTRIBUTING.md, "Reload of
 *   the DFX Web Wallet"): 15 minutes after the user's last activity with the open wallet before the reload (the page
 *   clock runs forward); the view holds no open wallet, so a key in it is no activity and does not extend that. The
 *   login form shows, the reload marker, the reload entry and its copy are gone, and the next load once wallet-api
 *   answers asks for the passkey;
 * - PW-OF-005: another tab of the same browser signs out of DFX: its logout locks the passkey wallet and removes the
 *   reload entry and marker, and the offline view in this tab ends at once (the storage event of the marker), without
 *   a reload of this tab;
 * - PW-OF-011: a reload without wallet-api shows the confirmed payment with its stored title even when the merged
 *   history of an earlier display copy (version 2) has no `ownTitle` flags. The Bitcoin history keeps its own row instead;
 * - PW-XI-003: the app started under its app-shell worker with the browser offline: the worker serves the document and
 *   the app starts. Such a start is an opening (a new load, no reload of the tab), so it follows the switch
 *   `walletPasskeyOnOpen` (CONTRIBUTING.md, "Passkey on every opening"): while it is on, the start shows the passkey
 *   sign-in only, no offline view, and the kept entry, its display copy and the reload marker are gone at once; back
 *   online the passkey opens the wallet with the same address. While it is off, the restore cannot reach wallet-api and
 *   the offline view shows the kept state; back online the wallet opens by itself with the same address. Such a start
 *   showed the login form instead of the offline view until #2084 fixed it (#2085); the case guards that fix while the
 *   switch is off.
 *
 * PW-OF-004 runs Playwright's clock with the real navigation timing kept (installClock of fixtures/passkey-open.ts,
 * DFXswiss/app#2148): the clock alone hides the reload from the app, which then takes it for an opening.
 *
 * Every case follows the app switches `walletReload` and `walletOfflineView` (the start case also `pwaAppShell` and
 * `walletPasskeyOnOpen`) of the
 * switch set the harness builds with (fixtures/switch-positions.ts) and wallet-api's feature `sessionReloadSecret` as
 * the GET /v1/wallet/config of the wallet-api-locdev behind front-api-locdev names it (walletApiFeatureOn of
 * fixtures/password-wallet.ts): while one is off it proves that nothing is kept for the offline view (with the feature
 * off, wallet-api refuses the reload secret itself) and a reload without wallet-api shows only the login form (and,
 * with `pwaAppShell` off, that the page registers no service worker).
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: the outage of front-api-locdev's link to its wallet-api (fixtures/wallet-api.ts), and for
 * PW-OF-005 a DFX session of a new EVM account in the second tab (a signature login, fixtures/auth.ts). PW-OF-011
 * funds the wallet on regtest and turns the kept copy in IndexedDB into an earlier one: version 2, and no `ownTitle` in the
 * merged rows.
 * It follows `walletBusinessHistory` and wallet-api's `dfxHistory` for the list and `walletGlassDesign` for its labels.
 * Outcomes are checked on the screen first, then in the browser's storage (fixtures/wallet-device.ts).
 * PW-OF-011 also reads the display copy before the reload to check that it holds the payment.
 *
 * Not covered here (docs/test-architecture.md): a real quarter of an hour or a background tab whose timers the browser
 * throttles, an app installed to a real home screen (the case starts the page under the worker the app registered, as
 * pwa-shell.spec.ts does), and the radio of a real device.
 */

import { ethers } from 'ethers';
import type { Page } from '@playwright/test';
import { expect, isolateFromExternalHosts, test, trackRow, waitForRow } from './fixtures';
import { gotoWithSession, signatureLogin } from './fixtures/auth';
import { BUSINESS_HISTORY_SWITCH, btc, historyRegion } from './fixtures/business-history';
import { cleanupCreatedData } from './fixtures/factories';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  clickOfflineAction,
  backToDesk,
  expectDesk,
  expectSignInUnreachable,
  installPrfAuthenticator,
  loginWallet,
  openHistory,
  openReceiveAddress,
  registerWallet,
  reloadUntilShown,
  SIGN_IN,
} from './fixtures/passkey-wallet';
import { expectWalletApiRefuses, walletApiFeatureOn } from './fixtures/password-wallet';
import { installClock } from './fixtures/passkey-open';
import { blockCount, mineBlocks, payTo } from './fixtures/regtest';
import { followAppSwitch, IF_APP_SHELL } from './fixtures/switch-positions';
import { keptDisplayCopy, keptReloadEntry, reloadMarker } from './fixtures/wallet-device';
import { setWalletApiReachable, waitForChainTip, walletApiGet } from './fixtures/wallet-api';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build calls its local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** The wallet-api of DEV's profile behind the isolated loc build, which these cases run against (header). */
const ENV = 'locdev';
const OFFLINE_LINE = /^Last synchronized on .+/;
/** The idle limit of a kept entry (SEC-260, RELOAD_IDLE_MS of passkey-reload.ts). */
const IDLE_MS = 15 * 60_000;
/** Where the open wallet stores the time of the user's last activity (RELOAD_ACTIVE of passkey-reload.ts). */
const RELOAD_ACTIVE = 'dfx.wallet.reload.active.v1';

/**
 * Registers a new PRF wallet on the isolated loc build and returns origin, address and whether this build keeps it for the
 * offline view: both app switches `walletReload` and `walletOfflineView` on (fixtures/switch-positions.ts) and
 * wallet-api's feature `sessionReloadSecret` on, as the GET /v1/wallet/config of the wallet-api-locdev behind front-api-locdev
 * names it (walletApiFeatureOn of fixtures/password-wallet.ts): a PRF wallet keeps its entry only under the session's
 * reload secret. While that feature is off, wallet-api refuses the secret itself (403 WalletFeatureDisabled), so nothing
 * is kept. When the wallet is kept, waits until the display copy is.
 */
async function keptWallet(page: Page, name: string): Promise<{ origin: string; address: string; kept: boolean }> {
  const reload = followAppSwitch('walletReload');
  const offline = followAppSwitch('walletOfflineView');
  const secret = await walletApiFeatureOn('sessionReloadSecret');
  await allowHostedNames(page);
  await installPrfAuthenticator(page);
  const origin = await ensureLocalBuildPage(ENV);
  await openWalletAt(page, origin);
  await registerWallet(page, name);
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  if (!secret) {
    await expectWalletApiRefuses('POST', '/v1/wallet/session/reload-secret');
    expect(await keptReloadEntry(page)).toBeUndefined();
  }
  if (!reload || !offline || !secret) return { origin, address, kept: false };
  await expect.poll(async () => (await keptDisplayCopy(page)) !== undefined, { timeout: 30_000 }).toBe(true);
  expect(await keptReloadEntry(page)).toBeDefined();
  expect(await reloadMarker(page)).not.toBeNull();
  return { origin, address, kept: true };
}

/**
 * One of the app switches `walletReload` and `walletOfflineView`, or wallet-api's feature `sessionReloadSecret`, off:
 * nothing is kept for the offline view, and a reload while wallet-api cannot be reached shows no offline view, only the
 * passkey sign-in.
 */
async function expectNoKeptOfflineView(page: Page): Promise<void> {
  expect(await keptDisplayCopy(page)).toBeUndefined();
  await setWalletApiReachable(false, ENV);
  await page.reload();
  await expectSignInUnreachable(page);
  await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
  await expect(page.getByText(OFFLINE_LINE)).toHaveCount(0);
  expect(await keptDisplayCopy(page)).toBeUndefined();
}

/** Reloads while the wallet-api-locdev behind front-api-locdev cannot be reached and waits for the offline view of the kept wallet. */
async function reloadIntoOfflineView(page: Page): Promise<void> {
  await setWalletApiReachable(false, ENV);
  await page.reload();
  const notice = page.getByTestId('passkey-offline');
  await expect(notice).toBeVisible({ timeout: 60_000 });
  await expect(notice.getByText(OFFLINE_LINE)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
}

/**
 * Turns the kept copy into one of version 2 (EARLIER_VERSION of passkey-offline.ts) from before the `ownTitle` flag, in
 * place, keeping the store key and the rest of the copy intact. What else such a copy could hold, the Bitcoin row and the
 * total of an account with Lightning on, is no part of this case (passkey-offline.test.tsx).
 */
async function makeEarlierCopy(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('dfx-wallet');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const names = Array.from(db.objectStoreNames);
          const transaction = db.transaction(names, 'readwrite');
          db.close();
          transaction.onabort = () => reject(transaction.error);
          transaction.oncomplete = () => resolve();
          for (const name of names) {
            const request = transaction.objectStore(name).openCursor();
            request.onsuccess = () => {
              const cursor = request.result;
              if (!cursor) return;
              const record = cursor.value;
              const copy = record?.value ?? record;
              if (typeof copy?.syncedAt !== 'number' || typeof copy.accountId !== 'string') return cursor.continue();
              // The version the desk writes today (DISPLAY_VERSION, as the wait before this call expects).
              if (copy.v !== 3 || copy.history?.list !== 'merged') return transaction.abort();
              copy.v = 2;
              for (const row of copy.history.rows) delete row.ownTitle;
              cursor.update(record);
            };
          }
        };
      }),
  );
}

test.describe('Offline view of a kept passkey wallet', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test.afterEach(async ({ context }) => {
    await context.setOffline(false);
    await setWalletApiReachable(true, ENV);
  });

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  // SEC-260 (CONTRIBUTING.md, "Reload of the DFX Web Wallet"): the kept entry ends 15 minutes after the user's last
  // activity with the open wallet. The offline view holds no open wallet, so nothing done in it counts as activity: the
  // view ends when its entry becomes idle, counted from the last activity before the reload.
  test('the offline view of a kept wallet ends when its entry becomes idle, 15 minutes after the last activity before the reload; a key in the view does not extend it', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    // The clock with the real navigation timing kept (installClock): the clock alone hides the reload from the app,
    // which then takes it for an opening while the switch walletPasskeyOnOpen is on and shows no offline view.
    await installClock(page.context());
    const { kept } = await keptWallet(page, 'E2E offline idle wallet');
    if (!kept) return expectNoKeptOfflineView(page);
    await reloadIntoOfflineView(page);

    // The entry's idle end is the last activity the app stored (dfx.wallet.reload.active.v1, written by the open wallet
    // before the reload) plus 15 minutes. The clock is paused once the view shows and then run from that stored time,
    // not from the reload, so the real time the reload and the failed restore took does not count.
    const last = Number(await page.evaluate((key) => window.localStorage.getItem(key), RELOAD_ACTIVE));
    expect(last).toBeGreaterThan(0);
    const now = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(now + 1_000);
    const elapsed = now + 1_000 - last;

    // At the last activity + 14 minutes the entry is not idle yet: the view stays. A key in the view is no activity of
    // the entry.
    await page.clock.runFor(IDLE_MS - 60_000 - elapsed);
    await expect(page.getByTestId('passkey-offline')).toBeVisible();
    expect(await keptReloadEntry(page)).toBeDefined();
    await page.keyboard.press('Shift');

    // A minute and a half later, past the last activity + 15 minutes, the entry is idle although the key was only 90
    // seconds ago: the view ends and the login form shows; the marker, the entry and its copy are gone.
    await page.clock.runFor(90_000);
    await page.clock.resume();
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
    await expect(page.getByText(OFFLINE_LINE)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    await expect.poll(() => reloadMarker(page), { timeout: 30_000 }).toBeNull();
    await expect.poll(async () => (await keptReloadEntry(page)) === undefined, { timeout: 30_000 }).toBe(true);
    expect(await keptDisplayCopy(page)).toBeUndefined();

    // wallet-api answers again: the next load opens nothing of the ended view, the passkey is asked for.
    await setWalletApiReachable(true, ENV);
    await page.reload();
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  });

  test('a DFX logout in another tab of the browser ends the offline view of the kept wallet in this tab', async ({
    page,
    context,
  }) => {
    test.setTimeout(300_000);
    const { origin, kept } = await keptWallet(page, 'E2E offline other-tab wallet');
    if (!kept) return expectNoKeptOfflineView(page);
    await reloadIntoOfflineView(page);

    // A second tab of the same browser on the main app, signed in to DFX with another account.
    const account = ethers.Wallet.createRandom();
    const jwt = await signatureLogin({ address: account.address, privateKey: account.privateKey, mnemonic: '' });
    const user = await waitForRow<{ userDataId: number }>(
      `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [account.address],
      20_000,
    );
    trackRow('user_data', user.userDataId);
    const other = await context.newPage();
    await isolateFromExternalHosts(other);
    await allowHostedNames(other);
    await gotoWithSession(other, `${origin}/?lang=en`, jwt);
    // The other tab does not touch the kept wallet while it signs in: the view here stays.
    await expect(page.getByTestId('passkey-offline')).toBeVisible();
    expect(await reloadMarker(page)).not.toBeNull();

    // The visitor signs out of DFX in the other tab.
    await other.locator('div.absolute.right-4').click();
    await other.getByRole('button', { name: 'Logout' }).click();
    await expect
      .poll(() => other.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')), { timeout: 15_000 })
      .toBeFalsy();

    // This tab follows without a reload: the view ends and the login form shows.
    await expect(page.getByTestId('passkey-offline')).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    expect(await reloadMarker(page)).toBeNull();
    await expect.poll(async () => (await keptReloadEntry(page)) === undefined, { timeout: 30_000 }).toBe(true);
    expect(await keptDisplayCopy(page)).toBeUndefined();
    await other.close();

    // wallet-api answers again: a reload opens nothing, the passkey is asked for.
    await setWalletApiReachable(true, ENV);
    await page.reload();
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  });

  test('an offline reload shows the payment title kept before the ownTitle flag', async ({ page }) => {
    test.setTimeout(360_000);
    const { address, kept } = await keptWallet(page, 'Offline history wallet');
    if (!kept) return expectNoKeptOfflineView(page);
    const business = followAppSwitch(BUSINESS_HISTORY_SWITCH);
    const config = await walletApiGet('/v1/wallet/config', ENV);
    expect(config.status, `GET /v1/wallet/config of wallet-api ${ENV}`).toBe(200);
    const dfxHistory = (config.body as { features?: Record<string, unknown> }).features?.dfxHistory;
    if (typeof dfxHistory !== 'boolean') throw new Error(`wallet-api ${ENV} names no feature dfxHistory`);
    test.info().annotations.push({ type: 'switch', description: `wallet-api:dfxHistory=${dfxHistory ? 'on' : 'off'}` });
    const merged = business && dfxHistory;
    const glass = followAppSwitch('walletGlassDesign');
    const sats = 200_000;
    const amount = `+${btc(sats)}`;
    const title = merged ? 'Received' : 'Received Bitcoin';
    await payTo(address, sats);
    await mineBlocks(1);
    await waitForChainTip(await blockCount(), 60_000, ENV);
    const received = historyRegion(page)
      .getByRole('button')
      .filter({ has: page.getByText(title, { exact: true }) })
      .filter({ hasText: amount })
      .filter({ hasNotText: /Pending|Processing|Unconfirmed/ });
    await reloadUntilShown(page, received, 180_000);

    // The desk can show the payment before the write beside the reload entry finishes.
    const payment = merged
      ? { title, amount: expect.stringContaining(amount), pending: false }
      : { netAmount: sats, confirmed: true };
    const rows = expect.arrayContaining([expect.objectContaining(payment)]);
    const expected = { v: 3, history: { list: merged ? 'merged' : 'bitcoin', rows } };
    const readCopy = async () => JSON.parse((await keptDisplayCopy(page))?.text ?? 'null');
    await expect.poll(readCopy, { timeout: 30_000 }).toMatchObject(expected);
    if (merged) await makeEarlierCopy(page);
    await reloadIntoOfflineView(page);

    await openHistory(page);
    const history = page.getByTestId('passkey-offline-desk').getByRole('region', { name: 'History' });
    const row = history.getByTestId('passkey-history-row').filter({ hasText: amount });
    await expect(row).toBeVisible();
    if (!merged) {
      await expect(row.getByText('Received Bitcoin', { exact: true })).toBeVisible();
      return;
    }

    // A late sync of the open desk must not have replaced the older copy before the reload.
    const copy = await readCopy();
    expect(copy).toMatchObject({ ...expected, v: 2 });
    for (const item of copy.history.rows) expect(item).not.toHaveProperty('ownTitle');

    const label = row.getByText('Received', { exact: true });
    await expect(label).toBeVisible();
    // Glass can keep the title for screen readers alone. The visitor must see it in place of the kind.
    await expect(label).not.toHaveClass(/\bsr-only\b/);
    if (glass) await expect(history.getByText('Receive', { exact: true })).toHaveCount(0);
  });

  test(`${IF_APP_SHELL}the app started offline under its app-shell worker asks for the passkey and removes the kept wallet, or with passkey on opening off shows it read-only; online the wallet opens again`, async ({
    page,
    context,
  }) => {
    test.setTimeout(300_000);
    const shell = followAppSwitch('pwaAppShell');
    const { origin, address, kept } = await keptWallet(page, 'E2E installed offline wallet');
    // Switch pwaAppShell off: the page registers no service worker, so the app cannot start without the network.
    if (!shell) {
      await page.waitForTimeout(3_000);
      expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
      expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
    }
    if (!kept) await expectNoKeptOfflineView(page);
    if (!shell || !kept) return;
    const worker = `${origin}/service-worker.js`;
    await expect
      .poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL ?? null), {
        timeout: 30_000,
      })
      .toBe(worker);
    // One start under the worker while online, so the files of the wallet's screens are the worker's (pwa-shell.spec.ts):
    // the kept session opens again without a passkey.
    await page.reload();
    await expectDesk(page);
    expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null)).toBe(worker);

    // A new start of the app (page.goto, no reload of the tab) is an opening; walletPasskeyOnOpen decides what it shows.
    const passkeyOnOpen = followAppSwitch('walletPasskeyOnOpen');
    await context.setOffline(true);
    const started = await page.goto(`${origin}/wallet?lang=en`);
    expect(started?.status()).toBe(200);
    expect(started?.fromServiceWorker()).toBe(true);
    const notice = page.getByTestId('passkey-offline');
    if (passkeyOnOpen) {
      // Switch walletPasskeyOnOpen on: the opening asks for the passkey, also offline (CONTRIBUTING.md, "Passkey on
      // every opening"): the sign-in shows and nothing else, no offline view, and the kept entry, its display copy and
      // the reload marker are gone from the browser at once.
      await expectSignInUnreachable(page);
      await expect(notice).toHaveCount(0);
      await expect(page.getByText(OFFLINE_LINE)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
      await expect.poll(async () => (await keptReloadEntry(page)) === undefined, { timeout: 30_000 }).toBe(true);
      await expect.poll(async () => (await keptDisplayCopy(page)) === undefined, { timeout: 30_000 }).toBe(true);
      expect(await reloadMarker(page)).toBeNull();
      // Back online: the passkey opens the same wallet.
      await context.setOffline(false);
      await loginWallet(page);
      expect(await openReceiveAddress(page)).toBe(address);
      return;
    }
    // Switch walletPasskeyOnOpen off: the offline view, not the login form; before #2084 (the fix of #2085) such a start
    // showed the login form.
    await expect(notice).toBeVisible({ timeout: 60_000 });
    await expect(notice.getByText(OFFLINE_LINE)).toBeVisible();
    // Read-only: Receive opens nothing.
    await clickOfflineAction(page, 'Receive');
    expect(new URL(page.url()).pathname).toBe('/wallet');
    await expect(notice).toBeFocused();
    // The entry and its copy stay for the next start.
    expect(await keptReloadEntry(page)).toBeDefined();
    expect(await keptDisplayCopy(page)).toBeDefined();

    // Back online the app opens the kept wallet by itself, the same one: the offline view ends without Try again
    // (offline-start.spec.ts; Try again itself runs in passkey-offline-read-only.spec.ts).
    await context.setOffline(false);
    await expect(notice).toHaveCount(0, { timeout: 60_000 });
    await expectDesk(page);
    expect(await openReceiveAddress(page)).toBe(address);
  });
});
