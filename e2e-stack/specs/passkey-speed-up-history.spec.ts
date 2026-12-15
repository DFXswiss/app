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
 * entry with one receipt and one `Withdrawal` row in each export under the txid of the version in the block: wallet-api
 * books a `send` as the change of the balance, so its `sellAmount` is the amount plus the fee really paid and its `fee`
 * that fee (DFXswiss/wallet-api src/business-receipts/cointracking-export.ts, `outflow()`). A child is one `Other Fee`
 * row whose `sellAmount` is its fee, without a fee column (a transfer to the wallet itself that costs its fee), next to
 * the `Deposit` of the incoming amount, also without a fee (the sender paid it). Amounts are compared in satoshis. The
 * receipt values an entry at a price wallet-api stored (`price-quotes`). The same holds for a payment sped up twice in
 * a row (only the second version) and for a speed-up that added a further input (its fee includes that input's part).
 */

import { readFile } from 'fs/promises';
import type { Download, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import { ensureConfirmedCoins, keepOutOfBlocks, payAtRate, spentOutpoints } from './fixtures/mempool';
import { expectDesk, openSettingsGroup, reloadUntilShown } from './fixtures/passkey-wallet';
import { mineBlocks, payTo, receiverAddress } from './fixtures/regtest';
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
  paceForPrepares,
  paymentRow,
  receiveAddress,
  reopenIncoming,
  reopenOutgoing,
  sendAtRate,
  speedUpAt,
  totalBalance,
  waitForStored,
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

/**
 * The rows of both CoinTracking exports (from the wallet settings, whose group Export opens collapsed, as
 * passkey-business-history.spec.ts opens it), each split into its columns; the settings are closed again afterwards.
 */
async function exportRows(page: Page): Promise<string[][][]> {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await openSettingsGroup(page, 'Export');
  const files: string[][][] = [];
  for (const name of EXPORTS) {
    const exported = await download(page, name);
    expect(exported.file.suggestedFilename()).toMatch(/\.csv$/);
    const [header, ...rows] = exported.content.toString('utf8').split('\r\n');
    expect(header).toBe(COINTRACKING_HEADER);
    files.push(rows.filter((line) => line !== '').map((line) => line.split(',')));
  }
  await expect(page.getByRole('alert')).toHaveCount(0);
  // Escape closes the sheet (passkey-settings-sheet.tsx: the X, Escape or a click beside it).
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
  return files;
}

/** Opens the entry page of `row`, checks its chain transactions and downloads its PDF receipt. */
async function receiptOf(page: Page, row: Locator, shown: string, hidden: string | string[] = []): Promise<void> {
  await row.click();
  const chain = page.getByRole('region', { name: 'Chain transactions' });
  await expect(chain.getByText(shown, { exact: true })).toBeVisible({ timeout: 30_000 });
  for (const txid of typeof hidden === 'string' ? [hidden] : hidden) {
    await expect(chain.getByText(txid, { exact: true })).toHaveCount(0);
  }
  const receipt = await download(page, 'Download receipt (PDF)');
  expect(receipt.file.suggestedFilename()).toMatch(/\.pdf$/);
  expect(receipt.content.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectDesk(page);
}

/** A BTC amount of an export (a plain decimal of at most eight fraction digits) in satoshis, without floating point. */
function sats(amount: string): number {
  const match = /^(\d+)(?:\.(\d{1,8}))?$/.exec(amount);
  if (!match) throw new Error(`Not a BTC amount of the export: «${amount}»`);
  return Number(match[1]) * 100_000_000 + Number((match[2] ?? '').padEnd(8, '0'));
}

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

/**
 * After the faster version `paid` of a payment of `amount` sats is in a block: the desk shows one sent payment (no
 * transfer to the wallet itself, no outbox row) and the balance `balance`; its entry names only `paid` among the
 * versions `versions`, its receipt downloads, and each export holds one Withdrawal under `paid` whose `sellAmount` is
 * the amount plus the fee really paid and whose `fee` is that fee, and no row of another version.
 */
async function expectOneSentPayment(
  page: Page,
  accountId: string,
  paid: { txid: string; fee: string },
  versions: string[],
  amount: number,
  balance: number,
): Promise<void> {
  await waitForSyncJobSuccess('price-quotes', 200_000, ENV);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectDesk(page);
  await waitForAccountSynced(accountId, 90_000, ENV);
  await reloadUntilShown(page, settledRows(page, SENT).first(), 180_000);
  await expect(settledRows(page, SENT)).toHaveCount(1);
  await expect(settledRows(page, SELF)).toHaveCount(0);
  await expect(paymentRow(page)).toHaveCount(0);
  const others = versions.filter((txid) => txid !== paid.txid);
  await receiptOf(page, settledRows(page, SENT).first(), paid.txid, others);
  for (const rows of await exportRows(page)) {
    for (const txid of others) expect(rows.filter((columns) => columns.includes(txid))).toHaveLength(0);
    const payment = rows.filter((columns) => columns[11] === paid.txid);
    expect(payment).toHaveLength(1);
    const [type, buyAmount, , sellAmount, sellAsset, fee, feeAsset] = payment[0];
    expect(type).toBe('Withdrawal');
    expect(buyAmount).toBe('');
    expect(sats(sellAmount)).toBe(amount + Number(paid.fee));
    expect(sellAsset).toBe('BTC');
    expect(sats(fee)).toBe(Number(paid.fee));
    expect(feeAsset).toBe('BTC');
  }
  await reloadUntilShown(page, totalBalance(page, balance), 120_000);
}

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

      // While it waits, the history shows the payment once, as Speeding up…, and no second row of its faster version:
      // every row of the history but the funding payment is counted, whatever its status text («Pending» included).
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expectDesk(page);
      const rows = page.getByRole('region', { name: 'History' }).getByRole('button');
      await expect(async () => {
        await reloadUntilShown(page, paymentRow(page, 'Speeding up…').first());
        await expect(rows.filter({ hasNotText: RECEIVED })).toHaveCount(1, { timeout: 5_000 });
        await expect(rows.filter({ hasText: RECEIVED })).toHaveCount(1, { timeout: 5_000 });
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
      // No payment row of wallet-api's outbox is left in the history (there is no list of its own).
      await expect(paymentRow(page)).toHaveCount(0);
      // The settled row opens the entry of the merged history (DEV has dfxHistory on; only a pending entry is handed to
      // its Bitcoin page): one chain transaction, the faster one, never the replaced one, and its fee as the network
      // fee, as wallet-api's history names it (a decimal BTC amount without trailing zeros).
      await settledRows(page, SENT).first().click();
      const chain = page.getByRole('region', { name: 'Chain transactions' });
      await expect(chain.getByText(replacement.txid, { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(chain.getByText(txid, { exact: true })).toHaveCount(0);
      const feeText = `${(Number(replacement.fee) / 100_000_000).toFixed(8).replace(/0+$/, '').replace(/\.$/, '')} BTC`;
      await expect(
        page
          .locator('dl > div')
          .filter({ has: page.locator('dt', { hasText: 'Network fee' }) })
          .locator('dd'),
      ).toHaveText(feeText);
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
      // No payment row of wallet-api's outbox is left in the history (there is no list of its own).
      await expect(paymentRow(page)).toHaveCount(0);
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
      // The cancellation prepares, and once more for its confirmation (wallet-api's prepare window, fixtures/speed-up.ts).
      await paceForPrepares(page);
      await cancel.click();
      await page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Cancel payment' }).click();
      const cancellation = await outboxRow(
        accountId,
        'the cancellation to be broadcast',
        // wallet-api stores a cancellation without a kind (`replacement_kind` null; it reads it as 'cancel').
        (row) => row.replaces_txid === txid && row.replacement_kind !== 'speedUp' && row.status === 'broadcast',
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
      // No payment row of wallet-api's outbox is left in the history (there is no list of its own).
      await expect(paymentRow(page)).toHaveCount(0);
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

      // Each export: one Withdrawal under the txid of the faster transaction. It sold what left the balance, the amount
      // plus the fee really paid (wallet-api's `outflow()`); the fee column names that fee.
      for (const rows of await exportRows(page)) {
        expect(rows.filter((columns) => columns.includes(txid))).toHaveLength(0);
        const payment = rows.filter((columns) => columns[11] === replacement.txid);
        expect(payment).toHaveLength(1);
        const [type, buyAmount, , sellAmount, sellAsset, fee, feeAsset] = payment[0];
        expect(type).toBe('Withdrawal');
        expect(buyAmount).toBe('');
        expect(sats(sellAmount)).toBe(50_000 + Number(replacement.fee));
        expect(sellAsset).toBe('BTC');
        expect(sats(fee)).toBe(Number(replacement.fee));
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

      // Each export: the Deposit of the incoming amount (the sender paid its fee, so none is named), and the child as
      // one Other Fee that sold its fee and names no fee column of its own.
      for (const rows of await exportRows(page)) {
        const deposit = rows.filter((columns) => columns[11] === parent);
        expect(deposit).toHaveLength(1);
        const [depositType, depositAmount, depositAsset, depositSold, , depositFee] = deposit[0];
        expect(depositType).toBe('Deposit');
        expect(sats(depositAmount)).toBe(200_000);
        expect(depositAsset).toBe('BTC');
        expect(depositSold).toBe('');
        expect(depositFee).toBe('');
        const transfer = rows.filter((columns) => columns[11] === child.txid);
        expect(transfer).toHaveLength(1);
        const [type, buyAmount, , sellAmount, sellAsset, fee] = transfer[0];
        expect(type).toBe('Other Fee');
        expect(buyAmount).toBe('');
        expect(sats(sellAmount)).toBe(Number(child.fee));
        expect(sellAsset).toBe('BTC');
        expect(fee).toBe('');
      }
      await expect(page.getByRole('alert')).toHaveCount(0);
    });

    test(`${kindName(kind)} wallet: sped up twice in a row, the history, the receipt and both exports hold the second version once`, async ({
      page,
    }) => {
      test.setTimeout(600_000);
      await ensureConfirmedCoins(2, 1_000_000);
      const accountId = await createWallet(page, kind, `E2E speed-up twice history ${kind}`);
      await fundConfirmed(page, accountId, [200_000]);
      const { txid } = await sendAtRate(page, accountId, await receiverAddress(), { btc: '0.0005', rate: 1 });
      await openOutgoing(page);
      const first = await speedUpAt(page, accountId, txid, 5);
      const second = await speedUpAt(page, accountId, txid, 10);
      await mineBlocks(1);
      await outboxRow(
        accountId,
        'the second speed-up to be confirmed',
        (row) => row.txid === second.txid && row.status === 'confirmed',
      );
      await expectOneSentPayment(
        page,
        accountId,
        second,
        [txid, first.txid, second.txid],
        50_000,
        150_000 - Number(second.fee),
      );
    });

    test(`${kindName(kind)} wallet: sped up with a further input, the history, the receipt and both exports hold it once`, async ({
      page,
    }) => {
      test.setTimeout(600_000);
      await ensureConfirmedCoins(2, 1_000_000);
      const accountId = await createWallet(page, kind, `E2E speed-up inputs history ${kind}`);
      const address = await fundConfirmed(page, accountId, [30_000]);
      // 25 000 of 30 000 at 1 sat/vB: the change cannot pay 60 sat/vB, so the speed-up adds the coin that arrives. The send
      // review's first prepare at the suggested fast rate (in the harness up to the node's 20 sat/vB) fits in 5 000 sats.
      const { txid } = await sendAtRate(page, accountId, await receiverAddress(), { btc: '0.00025', rate: 1 });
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
      const original = await spentOutpoints(txid);
      await openOutgoing(page);
      const replacement = await speedUpAt(page, accountId, txid, 60);
      expect((await spentOutpoints(replacement.txid)).length).toBe(original.length + 1);
      await mineBlocks(1);
      await outboxRow(
        accountId,
        'the speed-up to be confirmed',
        (row) => row.txid === replacement.txid && row.status === 'confirmed',
      );
      await expectOneSentPayment(
        page,
        accountId,
        replacement,
        [txid, replacement.txid],
        25_000,
        130_000 - 25_000 - Number(replacement.fee),
      );
    });
  }
});
