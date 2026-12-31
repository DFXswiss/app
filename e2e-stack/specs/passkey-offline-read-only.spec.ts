/**
 * The offline view of the passkey wallet sends nothing (switch `walletOfflineView`, its value in `src/config/features/`;
 * scenario ID PW-OF-006 of the passkey wallet catalogue, #1964): the real frontend (the switch set of the run), wallet-api
 * with its own Postgres and sync service behind front-api, the Bitcoin regtest chain, and a Chromium virtual
 * authenticator with the PRF extension (fixtures/passkey-wallet.ts).
 *
 * Covered, for both ways the wallet loses wallet-api:
 * - the browser goes offline (Playwright's `setOffline`): the offline view shows the last synced state with the payment
 *   the wallet received, read-only; Receive, Send, Settings and the history row open nothing, and the page sends no
 *   request at all to the API origin (the DFX API and wallet-api behind front-api);
 * - the browser stays online and wallet-api cannot be reached (front-api's link to it switched off): Settings › Reload
 *   data fails, the offline view shows, and Receive, Send and Settings open nothing and send no POST (no receive
 *   address is asked for, no payment prepared); once wallet-api answers again, Try again opens the wallet.
 *
 * Both cases follow the switch `walletOfflineView` of the switch set the harness builds with (fixtures/switch-positions.ts):
 * while it is off they prove that no offline view shows and nothing is kept.
 *
 * A build of the test switch set receives the payment on the regtest chain. A build of another set refuses that chain, as
 * a hosted build does (CONTRIBUTING.md, "The switch set of a run"): the first case then goes offline with an empty
 * history and proves the rest of the view.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: the payment from the funding wallet of the regtest chain to the address the wallet shows
 * (fixtures/regtest.ts), and the outage of front-api's link to wallet-api (fixtures/wallet-api.ts).
 */

import type { Page, Request } from '@playwright/test';
import { expect, test } from './fixtures';
import { runSwitchSet } from './fixtures/feature-switches';
import {
  backToDesk,
  deskBalance,
  expectDesk,
  installPrfAuthenticator,
  openHistory,
  openReceiveAddress,
  openSettingsGroup,
  openWallet,
  registerWallet,
  reloadUntilShown,
} from './fixtures/passkey-wallet';
import { mineBlocks, payTo } from './fixtures/regtest';
import { expectNoOfflineView, followAppSwitch } from './fixtures/switch-positions';
import { keptDisplayCopy } from './fixtures/wallet-device';
import { setPriceMockMode, setWalletApiReachable } from './fixtures/wallet-api';

const OFFLINE_LINE = /^Last synchronized on .+/;
const OFFLINE_HINT = 'You are offline. Sending, receiving and changes need a connection.';

/**
 * The API origin the loc build calls (REACT_APP_API_URL of the frontend image, fixed, README "Quickstart"): front-api,
 * which answers the DFX API and forwards /v1/wallet/* to wallet-api.
 */
const API_ORIGIN = 'http://localhost:3000';

/** Records every request the page sends to the API origin from now on. */
function recordApiRequests(page: Page): Request[] {
  const requests: Request[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).origin === API_ORIGIN) requests.push(request);
  });
  return requests;
}

/** Receive, Send and Settings of the offline view only point to its notice: no page, no sheet, the notice has the focus. */
async function expectActionsOpenNothing(page: Page): Promise<void> {
  const notice = page.getByTestId('passkey-offline');
  for (const name of ['Receive', 'Send', 'Settings']) {
    await page.getByRole('button', { name, exact: true }).click();
    expect(new URL(page.url()).pathname).toBe('/wallet');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(notice).toBeFocused();
  }
}

/**
 * The offline view shows the state of a finished load; the desk shows before one ended (expectSynced of
 * passkey-offline.spec.ts), so this waits for the answer of Reload data.
 */
async function finishLoad(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Help');
  await page.getByRole('button', { name: 'Reload data' }).click();
  await expect(page.getByText('Data reloaded.')).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
}

