/**
 * More cases of the merged business history of the passkey wallet and of the link of the DFX account, next to
 * passkey-business-history.spec.ts, on the same stack: the isolated loc build of the app (compose.yml frontend-locdev) on http://localhost:3005, wallet-api in
 * DEV with its sync service (wallet-api features dfxHistory, businessReceipts, chainReceipts and opaqueHistoryIds,
 * DFXswiss/wallet-api src/config/environments/<env>.ts), the DFX API of the harness (switch walletHistoryGrant,
 * DFXswiss/backend src/config/environments/<env>.ts) and the regtest chain (fixtures/business-history.ts names where each
 * switch is set and how the cases read it). Each case opens its own wallets and depends on no other case.
 *
 * - The link is made once: a later DFX login of the same wallet finds the link active and asks the DFX API for no
 *   second grant.
 * - The passkey sign-in to DFX on /login/passkey makes the same link as the DFX login of a buy.
 * - A wallet-api without the link key (wallet-api-locdev-unlinked, compose.yml, reached through wallet-link-locdev's
 *   alternate upstream, whileWalletApiDevUnlinked) answers the link with 503 DfxLinkNotConfigured: the app revokes the
 *   grant the DFX API issued (DELETE /v1/historyGrant/:id) and shows no error; the buy page stays usable.
 * - The receipt of a chain entry: a payment the wallet sent, its entry page and its chain receipt.
 * - A DFX business entry: the visitor's buy order on the wallet's own buy page (with the app switch walletBuyFlow the
 *   wallet's two steps and "I have transferred", fixtures/wallet-buy.ts; without it Payment Information, then "Click
 *   here once you have issued the transfer") is a waiting transaction of the DFX account; after the link, wallet-api's sync
 *   service reads it with the grant and the merged history shows it as «Bought», with its entry page and its receipt.
 *   The wallet's own buy page needs the app switch walletTradePages (followTradePages); while it is off the DFX login of
 *   a buy hands off to the app's earlier /buy after the same link step, which the case proves, and the order placed there
 *   has no automated case (recorded as a gap, DFXswiss/app#2107). Every case that opens a buy (openBuy) follows the
 *   same switch.
 * - The send of the chain receipt case types its amount in the unit the app switch walletBtcAmount selects (BTC, or
 *   sats only).
 * - Another account's entry answers 404 HistoryEntryNotFound; the page shows «Transaction not found» under the kept
 *   address and nothing of that entry, and «Back to wallet» opens the desk.
 * - A reload on an entry page opens the same entry again. Like the reload of the buy-order case it follows the app
 *   switch walletReload and wallet-api's sessionReloadSecret (reloadOpenWallet of fixtures/business-history.ts): with
 *   both on the reload keeps the wallet without a passkey sign-in, otherwise the login form shows and «Log in» opens it.
 *   A run proves only the branch its positions select (DFXswiss/app#2107).
 * - A password account (a passkey without PRF) gets the same link, history, entry page and receipt as a PRF account
 *   (CONTRIBUTING.md, "Password wallets are equal to PRF wallets"). It follows the app switch passwordWallet and
 *   wallet-api's feature passwordWallet (passwordWalletOn of fixtures/password-wallet.ts): with either off it proves
 *   that a passkey without PRF makes no password account (no password step, the login's error, no account at wallet-api
 *   for the passkey, and wallet-api's 403 WalletFeatureDisabled where its feature is off).
 * - A phone-width screen shows the history, the entry page and the receipt without horizontal scrolling.
 *
 * Every case follows the app switch and the wallet-api features it depends on and never skips (followBusinessHistory of
 * fixtures/business-history.ts), as in passkey-business-history.spec.ts. The DFX API's switch walletHistoryGrant is not
 * followed: the link once, the sign-in on /login/passkey, the refusal with 503 DfxLinkNotConfigured, the buy order and the password account need it on
 * to get the grant, because the harness can neither read nor vary its position (fixtures/business-history.ts,
 * DFXswiss/app#2107).
 *
 * Owns no route: /wallet, /wallet/tx/:txid and /wallet/buy are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: nothing in wallet-api. In the DFX API only the starting state of the buy order case, as
 * passkey-wallet.spec.ts does for the wallet's own buy page: the KYC level, personal data and deposit limit of the
 * account the wallet's sign-in opened (no public endpoint sets them) and the IBAN added through the API. The order, the
 * grant, the link, the sync and the history are made by the app, the DFX API, wallet-api and its sync service.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  BUSINESS_RECEIPT,
  CHAIN_RECEIPT,
  DFX_LINK,
  dfxLinkRow,
  downloadReceipt,
  entryFact,
  entryIdOfUrl,
  ENV,
  expectBuyOpen,
  expectLinked,
  expectLinkRequests,
  followAppSwitch,
  followBusinessHistory,
  followTradePages,
  GRANT_DELETE,
  GRANT_POST,
  HISTORY,
  historyGrant,
  historyGrantsOfAccount,
  historyRegion,
  leaveBuyAfterLink,
  LINK_HINT,
  newDevWallet,
  openBuy,
  openEntry,
  openInApp,
  receivePayment,
  recordGap,
  recordLinkCalls,
  recordLinkRequests,
  registerDevWallet,
  reloadOpenWallet,
  waitForCalls,
  waitForLinkSynced,
} from './fixtures/business-history';
import { queryRows, waitForRow } from './fixtures/db';
import { cleanupCreatedData, createBankAccount, ensurePersonalDataComplete, trackRow } from './fixtures/factories';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import {
  bitcoinReceiveAddress,
  expectDesk,
  glassOn,
  leaveBankPurchase,
  loginWallet,
  openBankPurchase,
  openReceiveAddress,
  openSendAmount,
  reloadUntilShown,
  sendContinue,
  signOutWallet,
  walletPage,
} from './fixtures/passkey-wallet';
import { passwordWalletOn } from './fixtures/password-wallet';
import { pdfText, pdfTexts } from './fixtures/pdf-text';
import { blockCount, mineBlocks, receiverAddress } from './fixtures/regtest';
import { TEST_IBAN } from './fixtures/test-data';
import { quoteInWallet, toTheWallet, transferAndConfirm } from './fixtures/wallet-buy';
import {
  outgoingTransactions,
  resetWalletLink,
  setPriceMockMode,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  waitForSyncJobSuccess,
  whileWalletApiDevUnlinked,
} from './fixtures/wallet-api';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build calls its local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** The chain receipt of `txid`: its title, its direction and the txid (joined, since a wrapped txid is drawn in pieces). */
function expectChainReceipt(pdf: Buffer, txid: string, direction: 'Incoming payment' | 'Outgoing payment'): void {
  const text = pdfText(pdf);
  expect(text).toContain('Transaction receipt');
  expect(text).toContain(direction);
  expect(pdfTexts(pdf).join('')).toContain(txid);
}

