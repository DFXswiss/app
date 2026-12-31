/**
 * Passkey wallet portfolio against the real wallet-api: the total balance chart and the asset list of the desk
 * (wallet-api's feature `portfolioHistory`, its only switch), end to end. The real frontend, wallet-api with its own
 * Postgres, its sync service (job `portfolio`, which pre-computes balances, values and the value history), the asset
 * registry, the price mock, and a Bitcoin regtest chain. The device is a Chromium virtual authenticator with the PRF
 * extension, so the wallet is registered and opened by real WebAuthn ceremonies.
 *
 * Since DFXswiss/wallet-api#218 a ready Spark wallet is a holding of the portfolio, valued as mainnet BTC and so not a
 * test value, and wallet-api's total never adds a test coin to real money (countedHoldings,
 * src/portfolio/portfolio-model.ts of DFXswiss/wallet-api). So the total of an account is the regtest coin's test value
 * only while the account has no Spark holding. That holding appears once the desk opens the Spark wallet and the sync
 * service stores its balance.
 *
 * The cases whose subject is the total, the chart and the asset list need an account without a Spark holding. They run
 * on the loc pair, the loc app of this harness (http://localhost:3001) against the wallet-api of the loc build, and
 * follow the switches of that wallet-api (src/config/environments/<environment>.ts of DFXswiss/wallet-api, read from its
 * GET /v1/wallet/config): `portfolioHistory` and `assetList` must be on, and the spark family (`walletFamilies.spark`)
 * off, since a Spark holding leaves the regtest coin out of the total. They record the positions and skip with the
 * reason otherwise (totalCaseSwitches). The first case checks, while both features are on, that wallet-api there
 * answers the portfolio routes. Their stored holdings prove that the account has no Spark holding.
 *
 * One case is about the Spark holding itself and runs on DEV's profile: the isolated loc build (compose.yml
 * frontend-locdev, http://localhost:3005) against wallet-api-locdev behind front-api-locdev (compose.yml, "The isolated
 * loc build on DEV's wallet-api profile"). It follows the switches it needs there: the spark family, portfolioHistory
 * and assetList. While one is off it skips with the reason. While all are on, the desk opens the account's Spark wallet,
 * and with a ready, empty Spark wallet the total reads 0.00 CHF while the regtest coin's row keeps its value.
 *
 * It uses the fixtures of the wallet-api harness (fixtures/passkey-wallet.ts, fixtures/regtest.ts,
 * fixtures/wallet-api.ts, fixtures/hosted-wallet.ts) and the services of both pairs (wallet-api, wallet-sync,
 * wallet-db, front-api, wallet-link and frontend of the loc pair; wallet-api-locdev, wallet-sync-dev with its Spark
 * simulator, front-api-locdev and frontend-locdev; the price mock, bitcoind and electrs). It needs a wallet-api in the
 * stack (the head of the chosen branch, or the `wallet_api` input of the Full-stack E2E workflow, CONTRIBUTING.md
 * "Tests on demand") that has DFXswiss/wallet-api#87 (the portfolio routes and the job), DFXswiss/wallet-api#417 (the
 * balance per asset, `holdings`; without it the desk says "Assets not available"), and for the Spark case
 * DFXswiss/wallet-api#218.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: nothing in wallet-api. The starting state is a payment from the funding wallet of the
 * regtest chain to the address the wallet shows, and the blocks the test mines. Outcomes are checked on the screen
 * first, then where the sync service left them: the portfolio tables of wallet-api. Two cases take wallet-api away: an
 * outage (wallet-link cut, front-api's 503), which the desk answers with the last synced state read-only (switch
 * `walletOfflineView`), and a refusal of wallet-api itself (the account's budget of portfolio requests used up with the
 * page's own request, 429 PortfolioRateLimited), which the desk answers with "Chart not available" and "Assets not
 * available".
 *
 * The three cases that pay a wallet of the loc pair are declared only for the test switch set, which holds every switch
 * on: a build of another set refuses the regtest chain on the loc app as a hosted build does (CONTRIBUTING.md, "The
 * switch set of a run"). The case of wallet-api's routes, which opens no page, and the Spark case, whose wallet is
 * on the isolated loc build, run with every set.
 *
 * Not covered here: the syncing state of a new account (it lasts until the next run of the `portfolio` job, at most
 * 30 seconds, so a screen check of it would race the job), a stale answer (it needs the job or the chain tip to stop
 * for two minutes), Ethereum assets (no case here holds one), and a Spark wallet with a balance (no case here funds a
 * Spark wallet). The unit
 * tests and the visual gate show these states with answers of the contract.
 *
 * Not covered either, and no case is written for it yet: the EUR and CHF balances of a linked DFX account (assets
 * fiat:EUR and fiat:CHF of the source fiat, DFXswiss/wallet-api#119). Such a case needs wallet-api's switches
 * fiatBalances and dfxHistory on (src/config/environments/<environment>.ts of DFXswiss/wallet-api) and a linked DFX account with fiat balances in
 * the harness's API, which the harness cannot produce today; only the unit tests passkey-portfolio.test.ts and
 * passkey-asset-list.test.tsx and the visual state passkey-home-fiat of e2e/passkey-wallet-states.spec.ts (fixture
 * fiat) check those rows, against fixtures; none of them is a real test.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { runSwitchSet } from './fixtures/feature-switches';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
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
  waitFor,
  waitForChainTip,
  waitForSyncJobSuccess,
  walletAccountOfCredential,
  walletApiGet,
  walletDb,
  whileWalletApiUnreachable,
  type WalletApiEnv,
} from './fixtures/wallet-api';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build of the Spark case
// calls its local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** The loc pair: the loc app and the wallet-api of the loc build; its cases of the total follow its spark family. */
const ENV = 'loc' satisfies WalletApiEnv;

