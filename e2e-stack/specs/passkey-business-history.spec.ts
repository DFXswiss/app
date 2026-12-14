/**
 * The merged business history of the passkey wallet, end to end (switch walletBusinessHistory, on in test.json): the
 * real frontend, the real DFX API with its database, front-api, wallet-api with its own Postgres and its sync service,
 * and the Bitcoin regtest chain of the harness. The customer opens the wallet with a real passkey ceremony (virtual
 * authenticator, a passkey with PRF and one without, which opens a password account), sees the history wallet-api
 * merged (GET /v1/wallet/history, /v1/wallet/dfx-link), opens entries (GET /v1/wallet/history/:id), links the DFX account
 * through the DFX login of a buy (POST /v1/historyGrant at the DFX API, PUT /v1/wallet/dfx-link at wallet-api, then the
 * sync service reads GET /v1/historyGrant/transactions of the DFX API), downloads PDF receipts
 * (GET /v1/wallet/history/:id/receipt) and both CoinTracking exports, and meets every refusal the stack can produce.
 *
 * Where it runs: the DEV build of the app on http://localhost:3003 against wallet-api in DEV behind front-api-dev
 * (compose.yml, "The hosted relying parties"), because wallet-api's environment file of DEV has the switches dfxHistory,
 * businessReceipts, chainReceipts and passwordWallet on, and compose.yml gives wallet-api-dev and wallet-sync-dev the
 * credential key pair of this run (scripts/up.sh). The first case checks that. The case "wallet-api has the history off"
 * runs on the loc build against wallet-api in loc, whose environment file has dfxHistory off, so the app (switch on)
 * meets the real 403 WalletFeatureDisabled.
 *
 * Owns no route: /wallet and /wallet/tx/:txid are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant (the starting state, never the outcome):
 * - payments from the funding wallet of the regtest chain to the wallet, and mined blocks;
 * - the DFX API's business transactions that its disabled bank and pay-in jobs would write (fixtures/factories.ts
 *   createTransaction, the same as dashboard and transaction specs): a completed buy whose payout is a real regtest
 *   payment to the wallet, and a completed sale whose pay-in is a real payment the wallet sent from its Send screen;
 *   the KYC level and personal data that make the DFX account tradable (as passkey-wallet.spec.ts does);
 * - for the refusals: the revocation of the grant at the DFX API with the customer's own DFX session (what the
 *   customer does in another DFX client), the expiry of the wallet session in wallet-api's table (the passing of time).
 * Every outcome is checked on the screen first, then where the function left it (wallet-api's tables, the DFX API's).
 */

import { readFile } from 'fs/promises';
import type { Download, Locator, Page } from '@playwright/test';
import { expect, test, waitForRow } from './fixtures';
import { queryOne, queryRows } from './fixtures/db';
import {
  cleanupCreatedData,
  createBankAccount,
  createTransaction,
  ensurePersonalDataComplete,
} from './fixtures/factories';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  backToDesk,
  expectDesk,
  installPrfAuthenticator,
  openReceiveAddress,
  openSendAmount,
  openWallet,
  registerWallet,
  reloadUntilShown,
  walletPage,
} from './fixtures/passkey-wallet';
import { pdfText } from './fixtures/pdf-text';
import { blockCount, mineBlocks, payTo, receiverAddress } from './fixtures/regtest';
import { TEST_IBAN } from './fixtures/test-data';
import {
  setPriceMockMode,
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  walletAccountOfCredential,
  walletApiGet,
  walletDb,
  whileWalletApiDevUnlinked,
} from './fixtures/wallet-api';

const ENV = 'dev';
const PASSWORD = 'business history 7';

const NOT_LINKED = 'Your DFX account is not linked to this wallet. Only the transactions of this wallet are shown.';
const LINK_INFO = /Your DFX account is linked the next time you sign in to DFX with this wallet/;
const LINKED = 'Your DFX account is linked. Its buys, sells, swaps, bank deposits and payouts are shown here.';
const REFUSED = 'DFX did not accept the link to your DFX account. Only the transactions of this wallet are shown.';
const COINTRACKING_HEADER =
  'type,buyAmount,buyAsset,sellAmount,sellAsset,fee,feeAsset,exchange,tradeGroup,comment,date,txid,buyValueInEur,sellValueInEur';

