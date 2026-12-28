/**
 * Speed up an unconfirmed outgoing payment of the passkey wallet against the real wallet-api (wallet-api's
 * switch `bitcoinSpeedUp`, DFXswiss/wallet-api#172, on in its `dev` environment; the app has no switch of its own and
 * follows it): wallet-api prepares a replacement with a higher fee that pays the same recipient the same amount,
 * the device checks it (`@dfx.swiss/wallet` of DFXswiss/packages#350) and signs it after the click on Speed up, and the
 * sync service sends it. The node then holds the replacement instead of the payment; once a block holds it, the page
 * says that the payment was confirmed with the higher fee. Each case runs for a PRF wallet and for a password wallet.
 *
 * The cases run on the isolated loc build of DEV's profile (test.json) on http://localhost:3005 against wallet-api of
 * DEV's profile (fixtures/speed-up.ts).
 * A run needs wallet-api with DFXswiss/wallet-api#172 (merged into its develop) and an app build with the released
 * packages of DFXswiss/packages#350 (develop pins them). The cases test the position on of `bitcoinSpeedUp`: each reads
 * the switch where the harness has it first and skips, saying so, when it is off (passkey-speed-up-switch.spec.ts tests
 * the position off).
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: payments from the funding wallet of the regtest chain to the wallet, the payments the wallet
 * sends at 1 sat/vB so they wait, and the blocks the tests mine; `keepOutOfBlocks` (fixtures/mempool.ts) keeps a payment
 * of the wallet out of a block that confirms another coin. The sale case plants the `sale` of a waiting payment in
 * wallet-api's outbox (`btc_outgoing_transaction.sale`), as the Sell page names it when it prepares the payment: the
 * Sell page needs the DFX API's sell flow, which these cases do not drive (docs/test-architecture.md,
 * "Speed up"); everything after it (the speed-up, wallet-api carrying the sale over to it, the pages) is real. Outcomes are checked on the screen first, then where they
 * land: wallet-api's outbox (`btc_outgoing_transaction` with `replacement_kind`), the node's mempool and the chain.
 *
 * Not covered here: a replacement mined while wallet-api's outbox still says queued (the sync service cannot be
 * stopped per test; docs/test-architecture.md, "Speed up"), and the refusals that docs/test-architecture.md names as
 * Jest only with their reasons. Hardware wallets have no speed-up: the transaction page
 * offers it only for the passkey wallet's own account (passkey-tx-detail.tsx).
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import {
  ensureConfirmedCoins,
  inMempool,
  keepOutOfBlocks,
  mempoolEntry,
  payAtRate,
  spentOutpoints,
} from './fixtures/mempool';
import { fundedCoinRow } from './fixtures/passkey-send-flow';
import { expectDesk } from './fixtures/passkey-wallet';
import { mineBlocks, payTo, receivedSats, receiverAddress } from './fixtures/regtest';
import {
  applyReviewRate,
  atAnyRate,
  CHF_PER_BTC,
  clickSpeedUp,
  confirmSpeedUp,
  createWallet,
  expectPreparedAt,
  ENV,
  nextSpeedUpPrepare,
  shownRateText,
  fundConfirmed,
  kindName,
  livePrepares,
  openOutgoing,
  openSpeedUpReview,
  outbox,
  outboxRow,
  paceForPrepares,
  paymentRow,
  rateOfShown,
  receiveAddress,
  reopenOutgoing,
  reviewBounds,
  reviewValue,
  satsOfShown,
  sendAtRate,
  showHistoryRow,
  speedUpAt,
  speedUpFeatureOn,
  speedUpSyncWaits,
  SWITCH_OFF_HERE,
  waitForStored,
  TEXT,
  WALLET_KINDS,
  type WalletKind,
} from './fixtures/speed-up';
import {
  countPaymentConfirmations,
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  walletApiFeature,
  walletDb,
} from './fixtures/wallet-api';

// The hosted names resolve to tls-edge in this browser only, as in every case of the harness that opens a build page.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const FUNDING = 200_000;
const PAYMENT_BTC = '0.0005';
const PAYMENT_SATS = 50_000;
/** The rate of the waiting payment and the rate the cases choose for the speed-up. */
const SLOW = 1;
const FASTER = 5;
/** wallet-api's bounds of a speed-up's rate in DEV's profile: `customFeeRateLimits` with its feature `nextBlockFee` on. */
const BOUNDS = { min: 0.1, max: 1000 };

