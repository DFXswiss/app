/**
 * Speed up an unconfirmed incoming payment of the passkey wallet by a child that pays for its parent, against the real
 * wallet-api (wallet-api's switch `bitcoinSpeedUp`, which the app follows, DFXswiss/wallet-api#172): the wallet sends
 * its unconfirmed output to itself with a fee that also pays for the incoming payment, so a miner takes both. The
 * review says that the amount need not wait (the owner's hint); the node then holds parent and child at the chosen
 * rate. Every reason wallet-api gives instead is shown with its sentence: confirmed meanwhile, already sent on, too
 * small, already at the rate, a chain too long, replaced by the sender. Each case runs for a PRF wallet and for a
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
  anyOf,
  applyReviewRate,
  confirmSpeedUp,
  createWallet,
  ENV,
  kindName,
  livePrepares,
  openIncoming,
  openSpeedUpReview,
  outbox,
  outboxRow,
  receiveAddress,
  reopenIncoming,
  reviewValue,
  satsOfShown,
  sendAtRate,
  TEXT,
  totalBalance,
  waitForStored,
  WALLET_KINDS,
  type WalletKind,
} from './fixtures/speed-up';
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

/** The sentence the page shows instead of Speed up, or the refusal the review names on the click. */
async function expectNotPossible(page: Page, text: string, rate?: number): Promise<void> {
  const reason = page.getByTestId('passkey-speed-up-reason');
  const button = page.getByRole('button', { name: TEXT.speedUp, exact: true });
  await expect(reason.or(button)).toBeVisible({ timeout: 60_000 });
  if (await reason.isVisible()) {
    await expect(reason).toHaveText(text);
    return;
  }
  await button.click();
  const review = page.getByTestId('passkey-speed-up');
  if (rate !== undefined) {
    await expect(review.getByText('New fee rate', { exact: true }).or(review.getByRole('alert'))).toBeVisible({
      timeout: 30_000,
    });
    if (!(await review.getByRole('alert').isVisible())) await applyReviewRate(review, rate);
  }
  await expect(review.getByRole('alert')).toHaveText(text, { timeout: 30_000 });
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
      const { accountId, parent } = await walletWithSlowIncoming(page, kind, `E2E child ${kind}`);
      await openIncoming(page);

      const review = await openSpeedUpReview(page, reopenIncoming);
      await expect(review.getByRole('heading', { name: TEXT.titleIncoming })).toBeVisible();
      await expect(review.getByTestId('passkey-speed-up-hint')).toHaveText(TEXT.hint);
      await expect(reviewValue(review, 'Recipient')).toHaveCount(0);
      await applyReviewRate(review, 6);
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
      await expect(totalBalance(page, INCOMING - fee)).toBeVisible({ timeout: 90_000 });
    });

    test(`${kindName(kind)} wallet: confirmed while the review is shown, the child is refused`, async ({ page }) => {
      test.setTimeout(480_000);
      const { accountId, parent } = await walletWithSlowIncoming(page, kind, `E2E child confirmed ${kind}`);
      await openIncoming(page);
      const review = await openSpeedUpReview(page, reopenIncoming);
      await applyReviewRate(review, 6);
      await mineBlocks(1);
      // wallet-api answers ParentConfirmed once its chain view stores the parent in a block.
      await waitForStored(parent, ['confirmed']);
      expect(await inMempool(parent)).toBe(false);
      await review.getByRole('button', { name: TEXT.speedUp, exact: true }).click();
      await expect(review.getByRole('alert')).toHaveText(TEXT.confirmed, { timeout: 60_000 });
      expect(await outbox(accountId)).toEqual([]);
    });

    test(`${kindName(kind)} wallet: an amount already sent on offers no speed-up`, async ({ page }) => {
      test.setTimeout(480_000);
      const { accountId, parent } = await walletWithSlowIncoming(page, kind, `E2E child spent ${kind}`);
      // The owner sends the unconfirmed amount on (it need not wait): every output of the parent is spent.
      await sendAtRate(page, accountId, await receiverAddress(), { everything: true, rate: 3 });
      await openIncoming(page);
      await expectNotPossible(page, TEXT.alreadySpent, 6);
      expect((await outbox(accountId)).filter((row) => row.parent_txid === parent)).toHaveLength(0);
    });

    test(`${kindName(kind)} wallet: an amount too small for the child is refused`, async ({ page }) => {
      test.setTimeout(480_000);
      const { accountId, parent } = await walletWithSlowIncoming(page, kind, `E2E child small ${kind}`, {
        sats: 1_000,
      });
      await openIncoming(page);
      await expectNotPossible(page, TEXT.tooSmall, 20);
      expect(await livePrepares(accountId, parent)).toBe(0);
    });

    test(`${kindName(kind)} wallet: a parent that already pays the rate keeps the rate field open for a higher one`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      const { accountId, parent } = await walletWithSlowIncoming(page, kind, `E2E child rate ${kind}`, { rate: 10 });
      await openIncoming(page);
      // The review prepares at the fast rate (regtest: wallet-api's fallback of 3 sat/vB or the node's estimate); the
      // parent pays 10 sat/vB, so wallet-api answers ParentFeeSufficient: no alert, the rate field stays open and
      // nothing is prepared.
      const review = await openSpeedUpReview(page, reopenIncoming);
      const field = review.getByLabel('Fee rate (sat/vB)');
      const note = review.getByText(/^This transaction already pays \d+(?:\.\d)? sat\/vB or more\. /);
      await expect(note.or(review.getByText('New fee rate', { exact: true }))).toBeVisible({ timeout: 30_000 });
      if (await note.isVisible()) {
        await expect(note).toHaveText(TEXT.ratePaidNote(await field.inputValue()));
        await expect(review.getByRole('alert')).toHaveCount(0);
        await expect(review.getByRole('button', { name: TEXT.speedUp, exact: true })).toHaveCount(0);
        expect(await livePrepares(accountId, parent)).toBe(0);
      }
      // A rate the parent already pays: the same answer for that rate.
      await field.fill('5');
      await review.getByRole('button', { name: 'Apply' }).click();
      await expect(note).toHaveText(TEXT.ratePaidNote('5'), { timeout: 30_000 });
      expect(await livePrepares(accountId, parent)).toBe(0);
      // A higher rate prepares the child with its figures.
      await applyReviewRate(review, 20);
      await expect(review.getByText('New fee rate', { exact: true })).toBeVisible();
      await expect(note).toHaveCount(0);
      expect(await livePrepares(accountId, parent)).toBe(1);
      await review.getByRole('button', { name: TEXT.keep }).click();
    });

    test(`${kindName(kind)} wallet: an output deep in an unconfirmed chain is refused with the chain sentence`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      await ensureConfirmedCoins(3, 1_000_000);
      const accountId = await createWallet(page, kind, `E2E child chain ${kind}`);
      const address = await receiveAddress(page);
      // 25 unconfirmed transactions: the output has 24 unconfirmed ancestors besides its own transaction, the bound of
      // wallet-api and @dfx.swiss/wallet; the child would be the 26th (the node itself would take it, see mempool.ts).
      await buildUnconfirmedChain({ length: 25, feeRate: 1, to: { address, sats: INCOMING } });
      await waitForAccountSynced(accountId, 90_000, ENV);
      await openIncoming(page);
      await expectNotPossible(page, TEXT.chain, 6);
      expect(await outbox(accountId)).toEqual([]);
    });

    test(`${kindName(kind)} wallet: the sender replaced the incoming payment during the review`, async ({ page }) => {
      test.setTimeout(480_000);
      const { accountId, parent } = await walletWithSlowIncoming(page, kind, `E2E child replaced ${kind}`);
      await openIncoming(page);
      const review = await openSpeedUpReview(page, reopenIncoming);
      await applyReviewRate(review, 6);
      // The sender raises its own fee (the same recipient, the same amount): the parent leaves the mempool.
      const replaced = await replaceFundingPayment(parent, 3);
      expect(await inMempool(parent)).toBe(false);
      // wallet-api answers ParentReplaced once its chain view stores the parent as dropped (`parentStateRefusal`);
      // without a stored row it would answer ParentNotFound («This transaction cannot be sped up.»).
      await waitForStored(parent, ['dropped', 'missing']);
      await review.getByRole('button', { name: TEXT.speedUp, exact: true }).click();
      await expect(review.getByRole('alert')).toHaveText(anyOf(TEXT.senderReplaced, TEXT.notPossible), {
        timeout: 60_000,
      });
      expect(await outbox(accountId)).toEqual([]);
      expect(await inMempool(replaced.txid)).toBe(true);
    });
  }
});
