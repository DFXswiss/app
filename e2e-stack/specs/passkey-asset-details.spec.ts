/**
 * The details page of an asset of the passkey wallet (/wallet/asset/:asset) against the real wallet-api: its price, the
 * chart with the change over a period, and the customer's position with the share per network, for a PRF account and a
 * password account alike.
 *
 * The page reads GET /v1/wallet/assets/:asset/price and .../price/history (DFXswiss/wallet-api#422) and .../position (a
 * later pull request of wallet-api). The cases follow the wallet-api in the stack and never skip: a route it does not
 * serve is refused with 404 without the code AssetNotFound, and then the page says that the price or the position is not
 * available, never zero; a route it serves is shown as wallet-api answers it. The positions are recorded on the case.
 *
 * They run on the isolated loc build of the app (compose.yml frontend-locdev) against wallet-api of DEV's profile
 * (wallet-api-locdev), which serves PRF and password accounts. The coin the harness can pay is Bitcoin on regtest, whose
 * asset key is test:BTC: a coin of a test network never counts as BTC.
 *
 * What the tests plant: nothing in wallet-api. The starting state is a payment from the funding wallet of the regtest
 * chain to the address the wallet shows, and the block the test mines.
 *
 * Owns /wallet/asset/:asset (registry/auth-account.ts).
 *
 * Not covered here: a stale or unknown price, a price of a contract and a position over several networks (the harness
 * produces none of them); the unit tests and the visual gate show them with answers of the contract.
 */

import type { Page, Response } from '@playwright/test';
import { expect, test } from './fixtures';
import { openInApp } from './fixtures/business-history';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import { passwordWalletOn, registerPasswordWallet } from './fixtures/password-wallet';
import {
  backToDesk,
  expectDesk,
  installPrfAuthenticator,
  openReceiveAddress,
  registerWallet,
  SIGN_IN,
} from './fixtures/passkey-wallet';
import { blockCount, mineBlocks, payTo } from './fixtures/regtest';
import { setPriceMockMode, waitForChainTip, waitForSyncJobSuccess, walletApiGet } from './fixtures/wallet-api';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** The isolated loc build on DEV's wallet-api profile. */
const ENV = 'locdev';

/** The asset key of the regtest coin. */
const TEST_BTC = 'test:BTC';

type PriceAnswer = { state: string; chf: number | null };
type HistoryAnswer = { points: unknown[]; change: object | null };
type PositionAnswer = { state: string; amount: string | null; value: number | null; networks: { network: string }[] };

/** Whether the wallet-api in the stack serves a route of an asset, recorded on the running case. */
async function serves(route: 'price' | 'price/history' | 'position'): Promise<boolean> {
  const { status, body } = await walletApiGet(
    `/v1/wallet/assets/${encodeURIComponent(TEST_BTC)}/${route}?currency=chf&period=1w`,
    ENV,
  );
  const code = (body as { code?: string } | null)?.code;
  // The position needs a session: 401 proves the route. A 404 with AssetNotFound is an answer of the route too.
  const served = status !== 404 || code === 'AssetNotFound';
  if (served) expect(status, `${route} of ${TEST_BTC}`).toBe(route === 'position' ? 401 : 200);
  test.info().annotations.push({ type: 'route', description: `wallet-api:${route}=${served ? 'served' : 'missing'}` });
  return served;
}

/** The answer the page itself gets for a route of an asset. */
function answerOf(page: Page, asset: string, route: string): Promise<Response> {
  return page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      decodeURIComponent(new URL(response.url()).pathname) === `/v1/wallet/assets/${asset}/${route}`,
    { timeout: 30_000 },
  );
}

/** Opens the page of an asset inside the running app and gives the answers it got. */
async function openAsset(page: Page, asset: string) {
  const [price, history, position] = await Promise.all([
    answerOf(page, asset, 'price'),
    answerOf(page, asset, 'price/history'),
    answerOf(page, asset, 'position'),
    openInApp(page, `/wallet/asset/${encodeURIComponent(asset)}`),
  ]);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  return { price, history, position };
}

function fact(page: Page, label: string) {
  return page
    .getByTestId('passkey-asset-position')
    .locator('dl > div')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('dd');
}

