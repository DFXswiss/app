/**
 * What the desk shows after a speed-up, against the real wallet-api (wallet-api's switch
 * `bitcoinSpeedUp`, which the app follows, DFXswiss/wallet-api#172): a sped-up payment is one payment in the history, while it waits and after,
 * never a payment to the wallet itself, with the fee really paid; a child that paid for an incoming payment is one
 * transfer to the wallet itself that costs its fee, next to the incoming payment; a speed-up that was cancelled leaves
 * only the fee of the cancellation. The total balance (the portfolio's total while `walletPortfolio` is on) counts each
 * once. Each case runs for a PRF wallet and for a password wallet. Setup and texts: fixtures/speed-up.ts.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * The receipt and both CoinTracking exports, from the harness's wallet-api in DEV (`wallet-api-dev`, ENVIRONMENT dev,
 * where `dfxHistory`, `businessReceipts` and `chainReceipts` are on; DFXswiss/wallet-api src/config/environments/dev.ts):
 * its merged history holds the wallet's own chain transactions without any DFX transaction. A sped-up payment is one
 * entry with one receipt and one `Withdrawal` row in each export, with the fee really paid, under the txid of the
 * version in the block; a child is one `Other Fee` row (a transfer to the wallet itself that costs its fee) next to the
 * `Deposit` of the incoming payment. The receipt values an entry at a price wallet-api stored (`price-quotes`).
 */

