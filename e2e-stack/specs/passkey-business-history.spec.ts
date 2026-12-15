/**
 * The merged business history of the passkey wallet against the real wallet-api (switch walletBusinessHistory of the
 * run's set): the real frontend, wallet-api with its own Postgres and its sync service, and the Bitcoin regtest chain
 * of the harness (fixtures/passkey-wallet.ts, fixtures/regtest.ts, fixtures/wallet-api.ts). The visitor opens /wallet,
 * sees the history wallet-api answers (GET /v1/wallet/history), opens an entry
 * (GET /v1/wallet/history/:id), downloads its PDF receipt (GET /v1/wallet/history/:id/receipt) and both CoinTracking
 * exports (GET /v1/wallet/history/export/cointracking, scope all and withoutDfxExport).
 *
 * Owns no route: /wallet and /wallet/tx/:txid are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: nothing in wallet-api. The starting state is a payment from the funding wallet of the regtest
 * chain to the address the wallet shows, and the block the test mines. Case 1: the DFX account is not linked, so
 * wallet-api answers the wallet's own chain transactions only; the screen shows no hint about the link. The linked
 * case: the visitor opens a buy, whose existing DFX login (with the wallet key) also asks the DFX API for the read-only
 * history credential and hands it to wallet-api (PUT /v1/wallet/dfx-link), once and without a screen of its own; back
 * on the desk the screen shows no hint about the link either.
 *
 * Pending (test.fixme in each test), switched on in the pull request that brings what it waits for into this
 * repository; until then a test marked so is no run of its function:
 * - every test: the harness's wallet-api (its branch head, or the wallet_api override of full-stack-e2e.yml) with the
 *   merged history (DFXswiss/wallet-api#96), also for a wallet without a registered descriptor, and its feature
 *   dfxHistory on in the wallet-api the loc app uses;
 * - the linked case also: the history grant routes of the DFX API in the harness's API image (POST /v1/historyGrant,
 *   GET /v1/historyGrant/transactions, DELETE /v1/historyGrant/:id) and the credential key pair of wallet-api and its sync service in compose.yml
 *   (WALLET_DFX_CREDENTIAL_PUBLIC_KEY, SYNC_DFX_CREDENTIAL_KEY);
 * - the receipt and the exports also: the business receipts of DFXswiss/wallet-api#97 (switch businessReceipts).
 *
 * Not covered here, and no case is written for it yet: the entries of the fiat balance of the linked DFX account
 * (DFXswiss/wallet-api#120: a bank payout, ids f-<hash>, the balance movements of an entry, what came back of a failed
 * or returned one). Such a case needs, beyond the linked case, wallet-api's feature fiatBalances on in the wallet-api
 * the case runs against and a DFX account with fiat balance movements in the harness's API (a deposit credited and a payout),
 * which the harness cannot produce today. Until then only the unit tests of passkey-business.test.ts and
 * passkey-business-detail.test.tsx and the visual states of e2e/passkey-wallet-states.spec.ts (the payout row of
 * business-history, business-detail-payout-returned) check these screens, against fixtures; none of them is a real
 * test.
 */

