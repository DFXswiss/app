/**
 * The offline view of a password wallet (switches `walletOfflineView`, `walletReload` and `passwordWallet`, their values
 * in `src/config/features/`; scenario ID PW-OF-007 of the passkey wallet catalogue, #1964; CONTRIBUTING.md, "Password
 * wallets are equal to PRF wallets"): a password wallet keeps and shows its display copy like a PRF wallet while "Keep
 * the wallet unlocked on this device" is kept; without it nothing is written to the device and no copy shows after a
 * reload, while the open wallet still shows its last state from memory when the browser goes offline.
 *
 * The device is the Chromium virtual authenticator without PRF (fixtures/passkey-wallet.ts, `prf: false`), so the app
 * opens the wallet as a password account. The cases run on the build and wallet-api pair of the password wallet,
 * featureLocPair() of the switch set of the run (fixtures/password-wallet.ts, PASSWORD_ENV:
 * the isolated loc build on DEV's profile on http://localhost:3005 against wallet-api-locdev behind
 * front-api-locdev for the set test, the one on STG's profile on http://localhost:3006 against wallet-api-locstg
 * behind front-api-locstg for the set prd; compose.yml, "The isolated loc build on DEV's wallet-api profile"). The reload entry of a
 * password wallet keeps nothing of the seed and needs no reload secret (passkey-reload.ts), so wallet-api's
 * `sessionReloadSecret` does not decide these cases.
 *
 * Covered (the only cases of PW-OF-007):
 * - kept: exactly one copy lies beside the reload entry; while the browser is offline the open wallet shows its last
 *   state from memory, Send opens nothing and no request goes to wallet-api; a reload while wallet-api cannot be
 *   reached shows the copy read-only; once wallet-api answers a reload opens the wallet without the password; Sign out
 *   removes the copy;
 * - not kept: no copy is written, also after Reload data; while the browser is offline the open wallet shows its last
 *   state from memory, Send opens nothing, no request goes to wallet-api and still no copy is written; a reload while
 *   wallet-api cannot be reached shows no copy, only Log in. Once wallet-api answers, the next reload follows the switch
 *   `walletPasskeyOnOpen`: while it is off, it restores the session and asks for the password, which opens the wallet;
 *   while it is on, the restore without wallet-api ended holding nothing and so removed the reload entry and marker at
 *   once (connect-passkey.tsx, endReloadOfDocument of passkey-reload.ts), and the next reload asks for the passkey,
 *   then the password opens the wallet.
 *
 * Both cases follow the password wallet on both sides (the app switch and wallet-api's feature `passwordWallet`,
 * passwordWalletOn of fixtures/password-wallet.ts) and the switches `walletOfflineView` and `walletReload` in the
 * switch set of the run (followSwitch of fixtures/feature-switches.ts): while one is off they prove that a passkey
 * without PRF holds no wallet, that no copy lies on the device and no offline view shows, or that nothing is kept for a
 * reload and a reload asks for the passkey without a password step (the kept case shows the offline view from memory
 * first, which needs no reload). They never skip. Both record `walletPasskeyOnOpen` and run in both of its positions
 * where a run can reach them (passkeyOnOpenRuns and followPasskeyOnOpen of fixtures/feature-switches.ts): while the test
 * switch set holds it on, once in that position and once with the runtime switch-off (title suffix "[walletPasskeyOnOpen
 * switched off at runtime]"); otherwise once in the position of the set.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: the outage of the link of the pair's front-api to its wallet-api (fixtures/wallet-api.ts) and of the
 * browser's network (Playwright's `setOffline`). Outcomes are
 * checked on the screen first, then in the browser's storage (fixtures/wallet-device.ts).
 */

import type { BrowserContext, CDPSession, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  followPasskeyOnOpen,
  followSwitch,
  passkeyOnOpenRuns,
  passkeyOnOpenRunTitle,
} from './fixtures/feature-switches';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  expectDesk,
  installPrfAuthenticator,
  openSettingsGroup,
  registerPasswordWallet,
} from './fixtures/passkey-wallet';
import { PASSWORD_ENV, passwordWalletOn } from './fixtures/password-wallet';
import { expectNoOfflineView } from './fixtures/switch-positions';
import { keptDisplayCopy, keptReloadEntry, reloadMarker } from './fixtures/wallet-device';
import { setWalletApiReachable } from './fixtures/wallet-api';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build of the pair calls its
// local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** The build and wallet-api pair of the password wallet (featureLocPair of the switch set of the run). */
const ENV = PASSWORD_ENV;
/** The runs of walletPasskeyOnOpen of both cases (header). */
const ON_OPEN_RUNS = passkeyOnOpenRuns();
const PASSWORD = 'correct horse battery offline';
const OFFLINE_LINE = /^Last synchronized on .+/;

