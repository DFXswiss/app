/**
 * Speed up against the races of the network, against the real wallet-api (wallet-api's switch
 * `bitcoinSpeedUp`, which the app follows, DFXswiss/wallet-api#172): the payment is confirmed while the review is shown; the node refuses the
 * replacement and the payment is confirmed after the speed-up was signed ("confirmed without the speed-up"); a reload
 * during the review drops it; wallet-api goes away during the submit (Try again submits the same speed-up); the browser
 * goes offline. Each case runs for a PRF wallet and for a password wallet. Setup and texts: fixtures/speed-up.ts.
 *
 * The cases run on the isolated loc build of DEV's profile (test.json) on http://localhost:3005 against
 * wallet-api-locdev behind front-api-locdev (fixtures/speed-up.ts).
 * `refuseReplacementsOf` (fixtures/mempool.ts, `prioritisetransaction`) makes the node refuse the replacement, as a node
 * of the network may; the sync service then marks it refused and the payment waits on.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * Not covered here (docs/test-architecture.md, "Speed up"): the payment mined while the replacement is still queued in
 * wallet-api's outbox (the sync service cannot be stopped per test; the screen of that state is in the visual gate).
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import { ensureConfirmedCoins, inMempool, refuseReplacementsOf } from './fixtures/mempool';
import { mineBlocks, receiverAddress } from './fixtures/regtest';
import {
  applyReviewRate,
  confirmUnlessClosed,
  createWallet,
  ENV,
  fact,
  fundConfirmed,
  kindName,
  livePrepares,
  oneOf,
  openOutgoing,
  openSpeedUpReview,
  outbox,
  outboxRow,
  paceForPrepares,
  reopenOutgoing,
  sendAtRate,
  speedUpFeatureOn,
  SWITCH_OFF_HERE,
  TEXT,
  WALLET_KINDS,
  type WalletKind,
} from './fixtures/speed-up';
import {
  countPaymentConfirmations,
  setWalletApiReachable,
  waitFor,
  walletApiFeature,
  whileSubmitUnreachable,
} from './fixtures/wallet-api';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

async function walletWithSlowPayment(page: Page, kind: WalletKind, name: string) {
  await ensureConfirmedCoins(2, 1_000_000);
  const accountId = await createWallet(page, kind, name);
  await fundConfirmed(page, accountId, [200_000]);
  const destination = await receiverAddress();
  const { txid } = await sendAtRate(page, accountId, destination, { btc: '0.0005', rate: 1 });
  await openOutgoing(page);
  return { accountId, txid };
}

test.describe('Passkey wallet: speed up against the races of the network', () => {
  test.beforeEach(async ({ context }) => {
    await setWalletApiReachable(true, ENV);
    await context.setOffline(false);
    // The position of wallet-api's switch is read, never pinned (REVIEW.md, "A test that pins the shipped value of a real
    // switch is a defect"): these cases need the position on; the position off is tested where it is off
    // (passkey-speed-up-switch.spec.ts).
    test.skip(!(await speedUpFeatureOn()), SWITCH_OFF_HERE);
  });

  for (const kind of WALLET_KINDS) {
    test(`${kindName(kind)} wallet: the payment is confirmed while the review is shown`, async ({ page }) => {
      test.setTimeout(480_000);
      const { accountId, txid } = await walletWithSlowPayment(page, kind, `E2E speed-up race review ${kind}`);
      const review = await openSpeedUpReview(page, reopenOutgoing);
      await applyReviewRate(review, 5);

      // A block holds the payment while the visitor reads the review. Two orders are possible, and both are right: the
      // page's own next read of the account no longer offers the speed-up and ends the review before the click
      // (SPEED_UP_NOT_OFFERED_NOW), or the click comes first and is refused for that reason (wallet-api's confirmed
      // sentence) or declined on this device by that read (SPEED_UP_NOT_OFFERED_NOW). Nothing is signed either way, and
      // the page reads wallet-api again: confirmed, no Speed up.
      await mineBlocks(1);
      await outboxRow(
        accountId,
        'the payment to be confirmed',
        (row) => row.txid === txid && row.status === 'confirmed',
      );
      // The confirmation prepares again (wallet-api's prepare window, fixtures/speed-up.ts).
      await paceForPrepares(page);
      const order = await confirmUnlessClosed(review);
      // The review ends and the page shows why in its place (no Close).
      const end = page.getByTestId('passkey-speed-up-end');
      if (order === 'clicked') {
        await expect(end).toHaveText(oneOf(TEXT.confirmed, TEXT.notOfferedNow), { timeout: 60_000 });
      } else {
        await expect(end).toHaveText(TEXT.notOfferedNow, { timeout: 60_000 });
      }
      await expect(review).toHaveCount(0);
      await expect(fact(page, 'Status')).toContainText(/^Confirmed/, { timeout: 60_000 });
      await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toHaveCount(0);
      expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);
    });

    test(`${kindName(kind)} wallet: the network refuses the faster transaction, then the payment is confirmed without it`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      const { accountId, txid } = await walletWithSlowPayment(page, kind, `E2E speed-up refused ${kind}`);
      const release = await refuseReplacementsOf(txid);
      try {
        const review = await openSpeedUpReview(page, reopenOutgoing);
        await applyReviewRate(review, 5);
        await paceForPrepares(page);
        await review.getByRole('button', { name: TEXT.speedUp, exact: true }).click();
        // wallet-api names the node's refusal either in its answer to the submit (422 BroadcastRejected, retryable false:
        // the review ends with its sentence in its place) or, when it answers before the broadcaster ran, in the
        // speed-up's row afterwards (the page's state of the speed-up). Either way the page says so without a reload, no
        // Try again is offered and no note that the speed-up was sent stays.
        await expect(async () => {
          const said = [
            ...(await page.getByTestId('passkey-speed-up-end').allTextContents()),
            ...(await page.getByTestId('passkey-speed-up-state').allTextContents()),
          ].map((text) => text.trim());
          expect(said.some((text) => text === TEXT.notSent || text === TEXT.refused)).toBe(true);
        }).toPass({ timeout: 90_000 });
        await expect(review).toHaveCount(0);
        await expect(page.getByText(TEXT.sent)).toHaveCount(0);
        // The node refused it: the sync service marks it `rejected` (a node refusal; `failed` would be a send that never
        // reached a node, with its own sentence) and the payment still waits in the mempool.
        const refused = await outboxRow(
          accountId,
          'the speed-up to be refused',
          (row) => row.replaces_txid === txid && (row.status === 'rejected' || row.status === 'failed'),
        );
        expect(refused.status).toBe('rejected');
        expect(refused.replacement_kind).toBe('speedUp');
        expect(await inMempool(txid)).toBe(true);
        await expect(async () => {
          await reopenOutgoing(page);
          await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(TEXT.refused, { timeout: 10_000 });
        }).toPass({ timeout: 90_000 });
        await expect(page.getByTestId('passkey-tx-replacement-status')).toHaveText('Refused by the Bitcoin network');
      } finally {
        await release();
      }

      // The payment itself is mined: confirmed, without the speed-up.
      await mineBlocks(1);
      await outboxRow(
        accountId,
        'the payment to be confirmed',
        (row) => row.txid === txid && row.status === 'confirmed',
      );
      await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(TEXT.confirmedFirst, { timeout: 90_000 });
      await expect(fact(page, 'Status')).toHaveText(TEXT.confirmedWithout);
      await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toHaveCount(0);
    });

    test(`${kindName(kind)} wallet: a reload during the review drops it, and only the click opens it again`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      const { accountId, txid } = await walletWithSlowPayment(page, kind, `E2E speed-up reload ${kind}`);
      await openSpeedUpReview(page, reopenOutgoing);
      const speedUpRequests: string[] = [];
      page.on('request', (request) => {
        if (/\/speed-up$/.test(new URL(request.url()).pathname)) speedUpRequests.push(request.url());
      });

      // The page reloads: the review keeps nothing that survives it (no key of localStorage or sessionStorage names a
      // speed-up), so nothing opens it or prepares again by itself.
      // The reloaded route is the entry of the merged history (the hand-off to the Bitcoin page is in memory): the
      // visitor opens the payment's Bitcoin page again through its history row, the page with Speed up, and the review is
      // not there either.
      await page.reload();
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 });
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await openOutgoing(page);
      await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(3_000);
      await expect(page.getByTestId('passkey-speed-up')).toHaveCount(0);
      expect(speedUpRequests).toEqual([]);
      const stored = await page.evaluate(() =>
        [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((key) => /speed/i.test(key)),
      );
      expect(stored).toEqual([]);
      expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);

      // The visitor clicks Speed up: a new review (wallet-api ends the older unsubmitted prepare itself), released again
      // on Keep as it is.
      const review = await openSpeedUpReview(page, reopenOutgoing);
      await review.getByRole('button', { name: TEXT.keep }).click();
      await waitFor(
        'the prepares to be released',
        () => livePrepares(accountId, txid),
        (live) => live === 0,
      );
    });

    test(`${kindName(kind)} wallet: a submit without an answer is submitted again with Try again, never a new one`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      const { accountId, txid } = await walletWithSlowPayment(page, kind, `E2E speed-up retry ${kind}`);
      const review = await openSpeedUpReview(page, reopenOutgoing);
      await applyReviewRate(review, 5);
      // wallet-api goes away once the confirmation prepared the speed-up again, the passkey confirmed it (while
      // wallet-api has transactionPasskeyConfirmation on) and the device signed it: front-api answers 503 to the signed
      // speed-up, so nobody can tell whether it was sent. The link goes off when the browser sends the submit, not
      // before (whileSubmitUnreachable, as for Cancel payment).
      const confirmations = countPaymentConfirmations(page);
      await paceForPrepares(page);
      await whileSubmitUnreachable(
        page,
        async () => {
          await review.getByRole('button', { name: TEXT.speedUp, exact: true }).click();
          await expect(review.getByRole('alert')).toHaveText(TEXT.mayBeSent, { timeout: 120_000 });
          expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);
        },
        ENV,
      );
      // Try again submits the same signed speed-up with the passkey confirmation it was signed after: no second
      // ceremony.
      await review.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByText(TEXT.sent)).toBeVisible({ timeout: 60_000 });
      expect(confirmations()).toBe((await walletApiFeature('transactionPasskeyConfirmation', ENV)) ? 1 : 0);
      const rows = await waitFor(
        'the speed-up to be broadcast',
        () => outbox(accountId),
        (found) => found.some((row) => row.replaces_txid === txid && row.status === 'broadcast'),
      );
      expect(rows.filter((row) => row.replaces_txid === txid)).toHaveLength(1);
    });

    test(`${kindName(kind)} wallet: offline, Speed up is not offered and an open review cannot be confirmed`, async ({
      page,
      context,
    }) => {
      test.setTimeout(480_000);
      const { accountId, txid } = await walletWithSlowPayment(page, kind, `E2E speed-up offline ${kind}`);
      const review = await openSpeedUpReview(page, reopenOutgoing);
      await context.setOffline(true);
      await expect(review.getByText(TEXT.offline)).toBeVisible({ timeout: 10_000 });
      await expect(review.getByRole('button', { name: TEXT.speedUp, exact: true })).toBeDisabled();
      await review.getByRole('button', { name: TEXT.keep }).click();
      await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toHaveCount(0);
      await context.setOffline(false);
      await expect(page.getByRole('button', { name: TEXT.speedUp, exact: true })).toBeVisible({ timeout: 60_000 });
      expect((await outbox(accountId)).map((row) => row.txid)).toEqual([txid]);
    });
  }
});