import { readFile } from 'fs/promises';
import type { Download, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import { historyForm, historyRowUrl } from './fixtures/history-form';
import {
  expectWalletApiSideOff,
  expectWalletFeatureDisabled,
  recordRequests,
  WALLET_API_FEATURES_OF,
} from './fixtures/switch-off';
import {
  backToDesk,
  installPrfAuthenticator,
  openReceiveAddress,
  openSettingsGroup,
  openWallet,
  registerWallet,
  reloadUntilShown,
} from './fixtures/passkey-wallet';
import { blockCount, mineBlocks, payTo } from './fixtures/regtest';
import {
  setPriceMockMode,
  setWalletApiReachable,
  waitForChainTip,
  waitForSyncJobSuccess,
  walletApiFeatures,
} from './fixtures/wallet-api';

// The removed hints about the link of the DFX account above the history (none in any link state).
const LINK_HINT = /DFX account is (not )?linked|link to your DFX account/i;
const COINTRACKING_HEADER =
  'type,buyAmount,buyAsset,sellAmount,sellAsset,fee,feeAsset,exchange,tradeGroup,comment,date,txid,buyValueInEur,sellValueInEur';
const WAITS_FOR_HISTORY =
  'Waits for the harness wallet-api with the merged history (DFXswiss/wallet-api#96) and its feature dfxHistory on for the loc app';
const WAITS_FOR_LINK = `${WAITS_FOR_HISTORY}, the historyGrant routes of the DFX API in the harness and the credential key pair in compose.yml`;
const WAITS_FOR_RECEIPTS = `${WAITS_FOR_HISTORY}, and for its business receipts (DFXswiss/wallet-api#97)`;

/**
 * A new wallet that received 100 000 sats in a mined block, on the desk with the payment in the merged history, and
 * the payment's txid and history row.
 */
async function walletWithPayment(page: Page, name: string): Promise<{ txid: string; received: Locator }> {
  await installPrfAuthenticator(page);
  await openWallet(page);
  await registerWallet(page, name);
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');

  const txid = await payTo(address, 100_000);
  await mineBlocks(1);
  await waitForChainTip(await blockCount());

  // The history wallet-api merged: without a linked DFX account only the chain transaction of the wallet, and no hint
  // about the link. The merged row is titled «Received»; the Bitcoin history of the wallet would say «Received
  // Bitcoin».
  const history = page.getByRole('region', { name: 'History' });
  const received = history.getByRole('button').filter({ hasText: 'Received' }).filter({ hasText: '+0.001' });
  await reloadUntilShown(page, received.filter({ hasNotText: /Pending|Processing/ }), 180_000);
  await expect(page.getByText(LINK_HINT)).toHaveCount(0);
  await expect(history.getByText('Received Bitcoin')).toHaveCount(0);
  return { txid, received };
}

/**
 * The switch walletBusinessHistory in the set of the run (fixtures/feature-switches.ts). While it is off the merged
 * history is unreachable: a paid wallet shows its Bitcoin history («Received Bitcoin», its row opens the Bitcoin page),
 * no link notice and no export button, the page asks wallet-api for no merged history, entry, receipt, export or DFX link,
 * and wallet-api refuses those routes where its own switches are off. Returns whether the case goes on with the
 * function (which waits for its pending parts, test.fixme).
 */
async function businessHistoryOn(page: Page): Promise<boolean> {
  // The merged history needs the app switch and the loc app's wallet-api feature dfxHistory, read at runtime.
  const app = followSwitch('walletBusinessHistory');
  const api = followWalletApiFeature(await walletApiFeatures(), 'dfxHistory');
  if (app && api) return true;
  const requests = recordRequests(page, ['/v1/wallet/history', '/v1/wallet/dfx-link']);
  await installPrfAuthenticator(page);
  await openWallet(page);
  await registerWallet(page, 'E2E Bitcoin history wallet');
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  const txid = await payTo(address, 100_000);
  await mineBlocks(1);
  await waitForChainTip(await blockCount());
  const history = page.getByRole('region', { name: 'History' });
  const received = history.getByRole('button').filter({ hasText: 'Received Bitcoin' }).filter({ hasText: '+0.001' });
  await reloadUntilShown(page, received.filter({ hasNotText: /Pending|Processing|Unconfirmed/ }), 180_000);
  await expect(page.getByText(LINK_HINT)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Export for CoinTracking (CSV)', exact: true })).toHaveCount(0);
  await received.click();
  await expect(page).toHaveURL(historyRowUrl(await historyForm(), txid)); // fixtures/history-form.ts
  await expect(page.getByRole('heading', { level: 1, name: 'Received Bitcoin' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(txid, { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Chain transactions' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download receipt (PDF)', exact: true })).toHaveCount(0);
  // With the app switch on the page asks for the merged history and wallet-api refuses it; with it off it asks nothing.
  if (!app) expect(requests, 'requests for the merged history').toEqual([]);
  await expectWalletApiSideOff('walletBusinessHistory', 'loc');
  return false;
}

/**
 * wallet-api's feature businessReceipts (DFXswiss/wallet-api#97) in the loc app's wallet-api, read at runtime apart
 * from dfxHistory: the receipt and the CoinTracking exports need it. While it is off wallet-api refuses its route (403
 * WalletFeatureDisabled) and the case ends there. Returns whether the case goes on.
 */
async function businessReceiptsOn(): Promise<boolean> {
  if (followWalletApiFeature(await walletApiFeatures(), 'businessReceipts')) return true;
  await expectWalletFeatureDisabled(WALLET_API_FEATURES_OF.walletBusinessHistory.businessReceipts, 'loc');
  return false;
}

/** Opens the history entry of the payment and waits for its page. */
async function openEntry(page: Page, received: Locator, txid: string): Promise<void> {
  await received.click();
  await expect(page).toHaveURL(historyRowUrl(await historyForm(), txid)); // fixtures/history-form.ts
  await expect(page.getByRole('heading', { level: 1, name: 'Received' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('region', { name: 'Chain transactions' }).getByText(txid, { exact: true })).toBeVisible();
}

/** Clicks `name` and returns the file the browser downloaded, with its content. */
async function download(page: Page, name: string): Promise<{ file: Download; content: Buffer }> {
  const started = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('button', { name, exact: true }).click();
  const file = await started;
  expect(await file.failure()).toBeNull();
  return { file, content: await readFile((await file.path()) as string) };
}

test.describe('Passkey wallet: merged history with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setPriceMockMode('ok');
  });

  test('a payment shows in the merged history without a linked DFX account and opens its entry page', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    if (!(await businessHistoryOn(page))) return;
    test.fixme(true, WAITS_FOR_HISTORY);
    const { txid, received } = await walletWithPayment(page, 'E2E business history wallet');

    await openEntry(page, received, txid);
    await expect(page.getByText('Completed', { exact: true })).toBeVisible();
    await expect(page.getByText('+0.001 BTC', { exact: true }).first()).toBeVisible();
    // The payment is on the regtest chain (networkId BitcoinRegtest), which no public explorer knows: no link.
    await expect(page.getByRole('link', { name: 'View in block explorer' })).toHaveCount(0);

    // Back on the desk, the history still holds the entry.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(received).toBeVisible({ timeout: 30_000 });
  });

  test('the DFX login of a buy links the DFX account once, without a hint about the link', async ({ page }) => {
    test.setTimeout(360_000);
    if (!(await businessHistoryOn(page))) return;
    test.fixme(true, WAITS_FOR_LINK);
    const { received } = await walletWithPayment(page, 'E2E business link wallet');

    // The history offers no button of its own: the grant belongs to the DFX login.
    await expect(page.getByRole('button', { name: /\b(link|connect|grant|allow)\b/i })).toHaveCount(0);
    const granted = page.waitForResponse(
      (response) => response.request().method() === 'PUT' && response.url().endsWith('/v1/wallet/dfx-link'),
      { timeout: 60_000 },
    );
    // The existing DFX login of a buy (signed with the wallet key on this device) also grants the history.
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await page.getByRole('button', { name: 'Bank purchase', exact: true }).click();
    await expect(page).toHaveURL(/\/buy/, { timeout: 60_000 });
    expect((await granted).ok()).toBe(true);

    await page.goBack();
    await backToDesk(page, 'Receive');
    // The wallet's own payment stays in the merged history, and no hint about the link shows in the linked state either.
    await reloadUntilShown(page, received, 60_000);
    await expect(page.getByText(LINK_HINT)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('the entry page downloads the PDF receipt wallet-api renders for the payment', async ({ page }) => {
    test.setTimeout(360_000);
    // Both followed in every position (no short circuit).
    const historyOn = await businessHistoryOn(page);
    const receiptsOn = await businessReceiptsOn();
    if (!historyOn || !receiptsOn) return;
    test.fixme(true, WAITS_FOR_RECEIPTS);
    const { txid, received } = await walletWithPayment(page, 'E2E business receipt wallet');
    // The receipt values the payment at a price wallet-api stored; the sync service stores one per run of this job.
    await waitForSyncJobSuccess('price-quotes');

    await openEntry(page, received, txid);
    const receipt = await download(page, 'Download receipt (PDF)');
    expect(receipt.file.suggestedFilename()).toMatch(/\.pdf$/);
    expect(receipt.content.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('both CoinTracking exports of the history hold the payment', async ({ page }) => {
    test.setTimeout(360_000);
    // Both followed in every position (no short circuit).
    const historyOn = await businessHistoryOn(page);
    const receiptsOn = await businessReceiptsOn();
    if (!historyOn || !receiptsOn) return;
    test.fixme(true, WAITS_FOR_RECEIPTS);
    const { txid } = await walletWithPayment(page, 'E2E business export wallet');
    // The exports are in the wallet settings, not on the home page.
    await expect(page.getByRole('button', { name: /\(CSV\)$/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await openSettingsGroup(page, 'Export');

    // The payment is a deposit of the wallet, which the export of the DFX account never holds, so both carry it.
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
