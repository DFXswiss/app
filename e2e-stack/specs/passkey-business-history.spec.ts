/**
 * The merged business history of the passkey wallet against the real wallet-api (app switch walletBusinessHistory in
 * the switch set of the run, fixtures/feature-switches.ts): the real frontend, wallet-api with its own Postgres and its
 * sync service, the DFX API of the harness and the Bitcoin regtest chain (fixtures/business-history.ts, fixtures/passkey-wallet.ts, fixtures/regtest.ts,
 * fixtures/wallet-api.ts). The visitor opens /wallet, sees the history wallet-api answers (GET /v1/wallet/history),
 * opens an entry (GET /v1/wallet/history/:id), downloads its PDF receipt (GET /v1/wallet/history/:id/receipt) and both
 * CoinTracking exports (GET /v1/wallet/history/export/cointracking, scope all and withoutDfxExport). The DFX login of a
 * buy links the DFX account (GET /v1/wallet/dfx-link, POST /v1/historyGrant of the DFX API, PUT /v1/wallet/dfx-link).
 *
 * The cases run on the isolated loc build of DEV's profile on http://localhost:3005 against wallet-api-locdev, which
 * holds the link key pair of the run (compose.yml, scripts/up.sh), in both switch sets: the build is built with the
 * switch set of the run like every build of the harness, and no other wallet-api of the harness holds a link key, so the
 * switch set prd runs these cases on DEV's profile too (not on STG's of featureLocPair()). They depend on the wallet-api features dfxHistory, businessReceipts,
 * chainReceipts and opaqueHistoryIds, set in DFXswiss/wallet-api src/config/environments/<env>.ts, and read the
 * positions that wallet-api runs with from GET /v1/wallet/config (fixtures/business-history.ts). More cases of the same function (the single link, the refusal of a wallet-api without the link key, the chain
 * receipt of a send, a DFX business entry, another account's entry, a reload, a password account, a narrow screen) are
 * in passkey-business-history-cases.spec.ts.
 *
 * Every case follows the app switch walletBusinessHistory and the wallet-api features dfxHistory, businessReceipts and
 * chainReceipts it needs and never skips (followBusinessHistory of fixtures/business-history.ts). While all are on it
 * runs the function; otherwise it proves the function unreachable and ends there. A run proves only the branch of
 * walletBusinessHistory that its switch set selects (the set test and the set prd each one), and while a wallet-api
 * feature is off the cases prove only its 403, not the app's screens (DFXswiss/app#2107). The form of an entry's id in
 * the address bar follows wallet-api's
 * opaqueHistoryIds (openEntry). The DFX login of a buy follows the app switch walletTradePages (openBuy): the wallet's own
 * buy page while it is on, the hand-off to the app's earlier /buy while it is off, with the same link step either way.
 * The DFX API's switch walletHistoryGrant is not followed: the link
 * case needs it on to get the grant, because the harness can neither read nor vary its position
 * (fixtures/business-history.ts, DFXswiss/app#2107).
 *
 * Owns no route: /wallet and /wallet/tx/:txid are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: nothing in wallet-api or the DFX API. The starting state is a payment from the funding wallet
 * of the regtest chain to the address the wallet shows, and the block the test mines. Without a linked DFX account
 * wallet-api answers the wallet's own chain transactions only; the history shows no hint about the link in any state
 * (the Cash balances section beside it says that no DFX account is linked yet, which is true before the link).
 *
 * Not covered here, and no case is written for it yet: the entries of the fiat balance of the linked DFX account
 * (DFXswiss/wallet-api#120: a bank payout, ids f-<hash>, the balance movements of an entry, what came back of a failed
 * or returned one). Such a case needs a DFX account with fiat balance movements in the harness's API (a deposit
 * credited and a payout), which the harness cannot produce today. Until then only the unit tests of
 * passkey-business.test.ts and passkey-business-detail.test.tsx and the visual states of
 * e2e/passkey-wallet-states.spec.ts check these screens, against fixtures; none of them is a real test. The missing
 * case is tracked in DFXswiss/app#2107.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  BUSINESS_RECEIPT,
  CHAIN_RECEIPT,
  COINTRACKING_HEADER,
  download,
  downloadReceipt,
  dfxLinkRow,
  entryFact,
  ENV,
  expectLinked,
  expectLinkRequests,
  followBusinessHistory,
  HISTORY,
  historyRegion,
  leaveBuyAfterLink,
  LINK_HINT,
  newDevWallet,
  openBuy,
  openEntry,
  receivePayment,
  recordLinkCalls,
  recordLinkRequests,
  waitForLinkSynced,
} from './fixtures/business-history';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import { pdfText, pdfTexts } from './fixtures/pdf-text';
import { openSettingsGroup, reloadUntilShown } from './fixtures/passkey-wallet';
import { resetWalletLink, setPriceMockMode, waitForSyncJobSuccess } from './fixtures/wallet-api';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build calls its local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** A new wallet on the isolated loc build that received 100 000 sats, on the desk with the payment in the merged history. */
async function walletWithPayment(page: Page, name: string) {
  const wallet = await newDevWallet(page, name);
  const payment = await receivePayment(page, 100_000);
  // Without a linked DFX account: no link at wallet-api, and no hint about the link in the history.
  expect(await dfxLinkRow(wallet.walletAccountId)).toBeUndefined();
  await expect(historyRegion(page).getByText(LINK_HINT)).toHaveCount(0);
  return { ...wallet, ...payment };
}