/** The width the page's content takes, against the width of the screen. */
async function overflowsHorizontally(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
}

test.describe('Passkey wallet: merged history and DFX link cases with wallet-api', () => {
  test.beforeEach(async () => {
    // Reachable and on wallet-api-locdev, also after a case that ended inside whileWalletApiDevUnlinked.
    await resetWalletLink(ENV);
    await setPriceMockMode('ok');
  });

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('the DFX account is linked only once: the next DFX login asks DFX for no second grant', async ({ page }) => {
    test.setTimeout(420_000);
    if (!(await followBusinessHistory(page, HISTORY))) return;
    const { walletAccountId } = await newDevWallet(page, 'E2E business link once wallet');
    const calls = recordLinkCalls(page);
    const requests = recordLinkRequests(page);

    await openBuy(page);
    const grantId = await expectLinked(calls, walletAccountId);
    await leaveBuyAfterLink(page);
    expectLinkRequests(requests, { grantPost: 1, linkPut: 1, grantDelete: 0 });

    // The next sign-in of the same wallet, and its next DFX login of a buy.
    await signOutWallet(page);
    await loginWallet(page);
    await openBuy(page);
    // wallet-api answers the link as active, so the app stops there.
    const reads = await waitForCalls(calls, 'GET', DFX_LINK, 2);
    expect(reads[1].status).toBe(200);
    expect(reads[1].body).toMatchObject({ state: 'active' });
    // The amount card always holds an empty alert in the glass design; one with text would say something.
    await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
    // Once that link step is over too: still only the grant and the link of the first login, no revocation.
    await leaveBuyAfterLink(page);
    expectLinkRequests(requests, { grantPost: 1, linkPut: 1, grantDelete: 0 });

    // At DFX the account holds exactly the one grant of the first login, still active; at wallet-api the link is active.
    const grant = await historyGrant(grantId);
    expect(grant).toBeDefined();
    const grants = await historyGrantsOfAccount(grant!.userDataId);
    expect(grants.map((row) => row.id)).toEqual([grantId]);
    expect(grants[0].revoked).toBeNull();
    expect((await dfxLinkRow(walletAccountId))?.state).toBe('active');
  });

  test('the passkey sign-in to DFX on /login/passkey links the DFX account too', async ({ page }) => {
    test.setTimeout(420_000);
    if (!(await followBusinessHistory(page, HISTORY))) return;
    const { walletAccountId } = await newDevWallet(page, 'E2E business login link wallet');
    await signOutWallet(page);
    expect(await dfxLinkRow(walletAccountId)).toBeUndefined();
    const calls = recordLinkCalls(page);
    const requests = recordLinkRequests(page);

    // The page's own prompt is refused (installPrfAuthenticator: no click in this document yet), so the click signs in.
    await page.goto(`${new URL(page.url()).origin}/login/passkey?lang=en`);
    await page.getByRole('button', { name: 'Log in with existing wallet' }).click({ timeout: 30_000 });
    const grantId = await expectLinked(calls, walletAccountId);
    await expect(page).toHaveURL(/\/buy(\?|$)/, { timeout: 60_000 });

    // A buy of the wallet over the DFX session that is still open, and back to the desk: by then the link step is over,
    // and the page sent one grant and one link in all, no revocation. A new DFX login is the case above.
    await openInApp(page, '/wallet?lang=en');
    await expectDesk(page);
    await openBuy(page);
    await leaveBuyAfterLink(page);
    expectLinkRequests(requests, { grantPost: 1, linkPut: 1, grantDelete: 0 });
    expect((await historyGrant(grantId))?.revoked ?? null).toBeNull();
    expect((await dfxLinkRow(walletAccountId))?.state).toBe('active');
  });

  test('a wallet-api without the link key refuses the link with 503 DfxLinkNotConfigured, and the app revokes the grant without an error', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    if (!(await followBusinessHistory(page, HISTORY))) return;
    const { walletAccountId } = await newDevWallet(page, 'E2E business unlinked wallet');
    const calls = recordLinkCalls(page);
    const requests = recordLinkRequests(page);

    await whileWalletApiDevUnlinked(async () => {
      const ownPages = await openBuy(page);
      // wallet-api read no link (none), the DFX API issued a grant, and wallet-api refused to store it.
      const [saved] = await waitForCalls(calls, 'PUT', DFX_LINK);
      expect(saved.status).toBe(503);
      expect(saved.body).toMatchObject({ code: 'DfxLinkNotConfigured' });
      const [read] = await waitForCalls(calls, 'GET', DFX_LINK);
      expect(read.body).toMatchObject({ state: 'none' });
      const [post] = await waitForCalls(calls, 'POST', GRANT_POST);
      expect(post.status).toBe(201);
      const grantId = (post.body as { id: number }).id;

      // The app revokes exactly that grant at the DFX API with the same DFX session, so no unused grant stays active.
      const [revoked] = await waitForCalls(calls, 'DELETE', GRANT_DELETE);
      expect(revoked.path).toBe(`/v1/historyGrant/${grantId}`);
      expect(revoked.status).toBeGreaterThanOrEqual(200);
      expect(revoked.status).toBeLessThan(300);
      await waitFor(
        `the DFX API to mark history grant ${grantId} revoked`,
        () => historyGrant(grantId),
        (row) => row?.revoked != null,
        30_000,
      );

      // No screen of its own and no error: the buy page walletTradePages selects stays open and usable.
      await expectBuyOpen(page, ownPages);
      await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
      await expect(page.getByText(LINK_HINT)).toHaveCount(0);
      // Once the link step is over: exactly one grant, one refused link and one revocation, none of them twice.
      await leaveBuyAfterLink(page);
      expectLinkRequests(requests, { grantPost: 1, linkPut: 1, grantDelete: 1 });
    }, ENV);
    // Nothing is linked at wallet-api.
    expect(await dfxLinkRow(walletAccountId)).toBeUndefined();
  });

  test('a sent payment opens its entry page and downloads its chain receipt', async ({ page }) => {
    test.setTimeout(600_000);
    if (!(await followBusinessHistory(page, CHAIN_RECEIPT))) return;
    const { walletAccountId } = await newDevWallet(page, 'E2E business send wallet');
    await receivePayment(page, 200_000);
    await waitForSyncJobSuccess('price-quotes', 200_000, ENV);
    // The desk asked about the next receive addresses after the payment; prepare refuses them until synced.
    await waitForAccountSynced(walletAccountId, 90_000, ENV);

    const destination = await receiverAddress();
    const amount = await openSendAmount(page, destination, ENV);
    // The amount step opens in BTC while the app switch walletBtcAmount is on, otherwise it takes sats only: the same
    // 15 000 sats either way.
    if (followAppSwitch('walletBtcAmount')) await amount.getByLabel('Amount (BTC)').fill('0.00015');
    else await amount.getByLabel('Amount (sats)').fill('15000');
    await sendContinue(amount).click();
    const review = page.getByTestId('passkey-send-review');
    await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
    // Until the sync service has read the addresses Send asked about, prepare answers 409 AccountSyncPending with Try
    // again; the visitor waits and tries again, a bounded number of times (as passkey-fiat-values.spec.ts does).
    const confirm = review.getByRole('button', { name: 'Confirm and send' });
    const prepareError = page.getByTestId('passkey-send-review-error');
    for (let attempt = 0; ; attempt += 1) {
      await expect(confirm.or(prepareError)).toBeVisible({ timeout: 30_000 });
      if (await confirm.isVisible()) break;
      await expect(prepareError).toContainText('still being synchronised');
      expect(attempt, 'prepare still refused after the account was synced').toBeLessThan(5);
      await waitForAccountSynced(walletAccountId, 90_000, ENV);
      await page.getByRole('button', { name: 'Try again' }).click();
    }
    await confirm.click();
    const done = page.getByTestId('passkey-send-done');
    await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
    const [sent] = await waitFor(
      'the payment to be broadcast',
      () => outgoingTransactions(walletAccountId, ENV),
      (rows) => rows[0]?.status === 'broadcast',
    );
    await done.getByRole('button', { name: 'Done' }).click();
    await expectDesk(page);

    await mineBlocks(1);
    await waitForChainTip(await blockCount(), 60_000, ENV);
    const row = historyRegion(page)
      .getByRole('button')
      .filter({ hasText: 'Sent' })
      .filter({ hasNotText: 'yourself' })
      .filter({ hasText: '−' });
    await reloadUntilShown(page, row.filter({ hasNotText: /Pending|Processing|Unconfirmed/ }), 180_000);

    await openEntry(page, row, 'Sent', sent.txid);
    // The status row says completed, and the confirmed payment has its completion time.
    await expect(entryFact(page, 'Status')).toHaveText('Completed');
    await expect(entryFact(page, 'Completed')).not.toBeEmpty();
    expectChainReceipt(await downloadReceipt(page), sent.txid, 'Outgoing payment');
  });

  test("a buy order on the wallet's own buy page shows as a DFX entry of the merged history, with its receipt", async ({
    page,
  }) => {
    test.setTimeout(900_000);
    if (!(await followBusinessHistory(page, BUSINESS_RECEIPT))) return;
    const { walletAccountId } = await newDevWallet(page, 'E2E business buy wallet');
    // A new wallet receives on index 0, the same address the wallet signs in to DFX with.
    const address = await openReceiveAddress(page);
    const calls = recordLinkCalls(page);
    const requests = recordLinkRequests(page);

    // The first DFX login of a buy links the DFX account, on the buy page walletTradePages selects.
    const ownPages = followTradePages();
    await openBankPurchase(page);
    await expectBuyOpen(page, ownPages);
    await expectLinked(calls, walletAccountId);
    if (!ownPages) {
      // The switch off: the login linked the account and handed off to the app's earlier /buy, so the wallet's own buy
      // page, and with it this order, is unreachable. Once the link step is over: one grant, one link, no revocation.
      await leaveBuyAfterLink(page);
      expectLinkRequests(requests, { grantPost: 1, linkPut: 1, grantDelete: 0 });
      recordGap(
        'walletTradePages off: a buy order placed on the earlier /buy page and its entry in the merged history have no automated case (DFXswiss/app#2107)',
      );
      return;
    }
    await leaveBankPurchase(page, () => walletPage(page, 'Buy').getByRole('button', { name: 'Back' }).click());

    // Starting state of a tradable account (as passkey-wallet.spec.ts, "own buy and sell pages"): KYC, personal data,
    // a deposit limit and an IBAN of the account the wallet's sign-in opened; the reload starts the DFX session again.
    const user = await waitForRow<{ id: number; userDataId: number }>(
      `SELECT id, "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [address],
      30_000,
    );
    trackRow('user_data', user.userDataId);
    await queryRows(`UPDATE user_data SET "kycLevel" = 50, "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
    await ensurePersonalDataComplete(user.userDataId, {});
    const jwt = await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'));
    expect(jwt).toBeTruthy();
    await createBankAccount(jwt as string, { iban: TEST_IBAN, label: 'Wallet history BA' });
    // The reload loads the app again, which reads the account's new state with the stored DFX session; the wallet opens
    // again as walletReload and wallet-api's sessionReloadSecret decide (reloadOpenWallet).
    await reloadOpenWallet(page, async () => {
      await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/, { timeout: 30_000 });
      // Receive asks for the family again while Spark is on as well. Bank purchase buys to the Bitcoin address.
      await bitcoinReceiveAddress(walletPage(page, 'Receive'));
      if (!glassOn()) {
        await expect(walletPage(page, 'Receive').getByRole('button', { name: 'Bank purchase' })).toBeVisible({
          timeout: 30_000,
        });
      }
    });

    // The visitor's order: the quote, then the confirmation of the transfer.
    // The DEV build's switch walletBuyFlow decides the buy page: the wallet's own two steps (fixtures/wallet-buy.ts, as
    // passkey-wallet.spec.ts buys), or the earlier form with its payment information.
    const openTile = () => openBankPurchase(page);
    const buy = walletPage(page, 'Buy');
    let leave: () => Promise<void>;
    if (followAppSwitch('walletBuyFlow')) {
      const offer = await quoteInWallet(page, { open: openTile });
      await transferAndConfirm(page, offer, address);
      leave = () => buy.getByRole('button', { name: toTheWallet() }).click();
    } else {
      await openTile();
      await expect(buy.getByRole('heading', { name: 'Payment Information' })).toBeVisible({ timeout: 60_000 });
      const confirmed = page.waitForResponse(
        (response) =>
          /\/v1\/buy\/paymentInfos\/\d+\/confirm$/.test(new URL(response.url()).pathname) &&
          response.request().method() === 'PUT',
        { timeout: 30_000 },
      );
      await buy.getByRole('button', { name: 'Click here once you have issued the transfer' }).click();
      expect((await confirmed).ok()).toBe(true);
      leave = () => buy.getByRole('button', { name: 'Finish' }).click();
    }
    // Leaving closes into the desk, which loads its history: by then the link steps of both DFX logins are over.
    const historyLoaded = page.waitForResponse(
      (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === '/v1/wallet/history',
      { timeout: 60_000 },
    );
    await leave();
    await expect(page).toHaveURL(/\/wallet(\?|$)/, { timeout: 30_000 });
    await expectDesk(page);
    expect((await historyLoaded).status()).toBe(200);
    // The link of the first login stays the only one: one grant, one link, no revocation.
    expectLinkRequests(requests, { grantPost: 1, linkPut: 1, grantDelete: 0 });

    // wallet-sync-dev reads the DFX account with the grant (every 5 minutes, every 30 s while a transaction of the last
    // day is open); the merged history then holds the order as a buy of the DFX account.
    await waitForLinkSynced(walletAccountId);
    const row = historyRegion(page).getByRole('button').filter({ hasText: 'Bought' });
    await reloadUntilShown(page, row, 420_000);

    await openEntry(page, row, 'Bought');
    // The state DFX reports for the order, as the app's transaction screen names it.
    await expect(entryFact(page, 'DFX status')).toHaveText('Waiting for payment');
    await waitForSyncJobSuccess('price-quotes', 200_000, ENV);
    const pdf = await downloadReceipt(page);
    expect(pdfText(pdf)).toContain('Receipt of a DFX transaction');
  });

  test("another account's entry answers not found and shows no entry of that account", async ({ page }) => {
    test.setTimeout(480_000);
    if (!(await followBusinessHistory(page, HISTORY))) return;
    const { device } = await newDevWallet(page, 'E2E business first account');
    const { txid, row } = await receivePayment(page, 40_000);
    // The entry's id in the form opaqueHistoryIds gives it (openEntry follows and checks it).
    const foreignId = await openEntry(page, row, 'Received', txid);
    const foreignPath = `/v1/wallet/history/${encodeURIComponent(foreignId)}`;
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);

    // A second account on the same device: the first one's passkey is gone, the visitor creates a new wallet.
    await signOutWallet(page);
    await device.clear();
    await registerDevWallet(page, device, 'E2E business second account');

    const answered = page.waitForResponse(
      (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === foreignPath,
      { timeout: 30_000 },
    );
    await openInApp(page, `/wallet/tx/${encodeURIComponent(foreignId)}`);
    const answer = await answered;
    expect(answer.status()).toBe(404);
    expect(await answer.json()).toMatchObject({ code: 'HistoryEntryNotFound' });
    // On HistoryEntryNotFound the entry page shows the Bitcoin page of the id (PasskeyBusinessDetail's fallback). That
    // page finds no transaction of this wallet under the other account's id, in either form of the id (h- while
    // opaqueHistoryIds is on, c-<network>-<txid> while it is off): «Transaction not found», the address bar keeps the id.
    await expect(page.getByRole('heading', { level: 1, name: 'Transaction not found', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      page.getByText('This transaction is not in the history of this wallet.', { exact: true }),
    ).toBeVisible();
    expect(entryIdOfUrl(page)).toBe(foreignId);
    // Nothing of the other account's entry: no title, txid, chain transactions or receipt.
    await expect(page.getByRole('heading', { level: 1, name: 'Received' })).toHaveCount(0);
    await expect(page.getByText(txid, { exact: true })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Chain transactions' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Download receipt (PDF)', exact: true })).toHaveCount(0);
    // «Back to wallet» opens this wallet's desk.
    await page.getByRole('button', { name: 'Back to wallet', exact: true }).click();
    await expectDesk(page);
  });

  test('a reload on the entry page opens the same entry again', async ({ page }) => {
    test.setTimeout(420_000);
    if (!(await followBusinessHistory(page, HISTORY))) return;
    await newDevWallet(page, 'E2E business reload wallet');
    const { txid, row } = await receivePayment(page, 50_000);
    const id = await openEntry(page, row, 'Received', txid);

    // Kept by the reload (walletReload and sessionReloadSecret on) without a passkey sign-in, else after «Log in».
    await reloadOpenWallet(page, async () => {
      await expect(page.getByRole('heading', { level: 1, name: 'Received', exact: true })).toBeVisible({
        timeout: 60_000,
      });
    });
    expect(entryIdOfUrl(page)).toBe(id);
    await expect(
      page.getByRole('region', { name: 'Chain transactions' }).getByText(txid, { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('a password account links its DFX account and shows the payment, its entry page and its receipt', async ({
    page,
  }) => {
    test.setTimeout(720_000);
    if (!(await followBusinessHistory(page, CHAIN_RECEIPT))) return;
    // The password account needs the app switch passwordWallet and wallet-api's feature of the same name; with either off
    // the case proves that no password account can be made (passwordWalletOn, fixtures/password-wallet.ts) and ends.
    if (!(await passwordWalletOn(page, 'E2E business password wallet off'))) return;
    const { walletAccountId } = await newDevWallet(page, 'E2E business password wallet', 'password');
    const { txid, row } = await receivePayment(page, 60_000);
    await waitForSyncJobSuccess('price-quotes', 200_000, ENV);

    // The same DFX login of a buy links the account of a password wallet, with the same calls as for a PRF wallet.
    const calls = recordLinkCalls(page);
    const requests = recordLinkRequests(page);
    await openBuy(page);
    await expectLinked(calls, walletAccountId);
    await leaveBuyAfterLink(page);
    expectLinkRequests(requests, { grantPost: 1, linkPut: 1, grantDelete: 0 });
    await waitForLinkSynced(walletAccountId);

    await reloadUntilShown(page, row, 60_000);
    await openEntry(page, row, 'Received', txid);
    expectChainReceipt(await downloadReceipt(page), txid, 'Incoming payment');
  });
});

test.describe('Passkey wallet: merged history on a phone-width screen', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async () => {
    // Reachable and on wallet-api-locdev, also after a case that ended inside whileWalletApiDevUnlinked.
    await resetWalletLink(ENV);
    await setPriceMockMode('ok');
  });

  test('on a phone-width screen the history opens the entry page and its receipt downloads', async ({ page }) => {
    test.setTimeout(420_000);
    if (!(await followBusinessHistory(page, CHAIN_RECEIPT))) return;
    await newDevWallet(page, 'E2E business phone wallet');
    const { txid, row } = await receivePayment(page, 70_000);
    await waitForSyncJobSuccess('price-quotes', 200_000, ENV);
    expect(await overflowsHorizontally(page)).toBe(false);

    await openEntry(page, row, 'Received', txid);
    expect(await overflowsHorizontally(page)).toBe(false);
    // Below the facts on a short screen the visitor scrolls to the button; the click scrolls it into view.
    expectChainReceipt(await downloadReceipt(page), txid, 'Incoming payment');

    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(row).toBeVisible({ timeout: 30_000 });
  });
});