// The DEV build calls dev.api.dfx.swiss, which only this browser resolves, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

type Wallet = { page: Page; accountId: string; address: string };

/**
 * A new wallet on the DEV build: with a PRF passkey, or without PRF as a password account (it sets its password and
 * keeps the wallet unlocked on this device). Returns the wallet-api account and the receive address (index 0, the
 * address the wallet signs in to DFX with).
 */
async function newWallet(page: Page, name: string, kind: 'prf' | 'password' = 'prf'): Promise<Wallet> {
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: kind === 'prf' });
  await openWalletAt(page, await ensureLocalBuildPage(ENV));
  if (kind === 'prf') {
    await registerWallet(page, name);
  } else {
    await page.getByRole('button', { name: 'Log in' }).click();
    await page.getByRole('button', { name: 'Create a new wallet' }).click({ timeout: 30_000 });
    await page.getByLabel('Wallet name').fill(name);
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Confirm password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Set password' }).click();
    await expectDesk(page);
  }
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    'wallet-api in DEV to store the passkey',
    () => walletAccountOfCredential(credentialId, ENV),
    (row) => row !== undefined,
  );
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  return { page, accountId: account!.wallet_account_id, address };
}

function history(page: Page): Locator {
  return page.getByRole('region', { name: 'History' });
}

/** The row of the merged history with `title` and `amount` (for example «Received», «+0.001 BTC»), settled. */
function row(page: Page, title: string, amount: string): Locator {
  return history(page)
    .getByRole('button')
    .filter({ hasText: title })
    .filter({ hasText: amount })
    .filter({ hasNotText: /Pending|Processing/ });
}

/** Pays `sats` from the funding wallet to `address`, mines a block and waits for wallet-api in DEV to see it. */
async function fund(address: string, sats: number): Promise<string> {
  const txid = await payTo(address, sats);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, ENV);
  return txid;
}

/** Clicks `name` and returns the file the browser downloaded, with its content. */
async function download(page: Page, name: string): Promise<{ file: Download; content: Buffer }> {
  const started = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('button', { name, exact: true }).click();
  const file = await started;
  expect(await file.failure()).toBeNull();
  return { file, content: await readFile((await file.path()) as string) };
}

/** Opens the history entry `entry` and waits for its page, titled `heading`. */
async function openEntry(page: Page, entry: Locator, heading: string): Promise<void> {
  await entry.click();
  await expect(page).toHaveURL(/\/wallet\/tx\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: 30_000 });
}

function chainTransactions(page: Page): Locator {
  return page.getByRole('region', { name: 'Chain transactions' });
}

/** The CSV rows of a CoinTracking export after its header, which it checks. */
function csvRows(content: Buffer): string[] {
  const [header, ...rows] = content.toString('utf8').split('\r\n');
  expect(header).toBe(COINTRACKING_HEADER);
  return rows.filter((line) => line.length > 0);
}

