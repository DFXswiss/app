/**
 * The swap through DFX of the DFX Web Wallet (/wallet/swap) against the real wallet-api in DEV of the harness, whose
 * sync service runs the Spark simulator (fixtures/spark.ts): the DEV build of the app on http://localhost:3003.
 *
 * The one switch is wallet-api's feature `dfxSwap` (absent or off: no swap), beside its feature `assetList`, without
 * which no asset of a pair has a name. The case reads both from wallet-api first, records them and checks the app in
 * the position it finds; it is never skipped for the position of `dfxSwap`:
 * - off: a wallet with a Lightning balance shows no entry, /wallet/swap leads to the wallet's home, and the app asks
 *   neither wallet-api for the pairs nor the DFX API for an order; wallet-api itself refuses the pairs;
 * - on: the wallet pays a swap from its Bitcoin only (swapPairs of passkey-swap.ts), and wallet-api names a source
 *   paid over Lightning and a Bitcoin target here, read of the harness's DFX API, which lists no Spark target. So the
 *   app reads the pairs and still offers none: no entry, no page and no order at the DFX API.
 *
 * A swap that is paid is not covered here: the harness's DFX API offers no target for a Bitcoin source. What a green
 * run does not prove is in the reality declaration of docs/test-architecture.md.
 *
 * Owns no route: auth.spec.ts claims /wallet/swap (registry/auth-account.ts).
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { HOSTED } from './fixtures/hosted-wallet';
import { expectDesk } from './fixtures/passkey-wallet';
import {
  expectSparkBalance,
  keepWalletAwake,
  newSparkWallet,
  receiveFromFaucet,
  SPARK_ENV,
  sparkBrowserArgs,
  sparkConfig,
  type SparkWalletPage,
} from './fixtures/spark';
import { waitFor, walletApiAsk, walletApiGet } from './fixtures/wallet-api';

test.use({ launchOptions: { args: sparkBrowserArgs() } });

const FUNDS_SATS = 30_000;

const SWAP_ASSETS = '/v1/wallet/swap/assets';
const SWAP_ORDER = '/v1/swap/paymentInfos';

/** wallet-api syncs DFX's asset list every five minutes; the first read may have met an API that was still starting. */
const PAIRS_TIMEOUT_MS = 330_000;

type SwapAssetEntry = { assetId: string; networkId: string; dfxAssetId: number; payment?: string; login?: string };
type SwapAssets = { updated: string | null; sources: SwapAssetEntry[]; targets: SwapAssetEntry[] };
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

/** What wallet-api names as swappable once its sync service has read DFX's asset list. */
async function swapAssets(): Promise<SwapAssets> {
  return waitFor(
    'wallet-api to name the sources and targets of a swap',
    async () => {
      const { status, body } = await walletApiGet(SWAP_ASSETS, SPARK_ENV);
      expect(status).toBe(200);
      return body as SwapAssets;
    },
    ({ sources, targets }) => sources.length > 0 && targets.length > 0,
    PAIRS_TIMEOUT_MS,
  );
}

/** The bodies of the orders `page` asks the DFX API for; the app must ask for none, so none is answered here. */
async function recordSwapOrders(page: Page): Promise<unknown[]> {
  const orders: unknown[] = [];
  await page.route(
    (url) => url.hostname === HOSTED[SPARK_ENV].apiHost && url.pathname === SWAP_ORDER,
    async (route) => {
      if (route.request().method() === 'PUT') orders.push(route.request().postDataJSON());
      return route.fallback();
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

/** No entry, no page and no order; `on`: wallet-api offers the swap, so the app has read the pairs. */
async function expectNoSwap({ page, requests }: Wallet, orders: unknown[], on: boolean): Promise<void> {
  const { features } = await sparkConfig();
  // 404: a wallet-api that does not know the feature yet. With only `assetList` off, wallet-api still answers the pairs.
  if (features?.dfxSwap !== true) {
    expect([403, 404]).toContain((await walletApiAsk('GET', SWAP_ASSETS, SPARK_ENV)).status);
  }
  const asked = () => requests.filter(({ path }) => path === SWAP_ASSETS).length;
  // On: the entry can only be judged once the app has the pairs it is made of.
  if (on) await expect.poll(asked, { timeout: 60_000 }).toBeGreaterThan(0);
  await expect(page.getByTestId('passkey-swap-entry')).toHaveCount(0);

  await goInWallet(page, '/wallet/swap');
  await expect(page).toHaveURL((url) => url.pathname === '/wallet', { timeout: 30_000 });
  await expectDesk(page);
  await expect(page.getByTestId('wallet-swap-form')).toHaveCount(0);
  await expect(page.getByTestId('passkey-swap-entry')).toHaveCount(0);
  if (!on) expect(asked()).toBe(0);
  expect(orders).toEqual([]);
  expect(requests.filter(({ path }) => path.startsWith('/v1/swap'))).toEqual([]);
}

test.describe('Swap through DFX of the DFX Web Wallet on the DEV pair', () => {
  test.beforeEach(async () => {
    const { families } = await sparkConfig();
    test.skip(families?.spark !== true, `wallet-api in ${SPARK_ENV} has the spark family off: no Lightning balance`);
  });

  test('1. a passkey wallet with a Lightning balance shows no swap: the feature is off, or no source is paid from Bitcoin', async ({
    browser,
  }) => {
    test.setTimeout(1_200_000);
    const on = await followSwap();
    if (on) {
      // The premise of the on position: every source the harness names is paid over Lightning or Spark, or has no
      // target the wallet receives. A Bitcoin source with a Spark target would be a pair, and this case says so.
      const { sources, targets } = await swapAssets();
      const payable = sources.filter(({ payment }) => payment === 'bitcoin');
      const receivable = targets.filter(({ login }) => login === 'spark' || login === 'bitcoin');
      const pairs = payable.flatMap((source) => receivable.filter((target) => target.assetId !== source.assetId));
      expect(pairs, 'the harness names a pair the wallet pays from Bitcoin: cover its payment here').toEqual([]);
    }
    const wallet = await newSparkWallet(browser, 'Swap');
    const stop = keepWalletAwake(wallet.page);
    try {
      const orders = await recordSwapOrders(wallet.page);
      await receiveFromFaucet(wallet, FUNDS_SATS);
      await expectSparkBalance(wallet.page, FUNDS_SATS);
      await expectNoSwap(wallet, orders, on);
    } finally {
      stop();
      await wallet.context.close();
    }
  });
});
