/**
 * Cancel payment of the passkey wallet against the real wallet-api (switch `walletBitcoinCancel` of the app, on in
 * test.json; wallet-api's feature `bitcoinCancel`, on only in its `dev` environment): an unconfirmed payment
 * of the wallet is cancelled with a replacement that wallet-api prepares, the device signs, and the sync service sends;
 * once a block holds the replacement the payment is gone and the coins are back. The device is a Chromium virtual
 * authenticator with the PRF extension; the chain is the regtest chain of the harness (Bitcoin Core with full RBF).
 *
 * The cases run on the DEV build of the app (the API and public URL of scripts/build.sh dev, test.json) on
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
import { testSwitch } from './fixtures/feature-switches';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  broadcastPayments,
  confirmAndSend,
  createWallet,
  doneToDesk,
  fund,
  fundedWallet,
  listValue,
  outbox,
  preparedPayments,
  preparedReview,
  WALLET_PASSWORD,
} from './fixtures/passkey-send-flow';
import {
  backToDesk,
  expectDesk,
  installPrfAuthenticator,
  openReceiveAddress,
  openSendAmount,
  registerWallet,
  reloadUntilShown,
  type StoredPasskey,
} from './fixtures/passkey-wallet';
import {
  bitcoinRpc,
  blockCount,
  mempoolTxids,
  mineBlocks,
  payTo,
  receivedSats,
  receiverAddress,
} from './fixtures/regtest';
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

/** The wallet-api of the DEV build: the one environment of the harness with `bitcoinCancel` on. */
const ENV = 'dev';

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
  if (!testSwitch('walletOpaqueTxIds')) return false;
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
  // test.json has walletBtcAmount on, so the amount step opens in BTC; this case pays in sats.
  await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
  await amount.getByLabel('Amount (sats)').fill('15000');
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

/** Sats as the cancel review writes them (formatBtc): BTC without trailing zeros. */
function btc(sats: string): string {
  const padded = sats.padStart(9, '0');
  const fraction = padded.slice(-8).replace(/0+$/, '');
  const whole = padded.slice(0, -8).replace(/^0+(?=\d)/, '');
  return `${fraction === '' ? whole : `${whole}.${fraction}`} BTC`;
}

/** A virtual-authenticator passkey in the form `WebAuthn.addCredential` takes (credential id in base64). */
function asAddable(passkey: StoredPasskey): StoredPasskey {
  const base64 = passkey.credentialId.replace(/-/g, '+').replace(/_/g, '/');
  return { ...passkey, credentialId: base64 + '='.repeat((4 - (base64.length % 4)) % 4) };
}

/**
 * Sends a payment from the desk to `destination` (sats typed in sats, or Send everything at Slow), at a custom rate
 * when `custom` is given, waits until wallet-api broadcast it and returns to the desk. Returns its txid.
 */
async function sendPayment(
  page: Page,
  accountId: string,
  destination: string,
  options: { sats?: string; sendAll?: boolean; custom?: number },
): Promise<string> {
  const before = (await outbox(accountId)).length;
  const step = await openSendAmount(page, destination);
  if (options.sendAll) {
    await step.getByRole('button', { name: 'Send everything' }).click();
  } else {
    await step.getByRole('button', { name: 'BTC, switch to sats' }).click();
    await step.getByLabel('Amount (sats)').fill(options.sats ?? '15000');
  }
  await step.getByRole('button', { name: 'Continue', exact: true }).click();
  const review = await preparedReview(page, accountId);
  if (options.sendAll) {
    await review.getByRole('group', { name: 'Network fee' }).getByRole('button', { name: /^Slow/ }).click();
    await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeEnabled({ timeout: 30_000 });
  }
  if (options.custom !== undefined) {
    await review.getByRole('button', { name: 'Custom', exact: true }).click();
    await review.getByLabel('Fee rate (sat/vB)').fill(String(options.custom));
    await review.getByRole('button', { name: 'Apply' }).click();
    await expect(review.getByRole('button', { name: /^Custom/ })).toContainText(`${options.custom} sat/vB`, {
      timeout: 30_000,
    });
  }
  const done = await confirmAndSend(page, review);
  const rows = await broadcastPayments(accountId, before + 1);
  const sent = rows[before];
  expect(sent.destination).toBe(destination);
  expect(await mempoolTxids()).toContain(sent.txid);
  await doneToDesk(page, done);
  return sent.txid;
}

