/**
 * Speed up an unconfirmed incoming payment of the passkey wallet by a child that pays for its parent, against the real
 * wallet-api (wallet-api's switch `bitcoinSpeedUp`, which the app follows, DFXswiss/wallet-api#172): the wallet sends
 * its unconfirmed output to itself with a fee that also pays for the incoming payment, so a miner takes both. The
 * review's hint says that the amount does not have to be sped up to be used and that Send shows whether it can be sent
 * on right now; the node then holds parent and child at the chosen
 * rate. Each reason wallet-api gives instead in these cases is shown with its sentence: confirmed meanwhile, already sent
 * on, too small, already at the rate, a chain too long, unconfirmed ancestors the wallet does not know, replaced by the
 * sender. Each case runs for a PRF wallet and for a
 * password wallet. Setup and texts: fixtures/speed-up.ts.
 *
 * An unconfirmed incoming amount sent on without a speed-up is passkey-unconfirmed-forward.spec.ts.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: incoming payments from the funding wallet at a chosen rate that are not mined, a chain of
 * unconfirmed transactions of the funding wallet (fixtures/mempool.ts), the sender's replacement (`bumpfee`), and the
 * blocks the tests mine.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import {
  buildUnconfirmedChain,
  childOfUnconfirmedParent,
  ensureConfirmedCoins,
  inMempool,
  payAtRate,
  replaceFundingPayment,
} from './fixtures/mempool';
import { expectDesk } from './fixtures/passkey-wallet';
import { mineBlocks, receiverAddress } from './fixtures/regtest';
import {
  applyReviewRate,
  atAnyRate,
  clickSpeedUp,
  confirmSpeedUp,
  confirmUnlessClosed,
  createWallet,
  ENV,
  fact,
  incomingRow,
  kindName,
  livePrepares,
  oneOf,
  openIncoming,
  openSpeedUpReview,
  outbox,
  outboxRow,
  paceForPrepares,
  receiveAddress,
  reopenIncoming,
  reviewValue,
  satsOfShown,
  sendAtRate,
  showHistoryRow,
  speedUpOn,
  TEXT,
  waitForStored,
  WALLET_KINDS,
  type WalletKind,
} from './fixtures/speed-up';
import { fundedCoinRow } from './fixtures/passkey-send-flow';
import { setWalletApiReachable, waitForAccountSynced } from './fixtures/wallet-api';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const INCOMING = 200_000;

/** A new wallet of `kind` that receives `sats` at `rate` sat/vB, not mined: returns the account and the parent. */
async function walletWithSlowIncoming(
  page: Page,
  kind: WalletKind,
  name: string,
  options: { sats?: number; rate?: number } = {},
): Promise<{ accountId: string; parent: string; address: string }> {
  await ensureConfirmedCoins(3, 1_000_000);
  const accountId = await createWallet(page, kind, name);
  const address = await receiveAddress(page);
  const parent = await payAtRate(address, options.sats ?? INCOMING, { feeRate: options.rate ?? 1 });
  await waitForAccountSynced(accountId, 90_000, ENV);
  return { accountId, parent, address };
}

/**
 * The page offers no speed-up: the sentence `text` stands instead of Speed up (wallet-api's `speedUp.reason` on the
 * row), and no Speed up button is shown. The page is opened again with `reopen`, which opens this same transaction,
 * until wallet-api's answer names the reason (its sync may still answer the state before), but a button that stays is a
 * failure.
 */
async function expectNoOffer(page: Page, text: string | RegExp, reopen: (page: Page) => Promise<void>): Promise<void> {
  const reason = page.getByTestId('passkey-speed-up-reason');
  await expect(async () => {
    try {
      await expect(reason).toHaveText(text, { timeout: 10_000 });
    } catch (error) {
      await reopen(page);
      throw error;
    }
  }).toPass({ timeout: 120_000 });
  await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toHaveCount(0);
}

/**
 * The page offers Speed up (no reason line) and wallet-api refuses it on the click: a refusal that depends on the rate
 * stays in the review above its rate field (at `rate` when the fast rate prepared), every other one ends the review and
 * the page shows it in its place (`passkey-speed-up-end`). Until Speed up shows, the page is opened again with `reopen`,
 * which opens this same transaction.
 */
