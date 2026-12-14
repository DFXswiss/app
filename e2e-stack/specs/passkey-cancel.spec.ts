/**
 * Cancel payment of the passkey wallet against the real wallet-api (switch `walletBitcoinCancel` of the app, on in
 * test.json; wallet-api's feature `bitcoinCancel`, on only in its `dev` environment): an unconfirmed payment
 * of the wallet is cancelled with a replacement that wallet-api prepares, the device signs, and the sync service sends;
 * once a block holds the replacement the payment is gone and the coins are back. The device is a Chromium virtual
 * authenticator with the PRF extension; the chain is the regtest chain of the harness (Bitcoin Core with full RBF).
 *
 * The cases run on the DEV build of the app (the API and public URL of scripts/build.sh dev; with the switch set prd the STG pair, featurePair) on
 * http://localhost:3003 against wallet-api in DEV behind front-api-dev (compose.yml, "The hosted relying parties"), the one wallet-api of the harness with
 * `bitcoinCancel` on. A run needs a wallet-api with the route `POST /v1/wallet/bitcoin/:blockchain/outgoing/:txid/cancel`
 * (DFXswiss/wallet-api#134, on wallet-api's develop). The first case checks that `bitcoinCancel` is on before any
 * screen.
 *
 * The transaction links follow the app switches of test.json the DEV build uses (fixtures/feature-switches.ts,
 * src/config/features/test.json) and wallet-api's config; the cases assert no position of their own. While the app's
 * `walletOpaqueTxIds` and wallet-api's `opaqueHistoryIds` (DFXswiss/wallet-api#146) are on, Cancel payment opens the
 * transaction page as /wallet/tx/<historyId>, wallet-api's opaque id of the payment's history entry, and the txid is in
 * no URL (e2e-stack/specs/passkey-tx-links.spec.ts covers the links themselves); while either is off, it opens as
 * /wallet/tx/<txid>. While `walletBusinessHistory` is on (the merged history, wallet-api's `dfxHistory`), a tap on a
 * payment of Outgoing payments opens its Bitcoin page («Sent Bitcoin»), and once that page is left, the payment's
 * merged history row opens its history entry («Sent»); that case is skipped while the switch is off. The hand-off lives
 * only in the tab's memory: with the merged history and opaque links, a page reload of /wallet/tx/<historyId> shows the
 * merged history's entry of that id, not the Bitcoin page, which is accepted behaviour. So the cases reopen a payment
 * through Outgoing payments to read wallet-api's answer again, and a confirmed payment, which leaves Outgoing payments,
 * is checked after a reload on the page its link opens: the merged entry or the Bitcoin page.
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

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import {
  allowHostedNames,
  ensureLocalBuildPage,
  featurePair,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './fixtures/hosted-wallet';
import { expectWalletApiSideOff, recordRequests } from './fixtures/switch-off';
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
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  walletAccountOfCredential,
  walletApiGet,
  walletDb,
  whileWalletApiUnreachable,
} from './fixtures/wallet-api';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/**
 * The build and wallet-api pair of these cases (fixtures/hosted-wallet.ts, featurePair): with the switch set `test` the
 * DEV pair, whose wallet-api has `bitcoinCancel` on; with the switch set `prd` the STG pair, whose wallet-api runs the
 * switches of Production.
 */
const ENV = featurePair();

/** wallet-api's opaque id of a history entry: h- and 22 base64url characters. */
const HISTORY_ID = /^h-[A-Za-z0-9_-]{22}$/;

/** The last path segment of the page's URL, decoded. */
function lastSegment(page: Page): string {
  const path = new URL(page.url()).pathname.replace(/\/$/, '');
  return decodeURIComponent(path.slice(path.lastIndexOf('/') + 1));
}

/**
 * Whether the DEV build links a transaction under wallet-api's opaque id: while the app's switch `walletOpaqueTxIds`
 * (test.json) and wallet-api's `opaqueHistoryIds` (its config) are on. Otherwise under the txid.
 */