/**
 * Types `rate` into the review, below the replacement's floor: wallet-api answers `FeeRateTooLow` with a rate to try
 * (wallet-api develop, since DFXswiss/wallet-api#204: the first rate on the 0.1 grid from the requested one upward that
 * its rules accept; before #204: `minimumSpeedUpRate`, the rate paid now, rounded up to 0.1, plus 0.1), always above the
 * requested one. The review
 * asks nothing again by itself: it shows that rate in the field with the sentence that names both rates, without an
 * alert and without figures, and the visitor applies it. «New fee rate» is the rate wallet-api reports for the prepared
 * fee: that rate or a step above it (fees are whole satoshis; with 141 vB at 1.1 sat/vB the fee of 156 sat reports 1.2).
 * Returns that rate.
 */
async function applyBelowFloor(review: Locator, rate: number): Promise<number> {
  // Two prepares: the one wallet-api refuses below the floor and the one at the floor the visitor applies (wallet-api's
  // prepare window, fixtures/speed-up.ts).
  await paceForPrepares(review.page(), 2);
  const field = review.getByLabel('Fee rate (sat/vB)');
  await field.fill(String(rate));
  await review.getByRole('button', { name: 'Apply' }).click();
  const note = review.getByText(atAnyRate(TEXT.nextRate));
  await expect(note).toBeVisible({ timeout: 30_000 });
  const floor = Number(await field.inputValue());
  expect(floor).toBeGreaterThan(rate);
  await expect(note).toHaveText(TEXT.nextRate(String(rate), String(floor)));
  await expect(review.getByRole('alert')).toHaveCount(0);
  // Nothing is prepared at the floor until the visitor applies it.
  await expect(review.getByText('New fee rate', { exact: true })).toHaveCount(0);
  const prepare = nextSpeedUpPrepare(review.page());
  await review.getByRole('button', { name: 'Apply' }).click();
  await expectPreparedAt(review, floor, prepare);
  return floor;
}

/** A wallet of `kind` with one confirmed coin of FUNDING that sent PAYMENT_SATS at SLOW: the payment waits. */
async function walletWithSlowPayment(
  page: Page,
  kind: WalletKind,
  name: string,
): Promise<{ accountId: string; txid: string; fee: number; destination: string }> {
  await ensureConfirmedCoins(2, 1_000_000);
  const accountId = await createWallet(page, kind, name);
  await fundConfirmed(page, accountId, [FUNDING]);
  const destination = await receiverAddress();
  const { txid, fee } = await sendAtRate(page, accountId, destination, { btc: PAYMENT_BTC, rate: SLOW });
  expect(await inMempool(txid)).toBe(true);
  return { accountId, txid, fee, destination };
}

