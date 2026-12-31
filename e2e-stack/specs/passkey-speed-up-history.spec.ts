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
 * The receipt and both CoinTracking exports, from the harness's wallet-api of DEV's profile (`wallet-api-locdev`,
 * ENVIRONMENT loc with WALLET_LOC_PROFILE dev, behind the isolated loc build; fixtures/speed-up.ts), where `dfxHistory`, `businessReceipts` and `chainReceipts` are on; DFXswiss/wallet-api src/config/environments/dev.ts):
 * its merged history holds the wallet's own chain transactions without any DFX transaction. Each receipt is read
 * (fixtures/pdf-text.ts, as passkey-business-history.spec.ts reads one): its kind, its txid, the amount, the network fee
 * the wallet paid and the net change of the wallet. A sped-up payment is one entry with one receipt, which names the
 * txid of the version in the block, the amount sent and the fee really paid and none of the replaced txids, and one
 * `Withdrawal` row in each export under that txid: wallet-api
 * books a `send` as the change of the balance, so its `sellAmount` is the amount plus the fee really paid and its `fee`
 * that fee (DFXswiss/wallet-api src/business-receipts/cointracking-export.ts, `outflow()`). A child is one `Other Fee`
 * row whose `sellAmount` is its fee, without a fee column (a transfer to the wallet itself that costs its fee), next to
 * the `Deposit` of the incoming amount, also without a fee (the sender paid it); its receipt is a transfer between own
 * addresses of the incoming amount less its fee, with that fee as network fee and net change, and the incoming
 * payment's receipt names the amount received and no fee. Amounts are compared in satoshis. The same holds for a payment sped up twice in
 * a row (only the second version) and for a speed-up that added a further input (its fee includes that input's part).
 */

import { readFile } from 'fs/promises';
import type { Download, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import { ensureConfirmedCoins, keepOutOfBlocks, payAtRate, spentOutpoints } from './fixtures/mempool';
import { pdfText, pdfTexts } from './fixtures/pdf-text';
import { fundedCoinRow } from './fixtures/passkey-send-flow';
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
  speedUpFeatureOn,
  SWITCH_OFF_HERE,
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

/**
 * What the chain receipt of one transaction must say (wallet-api src/bitcoin/receipt/chain-receipt.ts, its English
 * texts in src/receipts/receipt-texts.ts): the kind of transaction, its txid and none of the `hidden` ones, the amount
 * that left or reached the wallet (`Sent to` a recipient, `Received`, or `Transferred between own addresses`), the
 * network fee the wallet paid (none for an incoming payment, whose sender paid it), and the net change of the wallet.
 */
type ReceiptExpectation = {
  txid: string;
  hidden?: string[];
  kind: 'outgoing' | 'incoming' | 'self';
  amount: number;
  fee?: number;
};

const RECEIPT_TYPES = {
  outgoing: 'Outgoing payment',
  incoming: 'Incoming payment',
  self: 'Transfer between own addresses',
} as const;
const RECEIPT_AMOUNT_LINES = { outgoing: 'Sent to', incoming: 'Received', self: 'Transferred between own addresses' };

/** An amount as the receipt prints it: all eight decimals and the symbol (wallet-api's `formatAmount`, English). */
function receiptBtc(sats: number): string {
  return `${Math.floor(sats / 100_000_000)}.${String(sats % 100_000_000).padStart(8, '0')} BTC`;
}

/**
 * The amounts the receipt draws on the line `label` of its amounts table: wallet-api draws each line's label and right
 * after it its signed amount (`amountRow` of src/receipts/receipt-pdf.ts: `-` for a debit, `+` for a credit, none for
 * a neutral line), so each value is read from its own line, never from another line that happens to show it.
 */
function lineAmounts(texts: string[], label: string): string[] {
  return texts.flatMap((text, index) =>
    text === label && /^[-+]?\d+\.\d{8} BTC$/.test(texts[index + 1] ?? '') ? [texts[index + 1]] : [],
  );
}

/**
 * Opens the entry page of `row`, checks its chain transactions, downloads its PDF receipt and reads it
 * (fixtures/pdf-text.ts, as passkey-business-history.spec.ts reads a receipt).
 */
async function receiptOf(page: Page, row: Locator, expected: ReceiptExpectation): Promise<void> {
  const hidden = expected.hidden ?? [];
  await row.click();
  const chain = page.getByRole('region', { name: 'Chain transactions' });
  await expect(chain.getByText(expected.txid, { exact: true })).toBeVisible({ timeout: 30_000 });
  for (const txid of hidden) {
    await expect(chain.getByText(txid, { exact: true })).toHaveCount(0);
  }
  const receipt = await download(page, 'Download receipt (PDF)');
  expect(receipt.file.suggestedFilename()).toMatch(/\.pdf$/);
  expect(receipt.content.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  const texts = pdfTexts(receipt.content);
  const text = pdfText(receipt.content);
  expect(text).toContain('Transaction receipt');
  expect(text).toContain(RECEIPT_TYPES[expected.kind]);
  // The txid may be drawn in pieces when it is wrapped; joined, the receipt names it, and none of the hidden ones.
  const joined = texts.join('');
  expect(joined).toContain(expected.txid);
  for (const txid of hidden) expect(joined).not.toContain(txid);
  // Each value on its own line, with the sign of its direction: what left the wallet to a recipient or reached it is the
  // only line of its label; a transfer to itself moves its amount between own addresses (no sign).
  const amountSign = { outgoing: '-', incoming: '+', self: '' }[expected.kind];
  expect(lineAmounts(texts, RECEIPT_AMOUNT_LINES[expected.kind])).toEqual([
    `${amountSign}${receiptBtc(expected.amount)}`,
  ]);
  if (expected.fee === undefined) {
    expect(text).not.toContain('Network fee');
  } else {
    expect(lineAmounts(texts, 'Network fee')).toEqual([`-${receiptBtc(expected.fee)}`]);
  }
  // The net change of the wallet: what left it (amount and fee), only the fee of a transfer to itself, or what it got.
  const net =
    expected.kind === 'outgoing'
      ? `-${receiptBtc(expected.amount + (expected.fee ?? 0))}`
      : expected.kind === 'self'
        ? `-${receiptBtc(expected.fee ?? 0)}`
        : `+${receiptBtc(expected.amount)}`;
  expect(lineAmounts(texts, 'Net change of the wallet')).toEqual([net]);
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

/**
 * The rows of the desk's history whose text matches `title` and that show neither «Unconfirmed» nor «Pending». Which
 * titles count is the caller's pattern: `SENT` leaves out «Sent to yourself», `SELF` matches only it.
 */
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
 * transfer to the wallet itself, no outbox row) and the balance `balance`; its entry and its receipt name only `paid`
 * among the versions `versions`, the receipt with the amount and the fee really paid, and each export holds one
 * Withdrawal under `paid` whose `sellAmount` is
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
  await receiptOf(page, settledRows(page, SENT).first(), {
    txid: paid.txid,
    hidden: others,
    kind: 'outgoing',
    amount,
    fee: Number(paid.fee),
  });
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
  // The balance on the coin's row, in sats and in CHF (fundedCoinRow: the total of DEV's profile counts the Spark
  // wallet, not the regtest coin, since DFXswiss/wallet-api#218).
  await reloadUntilShown(page, fundedCoinRow(page, balance), 120_000);
}

test.describe('Passkey wallet: the history after a speed-up', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    // The position of wallet-api's switch is read, never pinned (REVIEW.md, "A test that pins the shipped value of a real
    // switch is a defect"): these cases need the position on; the position off is tested where it is off
    // (passkey-speed-up-switch.spec.ts).
    test.skip(!(await speedUpFeatureOn()), SWITCH_OFF_HERE);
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
      // The line that folds the history of the glass design is no row.
      const rows = page
        .getByRole('region', { name: 'History' })
        .getByRole('button')
        .filter({ hasNotText: /^History$/ });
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
      // The settled row opens the entry of the merged history (DEV's profile has dfxHistory on; only a pending entry is handed to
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
      await reloadUntilShown(page, fundedCoinRow(page, 200_000 - 50_000 - Number(replacement.fee)), 120_000);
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
      const child = await outboxRow(
        accountId,
        'the child to be broadcast',
        (row) => row.parent_txid === parent && row.status === 'broadcast',
      );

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
      await reloadUntilShown(page, fundedCoinRow(page, 200_000 - Number(child.fee)), 120_000);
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
      await outboxRow(
        accountId,
        'the speed-up to be broadcast',
        (row) => row.replaces_txid === txid && row.replacement_kind === 'speedUp' && row.status === 'broadcast',
      );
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
      await reloadUntilShown(page, fundedCoinRow(page, 200_000 - Number(cancellation.fee)), 180_000);
      // The history: the funding payment and the cancellation, a transfer to the wallet itself, each exactly once; no
      // payment to the recipient, neither the payment nor its faster version.
      await reloadUntilShown(page, settledRows(page, SELF).first(), 120_000);
      await expect(settledRows(page, SELF)).toHaveCount(1);
      await expect(settledRows(page, RECEIVED)).toHaveCount(1);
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
      await expect(settledRows(page, SELF)).toHaveCount(0);
      await expect(settledRows(page, RECEIVED)).toHaveCount(1);

      // One entry with one receipt: the version in the block, never the replaced one, with the amount sent and the fee
      // really paid.
      await receiptOf(page, settledRows(page, SENT).first(), {
        txid: replacement.txid,
        hidden: [txid],
        kind: 'outgoing',
        amount: 50_000,
        fee: Number(replacement.fee),
      });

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
      const child = await outboxRow(
        accountId,
        'the child to be broadcast',
        (row) => row.parent_txid === parent && row.status === 'broadcast',
      );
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
      await expect(settledRows(page, SELF)).toHaveCount(1);
      await expect(settledRows(page, RECEIVED)).toHaveCount(1);
      await expect(settledRows(page, SENT)).toHaveCount(0);

      // The child's own entry and receipt: a transfer to the wallet itself of the incoming amount less its fee, whose
      // fee the wallet paid (the net change); and the incoming payment's, the amount received without a fee.
      await receiptOf(page, settledRows(page, SELF).first(), {
        txid: child.txid,
        kind: 'self',
        amount: Number(child.amount),
        fee: Number(child.fee),
      });
      expect(Number(child.amount) + Number(child.fee)).toBe(200_000);
      await receiptOf(page, settledRows(page, RECEIVED).first(), {
        txid: parent,
        kind: 'incoming',
        amount: 200_000,
      });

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
