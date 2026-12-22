/**
 * Passkey wallet portfolio against the real wallet-api: the total balance chart and the asset list of the desk
 * (wallet-api's feature `portfolioHistory`, its only switch, read at runtime; the icons of its rows behind the app switch
 * `walletAssetIcons`, followed in the switch set of the run), end to end. The real frontend, wallet-api with its own
 * Postgres, its sync service (job `portfolio`, which pre-computes balances, values and the value history), the asset
 * registry, the price mock, and a Bitcoin regtest chain. The device is a Chromium virtual authenticator with the PRF
 * extension, so the wallet is registered and opened by real WebAuthn ceremonies.
 *
 * The cases run on the isolated loc build and wallet-api pair featureLocPair() picks from the switch set of the run (fixtures/hosted-
 * wallet.ts; compose.yml, "The isolated loc build on DEV's wallet-api profile"), not on the loc app. The portfolio needs wallet-api's features
 * `assetList` and `portfolioHistory` (DFXswiss/wallet-api#87, the portfolio routes and the job): the first case reads
 * their position in the pair at runtime (walletApiFeatures()) before any screen and checks wallet-api's answers in that
 * position, and every case that shows the portfolio follows them (paidWallet): while one is off it proves what the desk
 * shows without it and ends there. What the loc desk shows of the portfolio for a received payment is
 * passkey-wallet.spec.ts ("a payment to the receive address shows up").
 *
 * It uses the fixtures of the wallet-api harness (fixtures/passkey-wallet.ts, fixtures/regtest.ts,
 * fixtures/wallet-api.ts with the environment of the pair, fixtures/hosted-wallet.ts) and the pair's services (its
 * wallet-api, sync service, database, front-api and wallet link, tls-edge, its build, the price mock, bitcoind and
 * electrs). It needs a wallet-api in the stack (the head of the chosen branch, or the `wallet_api` input of the
 * Full-stack E2E workflow, CONTRIBUTING.md "Tests on demand") that has DFXswiss/wallet-api#87.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: nothing in wallet-api. The starting state is a payment from the funding wallet of the
 * regtest chain to the address the wallet shows, and the blocks the test mines. Outcomes are checked on the screen
 * first, then where the sync service left them: the portfolio tables of wallet-api. Two cases take wallet-api away: an
 * outage (the wallet link of the pair cut, wallet-link-locdev or wallet-link-locstg; front-api's 503), which the desk answers with the last synced state read-only (switch
 * `walletOfflineView`, followed in the switch set of the run), and a refusal of wallet-api itself (the account's budget of portfolio requests
 * used up with the page's own request, 429 PortfolioRateLimited), which the desk answers with "Chart not available"
 * and "Assets not available".
 *
 * Not covered here: the syncing state of a new account (it lasts until the next run of the `portfolio` job, at most
 * 30 seconds, so a screen check of it would race the job), a stale answer (it needs the job or the chain tip to stop
 * for two minutes), and Ethereum or Spark assets (the harness's regtest chain has no such family, and no case here
 * funds a Spark wallet). The unit
 * tests and the visual gate show these states with answers of the contract.
 *
 * Not covered either, and no case is written for it yet: the EUR and CHF balances of a linked DFX account (assets
 * fiat:EUR and fiat:CHF of the source fiat, DFXswiss/wallet-api#119). Such a case needs wallet-api's switches
 * fiatBalances and dfxHistory on and a linked DFX account with fiat balances in
 * the harness's API, which the harness cannot produce today; only the unit tests passkey-portfolio.test.ts and
 * passkey-asset-list.test.tsx and the visual state passkey-home-fiat of e2e/passkey-wallet-states.spec.ts (fixture
 * fiat) check those rows, against fixtures; none of them is a real test.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import {
  allowHostedNames,
  ensureLocalBuildPage,
  featureLocPair,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './fixtures/hosted-wallet';
import { recordRequests } from './fixtures/switch-off';
import {
  backToDesk,
  installPrfAuthenticator,
  openReceiveAddress,
  openSettingsGroup,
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
  walletApiFeatures,
  walletApiGet,
  walletDb,
  whileWalletApiUnreachable,
} from './fixtures/wallet-api';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build of the pair calls its
// local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/**
 * The build and wallet-api pair of these cases (fixtures/hosted-wallet.ts, featureLocPair): with the switch set `test` the
 * isolated loc build on DEV's profile; with the switch set `prd` the one on STG's profile, whose wallet-api runs the
 * switches of Production.
 */