import { readFile } from 'fs/promises';
import type { Download, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import { ensureConfirmedCoins, payAtRate } from './fixtures/mempool';
import { expectDesk, reloadUntilShown } from './fixtures/passkey-wallet';
import { mineBlocks, receiverAddress } from './fixtures/regtest';
import {
  applyReviewRate,
  confirmSpeedUp,
  createWallet,
  ENV,
  fundConfirmed,
  kindName,
  openIncoming,
  openOutgoing,
  openSpeedUpReview,
  outbox,
  outboxRow,
  paymentRow,
  receiveAddress,
  reopenIncoming,
  reopenOutgoing,
  sendAtRate,
  totalBalance,
  WALLET_KINDS,
} from './fixtures/speed-up';
import { setWalletApiReachable, waitForAccountSynced, waitForSyncJobSuccess } from './fixtures/wallet-api';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const COINTRACKING_HEADER =
  'type,buyAmount,buyAsset,sellAmount,sellAsset,fee,feeAsset,exchange,tradeGroup,comment,date,txid,buyValueInEur,sellValueInEur';
const EXPORTS = ['Export for CoinTracking (CSV)', 'Export without the DFX account (CSV)'];

/** Clicks `name` and returns the file the browser downloaded, with its content (as passkey-business-history.spec.ts). */
async function download(page: Page, name: string): Promise<{ file: Download; content: Buffer }> {
  const started = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('button', { name, exact: true }).click();
  const file = await started;
  expect(await file.failure()).toBeNull();
  return { file, content: await readFile((await file.path()) as string) };
}

/** The rows of both CoinTracking exports (from the wallet settings), each split into its columns. */
async function exportRows(page: Page): Promise<string[][][]> {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const files: string[][][] = [];
  for (const name of EXPORTS) {
    const exported = await download(page, name);
    expect(exported.file.suggestedFilename()).toMatch(/\.csv$/);
    const [header, ...rows] = exported.content.toString('utf8').split('\r\n');
    expect(header).toBe(COINTRACKING_HEADER);
    files.push(rows.filter((line) => line !== '').map((line) => line.split(',')));
  }
  return files;
}

/** Opens the entry page of `row`, checks its chain transactions and downloads its PDF receipt. */
async function receiptOf(page: Page, row: Locator, shown: string, hidden?: string): Promise<void> {
  await row.click();
  const chain = page.getByRole('region', { name: 'Chain transactions' });
  await expect(chain.getByText(shown, { exact: true })).toBeVisible({ timeout: 30_000 });
  if (hidden) await expect(chain.getByText(hidden, { exact: true })).toHaveCount(0);
  const receipt = await download(page, 'Download receipt (PDF)');
  expect(receipt.file.suggestedFilename()).toMatch(/\.pdf$/);
  expect(receipt.content.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectDesk(page);
}

const btc = (sats: number) => sats / 100_000_000;

/** The settled rows of the desk's history whose text matches `title` (and not «Sent to yourself» unless asked). */
function settledRows(page: Page, title: RegExp): Locator {
  return page
    .getByRole('region', { name: 'History' })
    .getByRole('button')
    .filter({ hasText: title })
    .filter({ hasNotText: /Unconfirmed|Pending/ });
}

const SENT = /Sent(?! to yourself)/;
const SELF = /Sent to yourself/;
const RECEIVED = /Received/;

test.describe('Passkey wallet: the history after a speed-up', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  for (const kind of WALLET_KINDS) {
    test(`${kindName(kind)} wallet: a sped-up payment is one payment with the fee really paid`, async ({ page }) => {
      test.setTimeout(480_000);
      await ensureConfirmedCoins(2, 1_000_000);
      const accountId = await createWallet(page, kind, `E2E speed-up history ${kind}`);
      await fundConfirmed(page, accountId, [200_000]);
      const { txid } = await sendAtRate(page, accountId, await receiverAddress(), { btc: '0.0005', rate: 1 });
      await openOutgoing(page);
      const review = await openSpeedUpReview(page, reopenOutgoing);
      await applyReviewRate(review, 5);
      await confirmSpeedUp(page, review);
      const replacement = await outboxRow(
        accountId,
        'the speed-up to be broadcast',
        (row) => row.replaces_txid === txid && row.status === 'broadcast',
      );

      // While it waits, the history shows the payment once, as Speeding up…, and no second row of its faster version.
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expectDesk(page);
      await expect(async () => {
        await reloadUntilShown(page, paymentRow(page, 'Speeding up…').first());
        await expect(paymentRow(page)).toHaveCount(1, { timeout: 5_000 });
      }).toPass({ timeout: 90_000 });

      await mineBlocks(1);
      await outboxRow(
        accountId,
        'the speed-up to be confirmed',
        (row) => row.txid === replacement.txid && row.status === 'confirmed',
      );
      await waitForAccountSynced(accountId, 90_000, ENV);
      await reloadUntilShown(page, settledRows(page, SENT).first(), 180_000);
      await expect(settledRows(page, SENT)).toHaveCount(1);
      await expect(settledRows(page, SELF)).toHaveCount(0);
      await expect(page.getByTestId('passkey-outgoing')).toHaveCount(0);
      // The row's page: one payment to the recipient with the fee of the faster transaction.
      await settledRows(page, SENT).first().click();
      await expect(page.getByTestId('passkey-tx-recipient')).toBeVisible({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expectDesk(page);
      await reloadUntilShown(page, totalBalance(page, 200_000 - 50_000 - Number(replacement.fee)), 120_000);
    });

    test(`${kindName(kind)} wallet: a child is one transfer to the wallet itself that costs its fee`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      await ensureConfirmedCoins(2, 1_000_000);
      const accountId = await createWallet(page, kind, `E2E child history ${kind}`);
      const address = await receiveAddress(page);
      const parent = await payAtRate(address, 200_000, { feeRate: 1 });
      await waitForAccountSynced(accountId, 90_000, ENV);
      await openIncoming(page);
      const review = await openSpeedUpReview(page, reopenIncoming);
      await applyReviewRate(review, 6);
      await confirmSpeedUp(page, review);
      const child = await outboxRow(accountId, 'the child to be broadcast', (row) => row.parent_txid === parent);

      await mineBlocks(1);
      await outboxRow(
        accountId,
        'the child to be confirmed',
        (row) => row.txid === child.txid && row.status === 'confirmed',
      );
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expectDesk(page);
      await waitForAccountSynced(accountId, 90_000, ENV);
      await reloadUntilShown(page, settledRows(page, SELF).first(), 180_000);
      await expect(settledRows(page, RECEIVED)).toHaveCount(1);
      await expect(settledRows(page, SELF)).toHaveCount(1);
      await expect(settledRows(page, SENT)).toHaveCount(0);
      await expect(page.getByTestId('passkey-outgoing')).toHaveCount(0);
      await reloadUntilShown(page, totalBalance(page, 200_000 - Number(child.fee)), 120_000);
    });

    test(`${kindName(kind)} wallet: a sped-up payment that was then cancelled costs only the cancellation's fee`, async ({
      page,
    }) => {
      test.setTimeout(600_000);
      await ensureConfirmedCoins(2, 1_000_000);
      const accountId = await createWallet(page, kind, `E2E speed-up cancel history ${kind}`);
      await fundConfirmed(page, accountId, [200_000]);
      const { txid } = await sendAtRate(page, accountId, await receiverAddress(), { btc: '0.0005', rate: 1 });
      await openOutgoing(page);
      const review = await openSpeedUpReview(page, reopenOutgoing);
      await applyReviewRate(review, 5);
      await confirmSpeedUp(page, review);
      await outboxRow(accountId, 'the speed-up to be broadcast', (row) => row.replaces_txid === txid);
      const cancel = page.getByRole('button', { name: 'Cancel payment' });
      await expect(async () => {
        try {
          await expect(cancel).toBeVisible({ timeout: 10_000 });
        } catch (error) {
          await reopenOutgoing(page);
          throw error;
        }
      }).toPass({ timeout: 120_000 });
      await cancel.click();
      await page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Cancel payment' }).click();
      const cancellation = await outboxRow(
        accountId,
        'the cancellation to be broadcast',
        (row) => row.replacement_kind === 'cancel' && row.status === 'broadcast',
      );
      await mineBlocks(1);
      await outboxRow(
        accountId,
        'the cancellation to be confirmed',
        (row) => row.txid === cancellation.txid && row.status === 'confirmed',
      );
      expect((await outbox(accountId)).find((row) => row.txid === txid)?.status).toBe('replaced');
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expectDesk(page);
      await waitForAccountSynced(accountId, 90_000, ENV);
      await reloadUntilShown(page, totalBalance(page, 200_000 - Number(cancellation.fee)), 180_000);
      await expect(settledRows(page, SENT)).toHaveCount(0);
      await expect(page.getByTestId('passkey-outgoing')).toHaveCount(0);
    });

    test(`${kindName(kind)} wallet: the receipt and both exports hold a sped-up payment once, with the fee paid`, async ({
      page,
    }) => {
      test.setTimeout(600_000);
      await ensureConfirmedCoins(2, 1_000_000);
      const accountId = await createWallet(page, kind, `E2E speed-up receipt ${kind}`);
      await fundConfirmed(page, accountId, [200_000]);
      const { txid } = await sendAtRate(page, accountId, await receiverAddress(), { btc: '0.0005', rate: 1 });
      await openOutgoing(page);
      const review = await openSpeedUpReview(page, reopenOutgoing);
      await applyReviewRate(review, 5);
      await confirmSpeedUp(page, review);
      const replacement = await outboxRow(
        accountId,
        'the speed-up to be broadcast',
        (row) => row.replaces_txid === txid && row.status === 'broadcast',
      );
      await mineBlocks(1);
      await outboxRow(
        accountId,
        'the speed-up to be confirmed',
        (row) => row.txid === replacement.txid && row.status === 'confirmed',
      );
      await waitForSyncJobSuccess('price-quotes', 200_000, ENV);
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expectDesk(page);
      await waitForAccountSynced(accountId, 90_000, ENV);
      await reloadUntilShown(page, settledRows(page, SENT).first(), 180_000);
      await expect(settledRows(page, SENT)).toHaveCount(1);

      // One entry with one receipt: the version in the block, never the replaced one.
      await receiptOf(page, settledRows(page, SENT).first(), replacement.txid, txid);

      // Each export: one Withdrawal of the amount with the fee of the faster transaction, under its txid.
      for (const rows of await exportRows(page)) {
        expect(rows.filter((columns) => columns.includes(txid))).toHaveLength(0);
        const payment = rows.filter((columns) => columns[11] === replacement.txid);
        expect(payment).toHaveLength(1);
        const [type, , , sellAmount, sellAsset, fee, feeAsset] = payment[0];
        expect(type).toBe('Withdrawal');
        expect(Number(sellAmount)).toBe(0.0005);
        expect(sellAsset).toBe('BTC');
        expect(Number(fee)).toBe(btc(Number(replacement.fee)));
        expect(feeAsset).toBe('BTC');
      }
      await expect(page.getByRole('alert')).toHaveCount(0);
    });

    test(`${kindName(kind)} wallet: the receipt and both exports hold a child as a transfer to itself costing its fee`, async ({
      page,
    }) => {
      test.setTimeout(600_000);
      await ensureConfirmedCoins(2, 1_000_000);
      const accountId = await createWallet(page, kind, `E2E child receipt ${kind}`);
      const address = await receiveAddress(page);
      const parent = await payAtRate(address, 200_000, { feeRate: 1 });
      await waitForAccountSynced(accountId, 90_000, ENV);
      await openIncoming(page);
      const review = await openSpeedUpReview(page, reopenIncoming);
      await applyReviewRate(review, 6);
      await confirmSpeedUp(page, review);
      const child = await outboxRow(accountId, 'the child to be broadcast', (row) => row.parent_txid === parent);
      await mineBlocks(1);
      await outboxRow(
        accountId,
        'the child to be confirmed',
        (row) => row.txid === child.txid && row.status === 'confirmed',
      );
      await waitForSyncJobSuccess('price-quotes', 200_000, ENV);
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expectDesk(page);
      await waitForAccountSynced(accountId, 90_000, ENV);
      await reloadUntilShown(page, settledRows(page, SELF).first(), 180_000);

      // The child's own entry and receipt, and the incoming payment's.
      await receiptOf(page, settledRows(page, SELF).first(), child.txid);
      await receiptOf(page, settledRows(page, RECEIVED).first(), parent);

      // Each export: the Deposit of the incoming amount, and the child as one Other Fee of its fee.
      for (const rows of await exportRows(page)) {
        const deposit = rows.filter((columns) => columns[11] === parent);
        expect(deposit).toHaveLength(1);
        expect(deposit[0][0]).toBe('Deposit');
        expect(Number(deposit[0][1])).toBe(0.002);
        const transfer = rows.filter((columns) => columns[11] === child.txid);
        expect(transfer).toHaveLength(1);
        const [type, buyAmount, , sellAmount, sellAsset] = transfer[0];
        expect(type).toBe('Other Fee');
        expect(buyAmount).toBe('');
        expect(Number(sellAmount)).toBe(btc(Number(child.fee)));
        expect(sellAsset).toBe('BTC');
      }
      await expect(page.getByRole('alert')).toHaveCount(0);
    });
  }
});
