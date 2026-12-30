/**
 * The swap through DFX of the DFX Web Wallet (/wallet/swap) against the real wallet-api in DEV of the harness, whose
 * sync service runs the Spark simulator (fixtures/spark.ts): the DEV build of the app on http://localhost:3003.
 *
 * The one switch is wallet-api's feature `dfxSwap` (absent or off: no swap), beside its feature `assetList`, without
 * which no asset of a pair has a name. Every case reads both from wallet-api first, records them and checks the app in
 * the position it finds; no case is skipped for the position of `dfxSwap`:
 * - off: a wallet with a Lightning balance shows no entry, /wallet/swap leads to the wallet's home, and the app asks
 *   neither wallet-api for the pairs nor the DFX API for an order; wallet-api itself refuses the pairs;
 * - on: the pairs are those wallet-api read of the harness's DFX API; the wallet signs in at that API, and its Lightning
 *   balance is swapped into Bitcoin: amount, offer with rate and fees, review, the prepared payment, the confirmation
 *   (a passkey in case 1, the wallet password of an e-mail account in case 2) and the result.
 *
 * Only the order is no real answer: `PUT /v1/swap/paymentInfos` is answered inside the browser (`answerSwapOrders`),
 * because the DFX API of the harness issues no Lightning invoice. Its invoice is a BOLT11 invoice of the test key of
 * fixtures/third-party.ts, which the simulator pays to its external sink. What a green run does not prove is in the
 * reality declaration of docs/test-architecture.md.
 *
 * Owns no route: auth.spec.ts claims /wallet/swap (registry/auth-account.ts).
 */

import type { Browser, Page } from '@playwright/test';
import { expect, isolateFromExternalHosts, test } from './fixtures';
import { allowHostedNames, HOSTED } from './fixtures/hosted-wallet';
import { expectDesk } from './fixtures/passkey-wallet';
import {
  expectSparkBalance,
  keepWalletAwake,
  newSparkWallet,
  receiveFromFaucet,
  recordApiAnswers,
  SPARK_ENV,
  sparkBalanceShown,
  sparkBrowserArgs,
  sparkConfig,
  sparkOrigin,
  sparkSendsSince,
  type SparkWalletPage,
} from './fixtures/spark';
import { mainnetInvoice } from './fixtures/third-party';
import { waitFor, walletApiAsk, walletApiGet } from './fixtures/wallet-api';

test.use({ launchOptions: { args: sparkBrowserArgs() } });

const FUNDS_SATS = 30_000;
const SWAP_SATS = 20_000;
const SWAP_BTC = 0.0002;
/** The order's estimate: the amount less its fees (0.00000198 of DFX, 0.0000005 of the network). */
const ESTIMATED_BTC = 0.00019752;

const SWAP_ASSETS = '/v1/wallet/swap/assets';
const SWAP_ORDER = '/v1/swap/paymentInfos';

/** wallet-api syncs DFX's asset list every five minutes; the first read may have met an API that was still starting. */
const PAIRS_TIMEOUT_MS = 330_000;

type SwapAssetEntry = { assetId: string; networkId: string; dfxAssetId: number; payment?: string; login?: string };
type SwapAssets = { updated: string | null; sources: SwapAssetEntry[]; targets: SwapAssetEntry[] };
type Pair = { source: SwapAssetEntry; target: SwapAssetEntry };
type SwapOrderBody = { sourceAsset?: { id?: number }; targetAsset?: { id?: number }; amount?: number };
type Wallet = Pick<SparkWalletPage, 'page' | 'accountId' | 'requests'>;

/** Whether wallet-api in DEV offers the swap, as the app reads it. Records both features on the case. */
async function followSwap(): Promise<boolean> {
  const { features } = await sparkConfig();
  return ['dfxSwap', 'assetList']
    .map((name) => {
      const on = features?.[name] === true;
      test.info().annotations.push({ type: 'switch', description: `wallet-api:${name}=${on ? 'on' : 'off'}` });
      return on;
    })
    .every(Boolean);
}

/** The Lightning source and the Bitcoin target wallet-api names once its sync service has read DFX's asset list. */
async function lightningToBitcoin(): Promise<Pair> {
  const pairOf = ({ sources, targets }: SwapAssets) => ({
    source: sources.find((entry) => entry.payment === 'lightning'),
    target: targets.find((entry) => entry.login === 'bitcoin'),
  });
  const assets = await waitFor(
    'wallet-api to name Lightning as a source and Bitcoin as a target of a swap',
    async () => {
      const { status, body } = await walletApiGet(SWAP_ASSETS, SPARK_ENV);
      expect(status).toBe(200);
      return body as SwapAssets;
    },
    (answer) => {
      const { source, target } = pairOf(answer);
      return source !== undefined && target !== undefined;
    },
    PAIRS_TIMEOUT_MS,
  );
  const { source, target } = pairOf(assets);
  return { source: source as SwapAssetEntry, target: target as SwapAssetEntry };
}