test.describe('Passkey wallet: cancel a payment with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test('wallet-api in DEV has bitcoinCancel on', async () => {
    const config = await walletApiGet('/v1/wallet/config', ENV);
    expect((config.body as { features?: Record<string, boolean> }).features?.bitcoinCancel).toBe(true);
  });

  test('an unconfirmed payment is cancelled from the home screen: replaced in the mempool, then gone for good', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const { accountId, txid } = await walletWithUnconfirmedPayment(page, 'E2E cancel wallet');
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
    test.skip(
      !testSwitch('walletBusinessHistory'),
      'walletBusinessHistory is off in test.json: there is no merged entry to hand off from',
    );
    test.setTimeout(360_000);
    const { txid } = await walletWithUnconfirmedPayment(page, 'E2E outgoing tap wallet');
    const opaque = await opaqueLinks();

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

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('Cancel payment on the payment page shows the refund and both fees, and the payment never arrives', async ({
      page,
    }) => {
      test.setTimeout(420_000);
      const { accountId } = await fundedWallet(page, 'E2E cancel page wallet');
      const destination = await receiverAddress();
      const txid = await sendPayment(page, accountId, destination, { sats: '15000' });
      const [payment] = await outbox(accountId);

      // The payment's row opens its Bitcoin page; Cancel payment there opens the review on the same page.
      const outgoing = page.getByTestId('passkey-outgoing');
      await reloadUntilShown(page, outgoing.getByRole('button', { name: 'Cancel payment' }));
      await outgoing.getByRole('button').filter({ hasText: 'Sent, waiting for confirmation' }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Sent Bitcoin', exact: true })).toBeVisible({
        timeout: 30_000,
      });
      await page.getByRole('button', { name: 'Cancel payment' }).click();
      const review = page.getByTestId('passkey-cancel-payment');
      await expect(review.getByRole('heading', { name: 'Cancel this payment?' })).toBeVisible();
      await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });

      // The figures of wallet-api's prepared replacement: it spends the payment's inputs and pays all but its fee back.
      const [prepared] = await waitFor(
        'the cancellation to be prepared',
        () => preparedPayments(accountId).then((rows) => rows.filter((row) => row.replaces_txid === txid)),
        (rows) => rows.length === 1,
      );
      expect(prepared.live).toBe(true);
      await expect(listValue(review, 'Refund to your wallet')).toHaveText(btc(prepared.amount));
      await expect(listValue(review, 'New network fee')).toHaveText(btc(prepared.fee));
      await expect(listValue(review, 'Network fee paid so far')).toHaveText(btc(payment.fee));
      expect(Number(prepared.fee)).toBeGreaterThan(Number(payment.fee));
      expect(Number(prepared.amount) + Number(prepared.fee)).toBe(200_000);

      await review.getByRole('button', { name: 'Cancel payment' }).click();
      await expect(page.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible({
        timeout: 60_000,
      });
      const [, replacement] = await waitFor(
        'the replacement to be broadcast',
        () => outbox(accountId),
        (rows) => rows[1]?.replaces_txid === txid && rows[1]?.status === 'broadcast',
      );
      expect(replacement).toMatchObject({ txid: prepared.txid, fee: prepared.fee, amount: prepared.amount });
      await mineBlocks(1);
      await waitFor(
        'the payment to be replaced',
        () => outbox(accountId),
        (rows) => rows[0]?.status === 'replaced' && rows[1]?.status === 'confirmed',
      );
      // The receiver never got the payment; the wallet holds what it had less the cancellation's fee.
      expect(await receivedSats(destination, 0)).toBe(0);
      await expect(async () => {
        await reopenPayment(page);
        await expect(page.getByTestId('passkey-cancellation')).toContainText('This payment was cancelled.', {
          timeout: 10_000,
        });
      }).toPass({ timeout: 90_000 });
    });
  });

  test('a payment whose refund would be dust cannot be cancelled: wallet-api says so and nothing is prepared', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    const { accountId } = await createWallet(page, 'E2E cancel dust wallet');
    // 600 sats: 600 × 72 514.31 CHF/BTC = CHF 0.44.
    await fund(page, accountId, [600], /^Total balance 0 \.44 CHF/);
    const destination = await receiverAddress();
    const txid = await sendPayment(page, accountId, destination, { sendAll: true });
    const [payment] = await outbox(accountId);
    expect(Number(payment.amount) + Number(payment.fee)).toBe(600);

    const outgoing = page.getByTestId('passkey-outgoing');
    await reloadUntilShown(page, outgoing.getByRole('button', { name: 'Cancel payment' }));
    await outgoing.getByRole('button', { name: 'Cancel payment' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByRole('alert')).toHaveText(
      'This payment is too small to cancel: the network fee would take all of it.',
      { timeout: 30_000 },
    );
    await expect(review.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
    await expect(review.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    expect((await preparedPayments(accountId)).filter((row) => row.replaces_txid === txid)).toHaveLength(0);
    await review.getByRole('button', { name: 'Close' }).click();
    await expect(review).toHaveCount(0);
    expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);
    expect(await mempoolTxids()).toContain(txid);
  });

  test('a payment sent at a custom rate is cancelled by a replacement above that rate', async ({ page }) => {
    test.setTimeout(420_000);
    const { accountId } = await fundedWallet(page, 'E2E cancel custom fee wallet');
    const destination = await receiverAddress();
    const custom = 10;
    const txid = await sendPayment(page, accountId, destination, { sats: '15000', custom });
    const [payment] = await outbox(accountId);
    const paid = await bitcoinRpc<{ vsize: number; fees: { base: number } }>('getmempoolentry', [txid]);
    expect(Number(payment.fee) / paid.vsize).toBeGreaterThanOrEqual(custom);

    const outgoing = page.getByTestId('passkey-outgoing');
    await reloadUntilShown(page, outgoing.getByRole('button', { name: 'Cancel payment' }));
    await outgoing.getByRole('button', { name: 'Cancel payment' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(listValue(review, 'Network fee paid so far')).toHaveText(btc(payment.fee));
    await review.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible({
      timeout: 60_000,
    });
    const [, replacement] = await waitFor(
      'the replacement to be broadcast',
      () => outbox(accountId),
      (rows) => rows[1]?.replaces_txid === txid && rows[1]?.status === 'broadcast',
    );
    // The node took it: it pays more than the payment, at a higher rate than the custom one.
    const mempool = await mempoolTxids();
    expect(mempool).toContain(replacement.txid);
    expect(mempool).not.toContain(txid);
    const entry = await bitcoinRpc<{ vsize: number; fees: { base: number } }>('getmempoolentry', [replacement.txid]);
    expect(Number(replacement.fee)).toBeGreaterThan(Number(payment.fee));
    expect(Number(replacement.fee) / entry.vsize).toBeGreaterThan(Number(payment.fee) / paid.vsize);
    await mineBlocks(1);
    await waitFor(
      'the payment to be replaced',
      () => outbox(accountId),
      (rows) => rows[0]?.status === 'replaced' && rows[1]?.status === 'confirmed',
    );
    expect(await receivedSats(destination, 0)).toBe(0);
  });

  test('password account: an unconfirmed payment is cancelled from the home screen, then gone for good', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    const { accountId } = await fundedWallet(page, 'E2E cancel password wallet', 'password');
    const destination = await receiverAddress();
    const txid = await sendPayment(page, accountId, destination, { sats: '15000' });
    const outgoing = page.getByTestId('passkey-outgoing');
    await reloadUntilShown(page, outgoing.getByRole('button', { name: 'Cancel payment' }));
    await outgoing.getByRole('button', { name: 'Cancel payment' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
    await review.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible({
      timeout: 60_000,
    });
    const [, replacement] = await waitFor(
      'the replacement to be broadcast',
      () => outbox(accountId),
      (rows) => rows[1]?.replaces_txid === txid && rows[1]?.status === 'broadcast',
    );
    const mempool = await mempoolTxids();
    expect(mempool).toContain(replacement.txid);
    expect(mempool).not.toContain(txid);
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
    expect(await receivedSats(destination, 0)).toBe(0);
  });

  test('a confirmation that arrives while the cancellation is shown: Cancel payment sends nothing and says why', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    const { accountId, txid } = await walletWithUnconfirmedPayment(page, 'E2E cancel confirmed meanwhile');
    const outgoing = page.getByTestId('passkey-outgoing');
    await reloadUntilShown(page, outgoing.getByRole('button', { name: 'Cancel payment' }));
    await outgoing.getByRole('button', { name: 'Cancel payment' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });

    // A block holds the payment, and wallet-api's sync service has read it, while the review is still open.
    await mineBlocks(1);
    await waitFor(
      'the payment to be confirmed',
      () => outbox(accountId),
      (rows) => rows[0]?.status === 'confirmed',
    );
    await review.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(review.getByRole('alert')).toHaveText(
      'This payment is already confirmed and can no longer be cancelled.',
      { timeout: 60_000 },
    );
    await expect(review.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    // Signed but never queued: the outbox holds only the payment, and the node never saw the replacement.
    expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);
    const [prepared] = (await preparedPayments(accountId)).filter((row) => row.replaces_txid === txid);
    expect(prepared.submitted).toBe(false);
    expect(await mempoolTxids()).not.toContain(prepared.txid);
    await expect(bitcoinRpc('getrawtransaction', [prepared.txid, true])).rejects.toThrow();
    await review.getByRole('button', { name: 'Close' }).click();
    await expect(review).toHaveCount(0);
  });

  test('a reload while the cancellation is shown leaves nothing behind: the next Cancel payment replaces it once', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    const { accountId, txid } = await walletWithUnconfirmedPayment(page, 'E2E cancel reload wallet');
    const outgoing = page.getByTestId('passkey-outgoing');
    await reloadUntilShown(page, outgoing.getByRole('button', { name: 'Cancel payment' }));
    await outgoing.getByRole('button', { name: 'Cancel payment' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
    const replacementsOf = () =>
      preparedPayments(accountId).then((rows) => rows.filter((row) => row.replaces_txid === txid));
    const [first] = await waitFor('the cancellation to be prepared', replacementsOf, (rows) => rows.length === 1);

    // The page reloads (walletReload keeps the wallet open): the review is gone, nothing was sent.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(review).toHaveCount(0);
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);
    expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);

    // Cancel payment again: wallet-api prepares a new cancellation and ends the earlier one; it is sent once.
    await reloadUntilShown(page, outgoing.getByRole('button', { name: 'Cancel payment' }));
    await outgoing.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
    const prepared = await waitFor('a second cancellation to be prepared', replacementsOf, (rows) => rows.length === 2);
    expect(prepared.find((row) => row.id === first.id)?.live, 'the earlier cancellation is ended').toBe(false);
    await review.getByRole('button', { name: 'Cancel payment' }).click();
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
    expect(replacements[0].txid).toBe(prepared[1].txid);
  });

  test('password account on two devices: the later cancellation wins, the earlier one has expired, and a third is refused', async ({
    page,
    browser,
  }) => {
    test.setTimeout(480_000);
    const { accountId, device, origin } = await fundedWallet(page, 'E2E cancel two devices', 'password');
    const destination = await receiverAddress();
    const txid = await sendPayment(page, accountId, destination, { sats: '15000' });
    const outgoing = page.getByTestId('passkey-outgoing');
    await reloadUntilShown(page, outgoing.getByRole('button', { name: 'Cancel payment' }));

    // The second device: another browser with the same passkey (synced), signed in with the password.
    const [passkey] = await device.passkeys();
    const second = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    try {
      const other = await second.newPage();
      await allowHostedNames(other);
      const otherDevice = await installPrfAuthenticator(other, { prf: false });
      await otherDevice.addPasskey(asAddable(passkey));
      await openWalletAt(other, origin);
      await other.getByRole('button', { name: 'Log in' }).click();
      await other.getByLabel('Password', { exact: true }).fill(WALLET_PASSWORD, { timeout: 30_000 });
      await other.getByRole('button', { name: 'Unlock' }).click();
      await expectDesk(other);
      const otherOutgoing = other.getByTestId('passkey-outgoing');
      await reloadUntilShown(other, otherOutgoing.getByRole('button', { name: 'Cancel payment' }));

      // The first device opens the cancellation, then the second: wallet-api ends the first one's prepare.
      await outgoing.getByRole('button', { name: 'Cancel payment' }).click();
      const review = page.getByTestId('passkey-cancel-payment');
      await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
      await otherOutgoing.getByRole('button', { name: 'Cancel payment' }).click();
      const otherReview = other.getByTestId('passkey-cancel-payment');
      await expect(otherReview.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
      const prepared = await waitFor(
        'two cancellations to be prepared',
        () => preparedPayments(accountId).then((rows) => rows.filter((row) => row.replaces_txid === txid)),
        (rows) => rows.length === 2,
      );
      expect(prepared.map((row) => row.live)).toEqual([false, true]);

      // The second device sends its cancellation.
      await otherReview.getByRole('button', { name: 'Cancel payment' }).click();
      await expect(other.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible({
        timeout: 60_000,
      });
      await waitFor(
        'the replacement to be broadcast',
        () => outbox(accountId),
        (rows) => rows.some((row) => row.replaces_txid === txid && row.status === 'broadcast'),
      );

      // The first device confirms its own, ended one: nothing is sent.
      await review.getByRole('button', { name: 'Cancel payment' }).click();
      await expect(review.getByRole('alert')).toHaveText(
        'This cancellation has expired. Nothing was sent. Cancel payment prepares a new one.',
        { timeout: 60_000 },
      );
      await expect(review.getByRole('button', { name: 'Try again' })).toHaveCount(0);
      await review.getByRole('button', { name: 'Close' }).click();

      // Its page still offers Cancel payment from before; wallet-api refuses a third one.
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expectDesk(page);
      const stale = outgoing.getByRole('button', { name: 'Cancel payment' });
      if ((await stale.count()) > 0) {
        await stale.click();
        await expect(review.getByRole('alert')).toHaveText('A cancellation of this payment is already being sent.', {
          timeout: 30_000,
        });
      } else {
        // The desk read wallet-api's answer again on the way back: the payment is being cancelled, no Cancel payment.
        await expect(outgoing).toContainText('Cancelling…');
      }
      const replacements = (await outbox(accountId)).filter((row) => row.replaces_txid === txid);
      expect(replacements).toHaveLength(1);
      expect(replacements[0].txid).toBe(prepared[1].txid);
    } finally {
      await second.close();
    }
  });

  test('a cancellation shown longer than wallet-api keeps it has expired: nothing is sent, a new one goes out', async ({
    page,
  }) => {
    // wallet-api keeps a prepared payment 10 minutes (PREPARE_TTL_MS).
    test.setTimeout(1_200_000);
    const { accountId, txid } = await walletWithUnconfirmedPayment(page, 'E2E cancel expiry wallet');
    const outgoing = page.getByTestId('passkey-outgoing');
    await reloadUntilShown(page, outgoing.getByRole('button', { name: 'Cancel payment' }));
    await outgoing.getByRole('button', { name: 'Cancel payment' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
    const [prepared] = await waitFor(
      'the cancellation to be prepared',
      () => preparedPayments(accountId).then((rows) => rows.filter((row) => row.replaces_txid === txid)),
      (rows) => rows.length === 1,
    );
    await waitFor(
      'the cancellation to expire',
      () => preparedPayments(accountId).then((rows) => rows.find((row) => row.id === prepared.id)),
      (row) => row?.live === false,
      11 * 60_000,
    );
    await review.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(review.getByRole('alert')).toHaveText(
      'This cancellation has expired. Nothing was sent. Cancel payment prepares a new one.',
      { timeout: 60_000 },
    );
    await expect(review.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);
    await review.getByRole('button', { name: 'Close' }).click();

    // Cancel payment prepares a new one, which is sent.
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
    await review.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible({
      timeout: 60_000,
    });
    await waitFor(
      'the replacement to be broadcast',
      () => outbox(accountId),
      (rows) => rows[1]?.replaces_txid === txid && rows[1]?.status === 'broadcast',
    );
  });

  test('Keep payment releases the prepared cancellation, and a confirmed payment is cancelled no more', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const { accountId, txid } = await walletWithUnconfirmedPayment(page, 'E2E keep wallet');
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
    const mergedEntry = opaque && testSwitch('walletBusinessHistory');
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
