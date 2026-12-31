/**
 * Cancel payment of the passkey wallet against the real wallet-api, the cases beyond passkey-cancel.spec.ts (switch
 * `walletBitcoinCancel` of the app, followed in the switch set of the run; wallet-api's feature `bitcoinCancel`):
 * Cancel payment on the payment's page with the refund and the new fee of wallet-api's replacement, on a phone-wide
 * screen; a payment sent at a custom rate (switch `walletCustomFee`); a password account (a passkey without PRF); a
 * confirmation that arrives while the cancellation is shown; a page reload while it is shown; two devices of one
 * password account that cancel the same payment; a payment too small to cancel; and a cancellation confirmed after
 * a long wait. Every Cancel payment passes the app's passkey gate before the device signs
 * (src/components/home/wallet/passkey-transaction-gate.ts), whose only switch is wallet-api's feature
 * `transactionPasskeyConfirmation`: while it is on a ceremony of the virtual authenticator confirms the cancellation,
 * and one a newer cancellation ended is refused at the begin of that ceremony (410 PrepareExpired) and nothing is signed;
 * while it is off the wallet package asks wallet-api before the device signs (POST prepare/:prepareId/check), which
 * refuses the ended one the same way. Only where that question gets no such answer (a wallet-api without the route, or
 * one that is busy) the device signs, and wallet-api refuses the submit (410 PrepareExpired). In every case nothing is
 * sent and the page prepares the cancellation again. When the newer cancellation is exactly the same transaction,
 * wallet-api says instead that it is out already (409 PrepareAlreadySubmitted) and the page prepares nothing again
 * (confirmEndedCancellation).
 *
 * The cases run on the isolated loc build of the app (compose.yml frontend-locdev: a local API, BitcoinRegtest) on
 * http://localhost:3005 against wallet-api of DEV's profile (wallet-api-locdev) behind front-api-locdev (compose.yml,
 * "The isolated loc build on DEV's wallet-api profile"), with the Chromium virtual authenticator; the chain is the regtest chain
 * of the harness (Bitcoin Core with full RBF). The home screen
 * offers no Cancel payment: the payment's history row (there is no list of outgoing payments of its own) opens its
 * transaction page, which offers it while wallet-api says the payment can be cancelled (fixtures/passkey-send-flow.ts,
 * openCancelPayment). The positions of the switches come from src/config/features/ (the set of the run) and those of
 * wallet-api's features from its GET /v1/wallet/config; each case reads them at run time (followAppSwitch,
 * walletApiFeatureOn, cancelOn) and asserts no position of its own.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: a payment from the funding wallet of the regtest chain to the wallet's receive address, and the
 * blocks the tests mine. Outcomes are checked on the screen first, then where they land: wallet-api's prepared payments
 * (`bitcoin_prepared_payment`), its outbox (`btc_outgoing_transaction`) and the chain. The row «Network fee paid so far»
 * of the review is asserted nowhere here (its future is open in another pull request).
 *
 * A payment too small to cancel (422 CancelNotAffordable): a confirmed coin of 450 sats and an unconfirmed incoming
 * coin; a first review of a large amount (only the unconfirmed coin pays it) where the visitor chooses Custom 1 sat/vB;
 * Back keeps that fee choice, and the payment of 300 sats is then paid by the confirmed coin alone with a fee of 150
 * (wallet-api selects confirmed coins first, and a remainder under the dust limit goes to the fee). Its replacement
 * costs at least 161 sats (the payment's fee plus its size at 0.1 sat/vB), so the refund is under the dust limit at any
 * market rate; the case asserts the page's refusal and that nothing is replaced. It follows walletCustomFee with
 * customFeeRate and walletBitcoinCancel with bitcoinCancel.
 *
 * Not covered here (docs/test-architecture.md): a payment that another payment spends (PaymentHasDescendants; the
 * transaction page offers Cancel payment only while wallet-api calls the payment cancellable, which such a payment is
 * not), a payment that wallet-api has not broadcast yet (PaymentNotBroadcast; the harness has no control that holds the
 * broadcaster back, DFXswiss/app#2107), a Cancel payment on a page that still offers it while another device's
 * cancellation is being sent (409 CancelPending; the page reads wallet-api again by itself and after Close, and that
 * re-read cannot be held back without a mock, DFXswiss/app#2093), and the race of a payment mined before its queued
 * replacement (see passkey-cancel.spec.ts).
 */