/**
 * Registers a new password wallet on the build of the pair, keeping it unlocked on this device or not. Follows the password
 * wallet on both sides first (passwordWalletOn of fixtures/password-wallet.ts: the app switch `passwordWallet` and
 * wallet-api's feature of the same name): while one is off, that helper proves on the page that a passkey without PRF
 * holds no wallet, and this returns false.
 */
async function passwordWallet(page: Page, name: string, keepUnlocked: boolean): Promise<boolean> {
  if (!(await passwordWalletOn(page, name))) return false;
  await allowHostedNames(page);
  await installPrfAuthenticator(page, { prf: false });
  const origin = await ensureLocalBuildPage(ENV);
  await openWalletAt(page, origin);
  await registerPasswordWallet(page, name, PASSWORD, keepUnlocked);
  return true;
}

/** How many display copies of the offline view the wallet's IndexedDB holds (entries with `syncedAt` and `accountId`). */
async function displayCopies(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('dfx-wallet');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const names = Array.from(db.objectStoreNames);
          if (names.length === 0) return resolve(0);
          let count = 0;
          let pending = names.length;
          for (const name of names) {
            const all = db.transaction(name, 'readonly').objectStore(name).getAll();
            all.onerror = () => reject(all.error);
            all.onsuccess = () => {
              for (const item of all.result as unknown[]) {
                const value = ((item as { value?: unknown })?.value ?? item) as Record<string, unknown> | undefined;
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

/** No display copy at all on the device: undefined, else the number of copies (for expectNoOfflineView). */
async function noDisplayCopy(page: Page): Promise<number | undefined> {
  const count = await displayCopies(page);
  return count === 0 ? undefined : count;
}

/**
 * Records in every document of `page` the moment the browser's latest offline event arrived (`__e2eOfflineAt`, wall
 * clock). The listener is registered before the app's code loads, so it runs before the app's own offline listeners on
 * window and the effects they start: for an event dispatched on window itself, Chromium runs the listeners in the order
 * they were registered, capture or not.
 */
async function recordOfflineAt(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.addEventListener(
      'offline',
      () =>
        ((window as unknown as { __e2eOfflineAt?: number }).__e2eOfflineAt =
          performance.timeOrigin + performance.now()),
    );
  });
}

/**
 * The open wallet keeps its last state in memory: while the browser is offline it shows read-only with the time of
 * its sync, Send opens nothing, and no request goes to wallet-api; back online the desk loads again. `whileOffline` runs
 * once the offline view shows, before the browser is back online.
 */
async function expectOfflineFromMemory(
  page: Page,
  context: BrowserContext,
  whileOffline?: () => Promise<void>,
): Promise<void> {
  // Counted from the page's own offline event on, which covers every reaction of the app to going offline (a retry, a
  // poll, a reconnect) and the Send click. A load the page started before that event (the desk's refresh after Reload
  // data, for example) is no request of the offline view. Both moments are taken in the browser on the wall clock: the
  // start of each request as the network stack records it (wallTime of Network.requestWillBeSent, also for a request
  // that fails offline, where Playwright's request timing stays empty) and the offline event in the page (recordOfflineAt),
  // so the time a request reaches this test plays no part.
  const requests: { name: string; at: number }[] = [];
  const cdp: CDPSession = await context.newCDPSession(page);
  cdp.on('Network.requestWillBeSent', ({ request, wallTime }) => {
    const { pathname } = new URL(request.url);
    if (pathname.includes('/v1/wallet/')) requests.push({ name: `${request.method} ${pathname}`, at: wallTime * 1000 });
  });
  await cdp.send('Network.enable');
  // Only the offline event of this call counts.
  await page.evaluate(() => delete (window as unknown as { __e2eOfflineAt?: number }).__e2eOfflineAt);
  await context.setOffline(true);
  const notice = page.getByTestId('passkey-offline');
  await expect(notice).toBeVisible({ timeout: 30_000 });
  await expect(notice.getByText(OFFLINE_LINE)).toBeVisible();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  expect(new URL(page.url()).pathname).toBe('/wallet');
  const offlineAt = await page.evaluate(() => (window as unknown as { __e2eOfflineAt?: number }).__e2eOfflineAt);
  if (offlineAt === undefined) throw new Error('the page got no offline event');
  const sent = requests.filter((request) => request.at >= offlineAt).map((request) => request.name);
  expect(sent, `requests to wallet-api since the page went offline: ${sent.join(', ')}`).toEqual([]);
  if (whileOffline) await whileOffline();
  // Never detached: once a second CDP session of the page is detached, Chromium's virtual authenticator no longer offers
  // its stored passkeys, and the next passkey login fails with NotSupportedError.
  await cdp.send('Network.disable');
  await context.setOffline(false);
  await expect(notice).toHaveCount(0, { timeout: 30_000 });
  await expectDesk(page);
}

/** Settings › Help › Reload data, and waits until the desk loaded from wallet-api again. */
async function reloadData(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Help');
  await page.getByRole('button', { name: 'Reload data' }).click();
  await expect(page.getByText('Data reloaded.')).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Reload data' })).toHaveCount(0);
}

test.describe('Offline view of a password wallet', () => {
  test.beforeEach(async ({ page }) => {
    await recordOfflineAt(page);
    await setWalletApiReachable(true, ENV);
  });

  test.afterEach(async ({ context }) => {
    await context.setOffline(false);
    await setWalletApiReachable(true, ENV);
  });

  // Both cases run in each run of walletPasskeyOnOpen (ON_OPEN_RUNS, see the header).
  for (const run of ON_OPEN_RUNS) {
    test(`kept unlocked on this device: the copy is kept, a reload while wallet-api cannot be reached shows it read-only${passkeyOnOpenRunTitle(run)}`, async ({
      page,
      context,
    }) => {
      test.setTimeout(300_000);
      // A reload of this tab is no opening in either position of walletPasskeyOnOpen.
      await followPasskeyOnOpen(context, run);
      const reload = followSwitch('walletReload');
      const offline = followSwitch('walletOfflineView');
      if (!(await passwordWallet(page, 'E2E offline password kept', true))) return;
      await expect(page.getByRole('button', { name: /^Total balance/ })).toBeVisible();
      if (!offline) return expectNoOfflineView(page, () => noDisplayCopy(page));
      // The copy on the device lies beside the reload entry: exactly one while walletReload is on, none while it is off.
      if (reload) await expect.poll(() => displayCopies(page), { timeout: 30_000 }).toBe(1);
      else expect(await displayCopies(page)).toBe(0);
      // In either position of walletReload, the open wallet shows its last state from memory while the browser is offline.
      await expectOfflineFromMemory(page, context);
      // Switch walletReload off: nothing is kept for a reload (no reload entry, no marker, no copy), and a
      // reload asks for the passkey without a password step.
      if (!reload) {
        expect(await keptReloadEntry(page)).toBeUndefined();
        expect(await reloadMarker(page)).toBeNull();
        expect(await keptDisplayCopy(page)).toBeUndefined();
        expect(await displayCopies(page)).toBe(0);
        await page.reload();
        await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
        await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
        await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
        expect(await keptReloadEntry(page)).toBeUndefined();
        expect(await reloadMarker(page)).toBeNull();
        return;
      }
      await expect.poll(async () => (await keptDisplayCopy(page)) !== undefined, { timeout: 30_000 }).toBe(true);
      const copy = (await keptDisplayCopy(page))!;
      expect(copy.keys).toEqual(expect.arrayContaining(['accountId', 'currency', 'network', 'syncedAt', 'v']));
      expect(copy.text).not.toContain(PASSWORD);

      await setWalletApiReachable(false, ENV);
      await page.reload();
      const notice = page.getByTestId('passkey-offline');
      await expect(notice).toBeVisible({ timeout: 60_000 });
      await expect(notice.getByText(OFFLINE_LINE)).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      expect(new URL(page.url()).pathname).toBe('/wallet');
      await expect(notice).toBeFocused();

      // wallet-api answers again: the device unlock opens the wallet without the password.
      await setWalletApiReachable(true, ENV);
      await page.reload();
      await expectDesk(page);
      await expect(notice).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);

      // Sign out removes the copy.
      await page.getByRole('button', { name: 'Settings' }).click();
      await page.getByRole('button', { name: 'Sign out' }).click();
      await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect.poll(async () => (await keptDisplayCopy(page)) === undefined, { timeout: 30_000 }).toBe(true);
    });

    test(`not kept on this device: no copy is written, the open wallet shows its last state offline, a reload shows none${passkeyOnOpenRunTitle(run)}`, async ({
      page,
      context,
    }) => {
      test.setTimeout(300_000);
      // Recorded before the first load; the run `runtime off` switches it off for every page of the context.
      const passkeyOnOpen = await followPasskeyOnOpen(context, run);
      const offline = followSwitch('walletOfflineView');
      if (!(await passwordWallet(page, 'E2E offline password not kept', false))) return;
      await expect(page.getByRole('button', { name: /^Total balance/ })).toBeVisible();
      if (!offline) return expectNoOfflineView(page, () => noDisplayCopy(page));
      expect(await displayCopies(page)).toBe(0);
      await reloadData(page);
      expect(await keptDisplayCopy(page)).toBeUndefined();

      // The open wallet keeps its last state in memory: offline it shows read-only, and nothing is written to the device.
      await expectOfflineFromMemory(page, context, async () => {
        expect(await keptDisplayCopy(page)).toBeUndefined();
      });
      expect(await keptDisplayCopy(page)).toBeUndefined();
      expect(await displayCopies(page)).toBe(0);
      const notice = page.getByTestId('passkey-offline');

      // A reload while wallet-api cannot be reached has no copy to show: the restore cannot check the session, so neither
      // the wallet nor the password step opens, and Log in shows.
      await setWalletApiReachable(false, ENV);
      await page.reload();
      await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
      await expect(notice).toHaveCount(0);
      await expect(page.getByText(OFFLINE_LINE)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);

      // wallet-api answers again. Only a build that restores the session of a reload (switch walletReload) can get back
      // to this wallet without the passkey, and only while the switch walletPasskeyOnOpen is off: while it is on, the
      // restore above ended holding nothing (no wallet, no password step, no offline view), so it spent the reload of that
      // document and removed the entry and the reload marker at once (connect-passkey.tsx, endReloadOfDocument of
      // passkey-reload.ts); the next load finds nothing to restore and asks for the passkey.
      const reload = followSwitch('walletReload');
      if (reload && passkeyOnOpen) {
        await expect.poll(async () => (await keptReloadEntry(page)) === undefined, { timeout: 30_000 }).toBe(true);
        expect(await reloadMarker(page)).toBeNull();
      }
      await setWalletApiReachable(true, ENV);
      await page.reload();
      if (reload && passkeyOnOpen) {
        await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
        await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
        expect(await keptReloadEntry(page)).toBeUndefined();
        // The passkey, then the password, opens the wallet; this visitor still does not keep it unlocked.
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible({ timeout: 60_000 });
        await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
        await page.getByRole('checkbox', { name: /^Keep the wallet unlocked on this device/ }).uncheck();
        await page.getByRole('button', { name: 'Unlock' }).click();
        await expectDesk(page);
        await expect(notice).toHaveCount(0);
        expect(await keptDisplayCopy(page)).toBeUndefined();
        return;
      }
      if (!reload) {
        // Switch walletReload off: nothing is kept for a reload (no reload entry, no marker) and nothing of the session is
        // restored, the reload asks for the passkey and shows no password step.
        await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
        await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
        expect(await keptReloadEntry(page)).toBeUndefined();
        expect(await reloadMarker(page)).toBeNull();
        return;
      }
      await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible({ timeout: 60_000 });
      await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
      // The unlock step offers "Keep the wallet unlocked on this device" again; this visitor still does not keep it.
      await page.getByRole('checkbox', { name: /^Keep the wallet unlocked on this device/ }).uncheck();
      await page.getByRole('button', { name: 'Unlock' }).click();
      await expectDesk(page);
      await expect(notice).toHaveCount(0);
      expect(await keptDisplayCopy(page)).toBeUndefined();
    });
  }
});