/** Pays the open wallet and checks every part of the page against the answers of wallet-api. */
async function checkAssetPage(page: Page): Promise<void> {
  const served = {
    price: await serves('price'),
    history: await serves('price/history'),
    position: await serves('position'),
  };
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  await payTo(address, 100_000);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, ENV);
  await waitForSyncJobSuccess('portfolio', undefined, ENV);

  // Every request while the page shows goes to the app itself or to the API that forwards to wallet-api, to no other host.
  const origins = new Set<string>();
  page.on('request', (request) => {
    const onPage = new URL(page.url()).pathname.startsWith('/wallet/asset/');
    if (onPage && /^https?:/.test(request.url())) origins.add(new URL(request.url()).origin);
  });
  const { price, history } = await openAsset(page, TEST_BTC);
  const api = new URL(price.url()).origin;

  if (served.price) {
    const answer = (await price.json()) as PriceAnswer;
    const shown = page.getByTestId('passkey-asset-price');
    await expect(shown).toHaveAttribute('data-state', answer.state);
    // The price mock answers 72 514.31 CHF per BTC.
    if (answer.chf === null) await expect(shown).toHaveText('Price not known');
    else await expect(shown).toHaveText(/^CHF 72\D?514\.31$/);
  } else {
    expect(price.status()).toBe(404);
    await expect(page.getByText('The price is not available yet.', { exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-asset-price')).toHaveCount(0);
  }

  if (served.history) {
    const answer = (await history.json()) as HistoryAnswer;
    await expect(page.getByTestId('passkey-asset-chart')).toHaveCount(answer.points.length > 0 ? 1 : 0);
    await expect(page.getByTestId('passkey-asset-chart-empty')).toHaveCount(answer.points.length > 0 ? 0 : 1);
    if (answer.change) await expect(page.getByTestId('passkey-asset-change')).toContainText('%');
    const month = answerOf(page, TEST_BTC, 'price/history');
    await page.getByRole('button', { name: '1M', exact: true }).click();
    expect(new URL((await month).url()).searchParams.get('period')).toBe('1m');
    await expect(page.getByRole('button', { name: '1M', exact: true })).toHaveAttribute('aria-pressed', 'true');
  } else {
    expect(history.status()).toBe(404);
    await expect(page.getByTestId('passkey-asset-chart-error')).toHaveText('Chart not available');
  }

  const section = page.getByTestId('passkey-asset-position');
  if (served.position) {
    // Opened again until the sync service has valued the payment: 100 000 sats at 72 514.31 CHF/BTC = 72.51 CHF.
    await expect(async () => {
      await openInApp(page, '/wallet');
      await expectDesk(page);
      const { position } = await openAsset(page, TEST_BTC);
      const answer = (await position.json()) as PositionAnswer;
      expect(answer).toMatchObject({ state: 'synced', amount: '100000', value: 72.51 });
      await expect(section.getByTestId('passkey-asset-network')).toHaveCount(answer.networks.length, {
        timeout: 5_000,
      });
    }).toPass({ timeout: 180_000, intervals: [2_000] });
    await expect(fact(page, 'Balance')).toHaveText('0.001 BTC');
    await expect(fact(page, 'Value')).toHaveText('CHF 72.51');
    await expect(section.getByTestId('passkey-asset-network').filter({ hasText: '100.00 %' })).toHaveCount(1);
  } else {
    await expect(section).toContainText('Your position is not available at the moment.');
    await expect(section).not.toContainText(/\d/);
  }

  expect([...origins].filter((origin) => origin !== api && origin !== new URL(page.url()).origin)).toEqual([]);
  // The one way back of the page.
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectDesk(page);
  await expect(page).toHaveURL(/\/wallet\/?(\?.*)?$/);
}

test.describe('The details page of an asset with wallet-api', () => {
  test.beforeEach(async () => setPriceMockMode('ok'));

  test('/wallet/asset/:asset opened directly asks for the passkey and stays on its URL', async ({ page }) => {
    await allowHostedNames(page);
    await installPrfAuthenticator(page);
    const origin = await ensureLocalBuildPage(ENV);
    await page.goto(`${origin}/wallet/asset/BTC?lang=en`);
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    expect(new URL(page.url()).pathname).toBe('/wallet/asset/BTC');
    await expect(page.getByTestId('passkey-asset-price')).toHaveCount(0);
  });

  test('shows a PRF account the price, the chart and the position of its coin as wallet-api answers them', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    await allowHostedNames(page);
    await installPrfAuthenticator(page);
    await openWalletAt(page, await ensureLocalBuildPage(ENV));
    await registerWallet(page, 'E2E asset page wallet');
    await checkAssetPage(page);
  });

  test('shows a password account the same page', async ({ page }) => {
    test.setTimeout(600_000);
    if (!(await passwordWalletOn(page))) return;
    await registerPasswordWallet(page, 'E2E asset page password wallet');
    await checkAssetPage(page);
  });
});