import type { Locator, Page, Request } from '@playwright/test';
import { expect, test } from './fixtures';
import { allowHostedNames, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  broadcastPayments,
  cancelOn,
  confirmAndSend,
  createWallet,
  customBounds,
  doneToDesk,
  customFeeOn,
  ENV,
  fillAmount,
  fillSats,
  followAppSwitch,
  fund,
  fundedCoinRow,
  fundedWallet,
  listValue,
  openCancelPayment,
  OUTGOING_ROUTES,
  outbox,
  passwordWalletOn,
  preparedPayments,
  preparedReview,
  recordRequests,
  reopenPayment,
  reviewPayment,
  WALLET_PASSWORD,
  walletApiFeatureOn,
  type Prepared,
} from './fixtures/passkey-send-flow';
import {
  backToAmount,
  backToDesk,
  expectDesk,
  glassOn,
  installPrfAuthenticator,
  openReceiveAddress,
  openSendAmount,
  reloadUntilShown,
  sendContinue,
  SIGN_IN,
  type StoredPasskey,
} from './fixtures/passkey-wallet';
import { bitcoinRpc, mempoolTxids, mineBlocks, payTo, receivedSats, receiverAddress } from './fixtures/regtest';
import { isSubmit, REGTEST, setWalletApiReachable, waitFor, walletDb } from './fixtures/wallet-api';

// A step that cannot happen fails within a minute instead of at the end of the case.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] }, actionTimeout: 60_000 });

const CANCEL_SENT = 'The cancellation was sent. Its status is shown on this page.';
const CANCEL_ALREADY_SUBMITTED = 'This payment was already submitted. Please check its status before you pay again.';
const CANCEL_PREPARED_AGAIN =
  'This cancellation had to be prepared again. Nothing was sent. Check it and confirm again.';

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
 * Sends `sats` (typed in sats) from the desk to `destination`, at the preselected fee (preselectedFee: Fast with
 * walletUltraFee, else Normal) or at a custom rate when `custom` is given, waits until wallet-api broadcast it and
 * returns to the desk. Returns its txid.
 */