/** DEV's profile behind the isolated loc build: the Spark case. */
const SPARK_ENV = 'locdev' satisfies WalletApiEnv;

/** The job of wallet-api's sync service that pre-computes the portfolio (DFXswiss/wallet-api#87). */
const PORTFOLIO_JOB = 'portfolio';

/** The registry asset of the regtest coin, the `assetId` of the portfolio. */
const REGTEST_BTC = 'BitcoinRegtest:BTC';

function assetList(page: Page) {
  return page.getByRole('region', { name: 'Your assets' });
}

function assetRow(page: Page, balance: string) {
  return assetList(page).getByTestId('passkey-asset-row').filter({ hasText: balance });
}

/** The portfolio chart; its accessible name ends with the last value, which equals the total. */
function portfolioChart(page: Page, period: string, end: RegExp) {
  return page.getByRole('img', { name: new RegExp(`^Total balance over ${period}: from .+ to ${end.source}\\.$`) });
}

/**
 * Closes Settings with Escape, as a visitor does, and waits until it is gone. While an action of the desk runs (here
 * Reload data) the desk keeps the sheet open and ignores the close (passkey-desk.tsx, requestCloseSheet), so Escape is
 * pressed again until the sheet closes; a later click on the desk would otherwise land on the sheet's backdrop.
 */
async function closeSettings(page: Page): Promise<void> {
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden({ timeout: 1_000 });
  }).toPass({ timeout: 60_000 });
}

/**
 * Registers a new wallet on the build of `env` (the loc app for the loc pair, the isolated loc build for DEV's profile),
 * pays `sats` to its receive address, confirms the payment and returns the account id and that address.
 */
async function paidWallet(
  page: Page,
  name: string,
  sats: number,
  env: typeof ENV | typeof SPARK_ENV = ENV,
): Promise<{ accountId: string; address: string }> {
  if (env === SPARK_ENV) await allowHostedNames(page);
  const device = await installPrfAuthenticator(page);
  if (env === SPARK_ENV) await openWalletAt(page, await ensureLocalBuildPage(SPARK_ENV));
  else await openWallet(page);
  await registerWallet(page, name);
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    `wallet-api (${env}) to store the passkey`,
    () => walletAccountOfCredential(credentialId, env),
    (row) => row !== undefined,
  );

  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  await payTo(address, sats);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, env);
  return { accountId: account!.wallet_account_id, address };
}

/** The switches of wallet-api the cases of this file follow. */
type PortfolioSwitch = 'families.spark' | 'features.portfolioHistory' | 'features.assetList';

/**
 * The positions of the switches this file follows in the wallet-api of `env`, read from its GET /v1/wallet/config (the
 * families unchanged, the effective features) and recorded on the running case (`wallet-api:<name>=on|off`).
 */