async function opaqueLinks(): Promise<boolean> {
  if (!followSwitch('walletOpaqueTxIds')) return false;
  const config = await walletApiGet('/v1/wallet/config', ENV);
  return (config.body as { features?: Record<string, boolean> }).features?.opaqueHistoryIds === true;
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
 * From the payment's page (Bitcoin page or merged entry, both have Back) to the home screen and back through the
 * payment's row of Outgoing payments: the hand-off that opens the Bitcoin page with wallet-api's current answer. The
 * account holds one payment; its cancelling replacement is not listed.
 */
async function reopenPayment(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectDesk(page);
  const row = page.getByTestId('passkey-outgoing').getByRole('listitem').first().getByRole('button').first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
}

type Outbox = { txid: string; status: string; replaces_txid: string | null; amount: string; fee: string };

const outbox = (accountId: string) =>
  walletDb<Outbox>(
    `SELECT txid, status, replaces_txid, amount::text, fee::text FROM btc_outgoing_transaction
     WHERE wallet_account_id = $1 ORDER BY created_at`,
    [accountId],
    ENV,
  );

/** A funded wallet on the DEV build that sent 15 000 sats, unconfirmed: its account and the payment's txid. */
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
    'wallet-api in DEV to store the passkey',
    () => walletAccountOfCredential(credentialId, ENV),
    (row) => row !== undefined,
  );
  const accountId = account!.wallet_account_id;
  await waitForAccountSynced(accountId, 90_000, ENV);

  const amount = await openSendAmount(page, await receiverAddress());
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
 * The switch walletBitcoinCancel in the set of the run (fixtures/feature-switches.ts). While it is off Cancel payment is
 * unreachable for the unconfirmed payment `txid`: Outgoing payments lists the payment without it, its transaction page
 * shows none, no request goes to the cancel route, and wallet-api refuses that route where its own switch is off.
 * Returns whether the case goes on with the function.
 */