test.describe('Passkey wallet: merged history with wallet-api', () => {
  test.beforeEach(async () => {
    // Reachable and on wallet-api-dev, also after a case of passkey-business-history-cases.spec.ts that ended inside
    // whileWalletApiDevUnlinked.
    await resetWalletLink(ENV);
    await setPriceMockMode('ok');
  });

  test('a payment shows in the merged history without a linked DFX account and opens its entry page', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    if (!(await followBusinessHistory(page, HISTORY))) return;
    const { txid, row } = await walletWithPayment(page, 'E2E business history wallet');

    await openEntry(page, row, 'Received', txid);
    // The status row says completed, and the confirmed payment has its completion time.
    await expect(entryFact(page, 'Status')).toHaveText('Completed');
    await expect(entryFact(page, 'Completed')).not.toBeEmpty();
    await expect(page.getByText('+0.001 BTC', { exact: true }).first()).toBeVisible();
    // The payment is on the regtest chain (networkId BitcoinRegtest), which no public explorer knows: no link.
    await expect(page.getByRole('link', { name: 'View in block explorer' })).toHaveCount(0);

    // Back on the desk, the history still holds the entry.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(row).toBeVisible({ timeout: 30_000 });
  });

  test('the DFX login of a buy links the DFX account once, without a hint about the link', async ({ page }) => {
    test.setTimeout(720_000);
    if (!(await followBusinessHistory(page, HISTORY))) return;
    const { walletAccountId, row } = await walletWithPayment(page, 'E2E business link wallet');

    // The history offers no button of its own: the grant belongs to the DFX login.
    await expect(page.getByRole('button', { name: /\b(link|connect|grant|allow)\b/i })).toHaveCount(0);
    const calls = recordLinkCalls(page);
    const requests = recordLinkRequests(page);
    // The existing DFX login of a buy (signed with the wallet key on this device) also grants the history.
    await openBuy(page);
    await expectLinked(calls, walletAccountId);
    // The buy page stays usable: the link has no screen and shows no error.
    await expect(page.getByRole('alert')).toHaveCount(0);

    // Once the link step is over (the buy page left, the desk's next history load): one grant, one link, no revocation.
    await leaveBuyAfterLink(page);
    expectLinkRequests(requests, { grantPost: 1, linkPut: 1, grantDelete: 0 });
    // wallet-sync-dev opened the sealed credential and read the DFX account through front-api-dev.
    await waitForLinkSynced(walletAccountId);
    // The wallet's own payment stays in the merged history, and the history shows no hint about the link in the linked
    // state either.
    await reloadUntilShown(page, row, 60_000);
    await expect(historyRegion(page).getByText(LINK_HINT)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('the entry page downloads the PDF receipt wallet-api renders for the payment', async ({ page }) => {
    test.setTimeout(420_000);
    if (!(await followBusinessHistory(page, CHAIN_RECEIPT))) return;
    const { txid, row } = await walletWithPayment(page, 'E2E business receipt wallet');
    // The receipt values the payment at a price wallet-api stored; the sync service stores one per run of this job.
    await waitForSyncJobSuccess('price-quotes', 200_000, ENV);

    await openEntry(page, row, 'Received', txid);
    const pdf = await downloadReceipt(page);
    // A received payment is a chain transaction of the wallet: its receipt is the chain receipt of that transaction.
    const text = pdfText(pdf);
    expect(text).toContain('Transaction receipt');
    expect(text).toContain('Incoming payment');
    // The txid may be drawn in pieces when it is wrapped; joined, the receipt names it.
    expect(pdfTexts(pdf).join('')).toContain(txid);
  });

  test('both CoinTracking exports of the history hold the payment', async ({ page }) => {
    test.setTimeout(420_000);
    if (!(await followBusinessHistory(page, BUSINESS_RECEIPT))) return;
    const { txid } = await walletWithPayment(page, 'E2E business export wallet');
    // The exports are in the wallet settings, not on the home page.
    await expect(page.getByRole('button', { name: /\(CSV\)$/ })).toHaveCount(0);
    await expect(historyRegion(page)).toBeVisible();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await openSettingsGroup(page, 'Export');

    // The payment is a deposit of the wallet, which the export of the DFX account never holds, so both carry it.
    for (const name of ['Export for CoinTracking (CSV)', 'Export without the DFX account (CSV)']) {
      const exported = await download(page, name);
      expect(exported.file.suggestedFilename()).toMatch(/\.csv$/);
      const [header, ...rows] = exported.content.toString('utf8').split('\r\n');
      expect(header).toBe(COINTRACKING_HEADER);
      const csvRow = rows.find((line) => line.includes(txid));
      expect(csvRow, `a row of ${txid} in the export "${name}"`).toBeDefined();
      expect(csvRow?.startsWith('Deposit,0.001,')).toBe(true);
      expect(csvRow).toContain('DFX Wallet');
    }
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
});