async function portfolioSwitches(env: typeof ENV | typeof SPARK_ENV): Promise<Record<PortfolioSwitch, boolean>> {
  const config = await walletApiGet('/v1/wallet/config', env);
  expect(config.status).toBe(200);
  const { families, features } = config.body as {
    families?: Record<string, unknown>;
    features?: Record<string, unknown>;
  };
  const positions: Record<PortfolioSwitch, unknown> = {
    'families.spark': families?.spark,
    'features.portfolioHistory': features?.portfolioHistory,
    'features.assetList': features?.assetList,
  };
  for (const [name, value] of Object.entries(positions)) {
    expect(typeof value, `wallet-api ${env} names ${name} in GET /v1/wallet/config`).toBe('boolean');
    test.info().annotations.push({ type: 'switch', description: `wallet-api:${name}=${value ? 'on' : 'off'}` });
  }
  return positions as Record<PortfolioSwitch, boolean>;
}

/**
 * Skips the running case with the reason while a switch it needs is not in the position it needs (`needed`: the
 * position per switch, from portfolioSwitches).
 */
function skipUnless(
  env: typeof ENV | typeof SPARK_ENV,
  positions: Record<PortfolioSwitch, boolean>,
  needed: Partial<Record<PortfolioSwitch, boolean>>,
  why = '',
): void {
  const wrong = (Object.entries(needed) as [PortfolioSwitch, boolean][])
    .filter(([name, on]) => positions[name] !== on)
    .map(([name]) => `${name} ${positions[name] ? 'on' : 'off'}`);
  test.skip(wrong.length > 0, `wallet-api in ${env} has ${wrong.join(', ')}${why}`);
}

/**
 * For a case of the loc pair whose subject is the total, the chart and the asset list: it needs the portfolio
 * (portfolioHistory) and the asset registry (assetList) on, and an account without a Spark holding, so the spark family
 * off: while it is on the desk opens the account's Spark wallet, whose holding leaves the regtest coin out of the total
 * (the Spark case below proves that). Records the positions and skips with the reason otherwise.
 */
async function totalCaseSwitches(): Promise<void> {
  skipUnless(
    ENV,
    await portfolioSwitches(ENV),
    { 'families.spark': false, 'features.portfolioHistory': true, 'features.assetList': true },
    ' (a Spark holding leaves the regtest coin out of the total; the portfolio and the asset registry must be on)',
  );
}

/** Declares a case whose wallet is paid on the loc app: only a build of the test switch set serves its regtest chain
 * (CONTRIBUTING.md, "The switch set of a run"); elsewhere none. */
const it: (title: string, body: Parameters<typeof test>[2]) => void =
  runSwitchSet() === 'test' ? test : () => undefined;