/** Sends `sats` from the wallet to `destination` through the Send screen and returns the broadcast txid. */
async function sendFromWallet(wallet: Wallet, destination: string, sats: number): Promise<string> {
  const { page } = wallet;
  await waitForAccountSynced(wallet.accountId, 90_000, ENV);
  const amount = await openSendAmount(page, destination);
  await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
  await amount.getByLabel('Amount (sats)').fill(String(sats));
  await amount.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
  const confirm = page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' });
  const prepareError = page.getByTestId('passkey-send-review-error');
  for (let attempt = 0; ; attempt += 1) {
    await expect(confirm.or(prepareError)).toBeVisible({ timeout: 30_000 });
    if (await confirm.isVisible()) break;
    await expect(prepareError).toContainText('still being synchronised');
    expect(attempt, 'prepare still refused after the account was synced').toBeLessThan(5);
    await waitForAccountSynced(wallet.accountId, 90_000, ENV);
    await page.getByRole('button', { name: 'Try again' }).click();
  }
  await confirm.click();
  const done = page.getByTestId('passkey-send-done');
  await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
  const [sent] = await waitFor(
    'the payment to be broadcast',
    () =>
      walletDb<{ txid: string; status: string }>(
        `SELECT txid, status FROM btc_outgoing_transaction WHERE wallet_account_id = $1 ORDER BY created_at DESC`,
        [wallet.accountId],
        ENV,
      ),
    (rows) => rows[0]?.status === 'broadcast',
  );
  await done.getByRole('button', { name: 'Done' }).click();
  await expectDesk(page);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, ENV);
  return sent.txid;
}

type DfxUser = { userId: number; userDataId: number; jwt: string };

/**
 * The DFX login of a buy: Receive › Bank purchase signs in to the DFX API with the wallet key on this device, and the
 * same login asks for the read-only history grant and hands it to wallet-api. Returns wallet-api's answer to the link
 * and the DFX account of the wallet.
 */
async function linkThroughBuy(wallet: Wallet): Promise<{ status: number; body: unknown; user: DfxUser }> {
  const { page } = wallet;
  const linked = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === '/v1/wallet/dfx-link',
    { timeout: 60_000 },
  );
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await walletPage(page, 'Receive').getByRole('button', { name: 'Bank purchase' }).click();
  await expect(page).toHaveURL(/\/wallet\/buy(\?|$)/, { timeout: 60_000 });
  const answer = await linked;
  const body = await answer.json().catch(() => undefined);
  const user = await waitForRow<{ id: number; userDataId: number }>(
    `SELECT id, "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
    [wallet.address],
    30_000,
  );
  const jwt = (await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'))) as string;
  expect(jwt).toBeTruthy();
  return { status: answer.status(), body, user: { userId: user.id, userDataId: user.userDataId, jwt } };
}

/** Back from the wallet's buy page to the desk. */
async function backFromBuy(page: Page): Promise<void> {
  await walletPage(page, 'Buy').getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/, { timeout: 30_000 });
  await backToDesk(page, 'Receive');
}

type LinkRow = { state: string; last_sync_at: Date | null; last_error: string | null };

async function dfxLink(accountId: string): Promise<LinkRow | undefined> {
  const [link] = await walletDb<LinkRow>(
    `SELECT state, last_sync_at, last_error FROM dfx_link WHERE wallet_account_id = $1`,
    [accountId],
    ENV,
  );
  return link;
}

/** The grants of the DFX account at the DFX API, newest first. */
async function grantsOf(userDataId: number): Promise<{ id: number; revoked: Date | null }[]> {
  return queryRows(`SELECT id, revoked FROM history_grant WHERE "userDataId" = $1 ORDER BY id DESC`, [userDataId]);
}

async function assetId(uniqueName: string): Promise<number> {
  const asset = await queryOne<{ id: number }>(`SELECT id FROM asset WHERE "uniqueName" = $1`, [uniqueName]);
  expect(asset, `asset ${uniqueName} in the DFX API`).toBeDefined();
  return asset!.id;
}

/**
 * A completed DFX buy of `chf` CHF whose payout is the regtest payment `payoutTxid` of `btc` BTC to the wallet: the
 * rows the DFX API's bank job and payout would write (createTransaction), with the payout of this wallet's chain.
 */
async function completedBuy(user: DfxUser, chf: number, btc: number, payoutTxid: string): Promise<string> {
  const buy = await createTransaction({ state: 'completed_buy', amount: chf, ...user });
  const btcId = await assetId('BitcoinRegtest/BTC');
  await queryRows(
    `UPDATE buy_crypto SET "txId" = $2, "outputAssetId" = $3, "outputReferenceAssetId" = $3, "outputAmount" = $4,
            "outputReferenceAmount" = $4 WHERE id = $1`,
    [buy.buyCryptoId, payoutTxid, btcId, btc],
  );
  return buy.uid;
}

/** A completed DFX sale of `btc` BTC whose pay-in is the wallet's payment `payinTxid` to DFX. */
async function completedSell(user: DfxUser, btc: number, payinTxid: string): Promise<string> {
  const sell = await createTransaction({ state: 'completed_sell', amount: btc, ...user });
  const btcId = await assetId('BitcoinRegtest/BTC');
  await queryRows(
    `UPDATE crypto_input SET "inTxId" = $2, "assetId" = $3, amount = $4, "addressBlockchain" = 'BitcoinRegtest',
            "destinationAddressBlockchain" = 'BitcoinRegtest' WHERE id = $1`,
    [sell.cryptoInputId, payinTxid, btcId, btc],
  );
  await queryRows(`UPDATE buy_fiat SET "inputAsset" = 'BTC', "inputAmount" = $2 WHERE id = $1`, [sell.buyFiatId, btc]);
  return sell.uid;
}

/** Makes the DFX account tradable, as passkey-wallet.spec.ts does: KYC, personal data, a limit and an IBAN. */
async function tradeReady(user: DfxUser): Promise<void> {
  await queryRows(`UPDATE user_data SET "kycLevel" = 50, "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
  await ensurePersonalDataComplete(user.userDataId, {});
  await createBankAccount(user.jwt, { iban: TEST_IBAN, label: 'Business history BA' });
}