async function expectRefused(
  page: Page,
  text: string | RegExp,
  reopen: (page: Page) => Promise<void>,
  rate?: number,
): Promise<void> {
  const reason = page.getByTestId('passkey-speed-up-reason');
  const button = page.getByRole('button', { name: TEXT.speedUp, exact: true });
  await expect(async () => {
    try {
      await expect(button).toBeVisible({ timeout: 10_000 });
    } catch (error) {
      await reopen(page);
      throw error;
    }
  }).toPass({ timeout: 120_000 });
  await expect(reason).toHaveCount(0);
  const review = page.getByTestId('passkey-speed-up');
  const end = page.getByTestId('passkey-speed-up-end');
  const refusal = review.getByText(text);
  const field = review.getByLabel('Fee rate (sat/vB)');
  // A refusal that ends the review shows in `end` as well. clickSpeedUp clicks once: while wallet-api asks to wait for
  // the sync of the account, the review shows its sentence above the kept field and the visitor applies again, so the
  // sync sentence is never the answer. The review
  // may also open with the rate field alone: with figures at the suggested rate, or without them when the parent
  // is answered ParentFeeSufficient at that rate (it is not above the parent's current rate; the suggested rate follows the node's estimate, 1 to 20 sat/vB in the
  // harness). Then the rate asked for is applied. (No `role="alert"` shows in the review right after the click: a rate
  // refusal is a status note, `refusal` here.)
  await clickSpeedUp(page, field.or(refusal));
  if (rate !== undefined && !(await end.isVisible()) && !(await refusal.isVisible())) {
    await paceForPrepares(page, 1);
    await field.fill(String(rate));
    await review.getByRole('button', { name: 'Apply' }).click();
  }
  await expect(end.or(refusal)).toHaveText(text, { timeout: 30_000 });
}

/**
 * A refusal that one wallet-api contract puts on the row and the other answers only on the click: the page shows
 * either `text` as the row's reason without Speed up, or Speed up whose click wallet-api refuses with `text`
 * ({@link expectRefused}). Until one of them shows, the page is opened again with `reopen`.
 */
async function expectReasonOrRefused(
  page: Page,
  text: string,
  reopen: (page: Page) => Promise<void>,
  rate: number,
): Promise<void> {
  const reason = page.getByTestId('passkey-speed-up-reason');
  const button = page.getByRole('button', { name: TEXT.speedUp, exact: true });
  await expect(async () => {
    try {
      await expect(reason.or(button)).toBeVisible({ timeout: 10_000 });
    } catch (error) {
      await reopen(page);
      throw error;
    }
  }).toPass({ timeout: 120_000 });
  if (await reason.isVisible()) {
    await expect(reason).toHaveText(text);
    await expect(button).toHaveCount(0);
  } else {
    await expectRefused(page, text, reopen, rate);
  }
  // No child was prepared in this review, so the hint, which belongs to a prepared child, does not show.
  await expect(page.getByTestId('passkey-speed-up-hint')).toHaveCount(0);
}

/**
 * Opens the page of the unconfirmed incoming payment whose row shows `amount` (BTC) in the history of the desk. The
 * history may hold more than five entries (the chain case holds 25 pending ones): it is expanded until the row shows.
 */
async function openIncomingOf(page: Page, amount: string): Promise<void> {
  const row = incomingRow(page, amount);
  await showHistoryRow(page, row, 180_000);
  await row.first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Received Bitcoin' })).toBeVisible({ timeout: 30_000 });
}

/** From the transaction page back to the desk and to the page of the incoming payment that shows `amount` again. */
function reopenIncomingOf(amount: string): (page: Page) => Promise<void> {
  return async (page) => {
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);
    await openIncomingOf(page, amount);
  };
}