const ENV = featureLocPair();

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
 * Registers a new wallet, pays `sats` to its receive address, confirms the payment and returns the account id and
 * that address. `on` is true while the pair's wallet-api features portfolioHistory and assetList (read at runtime,
 * followWalletApiFeature) are on; the app has no switch of its own for the portfolio (CONTRIBUTING.md, "The
 * pre-computed portfolio of the passkey desk"). While portfolioHistory is off this proves before it returns that the
 * desk shows its balance as before, without the portfolio's chart and asset list, and asks wallet-api for none of the
 * portfolio, its history and the asset registry; while only assetList is off, that the desk shows its balance without
 * the asset list once wallet-api refused the registry. A case goes on with the function only while `on` is true.
 */
async function paidWallet(
  page: Page,
  name: string,
  sats: number,
): Promise<{ accountId: string; address: string; on: boolean }> {
  await allowHostedNames(page);
  const portfolioRequests = recordRequests(page, ['/v1/wallet/portfolio', '/v1/wallet/assets']);
  // wallet-api's answers to the portfolio and the asset registry, for the settled state of a feature it has off.
  const portfolioAnswers: { path: string; status: number }[] = [];
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname;
    if (/\/v1\/wallet\/(portfolio|assets)/.test(path)) portfolioAnswers.push({ path, status: response.status() });
  });
  const device = await installPrfAuthenticator(page);
  await openWalletAt(page, await ensureLocalBuildPage(ENV));
  await registerWallet(page, name);
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    `wallet-api ${ENV} to store the passkey`,
    () => walletAccountOfCredential(credentialId, ENV),
    (row) => row !== undefined,
  );

  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  await payTo(address, sats);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, ENV);
  const features = await walletApiFeatures(ENV);
  const history = followWalletApiFeature(features, 'portfolioHistory');
  const assets = followWalletApiFeature(features, 'assetList');
  if (!history) {
    // wallet-api's config has portfolioHistory off: the desk shows its balance as before and reads none of the
    // portfolio, its history and the asset registry.
    await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance / }), 180_000);
    await expect(assetList(page)).toHaveCount(0);
    await expect(page.getByRole('img', { name: /^Total balance over / })).toHaveCount(0);
    expect(portfolioRequests, 'requests for the portfolio and the asset registry').toEqual([]);
  } else if (!assets) {
    // The portfolio shows, the pair's wallet-api has assetList off: the desk still shows its balance, and there is no
    // asset list. The absence counts only once wallet-api refused the registry (403), so the desk had its answer and
    // settled.
    await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance / }), 180_000);
    const registryRefused = () =>
      portfolioAnswers.some((answer) => /\/v1\/wallet\/assets/.test(answer.path) && answer.status === 403);
    await expect
      .poll(registryRefused, { timeout: 60_000, message: 'wallet-api refuses the asset registry' })
      .toBe(true);
    await expect(assetList(page).getByTestId('passkey-asset-row')).toHaveCount(0);
  }
  return { accountId: account!.wallet_account_id, address, on: history && assets };
}