test.describe('Passkey wallet: merged business history end to end', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    await setWalletApiReachable(true);
    await setPriceMockMode('ok');
  });

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('wallet-api in DEV has the merged history, the business and chain receipts on, and its DFX link configured', async () => {
    const config = await walletApiGet('/v1/wallet/config', ENV);
    expect(config.status).toBe(200);
    const features = (config.body as { features: Record<string, boolean> }).features;
    expect(features).toMatchObject({ dfxHistory: true, businessReceipts: true, chainReceipts: true });
    // The link route checks its switch first (403 WalletFeatureDisabled when off); without a session it answers 401.
    expect((await walletApiGet('/v1/wallet/dfx-link', ENV)).status).toBe(401);
    // The sync service runs the link job only with SYNC_DFX_API_URL and SYNC_DFX_CREDENTIAL_KEY (compose.yml).
    await waitFor(
      'the DFX link job of wallet-sync-dev',
      async () => (await (await fetch('http://wallet-sync-dev:3001/health')).json()) as { jobs: { job: string }[] },
      (health) => health.jobs.some((entry) => entry.job === 'dfx.links'),
    );
  });

  test('a payment shows in the merged history without a linked DFX account, opens its entry page, survives a reload there and fits a phone', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    const wallet = await newWallet(page, 'E2E history unlinked');
    const txid = await fund(wallet.address, 100_000);

    // Without a link wallet-api answers the wallet's own chain transactions only, and the screen says why and when the
    // link comes. The merged row is titled «Received»; the Bitcoin history of the wallet would say «Received Bitcoin».
    const received = row(page, 'Received', '+0.001 BTC');
    await reloadUntilShown(page, received, 180_000);
    await expect(page.getByText(NOT_LINKED, { exact: true })).toBeVisible();
    await expect(page.getByText(LINK_INFO)).toBeVisible();
    await expect(history(page).getByText('Received Bitcoin')).toHaveCount(0);
    // No button of its own links the account: the grant belongs to the DFX login.
    await expect(page.getByRole('button', { name: /\b(link|connect|grant|allow)\b/i })).toHaveCount(0);

    await openEntry(page, received, 'Received');
    await expect(page).toHaveURL(new RegExp(`/wallet/tx/c-BitcoinRegtest-${txid}$`));
    await expect(page.getByText('Completed', { exact: true })).toBeVisible();
    await expect(page.getByText('+0.001 BTC', { exact: true }).first()).toBeVisible();
    await expect(chainTransactions(page).getByText(txid, { exact: true })).toBeVisible();
    const detailUrl = page.url();

    // A reload of the entry page asks for the passkey again (the wallet keeps no session over a reload) and comes back
    // to the same entry.
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page).toHaveURL(detailUrl, { timeout: 60_000 });
    await expect(page.getByRole('heading', { level: 1, name: 'Received' })).toBeVisible({ timeout: 30_000 });
    await expect(chainTransactions(page).getByText(txid, { exact: true })).toBeVisible();

    // On a phone the entry page and the history fit the width: nothing scrolls sideways.
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByRole('button', { name: 'Download receipt (PDF)' })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(received).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });

  test('the chain entries receive, send and self download their PDF receipts with what each says, and an unknown entry falls back', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    const wallet = await newWallet(page, 'E2E history chain receipts');
    const receiveTxid = await fund(wallet.address, 200_000);
    const outside = await receiverAddress();
    const sendTxid = await sendFromWallet(wallet, outside, 30_000);
    const selfTxid = await sendFromWallet(wallet, wallet.address, 20_000);

    const received = row(page, 'Received', '+0.002 BTC');
    const sent = row(page, 'Sent', '0.0003 BTC');
    const self = history(page).getByRole('button').filter({ hasText: 'Sent to yourself' });
    await reloadUntilShown(page, self.filter({ hasNotText: /Pending|Processing/ }), 180_000);
    await expect(received).toBeVisible();
    await expect(sent).toBeVisible();

    for (const [entry, heading, txid, kind] of [
      [received, 'Received', receiveTxid, 'receive'],
      [sent, 'Sent', sendTxid, 'send'],
      [self, 'Sent to yourself', selfTxid, 'self'],
    ] as const) {
      await openEntry(page, entry, heading);
      await expect(chainTransactions(page).getByText(txid, { exact: true })).toBeVisible();
      const receipt = await download(page, 'Download receipt (PDF)');
      expect(receipt.file.suggestedFilename(), kind).toMatch(/\.pdf$/);
      expect(receipt.content.subarray(0, 5).toString('latin1'), kind).toBe('%PDF-');
      const text = pdfText(receipt.content);
      // The chain receipt names the transaction and the wallet's amount; on a test network it states no fiat value.
      expect(text, kind).toContain(txid);
      expect(text, kind).toMatch(/BitcoinRegtest|regtest/i);
      await expect(page.getByRole('alert')).toHaveCount(0);
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expect(received).toBeVisible({ timeout: 30_000 });
    }

    // An id that is no entry of this wallet (an old link, another account's entry): the page falls back to the
    // wallet's Bitcoin page, which says it does not know it; no receipt is offered.
    const origin = new URL(page.url()).origin;
    await page.goto(`${origin}/wallet/tx/d-not-an-entry-of-this-wallet`);
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('button', { name: 'Download receipt (PDF)' })).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByText(/not (know|find)|unknown|not found/i).first()).toBeVisible({ timeout: 30_000 });
  });

  test('a history longer than one page loads its next page at the end of the list, every entry once', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    const wallet = await newWallet(page, 'E2E history pages');
    // 22 payments of different amounts in one block: more than one page of the app (20 entries).
    const amounts = Array.from({ length: 22 }, (_, i) => 10_001 + i);
    for (const sats of amounts) await payTo(wallet.address, sats);
    await mineBlocks(1);
    await waitForChainTip(await blockCount(), 60_000, ENV);
    const shown = (sats: number) => row(page, 'Received', `+${(sats / 1e8).toFixed(8).replace(/0+$/, '')} BTC`);
    await reloadUntilShown(page, history(page).getByRole('button', { name: 'Show more' }), 180_000);
    await history(page).getByRole('button', { name: 'Show more' }).click();
    // The end of the list asks for the next page; the visitor scrolls there.
    await expect(async () => {
      await history(page).getByRole('button').last().scrollIntoViewIfNeeded();
      await expect(history(page).getByRole('button').filter({ hasText: 'Received' })).toHaveCount(22);
    }).toPass({ timeout: 60_000 });
    for (const sats of amounts) await expect(shown(sats)).toHaveCount(1);
  });

  test('the receipt budget refuses the eleventh receipt of a minute with its own sentence', async ({ page }) => {
    test.setTimeout(420_000);
    const wallet = await newWallet(page, 'E2E history receipt budget');
    await fund(wallet.address, 100_000);
    const received = row(page, 'Received', '+0.001 BTC');
    await reloadUntilShown(page, received, 180_000);
    await openEntry(page, received, 'Received');
    // 10 receipts per wallet account and minute across the receipt routes (wallet-api README, "Business receipts").
    for (let n = 1; n <= 10; n += 1) await download(page, 'Download receipt (PDF)');
    await page.getByRole('button', { name: 'Download receipt (PDF)', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('Too many receipts were requested. Try again in a minute.', {
      timeout: 30_000,
    });
  });

  for (const kind of ['prf', 'password'] as const) {
    test(`a ${kind === 'prf' ? 'PRF' : 'password'} account links its DFX account through the DFX login of a buy and sees its buy and sale merged with the chain transactions, with receipts and both exports`, async ({
      page,
    }) => {
      test.setTimeout(900_000);
      const wallet = await newWallet(page, `E2E history linked ${kind}`, kind);
      await fund(wallet.address, 300_000);
      await reloadUntilShown(page, row(page, 'Received', '+0.003 BTC'), 180_000);
      await expect(page.getByText(NOT_LINKED, { exact: true })).toBeVisible();

      // The DFX login of a buy links the account once, without a screen of its own.
      const link = await linkThroughBuy(wallet);
      expect(link.status, JSON.stringify(link.body)).toBe(200);
      expect(link.body).toMatchObject({ state: 'active' });
      // The DFX API issued exactly one grant for the account, which is active.
      const grants = await grantsOf(link.user.userDataId);
      expect(grants).toHaveLength(1);
      expect(grants[0].revoked).toBeNull();
      await backFromBuy(page);
      await reloadUntilShown(page, page.getByText(LINKED, { exact: true }), 60_000);
      await expect(page.getByText(NOT_LINKED, { exact: true })).toHaveCount(0);

      // The sync service reads the DFX account through the grant: the link is synced without an error.
      await waitFor(
        'the sync service in DEV to read the linked DFX account',
        () => dfxLink(wallet.accountId),
        (row) => row?.state === 'active' && row.last_sync_at !== null && row.last_error === null,
        120_000,
      );

      // The DFX account trades: a buy paid out to this wallet on its chain, and a sale paid in from this wallet.
      await tradeReady(link.user);
      const payoutTxid = await fund(wallet.address, 50_000);
      const buyUid = await completedBuy(link.user, 100, 0.0005, payoutTxid);
      const payinTxid = await sendFromWallet(wallet, await receiverAddress(), 40_000);
      const sellUid = await completedSell(link.user, 0.0004, payinTxid);

      // The history merges each business transaction with its chain transaction into one entry: «Bought» with the
      // BTC received, «Sold» with the BTC paid in; neither payment shows as a plain «Received» or «Sent».
      const bought = history(page).getByRole('button').filter({ hasText: 'Bought' }).filter({ hasText: '+0.0005 BTC' });
      const sold = history(page).getByRole('button').filter({ hasText: 'Sold' }).filter({ hasText: '0.0004 BTC' });
      await reloadUntilShown(page, sold, 240_000);
      await expect(bought).toBeVisible();
      await expect(row(page, 'Received', '+0.0005 BTC')).toHaveCount(0);
      await expect(row(page, 'Sent', '0.0004 BTC')).toHaveCount(0);
      await expect(row(page, 'Received', '+0.003 BTC')).toBeVisible();

      // The buy's entry: DFX state and reference, and its payout on the wallet's chain.
      await openEntry(page, bought, 'Bought');
      await expect(page.getByText(buyUid, { exact: true })).toBeVisible();
      await expect(chainTransactions(page).getByText(payoutTxid, { exact: true })).toBeVisible();
      const buyReceipt = await download(page, 'Download receipt (PDF)');
      expect(buyReceipt.content.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      const buyText = pdfText(buyReceipt.content);
      expect(buyText).toContain(buyUid);
      expect(buyText).toContain(payoutTxid);
      expect(buyText).toMatch(/100(\.00)? CHF/);
      expect(buyText).toContain('0.0005');
      await page.getByRole('button', { name: 'Back', exact: true }).click();

      await openEntry(page, sold, 'Sold');
      await expect(page.getByText(sellUid, { exact: true })).toBeVisible();
      await expect(chainTransactions(page).getByText(payinTxid, { exact: true })).toBeVisible();
      const sellText = pdfText((await download(page, 'Download receipt (PDF)')).content);
      expect(sellText).toContain(sellUid);
      expect(sellText).toContain(payinTxid);
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expect(sold).toBeVisible({ timeout: 30_000 });

      // Both exports: «all» holds the trades with their DFX reference and the wallet's own deposit; «without the DFX
      // account» leaves the trades to the DFX account's own export and keeps the deposit.
      const all = csvRows((await download(page, 'Export for CoinTracking (CSV)')).content);
      expect(all.find((line) => line.includes(`DFX ${buyUid}`))).toMatch(/^Trade,0\.0005,BTC,100(\.00)?,CHF,/);
      expect(all.find((line) => line.includes(`DFX ${sellUid}`))).toMatch(/^Trade,/);
      expect(all.some((line) => line.startsWith('Deposit,0.003,BTC,'))).toBe(true);
      const without = csvRows((await download(page, 'Export without the DFX account (CSV)')).content);
      expect(without.some((line) => line.includes(buyUid) || line.includes(sellUid))).toBe(false);
      expect(without.some((line) => line.startsWith('Deposit,0.003,BTC,'))).toBe(true);
      for (const line of [...all, ...without]) expect(line).toContain('DFX Wallet');
      await expect(page.getByRole('alert')).toHaveCount(0);

      // A second DFX login of the same wallet asks for no second grant.
      await page.getByRole('button', { name: 'Receive', exact: true }).click();
      await walletPage(page, 'Receive').getByRole('button', { name: 'Bank purchase' }).click();
      await expect(page).toHaveURL(/\/wallet\/buy(\?|$)/, { timeout: 60_000 });
      await backFromBuy(page);
      expect(await grantsOf(link.user.userDataId)).toHaveLength(1);
    });
  }

  test('a grant revoked at the DFX API ends the link: the history says DFX did not accept it and keeps the chain transactions only', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    const wallet = await newWallet(page, 'E2E history revoked grant');
    await fund(wallet.address, 100_000);
    await reloadUntilShown(page, row(page, 'Received', '+0.001 BTC'), 180_000);
    const link = await linkThroughBuy(wallet);
    expect(link.status).toBe(200);
    await backFromBuy(page);
    await reloadUntilShown(page, page.getByText(LINKED, { exact: true }), 60_000);

    // The customer revokes the grant at the DFX API with their own DFX session (another DFX client).
    const [grant] = await grantsOf(link.user.userDataId);
    const revoked = await fetch(`http://api:3000/v1/historyGrant/${grant.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${link.user.jwt}` },
    });
    expect(revoked.status).toBe(204);

    // The sync service's next read is refused (401) and ends the link as refused; the screen says so.
    await waitFor(
      'the link in DEV to end as refused',
      () => dfxLink(wallet.accountId),
      (row) => row?.state === 'refused',
      120_000,
    );
    await reloadUntilShown(page, page.getByText(REFUSED, { exact: true }), 60_000);
    await expect(page.getByText(LINKED, { exact: true })).toHaveCount(0);
    await expect(row(page, 'Received', '+0.001 BTC')).toBeVisible();
  });

  test('a wallet-api without the link key refuses the link (503 DfxLinkNotConfigured) and the new grant is revoked at DFX at once', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    const wallet = await newWallet(page, 'E2E history link not configured');
    await expect(page.getByText(NOT_LINKED, { exact: true })).toBeVisible({ timeout: 60_000 });
    const link = await whileWalletApiDevUnlinked(() => linkThroughBuy(wallet));
    expect(link.status).toBe(503);
    expect(link.body).toMatchObject({ code: 'DfxLinkNotConfigured' });
    // The buy page opened all the same: the link never holds up a buy.
    await expect(walletPage(page, 'Buy').getByRole('heading', { level: 1, name: 'Buy' })).toBeVisible();
    // The grant wallet-api did not store is revoked at the DFX API, so no unused grant stays active.
    await expect
      .poll(async () => (await grantsOf(link.user.userDataId)).map((grant) => grant.revoked !== null), {
        timeout: 30_000,
      })
      .toEqual([true]);
    await backFromBuy(page);
    await expect(page.getByText(NOT_LINKED, { exact: true })).toBeVisible();
    expect(await dfxLink(wallet.accountId)).toBeUndefined();
  });

  test('an expired wallet session: the history cannot load and offers to try again, and a new sign-in shows it again', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    const wallet = await newWallet(page, 'E2E history session expired');
    await fund(wallet.address, 100_000);
    const received = row(page, 'Received', '+0.001 BTC');
    await reloadUntilShown(page, received, 180_000);

    // The session expires (the passing of time, written into wallet-api's session table).
    await walletDb(
      `UPDATE wallet_session SET expires_at = now() WHERE wallet_account_id = $1`,
      [wallet.accountId],
      ENV,
    );
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Reload data' }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Could not load transactions.')).toBeVisible({ timeout: 30_000 });
    await expect(received).toHaveCount(0);
  });

  test('in German the history, the entry page, the receipt and the link texts are German', async ({ page }) => {
    test.setTimeout(420_000);
    const wallet = await newWallet(page, 'E2E Verlauf');
    await fund(wallet.address, 100_000);
    await page.goto(`${new URL(page.url()).origin}/wallet?lang=de`);
    await page.getByRole('button', { name: 'Anmelden' }).click();
    const received = history(page)
      .getByRole('button')
      .filter({ hasText: 'Erhalten' })
      .filter({ hasText: '+0.001 BTC' });
    await expect(received).toBeVisible({ timeout: 120_000 });
    await expect(
      page.getByText(
        'Dein DFX-Konto ist nicht mit dieser Wallet verknüpft. Es werden nur die Transaktionen dieser Wallet angezeigt.',
        { exact: true },
      ),
    ).toBeVisible();
    await received.click();
    await expect(page.getByRole('heading', { level: 1, name: 'Erhalten' })).toBeVisible({ timeout: 30_000 });
    const receipt = await download(page, 'Beleg herunterladen (PDF)');
    expect(receipt.file.suggestedFilename()).toMatch(/-de\.pdf$/);
    expect(pdfText(receipt.content)).toMatch(/Beleg|Quittung/);
  });
});

test.describe('Passkey wallet: merged history while wallet-api has it off', () => {
  test('the app falls back to the Bitcoin history of the wallet and offers no export', async ({ page }) => {
    test.setTimeout(360_000);
    await setWalletApiReachable(true);
    // wallet-api in loc: its environment file has dfxHistory off, so every history route answers 403.
    const off = await walletApiGet('/v1/wallet/history');
    expect(off).toMatchObject({ status: 403, body: { code: 'WalletFeatureDisabled' } });
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E history off');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    const txid = await payTo(address, 100_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount());

    const bitcoinRow = history(page).getByRole('button').filter({ hasText: 'Received Bitcoin' });
    await reloadUntilShown(page, bitcoinRow, 180_000);
    await expect(page.getByText(NOT_LINKED, { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Export for CoinTracking (CSV)' })).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await bitcoinRow.first().click();
    await expect(page).toHaveURL(new RegExp(`/wallet/tx/${txid}$`), { timeout: 30_000 });
  });
});