async function cancelOn(page: Page, txid: string): Promise<boolean> {
  if (followSwitch('walletBitcoinCancel')) return true;
  const outgoing = page.getByTestId('passkey-outgoing');
  const payment = outgoing.getByRole('button').filter({ hasText: 'Sent, waiting for confirmation' });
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

test.describe('Passkey wallet: cancel a payment with wallet-api', () => {
  test.beforeEach(async ({ page }) => {
    cancelRequests = recordRequests(page, ['/v1/wallet/bitcoin/BitcoinRegtest/outgoing/']);
    await setWalletApiReachable(true, ENV);
  });

  test('wallet-api of the pair answers bitcoinCancel in the position it runs', async () => {
    const config = await walletApiGet('/v1/wallet/config', ENV);
    const on = followWalletApiFeature((config.body as { features: Record<string, boolean> }).features, 'bitcoinCancel');
    if (!on) await expectWalletApiSideOff('walletBitcoinCancel', ENV);
  });

  test('an unconfirmed payment is cancelled from the home screen: replaced in the mempool, then gone for good', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const { accountId, txid } = await walletWithUnconfirmedPayment(page, 'E2E cancel wallet');
    if (!(await cancelOn(page, txid))) return;
    const opaque = await opaqueLinks();

    // wallet-api says the payment can be cancelled: Outgoing payments offers it, and it opens the review.
    const outgoing = page.getByTestId('passkey-outgoing');
    await reloadUntilShown(page, outgoing.getByRole('button', { name: 'Cancel payment' }));
    await outgoing.getByRole('button', { name: 'Cancel payment' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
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
    // merged history's entry of that id, not the Bitcoin page: the hand-off of Outgoing payments lives only in this
    // tab's memory.)
    await expect(async () => {
      await reopenPayment(page);
      await expect(page.getByTestId('passkey-cancellation')).toContainText(
        'A cancellation of this payment is being sent. It waits for confirmation.',
        { timeout: 10_000 },
      );
    }).toPass({ timeout: 90_000 });

    // Once a block holds the replacement, the payment is replaced: Outgoing payments still lists it («Cancelled»), and
    // its page says so with the refund.
    await mineBlocks(1);
    await waitFor(
      'the payment to be replaced',
      () => outbox(accountId),
      (rows) => rows[0]?.status === 'replaced' && rows[1]?.status === 'confirmed',
    );
    await expect(async () => {
      await reopenPayment(page);
      await expect(page.getByTestId('passkey-cancellation')).toContainText('This payment was cancelled.', {
        timeout: 10_000,
      });
    }).toPass({ timeout: 90_000 });
    expectPaymentLink(page, txid, opaque);
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
  });

  test('a tap on an unconfirmed payment opens its Bitcoin page, and its merged history row its entry', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const historyRequests = recordRequests(page, ['/v1/wallet/history', '/v1/wallet/dfx-link']);
    const { txid } = await walletWithUnconfirmedPayment(page, 'E2E outgoing tap wallet');
    const opaque = await opaqueLinks();
    // Switch walletBusinessHistory off: the desk shows the Bitcoin history, which holds the payment as «Sent Bitcoin»;
    // the tap on Outgoing payments and the history row both open the Bitcoin page, there is no merged entry, and the
    // page asks wallet-api for no merged history or DFX link (refused by wallet-api where its own switch is off).
    if (!followSwitch('walletBusinessHistory')) {
      const history = page.getByRole('region', { name: 'History' });
      const bitcoinRow = history.getByRole('button').filter({ hasText: 'Sent Bitcoin' });
      await reloadUntilShown(page, bitcoinRow, 180_000);
      await page
        .getByTestId('passkey-outgoing')
        .getByRole('button')
        .filter({ hasText: 'Sent, waiting for confirmation' })
        .click();
      await expect(page.getByRole('heading', { level: 1, name: 'Sent Bitcoin', exact: true })).toBeVisible({
        timeout: 30_000,
      });
      expectPaymentLink(page, txid, opaque);
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expectDesk(page);
      await bitcoinRow.first().click();
      await expect(page.getByRole('heading', { level: 1, name: 'Sent Bitcoin', exact: true })).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByRole('region', { name: 'Chain transactions' })).toHaveCount(0);
      expect(historyRequests, 'requests for the merged history').toEqual([]);
      await expectWalletApiSideOff('walletBusinessHistory', ENV);
      return;
    }

    // The merged history (walletBusinessHistory, wallet-api's dfxHistory) holds the payment once the sync service has
    // read it from the mempool, titled «Sent»; the Bitcoin history then holds it too.
    const history = page.getByRole('region', { name: 'History' });
    const sentRow = history.getByRole('button').filter({ hasText: 'Sent' });
    await reloadUntilShown(page, sentRow, 180_000);

    // A tap on the payment in Outgoing payments opens its Bitcoin page («Sent Bitcoin», the txid among its facts), not
    // the merged entry: with opaque links under wallet-api's opaque id, the same id as the merged entry's, and the txid
    // in no URL; without them under its txid.
    const payment = page
      .getByTestId('passkey-outgoing')
      .getByRole('button')
      .filter({ hasText: 'Sent, waiting for confirmation' });
    await expect(payment).toBeVisible({ timeout: 30_000 });
    await payment.click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sent Bitcoin', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    const paymentId = lastSegment(page);
    expectPaymentLink(page, txid, opaque);
    await expect(page.getByText(txid, { exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Chain transactions' })).toHaveCount(0);

    // Back on the desk the tab forgets the tap: the merged history row of the same payment (with opaque links under the
    // same opaque id) opens its history entry («Sent», the txid under «Chain transactions»), without a reload.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);
    await sentRow.click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sent', exact: true })).toBeVisible({ timeout: 30_000 });
    if (opaque) expect(lastSegment(page)).toBe(paymentId);
    await expect(
      page.getByRole('region', { name: 'Chain transactions' }).getByText(txid, { exact: true }),
    ).toBeVisible();
  });

  test('a cancellation whose submit got no answer is submitted again with Try again, never a new one', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const { accountId, txid } = await walletWithUnconfirmedPayment(page, 'E2E cancel retry wallet');
    if (!(await cancelOn(page, txid))) return;
    const outgoing = page.getByTestId('passkey-outgoing');
    await reloadUntilShown(page, outgoing.getByRole('button', { name: 'Cancel payment' }));
    await outgoing.getByRole('button', { name: 'Cancel payment' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });

    // The cancellation is prepared; wallet-api goes away before the signed one reaches it. front-api answers 503, so
    // nobody can tell whether it was sent: the review says so and offers to submit this same cancellation again.
    await whileWalletApiUnreachable(async () => {
      await review.getByRole('button', { name: 'Cancel payment' }).click();
      await expect(review.getByRole('alert')).toHaveText(
        'The cancellation may have been sent. Try again submits this same cancellation again.',
        { timeout: 90_000 },
      );
    }, ENV);
    expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);

    // wallet-api is back: Try again submits the signed cancellation again.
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
  });

  test('Keep payment releases the prepared cancellation, and a confirmed payment is cancelled no more', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const { accountId, txid } = await walletWithUnconfirmedPayment(page, 'E2E keep wallet');
    if (!(await cancelOn(page, txid))) return;
    const outgoing = page.getByTestId('passkey-outgoing');
    await reloadUntilShown(page, outgoing.getByRole('button', { name: 'Cancel payment' }));
    await outgoing.getByRole('button', { name: 'Cancel payment' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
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
    // A confirmed payment leaves Outgoing payments, so the visitor reaches it through the link of its page. While
    // walletBusinessHistory and opaque links are on, a reload of /wallet/tx/<historyId> shows the merged history's
    // entry of that id («Sent», Completed once the sync service has read the block); otherwise the reload shows the
    // Bitcoin page of the payment (Confirmed), also with the merged history, which does not hold a txid. Neither offers
    // Cancel payment. The page has loaded wallet-api's answer before nothing is asserted.
    const opaque = await opaqueLinks();
    const mergedEntry = opaque && followSwitch('walletBusinessHistory');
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