/** The bodies of the orders `page` asks the DFX API for, each answered with an order over exactly what it asks. */
async function answerSwapOrders(page: Page): Promise<SwapOrderBody[]> {
  const orders: SwapOrderBody[] = [];
  await page.route(
    (url) => url.hostname === HOSTED[SPARK_ENV].apiHost && url.pathname === SWAP_ORDER,
    async (route) => {
      const request = route.request();
      if (request.method() !== 'PUT') return route.fallback();
      const body = request.postDataJSON() as SwapOrderBody;
      orders.push(body);
      const amount = body.amount ?? 0;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': request.headers().origin ?? '*' },
        body: JSON.stringify({
          id: orders.length,
          uid: `E2ESWAP${orders.length}`,
          timestamp: new Date().toISOString(),
          sourceAsset: { id: body.sourceAsset?.id },
          targetAsset: { id: body.targetAsset?.id },
          amount,
          estimatedAmount: ESTIMATED_BTC,
          exchangeRate: 1,
          rate: 1,
          exactPrice: true,
          priceSteps: [],
          fees: {
            rate: 0.0099,
            fixed: 0,
            min: 0,
            dfx: 0.00000198,
            bank: 0,
            bankFixed: 0,
            bankVariable: 0,
            network: 0.0000005,
            platform: 0,
            total: 0.00000248,
          },
          minVolume: 0.0001,
          maxVolume: 0.1,
          isValid: true,
          paymentRequest: mainnetInvoice({ sats: Math.round(amount * 1e8), description: 'DFX swap' }),
          expiryDate: new Date(Date.now() + 900_000).toISOString(),
        }),
      });
    },
  );
  return orders;
}