test.describe('Passkey wallet portfolio with wallet-api', () => {
  // A test that timed out inside whileWalletApiUnreachable may not have reached its finally; every test starts
  // with wallet-api reachable and the price source answering.
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    await setWalletApiReachable(true, SPARK_ENV);
    await setPriceMockMode('ok');
  });

  test('wallet-api in the stack has the asset registry and the portfolio on', async () => {
    // The check follows both switches of the loc pair's wallet-api and skips with the reason while one is off.
    skipUnless(ENV, await portfolioSwitches(ENV), { 'features.portfolioHistory': true, 'features.assetList': true });
    // The registry is public; a portfolio route checks its switch before the session (403 WalletFeatureDisabled
    // when off), so without a session it answers 401 only while the switch is on.
    const registry = await walletApiGet('/v1/wallet/assets', ENV);
    expect(registry.status).toBe(200);
    expect((registry.body as { assets: { id: string }[] }).assets.map((asset) => asset.id)).toContain(REGTEST_BTC);
    for (const path of ['/v1/wallet/portfolio?currency=chf', '/v1/wallet/portfolio/history?currency=chf&period=1w']) {
      const answer = await walletApiGet(path, ENV);
      expect(answer.status, path).toBe(401);
      expect((answer.body as { code?: string }).code, path).toBe('SessionRequired');
    }
  });

  it('a paid wallet shows its total balance chart and its assets from the pre-computed portfolio', async ({ page }) => {
    test.setTimeout(600_000);
    await totalCaseSwitches();
    const { accountId } = await paidWallet(page, 'E2E portfolio wallet', 100_000);
    await waitForSyncJobSuccess(PORTFOLIO_JOB, undefined, ENV);

    // The asset list names the coin with the balance and value the sync service computed: 100 000 sats at the
    // price mock's 72 514.31 CHF/BTC = 72.51 CHF.
    const row = assetRow(page, '0.001 BTC');
    await reloadUntilShown(page, row.filter({ hasText: /CHF\s?72\.51/ }), 180_000);
    await expect(row).toHaveAttribute('data-state', 'synced');
    await expect(assetList(page).getByTestId('passkey-asset-row')).toHaveCount(1);

    // The chart draws the account's value history of the default period and ends at the total on the card.
    const chart = portfolioChart(page, '1W', /CHF 72\.51/);
    await expect(chart).toBeVisible({ timeout: 30_000 });
    await expect(chart).toHaveAttribute('data-state', 'synced');
    await expect(
      page.getByRole('button', { name: /^Total balance 72 \.51 CHF Test value at the Bitcoin price$/ }),
    ).toBeVisible();
    await expect(page.getByTestId('passkey-portfolio-note')).toHaveCount(0);

    // The wallet's receive address is no section of its own: it is inside the coin's row, collapsed at first. It is the
    // address Receive shows now (the receive index wallet-api answered last), which moves past the address paid above
    // once the wallet received there, so the case reads it from Receive.
    const receiving = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await expect(page.getByRole('button', { name: 'Show wallet' })).toHaveCount(0);
    await expect(page.getByText('Addresses', { exact: true })).toHaveCount(0);
    const toggle = row.getByRole('button', { name: /^Test Bitcoin/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const panel = page.getByTestId('passkey-asset-address');
    await expect(panel).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // The network the balance is on stands only here, in the details of the asset.
    const network = row.getByTestId('passkey-asset-network');
    await expect(network).toHaveCount(1);
    await expect(network).toHaveAttribute('data-network', 'BitcoinRegtest');
    await expect(network).toContainText('0.001 BTC');
    // The glass design shows the whole address in groups of four, the other one shortens it and has it whole as title.
    const shown = row.getByTestId('passkey-asset-address').locator('p').first();
    await expect(shown).toBeVisible();
    const address = (await shown.getAttribute('title')) ?? (await shown.innerText());
    expect(address.replace(/\s/g, '')).toBe(receiving);
    // Copy puts that address on the clipboard.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await row.getByRole('button', { name: /^Copy address / }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Address copied' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(receiving);
    await toggle.click();
    // The glass design keeps the folded panel in the page, hidden.
    await expect(panel).toBeHidden();

    // Where the sync service left it: the holding and the total of the account in wallet-api's database.
    const holdings = await walletDb<{ asset_id: string; state: string; balance: string; value_chf: number }>(
      `SELECT asset_id, state, balance::text AS balance, value_chf FROM portfolio_holding WHERE wallet_account_id = $1`,
      [accountId],
      ENV,
    );
    expect(holdings).toEqual([{ asset_id: REGTEST_BTC, state: 'synced', balance: '100000', value_chf: 72.51 }]);
    const [stored] = await walletDb<{ total_chf: number }>(
      `SELECT total_chf FROM portfolio_account WHERE wallet_account_id = $1`,
      [accountId],
      ENV,
    );
    expect(stored.total_chf).toBe(72.51);

    // Another period: wallet-api answers its own history, which still ends at the total.
    const periods = page.getByRole('group', { name: 'Period' });
    await periods.getByRole('button', { name: '1D', exact: true }).click();
    await expect(periods.getByRole('button', { name: '1D', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(portfolioChart(page, '1D', /CHF 72\.51/)).toBeVisible({ timeout: 30_000 });

    // Another currency: the same holding valued in EUR (77 810.20 EUR/BTC), in the list, the chart and the card.
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Display');
    await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'EUR', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(row.filter({ hasText: /€\s?77\.81/ })).toBeVisible({ timeout: 30_000 });
    await expect(portfolioChart(page, '1D', /€\s?77\.81/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: /^Total balance 77 \.81 €/ })).toBeVisible();
  });

  // walletOfflineView (CONTRIBUTING.md, "Feature configuration"; on in the test switch set, the only one this case is
  // declared for): a load that cannot reach wallet-api (front-api's 503 `wallet-api unavailable`) shows the last synced state read-only instead of the desk, so an outage never shows
  // "Chart not available"; that sentence is the answer to a refusal of wallet-api itself (next case).
  it('while wallet-api is unreachable the desk shows the last synced portfolio read-only, and Try again brings chart and assets back', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    await totalCaseSwitches();
    await paidWallet(page, 'E2E portfolio outage wallet', 50_000);
    await waitForSyncJobSuccess(PORTFOLIO_JOB, undefined, ENV);
    // 50 000 sats at 72 514.31 CHF/BTC.
    await reloadUntilShown(page, assetRow(page, '0.0005 BTC').filter({ hasText: /CHF\s?36\.26/ }), 180_000);
    await expect(portfolioChart(page, '1W', /CHF 36\.26/)).toBeVisible({ timeout: 30_000 });

    const offline = page.getByTestId('passkey-offline-desk');
    const notice = offline.getByTestId('passkey-offline');
    await whileWalletApiUnreachable(async () => {
      // The visitor reloads the data: wallet-api cannot be reached, so the desk shows the state of the last sync,
      // read-only and marked as such, and no value it does not have: no chart, the asset and the total of that sync.
      await page.getByRole('button', { name: 'Settings' }).click();
      await openSettingsGroup(page, 'Help');
      await page.getByRole('button', { name: 'Reload data' }).click();
      await expect(offline).toBeVisible({ timeout: 30_000 });
      await expect(notice.getByText(/^Last synchronized on .+/)).toBeVisible();
      await expect(notice).toContainText('You are offline. Sending, receiving and changes need a connection.');
      await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
      await expect(page.getByRole('img', { name: /^Total balance over/ })).toHaveCount(0);
      await expect(page.getByTestId('passkey-portfolio-error')).toHaveCount(0);
      await expect(assetList(page).getByTestId('passkey-asset-row')).toHaveCount(1);
      await expect(assetRow(page, '0.0005 BTC').filter({ hasText: /CHF\s?36\.26/ })).toBeVisible();
      await expect(page.getByRole('button', { name: /^Total balance 36 \.26 CHF/ })).toBeVisible();

      // Try again while wallet-api is still away keeps the read-only state.
      await notice.getByRole('button', { name: 'Try again' }).click();
      await expect(notice.getByRole('button', { name: 'Try again' })).toBeEnabled({ timeout: 30_000 });
      await expect(offline).toBeVisible();
      await expect(page.getByRole('img', { name: /^Total balance over/ })).toHaveCount(0);
    }, ENV);

    // The desk's live updates reload it on every wallet-api event, on each `ready` of the stream, every 60 s while the
    // stream is down, when the window gets the focus and when the tab becomes visible again; the stream survives the outage switch and no event follows it, so none of them is bound to
    // come before the visitor: once wallet-api answers again, the visitor taps Try again and the desk draws the same
    // values from wallet-api.
    await notice.getByRole('button', { name: 'Try again' }).click();
    await expect(offline).toHaveCount(0, { timeout: 30_000 });
    await expect(portfolioChart(page, '1W', /CHF 36\.26/)).toBeVisible({ timeout: 30_000 });
    await expect(portfolioChart(page, '1W', /CHF 36\.26/)).toHaveAttribute('data-state', 'synced');
    await expect(assetRow(page, '0.0005 BTC').filter({ hasText: /CHF\s?36\.26/ })).toBeVisible({ timeout: 30_000 });
    await expect(assetList(page).getByTestId('passkey-asset-row')).toHaveCount(1);
    await expect(page.getByTestId('passkey-portfolio-error')).toHaveCount(0);
    await expect(assetList(page).getByTestId('passkey-assets-error')).toHaveCount(0);
  });

  it('chart and asset list say they are not available while wallet-api refuses the portfolio, and come back on a reload', async ({
    page,
  }) => {
    // The waits of the outage case plus up to 61 s until the page's own portfolio requests left wallet-api's window.
    test.setTimeout(660_000);
    await totalCaseSwitches();
    // The times of the page's own portfolio requests (both portfolio routes), until the loop below starts.
    const ownPortfolioRequests: number[] = [];
    let recordOwn = true;
    page.on('request', (request) => {
      if (recordOwn && new URL(request.url()).pathname.startsWith('/v1/wallet/portfolio'))
        ownPortfolioRequests.push(Date.now());
    });
    await paidWallet(page, 'E2E portfolio refused wallet', 50_000);
    await waitForSyncJobSuccess(PORTFOLIO_JOB, undefined, ENV);
    // The page's own portfolio request, as the desk sends it on a reload of the data.
    const portfolioRequest = page.waitForRequest(
      (request) => request.method() === 'GET' && new URL(request.url()).pathname === '/v1/wallet/portfolio',
      { timeout: 180_000 },
    );
    await reloadUntilShown(page, assetRow(page, '0.0005 BTC').filter({ hasText: /CHF\s?36\.26/ }), 180_000);
    await expect(portfolioChart(page, '1W', /CHF 36\.26/)).toBeVisible({ timeout: 30_000 });
    const sample = await portfolioRequest;
    const headers = await sample.allHeaders();

    // wallet-api's limiter is a sliding window that records only the requests it allows. The page's own portfolio
    // requests (the desk load, each Reload data above, each reload of the live updates) would sit in it next to the
    // loop's: one of them leaving the window between the loop's end and the Reload data below would free a slot, and
    // that reload would get 200. So the loop starts only once the last of them is more than a minute old, and the
    // window holds the loop's alone.
    for (;;) {
      const quietUntil = Math.max(...ownPortfolioRequests) + 61_000;
      if (Date.now() >= quietUntil) break;
      await page.waitForTimeout(quietUntil - Date.now());
    }
    recordOwn = false;

    // The account uses up wallet-api's budget of portfolio requests (60 a minute per account, both portfolio routes
    // together): wallet-api answers 429 PortfolioRateLimited, a refusal of its own, not an outage. The requests leave
    // the page to the same address as its own do.
    const status = await page.evaluate(
      async ({ url, authorization }) => {
        let last = 0;
        for (let attempt = 0; attempt < 80 && last !== 429; attempt++) {
          last = (await fetch(url, { headers: { authorization } })).status;
        }
        return last;
      },
      { url: sample.url(), authorization: headers.authorization },
    );
    expect(status).toBe(429);

    // The visitor reloads the data: the account answers, the portfolio does not, so the screen says so instead of
    // showing a value it does not have.
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Reload data' }).click();
    await closeSettings(page);
    await expect(page.getByTestId('passkey-offline-desk')).toHaveCount(0);
    await expect(page.getByTestId('passkey-portfolio-error')).toHaveText('Chart not available', { timeout: 30_000 });
    await expect(assetList(page).getByTestId('passkey-assets-error')).toHaveText('Assets not available');
    await expect(page.getByRole('img', { name: /^Total balance over/ })).toHaveCount(0);
    await expect(assetList(page).getByTestId('passkey-asset-row')).toHaveCount(0);
    await expect(page.getByText('PortfolioRateLimited')).toHaveCount(0);

    // A minute later wallet-api answers again: the visitor reloads the data and the desk draws the same values.
    await page.waitForTimeout(61_000);
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expect(page.getByText('Data reloaded.')).toBeVisible({ timeout: 30_000 });
    await closeSettings(page);
    await expect(portfolioChart(page, '1W', /CHF 36\.26/)).toBeVisible({ timeout: 30_000 });
    await expect(assetRow(page, '0.0005 BTC').filter({ hasText: /CHF\s?36\.26/ })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('passkey-portfolio-error')).toHaveCount(0);
    await expect(assetList(page).getByTestId('passkey-assets-error')).toHaveCount(0);
  });

  // While DEV's profile has the spark family on, the desk opens the account's Spark wallet with the wallet. Once the
  // sync service has stored its balance, that wallet is a holding of the portfolio (DFXswiss/wallet-api#218: asset Spark:BTC, valued as
  // mainnet BTC, so no test value), and the total never adds a test coin to real money (countedHoldings).
  test("on DEV's profile a ready, empty Spark wallet makes the total 0.00 CHF, while the test coin's row keeps its value", async ({
    page,
  }) => {
    test.setTimeout(600_000);
    // The switches this case needs, followed as wallet-api of DEV's profile runs them (GET /v1/wallet/config: the
    // families and the effective features) and recorded on the case; while one is off the case skips with the reason.
    skipUnless(SPARK_ENV, await portfolioSwitches(SPARK_ENV), {
      'families.spark': true,
      'features.portfolioHistory': true,
      'features.assetList': true,
    });

    const { accountId } = await paidWallet(page, 'E2E portfolio Spark wallet', 100_000, SPARK_ENV);
    // The Spark wallet the desk opened: ready, with its balance stored, and empty.
    await waitFor(
      'the sync service of DEV to store the ready, empty Spark wallet',
      () =>
        walletDb<{ status: string; balance: string | null }>(
          `SELECT status, balance_sats::text AS balance FROM spark_wallet_state WHERE wallet_account_id = $1`,
          [accountId],
          SPARK_ENV,
        ),
      (rows) => rows.length === 1 && rows[0].status === 'ready' && rows[0].balance === '0',
      180_000,
    );
    // The portfolio job has valued both holdings: the regtest coin as a test value, the Spark wallet as real money.
    const holdings = await waitFor(
      'the portfolio job of DEV to value the coin and the Spark wallet',
      () =>
        walletDb<{
          asset_id: string;
          source: string;
          state: string;
          balance: string;
          test_value: boolean;
          value_chf: number;
        }>(
          `SELECT asset_id, source, state, balance::text AS balance, test_value, value_chf FROM portfolio_holding
           WHERE wallet_account_id = $1 ORDER BY asset_id`,
          [accountId],
          SPARK_ENV,
        ),
      // Not just any synced snapshot: the one after the payment, with the coin's balance and value and the empty
      // Spark wallet valued.
      (rows) =>
        rows.length === 2 &&
        rows.every((row) => row.state === 'synced') &&
        rows.some((row) => row.asset_id === REGTEST_BTC && row.balance === '100000' && row.value_chf === 72.51) &&
        rows.some((row) => row.asset_id === 'Spark:BTC' && row.balance === '0'),
      180_000,
    );
    expect(holdings).toEqual([
      {
        asset_id: REGTEST_BTC,
        source: 'chain',
        state: 'synced',
        balance: '100000',
        test_value: true,
        value_chf: 72.51,
      },
      { asset_id: 'Spark:BTC', source: 'spark', state: 'synced', balance: '0', test_value: false, value_chf: 0 },
    ]);

    // The card: the total of the real holdings alone, 0.00 CHF, without the test-value hint. The coin's row keeps its
    // value: 100 000 sats at the price mock's 72 514.31 CHF/BTC = 72.51 CHF.
    await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 0 \.00 CHF$/ }), 180_000);
    const testValueTotal = page.getByRole('button', { name: /^Total balance .*Test value at the Bitcoin price$/ });
    await expect(testValueTotal).toHaveCount(0);
    const coinRow = assetList(page)
      .locator('[data-testid="passkey-asset-row"][data-asset="test:BTC"]')
      .filter({ hasText: '0.001 BTC' });
    await expect(coinRow.filter({ hasText: /CHF\s?72\.51/ })).toBeVisible({ timeout: 30_000 });
    await expect(coinRow).toHaveAttribute('data-state', 'synced');
    // One row per asset: the test coin and the real Bitcoin, whose balance is the Spark wallet's. Its network stands in
    // its details, and the desk has no Lightning balance beside the list.
    await expect(assetList(page).getByTestId('passkey-asset-row')).toHaveCount(2);
    const bitcoinRow = assetList(page).locator('[data-testid="passkey-asset-row"][data-asset="BTC"]');
    await expect(bitcoinRow.getByTestId('passkey-asset-value')).toContainText('0 BTC');
    await expect(bitcoinRow).not.toContainText('Spark');
    await expect(page.getByTestId('passkey-spark-balance')).toHaveCount(0);
    await bitcoinRow.getByRole('button', { name: /^Bitcoin/ }).click();
    await expect(bitcoinRow.locator('[data-testid="passkey-asset-network"][data-network="Spark"]')).toBeVisible();
    const [stored] = await walletDb<{ total_chf: number }>(
      `SELECT total_chf FROM portfolio_account WHERE wallet_account_id = $1`,
      [accountId],
      SPARK_ENV,
    );
    expect(stored.total_chf).toBe(0);
  });
});