test.describe('Passkey wallet offline view sends nothing', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setPriceMockMode('ok');
  });

  test.afterEach(async ({ context }) => {
    await context.setOffline(false);
    await setWalletApiReachable(true);
  });

  test('offline the last state shows read-only, with the received payment where the build serves regtest, and Receive, Send, Settings and its rows send no request', async ({
    page,
    context,
  }) => {
    test.setTimeout(300_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E offline read-only wallet');
    // The starting state: a confirmed payment the desk loaded from wallet-api, where the build serves the regtest chain.
    const paid = runSwitchSet() === 'test';
    const history = page.getByRole('region', { name: 'History' });
    const received = history.getByTestId('passkey-history-row').filter({ hasText: 'Received Bitcoin' }).first();
    if (paid) {
      const address = await openReceiveAddress(page);
      await backToDesk(page, 'Receive');
      await payTo(address, 50_000);
      await mineBlocks(1);
      await reloadUntilShown(page, history.getByRole('button').filter({ hasText: 'Received Bitcoin' }));
    } else {
      await finishLoad(page);
    }

    // Switch walletOfflineView off: no offline view, nothing kept.
    if (!followAppSwitch('walletOfflineView')) {
      await expectNoOfflineView(page, () => keptDisplayCopy(page));
      return;
    }

    const requests = recordApiRequests(page);
    await context.setOffline(true);
    const notice = page.getByTestId('passkey-offline');
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await expect(notice.getByText(OFFLINE_LINE)).toBeVisible();
    await expect(notice).toContainText(OFFLINE_HINT);

    // The last synced state: the received payment is in the history, as a row that opens no page.
    await openHistory(page);
    if (paid) await expect(received).toBeVisible();
    await expect(history.getByRole('button').filter({ hasText: 'Received Bitcoin' })).toHaveCount(0);
    await expect(history.getByRole('link')).toHaveCount(0);
    if (paid) await received.click();
    expect(new URL(page.url()).pathname).toBe('/wallet');

    await expectActionsOpenNothing(page);
    expect(requests.map((request) => `${request.method()} ${request.url()}`)).toEqual([]);

    // Back online the desk loads from wallet-api again, and the row opens its transaction page once more.
    await context.setOffline(false);
    await expect(notice).toHaveCount(0, { timeout: 30_000 });
    await expectDesk(page);
    if (paid) {
      await openHistory(page);
      await expect(history.getByRole('button').filter({ hasText: 'Received Bitcoin' })).toBeVisible({
        timeout: 30_000,
      });
    }
  });

  test('wallet-api cannot be reached: Reload data shows the offline view, which asks for no address and prepares no payment', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E unreachable read-only wallet');
    await expect(deskBalance(page)).toBeVisible({ timeout: 30_000 });
    await finishLoad(page);

    await setWalletApiReachable(false);
    // The visitor asks for the data while wallet-api cannot be reached: the load fails with front-api's 503.
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    const failed = page.waitForResponse(
      (response) => new URL(response.url()).pathname.startsWith('/v1/wallet/') && response.status() === 503,
    );
    await page.getByRole('button', { name: 'Reload data' }).click();
    await failed;
    const notice = page.getByTestId('passkey-offline');

    // Switch walletOfflineView off: the failed load shows no offline view, and no display copy is kept.
    if (!followAppSwitch('walletOfflineView')) {
      await page.waitForTimeout(2_000);
      await expect(notice).toHaveCount(0);
      await expect(page.getByText(OFFLINE_LINE)).toHaveCount(0);
      expect(await keptDisplayCopy(page)).toBeUndefined();
      return;
    }
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await expect(notice.getByText(OFFLINE_LINE)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reload data' })).toHaveCount(0);

    // A background load may still ask wallet-api for the data (GET); nothing is changed or sent.
    const requests = recordApiRequests(page);
    await expectActionsOpenNothing(page);
    expect(
      requests.filter((request) => request.method() !== 'GET').map((request) => `${request.method()} ${request.url()}`),
    ).toEqual([]);

    // wallet-api answers again: Try again loads the wallet, and the offline view ends.
    await setWalletApiReachable(true);
    await notice.getByRole('button', { name: 'Try again' }).click();
    await expect(notice).toHaveCount(0, { timeout: 30_000 });
    await expectDesk(page);
  });
});