test.describe('Passkey wallet: speed up an outgoing payment with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    // The position of wallet-api's switch is read, never pinned (REVIEW.md, "A test that pins the shipped value of a real
    // switch is a defect"): these cases test the behaviour of the position on; the position off is tested where it
    // is off (passkey-speed-up-switch.spec.ts: nothing of a speed-up is offered or requested).
    test.skip(!(await speedUpFeatureOn()), SWITCH_OFF_HERE);
  });

  for (const kind of WALLET_KINDS) {
    test(`${kindName(kind)} wallet: a payment with change is sped up with the same recipient and amount, then confirmed`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      const { accountId, txid, fee, destination } = await walletWithSlowPayment(page, kind, `E2E speed-up ${kind}`);
      await openOutgoing(page);
      const confirmations = countPaymentConfirmations(page);

      // The review shows what the device checked: the recipient and the amount of the payment, unchanged; the rate
      // paid now; the fast rate suggested; and wallet-api's bounds of the rate (the floor of a replacement is no bound:
      // a rate below it is answered with the floor in the field and a sentence, and the visitor applies it).
      // If wallet-api asks to wait for the sync of the fresh addresses (AccountSyncPending), the review shows its
      // sentence above the kept rate field and asks nothing by itself; the visitor applies again (clickSpeedUp).
      const review = await openSpeedUpReview(page, reopenOutgoing);
      test.info().annotations.push({ type: 'AccountSyncPending answers', description: String(speedUpSyncWaits(page)) });
      await expect(review.getByRole('heading', { name: TEXT.titleOutgoing })).toBeVisible();
      await expect(reviewValue(review, 'Recipient')).toHaveText(destination);
      expect(satsOfShown(await reviewValue(review, 'Amount').textContent())).toBe(PAYMENT_SATS);
      expect(Math.round(rateOfShown(await reviewValue(review, 'Current fee rate').textContent()))).toBe(SLOW);
      const bounds = await reviewBounds(review);
      expect({ min: bounds.min, max: bounds.max }).toEqual(BOUNDS);
      await expect(review.getByText(TEXT.hint)).toHaveCount(0);
      await applyBelowFloor(review, SLOW);

      await applyReviewRate(review, FASTER);
      const shownFee = satsOfShown(await reviewValue(review, 'New total network fee').textContent());
      // wallet-api's values in the display currency (its feature fiatValues, on in DEV's profile, and the app's walletFiatValues,
      // on in test.json): the new total fee and the amount at the price mock's price, with the hint that a regtest value is a test
      // value; the additional fee and what stays have none.
      const chf = (sats: number) => {
        const cents = (sats * CHF_PER_BTC) / 1_000_000;
        return new RegExp(
          `(${[Math.floor(cents), Math.round(cents)].map((c) => `${Math.floor(c / 100)}\\.${String(c % 100).padStart(2, '0')}`).join('|')})`,
        );
      };
      await expect(reviewValue(review, 'New total network fee').locator('span')).toContainText('CHF');
      await expect(reviewValue(review, 'New total network fee').locator('span')).toContainText(chf(shownFee));
      await expect(reviewValue(review, 'Amount').locator('span')).toContainText(chf(PAYMENT_SATS));
      await expect(reviewValue(review, 'Additional network fee').locator('span')).toHaveCount(0);
      await expect(reviewValue(review, 'Stays in your wallet').locator('span')).toHaveCount(0);
      await expect(review.getByText(TEXT.testValue, { exact: true })).toBeVisible();
      expect(satsOfShown(await reviewValue(review, 'Additional network fee').textContent())).toBe(shownFee - fee);
      expect(satsOfShown(await reviewValue(review, 'Stays in your wallet').textContent())).toBe(
        FUNDING - PAYMENT_SATS - shownFee,
      );
      // The speed-up is a transaction of its own: while wallet-api has transactionPasskeyConfirmation on, the passkey
      // confirms it once, after the click and before the signature (the device's authenticator answers), as for a
      // payment and a cancellation; the review's own prepares asked none.
      expect(confirmations()).toBe(0);
      await confirmSpeedUp(page, review);
      expect(confirmations()).toBe((await walletApiFeature('transactionPasskeyConfirmation', ENV)) ? 1 : 0);

      // wallet-api's outbox: the replacement replaces the payment as a speed-up, to the same recipient, the same amount.
      const replacement = await outboxRow(
        accountId,
        'the speed-up to be broadcast',
        (row) => row.replaces_txid === txid && row.status === 'broadcast',
      );
      expect(replacement).toMatchObject({
        replacement_kind: 'speedUp',
        destination,
        amount: String(PAYMENT_SATS),
        fee: String(shownFee),
      });
      // The node took the replacement at the chosen rate and evicted the payment.
      expect(await inMempool(txid)).toBe(false);
      const entry = await mempoolEntry(replacement.txid);
      expect(entry.fee).toBe(shownFee);
      expect(entry.fee / entry.vsize).toBeGreaterThanOrEqual(FASTER - 0.1);

      // The page shows the speed-up under way, once, with both transactions.
      await expect(async () => {
        await reopenOutgoing(page);
        await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(TEXT.pending, { timeout: 10_000 });
      }).toPass({ timeout: 90_000 });
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(TEXT.speedingUp);
      await expect(page.getByTestId('passkey-speed-up-txs')).toBeVisible();
      await expect(page.getByTestId('passkey-tx-recipient')).toContainText(destination);

      // A block holds the replacement: the page says the payment was confirmed with the higher fee.
      await mineBlocks(1);
      await outboxRow(
        accountId,
        'the speed-up to be confirmed',
        (row) => row.txid === replacement.txid && row.status === 'confirmed',
      );
      await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(TEXT.spedUp, { timeout: 90_000 });
      await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toHaveCount(0);
      expect(await receivedSats(destination, 1)).toBe(PAYMENT_SATS);

      // The desk: no outgoing payment any more, and the balance pays the amount and the fee really paid, once.
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expectDesk(page);
      await waitForAccountSynced(accountId, 90_000, ENV);
      // On the coin's row, in sats and in CHF (fundedCoinRow: the total of DEV's profile counts the Spark wallet, not
      // the regtest coin, since DFXswiss/wallet-api#218).
      await expect(fundedCoinRow(page, FUNDING - PAYMENT_SATS - shownFee)).toBeVisible({ timeout: 90_000 });
      await expect(paymentRow(page)).toHaveCount(0);
    });

    test(`${kindName(kind)} wallet: a payment that sent everything is refused, then paid by a coin that arrived since`, async ({
      page,
    }) => {
      test.setTimeout(540_000);
      await ensureConfirmedCoins(2, 1_000_000);
      const accountId = await createWallet(page, kind, `E2E speed-up all ${kind}`);
      const address = await fundConfirmed(page, accountId, [FUNDING]);
      const destination = await receiverAddress();
      const { txid } = await sendAtRate(page, accountId, destination, { everything: true, rate: SLOW });
      await openOutgoing(page);

      // The fee could only come out of the recipient's amount, which a speed-up never changes. wallet-api puts no such
      // reason on the row (`speedUpRefusal` knows nothing of the coins): the page offers Speed up, and the review names
      // the refusal of the prepare (`planSpeedUp`: no change and no further coin, 422 SpeedUpSendsEverything).
      const button = page.getByRole('button', { name: TEXT.speedUp, exact: true });
      await expect(button).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId('passkey-speed-up-reason')).toHaveCount(0);
      // The refusal depends on the rate (wallet-api leaves out coins worth less than their own fee at it): the review
      // keeps the rate field and names the rate it asked for. clickSpeedUp applies again while wallet-api asks to wait.
      const allReview = page.getByTestId('passkey-speed-up');
      const asked = allReview.getByLabel('Fee rate (sat/vB)');
      await clickSpeedUp(page, allReview.getByText(atAnyRate(TEXT.noFunds)));
      await expect(allReview.getByText(atAnyRate(TEXT.noFunds))).toBeVisible({ timeout: 30_000 });
      await expect(allReview.getByText(TEXT.noFunds(await asked.inputValue()))).toBeVisible();
      await allReview.getByRole('button', { name: TEXT.keep }).click();
      expect((await outbox(accountId)).filter((row) => row.replaces_txid === txid)).toHaveLength(0);

      // A new coin arrives and is confirmed while the payment still waits (kept out of the block): the speed-up adds
      // it and pays the higher fee from it; the recipient still gets everything the payment sent.
      let coin = '';
      const release = await keepOutOfBlocks(txid);
      try {
        coin = await payTo(address, 100_000);
        await mineBlocks(1);
        expect(await inMempool(txid)).toBe(true);
      } finally {
        await release();
      }
      // wallet-api adds only a confirmed coin it stored: wait for that state, not only for the address request.
      await waitForStored(coin, ['confirmed']);
      await waitForAccountSynced(accountId, 90_000, ENV);
      const [payment] = await outbox(accountId);
      // Read before the speed-up: the node evicts the payment then and answers it no more (spentOutpoints).
      const paymentInputs = await spentOutpoints(txid);
      const replacement = await speedUpAt(page, accountId, txid, FASTER);
      expect(replacement.amount).toBe(payment.amount);
      expect(replacement.destination).toBe(destination);
      expect((await spentOutpoints(replacement.txid)).length).toBeGreaterThan(paymentInputs.length);
    });

    test(`${kindName(kind)} wallet: further inputs pay a fee the change cannot, and insufficient funds are named`, async ({
      page,
    }) => {
      test.setTimeout(540_000);
      await ensureConfirmedCoins(2, 1_000_000);
      const accountId = await createWallet(page, kind, `E2E speed-up inputs ${kind}`);
      const address = await fundConfirmed(page, accountId, [30_000]);
      const destination = await receiverAddress();
      // 25 000 of 30 000 at 1 sat/vB: about 4 850 sats of change stay, too little for a high rate. The send review prepares
      // at the suggested fast rate first: in the harness the node's estimate is the 20 sat/vB of the funding wallet's own
      // payments (`-fallbackfee=0.0002`) once it has blocks to estimate from, and 5 000 sats pay that, 2 000 would not.
      const { txid } = await sendAtRate(page, accountId, destination, { btc: '0.00025', rate: SLOW });
      await openOutgoing(page);

      // Without other coins a rate whose fee the change cannot pay is refused before anything is signed. wallet-api's
      // `planSpeedUp` pays the fee from the 5 000 sats beyond the amount (change and old fee); the replacement (one
      // input, the destination and a change output) has at least 140 vB, so from 36 sat/vB on that does not cover it.
      // The payment has change, so it answers InsufficientFunds, not SpeedUpSendsEverything (that is only without one).
      const unpayable = Math.ceil(5_000 / 140) + 10;
      let review = await openSpeedUpReview(page, reopenOutgoing);
      const { max } = await reviewBounds(review);
      expect(unpayable).toBeLessThanOrEqual(max);
      // The refusal depends on the rate: the review keeps the rate field with it, for the rate asked.
      const field = review.getByLabel('Fee rate (sat/vB)');
      await paceForPrepares(page, 1);
      await field.fill(String(unpayable));
      await review.getByRole('button', { name: 'Apply' }).click();
      await expect(review.getByText(TEXT.insufficient(String(unpayable)))).toBeVisible({ timeout: 30_000 });
      await expect(field).toHaveValue(String(unpayable));
      await review.getByRole('button', { name: TEXT.keep }).click();
      expect((await outbox(accountId)).filter((row) => row.replaces_txid === txid)).toHaveLength(0);
      expect(await livePrepares(accountId, txid)).toBe(0);

      // A confirmed coin arrives while the payment waits: the replacement spends it as a further input.
      let coin = '';
      const release = await keepOutOfBlocks(txid);
      try {
        coin = await payTo(address, 100_000);
        await mineBlocks(1);
      } finally {
        await release();
      }
      await waitForStored(coin, ['confirmed']);
      await waitForAccountSynced(accountId, 90_000, ENV);
      // Read before the speed-up: the node evicts the payment then and answers it no more (spentOutpoints).
      const original = await spentOutpoints(txid);
      review = await openSpeedUpReview(page, reopenOutgoing);
      await applyReviewRate(review, 60);
      await expect(reviewValue(review, 'Recipient')).toHaveText(destination);
      const known = new Set((await outbox(accountId)).map((row) => row.txid));
      await confirmSpeedUp(page, review);
      const replacement = await outboxRow(
        accountId,
        'the speed-up to be broadcast',
        (row) => !known.has(row.txid) && row.status === 'broadcast',
      );
      const faster = await spentOutpoints(replacement.txid);
      // It spends every input of the payment and the new coin.
      for (const input of original) expect(faster).toContainEqual(input);
      expect(faster.length).toBe(original.length + 1);
      expect(replacement.amount).toBe('25000');
    });

    test(`${kindName(kind)} wallet: twice in a row, then cancelled; and a cancelled payment is never sped up`, async ({
      page,
    }) => {
      test.setTimeout(600_000);
      const { accountId, txid } = await walletWithSlowPayment(page, kind, `E2E speed-up twice ${kind}`);
      await openOutgoing(page);

      // Twice in a row: each replacement replaces the payment, the second one evicts the first.
      const first = await speedUpAt(page, accountId, txid, FASTER);
      const second = await speedUpAt(page, accountId, txid, FASTER * 2);
      expect(await inMempool(first.txid)).toBe(false);
      expect(await inMempool(second.txid)).toBe(true);
      expect(Number(second.fee)).toBeGreaterThan(Number(first.fee));

      // After a speed-up, Cancel payment stays where wallet-api says the payment can be cancelled.
      const cancel = page.getByRole('button', { name: TEXT.cancelPayment });
      await expect(async () => {
        try {
          await expect(cancel).toBeVisible({ timeout: 10_000 });
        } catch (error) {
          await reopenOutgoing(page);
          throw error;
        }
      }).toPass({ timeout: 120_000 });
      // The cancellation prepares, and once more for its confirmation (wallet-api's prepare window, fixtures/speed-up.ts).
      await paceForPrepares(page);
      await cancel.click();
      const cancelReview = page.getByTestId('passkey-cancel-payment');
      await cancelReview.getByRole('button', { name: TEXT.cancelPayment }).click();
      await expect(page.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible({
        timeout: 60_000,
      });
      const cancellation = await outboxRow(
        accountId,
        'the cancellation to be broadcast',
        // wallet-api stores a cancellation without a kind (`replacement_kind` null; it reads it as 'cancel').
        (row) => row.replaces_txid === txid && row.replacement_kind !== 'speedUp' && row.status === 'broadcast',
      );
      expect(cancellation.replaces_txid).toBe(txid);
      expect(await inMempool(second.txid)).toBe(false);

      // A payment with a cancellation on its way is never sped up: no button, whatever happens next.
      await expect(async () => {
        await reopenOutgoing(page);
        await expect(page.getByTestId('passkey-cancellation')).toBeVisible({ timeout: 10_000 });
      }).toPass({ timeout: 90_000 });
      await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toHaveCount(0);
      await mineBlocks(1);
      await expect(page.getByTestId('passkey-cancellation')).toContainText('This payment was cancelled.', {
        timeout: 90_000,
      });
      await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toHaveCount(0);
    });

    test(`${kindName(kind)} wallet: cancelled first, the payment offers no speed-up`, async ({ page }) => {
      test.setTimeout(480_000);
      const { accountId, txid } = await walletWithSlowPayment(page, kind, `E2E cancel then speed-up ${kind}`);
      await openOutgoing(page);
      const cancel = page.getByRole('button', { name: TEXT.cancelPayment });
      await expect(cancel).toBeVisible({ timeout: 60_000 });
      // The cancellation prepares, and once more for its confirmation (wallet-api's prepare window, fixtures/speed-up.ts).
      await paceForPrepares(page);
      await cancel.click();
      await page.getByTestId('passkey-cancel-payment').getByRole('button', { name: TEXT.cancelPayment }).click();
      await expect(page.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible({
        timeout: 60_000,
      });
      await outboxRow(
        accountId,
        'the cancellation to be broadcast',
        (row) => row.replaces_txid === txid && row.replacement_kind !== 'speedUp' && row.status === 'broadcast',
      );
      await expect(async () => {
        await reopenOutgoing(page);
        await expect(page.getByTestId('passkey-cancellation')).toBeVisible({ timeout: 10_000 });
      }).toPass({ timeout: 90_000 });
      await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toHaveCount(0);
      await expect(page.getByTestId('passkey-speed-up-reason')).toHaveCount(0);
      expect((await outbox(accountId)).filter((row) => row.replacement_kind === 'speedUp')).toHaveLength(0);

      // The cancellation is in a block: the payment reads cancelled (wallet-api's cancelStatus `confirmed`, its row
      // `replaced`), and still no speed-up is offered (PaymentCancelled has no sentence of its own: the page shows it).
      await mineBlocks(1);
      await outboxRow(
        accountId,
        'the cancellation to be confirmed',
        (row) => row.replaces_txid === txid && row.replacement_kind !== 'speedUp' && row.status === 'confirmed',
      );
      expect((await outbox(accountId)).find((row) => row.txid === txid)?.status).toBe('replaced');
      // The open page reads wallet-api again on its live event (as the twice-in-a-row case above relies on).
      await expect(page.getByTestId('passkey-cancellation')).toContainText('This payment was cancelled.', {
        timeout: 90_000,
      });
      await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toHaveCount(0);
      await expect(page.getByTestId('passkey-speed-up-reason')).toHaveCount(0);
      expect((await outbox(accountId)).filter((row) => row.replacement_kind === 'speedUp')).toHaveLength(0);
    });

    test(`${kindName(kind)} wallet: a payment whose change another payment of the wallet spends offers no speed-up`, async ({
      page,
    }) => {
      test.setTimeout(540_000);
      const { accountId, txid } = await walletWithSlowPayment(page, kind, `E2E speed-up onward ${kind}`);
      // The wallet's only other coin is the payment's unconfirmed change: a second payment spends it (the app prepares
      // with `includeUnconfirmed`). wallet-api's speedUpRefusal then answers PaymentSpentOnward on the payment's row
      // (`hasDescendant`: a queued or broadcast payment spends one of its outputs), so the page names the reason instead
      // of Speed up.
      const onward = await sendAtRate(page, accountId, await receiverAddress(), { btc: '0.0003', rate: 3 });
      expect((await spentOutpoints(onward.txid)).map((input) => input.txid)).toContain(txid);
      const row = paymentRow(page, /waiting for confirmation/).filter({ hasText: PAYMENT_BTC });
      await showHistoryRow(page, row);
      await row.first().click();
      await expect(page.getByTestId('passkey-speed-up-reason')).toHaveText(TEXT.spentOnward, { timeout: 60_000 });
      await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toHaveCount(0);
      expect((await outbox(accountId)).filter((entry) => entry.replacement_kind === 'speedUp')).toHaveLength(0);
      expect(await livePrepares(accountId, txid)).toBe(0);
    });

    test(`${kindName(kind)} wallet: the rate stays within its bounds, and a high fee needs the confirmation`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      const { accountId, txid } = await walletWithSlowPayment(page, kind, `E2E speed-up bounds ${kind}`);
      await openOutgoing(page);
      const review = await openSpeedUpReview(page, reopenOutgoing);
      const bounds = await reviewBounds(review);
      const confirm = review.getByRole('button', { name: TEXT.speedUp, exact: true });

      expect({ min: bounds.min, max: bounds.max }).toEqual(BOUNDS);

      // Below the replacement's floor but within the bounds: wallet-api names the floor and the review prepares at it,
      // with the note and the new figures, and no alert.
      await applyBelowFloor(review, SLOW);
      await expect(confirm).toBeEnabled();
      // Above the maximum: refused at the field with wallet-api's bounds, before wallet-api is asked.
      await review.getByLabel('Fee rate (sat/vB)').fill(String(bounds.max + 1));
      await review.getByRole('button', { name: 'Apply' }).click();
      await expect(review.getByRole('alert')).toHaveText(TEXT.rateRange(...bounds.text));
      await expect(confirm).toBeDisabled();
      // The maximum is allowed, after the high-fee confirmation. (The rate above the maximum asked wallet-api nothing;
      // this one prepares again.)
      await paceForPrepares(page, 1);
      await review.getByLabel('Fee rate (sat/vB)').fill(String(bounds.max));
      const prepare = nextSpeedUpPrepare(page);
      await review.getByRole('button', { name: 'Apply' }).click();
      await expectPreparedAt(review, bounds.max, prepare);
      const highFee = review.getByLabel(TEXT.highFeeConfirm);
      await expect(highFee).toBeVisible();
      await expect(confirm).toBeDisabled();
      await highFee.check();
      await expect(confirm).toBeEnabled();

      // Keep as it is releases the prepared speed-up: nothing was sent.
      await review.getByRole('button', { name: TEXT.keep }).click();
      await expect(review).toHaveCount(0);
      await waitFor(
        'the prepared speed-up to be released',
        () => livePrepares(accountId, txid),
        (live) => live === 0,
      );
      expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);
    });

    test(`${kindName(kind)} wallet: a payment with an unconfirmed ancestor shows the package rate as its new rate`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      // A confirmed coin of the funding wallet for the incoming payment, made before anything is left unconfirmed.
      await ensureConfirmedCoins(2, 1_000_000);
      const accountId = await createWallet(page, kind, `E2E speed-up ancestor ${kind}`);
      // The wallet's only coin waits at SLOW: an incoming payment from the funding wallet that is not mined.
      const parent = await payAtRate(await receiveAddress(page), FUNDING, { feeRate: SLOW });
      await waitForStored(parent, ['mempool']);
      await waitForAccountSynced(accountId, 90_000, ENV);
      // The payment spends that unconfirmed output (the app asks with `includeUnconfirmed`), so it has an unconfirmed
      // ancestor.
      const { txid } = await sendAtRate(page, accountId, await receiverAddress(), { btc: PAYMENT_BTC, rate: SLOW });
      expect((await spentOutpoints(txid)).map((outpoint) => outpoint.txid)).toContain(parent);
      expect(await inMempool(parent)).toBe(true);

      await openOutgoing(page);
      const review = await openSpeedUpReview(page, reopenOutgoing);
      await expect(review.getByRole('heading', { name: TEXT.titleOutgoing })).toBeVisible();
      // The replacement pays for the parent as well: its own rate (`feeRate`, rounded up) is above the package rate it
      // reaches (`packageFeeRate`, rounded down), and «New fee rate» shows the package rate, of the same kind as the
      // current rate (expectPreparedAt checks both rows against the page's own prepare).
      const answer = await applyReviewRate(review, FASTER);
      expect(answer.packageFeeRate, `packageFeeRate of the prepare: ${JSON.stringify(answer)}`).toBeDefined();
      expect(answer.feeRate).toBeGreaterThan(answer.packageFeeRate!);
      await expect(reviewValue(review, 'New fee rate')).toHaveText(shownRateText(answer.packageFeeRate!));
      await expect(reviewValue(review, 'New fee rate')).not.toHaveText(shownRateText(answer.feeRate));

      // Keep as it is releases the prepared speed-up: nothing was sent.
      await review.getByRole('button', { name: TEXT.keep }).click();
      await expect(review).toHaveCount(0);
      await waitFor(
        'the prepared speed-up to be released',
        () => livePrepares(accountId, txid),
        (live) => live === 0,
      );
      expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);
    });
  }
});