test.describe('Passkey wallet: speed up an incoming payment by a child', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  for (const kind of WALLET_KINDS) {
    test(`${kindName(kind)} wallet: the child pays for the incoming payment at the chosen rate, with the hint, then both confirm`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      if (!(await speedUpOn(page, kind))) return;
      const { accountId, parent } = await walletWithSlowIncoming(page, kind, `E2E child ${kind}`);
      await openIncoming(page);

      const review = await openSpeedUpReview(page, reopenIncoming);
      await expect(review.getByRole('heading', { name: TEXT.titleIncoming })).toBeVisible();
      // The suggested fast rate follows the node's estimate, which in the harness moves between 1 and 20 sat/vB; at 1 the
      // rate is not above the parent's (ParentFeeSufficient: the rate field without figures). The hint belongs to the figures, so
      // it is checked once the chosen rate is prepared.
      await applyReviewRate(review, 6);
      await expect(review.getByTestId('passkey-speed-up-hint')).toHaveText(TEXT.hint);
      await expect(reviewValue(review, 'Recipient')).toHaveCount(0);
      const fee = satsOfShown(await reviewValue(review, 'New total network fee').textContent());
      expect(satsOfShown(await reviewValue(review, 'Stays in your wallet').textContent())).toBe(INCOMING - fee);
      await confirmSpeedUp(page, review);

      // wallet-api's outbox holds the child of the parent; the node holds both at the chosen rate.
      const child = await outboxRow(
        accountId,
        'the child to be broadcast',
        (row) => row.parent_txid === parent && row.status === 'broadcast',
      );
      expect(child.replaces_txid).toBeNull();
      expect(Number(child.fee)).toBe(fee);
      const pkg = await childOfUnconfirmedParent(child.txid, parent);
      expect(pkg.packageRate, `package rate ${pkg.packageRate}`).toBeGreaterThanOrEqual(6);
      expect(pkg.chunkRate, `chunk rate ${pkg.chunkRate}`).toBeGreaterThanOrEqual(6);

      await expect(async () => {
        await reopenIncoming(page);
        await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(TEXT.childPending, { timeout: 10_000 });
      }).toPass({ timeout: 90_000 });
      await expect(page.getByTestId('passkey-speed-up-txs')).toBeVisible();
      await expect(page.getByTestId('passkey-speed-up-reason')).toHaveCount(0);

      await mineBlocks(1);
      await outboxRow(
        accountId,
        'the child to be confirmed',
        (row) => row.txid === child.txid && row.status === 'confirmed',
      );
      await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(TEXT.childConfirmed, { timeout: 90_000 });
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expectDesk(page);
      await waitForAccountSynced(accountId, 90_000, ENV);
      // The incoming amount less the child's fee, on the coin's row in sats and in CHF (fundedCoinRow: the total of DEV's
      // profile counts the Spark wallet, not the regtest coin, since DFXswiss/wallet-api#218).
      await expect(fundedCoinRow(page, INCOMING - fee)).toBeVisible({ timeout: 90_000 });
    });

    test(`${kindName(kind)} wallet: confirmed while the review is shown, the child is refused`, async ({ page }) => {
      test.setTimeout(480_000);
      if (!(await speedUpOn(page, kind))) return;
      const { accountId, parent } = await walletWithSlowIncoming(page, kind, `E2E child confirmed ${kind}`);
      await openIncoming(page);
      const review = await openSpeedUpReview(page, reopenIncoming);
      await applyReviewRate(review, 6);
      await mineBlocks(1);
      // wallet-api answers ParentConfirmed once its chain view stores the parent in a block.
      await waitForStored(parent, ['confirmed']);
      expect(await inMempool(parent)).toBe(false);
      // Two orders are possible, and both are right: the page's own next read of the account no longer offers the
      // speed-up and ends the review before the click (SPEED_UP_NOT_OFFERED_NOW), or the click comes first and is
      // refused (wallet-api's ParentConfirmed, the confirmed sentence) or declined on this device by that read
      // (SPEED_UP_NOT_OFFERED_NOW). The confirmation prepares again (wallet-api's prepare window, fixtures/speed-up.ts).
      await paceForPrepares(page);
      const order = await confirmUnlessClosed(review);
      const end = page.getByTestId('passkey-speed-up-end');
      if (order === 'clicked') {
        await expect(end).toHaveText(oneOf(TEXT.confirmed, TEXT.notOfferedNow), { timeout: 60_000 });
      } else {
        await expect(end).toHaveText(TEXT.notOfferedNow, { timeout: 60_000 });
      }
      await expect(review).toHaveCount(0);
      // Either way the page reads wallet-api again: confirmed, no Speed up, and nothing was sent.
      await expect(fact(page, 'Status')).toContainText(/^Confirmed/, { timeout: 60_000 });
      await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toHaveCount(0);
      expect(await outbox(accountId)).toEqual([]);
    });

    test(`${kindName(kind)} wallet: an amount already sent on offers no speed-up`, async ({ page }) => {
      test.setTimeout(480_000);
      if (!(await speedUpOn(page, kind))) return;
      const { accountId, parent } = await walletWithSlowIncoming(page, kind, `E2E child spent ${kind}`);
      // The owner sends from the unconfirmed amount (wallet-api allows it here): the parent's one output to the wallet is spent, its
      // rest goes to a change output of the new payment, which is no output of the parent.
      await sendAtRate(page, accountId, await receiverAddress(), { btc: '0.001', rate: 3 });
      await openIncoming(page);
      await expectNoOffer(page, TEXT.alreadySpent, reopenIncoming);
      expect((await outbox(accountId)).filter((row) => row.parent_txid === parent)).toHaveLength(0);
    });

    test(`${kindName(kind)} wallet: an amount too small for the child is refused`, async ({ page }) => {
      test.setTimeout(480_000);
      if (!(await speedUpOn(page, kind))) return;
      const { accountId, parent } = await walletWithSlowIncoming(page, kind, `E2E child small ${kind}`, {
        sats: 1_000,
      });
      await openIncoming(page);
      await expectRefused(page, atAnyRate(TEXT.tooSmallNote), reopenIncoming, 20);
      expect(await livePrepares(accountId, parent)).toBe(0);
    });

    test(`${kindName(kind)} wallet: a rate not above the parent's keeps the rate field open for a higher one`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      if (!(await speedUpOn(page, kind))) return;
      const { accountId, parent } = await walletWithSlowIncoming(page, kind, `E2E child rate ${kind}`, { rate: 10 });
      await openIncoming(page);
      // The review prepares at the fast rate (regtest: wallet-api's fallback of 3 sat/vB or the node's estimate); the
      // parent pays 10 sat/vB, so wallet-api answers ParentFeeSufficient: no alert, the rate field stays open and
      // nothing is prepared.
      const review = await openSpeedUpReview(page, reopenIncoming);
      const field = review.getByLabel('Fee rate (sat/vB)');
      const note = review.getByText(atAnyRate(TEXT.ratePaidNote));
      await expect(note.or(review.getByText('New fee rate', { exact: true }))).toBeVisible({ timeout: 30_000 });
      // The review opened with figures: a child was prepared at the suggested rate (above the parent's 10 sat/vB). The
      // first answer is settled here (the review shows neither the note nor figures while it prepares), and Apply below
      // releases that child before it asks for 5 sat/vB.
      const proven = !(await note.isVisible());
      if (!proven) {
        await expect(note).toHaveText(TEXT.ratePaidNote(await field.inputValue()));
        await expect(review.getByRole('alert')).toHaveCount(0);
        await expect(review.getByRole('button', { name: TEXT.speedUp, exact: true })).toHaveCount(0);
        expect(await livePrepares(accountId, parent)).toBe(0);
      }
      // Another rate not above the parent's: the same answer for that rate.
      await paceForPrepares(page, 1);
      await field.fill('5');
      await review.getByRole('button', { name: 'Apply' }).click();
      await expect(note).toHaveText(TEXT.ratePaidNote('5'), { timeout: 30_000 });
      // The rate-only step, without figures: the hint stands only when a child was prepared in this review before
      // (passkey-speed-up.tsx: from the first prepared child on, in every step).
      await expect(review.getByText('New fee rate', { exact: true })).toHaveCount(0);
      if (proven) await expect(review.getByTestId('passkey-speed-up-hint')).toHaveText(TEXT.hint);
      else await expect(review.getByTestId('passkey-speed-up-hint')).toHaveCount(0);
      expect(await livePrepares(accountId, parent)).toBe(0);
      // A higher rate prepares the child with its figures, and with them the hint.
      await applyReviewRate(review, 20);
      await expect(review.getByText('New fee rate', { exact: true })).toBeVisible();
      await expect(review.getByTestId('passkey-speed-up-hint')).toHaveText(TEXT.hint);
      await expect(note).toHaveCount(0);
      expect(await livePrepares(accountId, parent)).toBe(1);
      await review.getByRole('button', { name: TEXT.keep }).click();
    });

    test(`${kindName(kind)} wallet: an output deep in an unconfirmed chain is refused with the chain sentence`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      if (!(await speedUpOn(page, kind))) return;
      await ensureConfirmedCoins(3, 1_000_000);
      const accountId = await createWallet(page, kind, `E2E child chain ${kind}`);
      const address = await receiveAddress(page);
      // 25 unconfirmed transactions: the output has 24 unconfirmed ancestors besides its own transaction. Every link pays
      // the wallet a little as well, so wallet-api's chain sync stores all 25 (it stores only transactions of watched
      // addresses) and knows the chain: mempoolAncestors finds the incoming transaction and its 24 ancestors, and
      // packageFeeDeficit refuses 25 + 1 > MAX_ANCESTOR_COUNT (25) with TooManyUnconfirmedAncestors (the first link spends
      // a confirmed coin: Electrum's height 0, unconfirmed_parents false, so no ancestry is unknown). The node itself
      // would take the child (see mempool.ts). wallet-api develop (since DFXswiss/wallet-api#204) puts the reason
      // TooManyUnconfirmedAncestors on the row itself, so no button shows; a wallet-api before #204 offered Speed up on
      // the row (historyWithSpeedUp knew nothing of the ancestors) and refused the click. The case holds under both: the
      // chain sentence as the row's reason, or as the refusal of the click, and nothing prepared.
      await buildUnconfirmedChain({
        length: 25,
        feeRate: 1,
        to: { address, sats: INCOMING },
        each: { address, sats: 1_000 },
      });
      await waitForAccountSynced(accountId, 90_000, ENV);
      await openIncomingOf(page, '0.002');
      // The account holds about 26 pending incoming payments: a retry opens this one again, never the first row.
      await expectReasonOrRefused(page, TEXT.chain, reopenIncomingOf('0.002'), 6);
      expect(await outbox(accountId)).toEqual([]);
    });

    test(`${kindName(kind)} wallet: an incoming payment whose sender's unconfirmed transactions the wallet does not know is refused with the ancestry sentence`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      if (!(await speedUpOn(page, kind))) return;
      await ensureConfirmedCoins(3, 1_000_000);
      const accountId = await createWallet(page, kind, `E2E child ancestry ${kind}`);
      const address = await receiveAddress(page);
      // Two unconfirmed transactions of the sender; only the second pays the wallet. wallet-api stores only that one
      // (its chain sync stores transactions of watched addresses), and Electrum's height -1 says it spends an unconfirmed
      // output: mempoolAncestors cannot read the first (unknownParents). wallet-api develop (since
      // DFXswiss/wallet-api#204) puts the reason AncestryUnknown on the history row, so no button shows; a wallet-api
      // before #204 offered Speed up on the row (historyWithSpeedUp knew nothing of the ancestry) and its route answered
      // 422 AncestryUnknown before any plan. The case holds under both: the ancestry sentence as the row's reason, or as
      // the refusal of the click, and nothing prepared.
      await buildUnconfirmedChain({ length: 2, feeRate: 1, to: { address, sats: INCOMING } });
      await waitForAccountSynced(accountId, 90_000, ENV);
      await openIncoming(page);
      // Of the sender's two transactions only the second pays the wallet: the one pending incoming payment.
      await expectReasonOrRefused(page, TEXT.ancestry, reopenIncoming, 6);
      expect(await outbox(accountId)).toEqual([]);
    });

    test(`${kindName(kind)} wallet: the sender replaced the incoming payment during the review`, async ({ page }) => {
      test.setTimeout(480_000);
      if (!(await speedUpOn(page, kind))) return;
      const { accountId, parent } = await walletWithSlowIncoming(page, kind, `E2E child replaced ${kind}`);
      await openIncoming(page);
      const review = await openSpeedUpReview(page, reopenIncoming);
      await applyReviewRate(review, 6);
      // The sender raises its own fee (the same recipient, the same amount): the parent leaves the mempool.
      const replaced = await replaceFundingPayment(parent, 3);
      expect(await inMempool(parent)).toBe(false);
      // wallet-api stored the parent when it paid the wallet (the account was synced above) and never deletes it: its
      // chain sync marks it dropped once it left the mempool, and the route answers 409 ParentReplaced
      // (`parentStateRefusal`). wallet-api develop (since DFXswiss/wallet-api#204) answers ParentReplaced as well for a
      // parent that is an out-of-date version of a payment its sender sped up or cancelled in wallet-api, and puts the
      // same reason on the history row; the app names both with the one sentence below.
      await waitForStored(parent, ['dropped']);
      // While the review is open a live event (or the focus) may read the account again: once its answer no longer lists
      // the parent, the page says the transaction is not found and the review closes (passkey-speed-up.tsx, `listed`);
      // a row that says ParentReplaced shows that reason below the review, which stays. Otherwise the confirmation
      // prepares again (wallet-api's prepare window, fixtures/speed-up.ts) and the route refuses it with the same
      // sentence. Either way nothing is prepared or sent.
      await paceForPrepares(page);
      // The review may close before the click (confirmUnlessClosed): only a click that failed because the review is gone
      // is no failure here.
      await confirmUnlessClosed(review);
      // The end of the review and the reason of the re-read row may both show (the same sentence): the first one counts.
      const notFound = page.getByRole('heading', { level: 1, name: 'Transaction not found' });
      const sentence = page.getByTestId('passkey-speed-up-end').or(page.getByTestId('passkey-speed-up-reason'));
      await expect(sentence.or(notFound).first()).toBeVisible({ timeout: 60_000 });
      if (await notFound.isHidden()) await expect(sentence.first()).toHaveText(TEXT.senderReplaced);
      await expect(page.getByTestId('passkey-speed-up')).toBeHidden({ timeout: 60_000 });
      expect(await outbox(accountId)).toEqual([]);
      expect(await inMempool(replaced.txid)).toBe(true);
    });
  }
});
