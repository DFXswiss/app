/**
 * Cancel payment of the passkey wallet against the real wallet-api (switch `walletBitcoinCancel` of the app in the
 * switch set of the run; wallet-api's feature `bitcoinCancel`, whose position is read at runtime): an unconfirmed payment
 * of the wallet is cancelled with a replacement that wallet-api prepares, the device signs, and the sync service sends;
 * once a block holds the replacement the payment is gone and the coins are back. The device is a Chromium virtual
 * authenticator with the PRF extension; the chain is the regtest chain of the harness (Bitcoin Core with full RBF).
 *
 * The cases run on the isolated loc build and wallet-api pair featureLocPair() picks from the switch set of the run (fixtures/hosted-
 * wallet.ts; compose.yml, "The isolated loc build on DEV's wallet-api profile"), not on the loc app. A run needs a wallet-api with the route
 * `POST /v1/wallet/bitcoin/:blockchain/outgoing/:txid/cancel` (DFXswiss/wallet-api#134). The first case reads the
 * position of `bitcoinCancel` in the pair's wallet-api (walletApiFeatures()) before any screen and, where it is off,
 * proves that wallet-api refuses the cancel route (403 `WalletFeatureDisabled`).
 *
 * The transaction links follow the app switches of the switch set of the run (fixtures/feature-switches.ts) and
 * wallet-api's feature `opaqueHistoryIds`, read at runtime; the cases assert no position of their own. While the app's
 * `walletOpaqueTxIds` and wallet-api's `opaqueHistoryIds` (DFXswiss/wallet-api#146) are on, the payment's transaction
 * page, the only place of Cancel payment, opens as /wallet/tx/<historyId>, wallet-api's opaque id of the payment's
 * history entry, and the txid is in no URL (e2e-stack/specs/passkey-tx-links.spec.ts covers the links themselves);
 * while either is off, it opens as /wallet/tx/<txid>. The home screen offers no Cancel payment. While
 * `walletBusinessHistory` is on (the merged history, wallet-api's `dfxHistory`), a tap on the history row of a payment
 * wallet-api still sends opens its Bitcoin page («Sent Bitcoin»); while the switch is off that case proves the Bitcoin
 * history's row opens the same page without any request for the merged history. There
 * is no list of outgoing payments of its own: the history row names wallet-api's status. The hand-off lives
 * only in the tab's memory: with the merged history and opaque links, a page reload of /wallet/tx/<historyId> shows the
 * merged history's entry of that id, not the Bitcoin page, which is accepted behaviour. So the cases reopen a payment
 * through its history row to read wallet-api's answer again, and a confirmed payment, whose row then opens its own
 * entry, is checked after a reload on the page its link opens: the merged entry or the Bitcoin page.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: a payment from the funding wallet of the regtest chain to the wallet's receive address, and the
 * blocks the tests mine. Outcomes are checked on the screen first, then where they land: wallet-api's outbox
 * (`btc_outgoing_transaction`, `bitcoin_prepared_payment`) and the chain.
 *
 * Not covered here (docs/test-architecture.md): the race of a payment mined before its queued replacement
 * (wallet-api's regtest test `bitcoin-cancel.regtest-spec.ts` stops its sync service for it, which this harness cannot
 * do per test; the screen of the state `confirmedFirst` is in the visual gate), and hardware wallets.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import {
  allowHostedNames,
  ensureLocalBuildPage,
  featureLocPair,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './fixtures/hosted-wallet';
import { expectWalletApiSideOff, recordRequests, WALLET_API_FEATURES_OF } from './fixtures/switch-off';
import {
  backToDesk,
  expectDesk,
  fillSendAmount,
  installPrfAuthenticator,
  openReceiveAddress,
  openSendAmount,
  registerWallet,
  reloadUntilShown,
} from './fixtures/passkey-wallet';
import { blockCount, mempoolTxids, mineBlocks, payTo, receiverAddress } from './fixtures/regtest';
import {
  countPaymentConfirmations,
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  walletAccountOfCredential,
  walletApiAsk,
  walletApiFeatures,
  walletDb,
  whileSubmitUnreachable,
} from './fixtures/wallet-api';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/**
 * The build and wallet-api pair of these cases: featureLocPair() (fixtures/hosted-wallet.ts) picks it from the switch set
 * of the run, and the cases read the position of wallet-api's feature `bitcoinCancel` in that pair at runtime
 * (walletApiFeatures()), never from a copy.
 */
