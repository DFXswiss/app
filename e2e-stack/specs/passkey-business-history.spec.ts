/**
 * The merged business history of the passkey wallet against the real wallet-api (switch walletBusinessHistory, on in
 * loc.json): the real frontend, wallet-api with its own Postgres and its sync service, and the Bitcoin regtest chain.
 * The visitor opens /wallet, sees the history wallet-api answers (GET /v1/wallet/history and /v1/wallet/dfx-link),
 * opens an entry (GET /v1/wallet/history/:id), downloads its PDF receipt (GET /v1/wallet/history/:id/receipt) and
 * both CoinTracking exports (GET /v1/wallet/history/export/cointracking, scope all and withoutDfxExport).
 *
 * Owns no route: /wallet and /wallet/tx/:txid are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the test plants: nothing in wallet-api. The starting state is a payment from the funding wallet of the regtest
 * chain to the address the wallet shows, and the block the test mines. The DFX account is not linked, so wallet-api
 * answers the wallet's own chain transactions only and the screen says so; a linked DFX account needs the read-only
 * history credential of the DFX API, whose delivery to wallet-api is not decided yet.
 *
 * Pending (test.fixme below), to be switched on in the pull request that brings the last of these into this
 * repository; until then this file is not a run of the function:
 * - the harness runs wallet-api with the merged history and its receipts (DFXswiss/wallet-api#96 and #97, their
 *   switches dfxHistory and businessReceipts on in wallet-api's loc environment), pinned in e2e-stack/wallet-api.ref;
 * - the app installs an @dfx.swiss/react whose useWalletApi offers the history calls (getDfxLink, getHistory,
 *   getHistoryEntry, getHistoryReceipt, getCoinTrackingExport); the pinned release has none, so the wallet shows its
 *   Bitcoin history instead.
 */

import { readFile } from 'fs/promises';
import type { Download, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  installPrfAuthenticator,
  openReceiveAddress,
  openWallet,
  backToDesk,
  registerWallet,
  reloadUntilShown,
} from './fixtures/passkey-wallet';
import { blockCount, mineBlocks, payTo } from './fixtures/regtest';
import {
  setPriceMockMode,
  setWalletApiReachable,
  waitForChainTip,
  waitForSyncJobSuccess,
} from './fixtures/wallet-api';

const NOT_LINKED = 'Your DFX account is not linked to this wallet. Only the transactions of this wallet are shown.';
const COINTRACKING_HEADER =
  'type,buyAmount,buyAsset,sellAmount,sellAsset,fee,feeAsset,exchange,tradeGroup,comment,date,txid,buyValueInEur,sellValueInEur';

/** Clicks `name` and returns the file the browser downloaded, with its content. */
async function download(page: Page, name: string): Promise<{ file: Download; content: Buffer }> {
  const started = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('button', { name, exact: true }).click();
  const file = await started;
  expect(await file.failure()).toBeNull();
  return { file, content: await readFile((await file.path()) as string) };
}

test.describe('Passkey wallet: merged history with wallet-api', () => {
  test.fixme(
    true,
    'Needs wallet-api with the merged history and receipts in the harness and an @dfx.swiss/react with the history calls (see the file header).',
  );

  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setPriceMockMode('ok');
  });

  test('a payment shows in the history; its page gives the receipt, the history both CoinTracking exports', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E business history wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    const txid = await payTo(address, 100_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount());
    // The receipt values the payment at a price wallet-api stored; the sync service stores one per run of this job.
    await waitForSyncJobSuccess('price-quotes');

    // The history wallet-api merged: without a linked DFX account only the chain transaction of the wallet, and the
    // screen says why.
    const history = page.getByRole('region', { name: 'History' });
    const received = history.getByRole('button').filter({ hasText: 'Received' }).filter({ hasText: '+0.001' });
    await reloadUntilShown(page, received.filter({ hasNotText: /Pending|Processing/ }), 180_000);
    await expect(page.getByText(NOT_LINKED, { exact: true })).toBeVisible();
    await expect(history.getByText('Received Bitcoin')).toHaveCount(0);

    // The entry's own page, opened from the history, with the chain transaction the payment made.
    await received.click();
    await expect(page).toHaveURL(/\/wallet\/tx\/c-/);
    await expect(page.getByRole('heading', { level: 1, name: 'Received' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Completed', { exact: true })).toBeVisible();
    const chain = page.getByRole('region', { name: 'Chain transactions' });
    await expect(chain.getByText(txid, { exact: true })).toBeVisible();

    // The PDF receipt wallet-api renders for this entry, in the wallet's currency and the page language.
    const receipt = await download(page, 'Download receipt (PDF)');
    expect(receipt.file.suggestedFilename()).toMatch(/\.pdf$/);
    expect(receipt.content.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    await expect(page.getByRole('alert')).toHaveCount(0);

    // Both CoinTracking exports of the history: the payment is a deposit of the wallet, which the export of the DFX
    // account never holds, so both carry it.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.getByText(NOT_LINKED, { exact: true })).toBeVisible({ timeout: 30_000 });
    for (const name of ['Export for CoinTracking (CSV)', 'Export without the DFX account (CSV)']) {
      const exported = await download(page, name);
      expect(exported.file.suggestedFilename()).toMatch(/\.csv$/);
      const [header, ...rows] = exported.content.toString('utf8').split('\r\n');
      expect(header).toBe(COINTRACKING_HEADER);
      const row = rows.find((line) => line.includes(txid));
      expect(row, `a row of ${txid} in the export "${name}"`).toBeDefined();
      expect(row?.startsWith('Deposit,0.001,')).toBe(true);
      expect(row).toContain('DFX Wallet');
    }
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
});
