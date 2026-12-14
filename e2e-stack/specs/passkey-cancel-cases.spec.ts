/**
 * Cancel payment of the passkey wallet against the real wallet-api, the cases beyond passkey-cancel.spec.ts (switch
 * `walletBitcoinCancel` of the app, on in test.json; wallet-api's feature `bitcoinCancel`): Cancel payment on the
 * payment's own page with the figures of wallet-api's replacement, on a phone-wide screen; a payment too small to
 * cancel; a payment sent at a custom rate (switch `walletCustomFee`); a password account (a passkey without PRF); a
 * confirmation that arrives while the cancellation is shown; a page reload while it is shown; two devices of one
 * password account that cancel the same payment; and a cancellation shown longer than wallet-api keeps it.
 *
 * The cases run on the DEV build of the app on http://localhost:3003 against wallet-api in DEV behind front-api-dev
 * (compose.yml, "The hosted relying parties"), the wallet-api of the harness with `bitcoinCancel` on, with the Chromium
 * virtual authenticator; the chain is the regtest chain of the harness (Bitcoin Core with full RBF).
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: a payment from the funding wallet of the regtest chain to the wallet's receive address, and the
 * blocks the tests mine. Outcomes are checked on the screen first, then where they land: wallet-api's prepared payments
 * (`bitcoin_prepared_payment`), its outbox (`btc_outgoing_transaction`) and the chain.
 *
 * Not covered here (docs/test-architecture.md): a payment whose output another payment of the wallet spends
 * (PaymentHasDescendants; the app never spends an unconfirmed output, it sends no `includeUnconfirmed`), a payment that
 * wallet-api has not broadcast yet (PaymentNotBroadcast; the harness has no control that holds the broadcaster back),
 * and the race of a payment mined before its queued replacement (see passkey-cancel.spec.ts).
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { allowHostedNames, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  broadcastPayments,
  confirmAndSend,
  createWallet,
  doneToDesk,
  ENV,
  fiatOf,
  fund,
  fundedWallet,
  listValue,
  outbox,
  preparedPayments,
  preparedReview,
  slowRate,
  WALLET_PASSWORD,
} from './fixtures/passkey-send-flow';
import {
  expectDesk,
  installPrfAuthenticator,
  openSendAmount,
  reloadUntilShown,
  type StoredPasskey,
} from './fixtures/passkey-wallet';
import { bitcoinRpc, mempoolTxids, mineBlocks, receivedSats, receiverAddress } from './fixtures/regtest';
import { setWalletApiReachable, waitFor } from './fixtures/wallet-api';

// A step that cannot happen fails within a minute instead of at the end of the case.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] }, actionTimeout: 60_000 });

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
 * From the payment's page (Bitcoin page or merged entry, both have Back) to the home screen and back through the
 * payment's row of Outgoing payments: the hand-off that opens the Bitcoin page with wallet-api's current answer.
 */
async function reopenPayment(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectDesk(page);
  const row = page.getByTestId('passkey-outgoing').getByRole('listitem').first().getByRole('button').first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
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

/** A funded wallet that sent 15 000 sats, unconfirmed: its account and the payment's txid. */
async function walletWithUnconfirmedPayment(page: Page, name: string): Promise<{ accountId: string; txid: string }> {
  const { accountId } = await fundedWallet(page, name);
  const txid = await sendPayment(page, accountId, await receiverAddress(), { sats: '15000' });
  return { accountId, txid };
}

test.describe('Passkey wallet: further cases of Cancel payment with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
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
    // One coin that Send everything at Slow pays as about 350 sats: above the dust limit of 294, while a cancellation,
    // whose fee is at least the payment's plus one sat/vB of its own size (about 110 vB), would leave less than 294.
    const coin = 111 * (await slowRate()) + 350;
    const [whole, cents] = fiatOf(coin).split('.');
    await fund(page, accountId, [coin], new RegExp(`^Total balance ${whole} \\.${cents} CHF`));
    const destination = await receiverAddress();
    const txid = await sendPayment(page, accountId, destination, { sendAll: true });
    const [payment] = await outbox(accountId);
    expect(Number(payment.amount) + Number(payment.fee)).toBe(coin);
    expect(Number(payment.amount)).toBeGreaterThanOrEqual(294);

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
});