const ENV = featureLocPair();

/** wallet-api's opaque id of a history entry: h- and 22 base64url characters. */
const HISTORY_ID = /^h-[A-Za-z0-9_-]{22}$/;

/** The last path segment of the page's URL, decoded. */
function lastSegment(page: Page): string {
  const path = new URL(page.url()).pathname.replace(/\/$/, '');
  return decodeURIComponent(path.slice(path.lastIndexOf('/') + 1));
}

/**
 * Whether the build links a transaction under wallet-api's opaque id: while the app's switch `walletOpaqueTxIds` (the
 * switch set of the run) and the pair's wallet-api feature `opaqueHistoryIds` (read at runtime; a wallet-api that names
 * no such feature fails the case) are on. Otherwise under the txid.
 */
async function opaqueLinks(): Promise<boolean> {
  const app = followSwitch('walletOpaqueTxIds');
  return followWalletApiFeature(await walletApiFeatures(ENV), 'opaqueHistoryIds') && app;
}

/** The payment's page is open under the id its link uses: the opaque id, the txid in no URL, or else the txid. */
function expectPaymentLink(page: Page, txid: string, opaque: boolean): void {
  if (opaque) {
    expect(lastSegment(page)).toMatch(HISTORY_ID);
    expect(page.url()).not.toContain(txid);
  } else {
    expect(lastSegment(page)).toBe(txid);
  }
}

/**
 * The history row of a payment wallet-api still sends, by the status wallet-api names under its date (the Bitcoin
 * history's unconfirmed row, the merged history's pending entry, or the payment's own row while the history does not
 * hold it yet). There is no list of outgoing payments of its own.
 */
function paymentRow(
  page: Page,
  status: string | RegExp = /Being sent|Sent, waiting for confirmation|Cancelling…/,
): Locator {
  return page.getByRole('region', { name: 'History' }).getByRole('button').filter({ hasText: status });
}

/**
 * From the payment's page (Bitcoin page or merged entry, both have Back) to the home screen and back through the
 * payment's history row: the hand-off that opens the Bitcoin page with wallet-api's current answer. The account holds
 * one payment; its cancelling replacement is no row of its own.
 */
async function reopenPayment(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectDesk(page);
  const row = paymentRow(page).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
}

/**
 * Opens the review of Cancel payment as a visitor does: the payment's history row, which offers no Cancel payment
 * itself, opens the payment's Bitcoin page; that page offers Cancel payment once wallet-api says the payment can be
 * cancelled. Until then the visitor goes back and opens the payment again, which reads wallet-api's answer again.
 */
async function openCancelReview(page: Page): Promise<Locator> {
  const row = paymentRow(page, 'Sent, waiting for confirmation');
  await reloadUntilShown(page, row);
  await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
  await row.click();
  const cancel = page.getByRole('button', { name: 'Cancel payment' });
  await expect(async () => {
    try {
      await expect(cancel).toBeVisible({ timeout: 10_000 });
    } catch (error) {
      await reopenPayment(page);
      throw error;
    }
  }).toPass({ timeout: 90_000 });
  await cancel.click();
  const review = page.getByTestId('passkey-cancel-payment');
  await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
  return review;
}

type Outbox = { txid: string; status: string; replaces_txid: string | null; amount: string; fee: string };

const outbox = (accountId: string) =>
  walletDb<Outbox>(
    `SELECT txid, status, replaces_txid, amount::text, fee::text FROM btc_outgoing_transaction
     WHERE wallet_account_id = $1 ORDER BY created_at`,
    [accountId],
    ENV,
  );