// A sale sped up (DFXswiss/app#2113, wallet-api README "Sales": a speed-up of the payment carries the same sale): the
// transaction page and the history read as the sale in every state, never as a payment sent to DFX's deposit address.
test.describe('Passkey wallet: speed up a sale with wallet-api', () => {
  const SALE = { currency: 'EUR', amount: '10.53', payoutAccount: 'CH…2957' };
  const SALE_TEXT = {
    title: 'Sale of Bitcoin',
    row: 'Sold',
    waiting: 'Sale waits for confirmation',
    speedingUp: 'Sale is being sped up…',
    confirmed: 'Sale confirmed, DFX is processing it',
    review: 'Speed up this sale?',
    pending: 'A faster version of this sale is being sent. It waits for confirmation.',
    spedUp: 'This sale was confirmed with the higher network fee. DFX is processing it.',
  };

  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    // The position on of wallet-api's switch, read where the harness has it, never pinned (REVIEW.md).
    test.skip(!(await speedUpFeatureOn()), SWITCH_OFF_HERE);
  });

  function saleRow(page: Page, status?: string): Locator {
    const rows = page.getByRole('region', { name: 'History' }).getByRole('button').filter({ hasText: SALE_TEXT.row });
    return status === undefined ? rows : rows.filter({ hasText: status });
  }

  /** From a transaction page back to the desk and to the sale's page again, through its history row. */
  async function reopenSale(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);
    await showHistoryRow(page, saleRow(page));
    await saleRow(page).first().click();
    await expect(page.getByRole('heading', { level: 1, name: SALE_TEXT.title })).toBeVisible({ timeout: 30_000 });
  }

  for (const kind of WALLET_KINDS) {
    test(`${kindName(kind)} wallet: a sale sped up reads as the sale on its page and in the history`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      const { accountId, txid, destination } = await walletWithSlowPayment(page, kind, `E2E speed-up sale ${kind}`);
      await walletDb(
        `UPDATE "btc_outgoing_transaction" SET "sale" = $1::jsonb WHERE "txid" = $2`,
        [JSON.stringify(SALE), txid],
        ENV,
      );

      // The waiting payment is the sale: its row and its page.
      await showHistoryRow(page, saleRow(page, SALE_TEXT.waiting));
      await saleRow(page, SALE_TEXT.waiting).first().click();
      await expect(page.getByRole('heading', { level: 1, name: SALE_TEXT.title })).toBeVisible({ timeout: 30_000 });

      // The review of a sale: its title, no recipient (never DFX's deposit address).
      const review = await openSpeedUpReview(page, reopenSale);
      await expect(review.getByRole('heading', { name: SALE_TEXT.review })).toBeVisible();
      await expect(review.getByText('Recipient', { exact: true })).toHaveCount(0);
      await expect(review.getByText(destination)).toHaveCount(0);
      await applyReviewRate(review, FASTER);
      await confirmSpeedUp(page, review);

      // wallet-api carries the sale over to the faster version.
      const replacement = await outboxRow(
        accountId,
        'the speed-up of the sale to be broadcast',
        (row) => row.replaces_txid === txid && row.status === 'broadcast',
      );
      const [stored] = await walletDb<{ sale: unknown }>(
        `SELECT "sale" FROM "btc_outgoing_transaction" WHERE "txid" = $1`,
        [replacement.txid],
        ENV,
      );
      expect(stored.sale).toEqual(SALE);

      // While the faster version waits: the page of the sale, in the words of a sale, on both pages.
      await expect(async () => {
        await reopenSale(page);
        await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(SALE_TEXT.pending, { timeout: 10_000 });
      }).toPass({ timeout: 90_000 });
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(SALE_TEXT.title);
      await expect(page.getByText(SALE_TEXT.speedingUp).first()).toBeVisible();
      await expect(page.getByTestId('passkey-tx-recipient')).toHaveCount(0);
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expectDesk(page);
      await expect(saleRow(page, SALE_TEXT.speedingUp)).toHaveCount(1, { timeout: 30_000 });
      await expect(paymentRow(page, /Sent|Speeding up…/)).toHaveCount(0);
      await saleRow(page).first().click();

      // In a block: the sale confirmed and processed by DFX, still the page and the one row of the sale.
      await mineBlocks(1);
      await outboxRow(
        accountId,
        'the speed-up of the sale to be confirmed',
        (row) => row.txid === replacement.txid && row.status === 'confirmed',
      );
      await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(SALE_TEXT.spedUp, { timeout: 90_000 });
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(SALE_TEXT.title);
      await expect(page.getByText(SALE_TEXT.confirmed).first()).toBeVisible();
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expectDesk(page);
      await waitForAccountSynced(accountId, 90_000, ENV);
      await showHistoryRow(page, saleRow(page).filter({ hasNotText: SALE_TEXT.speedingUp }));
      await expect(saleRow(page)).toHaveCount(1);
      await expect(
        page
          .getByRole('region', { name: 'History' })
          .getByRole('button')
          .filter({ hasText: /Sent Bitcoin|^Sent/ }),
      ).toHaveCount(0);
    });
  }
});