/** Opens a path of the wallet without a reload, so the wallet stays unlocked. */
async function goInWallet(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

/** A new e-mail account, whose wallet its password opens, on a device without a passkey. */
async function newEmailWallet(browser: Browser, password: string): Promise<Wallet & { close: () => Promise<void> }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await isolateFromExternalHosts(page);
  await allowHostedNames(page);
  const requests = recordApiAnswers(page);
  await page.goto(`${await sparkOrigin()}/wallet?lang=en`);
  await page.getByRole('button', { name: 'Use e-mail and password' }).click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await page.getByLabel('E-mail address').fill(`swap-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByLabel('Wallet name').fill('Swap e-mail');
  const registered = page.waitForResponse((response) => response.url().endsWith('/v1/wallet/email/register'));
  await page.getByRole('button', { name: 'Create wallet' }).click();
  const { accountId } = (await (await registered).json()) as { accountId: string };
  await expectDesk(page);
  await expect(sparkBalanceShown(page)).toBeVisible({ timeout: 120_000 });
  return { page, accountId, requests, close: () => context.close() };
}

const entryOf = (page: Page) => page.getByTestId('passkey-swap-entry').getByRole('button', { name: /Swap/ });

/** Off: no entry, no page, no request; wallet-api refuses the pairs itself. */
async function expectNoSwap({ page, requests }: Wallet, orders: SwapOrderBody[]): Promise<void> {
  const { features } = await sparkConfig();
  // 404: a wallet-api that does not know the feature yet. With only `assetList` off, wallet-api still answers the pairs.
  if (features?.dfxSwap !== true) {
    expect([403, 404]).toContain((await walletApiAsk('GET', SWAP_ASSETS, SPARK_ENV)).status);
  }
  await expect(page.getByTestId('passkey-swap-entry')).toHaveCount(0);

  await goInWallet(page, '/wallet/swap');
  await expect(page).toHaveURL((url) => url.pathname === '/wallet', { timeout: 30_000 });
  await expectDesk(page);
  await expect(page.getByTestId('wallet-swap-form')).toHaveCount(0);
  await expect(page.getByTestId('passkey-swap-entry')).toHaveCount(0);
  expect(requests.filter(({ path }) => path === SWAP_ASSETS)).toEqual([]);
  expect(orders).toEqual([]);
}

/** On: the Lightning balance is swapped into Bitcoin, from the entry on the home to the result. */
async function swapLightningToBitcoin(
  { page, accountId, requests }: Wallet,
  { source, target }: Pair,
  orders: SwapOrderBody[],
  confirm?: () => Promise<void>,
): Promise<void> {
  // Nothing of DFX is asked before the visitor opens the swap.
  expect(orders).toEqual([]);

  await expect(entryOf(page)).toBeVisible({ timeout: 60_000 });
  await entryOf(page).click();
  const form = page.getByTestId('wallet-swap-form');
  await expect(form).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('wallet-swap-amount-line')).toContainText('Lightning');
  await expect(page.getByTestId('wallet-swap-target-network')).toHaveText('Bitcoin');

  // The offer of DFX: what the visitor gets, then the review with the rate and every fee.
  await form.getByRole('textbox', { name: 'You swap' }).fill(String(SWAP_BTC));
  await expect(page.getByTestId('wallet-swap-received')).toHaveText(String(ESTIMATED_BTC), { timeout: 60_000 });
  await page.getByTestId('wallet-swap-primary').click();
  await expect(page.getByTestId('wallet-swap-review')).toBeVisible();
  await expect(page.getByTestId('wallet-swap-send')).toContainText(String(SWAP_BTC));
  await expect(page.getByTestId('wallet-swap-receive')).toContainText(String(ESTIMATED_BTC));
  await expect(page.getByTestId('wallet-swap-rate')).toContainText(/1 .+ = 1 /);
  await expect(page.getByTestId('wallet-swap-fees')).toContainText('0.00000248');

  // The payment wallet-api prepared for the invoice of the order, with its binding fee; only the yes signs it.
  await page.getByTestId('wallet-swap-confirm').click();
  await expect(page.getByTestId('wallet-swap-payment')).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId('wallet-swap-payment-amount')).toContainText(`${SWAP_SATS} sats`);
  const [prepared, ...others] = await sparkSendsSince(accountId, 0);
  expect(others).toEqual([]);
  expect(prepared).toMatchObject({ amount_sat: String(SWAP_SATS), signed_at: null, published_at: null });
  await page.getByTestId('wallet-swap-payment-confirm').click();
  await confirm?.();

  await expect(page.getByTestId('wallet-swap-done-title')).toHaveText('Sent to DFX', { timeout: 240_000 });
  // One payment over exactly the order's amount left the wallet.
  const sends = await sparkSendsSince(accountId, 0);
  expect(sends.map(({ id, status, amount_sat }) => ({ id, status, amount_sat }))).toEqual([
    { id: prepared.id, status: 'published', amount_sat: String(SWAP_SATS) },
  ]);

  // Every order named the two assets wallet-api named and the exact amount, without a transaction; no other swap route
  // of the DFX API was asked.
  expect(orders.length).toBeGreaterThan(0);
  for (const order of orders) {
    expect(order).toEqual({
      sourceAsset: { id: source.dfxAssetId },
      targetAsset: { id: target.dfxAssetId },
      amount: SWAP_BTC,
      exactPrice: true,
    });
  }
  const swapRoutes = requests.filter(({ path }) => path.startsWith('/v1/swap')).map(({ path }) => path);
  expect(new Set(swapRoutes)).toEqual(new Set([SWAP_ORDER]));

  await page.getByTestId('wallet-swap-to-wallet').click();
  await expectDesk(page);
  await expect(page).toHaveURL((url) => url.pathname === '/wallet');
}

test.describe('Swap through DFX of the DFX Web Wallet on the DEV pair', () => {
  test.beforeEach(async () => {
    const { families } = await sparkConfig();
    test.skip(families?.spark !== true, `wallet-api in ${SPARK_ENV} has the spark family off: no Lightning balance`);
  });

  /** The pair of the swap while it is on, undefined while it is off. Read before a wallet opens, which reads it once. */
  async function followedPair(): Promise<Pair | undefined> {
    return (await followSwap()) ? lightningToBitcoin() : undefined;
  }

  /** Funds the wallet and checks the swap in the position wallet-api has. */
  async function checkSwap(wallet: Wallet, pair: Pair | undefined, confirm?: () => Promise<void>): Promise<void> {
    const orders = await answerSwapOrders(wallet.page);
    await receiveFromFaucet(wallet, FUNDS_SATS);
    await expectSparkBalance(wallet.page, FUNDS_SATS);
    if (pair) await swapLightningToBitcoin(wallet, pair, orders, confirm);
    else await expectNoSwap(wallet, orders);
  }

  test('1. a passkey wallet swaps its Lightning balance into Bitcoin, or shows no swap while the feature is off', async ({
    browser,
  }) => {
    test.setTimeout(1_200_000);
    const pair = await followedPair();
    const wallet = await newSparkWallet(browser, 'Swap');
    const stop = keepWalletAwake(wallet.page);
    try {
      await checkSwap(wallet, pair);
    } finally {
      stop();
      await wallet.context.close();
    }
  });

  test('2. an e-mail account does the same with its wallet password', async ({ browser }) => {
    test.setTimeout(1_200_000);
    const emailLogin = (await sparkConfig()).features?.emailPasswordLogin === true;
    const position = `wallet-api:emailPasswordLogin=${emailLogin ? 'on' : 'off'}`;
    test.info().annotations.push({ type: 'switch', description: position });
    test.skip(!emailLogin, `wallet-api in ${SPARK_ENV} has emailPasswordLogin off: there is no e-mail account`);
    const pair = await followedPair();
    const password = 'correct horse battery';
    const wallet = await newEmailWallet(browser, password);
    const stop = keepWalletAwake(wallet.page);
    try {
      await checkSwap(wallet, pair, async () => {
        const prompt = wallet.page.getByRole('dialog', { name: 'Confirm the payment' });
        await expect(prompt).toBeVisible({ timeout: 30_000 });
        await prompt.getByLabel('Password', { exact: true }).fill(password);
        await prompt.getByRole('button', { name: 'Confirm', exact: true }).click();
      });
    } finally {
      stop();
      await wallet.close();
    }
  });
});