/** A funded wallet on the build of the pair that sent 15 000 sats, unconfirmed: its account and the payment's txid. */
async function walletWithUnconfirmedPayment(page: Page, name: string): Promise<{ accountId: string; txid: string }> {
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page);
  await openWalletAt(page, await ensureLocalBuildPage(ENV));
  await registerWallet(page, name);
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  await payTo(address, 200_000);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, ENV);
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    `wallet-api ${ENV} to store the passkey`,
    () => walletAccountOfCredential(credentialId, ENV),
    (row) => row !== undefined,
  );
  const accountId = account!.wallet_account_id;
  await waitForAccountSynced(accountId, 90_000, ENV);

  const amount = await openSendAmount(page, await receiverAddress(), ENV);
  await fillSendAmount(amount, 15_000);
  await amount.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
  // Opening Send asks wallet-api about the receive addresses after the one the funding used; until the sync service
  // has read them, prepare answers 409 AccountSyncPending ("still being synchronised") with Try again. The visitor
  // waits and tries again; so does the test, a bounded number of times.
  const confirm = page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' });
  const prepareError = page.getByTestId('passkey-send-review-error');
  for (let attempt = 0; ; attempt += 1) {
    await expect(confirm.or(prepareError)).toBeVisible({ timeout: 30_000 });
    if (await confirm.isVisible()) break;
    await expect(prepareError).toContainText('still being synchronised');
    expect(attempt, 'prepare still refused after the account was synced').toBeLessThan(5);
    await waitForAccountSynced(accountId, 90_000, ENV);
    await page.getByRole('button', { name: 'Try again' }).click();
  }
  await confirm.click();
  const done = page.getByTestId('passkey-send-done');
  await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
  const [sent] = await waitFor(
    'the payment to be broadcast',
    () => outbox(accountId),
    (rows) => rows[0]?.status === 'broadcast',
  );
  expect(await mempoolTxids()).toContain(sent.txid);
  await done.getByRole('button', { name: 'Done' }).click();
  await expectDesk(page);
  return { accountId, txid: sent.txid };
}

/** The page's cancel requests to wallet-api since the case began (beforeEach). */
let cancelRequests: string[] = [];

/**
 * The switch walletBitcoinCancel in the set of the run (fixtures/feature-switches.ts) and the pair's wallet-api feature
 * bitcoinCancel (read at runtime). While either is off Cancel payment is unreachable for the unconfirmed payment `txid`:
 * the home screen and the payment's history row offer none, its transaction page shows none, no request goes to the
 * cancel route, and wallet-api refuses that route where its own feature is off. Returns whether the case goes on with
 * the function.
 */
async function cancelOn(page: Page, txid: string): Promise<boolean> {
  const app = followSwitch('walletBitcoinCancel');
  // wallet-api's feature bitcoinCancel, read in the pair: while it is off wallet-api names no payment cancellable and
  // refuses the cancel route, so the payment's page offers no Cancel payment either.
  const api = followWalletApiFeature(await walletApiFeatures(ENV), 'bitcoinCancel');
  if (app && api) return true;
  const payment = paymentRow(page, 'Sent, waiting for confirmation');
  await reloadUntilShown(page, payment);
  await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
  await payment.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sent Bitcoin', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(txid, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
  expect(cancelRequests, 'requests to the cancel route').toEqual([]);
  await expectWalletApiSideOff('walletBitcoinCancel', ENV);
  return false;
}

/**
 * The payment's transaction page offers Cancel payment while the switch walletBitcoinCancel of the set of the run and the
 * pair's wallet-api feature bitcoinCancel are on (wallet-api answers the unconfirmed payment `cancellable`), and none
 * while either is off, with no request to the cancel route.
 */
async function expectCancelOffered(page: Page): Promise<void> {
  const app = followSwitch('walletBitcoinCancel');
  const api = followWalletApiFeature(await walletApiFeatures(ENV), 'bitcoinCancel');
  if (app && api) {
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toBeVisible({ timeout: 30_000 });
    return;
  }
  await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
  expect(cancelRequests, 'requests to the cancel route').toEqual([]);
}