async function sendPayment(
  page: Page,
  accountId: string,
  destination: string,
  options: { sats: string; custom?: number },
): Promise<string> {
  const before = (await outbox(accountId)).length;
  const step = await openSendAmount(page, destination, ENV);
  await fillSats(step, Number(options.sats));
  await sendContinue(step).click();
  const review = await preparedReview(page, accountId);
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

/** The account's prepared payments that replace `txid` (cancellations), oldest first. */
function cancellationsOf(accountId: string, txid: string) {
  return preparedPayments(accountId).then((rows) => rows.filter((row) => row.replaces_txid === txid));
}

/**
 * Cancel payment on a review whose cancellation a newer one of another device ended, after that one was sent
 * (`sentTxid`). wallet-api answers 410 PrepareExpired: with its feature transactionPasskeyConfirmation on at the begin of
 * the passkey confirmation (bitcoin-send.service.ts, confirmationTarget: it is not live), else at the wallet package's
 * question before the signature (POST prepare/:prepareId/check): either way nothing is signed or submitted. A question
 * without that answer (404 of a wallet-api that has no such route, 503 of a busy one) stops nothing: then the one submit
 * is refused. The page then prepares the cancellation again by itself, which wallet-api refuses, as the payment is being
 * cancelled already: the review shows that refusal without Try again. The ended cancellation stays unsubmitted.
 * wallet-api builds a cancellation of the same payment at the same fee as the same transaction, so the ended
 * one may have the txid of the sent one: then the proof is that the outbox holds that one replacement only; otherwise the
 * node never saw the ended cancellation.
 *
 * With that same txid wallet-api (DFXswiss/wallet-api#430) answers 409 PrepareAlreadySubmitted in the same two places,
 * as the transaction is out: nothing is signed, and the page shows wallet-api's sentence and prepares nothing again. A
 * submit of it, where the question got no answer, is the accepted repeat of that transaction, so the page says that the
 * cancellation was sent and closes the review. An earlier wallet-api answers 410 PrepareExpired here too.
 *
 * Returns whether the review is still open.
 */
async function confirmEndedCancellation(
  page: Page,
  review: Locator,
  accountId: string,
  ended: Prepared,
  sentTxid: string,
): Promise<boolean> {
  const gateOn = await walletApiFeatureOn('transactionPasskeyConfirmation');
  const sameTransaction = ended.txid === sentTxid;
  const cancellations = (await cancellationsOf(accountId, ended.replaces_txid as string)).length;
  let open = true;
  let submits = 0;
  const count = (request: Request) => {
    if (isSubmit(new URL(request.url()))) submits += 1;
  };
  page.on('request', count);
  try {
    const answered = page.waitForResponse(
      (response) => {
        const url = new URL(response.url());
        if (response.request().method() !== 'POST') return false;
        if (url.pathname.endsWith(`/prepare/${ended.id}/check`)) {
          return response.status() === 410 || (sameTransaction && response.status() === 409);
        }
        return gateOn ? url.pathname.endsWith(`/prepare/${ended.id}/confirm/begin`) : isSubmit(url);
      },
      { timeout: 60_000 },
    );
    await review.getByRole('button', { name: 'Cancel payment' }).click();
    const answer = await answered;
    const atSubmit = isSubmit(new URL(answer.url()));
    if (sameTransaction && atSubmit && answer.ok()) {
      await expect(page.getByText(CANCEL_SENT)).toBeVisible({ timeout: 60_000 });
      await expect(review).toHaveCount(0);
      open = false;
    } else {
      const body = (await answer.json()) as { code?: unknown };
      const refusal = { status: answer.status(), code: body.code };
      const expired = { status: 410, code: 'PrepareExpired' };
      const out = { status: 409, code: 'PrepareAlreadySubmitted' };
      const alreadyOut = sameTransaction && refusal.status === out.status;
      expect(refusal, 'the answer to the ended cancellation').toEqual(alreadyOut ? out : expired);
      await expect(review.getByRole('alert')).toBeVisible({ timeout: 60_000 });
      if (alreadyOut) {
        await expect(review.getByRole('alert')).toHaveText(CANCEL_ALREADY_SUBMITTED);
        expect(
          await cancellationsOf(accountId, ended.replaces_txid as string),
          'cancellations prepared, none again',
        ).toHaveLength(cancellations);
      }
    }
    // A refusal before the signature leaves nothing to submit.
    expect(submits, 'submits of a signed cancellation').toBe(atSubmit ? 1 : 0);
  } finally {
    page.off('request', count);
  }
  await expect(review.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  const row = (await preparedPayments(accountId)).find((found) => found.id === ended.id);
  expect(row, 'the ended cancellation').toMatchObject({ live: false, submitted: false });
  if (sameTransaction) {
    const replacements = (await outbox(accountId)).filter((found) => found.txid === sentTxid);
    expect(replacements, 'the replacements with that txid in the outbox').toHaveLength(1);
  } else {
    expect(await mempoolTxids()).not.toContain(ended.txid);
  }
  return open;
}

/** The page's requests to wallet-api's outgoing payments since the case started (cancelOn reads the cancel route). */
let outgoingRequests: string[] = [];

test.describe('Passkey wallet: further cases of Cancel payment with wallet-api', () => {
  test.beforeEach(async ({ page }) => {
    outgoingRequests = recordRequests(page, OUTGOING_ROUTES);
    await setWalletApiReachable(true, ENV);
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('Cancel payment on the payment page shows the refund and the new fee, and the payment never arrives', async ({
      page,
    }) => {
      test.setTimeout(420_000);
      const { accountId } = await fundedWallet(page, 'E2E cancel page wallet');
      const destination = await receiverAddress();
      const txid = await sendPayment(page, accountId, destination, { sats: '15000' });
      const [payment] = await outbox(accountId);
      if (!(await cancelOn(page, outgoingRequests))) return;

      // The payment's row opens its Bitcoin page; Cancel payment there opens the review on the same page.
      const review = await openCancelPayment(page);
      if (glassOn()) {
        // A page of its own, whose Back keeps the payment: it leads to the payment's page, which offers Cancel again.
        const sent = page.getByRole('heading', { level: 1, name: 'Sent Bitcoin', exact: true });
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cancel payment');
        await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
        await review.getByRole('button', { name: 'Back', exact: true }).click();
        await expect(sent).toBeVisible();
        await expect(review).toHaveCount(0);
        await waitFor(
          'the kept cancellation to be released',
          () => cancellationsOf(accountId, txid),
          (rows) => rows.every((row) => !row.live),
        );
        expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);
        await page.getByRole('button', { name: 'Cancel payment' }).click();
      } else {
        await expect(page.getByRole('heading', { level: 1, name: 'Sent Bitcoin', exact: true })).toBeVisible();
        await expect(review.getByRole('heading', { name: 'Cancel this payment?' })).toBeVisible();
      }
      await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });

      // The figures of wallet-api's prepared replacement: it spends the payment's inputs and pays all but its fee back.
      const [prepared] = (
        await waitFor(
          'the cancellation to be prepared',
          () => cancellationsOf(accountId, txid),
          (rows) => rows.length === (glassOn() ? 2 : 1),
        )
      ).slice(-1);
      expect(prepared.live).toBe(true);
      await expect(listValue(review, 'Refund to your wallet')).toHaveText(btc(prepared.amount));
      await expect(listValue(review, 'New network fee')).toHaveText(btc(prepared.fee));
      expect(Number(prepared.fee)).toBeGreaterThan(Number(payment.fee));
      expect(Number(prepared.amount) + Number(prepared.fee)).toBe(200_000);

      await review.getByRole('button', { name: 'Cancel payment' }).click();
      await expect(page.getByText(CANCEL_SENT)).toBeVisible({ timeout: 60_000 });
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
      // The receiver never got the payment.
      expect(await receivedSats(destination, 0)).toBe(0);
      await expect(page.getByTestId('passkey-cancellation')).toContainText('This payment was cancelled.', {
        timeout: 90_000,
      });
    });
  });

  test('a payment sent at a custom rate is cancelled by a replacement above that rate', async ({ page }) => {
    test.setTimeout(420_000);
    const { accountId } = await fundedWallet(page, 'E2E cancel custom fee wallet');
    const destination = await receiverAddress();
    // Switch walletCustomFee or wallet-api's customFeeRate off: the review takes no custom rate (customFeeOn proves it),
    // so there is no payment at one to cancel.
    const customOn = followAppSwitch('walletCustomFee') && (await walletApiFeatureOn('customFeeRate'));
    if (!customOn) {
      expect(await customFeeOn(await reviewPayment(page, accountId, destination, 30_000), accountId)).toBe(false);
      return;
    }
    // 10 sat/vB on 30 000 sats: no rate above twice what wallet-api offers (at least 10 sat/vB) and a fee below a tenth
    // of the amount, so the review asks for no confirmation of a high fee.
    const custom = 10;
    const txid = await sendPayment(page, accountId, destination, { sats: '30000', custom });
    const [payment] = await outbox(accountId);
    const paid = await bitcoinRpc<{ vsize: number; fees: { base: number } }>('getmempoolentry', [txid]);
    expect(Number(payment.fee) / paid.vsize).toBeGreaterThanOrEqual(custom);
    if (!(await cancelOn(page, outgoingRequests))) return;

    const review = await openCancelPayment(page);
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
    await review.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText(CANCEL_SENT)).toBeVisible({ timeout: 60_000 });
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

  test('password account: an unconfirmed payment is cancelled on its page, then gone for good', async ({ page }) => {
    test.setTimeout(420_000);
    if (!(await passwordWalletOn(page, 'E2E cancel password wallet'))) return;
    const { accountId } = await fundedWallet(page, 'E2E cancel password wallet', 'password');
    const destination = await receiverAddress();
    const txid = await sendPayment(page, accountId, destination, { sats: '15000' });
    if (!(await cancelOn(page, outgoingRequests))) return;
    const review = await openCancelPayment(page);
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
    await review.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText(CANCEL_SENT)).toBeVisible({ timeout: 60_000 });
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
    await expect(page.getByTestId('passkey-cancellation')).toContainText('This payment was cancelled.', {
      timeout: 90_000,
    });
    expect(await receivedSats(destination, 0)).toBe(0);
  });

  test('a confirmation that arrives while the cancellation is shown: Cancel payment sends nothing and says why', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    const { accountId, txid } = await walletWithUnconfirmedPayment(page, 'E2E cancel confirmed meanwhile');
    if (!(await cancelOn(page, outgoingRequests))) return;
    const review = await openCancelPayment(page);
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
    // Never queued, whether or not it was signed: the outbox holds only the payment, and the node never saw the replacement.
    expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);
    const [prepared] = await cancellationsOf(accountId, txid);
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
    if (!(await cancelOn(page, outgoingRequests))) return;
    let review = await openCancelPayment(page);
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
    const [first] = await waitFor(
      'the cancellation to be prepared',
      () => cancellationsOf(accountId, txid),
      (rows) => rows.length === 1,
    );

    // The page reloads. A wallet stays open across a reload only with the app's switch walletReload and wallet-api's
    // feature sessionReloadSecret (src/components/home/wallet/passkey-reload.ts). Either off: the reload opens no
    // wallet, the login form shows and the review is gone; nothing was sent, and the case ends there. Both on: the
    // wallet stays open on the payment's page.
    const reloadOn = followAppSwitch('walletReload') && (await walletApiFeatureOn('sessionReloadSecret'));
    await page.reload();
    if (!reloadOn) {
      await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 60_000 });
      await expect(review).toHaveCount(0);
      expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);
      return;
    }
    await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(review).toHaveCount(0);
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);
    expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);

    // Cancel payment again: wallet-api prepares a new cancellation and ends the earlier one; it is sent once.
    review = await openCancelPayment(page);
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
    const prepared = await waitFor(
      'a second cancellation to be prepared',
      () => cancellationsOf(accountId, txid),
      (rows) => rows.length === 2,
    );
    expect(prepared.find((row) => row.id === first.id)?.live, 'the earlier cancellation is ended').toBe(false);
    await review.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText(CANCEL_SENT)).toBeVisible({ timeout: 60_000 });
    const rows = await waitFor(
      'the replacement to be broadcast',
      () => outbox(accountId),
      (found) => found.some((row) => row.replaces_txid === txid && row.status === 'broadcast'),
    );
    const replacements = rows.filter((row) => row.replaces_txid === txid);
    expect(replacements).toHaveLength(1);
    expect(replacements[0].txid).toBe(prepared[1].txid);
  });

  test('password account on two devices: the later cancellation wins, the earlier one is not sent, and its page then shows the cancellation', async ({
    page,
    browser,
  }) => {
    test.setTimeout(480_000);
    if (!(await passwordWalletOn(page, 'E2E cancel two devices'))) return;
    const { accountId, device, origin } = await fundedWallet(page, 'E2E cancel two devices', 'password');
    const destination = await receiverAddress();
    const txid = await sendPayment(page, accountId, destination, { sats: '15000' });
    if (!(await cancelOn(page, outgoingRequests))) return;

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

      // The first device opens the cancellation, then the second: wallet-api ends the first one's prepare.
      const review = await openCancelPayment(page);
      await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
      const otherReview = await openCancelPayment(other);
      await expect(otherReview.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
      const prepared = await waitFor(
        'two cancellations to be prepared',
        () => cancellationsOf(accountId, txid),
        (rows) => rows.length === 2,
      );
      expect(prepared.map((row) => row.live)).toEqual([false, true]);

      // The second device sends its cancellation.
      await otherReview.getByRole('button', { name: 'Cancel payment' }).click();
      await expect(other.getByText(CANCEL_SENT)).toBeVisible({ timeout: 60_000 });
      await waitFor(
        'the replacement to be broadcast',
        () => outbox(accountId),
        (rows) => rows.some((row) => row.replaces_txid === txid && row.status === 'broadcast'),
      );

      // The first device confirms its own, ended one: nothing new is sent. With transactionPasskeyConfirmation on, the
      // passkey gate stops it before signing (at the begin); off, the check before the signature does, or the submit
      // where that check gives no such answer. wallet-api answers 410 PrepareExpired, or 409 PrepareAlreadySubmitted
      // when both cancellations are the same transaction.
      if (await confirmEndedCancellation(page, review, accountId, prepared[0], prepared[1].txid)) {
        await review.getByRole('button', { name: 'Close' }).click();
        await expect(review).toHaveCount(0);
      }

      // Close reads wallet-api again; once that answer is in (or after the page's own re-read, every 30 seconds, or a
      // reopen of the payment from its history row) the first device's page shows one state: the payment is being
      // cancelled, with no Cancel payment. A tap on a page that still offers it from wallet-api's earlier answer
      // (409 CancelPending) is not automated: the re-read cannot be held back without a mock (#2093).
      const heading = page.getByRole('heading', { level: 1 });
      await expect(async () => {
        if ((await heading.textContent()) !== 'Cancelling…') await reopenPayment(page);
        await expect(heading).toHaveText('Cancelling…', { timeout: 10_000 });
      }).toPass({ timeout: 90_000 });
      await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
      const replacements = (await outbox(accountId)).filter((row) => row.replaces_txid === txid);
      expect(replacements).toHaveLength(1);
      expect(replacements[0].txid).toBe(prepared[1].txid);
    } finally {
      await second.close();
    }
  });

  test('a payment too small to cancel: Cancel payment says so and nothing is replaced (422 CancelNotAffordable)', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    // wallet-api's replacement fee (bitcoin-cancel.ts, replacementFee) is the most of its size at the market rate, the
    // payment's fee plus its size at 0.1 sat/vB, and one sat above the payment's fee scaled to the replacement's size;
    // it refuses a refund under the dust limit (294 sats). A payment of 300 sats paid from one coin of 450 sats with no
    // change (the remainder under 294 sats goes to the fee) has a fee of 150, so any replacement costs at least 161
    // and refunds at most 289: no cancellation is affordable, at any market rate.
    const coin = 450;
    const amount = 300;
    const { accountId } = await createWallet(page, 'E2E cancel too small');
    await fund(page, accountId, [coin], coin);
    // A second, unconfirmed incoming coin. wallet-api selects confirmed coins first and adds unconfirmed ones only when
    // the confirmed ones do not pay (coin-selection.ts, compareUtxos; the app asks with includeUnconfirmed), so it
    // carries the first review but not the payment at 1 sat/vB.
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    const incoming = await payTo(address, 100_000);
    // Prepare reads the coins from wallet-api's `btc_utxo` (with their stored transaction in `btc_transaction`); the
    // case waits until the sync service stored the unconfirmed coin there, so the first prepare sees it. (A prepare
    // refused meanwhile would count towards wallet-api's ten prepares per minute.)
    await waitFor(
      'wallet-api to store the unconfirmed incoming coin',
      () =>
        walletDb<{ value: string }>(
          `SELECT u."value"::text AS "value" FROM "btc_utxo" u
             JOIN "btc_transaction" t ON t."blockchain" = u."blockchain" AND t."txid" = u."txid"
            WHERE u."blockchain" = $1 AND u."txid" = $2 AND u."address" = $3 AND u."block_height" IS NULL
              AND u."spent_by_txid" IS NULL`,
          [REGTEST, incoming, address],
          ENV,
        ),
      (rows) => rows.length === 1 && rows[0].value === '100000',
    );
    // The amount step offers what the desk's account answer holds (Continue stays disabled above it), and the desk reads
    // that answer again only on a reload, Reload data or a live event: reload until it shows both coins, as fund() does.
    await reloadUntilShown(page, fundedCoinRow(page, coin + 100_000), 180_000);

    // A first review of 50 000 sats at the preselected rate: only the unconfirmed coin pays it. preparedReview tries
    // again only while wallet-api answers 409 AccountSyncPending, at most five times.
    const destination = await receiverAddress();
    const step = await openSendAmount(page, destination, ENV);
    await fillAmount(step, 50_000);
    await sendContinue(step).click();
    const review = await preparedReview(page, accountId);
    // The switch walletCustomFee and wallet-api's customFeeRate: without either the rate of the payment cannot be set
    // below the preselected one, which this coin cannot pay (customFeeOn proves the off position); the case ends there.
    if (!(await customFeeOn(review, accountId))) return;

    // Custom 1 sat/vB on this review; Back keeps the fee choice (it is state of the Send page, passkey-transfer.tsx).
    const rate = 1;
    await review.getByRole('button', { name: 'Custom', exact: true }).click();
    const bounds = await customBounds(review);
    expect(rate, `1 sat/vB lies within ${bounds.text}`).toBeGreaterThanOrEqual(bounds.min);
    await review.getByLabel('Fee rate (sat/vB)').fill(String(rate));
    await review.getByRole('button', { name: 'Apply' }).click();
    await expect(review.getByRole('button', { name: /^Custom/ })).toContainText(`${rate} sat/vB`, { timeout: 30_000 });
    await backToAmount(page, review);

    // The payment of 300 sats at 1 sat/vB: the confirmed coin alone pays it (450 ≥ 300 + 110 for 110 vB without
    // change). A change output would be 450 − 300 − 141 (its 141 vB with change) = 9 sats, under the dust limit, so it
    // is not created and the fee is the whole remainder, 450 − 300 = 150 (110 plus 40 added to the fee).
    const shown = await fillAmount(step, amount);
    await sendContinue(step).click();
    const payment = await preparedReview(page, accountId);
    await expect(payment.getByText(shown, { exact: true })).toBeVisible();
    await expect(payment.getByRole('button', { name: /^Custom/ })).toContainText(`${rate} sat/vB`);
    await waitFor(
      `the payment of ${amount} sats to be prepared at ${rate} sat/vB`,
      () => preparedPayments(accountId),
      (rows) =>
        rows.at(-1)?.amount === String(amount) &&
        Number(rows.at(-1)?.fee_rate) === rate &&
        rows.at(-1)?.fee === String(coin - amount) &&
        rows.at(-1)?.live === true,
    );
    // A fee above a tenth of the amount asks for its confirmation first (switch walletUltraFee).
    const warning = payment.getByTestId('passkey-send-high-fee');
    if (followAppSwitch('walletUltraFee')) {
      await warning.getByRole('checkbox', { name: 'I have checked the network fee and want to pay it.' }).check();
    } else {
      await expect(warning).toHaveCount(0);
    }
    const done = await confirmAndSend(page, payment);
    const [sent] = await broadcastPayments(accountId);
    expect(sent).toMatchObject({ amount: String(amount), fee: String(coin - amount), destination });
    const tx = await bitcoinRpc<{ vin: unknown[]; vout: unknown[] }>('getrawtransaction', [sent.txid, true]);
    expect(tx.vin, 'the confirmed coin alone').toHaveLength(1);
    expect(tx.vout, 'no change').toHaveLength(1);
    await doneToDesk(page, done);
    if (!(await cancelOn(page, outgoingRequests))) return;

    // Cancel payment: wallet-api refuses to prepare the replacement, and the page says why in its words.
    const cancel = await openCancelPayment(page);
    await expect(cancel.getByRole('alert')).toHaveText(
      'This payment is too small to cancel: the network fee would take all of it.',
      { timeout: 60_000 },
    );
    // Nothing is replaced: no cancellation prepared, the outbox holds the payment alone, and it stays in the mempool.
    expect(await cancellationsOf(accountId, sent.txid)).toEqual([]);
    expect((await outbox(accountId)).map((row) => row.txid)).toEqual([sent.txid]);
    expect(await mempoolTxids()).toContain(sent.txid);
  });

  test('a cancellation confirmed after a long wait is sent, with a new confirmation where wallet-api ended it', async ({
    page,
  }) => {
    // The wait is longer than the 10 minutes a wallet-api with a time limit keeps a prepared payment. One without a
    // limit still takes the cancellation; one with it answers 410 PrepareExpired, and the page prepares it again.
    test.setTimeout(1_200_000);
    const { accountId, txid } = await walletWithUnconfirmedPayment(page, 'E2E cancel long wait wallet');
    if (!(await cancelOn(page, outgoingRequests))) return;
    const review = await openCancelPayment(page);
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible({ timeout: 30_000 });
    const [prepared] = await waitFor(
      'the cancellation to be prepared',
      () => cancellationsOf(accountId, txid),
      (rows) => rows.length === 1,
    );
    await page.waitForTimeout(10.5 * 60_000);
    const kept = (await preparedPayments(accountId)).find((row) => row.id === prepared.id)?.live === true;
    await review.getByRole('button', { name: 'Cancel payment' }).click();
    if (!kept) {
      await expect(review.getByTestId('passkey-cancel-prepared-again')).toContainText(CANCEL_PREPARED_AGAIN, {
        timeout: 60_000,
      });
      // Nothing was sent for the ended one, and nothing is sent before the new confirmation.
      expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);
      await review.getByRole('button', { name: 'Cancel payment' }).click();
    }
    await expect(page.getByText(CANCEL_SENT)).toBeVisible({ timeout: 60_000 });
    const rows = await waitFor(
      'the replacement to be broadcast',
      () => outbox(accountId),
      (found) => found[1]?.replaces_txid === txid && found[1]?.status === 'broadcast',
    );
    expect(rows.filter((row) => row.replaces_txid === txid)).toHaveLength(1);
  });
});