test.describe('Passkey wallet portfolio with wallet-api', () => {
  // A test that timed out inside whileWalletApiUnreachable may not have reached its finally; every test starts
  // with wallet-api reachable and the price source answering.
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    await setPriceMockMode('ok');
  });

  test('wallet-api of the pair answers the asset registry and the portfolio in the position it runs', async () => {
    // The registry is public; a portfolio route checks its switch before the session (403 WalletFeatureDisabled
    // when off), so without a session it answers 401 only while the switch is on.
    const features = await walletApiFeatures(ENV);
    const registry = await walletApiGet('/v1/wallet/assets', ENV);
    if (followWalletApiFeature(features, 'assetList')) {
      expect(registry.status).toBe(200);
      expect((registry.body as { assets: { id: string }[] }).assets.map((asset) => asset.id)).toContain(REGTEST_BTC);
    } else {
      expect(registry.body).toMatchObject({ statusCode: 403, code: 'WalletFeatureDisabled' });
    }
    const portfolio = followWalletApiFeature(features, 'portfolioHistory');
    for (const path of ['/v1/wallet/portfolio?currency=chf', '/v1/wallet/portfolio/history?currency=chf&period=1w']) {
      const answer = await walletApiGet(path, ENV);
      expect(answer.status, path).toBe(portfolio ? 401 : 403);
      expect((answer.body as { code?: string }).code, path).toBe(
        portfolio ? 'SessionRequired' : 'WalletFeatureDisabled',
      );
    }
  });

  test('a paid wallet shows its total balance chart and its assets from the pre-computed portfolio', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    const { accountId, on } = await paidWallet(page, 'E2E portfolio wallet', 100_000);
    if (!on) {
      // Without the asset list there is no row to carry an icon (switch walletAssetIcons).
      followSwitch('walletAssetIcons');
      await expect(page.getByTestId('passkey-asset-icon')).toHaveCount(0);
      await expect(page.getByTestId('passkey-asset-icon-placeholder')).toHaveCount(0);
      return;
    }
    await waitForSyncJobSuccess(PORTFOLIO_JOB, undefined, ENV);

    // The asset list names the coin with the balance and value the sync service computed: 100 000 sats at the
    // price mock's 72 514.31 CHF/BTC = 72.51 CHF.
    const row = assetRow(page, '0.001 BTC');
    await reloadUntilShown(page, row.filter({ hasText: /CHF\s?72\.51/ }), 180_000);
    await expect(row).toHaveAttribute('data-state', 'synced');
    await expect(assetList(page).getByTestId('passkey-asset-row')).toHaveCount(1);

    // Switch walletAssetIcons: while it is on the row starts with the Bitcoin icon (decorative, the name stands next
    // to it); while it is off the row shows no icon and no placeholder, as before.
    const icons = followSwitch('walletAssetIcons');
    const rowIcon = row.getByTestId('passkey-asset-icon');
    if (icons) {
      await expect(rowIcon).toHaveCount(1);
      await expect(rowIcon).toHaveAttribute('data-icon', 'BTC');
      await expect(rowIcon).toHaveAttribute('aria-hidden', 'true');
    } else {
      await expect(rowIcon).toHaveCount(0);
    }
    await expect(row.getByTestId('passkey-asset-icon-placeholder')).toHaveCount(0);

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
    await expect(row.filter({ hasText: /CHF\s?72\.51/ })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Show wallet' })).toHaveCount(0);
    await expect(page.getByText('Addresses', { exact: true })).toHaveCount(0);
    const toggle = row.getByRole('button', { name: /^Bitcoin/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTitle(receiving)).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(row.getByTitle(receiving)).toBeVisible();
    // Over the address: with walletAssetIcons on, the Bitcoin icon stands in for the label of the Bitcoin address and
    // carries it as its name; off, the label shows as text and there is no icon.
    const panel = row.getByTestId('passkey-asset-address');
    const panelIcon = panel.getByTestId('passkey-asset-icon');
    if (icons) {
      await expect(panelIcon).toHaveAttribute('role', 'img');
      await expect(panelIcon).toHaveAttribute('data-icon', 'BTC');
      await expect(panelIcon).toHaveAttribute('aria-label', /Bitcoin/);
    } else {
      await expect(panelIcon).toHaveCount(0);
      await expect(panel.locator('b').first()).toHaveText(/Bitcoin/);
    }
    // Switch walletOnchainIcon: while it is on the Bitcoin address carries the small chain icon named "On-chain"; while
    // it is off there is none.
    const onchainIcon = panel.getByTestId('passkey-onchain-icon');
    if (followSwitch('walletOnchainIcon')) {
      await expect(onchainIcon).toHaveCount(1);
      await expect(panel.getByRole('img', { name: 'On-chain' })).toBeVisible();
    } else {
      await expect(onchainIcon).toHaveCount(0);
      await expect(page.getByRole('img', { name: 'On-chain' })).toHaveCount(0);
    }
    // Copy puts the shown address on the clipboard.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await row.getByRole('button', { name: /^Copy address / }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Address copied' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(receiving);
    await toggle.click();
    await expect(row.getByTitle(receiving)).toHaveCount(0);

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
    await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'EUR', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(row.filter({ hasText: /€\s?77\.81/ })).toBeVisible({ timeout: 30_000 });
    await expect(portfolioChart(page, '1D', /€\s?77\.81/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: /^Total balance 77 \.81 €/ })).toBeVisible();
  });

  // walletOfflineView (CONTRIBUTING.md, "Feature configuration"): a load that cannot reach wallet-api (front-api's
  // 503 `wallet-api unavailable`) shows the last synced state read-only instead of the desk, so an outage never shows
  // "Chart not available"; that sentence is the answer to a refusal of wallet-api itself (next case).
  test('while wallet-api is unreachable the desk shows the last synced portfolio read-only, and Try again brings chart and assets back', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    if (!(await paidWallet(page, 'E2E portfolio outage wallet', 50_000)).on) return;
    await waitForSyncJobSuccess(PORTFOLIO_JOB, undefined, ENV);
    // 50 000 sats at 72 514.31 CHF/BTC.
    await reloadUntilShown(page, assetRow(page, '0.0005 BTC').filter({ hasText: /CHF\s?36\.26/ }), 180_000);
    await expect(portfolioChart(page, '1W', /CHF 36\.26/)).toBeVisible({ timeout: 30_000 });

    const offline = page.getByTestId('passkey-offline-desk');
    const notice = offline.getByTestId('passkey-offline');
    // Switch walletOfflineView off (in the set of the run): the outage shows no read-only state. The reload reaches
    // front-api's 503 and the desk shows no offline view, no "Last synchronized on" and no "Data reloaded.".
    if (!followSwitch('walletOfflineView')) {
      await whileWalletApiUnreachable(async () => {
        const refused = page.waitForResponse(
          (response) => new URL(response.url()).pathname.startsWith('/v1/wallet/') && response.status() === 503,
          { timeout: 30_000 },
        );
        await page.getByRole('button', { name: 'Settings' }).click();
        await openSettingsGroup(page, 'Help');
        await page.getByRole('button', { name: 'Reload data' }).click();
        await refused;
        await page.waitForTimeout(2_000);
        await expect(offline).toHaveCount(0);
        await expect(page.getByText(/^Last synchronized on /)).toHaveCount(0);
        await expect(page.getByText('Data reloaded.')).toHaveCount(0);
      }, ENV);
      return;
    }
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

  test('chart and asset list say they are not available while wallet-api refuses the portfolio, and come back on a reload', async ({
    page,
  }) => {
    // The waits of the outage case plus up to 61 s until the page's own portfolio requests left wallet-api's window.
    test.setTimeout(660_000);
    // The times of the page's own portfolio requests (both portfolio routes), until the loop below starts.
    const ownPortfolioRequests: number[] = [];
    let recordOwn = true;
    page.on('request', (request) => {
      if (recordOwn && new URL(request.url()).pathname.startsWith('/v1/wallet/portfolio'))
        ownPortfolioRequests.push(Date.now());
    });
    if (!(await paidWallet(page, 'E2E portfolio refused wallet', 50_000)).on) return;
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
    // the page, as its own do, to the build's local API http://localhost:3015.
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

  // Switch walletPullToRefresh: the home of the installed app (no browser bar, so no reload of its own) has a reload
  // button beside Settings, which reloads the wallet's data from wallet-api. The installed app is emulated as
  // e2e/passkey-pull-refresh.spec.ts does: `(display-mode: standalone)` matches and `navigator.standalone` is true. The
  // pull gesture itself is covered there and in src/__tests__/passkey-pull-refresh.test.tsx.
  test('the home of the installed app has a reload button that reloads the wallet from wallet-api', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await page.addInitScript(() => {
      const original = window.matchMedia.bind(window);
      window.matchMedia = (query: string) => {
        if (query !== '(display-mode: standalone)') return original(query);
        return { ...original(query), matches: true, media: query } as MediaQueryList;
      };
      Object.defineProperty(window.navigator, 'standalone', { configurable: true, get: () => true });
    });
    await allowHostedNames(page);
    await installPrfAuthenticator(page);
    await openWalletAt(page, await ensureLocalBuildPage(ENV));
    await registerWallet(page, 'E2E installed app wallet');
    await expect(page.getByRole('button', { name: /^Total balance/ })).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => window.matchMedia('(display-mode: standalone)').matches)).toBe(true);

    const reload = page.getByRole('button', { name: 'Reload wallet' });
    if (!followSwitch('walletPullToRefresh')) {
      // Off: the installed app's home has no reload button, as before.
      await page.waitForTimeout(2_000);
      await expect(reload).toHaveCount(0);
      return;
    }
    await expect(reload).toBeVisible();
    const walletRequests = recordRequests(page, ['/v1/wallet/']);
    await reload.click();
    await expect.poll(() => walletRequests.length, { timeout: 30_000 }).toBeGreaterThan(0);
    await expect(page.getByRole('button', { name: /^Total balance/ })).toBeVisible({ timeout: 30_000 });
    await expect(reload).toBeEnabled({ timeout: 30_000 });
  });
});