test.describe('Passkey wallet: cancel a payment with wallet-api', () => {
  test.beforeEach(async ({ page }) => {
    cancelRequests = recordRequests(page, ['/v1/wallet/bitcoin/BitcoinRegtest/outgoing/']);
    await setWalletApiReachable(true, ENV);
  });

  test('wallet-api of the pair answers bitcoinCancel in the position it runs', async () => {
    // The cancel route checks its feature before the session (403 WalletFeatureDisabled when off), so without a session
    // it answers 401 SessionRequired only while the feature is on.
    const on = followWalletApiFeature(await walletApiFeatures(ENV), 'bitcoinCancel');
    if (!on) {
      await expectWalletApiSideOff('walletBitcoinCancel', ENV);
      return;
    }
    const [route] = WALLET_API_FEATURES_OF.walletBitcoinCancel.bitcoinCancel;
    expect(await walletApiAsk(route.method, route.path, ENV)).toEqual({ status: 401, code: 'SessionRequired' });
  });

  test('an unconfirmed payment is cancelled on its transaction page: replaced in the mempool, then gone for good', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const { accountId, txid } = await walletWithUnconfirmedPayment(page, 'E2E cancel wallet');
    if (!(await cancelOn(page, txid))) return;
    const opaque = await opaqueLinks();

    // wallet-api says the payment can be cancelled: its transaction page, opened from its history row, offers it.
    const review = await openCancelReview(page);
    // With opaque links the page opens under wallet-api's history id of the payment, never under its txid; without them
    // under its txid.
    expectPaymentLink(page, txid, opaque);
    await review.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible({
      timeout: 60_000,
    });

    // The node took the replacement and evicted the payment.
    const [, replacement] = await waitFor(
      'the replacement to be broadcast',
      () => outbox(accountId),
      (rows) => rows[1]?.replaces_txid === txid && rows[1]?.status === 'broadcast',
    );
    const mempool = await mempoolTxids();
    expect(mempool).toContain(replacement.txid);
    expect(mempool).not.toContain(txid);
    // The transaction page has no Reload data: it reloaded wallet-api's answer after the submit. The visitor reopens the
    // payment from the home screen, which reads wallet-api's answer again, until the sync service has seen the
    // replacement. (With the merged history and opaque links, a page reload of /wallet/tx/<historyId> would show the
    // merged history's entry of that id, not the Bitcoin page: the hand-off of the payment's row lives only in this
    // tab's memory.)
    await expect(async () => {
      await reopenPayment(page);
      await expect(page.getByTestId('passkey-cancellation')).toContainText(
        'A cancellation of this payment is being sent. It waits for confirmation.',
        { timeout: 10_000 },
      );
    }).toPass({ timeout: 90_000 });
    // One status: title and status line both say the cancellation is under way, never «Sent, waiting for
    // confirmation» next to it.
    const heading = page.getByRole('heading', { level: 1 });
    const status = page.getByText('Status', { exact: true }).locator('xpath=following-sibling::dd');
    await expect(heading).toHaveText('Cancelling…');
    await expect(status).toHaveText('Cancelling…');

    // Once a block holds the replacement, the payment is replaced. The visitor stays on its page: it reads wallet-api
    // again by itself while the cancellation waits, and says so in title and status, with the refund.
    await mineBlocks(1);
    await waitFor(
      'the payment to be replaced',
      () => outbox(accountId),
      (rows) => rows[0]?.status === 'replaced' && rows[1]?.status === 'confirmed',
    );
    await expect(page.getByTestId('passkey-cancellation')).toContainText('This payment was cancelled.', {
      timeout: 90_000,
    });
    await expect(heading).toHaveText('Cancelled');
    await expect(status).toHaveText('Cancelled');
    expectPaymentLink(page, txid, opaque);
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);

    // Back home, the cancelled payment is no payment wallet-api still sends: no history row names a sending state, and
    // there is no list of outgoing payments.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);
    await expect(page.getByTestId('passkey-outgoing')).toHaveCount(0);
    await expect(paymentRow(page)).toHaveCount(0, { timeout: 30_000 });
  });

  test('a tap on the merged history row of an unconfirmed payment opens its Bitcoin page with Cancel payment', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const historyRequests = recordRequests(page, ['/v1/wallet/history', '/v1/wallet/dfx-link']);
    const { txid } = await walletWithUnconfirmedPayment(page, 'E2E outgoing tap wallet');
    const opaque = await opaqueLinks();
    // The merged history needs the app switch walletBusinessHistory and the pair's wallet-api feature dfxHistory (read
    // here). While either is off there is no merged history row to hand off from. The desk shows the Bitcoin history,
    // whose row of the payment («Sent Bitcoin», wallet-api's status under its date) opens the Bitcoin page; there is no
    // merged entry and no list of outgoing payments. With the app switch off the page asks wallet-api for no merged
    // history or DFX link; with only wallet-api's feature off, wallet-api refuses what it asks. Either way wallet-api
    // refuses the merged-history routes where its feature is off.
    const appMerged = followSwitch('walletBusinessHistory');
    const apiMerged = followWalletApiFeature(await walletApiFeatures(ENV), 'dfxHistory');
    if (!appMerged || !apiMerged) {
      const history = page.getByRole('region', { name: 'History' });
      const bitcoinRow = paymentRow(page, 'Sent, waiting for confirmation');
      await reloadUntilShown(page, bitcoinRow, 180_000);
      await expect(page.getByTestId('passkey-outgoing')).toHaveCount(0);
      await expect(history.getByRole('button', { name: /^Sent(?! Bitcoin)/ })).toHaveCount(0);
      await bitcoinRow.first().click();
      await expect(page.getByRole('heading', { level: 1, name: 'Sent Bitcoin', exact: true })).toBeVisible({
        timeout: 30_000,
      });
      expectPaymentLink(page, txid, opaque);
      await expect(page.getByRole('region', { name: 'Chain transactions' })).toHaveCount(0);
      if (!appMerged) expect(historyRequests, 'requests for the merged history').toEqual([]);
      await expectWalletApiSideOff('walletBusinessHistory', ENV);
      return;
    }

    // The merged history (walletBusinessHistory, wallet-api's dfxHistory) holds the payment once the sync service has
    // read it from the mempool, titled «Sent», with wallet-api's status of the payment instead of «Pending»; until then
    // the payment is a row of its own («Sent Bitcoin»). One row of the payment in either case, no list of its own.
    const history = page.getByRole('region', { name: 'History' });
    const sentRow = history
      .getByRole('button', { name: /^Sent(?! Bitcoin)/ })
      .filter({ hasText: 'Sent, waiting for confirmation' });
    await reloadUntilShown(page, sentRow, 180_000);
    await expect(paymentRow(page, 'Sent, waiting for confirmation')).toHaveCount(1);
    await expect(page.getByTestId('passkey-outgoing')).toHaveCount(0);

    // A tap on the row opens the payment's Bitcoin page («Sent Bitcoin», the txid among its facts), not the merged
    // entry: with opaque links under wallet-api's opaque id, the same id as the merged entry's, and the txid in no URL;
    // without them under its txid. The home screen itself offers no Cancel payment.
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
    await sentRow.click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sent Bitcoin', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    const paymentId = lastSegment(page);
    expectPaymentLink(page, txid, opaque);
    await expect(page.getByText(txid, { exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Chain transactions' })).toHaveCount(0);
    await expectCancelOffered(page);

    // Back on the desk, the row of the same payment, still pending, opens the same Bitcoin page again (with opaque links
    // under the same opaque id) with Cancel payment, not its history entry («Sent»), without a reload.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);
    await sentRow.click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sent Bitcoin', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    expectPaymentLink(page, txid, opaque);
    if (opaque) expect(lastSegment(page)).toBe(paymentId);
    await expect(page.getByRole('region', { name: 'Chain transactions' })).toHaveCount(0);
    await expectCancelOffered(page);
  });

  test('a cancellation whose submit got no answer is submitted again with Try again, never a new one', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const { accountId, txid } = await walletWithUnconfirmedPayment(page, 'E2E cancel retry wallet');
    if (!(await cancelOn(page, txid))) return;
    const review = await openCancelReview(page);

    // The cancellation is prepared and, while wallet-api has transactionPasskeyConfirmation on, confirmed with the
    // passkey; wallet-api goes away the moment the signed one is submitted. front-api
    // answers 503, so nobody can tell whether it was sent: the review says so and offers to submit this same
    // cancellation again.
    const confirmations = countPaymentConfirmations(page);
    await whileSubmitUnreachable(
      page,
      async () => {
        await review.getByRole('button', { name: 'Cancel payment' }).click();
        await expect(review.getByRole('alert')).toHaveText(
          'The cancellation may have been sent. Try again submits this same cancellation again.',
          { timeout: 90_000 },
        );
      },
      ENV,
    );
    expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);

    // wallet-api is back: Try again submits the signed cancellation again, with the passkey confirmation it was signed
    // after: no second ceremony.
    await review.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible({
      timeout: 60_000,
    });
    const rows = await waitFor(
      'the replacement to be broadcast',
      () => outbox(accountId),
      (found) => found.some((row) => row.replaces_txid === txid && row.status === 'broadcast'),
    );
    const replacements = rows.filter((row) => row.replaces_txid === txid);
    expect(replacements).toHaveLength(1);
    expect(await mempoolTxids()).toContain(replacements[0].txid);
    const confirmationOn = followWalletApiFeature(await walletApiFeatures(ENV), 'transactionPasskeyConfirmation');
    expect(confirmations()).toBe(confirmationOn ? 1 : 0);
  });

  test('the open page of an unconfirmed payment shows its confirmation without a reload, and no Cancel payment', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const { accountId } = await walletWithUnconfirmedPayment(page, 'E2E confirm while open wallet');
    const payment = paymentRow(page, 'Sent, waiting for confirmation');
    await reloadUntilShown(page, payment);

    // The visitor opens the payment's page from its history row: it waits for a block and can be cancelled (while the
    // switch walletBitcoinCancel is on; while it is off the page offers no Cancel payment).
    await payment.click();
    const status = page.getByText('Status', { exact: true }).locator('xpath=following-sibling::dd');
    const date = page.getByText('Date', { exact: true }).locator('xpath=following-sibling::dd');
    await expect(page.getByRole('heading', { level: 1, name: 'Sent Bitcoin', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expectCancelOffered(page);
    await expect(status).not.toContainText(/^Confirmed/);
    await expect(date).toHaveText('Not yet in a block');

    // A block holds the payment. The visitor stays on the page: no reload, no Back. The page reads wallet-api again by
    // itself (every 30 seconds while the payment waits) and shows the confirmation with its date and block height.
    const height = (await blockCount()) + 1;
    await mineBlocks(1);
    await waitFor(
      'the payment to be confirmed',
      () => outbox(accountId),
      (rows) => rows[0]?.status === 'confirmed',
    );
    await expect(status).toContainText(/^Confirmed/, { timeout: 90_000 });
    await expect(date).not.toHaveText('Not yet in a block');
    await expect(page.getByText('Block height', { exact: true }).locator('xpath=following-sibling::dd')).toHaveText(
      String(height),
    );
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
  });

  test('Keep payment releases the prepared cancellation, and a confirmed payment is cancelled no more', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const { accountId, txid } = await walletWithUnconfirmedPayment(page, 'E2E keep wallet');
    if (!(await cancelOn(page, txid))) return;
    const review = await openCancelReview(page);
    await review.getByRole('button', { name: 'Keep payment' }).click();
    await expect(review).toHaveCount(0);

    // Cancel payment right again: wallet-api prepares a new cancellation (it ends a kept one that is not released yet).
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
    await review.getByRole('button', { name: 'Keep payment' }).click();
    await expect(review).toHaveCount(0);

    // The prepared replacements are released at once: no live prepared payment replaces the payment, nothing was sent.
    await waitFor(
      'the prepared cancellation to be released',
      () =>
        walletDb<{ live: string }>(
          `SELECT count(*)::text AS live FROM bitcoin_prepared_payment
           WHERE wallet_account_id = $1 AND replaces_txid = $2 AND expires_at > now()`,
          [accountId, txid],
          ENV,
        ),
      (rows) => rows[0]?.live === '0',
    );
    expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);

    // The payment is mined: wallet-api answers it cannot be cancelled any more, and the page offers nothing.
    await mineBlocks(1);
    await waitFor(
      'the payment to be confirmed',
      () => outbox(accountId),
      (rows) => rows[0]?.status === 'confirmed',
    );
    // A confirmed payment's row opens its own history entry, so the visitor reaches its page through its link. While
    // walletBusinessHistory and opaque links are on, a reload of /wallet/tx/<historyId> shows the merged history's
    // entry of that id («Sent», Completed once the sync service has read the block); otherwise the reload shows the
    // Bitcoin page of the payment (Confirmed), also with the merged history, which does not hold a txid. Neither offers
    // Cancel payment. The page has loaded wallet-api's answer before nothing is asserted.
    const opaque = await opaqueLinks();
    // The merged history's entry needs the app switch walletBusinessHistory and the pair's wallet-api feature dfxHistory.
    const appMerged = followSwitch('walletBusinessHistory');
    const apiMerged = followWalletApiFeature(await walletApiFeatures(ENV), 'dfxHistory');
    const mergedEntry = opaque && appMerged && apiMerged;
    const status = page.getByText('Status', { exact: true }).locator('xpath=following-sibling::dd');
    await expect(async () => {
      await page.reload();
      if (mergedEntry) {
        await expect(page.getByRole('heading', { level: 1, name: 'Sent', exact: true })).toBeVisible({
          timeout: 10_000,
        });
        await expect(status).toHaveText('Completed', { timeout: 10_000 });
      } else {
        await expect(status).toContainText(/^Confirmed/, { timeout: 10_000 });
      }
    }).toPass({ timeout: 90_000 });
    expectPaymentLink(page, txid, opaque);
    if (mergedEntry) {
      await expect(
        page.getByRole('region', { name: 'Chain transactions' }).getByText(txid, { exact: true }),
      ).toBeVisible();
    }
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
  });
});
