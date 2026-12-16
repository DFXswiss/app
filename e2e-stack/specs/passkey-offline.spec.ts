/**
 * The offline view of the passkey wallet against the real wallet-api (switch `walletOfflineView`, its value in
 * `src/config/features/`; owner decision of 2026-12-12: offline, the wallet shows its last state with "Last synchronized on"). The
 * real frontend (the switch set of the run), wallet-api with its own Postgres behind front-api, and a Chromium virtual
 * authenticator with the PRF extension (fixtures/passkey-wallet.ts).
 *
 * Covered: a wallet that loaded from wallet-api goes offline (the browser context loses its network): the desk shows
 * the last synced state with "Last synchronized on <date time>", Receive and Send open nothing and no request leaves
 * the page; back online the desk loads again from wallet-api and the line is gone; Sign out from the offline view locks
 * the wallet, and no display copy is left in the browser's storage.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: nothing. The network is taken away with Playwright's `setOffline`, which also sets
 * `navigator.onLine` and fires the browser's offline and online events.
 *
 * Covered elsewhere: the display copy on the device beside the reload entry, the offline view after a reload while
 * wallet-api cannot be reached, its return once wallet-api answers and Sign out of it run in passkey-reload.spec.ts on
 * the build of the feature pair, which reads wallet-api's feature `sessionReloadSecret` (without it a PRF wallet keeps
 * no reload entry) at runtime. Those cases follow it and the app switches `walletReload` and `walletOfflineView`: they
 * run the offline view while all are on and, while one is off, prove that nothing is kept for it and a reload shows
 * only the login form; they never skip. The end of that offline view when its entry becomes idle, its end by another
 * tab and the start of the installed app offline run in passkey-offline-kept.spec.ts, what the view sends in
 * passkey-offline-read-only.spec.ts and a password wallet in passkey-offline-password.spec.ts.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { followSwitch } from './fixtures/feature-switches';
import { expectDesk, installPrfAuthenticator, openWallet, registerWallet } from './fixtures/passkey-wallet';
import { setPriceMockMode, setWalletApiReachable } from './fixtures/wallet-api';

const OFFLINE_LINE = /^Last synchronized on .+/;

/** Every display copy of the offline view the browser keeps in IndexedDB (an entry with `syncedAt` and `accountId`). */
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

/** Counts the requests the page sends below /v1/wallet/ from now on. */
function countWalletRequests(page: Page): () => number {
  let requests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.includes('/v1/wallet/')) requests += 1;
  });
  return () => requests;
}

test.describe('Passkey wallet offline view with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setPriceMockMode('ok');
  });

  test.afterEach(async ({ context }) => {
    await context.setOffline(false);
  });

  test('offline the last synced state shows read-only; back online the line is gone; Sign out leaves no copy', async ({
    page,
    context,
  }) => {
    test.setTimeout(180_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E offline wallet');
    // The desk loaded from wallet-api: the history section and the total are there.
    await expect(page.getByRole('button', { name: /^Total balance/ })).toBeVisible();

    // Switch walletOfflineView off: the desk keeps no display copy and shows no offline view when the connection
    // drops; it has no route and no backend request of its own.
    if (!followSwitch('walletOfflineView')) {
      expect(await keptDisplayCopies(page)).toBe(0);
      await context.setOffline(true);
      // The desk notices the drop (the browser's offline event) and still shows no offline view.
      await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
      await page.waitForTimeout(2_000);
      await expect(page.getByTestId('passkey-offline')).toHaveCount(0);
      await expect(page.getByText(OFFLINE_LINE)).toHaveCount(0);
      expect(await keptDisplayCopies(page)).toBe(0);
      return;
    }

    // The connection drops.
    const requests = countWalletRequests(page);
    await context.setOffline(true);
    const notice = page.getByTestId('passkey-offline');
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await expect(notice.getByText(OFFLINE_LINE)).toBeVisible();
    await expect(notice).toContainText('You are offline. Sending, receiving and changes need a connection.');

    // Sending and receiving need the connection: the actions open nothing.
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await page.getByRole('button', { name: 'Settings' }).click();
    expect(new URL(page.url()).pathname).toBe('/wallet');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(notice).toBeFocused();
    expect(requests()).toBe(0);

    // Back online: the desk loads again from wallet-api, and the line is gone.
    await context.setOffline(false);
    await expect(notice).toHaveCount(0, { timeout: 30_000 });
    await expect.poll(requests, { timeout: 30_000 }).toBeGreaterThan(0);
    await expectDesk(page);

    // Offline again, Sign out from the offline view: the wallet locks and nothing of its state stays in the browser.
    await context.setOffline(true);
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await notice.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(OFFLINE_LINE)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    expect(await keptDisplayCopies(page)).toBe(0);
  });
});
