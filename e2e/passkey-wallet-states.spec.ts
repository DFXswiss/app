import { expect, imagesLoaded, test, type Locator, type Page, type Route } from './visual/fixtures';
import {
  cancelledPayment,
  DESK_CONFIG,
  DESK_RECEIVED,
  DESK_SENT,
  DESK_UNCONFIRMED,
  SEND_DESTINATION,
  SEND_FIAT_VALUE,
  SEND_PREPARE_FIAT,
  deskConfig,
  deskOutgoing,
  deskReceiveAddress,
  fulfillJson,
  installDeskRoutes,
  installLoginRoutes,
  openDesk,
  openHistory,
  openSettingsGroup,
  preparedCancel,
  preparedPayment,
  registerThroughGuidance,
  scrollToHistoryEnd,
  waitForFolds,
  waitForPlatform,
  walletNetworks,
  WALLET_NETWORK_IDS,
  WIDE_FEE_RATE_BOUNDS,
  type DeskHistoryRow,
  type DeskRouteOptions,
  deskSpeedUpPaymentTxid,
  type WalletConfigFixture,
  type WalletNetworkFixtureId,
} from './helpers/passkey-wallet';
import { BTC, CHF, EUR } from './helpers/handbook-api-fixtures';
import { expectSystemEdge } from './helpers/glass-look';
import {
  ADD_WALLET_PAGE,
  TO_REVIEW,
  chooseDeskAction,
  confirmWordsPoints,
  enterSendAddress,
  expectPrimaryLook,
  expectWholeInViewport,
  openCameraFixture,
  openFold,
  openSelection,
  openSendForm,
  openWordsPage,
  openSettingsAtRest,
  waitForGlassRest,
} from './helpers/passkey-spec';
import { installAssetRoutes, installReloadRoutes, type AssetFixture } from './helpers/passkey-asset';
import { installPortfolioRoutes } from './helpers/passkey-portfolio';
import { switchSellFlowOff } from './helpers/wallet-sell-fixtures';
import { installDeskAuthenticator } from './passkey-desk-authenticator';

// Baselines of the passkey wallet states that passkey-login.spec.ts, passkey-wallet.spec.ts and wallet-entry.spec.ts do
// not show: the entry states of another host, a copied link, a seed mismatch and a framing page; the chart, address and
// history states of the home card; the home while an invitation link signs in and after that failed; the receive page
// with the reused-address hint (its EVM address: passkey-evm-receive.spec.ts); sending without Bitcoin and without fee estimates; a payment that
// wallet-api prepares as a real PSBT the SDK verifies and signs (preparing, review, sent, already submitted); the sheet
// states while an action runs or after it failed; and the transaction page. Every state is listed in
// e2e/visual/passkey-catalog.json. The wallet-api answers are fixtures (see helpers/passkey-wallet.ts); these shots do
// not prove a signature, a wallet-api answer or a broadcast. The rename states of a watch-only wallet need the switch
// walletDataCentral, on in test.json, which this gate builds with.

// Every test opens its own page with its own routes, so the tests of this file spread over the workers and the
// CI shards instead of running one after another in one worker (a render shard timed out on them).
test.describe.configure({ mode: 'parallel' });

const MOBILE = { width: 390, height: 844 };

type DeskWindow = { __deskGetMode?: 'hold' | 'fail' };

async function shot(page: Page, name: string): Promise<void> {
  await waitForGlassRest(page);
  await expect(page).toHaveScreenshot(name, { fullPage: true });
}

async function openWallet(page: Page, options: DeskRouteOptions = {}): Promise<void> {
  await page.setViewportSize(MOBILE);
  await openDesk(page, 'unlocked', true, options);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
}

// The wallet with its Bitcoin account answered: the history shows the fixture's received payment.
async function openLoadedWallet(page: Page, options: DeskRouteOptions = {}): Promise<void> {
  await openWallet(page, options);
  await expect(page.getByText('Received Bitcoin', { exact: true })).toHaveClass('sr-only');
}

// On a phone the title bar of a page of the glass design stands 12px below the top edge, in the font of the wallet.
async function expectBarTop(page: Page): Promise<void> {
  const box = await page.getByRole('button', { name: 'Back', exact: true }).first().boundingBox();
  expect(box?.y).toBe(12);
  await expect(page.locator('main').last()).toHaveCSS('font-family', /Inter/);
}

async function enterWalletHome(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Wallet home' }).click();
  await expect(page).toHaveURL(/\/wallet(?:\?|$)/);
}

// The fee, its value and the mark of a price that is not current, one below the other: every line ends at the right edge
// of the row, and the row keeps a distance above and below them.
async function expectFeeAtRight(fee: Locator): Promise<void> {
  const place = await fee.evaluate((small) => {
    const cell = small.closest('dd') as HTMLElement;
    const row = (cell.parentElement as HTMLElement).getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(cell);
    const lines = Array.from(range.getClientRects()).filter(({ width }) => width > 0);
    const texts: DOMRect[] = [];
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      range.selectNodeContents(walker.currentNode);
      texts.push(...Array.from(range.getClientRects()));
    }
    return {
      ends: texts.map(({ right }) => Math.round(row.right - right)),
      above: Math.min(...lines.map(({ top }) => top)) - row.top,
      below: row.bottom - Math.max(...lines.map(({ bottom }) => bottom)),
    };
  });
  expect(place.ends).toEqual([0, 0, 0]);
  expect(place.above).toBeGreaterThanOrEqual(7);
  expect(place.below).toBeGreaterThanOrEqual(7);
}

// "Show wallet" opens the card: the chart and the wallet details appear only then.
async function expandWallet(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Show wallet' }).first().click();
  await expect(page.getByRole('button', { name: 'Hide wallet' }).first()).toBeVisible();
}

// The words Total balance in the block of the portfolio chart, below the balance of the card.
function chartTitle(page: Page, content: string): Locator {
  return page.getByTestId(content).locator('..').getByText('Total balance', { exact: true });
}

// The choice of the period stands below the chart, and below what stands in its place while there is none.
async function expectPeriodsBelow(page: Page, content: string): Promise<void> {
  const chart = await page.getByTestId(content).boundingBox();
  const periods = await page.getByRole('group', { name: 'Period' }).boundingBox();
  if (!chart || !periods) throw new Error(`${content} or the periods have no place on the page`);
  expect(periods.y).toBeGreaterThanOrEqual(chart.y + chart.height);
}

// The line under the first two assets that shows the others.
async function showAllAssets(page: Page): Promise<void> {
  await page.getByRole('region', { name: 'Your assets' }).getByRole('button', { name: 'Show all' }).click();
}

// With the asset list, an asset row expands to its networks and the wallet's address on them.
async function expandAsset(page: Page, name: string): Promise<void> {
  const toggle = page
    .getByTestId('passkey-asset-row')
    .filter({ hasText: name })
    .first()
    .getByRole('button', { name: new RegExp(`^${name}`) });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await waitForFolds(page);
}

// The value of a line of the transaction page.
function txFact(page: Page, label: string): Locator {
  return page
    .locator('main dl > div')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('dd');
}

// The amount and the recipient at the top of a speed-up's or a cancellation's page; the address stands in groups of four.
async function expectReviewSum(review: Locator, amount: string, recipient: string): Promise<void> {
  const sum = review.getByTestId('passkey-review-sum');
  await expect(sum.getByText(amount, { exact: true })).toBeVisible();
  await expect(sum).toContainText('Recipient');
  expect((await sum.innerText()).replace(/\s/g, '')).toContain(recipient);
}

function region(page: Page, title: string): Locator {
  return page.getByRole('region', { name: title });
}

// The send form with the recipient taken over.
async function openSendAmount(page: Page): Promise<Locator> {
  const form = await openSendForm(page);
  await enterSendAddress(form, SEND_DESTINATION);
  await expect(form.getByTestId('passkey-send-recipient')).toBeVisible();
  return form;
}

// SEND_AMOUNT of the fixtures (helpers/passkey-wallet.ts) in BTC.
const SEND_AMOUNT_BTC = '0.0005';

// The amount of the fixture payment, then the review: the app asks wallet-api to prepare it.
async function preparePayment(page: Page): Promise<void> {
  const amount = await openSendAmount(page);
  await amount.getByLabel('Amount (BTC)').fill(SEND_AMOUNT_BTC);
  await amount.getByRole('button', { name: TO_REVIEW }).click();
}

// An in-app navigation, as a click on a link inside the app makes it: the wallet stays unlocked.
async function navigateInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

// From now on, answers the Bitcoin account request with `answer` (undefined keeps it open).
async function overrideAccount(page: Page, answer?: (route: Route) => Promise<void>): Promise<void> {
  await page.route('**/v1/wallet/bitcoin/BitcoinRegtest/account', async (route) => {
    if (answer) await answer(route);
  });
}

const failAccount = (route: Route) =>
  fulfillJson(
    route,
    {
      // wallet-api's refusal as it answers it: the code as message, the sentence for the user, the retry hint.
      statusCode: 429,
      code: 'AccountRateLimited',
      message: 'AccountRateLimited',
      userMessage: 'Your wallet was refreshed too often. Please try again in a minute.',
      retryable: true,
    },
    429,
  );

function historyRows(count: number): DeskHistoryRow[] {
  return Array.from({ length: count }, (_, index) => ({
    ...DESK_RECEIVED,
    txid: String(index + 1).padStart(64, 'a'),
    time: DESK_RECEIVED.time === undefined ? undefined : DESK_RECEIVED.time - index * 86400,
    netAmount: 10000 * (index + 1),
  }));
}

async function setGetMode(page: Page, mode: 'hold' | 'fail' | undefined): Promise<void> {
  await page.evaluate((next) => {
    (window as unknown as DeskWindow).__deskGetMode = next;
  }, mode);
}

test.describe('Passkey entry states', () => {
  test('shows the other-host sentence', async ({ page }) => {
    await installDeskAuthenticator(page, true);
    await installLoginRoutes(page);
    // 127.0.0.1 is not the passkey host of the local wallet (localhost).
    await page.goto('http://127.0.0.1:3001/wallet?lang=en');
    await expect(page.getByText('The wallet is not available on this host.', { exact: true })).toBeVisible();
    // Nothing of the wallet follows here: its way back at the top left leads to the start of DFX.
    await expect(page.getByRole('button', { name: 'Back to DFX', exact: true })).toBeVisible();
    await shot(page, 'passkey-entry-wrong-host.png');
  });

  test('shows the copied link of the in-app browser card', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await installDeskAuthenticator(page, true);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: `${navigator.userAgent} Telegram` });
    });
    await installLoginRoutes(page);
    await page.goto('/wallet?lang=en');
    await page.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
    await shot(page, 'passkey-entry-inapp-copied.png');
  });

  test('shows that the link of the in-app browser card could not be copied', async ({ page }) => {
    await installDeskAuthenticator(page, true);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: `${navigator.userAgent} Telegram` });
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      document.execCommand = () => false;
    });
    await installLoginRoutes(page);
    await page.goto('/wallet?lang=en');
    await page.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.getByTestId('passkey-copy-link-status')).toHaveText('Clipboard is not available.');
    await shot(page, 'passkey-entry-inapp-no-clipboard.png');
  });

  test('shows the seed mismatch of a passkey whose account holds another seed', async ({ page }) => {
    await openDesk(page, 'unlocked', false, { foreignAddress: true });
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create a new wallet' })).toBeVisible();
    await shot(page, 'passkey-entry-seed-mismatch.png');
  });

  test('shows the refused network of a wallet-api whose Spark network this app does not accept', async ({ page }) => {
    // The wallet package fails the sign-in closed for a Spark network it does not know, also with the family off.
    await openDesk(page, 'unlocked', false, {
      config: {
        families: { bitcoin: true, evm: false, spark: false },
        sparkNetwork: 'signet',
        networks: walletNetworks(...WALLET_NETWORK_IDS),
      },
    });
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'The wallet service runs on a network this app does not accept. The wallet was not opened.',
    );
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await shot(page, 'passkey-entry-network-refused.png');
  });

  test('shows the frame note when the wallet is framed by another page', async ({ page }) => {
    await installLoginRoutes(page);
    await page.goto('/wallet?lang=en');
    await page.setContent(
      '<iframe title="wallet" src="http://localhost:3001/wallet?lang=en" style="width:800px;height:400px;border:0"></iframe>',
    );
    const frame = page.frameLocator('iframe[title="wallet"]');
    await expect(frame.getByText('Open in its own tab', { exact: true })).toBeVisible();
    await shot(page, 'passkey-entry-framed.png');
  });
});

test.describe('Passkey wallet home states', () => {
  // wallet-api's feature portfolioHistory is on in the mocked config: the card shows the pre-computed portfolio chart
  // at once, and the asset list follows the actions.
  test('shows the card, the chart and the assets while they load', async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await openDesk(page, 'unlocked', true);
    await overrideAccount(page);
    await installPortfolioRoutes(page, 'hold');
    await registerThroughGuidance(page);
    await expect(page.getByTestId('passkey-portfolio-skeleton')).toBeVisible();
    await expect(page.getByTestId('passkey-assets-skeleton')).toBeVisible();
    await expectPeriodsBelow(page, 'passkey-portfolio-skeleton');
    await shot(page, 'passkey-home-loading.png');
  });

  test('welcomes an empty wallet without a payment, without the history and the bottom bar', async ({ page }) => {
    await openWallet(page, { account: { empty: true } });
    await expect(page.getByTestId('passkey-welcome')).toBeVisible();
    await expect(page.getByRole('region', { name: 'History' })).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Actions' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await shot(page, 'passkey-home-empty-price.png');
  });

  test('shows no history and no assets for an account without a wallet', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'none' });
    await expect(page.getByTestId('passkey-portfolio-empty')).toBeVisible();
    await expect(chartTitle(page, 'passkey-portfolio-empty')).toBeVisible();
    await expectPeriodsBelow(page, 'passkey-portfolio-empty');
    await expect(page.getByText('No assets yet', { exact: true })).toBeVisible();
    await shot(page, 'passkey-home-portfolio-none.png');
  });

  test('shows the portfolio chart also when Bitcoin is off', async ({ page }) => {
    // Bitcoin off with another family on (EVM). Not Spark: with Spark on, the home could also show the Lightning
    // notice (see "Passkey Spark states"), and the desk's address sync proves the Spark identity, which needs the session's
    // wallet account id and wallet-api's identity challenge. These fixtures answer neither (DESK_SESSION has no
    // accountId), so the sync failed with `spark-account-missing` and its toast covered History whenever it came
    // before the shot (the baseline of run 50620334006 of DFXswiss/app#2314).
    await openWallet(page, {
      config: {
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: true,
          BitcoinTestnet4: true,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: true,
        },
        families: { bitcoin: false, evm: true, spark: false },
      },
    });
    await expect(page.getByTestId('passkey-portfolio-chart')).toBeVisible();
    await expect(page.getByTestId('passkey-asset-row')).toBeVisible();
    // No toast of a failed load or sync covers the home in this state.
    await expect(page.getByText('Something went wrong. Your bitcoin is safe. Please try again.')).toHaveCount(0);
    await shot(page, 'passkey-home-no-bitcoin.png');
  });

  test('shows another chart period', async ({ page }) => {
    await openLoadedWallet(page);
    await expect(page.getByTestId('passkey-portfolio-chart')).toBeVisible();
    await page.getByRole('group', { name: 'Period' }).getByRole('button', { name: '1M' }).click();
    await expect(page.getByRole('button', { name: '1M' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('passkey-portfolio-chart')).toHaveAccessibleName(/over 1M/);
    // The balance stands above it already: a drawn chart does not repeat it.
    await expect(chartTitle(page, 'passkey-portfolio-chart')).toHaveCount(0);
    await expectPeriodsBelow(page, 'passkey-portfolio-chart');
    await shot(page, 'passkey-home-period.png');
  });

  test('says syncing instead of a zero while a wallet syncs', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'syncing' });
    await expect(page.getByTestId('passkey-portfolio-syncing')).toBeVisible();
    await expect(chartTitle(page, 'passkey-portfolio-syncing')).toBeVisible();
    await expectPeriodsBelow(page, 'passkey-portfolio-syncing');
    await expect(page.getByRole('button', { name: /Total balance/ })).toContainText('Syncing…');
    await expect(page.getByTestId('passkey-asset-row')).toHaveAttribute('data-state', 'syncing');
    await shot(page, 'passkey-home-syncing.png');
  });

  test('keeps the values of a stale portfolio and says since when they are not current', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'stale' });
    await expect(page.getByTestId('passkey-asset-row')).toBeVisible();
    await expect(page.getByTestId('passkey-portfolio-chart')).toHaveAttribute('data-state', 'stale');
    await expect(page.getByTestId('passkey-portfolio-note')).toContainText('Not current: last synchronized');
    await shot(page, 'passkey-home-stale.png');
  });

  test('says chart and assets are not available when wallet-api cannot answer the portfolio', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'fail' });
    await expect(page.getByTestId('passkey-portfolio-error')).toBeVisible();
    await expect(chartTitle(page, 'passkey-portfolio-error')).toBeVisible();
    await expectPeriodsBelow(page, 'passkey-portfolio-error');
    await expect(page.getByTestId('passkey-assets-error')).toBeVisible();
    await shot(page, 'passkey-home-portfolio-failed.png');
  });

  test('lists one row per asset with its balance and value over all networks', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'assets' });
    await expect(page.getByTestId('passkey-asset-row')).toHaveCount(2);
    await expect(page.getByText('0.002 BTC', { exact: true })).toBeVisible();
    await expect(page.getByText('0.25 ETH', { exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-asset-network')).toHaveCount(0);
    await shot(page, 'passkey-home-assets.png');
  });

  test('names the networks of an asset with their balances once its row is expanded', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'lightning' });
    await expect(page.getByTestId('passkey-asset-row')).toHaveCount(1);
    await expandAsset(page, 'Bitcoin');
    const networks = page.getByTestId('passkey-asset-network');
    await expect(networks).toHaveCount(2);
    await expect(networks.nth(0)).toContainText('0.0015 BTC');
    await expect(networks.nth(1)).toContainText('Spark');
    await expect(networks.nth(1)).toContainText('0.00021 BTC');
    await shot(page, 'passkey-home-asset-networks.png');
  });

  test('shows no balance of an asset as complete while one of its networks syncs', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'lightningSyncing' });
    const row = page.getByTestId('passkey-asset-row');
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId('passkey-asset-value')).toHaveText('Syncing…');
    await expandAsset(page, 'Bitcoin');
    await expect(page.getByTestId('passkey-asset-network').nth(0)).toContainText('0.0015 BTC');
    await expect(page.getByTestId('passkey-asset-network').nth(1)).toContainText('Syncing…');
    await shot(page, 'passkey-home-asset-network-syncing.png');
  });

  test('says the assets are not available where wallet-api names no balance per asset', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'noHoldings' });
    await expect(page.getByTestId('passkey-portfolio-chart')).toBeVisible();
    await expect(page.getByTestId('passkey-assets-error')).toHaveText('Assets not available');
    await expect(page.getByTestId('passkey-asset-row')).toHaveCount(0);
    await shot(page, 'passkey-home-no-holdings.png');
  });

  test('lists the EUR and CHF balances of the linked DFX account after the registry assets', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'fiat' });
    const rows = page.getByTestId('passkey-asset-row');
    await expect(rows).toHaveCount(2);
    await showAllAssets(page);
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toHaveAttribute('data-asset', 'fiat:EUR');
    await expect(rows.nth(1)).toContainText('Euro');
    await expect(rows.nth(2)).toContainText('Swiss franc');
    await expect(rows.nth(2)).toContainText('Cash balance');
    await shot(page, 'passkey-home-fiat.png');
  });

  test('leaves gaps in the chart and draws a lone value as a short level line', async ({ page }) => {
    await openLoadedWallet(page, { portfolio: 'gaps' });
    await expect(page.getByTestId('passkey-asset-row')).toBeVisible();
    // Three runs of values: the first two points, the lone fourth point and the last point.
    await expect(page.getByTestId('passkey-portfolio-chart').locator('path').nth(1)).toHaveAttribute(
      'd',
      /^M[^M]+M[^M]+M[^M]+$/,
    );
    await shot(page, 'passkey-home-chart-gaps.png');
  });

  test('says that the assets are not available while wallet-api has the registry off', async ({ page }) => {
    await openWallet(page, { portfolio: 'registryOff' });
    await expect(page.getByTestId('passkey-portfolio-chart')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Your assets' })).toHaveCount(0);
    await expandWallet(page);
    // The card shows the portfolio's total, which the fixture tells apart from the account's value (CHF 120.00). No amount
    // of the account shows; its address stays.
    await expect(page.getByRole('button', { name: /^Total balance/ })).toContainText(/126\s*\.00\s*CHF/);
    const details = page.locator('#passkey-wallet-details');
    await expect(details.getByTestId('passkey-assets-error')).toHaveText('Assets not available');
    await expect(details).not.toContainText('BTC');
    await expect(details).not.toContainText('CHF');
    await expect(details.getByRole('button', { name: /^Copy address/ })).toBeVisible();
    await shot(page, 'passkey-home-registry-off.png');
  });

  test('shows the reused-address hint when every address is used', async ({ page }) => {
    await openWallet(page, { account: { allUsed: true } });
    await expandAsset(page, 'Test Bitcoin');
    await expect(page.getByTestId('passkey-address-reuse')).toBeVisible();
    await shot(page, 'passkey-home-address-reuse.png');
  });

  test('keeps the address inside the collapsed asset row and shows it once the row is expanded', async ({ page }) => {
    await openLoadedWallet(page);
    const row = page.getByTestId('passkey-asset-row').filter({ hasText: 'Bitcoin' });
    // No address section of its own, and the row starts collapsed.
    await expect(page.getByRole('heading', { name: 'Your wallet' })).toHaveCount(0);
    await expect(page.getByText('Addresses', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Show wallet' })).toHaveCount(0);
    await expect(row.getByRole('button', { name: /^Test Bitcoin/ })).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('passkey-asset-address')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Copy address/ })).toHaveCount(0);

    await expandAsset(page, 'Test Bitcoin');
    // The row names no kind of address: On-Chain, Spark and Lightning belong to Receive.
    await expect(row.getByTestId('passkey-asset-address').getByText('Address', { exact: true })).toBeVisible();
    // The expanded row is the state of the shots passkey-home-address-reuse and passkey-home-address-copied.
    await expect(row.getByRole('button', { name: 'Copy address Test Bitcoin', exact: true })).toBeVisible();
  });

  test('shows the copied-address toast', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openLoadedWallet(page);
    await expandAsset(page, 'Test Bitcoin');
    // The click scrolls a button it cannot reach, by a way that depends on how far the row has unfolded: the page rests
    // and stands at one place before it.
    await waitForGlassRest(page);
    const copy = page.getByRole('button', { name: /^Copy address/ });
    await copy.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await expect(copy).toBeInViewport({ ratio: 1 });
    await copy.click();
    await expect(page.getByRole('status').filter({ hasText: 'Address copied' })).toBeVisible();
    await shot(page, 'passkey-home-address-copied.png');
  });

  test('shows the capped history with an unconfirmed row', async ({ page }) => {
    await openWallet(page, {
      account: { history: [DESK_UNCONFIRMED, DESK_SENT, ...historyRows(5)], historyComplete: false },
    });
    await expect(page.getByTestId('passkey-history-row').filter({ hasText: 'Unconfirmed' }).first()).toBeAttached();
    await openHistory(page);
    await expect(page.getByText('Unconfirmed').first()).toBeVisible();
    await expect(page.getByText('Only your most recent transactions are shown.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-home-history-capped.png');
  });
});

// The balance chart of a wallet-api with its feature portfolioHistory off. The mocked config has the feature
// on, so these shots switch the portfolio off with the handbook flag of
// passkey-desk.tsx, which exists only outside production builds and can only switch off.
test.describe('Passkey wallet home states with the portfolio off', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __dfxHandbookPortfolioOff?: boolean }).__dfxHandbookPortfolioOff = true;
    });
  });

  test('shows the card and the balance chart skeleton while the account loads', async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await openDesk(page, 'unlocked', true);
    await overrideAccount(page);
    await registerThroughGuidance(page);
    await enterWalletHome(page);
    await expandWallet(page);
    await expect(page.getByTestId('passkey-chart-skeleton')).toBeVisible();
    await shot(page, 'passkey-home-balance-loading.png');
  });

  test('welcomes an empty wallet without a payment also without the portfolio', async ({ page }) => {
    await openWallet(page, { account: { empty: true } });
    await enterWalletHome(page);
    await expect(page.getByTestId('passkey-welcome')).toBeVisible();
    await expect(page.getByTestId('passkey-chart')).toHaveCount(0);
    await shot(page, 'passkey-home-balance-price.png');
  });

  test('shows another balance chart period', async ({ page }) => {
    await openLoadedWallet(page);
    await enterWalletHome(page);
    await expandWallet(page);
    const graph = page.getByTestId('passkey-chart');
    await expect(graph).toBeVisible();
    const card = page.locator('main header');
    const fold = card.getByRole('button', { name: 'Hide wallet' });
    const details = page.locator('#passkey-wallet-details');
    await expect(fold).toHaveAttribute('aria-expanded', 'true');
    await expect(card).toHaveCSS('padding-bottom', '0px');
    await expect(details).toHaveCSS('margin-top', '28px');
    const [cardBox, foldBox, graphBox, captionBox] = await Promise.all(
      [card, fold, graph, graph.locator('xpath=preceding-sibling::*[1]')].map((element) => element.boundingBox()),
    );
    if (!cardBox || !foldBox || !graphBox || !captionBox) throw new Error('Wallet fold or graph geometry is missing');
    expect(foldBox.y + foldBox.height).toBeCloseTo(cardBox.y + cardBox.height, 0);
    expect(graphBox.y + graphBox.height).toBeLessThan(captionBox.y);
    await page.getByRole('group', { name: 'Period' }).getByRole('button', { name: '1M' }).click();
    await expect(page.getByRole('button', { name: '1M' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('passkey-chart')).toBeVisible();
    await shot(page, 'passkey-home-balance-period.png');
  });

  test('says the balance chart is not available when the account fails', async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await openDesk(page, 'unlocked', true);
    await overrideAccount(page, failAccount);
    await registerThroughGuidance(page);
    await enterWalletHome(page);
    await expandWallet(page);
    await expect(page.getByTestId('passkey-chart-error')).toBeVisible();
    await expect(page.getByRole('status')).toHaveCount(0, { timeout: 10_000 });
    await shot(page, 'passkey-home-balance-offline.png');
  });
});

// An invitation link (?invite=<wallet name>) makes the open wallet sign in to DFX at once. With pending invites
// on (installLoginRoutes answers GET /v1/auth/invite/config with both switches on) the DFX API keeps the invite and the
// device only its key: the key is in place and the API reports its invite pending (installLoginRoutes). The home keeps its actions disabled while that sign-in runs and shows a toast when it fails.
// Like the password shots of passkey-login.spec.ts, these shots switch the portfolio off with the handbook flag, so
// they keep the balance-chart home of their baselines.
test.describe('Passkey invitation states', () => {
  test('shows the home while the invitation signs in and the toast when that sign-in fails', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __dfxHandbookPortfolioOff?: boolean }).__dfxHandbookPortfolioOff = true;
      if (!localStorage.getItem('dfx.srv.inviteKey')) {
        localStorage.setItem('dfx.srv.inviteKey', 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123_-Q');
      }
    });
    await page.setViewportSize(MOBILE);
    await installDeskAuthenticator(page, true, true);
    await installLoginRoutes(page);
    await installDeskRoutes(page);
    let release: (() => Promise<void>) | undefined;
    await page.route('**/v1/auth/signMessage*', (route) => {
      release = () =>
        route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 503, message: 'Service Unavailable' }),
        });
    });
    await page.goto('/wallet?feature=Passkey&lang=en');
    await waitForPlatform(page);
    await registerThroughGuidance(page);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Receive( or buy)?$/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Scan', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^Send( or sell)?$/ })).toBeDisabled();
    await expect.poll(() => release !== undefined).toBe(true);
    await shot(page, 'passkey-home-invitation-signing.png');

    const settings = page.getByRole('button', { name: 'Settings' });
    await expect(settings).toBeDisabled();
    await page.emulateMedia({ forcedColors: 'active' });
    const [face, edge] = await settings.evaluate((button) => {
      const sample = document.createElement('span');
      sample.style.cssText = 'background: ButtonFace; border: 1px solid GrayText; forced-color-adjust: none';
      button.after(sample);
      const { backgroundColor, borderTopColor } = getComputedStyle(sample);
      sample.remove();
      return [backgroundColor, borderTopColor];
    });
    await expect(settings).toHaveCSS('background-color', face);
    await expect(settings).toHaveCSS('border-top-color', edge);
    await page.emulateMedia({ forcedColors: 'none' });

    await release?.();
    await expect(page.getByRole('status')).toBeVisible();
    // One line is a pill (48px high); a message of several lines is a card, not an oval.
    await expect(page.getByRole('status')).toHaveCSS('border-radius', '26px');
    await expect(page.getByRole('button', { name: /^Receive( or buy)?$/ })).toBeEnabled();
    await shot(page, 'passkey-home-invitation-failed.png');
  });
});

// A DFX session of another account is live on this device (a mail sign-in): the token of wallet-entry.spec.ts, an
// account claim without the wallet's login address, so the session is not the wallet's own. jwt-decode reads it, its
// expiry is in the future and its signature is not checked.
const OTHER_ACCOUNT_TOKEN =
  'eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJleHAiOjQxMDI0NDQ4MDAsImJsb2NrY2hhaW5zIjpbXSwiYWNjb3VudCI6N30.x';

// Before the wallet's DFX sign-in replaces that session it asks (passkey-replace-session-sheet.tsx): Buy in the
// selection behind Receive opens the question over the page, on a phone and on a desktop. Nothing is signed in until Continue.
test.describe('Passkey question before replacing another DFX login', () => {
  for (const [name, size] of [
    ['passkey-replace-session.png', MOBILE],
    ['passkey-replace-session-desktop.png', { width: 1280, height: 720 }],
  ] as const) {
    test(`asks before Buy signs in over another account (${name})`, async ({ page }) => {
      await page.addInitScript((token) => {
        window.localStorage.setItem('dfx.authenticationToken', token);
      }, OTHER_ACCOUNT_TOKEN);
      await page.setViewportSize(size);
      await installDeskAuthenticator(page, true, true);
      await installLoginRoutes(page);
      await installDeskRoutes(page);
      // the other account's session stays signed in: its user loads, and no sign-in may reach the DFX API
      const signIns: string[] = [];
      await page.route('**/v1/auth/signMessage*', (route) => {
        signIns.push(route.request().url());
        return route.abort();
      });
      await page.route('**/v2/**', (route) =>
        fulfillJson(
          route,
          new URL(route.request().url()).pathname === '/v2/user'
            ? {
                mail: 'user@example.com',
                language: { id: 2, name: 'English', symbol: 'EN' },
                kyc: { hash: '' },
                addresses: [],
              }
            : [],
        ),
      );
      await page.goto('/wallet?lang=en');
      await waitForPlatform(page);
      await registerThroughGuidance(page);
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
      await (await openSelection(page, 'Receive')).getByRole('button', { name: /^Buy / }).click();

      const dialog = page.getByRole('dialog', { name: 'Switch your DFX login?' });
      await expect(dialog.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
      await expect(dialog.getByText('If you cancel, you stay signed in as before.')).toBeVisible();
      await shot(page, name);
      expect(signIns).toEqual([]);
    });
  }
});

// The wallet's own buy and sell pages (switch walletTradePages, on in test.json): the page frame while the wallet
// signs in to DFX and after that sign-in failed, with its Try again. The forms inside are the app's buy and sell
// screens and have their baselines there.
test.describe('Passkey trade page states', () => {
  test('shows the buy page while the wallet signs in to DFX', async ({ page }) => {
    await openWallet(page);
    await page.route('**/v1/auth/signMessage*', () => undefined);
    await navigateInApp(page, '/wallet/buy');
    const buy = region(page, 'Buy');
    // The form with placeholders in its final place.
    await expect(buy.getByTestId('passkey-trade-pending-fit')).toBeVisible();
    await expect(buy.getByRole('status')).toHaveText('Connecting to your DFX account…');
    await expect(buy.getByRole('button', { name: 'Back' })).toBeDisabled();
    await shot(page, 'passkey-trade-buy-connecting.png');
  });

  test('shows the sell page after the DFX sign-in failed', async ({ page }) => {
    // The page frame as a build with the switch walletSellFlow off has it; with the switch on the state stands in the
    // fitted screen of the wallet's own sale (wallet-sell-flow.spec.ts).
    await switchSellFlowOff(page);
    await openWallet(page);
    await page.route('**/v1/auth/signMessage*', (route) =>
      fulfillJson(route, { statusCode: 503, message: 'Service Unavailable' }, 503),
    );
    await navigateInApp(page, '/wallet/sell');
    const sell = region(page, 'Sell');
    await expect(sell.getByTestId('passkey-trade-dfx')).toBeVisible();
    const retry = sell.getByRole('button', { name: 'Try again' });
    await expect(retry).toBeEnabled();
    // In the sale's frame Try again stands at the foot, where the pointer may still rest: the image and the colours
    // below are of the button at rest, never of its hover state.
    await page.mouse.move(0, 0);
    await shot(page, 'passkey-trade-sell-dfx-error.png');
    await expectPrimaryLook(retry, true);
    // Disabled while the desk is busy or a payment is being submitted (passkey-desk.tsx), a state no fixture holds
    // still: the button set disabled as React does, after the shot. It takes its own disabled grey and a dark text,
    // never white on grey.
    await retry.evaluate((node) => {
      (node as HTMLButtonElement).disabled = true;
    });
    await expect(retry).toBeDisabled();
    await expectPrimaryLook(retry, false);
  });
});

test.describe('Passkey receive and send states', () => {
  test('shows no address on the receive page before wallet-api named a receive index', async ({ page }) => {
    await openWallet(page, { account: { noReceiveIndex: true } });
    await chooseDeskAction(page, 'Receive');
    await expect(
      page.getByText('The receive address is not known yet. Please try again in a few seconds.', { exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId('passkey-receive-address')).toHaveCount(0);
    await shot(page, 'passkey-receive-pending.png');
  });

  test('shows the reused-address hint on the receive page', async ({ page }) => {
    await openWallet(page, { account: { allUsed: true } });
    await chooseDeskAction(page, 'Receive');
    await expect(page.getByTestId('passkey-receive-reuse')).toBeVisible();
    await shot(page, 'passkey-receive-reuse.png');
  });

  test('asks for an amount on Receive, above the code of its payment link', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    // The price at which 0.0005 BTC is worth SEND_FIAT_VALUE, as on the pages of Send.
    await openLoadedWallet(page, { fiat: true, bitcoinPrice: '217540.00' });
    await chooseDeskAction(page, 'Receive');
    const receive = region(page, 'Receive');
    const address = await receive.getByTestId('passkey-receive-address').getAttribute('aria-label');
    const row = receive.getByRole('button', { name: 'Set an amount', exact: true });
    await expect(row).toHaveAttribute('aria-expanded', 'false');
    await row.click();
    const field = receive.getByRole('textbox', { name: 'Amount', exact: true });
    await field.fill('0.0005');
    await receive.getByRole('textbox', { name: /^Note for the payer/ }).fill('Dinner');
    await expect(receive.getByRole('button', { name: 'CHF', exact: true })).toBeVisible();
    await expect(receive.getByTestId('passkey-receive-counter')).toContainText(`CHF ${SEND_FIAT_VALUE}`);
    await shot(page, 'passkey-receive-amount.png');

    await receive.getByRole('button', { name: 'Apply', exact: true }).click();
    const asked = receive.getByTestId('passkey-receive-asked');
    await expect(asked).toContainText('0.0005 BTC');
    await expect(asked).toContainText(`CHF ${SEND_FIAT_VALUE}`);
    await expect(asked).toContainText('Dinner');
    await expect(receive.getByRole('button', { name: 'Change amount', exact: true })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await shot(page, 'passkey-receive-asked.png');
    await receive.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(`bitcoin:${address}?amount=0.0005&label=Dinner`);
  });

  test('shows a payment that comes in while Receive is open, then its confirmation', async ({ page }) => {
    const account = { history: [DESK_RECEIVED] };
    await openLoadedWallet(page, { account });
    await chooseDeskAction(page, 'Receive');
    await expect(page.getByTestId('passkey-receive-address')).toBeVisible();
    // The wallet loads its account again when the window gets the focus (passkey-live.ts), as after an event of wallet-api.
    const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
    account.history = [DESK_UNCONFIRMED, DESK_RECEIVED];
    await refresh();
    const done = page.getByTestId('passkey-send-done');
    await expect(done.getByRole('status')).toHaveText('Payment on its way');
    await expect(done.getByRole('heading')).toBeFocused();
    await expect(page.getByTestId('passkey-send-done-amount')).toHaveText('+0.00025 BTC');
    await expect(page.getByText('Waiting for confirmation', { exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-receive-qr')).toHaveCount(0);
    // The payment stands alone, also where the session has one network, whose name then stands above the deposit view.
    await expect(page.getByTestId('passkey-network-choice')).toBeHidden();
    await expect(page.getByTestId('passkey-deposit-network')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeHidden();
    await shot(page, 'passkey-receive-incoming.png');

    account.history = [{ ...DESK_UNCONFIRMED, confirmed: true, height: 210, confirmations: 1 }, DESK_RECEIVED];
    await refresh();
    await expect(done.getByRole('status')).toHaveText('Payment received');
    await shot(page, 'passkey-receive-incoming-confirmed.png');
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(page).toHaveURL(/\/wallet(?:\?|$)/);
  });

  test('shows the copied receive address', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openWallet(page);
    await chooseDeskAction(page, 'Receive');
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(page.getByTestId('passkey-receive-copy-status')).toHaveText('Address copied');
    await expect(page.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
    await shot(page, 'passkey-receive-copied.png');
  });

  test('shows that the receive address could not be copied', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      document.execCommand = () => false;
    });
    await openWallet(page);
    await chooseDeskAction(page, 'Receive');
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(page.getByTestId('passkey-receive-copy-status')).toHaveText('Clipboard is not available.');
    await expect(page.getByRole('button', { name: 'Not copied', exact: true })).toBeVisible();
    await shot(page, 'passkey-receive-no-clipboard.png');
  });

  test('shows that sending is not available without Bitcoin', async ({ page }) => {
    await openWallet(page, {
      config: {
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: true,
          BitcoinTestnet4: true,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: true,
        },
        families: { bitcoin: false, evm: true, spark: false },
      },
    });
    const dock = page.getByRole('navigation', { name: 'Actions' });
    await expect(dock.getByRole('button', { name: 'Receive', exact: true })).toBeEnabled();
    await expect(dock.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    await expect(dock.locator('[aria-haspopup]')).toHaveCount(0);
    await shot(page, 'passkey-dock-direct.png');
    await page.setViewportSize({ width: 1280, height: 720 });
    await shot(page, 'passkey-dock-direct-desk.png');
    await page.setViewportSize(MOBILE);
    await chooseDeskAction(page, 'Send');
    await expect(page.getByText('Sending is not available for this wallet yet.', { exact: true })).toBeVisible();
    await expectBarTop(page);
    await shot(page, 'passkey-send-unavailable.png');
  });

  test('shows the amount without fee estimates', async ({ page }) => {
    await openLoadedWallet(page, { feesFail: true });
    const amount = await openSendAmount(page);
    const toReview = amount.getByRole('button', { name: TO_REVIEW });
    await expect(toReview).toBeDisabled();
    await amount.getByLabel('Amount (BTC)').fill(SEND_AMOUNT_BTC);
    // The form names no fee; the note stands on the review.
    await expect(toReview).toBeEnabled();
    await shot(page, 'passkey-send-fees-failed.png');
  });

  test('shows the payment while wallet-api prepares it', async ({ page }) => {
    await openLoadedWallet(page);
    await page.route('**/v1/wallet/bitcoin/BitcoinRegtest/prepare', () => undefined);
    await preparePayment(page);
    const amount = page.getByTestId('passkey-send-form');
    await expect(amount.getByRole('button', { name: TO_REVIEW })).toHaveAttribute('aria-busy', 'true');
    await expect(amount.getByRole('button', { name: 'Send everything' })).toBeDisabled();
    await shot(page, 'passkey-send-preparing.png');
  });

  test('shows the review of a prepared PSBT and the sent payment', async ({ page }) => {
    await openLoadedWallet(page, { prepare: true, submit: 'ok' });
    await preparePayment(page);
    const review = page.getByTestId('passkey-send-review');
    await expect(review).toBeVisible();
    await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
    await shot(page, 'passkey-send-review.png');
    await review.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByText('Payment sent', { exact: true })).toBeVisible();
    await shot(page, 'passkey-send-done.png');
  });

  test('shows the copied transaction id of the sent payment', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openLoadedWallet(page, { prepare: true, submit: 'ok' });
    await preparePayment(page);
    await page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' }).click();
    await page.getByRole('button', { name: 'Copy transaction ID' }).click();
    await expect(page.getByTestId('passkey-send-copy-status')).toHaveText('Transaction ID copied');
    await shot(page, 'passkey-send-done-copied.png');
  });

  test('shows that the transaction id of the sent payment could not be copied', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      document.execCommand = () => false;
    });
    await openLoadedWallet(page, { prepare: true, submit: 'ok' });
    await preparePayment(page);
    await page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' }).click();
    await page.getByRole('button', { name: 'Copy transaction ID' }).click();
    await expect(page.getByTestId('passkey-send-copy-status')).toHaveText('Clipboard is not available.');
    await shot(page, 'passkey-send-done-no-clipboard.png');
  });

  // Switch walletFiatValues (test.json) with wallet-api's feature fiatValues on: the value of the typed amount in
  // the display currency (CHF) below the field, and the values of the prepare answer on the review and the sent payment.
  test('shows the fiat values of the amount, the review and the sent payment', async ({ page }) => {
    await openLoadedWallet(page, { prepare: true, submit: 'ok', fiat: true });
    const amount = await openSendAmount(page);
    // walletBtcAmount (test.json): the amount is typed in BTC, and the value is asked for its whole sats.
    await amount.getByLabel('Amount (BTC)').fill(SEND_AMOUNT_BTC);
    // A regtest wallet: wallet-api marks the values as test values, shown with the hint of the wallet card.
    const hint = 'Test value at the Bitcoin price';
    const amountFiat = amount.getByTestId('passkey-amount-fiat');
    await expect(amountFiat).toHaveText(`≈ CHF ${SEND_FIAT_VALUE}${hint}`);
    await shot(page, 'passkey-send-amount-fiat.png');
    // walletFiatAmount (test.json): with a price the amount can be typed in the display currency; the way back gives the
    // same sats.
    for (const name of ['CHF', 'BTC']) await amount.getByRole('button', { name, exact: true }).click();
    await expect(amount.getByLabel('Amount (BTC)')).toHaveValue(SEND_AMOUNT_BTC);
    await amount.getByRole('button', { name: TO_REVIEW }).click();
    const review = page.getByTestId('passkey-send-review');
    await expect(review.getByText(`${SEND_AMOUNT_BTC} BTC`, { exact: true })).toBeVisible();
    await expect(review.getByTestId('passkey-review-fiat')).toHaveText(`≈ CHF ${SEND_PREPARE_FIAT.chf.amount}${hint}`);
    await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
    await shot(page, 'passkey-send-review-fiat.png');
    await review.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByText('Payment sent', { exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-send-done-fiat')).toHaveText(`≈ CHF ${SEND_PREPARE_FIAT.chf.amount}${hint}`);
    await shot(page, 'passkey-send-done-fiat.png');
  });

  // The same values while wallet-api's stored price is older than its freshness limit: the value route and prepare's
  // `fiat` answer `stale: true`, and every value carries the mark of a price that is not current (DFXswiss/app#2106).
  test('marks the fiat values of a stale price on the amount, the review and the sent payment', async ({ page }) => {
    await openLoadedWallet(page, { prepare: true, submit: 'ok', fiat: true, fiatStale: true });
    const amount = await openSendAmount(page);
    await amount.getByLabel('Amount (BTC)').fill(SEND_AMOUNT_BTC);
    const hint = 'Test value at the Bitcoin price';
    const mark = 'Prices are not current.';
    await expect(amount.getByTestId('passkey-amount-fiat')).toHaveText(`≈ CHF ${SEND_FIAT_VALUE}${hint}${mark}`);
    await expect(amount.getByTestId('passkey-amount-fiat-stale')).toHaveText(mark);
    await shot(page, 'passkey-send-amount-fiat-stale.png');
    await amount.getByRole('button', { name: TO_REVIEW }).click();
    const review = page.getByTestId('passkey-send-review');
    await expect(review.getByTestId('passkey-review-fiat')).toHaveText(
      `≈ CHF ${SEND_PREPARE_FIAT.chf.amount}${hint}${mark}`,
    );
    await expect(review.getByTestId('passkey-send-fee-fiat')).toHaveText(`≈ CHF ${SEND_PREPARE_FIAT.chf.fee}${mark}`);
    await expectFeeAtRight(review.getByTestId('passkey-send-fee-fiat'));
    await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
    await shot(page, 'passkey-send-review-fiat-stale.png');
    await review.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByText('Payment sent', { exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-send-done-fiat')).toHaveText(
      `≈ CHF ${SEND_PREPARE_FIAT.chf.amount}${hint}${mark}`,
    );
    await expectFeeAtRight(page.getByTestId('passkey-send-done').getByTestId('passkey-send-fee-fiat'));
    await shot(page, 'passkey-send-done-fiat-stale.png');
  });

  // An amount typed in CHF (switch walletFiatAmount, test.json) at a stale price of one bitcoin: the value route answers
  // the desk's placeholder value (SEND_FIAT_VALUE) for one bitcoin, marked `stale`, so the BTC the CHF amount names and
  // the balance in CHF carry the same mark (DFXswiss/app#2106).
  test('marks the BTC and the balance of an amount typed in CHF at a stale price', async ({ page }) => {
    await openLoadedWallet(page, { prepare: true, submit: 'ok', fiat: true, fiatStale: true });
    const amount = await openSendAmount(page);
    await amount.getByRole('button', { name: 'CHF', exact: true }).click();
    // CHF 0.10 at CHF 108.77 per bitcoin: 91 937 sats (half up), below the desk's balance.
    await amount.getByLabel('Amount (CHF)').fill('0.10');
    await expect(amount.getByTestId('passkey-amount-btc')).toHaveText(
      '≈ 0.00091937 BTCTest value at the Bitcoin pricePrices are not current.',
    );
    await expect(amount.getByTestId('passkey-amount-fiat')).toHaveCount(0);
    await expect(amount.locator('#passkey-send-amount-note')).toBeEmpty();
    await shot(page, 'passkey-send-amount-chf-stale.png');
  });

  test('shows a payment that was already submitted', async ({ page }) => {
    await openLoadedWallet(page, { prepare: true, submit: 'already' });
    await preparePayment(page);
    await page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByText('This payment was already submitted.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-send-already.png');
  });

  // The passkey confirmation of every transaction (wallet-api transactionPasskeyConfirmation, on in BITCOIN_ONLY): after
  // "Confirm and send" the passkey confirms exactly this payment before it is signed. A ceremony the person cancels, one
  // that could not start, and a confirmation wallet-api refused at submit: nothing was sent, and the page says so. A PRF
  // wallet and a password wallet show the same screens (both confirm with the passkey alone), so each has one baseline.
  for (const [name, options, text] of [
    ['passkey-send-not-confirmed.png', { cancelPasskey: true }, 'Not confirmed with your passkey. Nothing was sent.'],
    [
      'passkey-send-confirmation-failed.png',
      { confirmBegin: { statusCode: 503, code: 'ChallengeLockBusy', message: 'ChallengeLockBusy' } },
      'Your passkey could not confirm this. Nothing was sent. Please try again.',
    ],
    [
      'passkey-send-confirmation-refused.png',
      { submit: 'confirmation-invalid' },
      'The confirmation of this payment is not valid. Nothing was sent.',
    ],
    // The tab read the feature as off (the config answers no switch) while wallet-api has it on: no ceremony ran, and
    // wallet-api refuses the signed submit without a confirmation with its sentence.
    [
      'passkey-send-confirmation-required.png',
      {
        config: {
          networks: {
            Bitcoin: true,
            BitcoinMutinynet: true,
            BitcoinTestnet4: true,
            BitcoinRegtest: true,
            Spark: true,
            Lightning: true,
            Ethereum: true,
            Waystone: true,
          },
          families: { bitcoin: true, evm: false, spark: false },
        },
        submit: 'confirmation-required',
      },
      'Please confirm this payment. Nothing was sent.',
    ],
  ] as const) {
    test(`shows a payment whose passkey confirmation ended as ${name}`, async ({ page }) => {
      const defaults = { cancelPasskey: false, submit: 'ok' as const };
      const { cancelPasskey, ...routes } = { ...defaults, ...options };
      await openLoadedWallet(page, { prepare: true, ...routes });
      await preparePayment(page);
      if (cancelPasskey) await cancelNextPasskey(page);
      await page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' }).click();
      await expect(page.getByText(text)).toBeVisible();
      await expect(page.getByText('Payment sent', { exact: true })).toHaveCount(0);
      await shot(page, name);
    });
  }

  // The code of the send pages is a file of its own (passkey-send-views.tsx), which the desk asks for beside its data.
  test('says that the code of the send pages did not load, and loads it with Try again', async ({ page }) => {
    let blocked = true;
    await page.route(/passkey-send-glass[^/]*\.js$/, (route) => (blocked ? route.abort() : route.fallback()));
    await openLoadedWallet(page);
    const row = page.locator('.passkey-action-choice').getByRole('button', { name: /^Send Enter/ });
    await page
      .getByRole('navigation', { name: 'Actions' })
      .getByRole('button', { name: /^Send( or sell)?$/ })
      .click();
    await row.click();
    const failed = page.getByTestId('passkey-send-code-failed');
    await expect(failed.getByRole('alert')).toContainText('DFX could not be reached');
    await expect(page.getByTestId('passkey-send-form')).toHaveCount(0);
    await shot(page, 'passkey-send-code-failed.png');
    await failed.getByRole('button', { name: 'Try again' }).click();
    await expect(failed).toBeVisible();
    blocked = false;
    await failed.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByTestId('passkey-send-form')).toBeVisible();
    await expect(failed).toHaveCount(0);
  });

  // wallet-api answers that the confirmed payment can no longer be sent (410 PrepareExpired): nothing was sent, and the
  // page prepares the same payment again and shows it for a new confirmation. When that one ends the same way, the page
  // says so and the person decides. The prepare-changed and sign-check-refused texts of the send have no state of their
  // own: no visitor reaches them (e2e/visual/passkey-catalog.json names why).
  test('prepares a payment again that can no longer be sent, and says so when that one ends too', async ({ page }) => {
    await openLoadedWallet(page, { prepare: true, submit: 'expired' });
    await preparePayment(page);
    const review = page.getByTestId('passkey-send-review');
    await review.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByTestId('passkey-send-prepared-again')).toContainText(
      'This payment had to be prepared again. Nothing was sent. Check it and confirm again.',
    );
    await expect(page.getByText('Payment sent', { exact: true })).toHaveCount(0);
    await shot(page, 'passkey-send-prepared-again.png');

    await review.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(
      page.getByText('This payment can no longer be sent. Nothing was sent. Please start it again.'),
    ).toBeVisible();
    await expect(page.getByText('Payment sent', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await shot(page, 'passkey-send-prepare-expired.png');
  });
});

// The next passkey ceremony is cancelled, as when the person closes the browser's passkey prompt.
async function cancelNextPasskey(page: Page): Promise<void> {
  await page.evaluate(() => {
    const credentials = navigator.credentials;
    const get = credentials.get;
    credentials.get = (() => {
      credentials.get = get;
      return Promise.reject(new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError'));
    }) as CredentialsContainer['get'];
  });
}

// DFX Ultra (switch `ultra`, on in test.json, which this gate builds with): Settings → DFX Ultra.
test.describe('DFX Ultra states', () => {
  async function openUltra(page: Page): Promise<Locator> {
    await openLoadedWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Security');
    await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'DFX Ultra' }).click();
    const ultra = region(page, 'DFX Ultra');
    await expect(ultra.getByRole('button', { name: 'Choose your setup' })).toBeVisible();
    const heading = ultra.getByTestId('passkey-ultra-intro').getByRole('heading', { level: 2 });
    expect((await heading.boundingBox())?.x).toBe(16);
    return ultra;
  }

  test('keeps the description and warning aligned in the lifted Ultra lens', async ({ page }) => {
    const ultra = await openUltra(page);
    await ultra.getByRole('button', { name: 'Choose your setup' }).click();
    const group = ultra.getByRole('group', { name: 'Choose your setup' });
    const alternative = group.getByRole('button').nth(1);
    const source = alternative.locator('span.block');
    await expect(source).toHaveCount(2);
    await alternative.hover();
    await page.mouse.down();
    try {
      const labels = group.locator('[data-glass-lens-layer="labels"]');
      await expect(labels).toBeAttached();
      for (const [index, text] of (await source.allTextContents()).entries()) {
        const copy = labels.getByText(text, { exact: true });
        await expect(copy).toHaveCSS('text-align', 'left');
        await expect(copy).toHaveCSS('justify-items', 'stretch');
        await expect(copy).toHaveCSS('width', await source.nth(index).evaluate((line) => getComputedStyle(line).width));
      }
    } finally {
      await page.mouse.up();
    }
  });

  test('shows the explanation, the setup choice and the summary of each setup', async ({ page }) => {
    const ultra = await openUltra(page);
    await shot(page, 'passkey-ultra-intro.png');

    await ultra.getByRole('button', { name: 'Choose your setup' }).click();
    const continueButton = ultra.getByRole('button', { name: 'Continue', exact: true });
    await expect(continueButton).toBeDisabled();
    await shot(page, 'passkey-ultra-setup.png');

    const setups = ultra.getByRole('group', { name: 'Choose your setup' }).getByRole('button');
    await expect(setups.nth(0).locator('b')).toHaveCSS('font-weight', '400');
    await setups.nth(0).click();
    await expect(setups.nth(0).locator('b')).toHaveCSS('font-weight', '600');
    await continueButton.click();
    await expect(ultra.getByRole('button', { name: 'Activate DFX Ultra' })).toBeDisabled();
    await shot(page, 'passkey-ultra-summary.png');

    await ultra.getByRole('button', { name: 'Change setup' }).click();
    await setups.nth(1).click();
    await expect(setups.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(setups.nth(0).locator('b')).toHaveCSS('font-weight', '400');
    await expect(setups.nth(1).locator('b')).toHaveCSS('font-weight', '600');
    await shot(page, 'passkey-ultra-setup-alternative.png');

    await ultra.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(ultra.getByRole('note')).toBeVisible();
    await shot(page, 'passkey-ultra-summary-alternative.png');
  });
});

test.describe('Passkey sheet states', () => {
  test('shows a failed DFX sign-in on the selection of Send', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openLoadedWallet(page);
    await page.route('**/v1/auth/signMessage*', (route) =>
      fulfillJson(route, { statusCode: 503, message: 'Service Unavailable' }, 503),
    );
    await page.getByRole('button', { name: 'Send or sell' }).click();
    await region(page, 'Send')
      .getByRole('button', { name: /^Sell / })
      .click();
    await expect(page.getByText('DFX could not be reached', { exact: true })).toBeVisible();
    await shot(page, 'passkey-glass-home-dfx-error.png');
    await page.setViewportSize(DESKTOP);
    await shot(page, 'passkey-glass-home-dfx-error-desk.png');
  });

  test('shows the display choice in both positions and the opaque desk', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openLoadedWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await sheet.getByRole('button', { name: 'Display', exact: true }).click();
    const effect = sheet.getByRole('group', { name: 'Glass effect' });
    const off = effect.getByRole('button', { name: 'Off' });
    const on = effect.getByRole('button', { name: 'On' });
    await expect(on).toHaveAttribute('aria-pressed', 'true');
    await off.focus();
    await shot(page, 'passkey-glass-settings-on.png');
    await off.press('Space');
    await expect(off).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-glass-filters]')).toHaveCount(0);
    // The ring of the keyboard focus belongs to the picture above only: these show the sheet at rest.
    await off.blur();
    await shot(page, 'passkey-glass-settings-off.png');
    await page.setViewportSize(DESKTOP);
    await expect(off).toHaveAttribute('aria-pressed', 'true');
    await shot(page, 'passkey-glass-settings-off-desk.png');
    await page.setViewportSize(MOBILE);
    await sheet.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(sheet).not.toBeAttached();
    await expect(page.getByRole('button', { name: 'Scan' })).toBeVisible();
    await shot(page, 'passkey-glass-home-off.png');
    await page.setViewportSize(DESKTOP);
    await expect(page.locator('#app-root')).toHaveClass(/dfx-wallet-opaque/);
    await shot(page, 'passkey-glass-home-off-desk.png');
  });

  test('shows the disabled display choice and the desk in forced colours', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' });
    await openLoadedWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await sheet.getByRole('button', { name: 'Display', exact: true }).click();
    const off = sheet.getByRole('group', { name: 'Glass effect' }).getByRole('button', { name: 'Off' });
    await expect(off).toBeDisabled();
    await expect(off).toHaveAttribute('aria-pressed', 'true');
    await shot(page, 'passkey-glass-settings-forced.png');
    await page.setViewportSize(DESKTOP);
    await shot(page, 'passkey-glass-settings-forced-desk.png');
    await page.setViewportSize(MOBILE);
    await sheet.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(sheet).not.toBeAttached();
    const scan = page.getByRole('button', { name: 'Scan' });
    await expect(scan).toBeVisible();
    await expectSystemEdge(scan);
    await shot(page, 'passkey-glass-home-forced.png');
    await page.setViewportSize(DESKTOP);
    await shot(page, 'passkey-glass-home-forced-desk.png');
  });

  test('shows the Receive choice with the glass effect off', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => localStorage.setItem('dfx.wallet.glass', 'off'));
    await openLoadedWallet(page);
    await expect(page.locator('#app-root')).toHaveClass(/dfx-wallet-opaque/);
    await page.getByRole('button', { name: 'Receive or buy' }).click();
    await expect(region(page, 'Receive').getByRole('button', { name: /^Buy / })).toBeVisible();
    await shot(page, 'passkey-glass-choice-off.png');
    await page.setViewportSize(DESKTOP);
    await shot(page, 'passkey-glass-choice-off-desk.png');
  });

  test('shows the Send choice with the glass effect off', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => localStorage.setItem('dfx.wallet.glass', 'off'));
    await openLoadedWallet(page);
    await expect(page.locator('#app-root')).toHaveClass(/dfx-wallet-opaque/);
    await page.getByRole('button', { name: 'Send or sell' }).click();
    const sheet = region(page, 'Send');
    await expect(sheet.getByRole('button', { name: /^Sell / })).toBeVisible();
    await expect(sheet.getByRole('button', { name: /^Send to a contact/ })).toBeDisabled();
    await shot(page, 'passkey-glass-send-choice-off.png');
    await page.setViewportSize(DESKTOP);
    await shot(page, 'passkey-glass-send-choice-off-desk.png');
  });

  test('shows a failed reload in the settings', async ({ page }) => {
    await openLoadedWallet(page);
    await overrideAccount(page, failAccount);
    await openSettingsAtRest(page);
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Reload data' }).click();
    // wallet-api's sentence, never its code.
    const alert = page.getByRole('dialog', { name: 'Settings' }).getByRole('alert');
    await expect(alert).toHaveText('Your wallet was refreshed too often. Please try again in a minute.');
    // The sentence sits at the top of the sheet, far above Reload data: the visitor must see it, also on a phone.
    await expect(alert).toBeInViewport();
    await shot(page, 'passkey-settings-error.png');
  });

  test('shows the settings while an action runs', async ({ page }) => {
    await openLoadedWallet(page);
    await page.route('**/v1/wallet/**/credentials', () => undefined);
    await openSettingsAtRest(page);
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Check passkey status' }).click();
    await expect(page.getByRole('button', { name: 'Reload data' })).toBeDisabled();
    await shot(page, 'passkey-settings-busy.png');
  });

  async function confirmWords(page: Page): Promise<void> {
    await confirmWordsPoints(await openWordsPage(page));
  }

  test('shows the recovery words page while the passkey is asked', async ({ page }) => {
    await openLoadedWallet(page);
    await confirmWords(page);
    await setGetMode(page, 'hold');
    await page.getByRole('button', { name: 'Show words' }).click();
    await expect(page.getByRole('button', { name: 'Show words' })).toBeDisabled();
    await shot(page, 'passkey-words-busy.png');
  });

  test('shows the recovery words page after the passkey was dismissed', async ({ page }) => {
    await openLoadedWallet(page);
    await confirmWords(page);
    await setGetMode(page, 'fail');
    await page.getByRole('button', { name: 'Show words' }).click();
    await expect(page.getByRole('region', { name: 'Recovery words', exact: true }).getByRole('alert')).toBeVisible();
    await shot(page, 'passkey-words-error.png');
  });

  test('shows the block sheet confirmed and while it runs', async ({ page }) => {
    await openLoadedWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Danger zone' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    await page.getByLabel('I understand that this cannot be undone.').check();
    const block = page
      .getByRole('region', { name: 'Block passkey', exact: true })
      .getByRole('button', { name: 'Block passkey', exact: true });
    await expect(block).toBeEnabled();
    await shot(page, 'passkey-revoke-confirmed.png');
    await setGetMode(page, 'hold');
    await page.route('**/v1/wallet/**/revoke/finish', () => undefined);
    await block.click();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await shot(page, 'passkey-revoke-busy.png');
  });
});

test.describe('Passkey transaction page', () => {
  test('shows a received transaction and the copied transaction id', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openLoadedWallet(page);
    await openHistory(page);
    await page.getByRole('button', { name: /Received Bitcoin/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Received Bitcoin' })).toBeVisible();
    await shot(page, 'passkey-tx-received.png');
    await page.getByRole('button', { name: 'Copy transaction ID' }).click();
    await expect(page.getByText('Transaction ID copied', { exact: true })).toBeVisible();
    await shot(page, 'passkey-tx-copied.png');
  });

  test('shows that the clipboard is not available', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    });
    await openLoadedWallet(page);
    await openHistory(page);
    await page.getByRole('button', { name: /Received Bitcoin/ }).click();
    await page.getByRole('button', { name: 'Copy transaction ID' }).click();
    await expect(page.getByText('Clipboard is not available.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-tx-no-clipboard.png');
  });

  test('shows a sent transaction with its fee', async ({ page }) => {
    await openWallet(page, { account: { history: [DESK_SENT, DESK_RECEIVED] } });
    await openHistory(page);
    await page.getByRole('button', { name: /Sent Bitcoin/ }).click();
    await expect(page.getByText('Network fee', { exact: true })).toBeVisible();
    await shot(page, 'passkey-tx-sent.png');
  });

  test('shows an unconfirmed transaction', async ({ page }) => {
    await openWallet(page, { account: { history: [DESK_UNCONFIRMED, DESK_RECEIVED] } });
    await openHistory(page);
    await page
      .getByRole('button', { name: /Unconfirmed/ })
      .first()
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Received Bitcoin' })).toBeVisible();
    await expect(txFact(page, 'Status')).toHaveText('Unconfirmed');
    await expect(txFact(page, 'Date')).toHaveText('Not yet in a block');
    await expect(txFact(page, 'Block height')).toHaveText('Not yet in a block');
    await shot(page, 'passkey-tx-unconfirmed.png');
  });

  test('shows the loading and the failed transaction page', async ({ page }) => {
    await openLoadedWallet(page);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await overrideAccount(page, async (route) => {
      await held;
      await failAccount(route);
    });
    await navigateInApp(page, `/wallet/tx/${DESK_RECEIVED.txid}?feature=Passkey`);
    await expect(page.getByText('Loading transaction…', { exact: true })).toBeVisible();
    await shot(page, 'passkey-tx-loading.png');
    release();
    await expect(page.getByText('Could not load the transaction.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-tx-error.png');
  });

  // Opened from its history row the page has the status, the note and the card of the loaded page from the start.
  for (const [name, row, status] of [
    ['a confirmed', DESK_RECEIVED, 'Confirmed'],
    ['an unconfirmed', DESK_UNCONFIRMED, 'Unconfirmed'],
  ] as const) {
    test(`shows the status, the note and the card of ${name} transaction while it loads`, async ({ page }) => {
      await openWallet(page, { account: { history: [row] } });
      await openHistory(page);
      const entry = page.getByRole('button', { name: /Received Bitcoin/ }).first();
      await expect(entry).toBeVisible();
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      await overrideAccount(page, async (route) => {
        await held;
        await route.fallback();
      });
      await entry.click();
      const note = page.getByText(
        'The Bitcoin network is still confirming the transaction. You do not have to do anything.',
        { exact: true },
      );
      const card = () =>
        page
          .locator('main dl')
          .first()
          .evaluate((element) => {
            const { left, top, width } = element.getBoundingClientRect();
            const { backgroundColor, borderRadius } = getComputedStyle(element);
            return { place: [left, top, width].map(Math.round), backgroundColor, borderRadius };
          });
      await expect(page.getByText('Loading transaction…', { exact: true })).toBeVisible();
      await expect(txFact(page, 'Status')).toHaveText(status);
      await expect(note).toHaveCount(status === 'Unconfirmed' ? 1 : 0);
      await waitForGlassRest(page);
      const loading = await card();
      release();
      await expect(page.getByTestId('passkey-tx-pending')).toHaveCount(0);
      await expect(txFact(page, 'Status')).toHaveText(status);
      await expect(note).toHaveCount(status === 'Unconfirmed' ? 1 : 0);
      expect(await card()).toEqual(loading);
    });
  }

  // Opened from its history row the page shows at once what the row knows; the values it shares with the loaded page
  // stay where they are when the answer comes.
  test('shows what the history row knows while the transaction loads', async ({ page }) => {
    await openLoadedWallet(page);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await overrideAccount(page, async (route) => {
      await held;
      await route.fallback();
    });
    await openHistory(page);
    await page
      .getByRole('button', { name: /Received Bitcoin/ })
      .first()
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Received Bitcoin' })).toBeVisible();
    await expect(page.getByText('Loading transaction…', { exact: true })).toBeVisible();
    await shot(page, 'passkey-tx-known.png');
    const places = () =>
      page.evaluate(() =>
        [
          document.querySelector('h1'),
          ...Array.from(document.querySelectorAll('dl > div'))
            .slice(0, 2)
            .flatMap((row) => [row.querySelector('dt'), row.querySelector('dd')]),
        ].map((element) => {
          const box = (element as Element).getBoundingClientRect();
          return `${element?.textContent} ${Math.round(box.top)}-${Math.round(box.bottom)}`;
        }),
      );
    const known = await places();
    release();
    await expect(page.getByTestId('passkey-tx-pending')).toHaveCount(0);
    expect(await places()).toEqual(known);
  });

  test('shows a transaction that is not in this wallet', async ({ page }) => {
    await openLoadedWallet(page);
    await navigateInApp(page, `/wallet/tx/${'0'.repeat(64)}?feature=Passkey`);
    await expect(
      page.getByText('This transaction is not in the history of this wallet.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-tx-missing.png');
  });

  test('shows a transaction that is not in the loaded history', async ({ page }) => {
    await openLoadedWallet(page, { account: { historyComplete: false } });
    await navigateInApp(page, `/wallet/tx/${'0'.repeat(64)}?feature=Passkey`);
    await expect(page.getByText(/not in the loaded history/)).toBeVisible();
    await shot(page, 'passkey-tx-missing-capped.png');
  });

  test('shows a payment wallet-api still sends on its transaction page', async ({ page }) => {
    const queued = deskOutgoing('9'.repeat(64), 'queued');
    await openLoadedWallet(page, { account: { unresolvedPayment: queued, outgoing: [queued] } });
    await navigateInApp(page, `/wallet/tx/${'9'.repeat(64)}?feature=Passkey`);
    await expect(page.getByRole('heading', { level: 1, name: 'Being sent' })).toBeVisible();
    await shot(page, 'passkey-tx-sending.png');
  });
});

// The details page of an asset (/wallet/asset/:asset), with the answers of helpers/passkey-asset.ts.
test.describe('Passkey asset page', () => {
  // The desk's list of assets does not have `BTC`, so the page asks for its name itself.
  async function openAsset(
    page: Page,
    fixture: AssetFixture,
    asset = 'BTC',
    desk: DeskRouteOptions = {},
  ): Promise<void> {
    await openLoadedWallet(page, desk);
    await installAssetRoutes(page, fixture);
    await navigateInApp(page, `/wallet/asset/${asset}?feature=Passkey`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }

  test('shows the price, the chart with its change and the position over two networks', async ({ page }) => {
    await openAsset(page, 'known');
    await expect(page.getByRole('heading', { level: 1, name: 'Bitcoin' })).toBeVisible();
    await expect(page.getByTestId('passkey-asset-price')).toHaveText('CHF 80,000.00');
    await expect(page.getByTestId('passkey-asset-chart')).toBeVisible();
    await expect(page.getByTestId('passkey-asset-change')).toContainText('+CHF 4,800.00 (+6.38 %)');
    await expect(txFact(page, 'Balance')).toHaveText('0.02 BTC');
    await expect(txFact(page, 'Value')).toHaveText('CHF 1,600.00');
    await expect(page.getByTestId('passkey-asset-network')).toHaveCount(2);
    await shot(page, 'passkey-asset.png');
    // The change of a period the history does not reach back over names the day it starts on.
    await page.getByRole('button', { name: '1Y', exact: true }).click();
    await expect(page.getByTestId('passkey-asset-change')).toContainText('The price history starts on');
    await shot(page, 'passkey-asset-year.png');
  });

  test('marks a price and a balance that are not current, simulated prices and a test coin', async ({ page }) => {
    // No list has a name for the test coin here: the page shows its key.
    await openAsset(page, 'stale', 'test:BTC', { portfolio: 'registryOff' });
    await expect(page.getByRole('heading', { level: 1, name: 'test:BTC' })).toBeVisible();
    await expect(page.getByTestId('passkey-asset-price')).toHaveAttribute('data-state', 'stale');
    await expect(page.getByTestId('passkey-test-value')).toBeVisible();
    await expect(page.getByTestId('passkey-asset-chart-note')).toBeVisible();
    await expect(page.getByTestId('passkey-asset-position-note')).toBeVisible();
    await shot(page, 'passkey-asset-stale.png');
  });

  test('says that the price of an asset is not known and shows no zero', async ({ page }) => {
    await openAsset(page, 'unknown');
    await expect(page.getByTestId('passkey-asset-price')).toHaveText('Price not known');
    await expect(txFact(page, 'Value')).toHaveText('Value not known');
    await expect(page.getByTestId('passkey-asset-chart-empty')).toBeVisible();
    await shot(page, 'passkey-asset-unknown.png');
  });

  test('says that prices and balances are not synchronized yet', async ({ page }) => {
    await openAsset(page, 'syncing');
    await expect(txFact(page, 'Balance')).toHaveText('Syncing…');
    await shot(page, 'passkey-asset-syncing.png');
  });

  test('shows price and chart of a wallet-api that does not serve the position', async ({ page }) => {
    await openAsset(page, 'unserved');
    await expect(page.getByTestId('passkey-asset-price')).toHaveText('CHF 80,000.00');
    await expect(page.getByText('Your position is not available at the moment.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-asset-no-position.png');
  });

  test('shows the loading and the failed page', async ({ page }) => {
    await openAsset(page, 'hold');
    await expect(page.getByTestId('passkey-asset-price-skeleton')).toBeVisible();
    await expect(page.getByTestId('passkey-asset-position-skeleton')).toBeVisible();
    await shot(page, 'passkey-asset-loading.png');
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet(?:\?|$)/);
    await installAssetRoutes(page, 'fail');
    await navigateInApp(page, '/wallet/asset/BTC?feature=Passkey');
    await expect(page.getByText('Could not load the price.', { exact: true })).toBeVisible();
    await expect(page.getByText('Could not load your position.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(3);
    await shot(page, 'passkey-asset-error.png');
  });

  // The window gets the focus: the open wallet reads its data again in the background.
  async function readAgain(page: Page, fixture: AssetFixture): Promise<void> {
    await expect(page.getByTestId('passkey-asset-chart')).toBeVisible();
    await expect(page.getByTestId('passkey-asset-network')).toHaveCount(2);
    await installAssetRoutes(page, fixture);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  }

  test('marks the position whose last update failed beside a current price and chart', async ({ page }) => {
    await openAsset(page, 'known');
    await readAgain(page, 'positionFails');
    const mark = page.getByTestId('passkey-asset-outdated');
    await expect(mark).toHaveCount(1);
    await expect(mark).toContainText('The balance is not current. The latest update has not arrived.');
    await expect(txFact(page, 'Balance')).toHaveText('0.02 BTC');
    await shot(page, 'passkey-asset-outdated.png');
  });

  test('shows no old figure once the wallet session has ended', async ({ page }) => {
    await openAsset(page, 'known');
    await readAgain(page, 'signedOut');
    await expect(page.getByRole('alert')).toHaveText('Your wallet session has ended. Please log in again.');
    await expect(page.getByTestId('passkey-asset-price')).toHaveCount(0);
    await shot(page, 'passkey-asset-session-ended.png');
  });

  test('says that live updates are interrupted while the event stream is down', async ({ page }) => {
    await page.route('**/v1/wallet/events', (route) => fulfillJson(route, { statusCode: 503 }, 503));
    await openAsset(page, 'known', 'BTC', {
      config: { ...DESK_CONFIG, features: { ...DESK_CONFIG.features, liveUpdates: true } },
    });
    await expect(page.getByTestId('passkey-asset-interrupted')).toHaveText(
      'Live updates are interrupted. New data may be missing.',
    );
    await expect(page.getByTestId('passkey-asset-chart')).toBeVisible();
    await expect(page.getByTestId('passkey-asset-network')).toHaveCount(2);
    await shot(page, 'passkey-asset-interrupted.png');
  });

  // The page of a wallet-api that serves the two reloads, which the desk routes do not: opening it orders both.
  async function openCompared(page: Page, reloads: 'running' | 'fail'): Promise<void> {
    await openLoadedWallet(page);
    await installAssetRoutes(page, 'known');
    await installReloadRoutes(page, reloads);
    await navigateInApp(page, '/wallet/asset/BTC?feature=Passkey');
    await expect(page.getByTestId('passkey-asset-chart')).toBeVisible();
    await expect(page.getByTestId('passkey-asset-network')).toHaveCount(2);
  }

  test('says that prices and balance are checked against their source while that runs', async ({ page }) => {
    await openCompared(page, 'running');
    await expect(page.getByTestId('passkey-asset-comparison')).toHaveText('Checking the prices against their source …');
    await expect(page.getByTestId('passkey-asset-balance-comparison')).toHaveText(
      'Checking the balance against its source …',
    );
    await expect(page.getByTestId('passkey-asset-comparison-retry')).toHaveCount(0);
    await expect(page.getByTestId('passkey-asset-balance-comparison-retry')).toHaveCount(0);
    await shot(page, 'passkey-asset-comparing.png');
  });

  test('says that prices and balance could not be checked, each with its own Try again', async ({ page }) => {
    await openCompared(page, 'fail');
    await expect(page.getByTestId('passkey-asset-comparison')).toHaveText(
      'The prices could not be checked against their source.',
    );
    await expect(page.getByTestId('passkey-asset-balance-comparison')).toHaveText(
      'The balance could not be checked against its source.',
    );
    await expect(page.getByTestId('passkey-asset-comparison-retry')).toBeVisible();
    await expect(page.getByTestId('passkey-asset-balance-comparison-retry')).toBeVisible();
    // The stored figures stay beside the two sentences.
    await expect(page.getByTestId('passkey-asset-price')).toHaveText('CHF 80,000.00');
    await shot(page, 'passkey-asset-compare-failed.png');
  });

  test('says that the wallet does not know an asset', async ({ page }) => {
    await openAsset(page, 'missing', 'XYZ');
    await expect(page.getByText('The wallet does not know this asset.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-asset-missing.png');
  });
});

type FiatState = 'ok' | 'stale' | 'notLinked' | 'notSynced';

// GET /v1/wallet/fiat as wallet-api answers it (amounts as decimal strings with two places). The fixture shows a
// reservation in EUR and pending sale proceeds in CHF; notLinked and notSynced come with syncedAt null and no balances.
function fiatBalances(state: FiatState): Record<string, unknown> {
  if (state === 'notLinked' || state === 'notSynced') return { state, syncedAt: null, balances: [] };
  const syncedAt = '2026-12-08T08:00:00.000Z';
  return {
    state,
    syncedAt,
    balances: [
      {
        currency: 'EUR',
        available: '1250.00',
        reserved: '200.00',
        pending: '0.00',
        total: '1450.00',
        state,
        syncedAt,
      },
      {
        currency: 'CHF',
        available: '80.50',
        reserved: '0.00',
        pending: '120.00',
        total: '80.50',
        state,
        syncedAt,
      },
    ],
  };
}

const FIAT_NOTES: { state: Exclude<FiatState, 'ok'>; text: string; name: string }[] = [
  { state: 'stale', text: 'These balances may not be up to date.', name: 'passkey-fiat-stale.png' },
  {
    state: 'notLinked',
    text: 'Your DFX account is not linked to this wallet yet. An action below signs you in to DFX.',
    name: 'passkey-fiat-not-linked.png',
  },
  { state: 'notSynced', text: 'Your balances are being loaded.', name: 'passkey-fiat-not-synced.png' },
];

test.describe('Passkey fiat balances', () => {
  test('shows the EUR and CHF balances with their actions', async ({ page }) => {
    await openLoadedWallet(page, { fiatBalances: fiatBalances('ok') });
    const section = region(page, 'Cash balances');
    await expect(section.getByTestId('passkey-fiat-available-CHF')).toHaveText('CHF 80.50');
    const payOut = section.getByRole('button', { name: 'Pay out CHF' });
    await expect(payOut).toBeVisible();
    // The page scrolls inside its container: both rows and their actions are in the picture only once the last action
    // of the section is scrolled into view.
    await payOut.scrollIntoViewIfNeeded();
    await shot(page, 'passkey-fiat-balances.png');
  });

  for (const note of FIAT_NOTES) {
    test(`explains the state ${note.state}`, async ({ page }) => {
      await openLoadedWallet(page, { fiatBalances: fiatBalances(note.state) });
      const section = region(page, 'Cash balances');
      await expect(section.getByTestId('passkey-fiat-state')).toHaveText(note.text);
      const payOut = section.getByRole('button', { name: 'Pay out CHF' });
      await expect(payOut).toBeVisible();
      // The note, both rows and their actions in the picture.
      await payOut.scrollIntoViewIfNeeded();
      await shot(page, note.name);
    });
  }

  test('shows the section while wallet-api has not answered', async ({ page }) => {
    await openLoadedWallet(page, { fiatBalances: 'hold' });
    await expect(region(page, 'Cash balances').getByText('Loading balances…', { exact: true })).toBeVisible();
    await shot(page, 'passkey-fiat-loading.png');
  });

  test('shows balances that wallet-api could not answer', async ({ page }) => {
    await openLoadedWallet(page, { fiatBalances: 'fail' });
    await expect(region(page, 'Cash balances').getByRole('alert')).toHaveText('Balances are not available right now.');
    await shot(page, 'passkey-fiat-failed.png');
  });

  // The DFX sign-in of an action: the DFX API (every /v1 route outside /v1/wallet/, and /v2) never answers, so the
  // clicked action stays in its pending state.
  test('shows the action whose DFX sign-in runs', async ({ page }) => {
    await openLoadedWallet(page, { fiatBalances: fiatBalances('ok') });
    await page.route('**/v1/**', async (route) => {
      if (new URL(route.request().url()).pathname.includes('/wallet/')) await route.fallback();
      else await new Promise<void>(() => undefined);
    });
    await page.route('**/v2/**', async () => new Promise<void>(() => undefined));
    const section = region(page, 'Cash balances');
    const deposit = section.getByRole('button', { name: 'Deposit EUR', exact: true });
    await deposit.click();
    await expect(deposit).toHaveText('Opening…');
    await expect(deposit).toHaveAttribute('aria-busy', 'true');
    await expect(section.getByRole('button', { name: 'Buy EUR', exact: true })).toBeDisabled();
    await shot(page, 'passkey-fiat-opening.png');
  });

  // The DFX API refuses the sign-in: the section says so, the wallet stays as it is, the actions can try again.
  test('shows a failed DFX sign-in in the section', async ({ page }) => {
    await openLoadedWallet(page, { fiatBalances: fiatBalances('ok') });
    const refused = { statusCode: 400, code: 'PasskeyInvalid', message: 'DFX sign-in failed.' };
    await page.route('**/v1/**', async (route) => {
      if (new URL(route.request().url()).pathname.includes('/wallet/')) await route.fallback();
      else await fulfillJson(route, refused, 400);
    });
    await page.route('**/v2/**', (route) => fulfillJson(route, refused, 400));
    const section = region(page, 'Cash balances');
    // The desk stays on the address it was opened at; no order page opens.
    const deskUrl = page.url();
    await section.getByRole('button', { name: 'Deposit EUR', exact: true }).click();
    const notice = section.getByTestId('passkey-fiat-dfx');
    await expect(notice).toContainText('DFX could not be reached');
    await expect(notice).toContainText('Your wallet is fine. Try again in a moment.');
    // The notice starts at the edge of the section title.
    await expect(notice).toHaveCSS('padding-left', '0px');
    await expect(section.getByRole('button', { name: 'Deposit EUR', exact: true })).toBeEnabled();
    await expect(page).toHaveURL(deskUrl);
    await shot(page, 'passkey-fiat-dfx-error.png');
  });

  // #2149: the wallet's buy page signs in to DFX and links the DFX account to the wallet (POST /v1/historyGrant, PUT
  // wallet/dfx-link); back on the home, without a reload, the section reads the balances once more. The fixture answers
  // that read as an account wallet-api already reports as synced (`ok`). In production the read right after a new link
  // usually answers `notSynced` (wallet-api's sync service has not run yet), so the section shows "Your balances are being
  // loaded." until a reload, as the shot of `fiat-not-synced` shows. The DFX sign-in, the grant, the link and the balances
  // are fixtures; the shot proves no answer of the DFX API or wallet-api.
  test('shows the balances of an already synced account after the DFX link without a reload', async ({ page }) => {
    await openLoadedWallet(page, { fiatBalances: fiatBalances('notLinked') });
    const section = region(page, 'Cash balances');
    await expect(section.getByTestId('passkey-fiat-state')).toHaveText(FIAT_NOTES[1].text);
    const unexpected = await installDfxLink(page);
    await navigateInApp(page, '/wallet/buy');
    await expect(
      region(page, 'Buy').getByTestId('wallet-trade-unavailable'),
      `DFX API calls without a fixture: ${unexpected.join(', ')}`,
    ).toBeVisible({ timeout: 30_000 });
    await navigateInApp(page, '/wallet');
    await expect(section.getByTestId('passkey-fiat-available-CHF')).toHaveText('CHF 80.50');
    await expect(section.getByTestId('passkey-fiat-state')).toHaveCount(0);
    const payOut = section.getByRole('button', { name: 'Pay out CHF' });
    await payOut.scrollIntoViewIfNeeded();
    await shot(page, 'passkey-fiat-after-link.png');
    expect(unexpected).toEqual([]);
  });
});

// The DFX login text of the local API (prefix `[loc]_` of @dfx.swiss/wallet's SIGN_MESSAGE_PREFIX, its `general`
// template), as wallet-trade-unavailable.spec.ts answers it.
const DFX_LOGIN_TEXT =
  '[loc]_By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_';

function unsignedDfxToken(address: string): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 7,
    user: 17,
    address,
    role: 'User',
    blockchains: ['BitcoinRegtest'],
    exp: 4102444800,
  })}.visual`;
}

// The DFX user of that sign-in, a synthetic fixture as in wallet-trade-unavailable.spec.ts.
function dfxUser(address: string): Record<string, unknown> {
  const active = { address, wallet: 'DFX', blockchains: ['BitcoinRegtest'], isCustody: false };
  return {
    id: 17,
    accountId: 7,
    activeAddress: active,
    addresses: [active],
    mail: 'passkey-fiat-after-link@example.com',
    currency: CHF,
    language: { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
    kyc: { level: 30, status: 'Completed', hash: '' },
    tradingLimit: { limit: 50000, period: 'Month' },
    disabledAddresses: [],
  };
}

// The DFX sign-in of the wallet's trade page and the link of the DFX account it makes: the DFX API answers the login,
// the user and the history grant (every other DFX API call 404, the buy form is not the subject); wallet-api answers
// the link as none until the credential is stored, its merged history empty, and the balances as not linked until the
// link, then as synced. Registered after the wallet's own routes, so these answer first.
// The DFX sign-in itself starts a load of the desk that reads the balances once more, before the link is stored, as
// wallet-api then answers not linked. The link is stored only after that read was answered (or after 10 s without it),
// so that read never sees the link by the timing of the run, and only a read after the link shows the balances.
async function installDfxLink(page: Page): Promise<string[]> {
  const unexpected: string[] = [];
  let address = '';
  let signedIn = false;
  let readAfterSignIn = false;
  let linked = false;
  await page.route(/\/v[12]\//, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path.startsWith('/v1/wallet/')) {
      if (path.endsWith('/wallet/dfx-link')) {
        if (method === 'PUT') {
          await expect
            .poll(() => readAfterSignIn, { timeout: 10_000 })
            .toBe(true)
            .catch(() => undefined);
          linked = true;
        }
        return fulfillJson(route, {
          state: linked ? 'active' : 'none',
          linkedAt: null,
          lastSyncAt: null,
          lastError: null,
        });
      }
      if (method === 'GET' && path.endsWith('/wallet/history'))
        return fulfillJson(route, { entries: [], nextCursor: null });
      if (method === 'GET' && path.endsWith('/wallet/fiat')) {
        await fulfillJson(route, fiatBalances(linked ? 'ok' : 'notLinked'));
        if (signedIn) readAfterSignIn = true;
        return;
      }
      return route.fallback();
    }
    if (method === 'GET' && path === '/v1/auth/signMessage') {
      address = url.searchParams.get('address') ?? '';
      return fulfillJson(route, { message: `${DFX_LOGIN_TEXT}${address}`, blockchains: ['BitcoinRegtest'] });
    }
    if (method === 'POST' && path === '/v1/auth') {
      const body = (request.postDataJSON() ?? {}) as { address?: string };
      signedIn = true;
      return fulfillJson(route, { accessToken: unsignedDfxToken(body.address ?? address) }, 201);
    }
    if (method === 'GET' && path === '/v2/user') return fulfillJson(route, dfxUser(address));
    // The buy page is not the subject: the wallet chain's asset is not buyable, so the page asks for nothing more.
    if (method === 'GET' && path === '/v1/asset') {
      return fulfillJson(route, [
        { ...BTC, id: 334, uniqueName: 'BitcoinRegtest/BTC', blockchain: 'BitcoinRegtest', buyable: false },
      ]);
    }
    if (method === 'GET' && path === '/v1/fiat') return fulfillJson(route, [CHF, EUR]);
    if (method === 'GET' && path === '/v1/bankAccount') return fulfillJson(route, []);
    if (method === 'GET' && path === '/v1/buy/personalIban') return fulfillJson(route, []);
    if (method === 'POST' && path === '/v1/historyGrant') {
      return fulfillJson(route, { id: 1, token: `dfxh_${'C'.repeat(43)}`, created: '2026-12-08T08:00:00.000Z' }, 201);
    }
    if (method === 'POST' && path === '/v1/log/clientError') return route.fulfill({ status: 204, body: '' });
    unexpected.push(`${method} ${path}`);
    return fulfillJson(route, { statusCode: 404, message: 'No fixture' }, 404);
  });
  return unexpected;
}

// The merged business history (switch walletBusinessHistory, on in test.json) through useWalletApi of @dfx.swiss/react:
// page.route answers wallet-api's routes (GET wallet/dfx-link, wallet/history, history/:id, its receipt and the
// CoinTracking export). `business.mode` per call: 'hold' keeps the request open, 'fail' answers 502, any other mode
// refuses it with that wallet-api code (TransactionDropped, PricesNotSynced, ReceiptRateLimited); an unknown entry
// answers HistoryEntryNotFound. `business.history` picks the answered history: 'linked' (the default, the DFX account
// is linked), 'chain-only' (never linked: only the wallet's own chain transactions), 'revoking', 'revoked' and 'refused'
// (the link is being removed, was removed or was refused by DFX: the same transactions) or 'empty'. These shots prove no
// wallet-api answer.
type BusinessCall = 'getDfxLink' | 'getHistory' | 'getHistoryEntry' | 'getHistoryReceipt' | 'getCoinTrackingExport';
type BusinessState = {
  mode: Partial<Record<BusinessCall, string>>;
  history: 'linked' | 'chain-only' | 'revoking' | 'revoked' | 'refused' | 'empty';
};

const LINK_STATES: Record<BusinessState['history'], string> = {
  linked: 'active',
  'chain-only': 'none',
  revoking: 'revoking',
  revoked: 'revoked',
  refused: 'refused',
  empty: 'active',
};

// The removed hints about the link of the DFX account above the history (none in any link state).
const LINK_HINT = /DFX account is (not )?linked|link to your DFX account/i;

const REFUSAL_STATUS: Record<string, number> = {
  TransactionDropped: 409,
  PricesNotSynced: 503,
  ReceiptRateLimited: 429,
  HistoryEntryNotFound: 404,
};

// The wallet-api call of a request of the merged history, or undefined for every other route.
function businessCall(method: string, path: string): { call: BusinessCall; id?: string } | undefined {
  if (method !== 'GET') return undefined;
  if (path.endsWith('/wallet/dfx-link')) return { call: 'getDfxLink' };
  if (path.endsWith('/wallet/history')) return { call: 'getHistory' };
  if (path.endsWith('/wallet/history/export/cointracking')) return { call: 'getCoinTrackingExport' };
  const receipt = /\/wallet\/history\/([^/]+)\/receipt$/.exec(path);
  if (receipt) return { call: 'getHistoryReceipt', id: decodeURIComponent(receipt[1]) };
  const entry = /\/wallet\/history\/([^/]+)$/.exec(path);
  return entry ? { call: 'getHistoryEntry', id: decodeURIComponent(entry[1]) } : undefined;
}

async function installBusinessHistory(
  page: Page,
  history: BusinessState['history'] = 'linked',
): Promise<BusinessState> {
  const state: BusinessState = { mode: {}, history };
  {
    const time = '2026-11-28T09:15:00.000Z';
    const entries = [
      {
        id: 'h-swap',
        kind: 'swap',
        state: 'completed',
        time,
        legs: [
          { assetId: 'bitcoin:BTC', amount: '1', direction: 'out' },
          { assetId: 'ethereum:ETH', amount: '22', direction: 'in' },
        ],
        fiatLegs: [],
        chainTxIds: [],
        dfxReference: null,
      },
      {
        id: 'h-buy',
        kind: 'buy',
        state: 'pending',
        time: '2026-11-27T16:40:00.000Z',
        legs: [{ assetId: 'bitcoin:BTC', amount: '0.0125', direction: 'in' }],
        fiatLegs: [{ currency: 'CHF', amount: '1000.00', direction: 'out' }],
        chainTxIds: [],
        dfxReference: 'B-48213',
      },
      {
        // A sell that ended without success: its state in red, not as pending. wallet-api answers a failed sell with
        // the BTC paid only: no fiat proceeds, and a leg of what came back only once the BTC is returned (`returned`).
        id: 'h-sell',
        kind: 'sell',
        state: 'failed',
        time: '2026-11-26T14:20:00.000Z',
        legs: [{ assetId: 'bitcoin:BTC', amount: '0.002', direction: 'out' }],
        fiatLegs: [],
        chainTxIds: [],
        dfxReference: 'S-30117',
      },
      {
        // A bank payout from the fiat balance that came back (wallet-api#120): what was paid out and what came back.
        id: 'f-cGF5b3V0LTc3MzE',
        kind: 'payout',
        state: 'returned',
        time: '2026-11-26T11:00:00.000Z',
        legs: [],
        fiatLegs: [
          { currency: 'EUR', amount: '300.00', direction: 'out' },
          { currency: 'EUR', amount: '300.00', direction: 'in' },
        ],
        chainTxIds: [],
        dfxReference: '7731',
      },
      {
        id: 'h-deposit',
        kind: 'deposit',
        state: 'unassigned',
        time: '2026-11-26T08:05:00.000Z',
        legs: [],
        fiatLegs: [{ currency: 'EUR', amount: '250.00', direction: 'in' }],
        chainTxIds: [],
        dfxReference: null,
      },
      {
        // A returned bank deposit: wallet-api keeps the deposit `in` and the amount sent back to the sender `out`;
        // the app shows both legs as they are, never as what came back to the user.
        id: 'd-T48C2A19F3B',
        kind: 'deposit',
        state: 'returned',
        time: '2026-11-25T16:30:00.000Z',
        legs: [],
        fiatLegs: [
          { currency: 'EUR', amount: '100.00', direction: 'in' },
          { currency: 'EUR', amount: '99.00', direction: 'out' },
        ],
        chainTxIds: [],
        dfxReference: 'T48C2A19F3B',
      },
      {
        // A chain transaction of the wallet itself, the only kind a history without the DFX account holds.
        id: `c-bitcoin-${'b'.repeat(64)}`,
        kind: 'receive',
        state: 'completed',
        time: '2026-11-25T12:00:00.000Z',
        legs: [{ assetId: 'bitcoin:BTC', amount: '0.0004', direction: 'in' }],
        fiatLegs: [],
        chainTxIds: [{ networkId: 'bitcoin', txId: 'b'.repeat(64) }],
        dfxReference: null,
      },
      {
        // A Lightning payment of the Spark wallet: wallet-api lists it in the same history (`s-…`, BTC on Spark).
        id: 's-bGlnaHRuaW5nLTE',
        kind: 'receive',
        state: 'completed',
        time: '2026-11-24T18:45:00.000Z',
        legs: [{ assetId: 'Spark:BTC', amount: '0.00021', direction: 'in' }],
        fiatLegs: [],
        chainTxIds: [],
        dfxReference: null,
      },
    ];
    const details: Record<string, unknown> = {
      's-bGlnaHRuaW5nLTE': {
        ...entries[entries.length - 1],
        fees: [],
        rates: [],
        paymentMethod: null,
        times: {
          created: '2026-11-24T18:45:00.000Z',
          updated: '2026-11-24T18:45:00.000Z',
          completed: '2026-11-24T18:45:00.000Z',
        },
        chainTransactions: [],
        dfx: null,
        spark: {
          paymentId: 'lightning-1',
          method: 'lightning',
          invoice: `lnbc210u1p${'5qqqsyqcyq5rqwzqfqqqsyqcyq'.repeat(3)}`,
          address: null,
          description: 'Coffee',
        },
      },
      'h-swap': {
        ...entries[0],
        fees: [
          { kind: 'dfx', currency: 'CHF', amount: '199.00' },
          { kind: 'network', assetId: 'bitcoin:BTC', amount: '0.00002' },
        ],
        // Units of `from` per unit of `to` (WalletHistoryRate): one ETH cost 1/22.05 BTC; the page shows "1 ETH = 0.04535 BTC".
        rates: [{ from: 'bitcoin:BTC', to: 'ethereum:ETH', rate: '0.04535', kind: 'exchange' }],
        paymentMethod: 'crypto',
        times: { created: time, updated: '2026-11-28T09:40:00.000Z', completed: '2026-11-28T09:41:00.000Z' },
        chainTransactions: [
          {
            networkId: 'bitcoin',
            txId: 'a'.repeat(64),
            direction: 'out',
            amount: '1',
            assetId: 'bitcoin:BTC',
            blockTime: '2026-11-28T09:30:00.000Z',
          },
          {
            networkId: 'ethereum',
            txId: `0x${'c'.repeat(64)}`,
            direction: 'in',
            amount: '22',
            assetId: 'ethereum:ETH',
            blockTime: '2026-11-28T09:41:00.000Z',
          },
        ],
      },
      'h-buy': {
        ...entries[1],
        fees: [{ kind: 'dfx', currency: 'CHF', amount: '9.90' }],
        // 1000 CHF for 0.0125 BTC: 80000 CHF per BTC; the page shows "1 BTC = 80000 CHF".
        rates: [{ from: 'CHF', to: 'bitcoin:BTC', rate: '80000', kind: 'exchange' }],
        paymentMethod: 'bank',
        times: { created: entries[1].time, updated: entries[1].time },
        chainTransactions: [],
        dfx: { uid: 'B-48213', state: 'KycRequired', reason: 'KycDataNeeded' },
      },
      'f-cGF5b3V0LTc3MzE': {
        ...entries[3],
        fees: [],
        rates: [],
        // wallet-api answers every payout of the fiat balance as a bank payment, and an ended one with the time of its
        // last movement as completed.
        paymentMethod: 'bank',
        times: {
          created: entries[3].time,
          updated: '2026-11-27T10:00:00.000Z',
          completed: '2026-11-27T10:00:00.000Z',
        },
        chainTransactions: [],
        dfx: null,
        fiatMovements: [
          {
            id: 'm-1',
            type: 'PayoutReserved',
            currency: 'EUR',
            amount: '300.00',
            direction: 'out',
            time: entries[3].time,
          },
          {
            id: 'm-2',
            type: 'PayoutSent',
            currency: 'EUR',
            amount: '300.00',
            direction: 'out',
            time: '2026-11-26T15:00:00.000Z',
          },
          {
            id: 'm-3',
            type: 'PayoutReturned',
            currency: 'EUR',
            amount: '300.00',
            direction: 'in',
            time: '2026-11-27T10:00:00.000Z',
          },
        ],
      },
      'd-T48C2A19F3B': {
        ...entries[5],
        fees: [{ kind: 'bank', currency: 'EUR', amount: '1.00' }],
        rates: [],
        paymentMethod: 'bank',
        times: {
          created: entries[5].time,
          updated: '2026-11-26T09:00:00.000Z',
          completed: '2026-11-26T09:00:00.000Z',
        },
        chainTransactions: [],
        dfx: { uid: 'T48C2A19F3B', state: 'Returned', reason: 'AccountHolderMismatch' },
      },
      // A sale the wallet paid that DFX has not processed yet (wallet-api README "Sales"): the proceeds DFX quoted,
      // marked estimated, and the payout account. Opened by its id only, so the history list above stays as it is.
      'h-sale-open': {
        id: 'h-sale-open',
        kind: 'sell',
        state: 'processing',
        time: '2026-11-28T08:00:00.000Z',
        legs: [{ assetId: 'bitcoin:BTC', amount: '0.00026', direction: 'out' }],
        fiatLegs: [{ currency: 'EUR', amount: '10.53', direction: 'in', estimated: true }],
        chainTxIds: [{ networkId: 'bitcoin', txId: 'c'.repeat(64) }],
        dfxReference: null,
        fees: [{ kind: 'network', assetId: 'bitcoin:BTC', amount: '0.00000043' }],
        rates: [],
        paymentMethod: 'bank',
        times: { created: '2026-11-28T08:00:00.000Z', updated: '2026-11-28T08:20:00.000Z', completed: null },
        chainTransactions: [
          {
            networkId: 'bitcoin',
            txId: 'c'.repeat(64),
            direction: 'out',
            assetId: 'bitcoin:BTC',
            amount: '0.00026',
            synced: true,
            confirmed: true,
            blockTime: '2026-11-28T08:20:00.000Z',
          },
        ],
        dfx: null,
        payoutAccount: 'CH…2957',
      },
    };
    const refuse = (route: Route, code: string) =>
      fulfillJson(route, { statusCode: REFUSAL_STATUS[code] ?? 400, code, message: code }, REFUSAL_STATUS[code] ?? 400);
    const file = (route: Route, contentType: string, name: string, body: string) =>
      route.fulfill({
        status: 200,
        contentType,
        headers: { 'content-disposition': `attachment; filename="${name}"` },
        body,
      });
    // Registered after openDesk's wallet-api routes, so it answers first; every other route falls back to them.
    await page.route('**/v1/wallet/**', async (route) => {
      const request = route.request();
      const target = businessCall(request.method(), new URL(request.url()).pathname);
      if (!target) return route.fallback();
      const mode = state.mode[target.call];
      if (mode === 'hold') return;
      if (mode === 'fail') return fulfillJson(route, { statusCode: 502, message: 'wallet-api did not answer' }, 502);
      if (mode) return refuse(route, mode);
      switch (target.call) {
        case 'getDfxLink': {
          const linked = LINK_STATES[state.history] === 'active';
          return fulfillJson(route, {
            state: LINK_STATES[state.history],
            linkedAt: linked ? time : null,
            lastSyncAt: linked ? time : null,
            lastError: null,
          });
        }
        case 'getHistory':
          return fulfillJson(route, {
            entries:
              state.history === 'empty'
                ? []
                : LINK_STATES[state.history] !== 'active'
                  ? entries.filter((entry) => entry.id.startsWith('c-'))
                  : entries,
            nextCursor: null,
            matchedAt: time,
          });
        case 'getHistoryEntry':
          return details[target.id as string]
            ? fulfillJson(route, details[target.id as string])
            : refuse(route, 'HistoryEntryNotFound');
        case 'getHistoryReceipt':
          return file(route, 'application/pdf', `dfx-receipt-${target.id}.pdf`, '%PDF-1.7');
        default:
          return file(route, 'text/csv', 'dfx-wallet-cointracking.csv', 'csv');
      }
    });
  }
  return state;
}

// openWallet with the business routes: installed after openDesk's wallet-api routes, so they answer first, and before
// the login, whose desk loads the history.
async function openWithBusinessHistory(
  page: Page,
  history: BusinessState['history'] = 'linked',
  mode: BusinessState['mode'] = {},
): Promise<BusinessState> {
  await page.setViewportSize(MOBILE);
  await openDesk(page, 'unlocked', true);
  const state = await installBusinessHistory(page, history);
  state.mode = mode;
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  // The entries are there before the list unfolds (openHistory).
  if (mode.getHistory === undefined) {
    const entries = page.getByTestId(/^passkey-history-(row|link)$/);
    const first = history === 'linked' ? entries.filter({ hasText: 'Swap' }) : entries;
    await expect(first.or(page.getByText('No transactions yet.', { exact: true })).first()).toBeAttached();
  }
  await openHistory(page);
  return state;
}

async function openBusinessWallet(page: Page): Promise<BusinessState> {
  const state = await openWithBusinessHistory(page);
  await expect(page.getByRole('button', { name: /^Swapped/ })).toBeVisible();
  return state;
}

async function openBusinessEntry(page: Page, name: RegExp, heading: string): Promise<BusinessState> {
  const state = await openBusinessWallet(page);
  await page.getByRole('button', { name }).click();
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  return state;
}

test.describe('Passkey business history', () => {
  // The business history shots are about the history, the exports and the entry pages, not the
  // portfolio above them: they keep the balance-chart desk of the portfolio off (switched
  // off with the handbook flag of passkey-desk.tsx, which exists only outside production builds and can only switch
  // off), so the history stays inside the 844 px of the phone shot.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __dfxHandbookPortfolioOff?: boolean }).__dfxHandbookPortfolioOff = true;
    });
  });

  test('shows the merged history with a swap as one entry, a pending buy and an unassigned deposit', async ({
    page,
  }) => {
    await openBusinessWallet(page);
    const unassigned = page.getByRole('button').getByText('Unassigned bank deposit', { exact: true });
    await expect(unassigned).toBeVisible();
    await expect(unassigned).not.toHaveClass(/sr-only/);
    await expect(page.getByText('Failed', { exact: true })).toBeVisible();
    const rows = page.getByTestId(/^passkey-history-(row|link)$/);
    const deposit = rows.filter({ hasText: '+100.00 EUR / −99.00 EUR' });
    const status = deposit.getByTestId('passkey-history-status');
    await expect(status).toHaveText('Returned');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const lines = await status.evaluate(
      (node) => node.clientHeight / Number.parseFloat(getComputedStyle(node).lineHeight),
    );
    expect(lines).toBeCloseTo(1, 1);
    for (const row of await rows.all()) {
      const amount = row.getByTestId('passkey-history-amount');
      const bounds = await row.boundingBox();
      const box = await amount.boundingBox();
      if (!bounds || !box) throw new Error('Missing history row or amount');
      expect(box.x).toBeGreaterThanOrEqual(bounds.x);
      expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width);
      expect(await amount.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    }
    // The CoinTracking exports are in the wallet settings, not under the list.
    await expect(page.getByRole('button', { name: /\(CSV\)$/ })).toHaveCount(0);
    await shot(page, 'passkey-business-history.png');
  });

  test('lists a Lightning payment in the same history and shows what wallet-api names of it', async ({ page }) => {
    await openBusinessWallet(page);
    const row = page.getByRole('button', { name: /Received/ }).filter({ hasText: '0.00021' });
    await row.scrollIntoViewIfNeeded();
    await expect(row).toBeVisible();
    await shot(page, 'passkey-business-history-lightning.png');
    await row.click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('Lightning invoice', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-lightning.png');
  });

  test('shows the chain transactions only while the DFX account was never linked, without a hint about the link', async ({
    page,
  }) => {
    await openWithBusinessHistory(page, 'chain-only');
    await expect(page.getByRole('button', { name: /^Received/ })).toBeVisible();
    await expect(page.getByText(LINK_HINT)).toHaveCount(0);
    // The grant belongs to the DFX login: no button and no consent screen on the history. (The second export button
    // names the DFX account too, so the check looks for a link or grant button.)
    await expect(page.getByRole('button', { name: /\b(link|connect|grant|allow)\b/i })).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('That is all your transactions.', { exact: true })).toHaveCSS('padding-bottom', '16px');
    await shot(page, 'passkey-business-history-chain-only.png');
  });

  for (const history of ['linked', 'revoking', 'revoked', 'refused'] as const) {
    test(`shows no hint about the link of the DFX account while the link is ${history}`, async ({ page }) => {
      await openWithBusinessHistory(page, history);
      // A linked history shows the DFX account's swap first; the others only the wallet's own chain transactions.
      const row = page.getByRole('button', { name: history === 'linked' ? /^Swapped/ : /^Received/ });
      await expect(row.first()).toBeVisible();
      await expect(page.getByText(LINK_HINT)).toHaveCount(0);
    });
  }

  test('shows an empty merged history', async ({ page }) => {
    await openWithBusinessHistory(page, 'empty');
    await expect(page.getByText('No transactions yet.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /\(CSV\)$/ })).toHaveCount(0);
    await shot(page, 'passkey-business-history-empty.png');
  });

  test('shows the loading and the failed history', async ({ page }) => {
    const business = await openWithBusinessHistory(page, 'linked', { getHistory: 'hold' });
    await expect(page.getByText('Loading transactions…', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-history-loading.png');
    business.mode = { getHistory: 'fail' };
    // Leave the home page and come back: the list loads anew and fails.
    await navigateInApp(page, '/wallet/receive?feature=Passkey');
    await navigateInApp(page, '/wallet?feature=Passkey');
    await openHistory(page);
    await expect(page.getByText('Could not load transactions.', { exact: true })).toBeVisible();
    await scrollToHistoryEnd(page);
    await shot(page, 'passkey-business-history-error.png');
  });

  // The exports are a group of the wallet settings, shown while the home page shows the merged history.
  test('shows the CoinTracking export in the settings while it runs', async ({ page }) => {
    const business = await openBusinessWallet(page);
    business.mode.getCoinTrackingExport = 'hold';
    await openSettingsAtRest(page);
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
    await openSettingsGroup(page, 'Export');
    await settings.getByRole('button', { name: 'Export for CoinTracking (CSV)' }).click();
    await expect(settings.getByRole('button', { name: 'Preparing the export…' })).toBeDisabled();
    await expect(settings.getByRole('button', { name: 'Export without the DFX account (CSV)' })).toBeDisabled();
    await shot(page, 'passkey-business-export-busy.png');
  });

  test('shows a failed CoinTracking export in the settings', async ({ page }) => {
    const business = await openBusinessWallet(page);
    business.mode.getCoinTrackingExport = 'fail';
    await openSettingsAtRest(page);
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await openSettingsGroup(page, 'Export');
    await settings.getByRole('button', { name: 'Export for CoinTracking (CSV)' }).click();
    const exportError = settings.getByText('The export could not be downloaded. Try again.', { exact: true });
    await expect(exportError).toBeVisible();
    // The groups above Export push the error below the fold of a phone: the shot shows it.
    await exportError.scrollIntoViewIfNeeded();
    await expect(exportError).toBeInViewport();
    await shot(page, 'passkey-business-export-error.png');
  });

  test('shows a merged swap with fees, rate, times and both chain transactions', async ({ page }) => {
    await openBusinessEntry(page, /Swapped/, 'Swapped');
    await expect(page.getByRole('region', { name: 'Chain transactions' })).toBeVisible();
    await expect(page.getByText('1 ETH = 0.04535 BTC', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-swap.png');
  });

  test('shows a returned bank payout of the fiat balance with what came back and its balance movements', async ({
    page,
  }) => {
    await openBusinessEntry(page, /Bank payout/, 'Bank payout');
    await expect(page.getByText('Returned to you', { exact: true })).toBeVisible();
    await expect(page.getByText('7731', { exact: true })).toBeVisible();
    await expect(page.getByText('Bank transfer', { exact: true })).toBeVisible();
    await expect(page.getByText('Completed', { exact: true })).toBeVisible();
    await expect(page.getByTestId('business-fiat-movement')).toHaveCount(3);
    await shot(page, 'passkey-business-detail-payout-returned.png');
  });

  test('shows a returned bank deposit with the deposit and the amount sent back to the sender', async ({ page }) => {
    await openBusinessWallet(page);
    const deposit = page.getByRole('button').getByText('Bank deposit', { exact: true });
    await expect(deposit).not.toHaveClass(/sr-only/);
    await deposit.click();
    await expect(page.getByRole('heading', { level: 1, name: 'Bank deposit' })).toBeVisible();
    await expect(page.getByText('+100.00 EUR / −99.00 EUR', { exact: true })).toBeVisible();
    await expect(page.getByText('Returned to you', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Refunded', { exact: true })).toBeVisible();
    await expect(page.getByText('Account holder mismatch', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-deposit-returned.png');
  });

  test('shows a pending buy with its bank payment', async ({ page }) => {
    await openBusinessEntry(page, /Bought/, 'Bought');
    await expect(page.getByText('Bank transfer', { exact: true })).toBeVisible();
    await expect(page.getByText('KYC required', { exact: true })).toBeVisible();
    await expect(page.getByText('KYC data needed', { exact: true })).toBeVisible();
    await expect(page.getByText('1 BTC = 80000 CHF', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-buy.png');
  });

  test('shows the receipt download while it runs', async ({ page }) => {
    const business = await openBusinessEntry(page, /Bought/, 'Bought');
    business.mode.getHistoryReceipt = 'hold';
    await page.getByRole('button', { name: 'Download receipt (PDF)' }).click();
    await expect(page.getByRole('button', { name: 'Preparing the receipt…' })).toBeDisabled();
    await shot(page, 'passkey-business-receipt-busy.png');
  });

  test('shows the refused receipts', async ({ page }) => {
    const business = await openBusinessEntry(page, /Bought/, 'Bought');
    business.mode.getHistoryReceipt = 'TransactionDropped';
    await page.getByRole('button', { name: 'Download receipt (PDF)' }).click();
    const error = page.getByText('This transaction was dropped by the network. There is no receipt for it.', {
      exact: true,
    });
    await expect(error).toBeVisible();
    await expect(error).toHaveCSS('color', 'rgb(146, 51, 78)');
    await shot(page, 'passkey-business-receipt-error.png');
    business.mode.getHistoryReceipt = 'PricesNotSynced';
    await page.getByRole('button', { name: 'Download receipt (PDF)' }).click();
    await expect(
      page.getByText('No exchange rate is stored for this receipt yet. Try again later.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-business-receipt-rate.png');
    business.mode.getHistoryReceipt = 'ReceiptRateLimited';
    await page.getByRole('button', { name: 'Download receipt (PDF)' }).click();
    await expect(
      page.getByText('Too many receipts were requested. Try again in a minute.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-business-receipt-limited.png');
    business.mode.getHistoryReceipt = 'fail';
    await page.getByRole('button', { name: 'Download receipt (PDF)' }).click();
    await expect(page.getByText('The receipt could not be downloaded. Try again.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-receipt-failed.png');
  });

  test('shows that the clipboard is not available on an entry', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    });
    await openBusinessEntry(page, /Swapped/, 'Swapped');
    await page.getByRole('button', { name: 'Copy transaction ID' }).first().click();
    // The status line comes after the chain transactions, below the first screen of the phone: the shot shows it.
    const status = page.getByText('Clipboard is not available.', { exact: true });
    await expect(status).toBeVisible();
    await status.scrollIntoViewIfNeeded();
    await shot(page, 'passkey-business-detail-no-clipboard.png');
  });

  test('shows a copied chain transaction id', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openBusinessEntry(page, /Swapped/, 'Swapped');
    await page.getByRole('button', { name: 'Copy transaction ID' }).first().click();
    // The status line comes after the chain transactions, below the first screen of the phone: the shot shows it.
    const status = page.getByText('Transaction ID copied', { exact: true });
    await expect(status).toBeVisible();
    await status.scrollIntoViewIfNeeded();
    const chains = page.getByRole('region', { name: 'Chain transactions' });
    await expect(chains.getByRole('listitem').last()).toHaveCSS('border-bottom-width', '0px');
    const sign = await chains.locator('.passkey-copy-icon').first().boundingBox();
    expect(sign && [sign.x, sign.width]).toEqual([336, 24]);
    await shot(page, 'passkey-business-detail-copied.png');
  });

  test('shows a sale DFX has not processed yet with its proceeds about and its payout account', async ({ page }) => {
    await openBusinessWallet(page);
    await navigateInApp(page, '/wallet/tx/h-sale-open?feature=Passkey');
    await expect(page.getByRole('heading', { level: 1, name: 'Sold' })).toBeVisible();
    await expect(page.getByText('Sale in progress', { exact: true })).toBeVisible();
    await expect(page.getByText('about 10.53 EUR', { exact: true })).toBeVisible();
    await expect(page.getByText('CH…2957', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-sale-open.png');
  });

  test('shows the loading, the failed and the unknown entry', async ({ page }) => {
    const business = await openBusinessWallet(page);
    business.mode.getHistoryEntry = 'hold';
    await navigateInApp(page, '/wallet/tx/h-swap?feature=Passkey');
    await expect(page.getByText('Loading transaction…', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-loading.png');
    business.mode.getHistoryEntry = 'fail';
    await navigateInApp(page, '/wallet/tx/h-buy?feature=Passkey');
    await expect(page.getByText('Could not load the transaction.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-business-detail-error.png');
    delete business.mode.getHistoryEntry;
    await navigateInApp(page, '/wallet/tx/h-unknown?feature=Passkey');
    await expect(
      page.getByText('This transaction is not in the history of this wallet.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-business-detail-missing.png');
  });
});

// Cancel payment (switch walletBitcoinCancel, on in test.json): wallet-api's `cancellable` and `cancellation` of an
// outgoing payment and its prepared replacement are fixtures; the SDK verifies and signs that replacement.
test.describe('Passkey cancel payment', () => {
  const TXID = '7'.repeat(64);
  const sent = (change: Record<string, unknown> = {}) => ({
    ...deskOutgoing(TXID, 'broadcast'),
    broadcastAt: '2026-11-28T10:00:01.000Z',
    replacesTxid: null,
    cancellable: true,
    cancellation: null,
    ...change,
  });
  const cancellation = (state: string) => ({
    txid: '6'.repeat(64),
    state,
    fee: 392,
    refund: 99_608,
    reason: state === 'failed' ? 'insufficient fee' : null,
  });

  // The page scrolls inside its container and the picture is the viewport: the cancellation is a page of its own, and all
  // of it must be in the picture.
  async function showCancelCard(page: Page): Promise<void> {
    const card = page.getByTestId('passkey-cancel-payment');
    await card.evaluate((element) => element.scrollIntoView({ block: 'end' }));
    await expectWholeInViewport(card);
  }

  test('offers Cancel payment on the transaction page of a payment wallet-api can cancel, not on the home page', async ({
    page,
  }) => {
    // The payment is wallet-api's and, unconfirmed, in the Bitcoin history: one row of the history, with wallet-api's
    // status, and no list of its own.
    const pending: typeof DESK_RECEIVED = {
      txid: TXID,
      confirmed: false,
      netAmount: -50282,
      fee: 282,
      direction: 'outgoing',
    };
    // Keep payment belongs to the prepared review: wallet-api answers the cancellation.
    await openLoadedWallet(page, { account: { outgoing: [sent()], history: [pending, DESK_RECEIVED] }, cancel: 'ok' });
    await expect(page.getByTestId('passkey-outgoing')).toHaveCount(0);
    const history = page.getByRole('region', { name: 'History' });
    await expect(
      page.getByTestId('passkey-history-row').filter({ hasText: 'Sent, waiting for confirmation' }),
    ).toBeAttached();
    await openHistory(page);
    const row = history.getByRole('button', { name: /Sent, waiting for confirmation/ });
    await expect(row).toHaveCount(1);
    await expect(row).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
    // The page scrolls inside its container: the state is in the picture only once it is scrolled into view.
    await row.scrollIntoViewIfNeeded();
    await expect(row).toBeInViewport();
    await shot(page, 'passkey-home-outgoing-cancel.png');

    // A tap on the payment's history row opens its transaction page, the only place of Cancel payment.
    await row.click();
    await expect(page).toHaveURL(new RegExp(`/wallet/tx/${TXID}`));
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByRole('heading', { level: 1, name: 'Cancel payment' })).toBeFocused();
    await review.getByRole('button', { name: 'Keep payment' }).click();
    await expect(review).toHaveCount(0);
    // Back on the review keeps the payment as well: it leads to the transaction, not home.
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(review.getByRole('button', { name: 'Keep payment' })).toBeVisible();
    await review.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(review).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/wallet/tx/${TXID}`));
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).click();

    // Back home the history is still unfolded, and the row opens the same page again.
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
    await history.getByRole('button', { name: /Sent, waiting for confirmation/ }).click();
    await expect(page).toHaveURL(new RegExp(`/wallet/tx/${TXID}`));
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toBeVisible();
  });

  test('shows the review of the cancellation with the new fee and the refund, and the sent cancellation', async ({
    page,
  }) => {
    await openLoadedWallet(page, { account: { outgoing: [sent()] }, cancel: 'ok', submit: 'ok' });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('New network fee', { exact: true })).toBeVisible();
    await expectReviewSum(page.getByTestId('passkey-cancel-payment'), '0.0005 BTC', SEND_DESTINATION);
    await expect(
      page
        .getByTestId('passkey-cancel-payment')
        .getByText(
          'The wallet takes the amount back, less the fee. This only works as long as the Bitcoin network has not confirmed the payment.',
          { exact: true },
        ),
    ).toBeVisible();
    // The refund, the new fee and both buttons in the picture.
    const keep = page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Keep payment' });
    await keep.scrollIntoViewIfNeeded();
    await expect(keep).toBeInViewport();
    await expect(page.getByText('Refund to your wallet', { exact: true })).toBeInViewport();
    // An amount never breaks before its unit: its line is one line of text high.
    const refund = page.getByTestId('passkey-cancel-payment').locator('dd').first();
    await expect(refund).toHaveText(/BTC$/);
    expect((await refund.boundingBox())?.height).toBeLessThan(30);
    await shot(page, 'passkey-tx-cancel-review.png');
    await page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('The cancellation was sent. Its status is shown on this page.')).toBeVisible();
    // The page reloaded wallet-api's answer: the cancellation is pending and the payment is no longer offered.
    await expect(page.getByTestId('passkey-cancellation')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
    await shot(page, 'passkey-tx-cancel-sent.png');
  });

  // SEC-276: wallet-api sends the signed payment it replaces; the device proves its fee from it and shows that fee.
  test('shows the review of the cancellation with the fee the device proved for the payment', async ({ page }) => {
    const pending: typeof DESK_RECEIVED = {
      txid: TXID,
      confirmed: false,
      netAmount: -50282,
      fee: 282,
      direction: 'outgoing',
    };
    await openLoadedWallet(page, {
      account: { outgoing: [sent()], history: [pending, DESK_RECEIVED] },
      cancel: 'proven',
    });
    // The payment and its history row carry the txid of the signed payment (installDeskRoutes): the row opens its
    // transaction page.
    await openHistory(page);
    await page
      .getByRole('region', { name: 'History' })
      .getByRole('button', { name: /Sent, waiting for confirmation/ })
      .click();
    await expect(page).toHaveURL(/\/wallet\/tx\/[0-9a-f]{64}/);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByText('Network fee paid so far', { exact: true })).toBeVisible();
    await expect(review.getByText('Refund to your wallet', { exact: true })).toBeVisible();
    await expect(review.getByText('New network fee', { exact: true })).toBeVisible();
    // The facts are a white card on the ground of the page.
    await expect(review.locator('dl').first()).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-review-proven.png');
  });

  test('refuses a cancellation whose signed payment the device cannot prove, before anything is signed', async ({
    page,
  }) => {
    const pending: typeof DESK_RECEIVED = {
      txid: TXID,
      confirmed: false,
      netAmount: -50282,
      fee: 282,
      direction: 'outgoing',
    };
    // The payment carries the txid of the signed payment wallet-api sends, but its signature is not valid: the wallet
    // package refuses it (`cancel-mismatch`), as it would a payment this wallet did not sign.
    await openLoadedWallet(page, {
      account: { outgoing: [sent()], history: [pending, DESK_RECEIVED] },
      cancel: 'unproven',
    });
    await openHistory(page);
    await page
      .getByRole('region', { name: 'History' })
      .getByRole('button', { name: /Sent, waiting for confirmation/ })
      .click();
    await expect(page).toHaveURL(/\/wallet\/tx\/[0-9a-f]{64}/);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByRole('alert')).toHaveText(
      'The cancellation could not be verified on this device. Nothing was signed.',
    );
    await expect(review.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-unproven.png');
  });

  test('shows the review while wallet-api prepares the cancellation', async ({ page }) => {
    await openLoadedWallet(page, { account: { outgoing: [sent()] }, cancel: 'hold' });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('Preparing the cancellation…', { exact: true })).toBeVisible();
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-preparing.png');
  });

  test('shows the review while the cancellation is sent', async ({ page }) => {
    await openLoadedWallet(page, { account: { outgoing: [sent()] }, cancel: 'ok', submit: 'hold' });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('Sending the cancellation…', { exact: true })).toBeVisible();
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-sending.png');
  });

  // The cancellation is a transaction of its own and is confirmed with the passkey as well (wallet-api
  // transactionPasskeyConfirmation): a cancelled ceremony sends no replacement, and the review says so.
  test('shows a cancellation the passkey did not confirm', async ({ page }) => {
    await openLoadedWallet(page, { account: { outgoing: [sent()] }, cancel: 'ok', submit: 'ok' });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('New network fee', { exact: true })).toBeVisible();
    await cancelNextPasskey(page);
    await page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByTestId('passkey-cancel-payment').getByRole('alert')).toHaveText(
      'Not confirmed with your passkey. Nothing was sent.',
    );
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-not-confirmed.png');
  });

  // The passkey confirmation of the cancellation could not start (wallet-api refused its begin): no replacement was
  // signed or sent, and the review says so without Try again.
  test('shows a cancellation the passkey could not confirm', async ({ page }) => {
    await openLoadedWallet(page, {
      account: { outgoing: [sent()] },
      cancel: 'ok',
      submit: 'ok',
      confirmBegin: { statusCode: 503, code: 'ChallengeLockBusy', message: 'ChallengeLockBusy' },
    });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByText('New network fee', { exact: true })).toBeVisible();
    await page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByTestId('passkey-cancel-payment').getByRole('alert')).toHaveText(
      'Your passkey could not confirm this. Nothing was sent. Please try again.',
    );
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-confirmation-failed.png');
  });

  test('shows a cancellation whose submit wallet-api refused', async ({ page }) => {
    await openLoadedWallet(page, { account: { outgoing: [sent()] }, cancel: 'ok', submit: 'refused' });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await page.getByTestId('passkey-cancel-payment').getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByTestId('passkey-cancel-payment').getByRole('alert')).toHaveText(
      'The cancellation was not sent. The payment is still waiting for confirmation.',
    );
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-submit-refused.png');
  });

  for (const [submit, name, text] of [
    [
      'other-txid',
      'passkey-tx-cancel-may-be-sent.png',
      'The cancellation may have been sent. Try again submits this same cancellation again.',
    ],
    [
      'retryable',
      'passkey-tx-cancel-submit-retryable.png',
      'The cancellation was not sent. The payment is still waiting for confirmation.',
    ],
    [
      'expired',
      'passkey-tx-cancel-expired.png',
      'This cancellation can no longer be sent. Nothing was sent. Cancel payment prepares a new one.',
    ],
  ] as const) {
    test(`shows a cancellation whose submit ended as ${submit}`, async ({ page }) => {
      await openLoadedWallet(page, { account: { outgoing: [sent()] }, cancel: 'ok', submit });
      await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
      await page.getByRole('button', { name: 'Cancel payment' }).click();
      const review = page.getByTestId('passkey-cancel-payment');
      await review.getByRole('button', { name: 'Cancel payment' }).click();
      if (submit === 'expired') {
        // The confirmed cancellation can no longer be sent: it is prepared again once and confirmed anew.
        await expect(page.getByTestId('passkey-cancel-prepared-again')).toContainText(
          'This cancellation had to be prepared again. Nothing was sent. Check it and confirm again.',
        );
        await showCancelCard(page);
        await shot(page, 'passkey-tx-cancel-prepared-again.png');
        await review.getByRole('button', { name: 'Cancel payment' }).click();
      }
      await expect(review.getByRole('alert')).toHaveText(text);
      await expect(review.getByRole('button', { name: 'Try again' })).toHaveCount(submit === 'expired' ? 0 : 1);
      await showCancelCard(page);
      await shot(page, name);
    });
  }

  test('shows a payment being cancelled in the history, and no longer a cancelled one', async ({ page }) => {
    const cancelling = sent({ txid: '5'.repeat(64), cancellable: false, cancellation: cancellation('pending') });
    const cancelled = sent({ status: 'replaced', cancellable: false, cancellation: cancellation('cancelled') });
    await openLoadedWallet(page, { account: { outgoing: [cancelling, cancelled] } });
    await expect(page.getByTestId('passkey-outgoing')).toHaveCount(0);
    const history = page.getByRole('region', { name: 'History' });
    await expect(page.getByTestId('passkey-history-row').filter({ hasText: 'Cancelling…' })).toBeAttached();
    await openHistory(page);
    const cancellingRow = history.getByRole('button', { name: /Cancelling…/ });
    await expect(cancellingRow).toBeVisible();
    // A cancelled payment never reaches the chain: the history shows no row of it.
    await expect(history.getByRole('button', { name: /Sent Bitcoin/ })).toHaveCount(1);
    await expect(history.getByText('Cancelled', { exact: true })).toHaveCount(0);
    await cancellingRow.scrollIntoViewIfNeeded();
    await expect(cancellingRow).toBeInViewport();
    await shot(page, 'passkey-home-outgoing-cancelling.png');
  });

  test('shows the refusal of wallet-api in the review', async ({ page }) => {
    await openLoadedWallet(page, {
      account: { outgoing: [sent()] },
      cancel: { statusCode: 409, code: 'PaymentConfirmed', message: 'PaymentConfirmed', retryable: false },
    });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await page.getByRole('button', { name: 'Cancel payment' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await showCancelCard(page);
    await shot(page, 'passkey-tx-cancel-error.png');
  });

  for (const [state, status, name] of [
    ['pending', 'broadcast', 'passkey-tx-cancel-pending.png'],
    ['cancelled', 'replaced', 'passkey-tx-cancelled.png'],
    ['confirmedFirst', 'confirmed', 'passkey-tx-cancel-confirmed-first.png'],
    ['failed', 'broadcast', 'passkey-tx-cancel-failed.png'],
  ] as const) {
    test(`shows the cancellation state ${state} on the transaction page`, async ({ page }) => {
      // A payment confirmed first is in a block, with its time and height, as wallet-api answers it.
      const block = status === 'confirmed' ? { confirmedAt: '2026-11-28T10:10:00.000Z', blockHeight: 412 } : {};
      const row = sent({ status, ...block, cancellable: state === 'failed', cancellation: cancellation(state) });
      await openLoadedWallet(page, { account: { outgoing: [row] } });
      await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
      const note = page.getByTestId('passkey-cancellation');
      await note.scrollIntoViewIfNeeded();
      await expect(note).toBeInViewport({ ratio: 1 });
      await shot(page, name);
    });
  }
});

// Speed up (wallet-api's switch bitcoinSpeedUp, on in DESK_CONFIG, which every state of this block asks for; every other
// state keeps the routes' default config without it, as on develop): wallet-api's `speedUp` of a payment or
// an incoming transaction and its prepared replacement or child are fixtures (helpers/passkey-wallet.ts); the SDK
// verifies and signs them. Every outgoing row and every unconfirmed history row carries the values wallet-api `develop`
// answers in that state (`outgoingView`: `cancellable` from `cancelRefusal`, `speedUp` from `speedUpRefusal`,
// `currentTxid` the live version; `historyWithSpeedUp` for the unconfirmed history rows), so no baseline pins a screen
// production never shows. The account's confirmed receipt (DESK_RECEIVED) carries no `speedUp`, where wallet-api answers
// `{ possible: false, reason: 'ParentConfirmed' }`; the page shows nothing of a speed-up for a confirmed row either way. These shots prove no wallet-api answer and no broadcast
// (e2e-stack/specs/passkey-speed-up*.spec.ts do). The payment is the one the desk wallet signed in the fixture: the device
// accepts a speed-up only of a version the wallet signed, starting at the txid the page names.
test.describe('Passkey speed up', () => {
  const TXID = deskSpeedUpPaymentTxid();
  const FASTER = '6'.repeat(64);
  const PARENT = '9'.repeat(64);
  const CHILD = '8'.repeat(64);
  const sent = (change: Record<string, unknown> = {}) => ({
    ...deskOutgoing(TXID, 'broadcast'),
    broadcastAt: '2026-11-28T10:00:01.000Z',
    replacesTxid: null,
    cancellable: true,
    cancellation: null,
    speedUp: { possible: true },
    replacementKind: null,
    currentTxid: TXID,
    parentTxid: null,
    ...change,
  });
  // A child of the incoming payment PARENT in an outbox status, with wallet-api's answer for it: a broadcast child is
  // cancellable and can be sped up like any payment; a confirmed one answers PaymentAlreadyConfirmed, a refused one
  // SpeedUpNotPossible, and neither is cancellable.
  const childOf = (status: 'broadcast' | 'confirmed' | 'rejected') => ({
    ...sent({ txid: CHILD, status, fee: 554, amount: 59_446, currentTxid: CHILD, parentTxid: PARENT }),
    ...(status === 'confirmed' ? { confirmedAt: '2026-11-28T10:10:00.000Z', blockHeight: 412 } : {}),
    cancellable: status === 'broadcast',
    speedUp:
      status === 'broadcast'
        ? { possible: true }
        : { possible: false, reason: status === 'confirmed' ? 'PaymentAlreadyConfirmed' : 'SpeedUpNotPossible' },
  });
  const faster = (status: string, change: Record<string, unknown> = {}) => ({
    ...sent({ txid: FASTER, status, fee: 423, replacesTxid: TXID, replacementKind: 'speedUp', currentTxid: FASTER }),
    prepareId: 'prep-faster',
    createdAt: '2026-11-28T10:05:00.000Z',
    // Its own broadcast, after the payment's; none while queued or when the node refused it or it was never sent (its card
    // then shows its creation time).
    broadcastAt: ['queued', 'rejected', 'failed'].includes(status) ? null : '2026-11-28T10:05:01.000Z',
    cancellable: false,
    speedUp: { possible: false, reason: 'SpeedUpNotPossible' },
    ...change,
  });
  const review = (page: Page) => page.getByTestId('passkey-speed-up');
  // What the page of a payment says; an incoming payment and a sale have sentences of their own.
  const PAYMENT_BODY =
    'The wallet sends the payment again with a higher fee. Amount and recipient stay the same, only one of the two is confirmed.';

  // The page scrolls inside its container and the picture is the viewport: the speed-up is a page of its own, and all of
  // it must be in the picture.
  async function showSpeedUpCard(page: Page): Promise<void> {
    const card = review(page);
    await card.evaluate((element) => element.scrollIntoView({ block: 'end' }));
    await expectWholeInViewport(card);
  }

  // Every speed-up state shows what its catalog entry (e2e/visual/passkey-catalog.json) says it is about, whole: `last`,
  // the lowest of those elements, is scrolled to the bottom of the viewport, and it and every other one must lie in the
  // viewport whole, so a picture that cuts the subject of its state cannot pass.
  async function showWhole(last: Locator, ...others: Locator[]): Promise<void> {
    await last.evaluate((element) => element.scrollIntoView({ block: 'end' }));
    for (const element of [last, ...others]) await expectWholeInViewport(element);
  }

  // The buttons named, in the order of the page (Speed up above Cancel payment), then the sentence of a speed-up or child
  // state and both transactions of its pair, whole. On a transaction that waits the buttons stand above its further
  // facts, the pair below them, so the picture shows the pair.
  async function showSpeedUpState(page: Page, ...buttons: string[]): Promise<void> {
    const pair = page.getByTestId('passkey-speed-up-txs');
    const named = buttons.map((name) => page.getByRole('button', { name, exact: true }));
    if (named.length > 0) await showWhole(named[named.length - 1], ...named);
    await expectOneBelowTheOther(...named);
    await showWhole(
      pair,
      page.getByTestId('passkey-speed-up-state'),
      pair.getByTestId('passkey-tx-original'),
      pair.getByTestId('passkey-tx-replacement'),
    );
  }

  async function expectOneBelowTheOther(...elements: Locator[]): Promise<void> {
    const boxes = await Promise.all(elements.map((element) => element.boundingBox()));
    for (let index = 1; index < boxes.length; index += 1) {
      const [above, below] = [boxes[index - 1], boxes[index]];
      if (!above || !below) throw new Error('A button of the transaction page is missing');
      expect(above.y + above.height).toBeLessThanOrEqual(below.y);
    }
  }

  // The review's figures and choices that its catalog entry names, whole.
  async function showReview(page: Page, ...labels: string[]): Promise<void> {
    const keep = review(page).getByRole('button', { name: 'Keep as it is' });
    await showWhole(keep, ...labels.map((label) => review(page).getByText(label, { exact: true })));
  }

  // The wallet with a second incoming payment in its history (two «Received Bitcoin» rows).
  async function openWalletWithIncoming(page: Page, options: DeskRouteOptions): Promise<void> {
    await openWallet(page, { config: DESK_CONFIG, ...options });
    await openHistory(page);
    await expect(page.getByRole('button', { name: /Received Bitcoin/ })).toHaveCount(2);
  }

  // The line above a sentence the review ended with once Speed up is offered again (SPEED_UP_END_LEAD).
  const END_LEAD = 'Your last attempt to speed up this transaction ended with this message:';

  async function openPayment(page: Page, options: DeskRouteOptions): Promise<void> {
    await openLoadedWallet(page, { config: DESK_CONFIG, account: { outgoing: [sent()] }, ...options });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await expect(page.getByRole('button', { name: 'Speed up', exact: true })).toBeVisible();
  }

  test('offers Speed up next to Cancel payment, shows the review and the payment being sped up', async ({ page }) => {
    await openPayment(page, { speedUp: 'ok', submit: 'ok' });
    const cancel = page.getByRole('button', { name: 'Cancel payment' });
    await expect(cancel).toBeVisible();
    // A payment just sent is an ordinary sent transaction that waits, with a sentence that nothing is to be done.
    await expect(page.getByRole('heading', { level: 1, name: 'Sent Bitcoin' })).toBeVisible();
    await expect(txFact(page, 'Status')).toHaveText('Unconfirmed');
    await expect(page.getByTestId('passkey-tx-unconfirmed')).toHaveText(
      'The Bitcoin network is still confirming the transaction. You do not have to do anything.',
    );
    const speedUp = page.getByRole('button', { name: 'Speed up', exact: true });
    await showWhole(cancel, speedUp);
    await expectOneBelowTheOther(speedUp, cancel);
    await shot(page, 'passkey-tx-speed-up-offer.png');

    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    // A page of its own; its way back keeps the payment as it is and leads to the transaction.
    await expect(review(page).getByRole('heading', { level: 1, name: 'Speed up payment' })).toBeFocused();
    await expect(review(page).getByText('Fee rate', { exact: true })).toBeVisible();
    await review(page).getByRole('button', { name: 'Back', exact: true }).click();
    await expect(review(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(review(page).getByText('Fee rate', { exact: true })).toBeVisible();
    await expect(review(page).getByText(/^previously [\d.]+ sat\/vB$/)).toBeVisible();
    await expectReviewSum(review(page), '0.0005 BTC', SEND_DESTINATION);
    await expect(review(page).getByText(PAYMENT_BODY, { exact: true })).toBeVisible();
    await showReview(page, 'Fee rate', 'Additional network fee', 'New total network fee', 'Stays in your wallet');
    await expectWholeInViewport(review(page).getByTestId('passkey-review-sum'));
    await expectWholeInViewport(review(page).getByRole('button', { name: 'Speed up', exact: true }));
    // The facts are a white card on the ground of the page; the rate waits in a closed fold.
    await expect(review(page).locator('dl').first()).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(review(page).getByLabel('Fee rate (sat/vB)')).toHaveCount(0);
    await shot(page, 'passkey-tx-speed-up-review.png');

    await openFold(review(page), 'Adjust the fee');
    const rate = review(page).getByLabel('Fee rate (sat/vB)');
    await expect(rate).toHaveValue('3');
    // Inside a white card a field has the colour of the ground.
    await expect(rate).toHaveCSS('background-color', 'rgb(242, 242, 247)');
    await expect(review(page).getByRole('button', { name: 'Apply' })).toBeEnabled();
    await showReview(page, 'Fee rate', 'New total network fee');
    await expectWholeInViewport(rate);
    await shot(page, 'passkey-tx-speed-up-fee.png');

    await review(page).getByRole('button', { name: 'Speed up', exact: true }).click();
    const sentNote = page.getByText('The speed-up was sent. Its status is shown on this page.');
    await expect(sentNote).toBeVisible();
    await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(
      'A faster version of this payment is being sent. It waits for confirmation.',
    );
    await expect(page.getByTestId('passkey-speed-up-txs')).toBeVisible();
    await showWhole(sentNote);
    await showSpeedUpState(page);
    await shot(page, 'passkey-tx-speed-up-sent.png');
  });

  test('shows the review while wallet-api prepares the speed-up', async ({ page }) => {
    await openPayment(page, { speedUp: 'hold' });
    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(page.getByText('Preparing the speed-up…', { exact: true })).toBeVisible();
    await showSpeedUpCard(page);
    await expectWholeInViewport(page.getByText('Preparing the speed-up…', { exact: true }));
    await shot(page, 'passkey-tx-speed-up-preparing.png');
  });

  test('shows the review while the speed-up is sent', async ({ page }) => {
    await openPayment(page, { speedUp: 'ok', submit: 'hold' });
    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    await review(page).getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(page.getByText('Sending the speed-up…', { exact: true })).toBeVisible();
    await showSpeedUpCard(page);
    await expectWholeInViewport(page.getByText('Sending the speed-up…', { exact: true }));
    await shot(page, 'passkey-tx-speed-up-sending.png');
  });

  test('asks for the confirmation of a high fee before the speed-up can be sent', async ({ page }) => {
    await openPayment(page, { speedUp: 'ok' });
    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    // wallet-api's highest rate for this config and these fees (feeRateLimits: 5 × fast 3, at least 10, so 15): far
    // above the fast rate.
    await openFold(review(page), 'Adjust the fee');
    await review(page).getByLabel('Fee rate (sat/vB)').fill('15');
    await review(page).getByRole('button', { name: 'Apply' }).click();
    await expect(review(page).getByTestId('passkey-speed-up-high-fee')).toBeVisible();
    await expect(review(page).getByRole('button', { name: 'Speed up', exact: true })).toBeDisabled();
    await showReview(page, 'Fee rate', 'New total network fee');
    // The buttons stay at the lower edge and cover what lies behind them: the whole note must stand above them.
    const highFee = review(page).getByTestId('passkey-speed-up-high-fee');
    const speedUp = review(page).getByRole('button', { name: 'Speed up', exact: true });
    await highFee.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await expectWholeInViewport(highFee);
    await expectWholeInViewport(speedUp);
    await expectOneBelowTheOther(highFee, speedUp);
    await expect(highFee).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    // The note is a card like the figures, its checkbox the one of the wallet.
    await expect(highFee).toHaveCSS('padding', '12px 16px');
    await expect(review(page).getByRole('checkbox')).toHaveCSS('width', '24px');
    await shot(page, 'passkey-tx-speed-up-high-fee.png');
  });

  // A submit without an outcome keeps the review with Try again and Keep as it is (the two choices of a decision).
  test('shows a speed-up whose submit may have gone out', async ({ page }) => {
    await openPayment(page, { speedUp: 'ok', submit: 'other-txid' });
    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    await review(page).getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(review(page).getByRole('alert')).toHaveText(
      'The speed-up may have been sent. Try again submits this same speed-up again.',
    );
    await expect(review(page).getByRole('button', { name: 'Try again' })).toBeVisible();
    await showReview(page);
    await expectWholeInViewport(review(page).getByRole('alert'));
    await expectWholeInViewport(review(page).getByRole('button', { name: 'Try again' }));
    await shot(page, 'passkey-tx-speed-up-may-be-sent.png');
  });

  // A final refusal of the submit ends the review: the page shows the sentence in its place, and no Close at the bottom
  // (CONTRIBUTING.md, "Navigation: the way back"). The node's refusal is wallet-api's BroadcastRejected (422).
  for (const [submit, name, text] of [
    [
      'broadcast-rejected',
      'passkey-tx-speed-up-submit-refused.png',
      'The speed-up was not sent. Nothing changed for this transaction.',
    ],
    ['expired', 'passkey-tx-speed-up-expired.png', 'This speed-up can no longer be sent. Nothing was sent.'],
  ] as const) {
    test(`shows a speed-up whose submit ended as ${submit}`, async ({ page }) => {
      await openPayment(page, { speedUp: 'ok', submit });
      await page.getByRole('button', { name: 'Speed up', exact: true }).click();
      await review(page).getByRole('button', { name: 'Speed up', exact: true }).click();
      if (submit === 'expired') {
        // The confirmed speed-up can no longer be sent: it is prepared again once and confirmed anew.
        await expect(review(page).getByRole('status')).toContainText(
          'This speed-up had to be prepared again. Nothing was sent. Check it and confirm again.',
        );
        await showReview(page);
        await shot(page, 'passkey-tx-speed-up-prepared-again.png');
        await review(page).getByRole('button', { name: 'Speed up', exact: true }).click();
      }
      const end = page.getByTestId('passkey-speed-up-end');
      await expect(end).toHaveText(text);
      await expect(review(page)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Close' })).toHaveCount(0);
      // The read after the end offers Speed up again (the fixture's answer is unchanged): the sentence stands below the
      // lead-in that names it the answer to the last attempt (passkey-tx-detail.tsx, the rule of its end sentences).
      const lead = page.getByTestId('passkey-speed-up-end-lead');
      await expect(lead).toHaveText(END_LEAD);
      await lead.scrollIntoViewIfNeeded();
      await end.scrollIntoViewIfNeeded();
      await expectWholeInViewport(lead);
      await expectWholeInViewport(end);
      // The sentence names the button that prepares a new speed-up only while it is shown, as here.
      const again = page.getByTestId('passkey-speed-up-end-new');
      if (submit === 'expired') {
        await expect(again).toHaveText('Speed up prepares a new one.');
        await expect(page.getByRole('button', { name: 'Speed up', exact: true })).toBeVisible();
        await again.scrollIntoViewIfNeeded();
        await expectWholeInViewport(again);
      } else {
        await expect(again).toHaveCount(0);
      }
      await shot(page, name);
    });
  }

  // The speed-up is a transaction of its own and is confirmed with the passkey like a payment and a cancellation
  // (wallet-api transactionPasskeyConfirmation, on in DESK_CONFIG): a cancelled ceremony, or one that could not start
  // (wallet-api refused its begin), signs and sends nothing, and the review ends with the gate's sentence.
  for (const [name, text, options] of [
    ['passkey-tx-speed-up-not-confirmed.png', 'Not confirmed with your passkey. Nothing was sent.', {}],
    [
      'passkey-tx-speed-up-confirmation-failed.png',
      'Your passkey could not confirm this. Nothing was sent. Please try again.',
      { confirmBegin: { statusCode: 503, code: 'ChallengeLockBusy', message: 'ChallengeLockBusy' } },
    ],
  ] as const) {
    test(`shows a speed-up the passkey did not confirm (${name})`, async ({ page }) => {
      await openPayment(page, { speedUp: 'ok', submit: 'ok', ...options });
      await page.getByRole('button', { name: 'Speed up', exact: true }).click();
      await expect(review(page).getByText('Fee rate', { exact: true })).toBeVisible();
      if (name === 'passkey-tx-speed-up-not-confirmed.png') await cancelNextPasskey(page);
      await review(page).getByRole('button', { name: 'Speed up', exact: true }).click();
      const end = page.getByTestId('passkey-speed-up-end');
      await expect(end).toHaveText(text);
      await expect(review(page)).toHaveCount(0);
      // As above: Speed up is offered again, and the sentence stands below its lead-in.
      const lead = page.getByTestId('passkey-speed-up-end-lead');
      await expect(lead).toHaveText(END_LEAD);
      await lead.scrollIntoViewIfNeeded();
      await end.scrollIntoViewIfNeeded();
      await expectWholeInViewport(lead);
      await expectWholeInViewport(end);
      await shot(page, name);
    });
  }

  // The fixture payment has change: wallet-api's refusal for a fee neither the change nor further coins pay is
  // InsufficientFunds (SpeedUpSendsEverything only comes for a payment without change). It depends on the rate: the
  // review keeps the rate field with the refusal for the rate asked (the fast rate, 3 sat/vB). The refusal names no
  // bounds, so the field takes `custom` of GET fees (wallet-api's customFeeRate on): without bounds of wallet-api the
  // review would offer no rate field.
  test('shows the refusal of wallet-api in the review', async ({ page }) => {
    await openPayment(page, {
      feeRateBounds: WIDE_FEE_RATE_BOUNDS,
      speedUp: { statusCode: 422, code: 'InsufficientFunds', message: 'InsufficientFunds', retryable: false },
    });
    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(
      review(page).getByText(
        'At 3 sat/vB the higher network fee cannot be paid from the confirmed coins of this wallet. A lower fee rate, still above the current one, may be payable.',
      ),
    ).toBeVisible();
    // The refusal waits for another rate: the fold stands open.
    await expect(review(page).getByRole('button', { name: 'Adjust the fee' })).toHaveAttribute('aria-expanded', 'true');
    await expect(review(page).getByLabel('Fee rate (sat/vB)')).toHaveValue('3');
    await showReview(
      page,
      'At 3 sat/vB the higher network fee cannot be paid from the confirmed coins of this wallet. A lower fee rate, still above the current one, may be payable.',
    );
    await expectWholeInViewport(review(page).getByLabel('Fee rate (sat/vB)'));
    await shot(page, 'passkey-tx-speed-up-error.png');
  });

  test('names the reason instead of Speed up where it helps', async ({ page }) => {
    // Another payment spends an output of it: wallet-api answers PaymentSpentOnward and, for cancel,
    // PaymentHasDescendants, so it is not cancellable either.
    const row = sent({ cancellable: false, speedUp: { possible: false, reason: 'PaymentSpentOnward' } });
    await openLoadedWallet(page, { config: DESK_CONFIG, account: { outgoing: [row] } });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await expect(page.getByTestId('passkey-speed-up-reason')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Speed up', exact: true })).toHaveCount(0);
    await showWhole(page.getByTestId('passkey-speed-up-reason'));
    await shot(page, 'passkey-tx-speed-up-reason.png');
  });

  // wallet-api answers ParentFeeSufficient for the suggested rate of an incoming payment: the review opens in its
  // rate-only step (no figures), without the owner's hint, which shows only once a child is prepared. The field's
  // bounds are `custom` of GET fees, as in the refusal above.
  test('keeps the rate field of an incoming payment when wallet-api answers ParentFeeSufficient, without the hint', async ({
    page,
  }) => {
    await openWalletWithIncoming(page, {
      feeRateBounds: WIDE_FEE_RATE_BOUNDS,
      incomingSpeedUp: { possible: true },
      speedUp: { statusCode: 422, code: 'ParentFeeSufficient', message: 'ParentFeeSufficient', retryable: false },
    });
    const pending = page.getByRole('button', { name: /Received Bitcoin/ }).filter({ hasText: 'Unconfirmed' });
    await pending.click();
    await page.getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(
      review(page).getByText('At 3 sat/vB this transaction cannot be sped up. Only a higher fee rate can speed it up.'),
    ).toBeVisible();
    await expect(review(page).getByTestId('passkey-speed-up-hint')).toHaveCount(0);
    await expect(review(page).getByText('Fee rate', { exact: true })).toHaveCount(0);
    await expect(review(page).getByRole('button', { name: 'Adjust the fee' })).toHaveAttribute('aria-expanded', 'true');
    await showReview(page, 'At 3 sat/vB this transaction cannot be sped up. Only a higher fee rate can speed it up.');
    await expectWholeInViewport(review(page).getByLabel('Fee rate (sat/vB)'));
    await expectWholeInViewport(review(page).getByRole('heading', { level: 1, name: 'Speed up incoming payment' }));
    await shot(page, 'passkey-tx-speed-up-incoming-rate.png');
  });

  test('speeds up an incoming payment by a child, with the hint', async ({ page }) => {
    await openWalletWithIncoming(page, { incomingSpeedUp: { possible: true }, speedUp: 'ok', submit: 'ok' });
    const pending = page.getByRole('button', { name: /Received Bitcoin/ }).filter({ hasText: 'Unconfirmed' });
    await pending.click();
    const speedUp = page.getByRole('button', { name: 'Speed up', exact: true });
    await expect(page.getByRole('heading', { level: 1, name: 'Received Bitcoin' })).toBeVisible();
    await expect(txFact(page, 'Status')).toHaveText('Unconfirmed');
    // An incoming payment is not this wallet's to cancel.
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(0);
    await showWhole(speedUp);
    await shot(page, 'passkey-tx-speed-up-incoming-offer.png');
    await speedUp.click();
    await expect(review(page).getByTestId('passkey-speed-up-hint')).toBeVisible();
    await expect(review(page).getByText(PAYMENT_BODY, { exact: true })).toHaveCount(0);
    await expect(review(page).getByTestId('passkey-speed-up-hint')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(review(page).getByTestId('passkey-speed-up-hint')).toHaveCSS('padding', '12px 16px');
    await showReview(page, 'Fee rate', 'New total network fee', 'Stays in your wallet');
    await expectWholeInViewport(review(page).getByText(/^previously [\d.]+ sat\/vB$/));
    await expectWholeInViewport(review(page).getByTestId('passkey-speed-up-hint'));
    await expectWholeInViewport(review(page).getByRole('button', { name: 'Speed up', exact: true }));
    await shot(page, 'passkey-tx-speed-up-incoming-review.png');
    await review(page).getByRole('button', { name: 'Speed up', exact: true }).click();
    await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(
      'A transaction that speeds up this payment is being sent. It waits for confirmation.',
    );
    await showSpeedUpState(page);
    await shot(page, 'passkey-tx-speed-up-child-pending.png');
  });

  for (const [state, rows, name] of [
    [
      'spedUp',
      [
        sent({
          status: 'replaced',
          currentTxid: FASTER,
          cancellable: false,
          speedUp: { possible: false, reason: 'PaymentAlreadyConfirmed' },
        }),
        faster('confirmed', { confirmedAt: '2026-11-28T10:10:00.000Z', blockHeight: 412 }),
      ],
      'passkey-tx-sped-up.png',
    ],
    [
      'confirmedFirst',
      [
        sent({
          status: 'confirmed',
          confirmedAt: '2026-11-28T10:10:00.000Z',
          blockHeight: 412,
          cancellable: false,
          speedUp: { possible: false, reason: 'PaymentAlreadyConfirmed' },
        }),
        faster('rejected'),
      ],
      'passkey-tx-speed-up-confirmed-first.png',
    ],
    ['failed', [sent(), faster('rejected', { reason: 'insufficient fee' })], 'passkey-tx-speed-up-failed.png'],
  ] as const) {
    test(`shows the speed-up state ${state} on the transaction page`, async ({ page }) => {
      await openLoadedWallet(page, { config: DESK_CONFIG, account: { outgoing: [...rows] } });
      await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
      await expect(page.getByTestId('passkey-speed-up-state')).toBeVisible();
      // In a block: neither Speed up nor Cancel payment; a refused faster version leaves both to the waiting payment.
      const offered = state === 'failed' ? 1 : 0;
      await expect(page.getByRole('button', { name: 'Speed up', exact: true })).toHaveCount(offered);
      await expect(page.getByRole('button', { name: 'Cancel payment' })).toHaveCount(offered);
      await showSpeedUpState(page, ...(state === 'failed' ? ['Speed up', 'Cancel payment'] : []));
      await shot(page, name);
    });
  }

  // A sale whose faster version is in a block (DFXswiss/app#2113): wallet-api names the sale on the payment and on its
  // faster version, and the page stays the page of the sale: its title, the sale confirmed and processed by DFX, the
  // sentence and the cards in the words of a sale, no recipient.
  test('shows a sale whose faster version is in a block as the sale on the transaction page', async ({ page }) => {
    const sale = { currency: 'EUR', amount: '10.53', payoutAccount: 'CH…2957' };
    await openLoadedWallet(page, {
      config: DESK_CONFIG,
      account: {
        outgoing: [
          {
            ...sent({
              status: 'replaced',
              currentTxid: FASTER,
              cancellable: false,
              speedUp: { possible: false, reason: 'PaymentAlreadyConfirmed' },
            }),
            sale,
          },
          { ...faster('confirmed', { confirmedAt: '2026-11-28T10:10:00.000Z', blockHeight: 412 }), sale },
        ],
      },
    });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await expect(page.getByRole('heading', { level: 1, name: 'Sale of Bitcoin' })).toBeVisible();
    await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(
      'This sale was confirmed with the higher network fee. DFX is processing it.',
    );
    await expect(page.getByTestId('passkey-tx-replacement-status')).toHaveText('Sale confirmed, DFX is processing it');
    await expect(page.getByText('Recipient', { exact: true })).toHaveCount(0);
    // The sale's proceeds and payout account, its sentence and both cards in the words of a sale; the title above them
    // does not fit the same viewport.
    await showSpeedUpState(page);
    await expectWholeInViewport(page.getByText('Proceeds', { exact: true }));
    await expectWholeInViewport(page.getByText('Payout account', { exact: true }));
    await shot(page, 'passkey-tx-sped-up-sale.png');
  });

  for (const [state, status, name] of [
    ['confirmed', 'confirmed', 'passkey-tx-speed-up-child-confirmed.png'],
    ['failed', 'rejected', 'passkey-tx-speed-up-child-failed.png'],
  ] as const) {
    test(`shows the child state ${state} on the incoming payment's page`, async ({ page }) => {
      // wallet-api's `historyWithSpeedUp`: a confirmed incoming row answers ParentConfirmed; once its child was refused
      // the output is free again and the incoming payment can be sped up anew.
      const incoming: DeskHistoryRow = {
        txid: PARENT,
        confirmed: status === 'confirmed',
        ...(status === 'confirmed' ? { height: 412, time: 1795860600 } : {}),
        netAmount: 60_000,
        direction: 'incoming',
        speedUp: status === 'confirmed' ? { possible: false, reason: 'ParentConfirmed' } : { possible: true },
      };
      // A confirmed child is in the incoming payment's block: confirmed together.
      await openWalletWithIncoming(page, {
        account: { history: [incoming, DESK_RECEIVED], outgoing: [childOf(status)] },
      });
      await navigateInApp(page, `/wallet/tx/${PARENT}?feature=Passkey`);
      await expect(page.getByTestId('passkey-speed-up-state')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Speed up', exact: true })).toHaveCount(
        status === 'rejected' ? 1 : 0,
      );
      await showSpeedUpState(page, ...(status === 'rejected' ? ['Speed up'] : []));
      await shot(page, name);
    });
  }

  // The incoming payment confirmed in a block before its child (its own fee was enough): both pages say so.
  for (const [where, name, text] of [
    [
      'incoming',
      'passkey-tx-speed-up-child-before.png',
      'This payment was confirmed before the transaction that was meant to speed it up. It was confirmed without the speed-up.',
    ],
    [
      'child',
      'passkey-tx-speed-up-child-own-before.png',
      'The incoming payment was confirmed without this transfer. This transfer now only moves the amount within your wallet and waits for confirmation.',
    ],
  ] as const) {
    test(`shows an incoming payment confirmed before its child on the ${where} page`, async ({ page }) => {
      const incoming: DeskHistoryRow = {
        txid: PARENT,
        confirmed: true,
        height: 412,
        time: 1795860600,
        netAmount: 60_000,
        direction: 'incoming',
        speedUp: { possible: false, reason: 'ParentConfirmed' },
      };
      await openWalletWithIncoming(page, {
        account: { history: [incoming, DESK_RECEIVED], outgoing: [childOf('broadcast')] },
      });
      await navigateInApp(page, `/wallet/tx/${where === 'incoming' ? PARENT : CHILD}?feature=Passkey`);
      await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(text);
      await expect(page.getByTestId('passkey-speed-up-txs')).toBeVisible();
      // The child's own page offers what wallet-api offers for a broadcast child: Speed up and Cancel payment.
      await showSpeedUpState(page, ...(where === 'child' ? ['Speed up', 'Cancel payment'] : []));
      await shot(page, name);
    });
  }

  test("says on the child's own page which incoming payment it speeds up", async ({ page }) => {
    const incoming: DeskHistoryRow = {
      txid: PARENT,
      confirmed: false,
      netAmount: 60_000,
      direction: 'incoming',
      speedUp: { possible: false, reason: 'OutputAlreadySpent' },
    };
    await openWalletWithIncoming(page, {
      account: { history: [incoming, DESK_RECEIVED], outgoing: [childOf('broadcast')] },
    });
    await navigateInApp(page, `/wallet/tx/${CHILD}?feature=Passkey`);
    await expect(page.getByTestId('passkey-speed-up-state')).toHaveText(
      'This transfer to your wallet was made to speed up an incoming payment. It waits for confirmation.',
    );
    await expect(page.getByTestId('passkey-speed-up-txs')).toBeVisible();
    // wallet-api offers both for a broadcast child, as for any payment of the account.
    await expect(page.getByRole('button', { name: 'Speed up', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel payment' })).toBeVisible();
    await showSpeedUpState(page, 'Speed up', 'Cancel payment');
    await shot(page, 'passkey-tx-speed-up-child-own.png');
  });

  test('shows a payment being sped up once in the history on the home page', async ({ page }) => {
    await openLoadedWallet(page, {
      config: DESK_CONFIG,
      account: { outgoing: [sent({ currentTxid: FASTER }), faster('broadcast')] },
    });
    const history = page.getByRole('region', { name: 'History' });
    await expect(page.getByTestId('passkey-history-row').filter({ hasText: 'Speeding up…' })).toBeAttached();
    await openHistory(page);
    const row = history.getByRole('button', { name: /Speeding up…/ });
    await expect(row).toHaveCount(1);
    // The faster version is no second row: the history holds the fixture's received payment and this payment.
    await expect(history.getByTestId('passkey-history-row')).toHaveCount(2);
    await row.scrollIntoViewIfNeeded();
    await expectWholeInViewport(row);
    await shot(page, 'passkey-home-outgoing-speeding-up.png');
  });
});

// A sale the wallet paid on the Sell page (wallet-api README "Sales"): wallet-api names it (`sale`) on the payment's
// outgoing row and history row; the wallet shows it as a sale in every state, never as a payment to DFX's deposit
// address. The rows are fixtures.
test.describe('Passkey sale', () => {
  const TXID = '4'.repeat(64);
  const SALE = { currency: 'EUR', amount: '10.53', payoutAccount: 'CH…2957' };
  const paid = (change: Record<string, unknown> = {}) => ({
    ...deskOutgoing(TXID, 'broadcast'),
    amount: 26_000,
    fee: 43,
    broadcastAt: '2026-11-28T10:00:01.000Z',
    replacesTxid: null,
    cancellable: true,
    cancellation: null,
    sale: SALE,
    ...change,
  });
  const row = (confirmed: boolean) => ({
    txid: TXID,
    confirmed,
    ...(confirmed ? { time: 1764324600, height: 412, confirmations: 1 } : {}),
    netAmount: -26_043,
    fee: 43,
    direction: 'outgoing' as const,
    sale: SALE,
  });
  const cancellation = (state: string) => ({
    txid: '6'.repeat(64),
    state,
    fee: 392,
    refund: 25_608,
    reason: state === 'failed' ? 'insufficient fee' : null,
  });

  test('shows the sale in the history and its page, unconfirmed, with Cancel sale', async ({ page }) => {
    await openLoadedWallet(page, {
      account: { outgoing: [paid()], history: [row(false), DESK_RECEIVED] },
      cancel: 'ok',
      submit: 'refused',
    });
    const history = page.getByRole('region', { name: 'History' });
    await expect(page.getByTestId('passkey-history-row').filter({ hasText: '≈ +10.53 EUR' })).toBeAttached();
    await openHistory(page);
    const sold = history.getByRole('button', { name: /Sold/ });
    await expect(sold).toHaveCount(1);
    await expect(sold).toContainText('≈ +10.53 EUR');
    await expect(history.getByRole('button', { name: /Sent/ })).toHaveCount(0);
    await sold.scrollIntoViewIfNeeded();
    await expect(sold).toBeInViewport();
    await shot(page, 'passkey-home-sale.png');

    await sold.click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sale of Bitcoin' })).toBeVisible();
    await expect(page.getByText('Recipient', { exact: true })).toHaveCount(0);
    await expect(page.getByText('about 10.53 EUR', { exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-sale-cancel-hint')).toBeVisible();
    await shot(page, 'passkey-tx-sale.png');

    await page.getByRole('button', { name: 'Cancel sale' }).click();
    const review = page.getByTestId('passkey-cancel-payment');
    await expect(review.getByRole('heading', { level: 1, name: 'Cancel sale' })).toBeVisible();
    const keep = review.getByRole('button', { name: 'Keep sale' });
    await keep.scrollIntoViewIfNeeded();
    await expect(keep).toBeInViewport();
    // A sale names no recipient, as on its transaction page.
    await expect(review.getByText('Recipient')).toHaveCount(0);
    await shot(page, 'passkey-tx-sale-cancel-review.png');

    await review.getByRole('button', { name: 'Cancel sale' }).click();
    await expect(review.getByRole('alert')).toHaveText(
      'The cancellation was not sent. The sale is still waiting for confirmation.',
    );
    await review.evaluate((element) => element.scrollIntoView({ block: 'end' }));
    await expectWholeInViewport(review);
    await shot(page, 'passkey-tx-sale-cancel-refused.png');
  });

  test('shows a sale in a block that DFX has not processed yet', async ({ page }) => {
    const confirmed = paid({ status: 'confirmed', cancellable: false, blockHeight: 412 });
    // The wallet received the coins it sold: openLoadedWallet waits for that row.
    await openLoadedWallet(page, { account: { outgoing: [confirmed], history: [row(true), DESK_RECEIVED] } });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    await expect(page.getByRole('heading', { level: 1, name: 'Sale of Bitcoin' })).toBeVisible();
    await expect(page.getByText('Sale confirmed, DFX is processing it', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel sale' })).toHaveCount(0);
    await shot(page, 'passkey-tx-sale-confirmed.png');
  });

  test('shows a sale whose cancellation waits for a block', async ({ page }) => {
    const cancelling = paid({ cancellable: false, cancellation: cancellation('pending') });
    await openLoadedWallet(page, { account: { outgoing: [cancelling], history: [row(false), DESK_RECEIVED] } });
    await navigateInApp(page, `/wallet/tx/${TXID}?feature=Passkey`);
    const note = page.getByTestId('passkey-cancellation');
    await expect(note).toHaveText('A cancellation of this sale is being sent. It waits for confirmation.');
    await expect(page.getByTestId('passkey-tx-original-status')).toHaveText('Sale is being cancelled…');
    await note.evaluate((node) => node.scrollIntoView({ block: 'center' }));
    await expect(note).toBeInViewport({ ratio: 1 });
    await shot(page, 'passkey-tx-sale-cancelling.png');
  });
});

// A device account as `GET wallet/wallets?kind=xpub&blockchain=BitcoinRegtest` answers it (wallet-api filters: only
// the xpub wallets of the open network), with its account descriptor. A fixture: no device and no wallet-api derived it.
// The page sends the filter as a query, so the route takes the path with or without one.
const HARDWARE_WALLETS_ROUTE = /\/v1\/wallet\/wallets(\?.*)?$/;
const HARDWARE_TPUB =
  'tpubDC8msFGeGuwnKG9Upg7DM2b4DaRqg3CUZa5g8v2SRQ6K4NSkxUgd7HsL2XVWbVm39yBA4LAxysQAm397zwQSQoQgewGiYZqrA9DsP4zbQ1M';
const HARDWARE_WALLETS = {
  items: [
    {
      id: '0b7c2d4e-5f60-4a1b-9c2d-3e4f5a6b7c8d',
      kind: 'xpub',
      createdAt: '2026-12-01T10:00:00.000Z',
      blockchains: ['BitcoinRegtest'],
      watchOnly: true,
      spendableScriptTypes: [],
      readOnlyReason: 'WatchOnly',
      syncState: 'synced',
      descriptor: `wpkh([f23a9c01/84h/1h/0h]${HARDWARE_TPUB}/<0;1>/*)`,
      descriptors: [],
      addresses: [
        {
          blockchain: 'BitcoinRegtest',
          address: 'bcrt1q6rz28mcfaxtmd6v789l9rrlrusdprr9pz3cppk',
          scriptType: 'wpkh',
          descriptor: null,
          chain: 0,
          index: 0,
          syncing: false,
        },
      ],
      secret: null,
    },
  ],
};

// /wallet/hardware (switch hardwareWallets, on in test.json). The pinned @dfx.swiss/react has the wallet management
// calls, so an open wallet offers the devices this Chromium reaches and lists the device accounts of wallet-api.
// The page starts with the device selection in the design of the login screen's wallet selection; a chosen device
// opens its guide with the steps and the connect button. The states of a connected device (connecting, pairing, a
// connect error, the connected guide, the address check) need a device, which the visual run has none of;
// e2e/visual/passkey-catalog.json lists them as unreachable.
const DESKTOP = { width: 1280, height: 720 };

// The device logos are pictures of the app: each shot waits until they are loaded and decoded.
async function hardwareShot(page: Page, name: string): Promise<void> {
  await imagesLoaded(page);
  await shot(page, name);
}

// The row of the account of HARDWARE_WALLETS as the customer reads it: its name and, on a line of its own, its state.
async function expectHardwareAccount(page: Page): Promise<void> {
  const row = page.locator('[data-hardware-account]').getByRole('button').first();
  await expect(row).toBeVisible();
  await expect(row).toHaveText('Bitcoin account f23a9c01 Up to date', { useInnerText: true });
}

test.describe('Hardware wallets', () => {
  test('shows the device selection before the wallet is open', async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await installLoginRoutes(page);
    await page.goto('/wallet/hardware?lang=en');
    await expect(page.getByText('Open your wallet first to add a hardware wallet.', { exact: true })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Devices' }).getByRole('button')).toHaveCount(3);
    await expect(page.getByRole('button', { name: 'BitBox02' })).toBeVisible();
    await hardwareShot(page, 'passkey-hardware-closed.png');

    await page.setViewportSize(DESKTOP);
    await expect(page.getByRole('button', { name: 'BitBox02' })).toBeVisible();
    await hardwareShot(page, 'passkey-hardware-closed-desktop.png');
  });

  test('opens the hardware wallets of an open wallet from the settings, with its device accounts', async ({ page }) => {
    await openLoadedWallet(page);
    await page.route(HARDWARE_WALLETS_ROUTE, (route) => fulfillJson(route, HARDWARE_WALLETS));
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Security');
    await page.getByRole('button', { name: /Hardware wallets/ }).click();
    await expect(page.getByRole('region', { name: 'Your hardware wallet accounts' })).toBeVisible();
    await expectHardwareAccount(page);
    await expect(page.getByRole('group', { name: 'Devices' }).getByRole('button')).toHaveCount(3);
    await hardwareShot(page, 'passkey-hardware-open.png');

    await page.setViewportSize(DESKTOP);
    await expectHardwareAccount(page);
    await hardwareShot(page, 'passkey-hardware-open-desktop.png');
    await page.setViewportSize(MOBILE);

    // The row of the account unfolds to the address wallet-api derived, whole and in groups of four; without a connected
    // device it cannot be checked here.
    const account = page.locator('[data-hardware-account]').getByRole('button', { name: /^Bitcoin account/ });
    await expect(account).toHaveAttribute('aria-expanded', 'false');
    await account.click();
    await expect(account).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('hardware-receive-address')).toHaveAttribute(
      'aria-label',
      'bcrt1q6rz28mcfaxtmd6v789l9rrlrusdprr9pz3cppk',
    );
    await hardwareShot(page, 'passkey-hardware-receive.png');
  });

  test('guides through connecting the chosen device, and Back returns to the selection', async ({ page }) => {
    await openLoadedWallet(page);
    await page.route(HARDWARE_WALLETS_ROUTE, (route) => fulfillJson(route, HARDWARE_WALLETS));
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Security');
    await page.getByRole('button', { name: /Hardware wallets/ }).click();
    await expectHardwareAccount(page);

    for (const [device, file] of [
      ['Ledger', 'passkey-hardware-guide-ledger.png'],
      ['Trezor', 'passkey-hardware-guide-trezor.png'],
      ['BitBox02', 'passkey-hardware-guide-bitbox.png'],
    ]) {
      await page.getByRole('group', { name: 'Devices' }).getByRole('button', { name: device }).click();
      const guide = page.getByRole('region', { name: `Connect your ${device}` });
      await expect(guide.getByRole('list', { name: 'Steps' }).getByRole('listitem').first()).toHaveText(
        `Connect your ${device} with your computer`,
      );
      await expect(guide.getByRole('button', { name: `Connect ${device} with USB` })).toBeVisible();
      await hardwareShot(page, file);
      if (device === 'Ledger') {
        await page.setViewportSize(DESKTOP);
        await expect(guide.getByRole('button', { name: `Connect ${device} with USB` })).toBeVisible();
        await hardwareShot(page, 'passkey-hardware-guide-ledger-desktop.png');
        await page.setViewportSize(MOBILE);
      }
      await page.getByRole('button', { name: 'Back' }).click();
      await expect(page.getByRole('group', { name: 'Devices' })).toBeVisible();
    }
    // Back from the selection leaves the page for the settings of the wallet.
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet(\?|$)/);
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  });

  test('says when the device accounts cannot be loaded', async ({ page }) => {
    await openLoadedWallet(page);
    await page.route(HARDWARE_WALLETS_ROUTE, (route) =>
      fulfillJson(route, { statusCode: 500, code: 'InternalError', message: 'Failed' }, 500),
    );
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Security');
    await page.getByRole('button', { name: /Hardware wallets/ }).click();
    await expect(
      page.getByText('Your hardware wallet accounts could not be loaded. Try again later.', { exact: true }),
    ).toBeVisible();
    await hardwareShot(page, 'passkey-hardware-load-error.png');
  });

  test.describe('in a browser without device access', () => {
    test.use({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0' });

    test('explains why no device can connect', async ({ page }) => {
      await page.setViewportSize(MOBILE);
      await installLoginRoutes(page);
      await page.goto('/wallet/hardware?lang=en');
      await expect(
        page.getByRole('group', { name: 'Devices' }).getByText('Not available in this browser', { exact: true }),
      ).toHaveCount(3);
      await hardwareShot(page, 'passkey-hardware-unsupported.png');

      await page
        .getByRole('group', { name: 'Devices' })
        .getByRole('button', { name: /^Ledger/ })
        .click();
      await expect(
        page
          .getByRole('region', { name: 'Connect your Ledger' })
          .getByText('Firefox cannot connect to a hardware wallet. Open the wallet in Chrome, Edge or Brave.'),
      ).toBeVisible();
      await hardwareShot(page, 'passkey-hardware-unsupported-guide.png');
    });
  });
});

// Further wallets (switch walletManagement, on in test.json): GET /v1/wallet/wallets and the balance of each wallet
// (POST account with its importId) are fixtures. These shots do not prove what wallet-api stores, encrypts or syncs.
test.describe('Passkey wallet list', () => {
  // The wallet list shots are about the settings and the wallets sheet, not the desk behind them: like the
  // password shots of passkey-login.spec.ts they keep the balance chart of a build with the portfolio off
  // (switched off with the handbook flag of passkey-desk.tsx, which exists only outside
  // production builds and can only switch off).
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __dfxHandbookPortfolioOff?: boolean }).__dfxHandbookPortfolioOff = true;
    });
  });

  function walletEntry(id: string, kind: string, patch: Record<string, unknown> = {}) {
    return {
      id,
      kind,
      createdAt: '2026-12-08T08:00:00.000Z',
      blockchains: ['BitcoinRegtest'],
      watchOnly: false,
      spendableScriptTypes: [],
      readOnlyReason: null,
      syncState: 'synced',
      descriptor: null,
      descriptors: [],
      addresses: [],
      secret: null,
      ...patch,
    };
  }

  const WALLETS = {
    items: [
      walletEntry('passkey', 'passkey', { spendableScriptTypes: ['wpkh'] }),
      walletEntry('3f0c1c5e-2d1b-4e0a-9a51-6d5c4c3b2a10', 'xpub', {
        watchOnly: true,
        readOnlyReason: 'WatchOnly',
        descriptor:
          "wpkh([00000000/84'/1'/0']tpubDC8msFGeGuwnKG9Upg7DM2b4DaRqg3CUZa5g8v2SRQ6K4NSkxUgd7HsL2XBWsVF9ZVg8M6A1B2C3/0/*)",
        addresses: [
          {
            blockchain: 'BitcoinRegtest',
            address: SEND_DESTINATION,
            scriptType: 'wpkh',
            descriptor: null,
            chain: 0,
            index: 0,
            syncing: false,
          },
        ],
      }),
      walletEntry('5b8e2f40-7c1d-4b9e-8f0a-1e2d3c4b5a69', 'address', { watchOnly: true, readOnlyReason: 'WatchOnly' }),
    ],
  };

  // A ciphertext no key of this session opens: the package lists its wallet as not readable with this passkey.
  const SEALED = { payload: { v: 1, nonce: 'AAAAAAAAAAAAAAAA', ciphertext: 'AAAA' }, slots: [] };
  const KEY_ID = '7a1e9c02-4b3d-4f6a-8e15-2c9d0b7f6a31';
  const SEED_ID = '9c4d2e71-0a5b-4c8e-b3f2-6e1a7d9c0b42';
  const LIMITED_ID = 'b2f6a813-5e9c-4d07-a1b4-8c3e2f0d9a57';

  // Wallets in the states the list shows besides a balance: a private key and recovery words this passkey cannot open
  // (the recovery words with coins of a script type that cannot be sent from here), a wallet whose sync failed, and one
  // whose balance wallet-api refuses over the account budget.
  const STATE_WALLETS = {
    items: [
      walletEntry('passkey', 'passkey', { spendableScriptTypes: ['wpkh'] }),
      walletEntry(KEY_ID, 'private-key', { spendableScriptTypes: ['wpkh'], secret: SEALED }),
      walletEntry(SEED_ID, 'seed', {
        spendableScriptTypes: ['wpkh'],
        readOnlyReason: 'ScriptTypeNotSpendable',
        secret: SEALED,
      }),
      walletEntry('d4a7c3e9-1f2b-4a6d-9e8c-5b0f3a2d1c76', 'address', {
        watchOnly: true,
        readOnlyReason: 'WatchOnly',
        syncState: 'error',
      }),
      walletEntry(LIMITED_ID, 'address', { watchOnly: true, readOnlyReason: 'WatchOnly' }),
    ],
  };

  const BALANCES: Record<string, { total: number; complete: boolean } | 'limited'> = {
    '3f0c1c5e-2d1b-4e0a-9a51-6d5c4c3b2a10': { total: 50000000, complete: true },
    '5b8e2f40-7c1d-4b9e-8f0a-1e2d3c4b5a69': { total: 120000, complete: false },
    [KEY_ID]: { total: 2500000, complete: true },
    [SEED_ID]: { total: 74000000, complete: true },
    [LIMITED_ID]: 'limited',
  };

  async function openWallets(
    page: Page,
    list: (route: Route) => Promise<void> = (route) => fulfillJson(route, WALLETS),
    options: DeskRouteOptions = {},
  ) {
    // The wallets exist only for a session that names its account; its passkey holds the slot key of private keys.
    await openLoadedWallet(page, { slotKey: true, ...options });
    await page.route('**/v1/wallet/wallets', (route) =>
      route.request().method() === 'GET' ? list(route) : route.fallback(),
    );
    await page.route('**/v1/wallet/bitcoin/BitcoinRegtest/account', (route) => {
      const body = JSON.parse(route.request().postData() ?? '{}') as { importId?: string };
      const balance = body.importId ? BALANCES[body.importId] : undefined;
      if (!balance) return route.fallback();
      if (balance === 'limited') {
        return fulfillJson(
          route,
          { statusCode: 429, code: 'AccountRateLimited', message: 'Too many requests for this account' },
          429,
        );
      }
      return fulfillJson(route, {
        blockchain: 'BitcoinRegtest',
        tipHeight: 120,
        balance: { confirmed: balance.total, unconfirmed: 0, total: balance.total },
        addresses: [],
        utxos: [],
        history: [],
        historyLimit: 1,
        historyComplete: true,
        complete: balance.complete,
      });
    });
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Manage wallets/ }).click();
    return page.getByRole('region', { name: 'Wallets', exact: true });
  }

  test('shows the settings with the wallets entry of a session that names its account', async ({ page }) => {
    await openLoadedWallet(page, { slotKey: true });
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings.getByRole('heading', { name: 'Wallet and support' })).toBeVisible();
    await expect(settings.getByRole('button', { name: /Manage wallets/ })).toBeEnabled();
    await shot(page, 'passkey-wallets-settings-entry.png');
  });

  test('shows the wallets with their watch-only marks and balances', async ({ page }) => {
    const dialog = await openWallets(page);
    // The title of a wallet without a name is its kind; the line below says what it can do and what it holds.
    await expect(dialog.getByRole('button', { name: /^Extended public key/ })).toContainText('Watch-only · 0.5 BTC');
    await expect(dialog.getByRole('button', { name: /^Addresses/ })).toContainText('Watch-only · 0.0012 BTC · Syncing');
    await shot(page, 'passkey-wallets-list.png');
  });

  test('shows the list while it loads', async ({ page }) => {
    const dialog = await openWallets(page, () => new Promise<void>(() => undefined));
    await expect(dialog.getByRole('status')).toHaveText('Loading…');
    await shot(page, 'passkey-wallets-list-loading.png');
  });

  test('shows wallets this passkey cannot read, a failed sync and a refused balance', async ({ page }) => {
    const dialog = await openWallets(page, (route) => fulfillJson(route, STATE_WALLETS));
    const rows = dialog.getByRole('list', { name: 'Wallets' }).getByRole('button');
    await expect(rows).toHaveCount(5);
    await expect(rows.nth(1)).toContainText('Not readable with this passkey');
    await expect(rows.nth(1)).toContainText('Private key · 0.025 BTC');
    await expect(rows.nth(2)).toContainText('Recovery words · 0.74 BTC');
    await expect(rows.nth(3)).toContainText('Addresses');
    await expect(rows.nth(3)).toContainText('Watch-only · Sync error');
    await expect(rows.nth(4)).toContainText('Too many attempts. Please wait a moment and try again.');
    await shot(page, 'passkey-wallets-list-states.png');

    // Recovery words whose coins are partly of a script type that cannot be sent from here.
    await rows.nth(2).click();
    const detail = page.getByRole('region', { name: 'Wallet', exact: true });
    await expect(
      detail.getByText('Some coins of this wallet are shown but cannot be sent from here yet.', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-wallets-detail-partly-spendable.png');

    // Removing a wallet with a key: its coins can no longer be reached without an own backup.
    await detail.getByRole('button', { name: 'Remove wallet' }).click();
    await expect(
      page
        .getByRole('region', { name: 'Remove wallet', exact: true })
        .getByText(
          'Its coins stay on the blockchain. Without your own backup of the key or the recovery words you can no longer reach them.',
          { exact: true },
        ),
    ).toBeVisible();
    await shot(page, 'passkey-wallets-remove-key.png');
  });

  test('shows a list that wallet-api refuses', async ({ page }) => {
    const dialog = await openWallets(page, (route) =>
      fulfillJson(route, { statusCode: 403, code: 'WalletFeatureDisabled', message: 'Disabled' }, 403),
    );
    await expect(dialog.getByRole('alert')).toHaveText('Further wallets are not available yet.');
    await expect(dialog.getByRole('button', { name: 'Try again' })).toBeVisible();
    await shot(page, 'passkey-wallets-list-error.png');
  });

  test('shows a watch-only wallet and the confirmation to remove it', async ({ page }) => {
    const dialog = await openWallets(page);
    await dialog.getByRole('button', { name: /0\.5 BTC/ }).click();
    await expect(
      page.getByRole('region', { name: 'Wallet', exact: true }).getByText('0.5 BTC', { exact: true }),
    ).toBeVisible();
    await shot(page, 'passkey-wallets-detail.png');
    await page.getByRole('button', { name: 'Remove wallet' }).click();
    await expect(page.getByRole('region', { name: 'Remove wallet', exact: true })).toBeVisible();
    await shot(page, 'passkey-wallets-remove.png');
  });

  // Every change of the wallets (adding, removing) stays unanswered, so the running state stays on screen.
  async function holdChanges(page: Page) {
    await page.route(/\/v1\/wallet\/wallets/, (route) =>
      route.request().method() === 'GET' ? route.fallback() : new Promise<void>(() => undefined),
    );
  }

  test('shows the passkey wallet, which cannot be removed, and a removal while it runs', async ({ page }) => {
    const dialog = await openWallets(page);
    await expect(dialog.getByText('Watch-only · 0.5 BTC')).toBeVisible();
    await dialog.getByRole('button', { name: /Shown on the wallet home/ }).click();
    const own = page.getByRole('region', { name: 'Wallet', exact: true });
    await expect(own.getByText('Shown on the wallet home', { exact: true })).toBeVisible();
    await expect(own.getByRole('button', { name: 'Remove wallet' })).toHaveCount(0);
    await shot(page, 'passkey-wallets-detail-passkey.png');

    await holdChanges(page);
    await own.getByRole('button', { name: 'Back' }).click();
    await dialog.getByRole('button', { name: /0\.5 BTC/ }).click();
    await page.getByRole('button', { name: 'Remove wallet' }).click();
    const remove = page.getByRole('region', { name: 'Remove wallet', exact: true });
    await remove.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(remove.getByRole('button', { name: 'Removing…' })).toBeDisabled();
    await expect(remove.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await shot(page, 'passkey-wallets-removing.png');
  });

  // Add wallet starts with a choice (scan, paste, enter or by kind); the package recognises what was read on the device. The camera is a stub that reads nothing, so the stage stays live and the shot is stable.
  async function stubCamera(page: Page) {
    await page.addInitScript(() => {
      class BarcodeDetectorStub {
        static getSupportedFormats() {
          return Promise.resolve(['qr_code']);
        }

        detect() {
          return Promise.resolve([]);
        }
      }
      Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: BarcodeDetectorStub });
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop() {} }] }) },
      });
    });
  }

  async function openAdd(page: Page) {
    const dialog = await openWallets(page);
    await expect(dialog.getByText('Watch-only · 0.5 BTC')).toBeVisible();
    await dialog.getByRole('button', { name: 'Add wallet' }).click();
    return page.getByRole('region', { name: ADD_WALLET_PAGE });
  }

  // The camera of Send, which starts only after this row of the choice.
  async function openScan(page: Page) {
    const add = await openAdd(page);
    await expect(add.locator('.passkey-camera-stage')).toHaveCount(0);
    await add.getByRole('button', { name: /^Scan QR code/ }).click();
    return add;
  }

  // Enter, the text typed by hand, Continue: what the package recognises comes back as the confirmation.
  async function enterText(add: Locator, text: string) {
    await add.getByRole('button', { name: 'Enter' }).click();
    await add.getByLabel('Words, key or address').fill(text);
    await add.getByRole('button', { name: 'Continue' }).click();
  }

  test('shows a new wallet while it is added', async ({ page }) => {
    await stubCamera(page);
    const add = await openAdd(page);
    await holdChanges(page);
    await add.getByRole('button', { name: /^Addresses/ }).click();
    await add.getByLabel('Name').fill('Shop till');
    await add.getByLabel('Addresses, one per line').fill(SEND_DESTINATION);
    await add.getByRole('button', { name: 'Add wallet' }).click();
    await expect(add.getByRole('button', { name: 'Adding…' })).toBeDisabled();
    await expect(add.getByLabel('Name')).toBeDisabled();
    await shot(page, 'passkey-wallets-adding.png');
  });

  // The removal of a wallet is reached from the list as before; the new Add wallet screen does not change it.
  test('shows a removal wallet-api refuses while a payment of the wallet is not final', async ({ page }) => {
    const dialog = await openWallets(page);
    await page.route('**/v1/wallet/wallets/*/delete', (route) =>
      fulfillJson(route, { statusCode: 409, code: 'WalletPaymentPending', message: 'WalletPaymentPending' }, 409),
    );
    await dialog.getByRole('button', { name: /0\.5 BTC/ }).click();
    await page.getByRole('button', { name: 'Remove wallet' }).click();
    const remove = page.getByRole('region', { name: 'Remove wallet', exact: true });
    await remove.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(remove.getByRole('alert')).toHaveText(
      'A payment of this wallet is not final yet. Please try again later.',
    );
    await expect(remove.getByRole('button', { name: 'Remove', exact: true })).toBeEnabled();
    await shot(page, 'passkey-wallets-remove-refused.png');
  });

  // With the switch walletDataCentral (on in test.json) the name of a watch-only wallet lives on wallet-api. The list
  // names the account key "Cold storage"; the sheet renames it with POST wallet/wallets/:id/name.
  const NAMED_WALLETS = {
    items: WALLETS.items.map((item) =>
      item.id === '3f0c1c5e-2d1b-4e0a-9a51-6d5c4c3b2a10' ? { ...item, name: 'Cold storage' } : item,
    ),
  };

  async function openRename(page: Page, name: (route: Route) => Promise<void>) {
    const dialog = await openWallets(page, (route) => fulfillJson(route, NAMED_WALLETS));
    await page.route('**/v1/wallet/wallets/*/name', name);
    await dialog.getByRole('button', { name: /Cold storage/ }).click();
    await page.getByRole('button', { name: 'Rename wallet' }).click();
    const rename = page.getByRole('region', { name: 'Rename wallet', exact: true });
    await expect(rename.getByLabel('Name')).toHaveValue('Cold storage');
    return rename;
  }

  test('shows a named watch-only wallet with Rename wallet, the rename and a rename while it runs', async ({
    page,
  }) => {
    const dialog = await openWallets(page, (route) => fulfillJson(route, NAMED_WALLETS));
    await expect(dialog.getByRole('button', { name: /Cold storage/ })).toContainText('Watch-only · 0.5 BTC');
    await dialog.getByRole('button', { name: /Cold storage/ }).click();
    const detail = page.getByRole('region', { name: 'Wallet', exact: true });
    await expect(detail.getByRole('button', { name: 'Rename wallet' })).toBeVisible();
    await shot(page, 'passkey-wallets-detail-rename.png');

    await page.route('**/v1/wallet/wallets/*/name', () => new Promise<void>(() => undefined));
    await detail.getByRole('button', { name: 'Rename wallet' }).click();
    const rename = page.getByRole('region', { name: 'Rename wallet', exact: true });
    await expect(rename.getByLabel('Name')).toHaveValue('Cold storage');
    await shot(page, 'passkey-wallets-rename.png');

    await rename.getByLabel('Name').fill('Vault');
    await rename.getByRole('button', { name: 'Save' }).click();
    await expect(rename.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    await expect(rename.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await shot(page, 'passkey-wallets-renaming.png');
  });

  test('shows a rename wallet-api refuses while its wallet names are off', async ({ page }) => {
    const rename = await openRename(page, (route) =>
      fulfillJson(route, { statusCode: 403, code: 'WalletFeatureDisabled', message: 'Disabled' }, 403),
    );
    await rename.getByLabel('Name').fill('Vault');
    await rename.getByRole('button', { name: 'Save' }).click();
    await expect(rename.getByRole('alert')).toHaveText('Wallet names are not available yet.');
    await shot(page, 'passkey-wallets-rename-disabled.png');
  });

  test('shows a name wallet-api refuses', async ({ page }) => {
    const rename = await openRename(page, (route) =>
      fulfillJson(route, { statusCode: 400, code: 'WalletNameInvalid', message: 'WalletNameInvalid' }, 400),
    );
    await rename.getByLabel('Name').fill('Vault');
    await rename.getByRole('button', { name: 'Save' }).click();
    await expect(rename.getByRole('alert')).toHaveText('Enter a name of 1 to 64 characters.');
    await shot(page, 'passkey-wallets-rename-invalid.png');
  });

  test('shows a key as the new name, refused on the device', async ({ page }) => {
    const rename = await openRename(page, (route) => route.abort());
    await rename.getByLabel('Name').fill('cVt4o7BGAig1UXywgGSmARhxMdzP5qvQsxKkSsc1XEkw3tDTQFpy');
    await rename.getByRole('button', { name: 'Save' }).click();
    await expect(rename.getByRole('alert')).toHaveText(
      'The name looks like a key or recovery words. It was not saved. Choose another name.',
    );
    await shot(page, 'passkey-wallets-rename-secret.png');
  });

  test('shows a new wallet whose name wallet-api did not store', async ({ page }) => {
    const ADDED_ID = '6c2d9f14-8a3b-4e7c-b5d0-3f1a2e9c8b47';
    const added = walletEntry(ADDED_ID, 'address', { watchOnly: true, readOnlyReason: 'WatchOnly' });
    let created = false;
    const dialog = await openWallets(page, (route) =>
      fulfillJson(route, created ? { items: [...WALLETS.items, added] } : WALLETS),
    );
    await page.route('**/v1/wallet/wallets/addresses', (route) => {
      created = true;
      return fulfillJson(route, added);
    });
    await page.route('**/v1/wallet/wallets/*/name', (route) =>
      fulfillJson(route, { statusCode: 403, code: 'WalletFeatureDisabled', message: 'Disabled' }, 403),
    );
    await expect(dialog.getByText('Watch-only · 0.5 BTC')).toBeVisible();
    await dialog.getByRole('button', { name: 'Add wallet' }).click();
    const add = page.getByRole('region', { name: ADD_WALLET_PAGE });

    await add.getByRole('button', { name: /^Addresses/ }).click();
    await add.getByLabel('Name').fill('Shop till');
    await add.getByLabel('Addresses, one per line').fill(SEND_DESTINATION);
    await add.getByRole('button', { name: 'Add wallet' }).click();
    const list = page.getByRole('region', { name: 'Wallets', exact: true });
    await expect(list.getByRole('alert')).toHaveText('Wallet names are not available yet.');
    await expect(list.getByRole('list', { name: 'Wallets' }).getByRole('button')).toHaveCount(4);
    await shot(page, 'passkey-wallets-name-not-saved.png');
  });

  test('shows the Add wallet screen, the field typed by hand and a text that cannot be added', async ({ page }) => {
    await stubCamera(page);
    const add = await openAdd(page);
    await expect(add.getByRole('heading', { name: 'By kind' })).toBeVisible();
    await shot(page, 'passkey-wallets-add.png');

    await add.getByRole('button', { name: 'Enter' }).click();
    const text = add.getByLabel('Words, key or address');
    const proceed = add.getByRole('button', { name: 'Continue' });
    const recognised = add.getByTestId('passkey-wallet-recognised');
    await expect(text).toHaveValue('');
    await expect(proceed).toBeDisabled();
    await expect(recognised).toHaveCount(0);
    await shot(page, 'passkey-wallets-add-enter-empty.png');

    // The kind is named while the text is typed, and only then the button leads on.
    await text.fill(SEND_DESTINATION);
    await expect(recognised).toContainText('Recognised · Watch-only');
    await expect(proceed).toBeEnabled();
    await shot(page, 'passkey-wallets-add-enter.png');

    await text.fill('not a wallet');
    await expect(recognised).toHaveCount(0);
    await expect(proceed).toBeDisabled();
    await text.blur();
    await expect(add.getByRole('alert')).toHaveText(
      'This is not an address, key, descriptor or recovery words that can be added. Choose the type instead.',
    );
    await expect(text).toHaveValue('not a wallet');
    await shot(page, 'passkey-wallets-add-unrecognised.png');
  });

  test('shows what was recognised before it is added: addresses, a private key and recovery words', async ({
    page,
  }) => {
    await stubCamera(page);
    const add = await openAdd(page);
    await enterText(add, SEND_DESTINATION);
    const recognised = add.getByTestId('passkey-wallet-recognised');
    await expect(recognised).toContainText('Recognised · Watch-only');
    await expect(add.getByRole('list', { name: 'Preview' })).toBeVisible();
    await shot(page, 'passkey-wallets-confirm-addresses.png');

    await add.getByRole('button', { name: 'Back' }).click();
    // A regtest private key (WIF) of this spec; the confirmation never shows it.
    await enterText(add, 'cVt4o7BGAig1UXywgGSmARhxMdzP5qvQsxKkSsc1XEkw3tDTQFpy');
    await expect(recognised).toContainText('Recognised · Can send');
    await add.getByLabel('Name').fill('Paper key');
    await shot(page, 'passkey-wallets-confirm-key.png');

    await add.getByRole('button', { name: 'Back' }).click();
    await enterText(
      add,
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
    );
    await expect(add.getByLabel('Passphrase (optional)')).toBeVisible();
    await shot(page, 'passkey-wallets-confirm-seed.png');
  });

  test('shows the script types of an extended public key while wallet-api checks them and when it lists them', async ({
    page,
  }) => {
    await stubCamera(page);
    const add = await openAdd(page);
    let answer: (route: Route) => Promise<void> = () => new Promise<void>(() => undefined);
    await page.route('**/v1/wallet/wallets/xpub/candidates', (route) => answer(route));
    await enterText(add, HARDWARE_TPUB);
    await expect(add.getByRole('status')).toHaveText('Checking which addresses of this key are in use…');
    await shot(page, 'passkey-wallets-checking.png');

    // Complete (wallet-api has read every script type): several are in use, so the user chooses.
    answer = (route) => fulfillJson(route, candidatesAnswer(true, 'unused'));
    await add.getByRole('button', { name: 'Back' }).click();
    await enterText(add, HARDWARE_TPUB);
    await expect(add.getByRole('list', { name: 'Address types' }).getByRole('button')).toHaveCount(4);
    for (const type of await add.getByRole('list', { name: 'Address types' }).getByRole('button').all()) {
      await expect(type).toBeEnabled();
    }
    await expect(add.getByRole('status')).toHaveCount(0);
    await shot(page, 'passkey-wallets-candidates.png');
  });

  // wallet-api's answer for HARDWARE_TPUB: two script types in use, one unused, and the last one `pkh` in `last`
  // (`syncing` only while `complete` is false, as wallet-api's contract says).
  function candidatesAnswer(complete: boolean, last: 'unused' | 'syncing') {
    return {
      complete,
      candidates: [
        {
          scriptType: 'wpkh',
          descriptor: `wpkh(${HARDWARE_TPUB}/0/*)`,
          state: 'used',
          txCount: 4,
          balance: { confirmed: 50000000, unconfirmed: 0, total: 50000000 },
        },
        {
          scriptType: 'tr',
          descriptor: `tr(${HARDWARE_TPUB}/0/*)`,
          state: 'used',
          txCount: 1,
          balance: { confirmed: 120000, unconfirmed: 0, total: 120000 },
        },
        {
          scriptType: 'sh-wpkh',
          descriptor: `sh(wpkh(${HARDWARE_TPUB}/0/*))`,
          state: 'unused',
          txCount: 0,
          balance: { confirmed: 0, unconfirmed: 0, total: 0 },
        },
        {
          scriptType: 'pkh',
          descriptor: `pkh(${HARDWARE_TPUB}/0/*)`,
          state: last,
          txCount: 0,
          balance: { confirmed: 0, unconfirmed: 0, total: 0 },
        },
      ],
    };
  }

  // While wallet-api still reads a script type (`complete: false`) the list says it updates by itself, asks again every
  // 5 seconds and keeps that script type out of reach; after the longest wait (12 more answers) it stops and says so.
  // The page clock runs the waits.
  test('shows the script types while wallet-api still checks one and after the sheet stopped asking', async ({
    page,
  }) => {
    await page.clock.install();
    await stubCamera(page);
    const add = await openAdd(page);
    let asked = 0;
    await page.route('**/v1/wallet/wallets/xpub/candidates', (route) => {
      asked += 1;
      return fulfillJson(route, candidatesAnswer(false, 'syncing'));
    });
    await enterText(add, HARDWARE_TPUB);
    const types = add.getByRole('list', { name: 'Address types' });
    await expect(types.getByRole('button')).toHaveCount(4);
    await expect(add.getByRole('status')).toHaveText(
      'Some address types are still being checked. This list updates by itself.',
    );
    await expect(types.getByRole('button', { name: /Legacy/ })).toBeDisabled();
    await expect(types.getByRole('button', { name: /Native SegWit/ })).toBeEnabled();
    await shot(page, 'passkey-wallets-candidates-checking.png');

    for (let poll = 1; poll <= 12; poll += 1) {
      await page.clock.fastForward(5_000);
      await expect.poll(() => asked).toBe(poll + 1);
    }
    await expect(add.getByRole('status')).toHaveText(
      'Checking this key takes longer than usual. Choose an address type that was checked, or go back and try again later.',
    );
    await expect(types.getByRole('button', { name: /Legacy/ })).toBeDisabled();
    await shot(page, 'passkey-wallets-candidates-stopped.png');
    await page.clock.fastForward(30_000);
    expect(asked).toBe(13);
  });

  test('shows the kinds of a new wallet and their forms', async ({ page }) => {
    await stubCamera(page);
    const add = await openAdd(page);
    await expect(add.getByRole('button', { name: /^Recovery words/ })).toBeVisible();
    await shot(page, 'passkey-wallets-kinds.png');

    await add.getByRole('button', { name: /^Addresses/ }).click();
    await add.getByLabel('Name').fill('Shop till');
    await add.getByLabel('Addresses, one per line').fill(SEND_DESTINATION);
    await expect(add.getByRole('button', { name: 'Add wallet' })).toBeEnabled();
    await shot(page, 'passkey-wallets-input-address.png');

    // The wallet package checks the key on the device; nothing is sent for a key it refuses.
    await add.getByRole('button', { name: 'Back' }).click();
    await add.getByRole('button', { name: /^Extended public key/ }).click();
    await add.getByLabel('Extended public key').fill('tpub-not-a-key');
    await add.getByRole('button', { name: 'Add wallet' }).click();
    await expect(add.getByRole('alert')).toHaveText('This is not an account extended public key.');
    await shot(page, 'passkey-wallets-input-error.png');

    await add.getByRole('button', { name: 'Back' }).click();
    await add.getByRole('button', { name: /^Descriptor/ }).click();
    await add.getByLabel('Descriptor').fill(`wpkh(${HARDWARE_TPUB}/0/*)`);
    await shot(page, 'passkey-wallets-input-descriptor.png');

    await add.getByRole('button', { name: 'Back' }).click();
    await add.getByRole('button', { name: /^Private key/ }).click();
    await add.getByLabel('Name').fill('Paper key');
    // Masked by style, not a password field a password manager would offer to save.
    await expect(add.getByLabel('Private key (WIF)')).toHaveAttribute('type', 'text');
    await shot(page, 'passkey-wallets-input-private-key.png');

    await add.getByRole('button', { name: 'Back' }).click();
    await add.getByRole('button', { name: /^Recovery words/ }).click();
    await add.getByLabel('Name').fill('Old wallet');
    await expect(add.getByLabel('Passphrase (optional)')).toBeVisible();
    await shot(page, 'passkey-wallets-input-seed.png');
  });

  test('shows the Add wallet screen when the camera is not allowed', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')) },
      });
    });
    const add = await openScan(page);
    await expect(add.getByText('Camera access is off')).toBeVisible();
    await expect(add.getByRole('button', { name: 'Allow camera' })).toBeVisible();
    await shot(page, 'passkey-wallets-add-denied.png');
  });

  test('shows the Add wallet screen when this device has no camera', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: () => Promise.reject(new DOMException('No camera', 'NotFoundError')) },
      });
    });
    const add = await openScan(page);
    await expect(add.getByRole('status')).toHaveText('No camera was found. Paste or enter the wallet instead.');
    await shot(page, 'passkey-wallets-add-no-camera.png');
  });

  test('shows the Add wallet screen when the browser cannot scan and the clipboard is empty', async ({ page }) => {
    await page.addInitScript(() => {
      Reflect.deleteProperty(Navigator.prototype, 'mediaDevices');
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { readText: () => Promise.resolve('   ') },
      });
    });
    const add = await openScan(page);
    await expect(add.getByRole('status')).toHaveText('QR scanning is not available in this browser.');
    await shot(page, 'passkey-wallets-add-unavailable.png');
    // The camera fills the page, as on the scan page of Send.
    await expect(add.locator('.passkey-camera-stage')).toHaveCSS('border-radius', '0px');
    // Paste stands on the choice, one step back.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await add.getByRole('button', { name: /^Paste/ }).click();
    await expect(add.getByTestId('passkey-add-wallet-error')).toContainText(
      'Copy an address, a key or recovery words first, or enter it by hand.',
    );
    await shot(page, 'passkey-wallets-add-paste-empty.png');
  });
});

// Spark (Lightning), the spark family on in the config fixture. The session is the handbook's (window.__dfxHandbookSpark, see passkey-spark.tsx): an object of the
// shape the package's hook takes, with a fixed session state, balance and receive answer. No device session runs, so
// these shots prove neither a signature nor an answer of wallet-api.
interface SparkFixture {
  status: 'starting' | 'running' | 'paused' | 'retrying' | 'stopped';
  stopReason?: string;
  // The balance wallet-api holds; null while its sync service has none yet.
  sats?: number | null;
  syncedAt?: string | null;
  // The value of the balance as wallet-api names it (`wallet.balanceFiat`); absent, it names none.
  fiat?: { chf: string | null; eur: string | null; usd: string | null; priceTime: string | null; stale: boolean };
  // The balance read fails.
  stateFails?: boolean;
  // How the read of the Spark address answers: with the address, never, or with a refusal that may be repeated.
  receive?: 'ready' | 'hold' | 'retryable';
  // How a send goes: it stays in preparation ('hold'), wallet-api refuses it ('retryable', 'final'), the invoice
  // already has a send on its way ('open'), or it is prepared and waits for the confirmation; after that it ends
  // with `outcome` (or stays at the signature without one).
  // `passkey`: "passkey before every payment" is on, so after the confirmation the passkey is asked; the prompt
  // stays open ('hold') or gives nothing ('declined').
  // 'swap-cap': the payment needs a leaf swap above the cap, which the device refuses before the user is asked.
  // 'lookup-expired': a send of a scan-to-pay lookup that wallet-api refuses with 410 SparkInvoiceExpired.
  // 'signed-before': the same payment intent again after the device signed a package of it (security review A1): the
  // package refuses it with spark-send-signed before anything is created.
  send?:
    | 'hold'
    | 'retryable'
    | 'final'
    | 'open'
    | 'swap-cap'
    | 'lookup-expired'
    | 'signed-before'
    | {
        // 'incomplete': the prepared send names no fee and no total. 'swap': it needs a leaf swap first.
        prepared: 'sats' | 'fiat' | 'renewed' | 'incomplete' | 'swap';
        outcome?: string;
        // wallet-api's code of a send that ended without a payment.
        errorCode?: string;
        passkey?: 'hold' | 'declined' | 'not-verified';
        // After the yes to a swap: it runs ('hold'), or the package after it is not the confirmed one ('changed').
        swap?: 'hold' | 'changed';
        // After the yes, the device's direct check of the scanned link gets no answer (owner decision D1).
        unreachable?: boolean;
        // The send of an invoice the device fetched itself from a third-party server (owner decision D2): no fiat
        // amount, no name, no lookup.
        address?: boolean;
        // After the signature the send waits until the case ends it (window.__dfxSparkSettle), then ends with
        // `outcome`, or throws `ends` (a code of the package or wallet-api).
        later?: boolean;
        ends?: string;
        // A decline of the confirm step is held: the package never closes the declined send while the case runs.
        holdDecline?: boolean;
        // After the yes wallet-api closes the send for a new confirmation (`transaction-confirmation-restart`); the
        // payment the view starts again stays in preparation.
        restartHold?: boolean;
        // The result names this fee as stored by wallet-api instead of the confirmed one.
        storedFee?: number;
      };
  // The device's own requests of a third-party Lightning address (owner decision D2, window.__dfxHandbookSparkLnurl):
  // the pay request answers and the invoice of the entered amount follows ('answers'), or the server cannot be asked
  // from the browser ('unreachable'), or the pay request does not answer while the case runs ('hold'), or the pay
  // request answers and the invoice does not ('invoice-hold'), or the pay request names exactly one amount and its
  // invoice does not answer ('single').
  lnurl?: 'answers' | 'unreachable' | 'hold' | 'invoice-hold' | 'single';
  // A followed send reads as not signed yet ('open'), also with the amount and fee wallet-api stored
  // ('open-figures'); absent, following it never ends.
  follow?: 'open' | 'open-figures';
  // The sends wallet-api lists as not final (GET /v1/wallet/spark/sends), as it answers them.
  openSends?: Record<string, unknown>[];
  // How a decline of a listed send answers: wallet-api closes it ('closes': the list is empty afterwards) or
  // refuses ('refused', 409 SparkRequestClosed).
  decline?: 'closes' | 'refused';
  // The Lightning payments wallet-api lists (GET /v1/wallet/spark/payments): three of them ('list'), a full page so
  // that older ones may follow, whose next page never answers ('more'), a read that never answers ('hold') or fails
  // ('fails'); absent, wallet-api lists none.
  payments?: 'list' | 'more' | 'hold' | 'fails';
}

// Every network offered (wallet-api's `networks`, DFXswiss/app#2322): the Spark cases show what they showed before the
// wallet followed that table.
const SPARK_FAMILIES = {
  families: { bitcoin: true, evm: false, spark: true },
  sparkNetwork: 'regtest',
  networks: walletNetworks(...WALLET_NETWORK_IDS),
};
const SPARK_SYNCED_AT = '2026-12-01T10:00:00.000Z';
const SPARK_RUNNING: SparkFixture = { status: 'running', sats: 21000, syncedAt: SPARK_SYNCED_AT };

// The gate's Bitcoin Onchain: the session runs on BitcoinRegtest, whose entry of `networks` offers it.
const GATE_BITCOIN: WalletNetworkFixtureId[] = ['Bitcoin', 'BitcoinRegtest'];

// wallet-api's config of a case whose `networks` offer exactly `on` (each of the eight named, every other one false),
// with the spark family and the destination check on. Spark and Lightning are each switched by their own network.
function sparkNetworks(...on: WalletNetworkFixtureId[]): WalletConfigFixture {
  return { ...SPARK_FAMILIES, features: { destinationCheck: true }, networks: walletNetworks(...on) };
}

async function installSpark(page: Page, fixture: SparkFixture): Promise<void> {
  await page.addInitScript((spark: SparkFixture) => {
    const invoice = `lnbcrt210u1p${'5qqqsyqcyq5rqwzqfqqqsyqcyq'.repeat(9)}`;
    const address = `sparkrt1pgss${'9qxpqysgqumsaedlu'.repeat(3)}xk7sz8`;
    const refusal = (retryable: boolean) =>
      Object.assign(new Error(retryable ? 'SparkTooManyOpenRequests' : 'AmountInvalid'), {
        statusCode: retryable ? 429 : 400,
        code: retryable ? 'SparkTooManyOpenRequests' : 'AmountInvalid',
        userMessage: retryable
          ? 'Too many receive requests are open. Please try again in a moment.'
          : 'This amount cannot be received.',
        retryable,
      });
    // A listed send was declined: wallet-api closed it, so it lists none any more.
    let declined = false;
    // The sends started so far (a payment started again after `restartHold` is the second).
    let sendCalls = 0;
    const session = {
      sessionState: { status: spark.status, attempt: 0, ...(spark.stopReason ? { error: spark.stopReason } : {}) },
      on: () => () => undefined,
      state: () =>
        spark.stateFails
          ? Promise.reject(Object.assign(new Error('unavailable'), { statusCode: 503, code: 'ServiceUnavailable' }))
          : Promise.resolve({
              session: null,
              wallet: {
                status: 'idle',
                errorCode: null,
                balanceSats: spark.sats ?? null,
                ...(spark.fiat ? { balanceFiat: spark.fiat } : {}),
                syncedAt: spark.syncedAt ?? null,
              },
            }),
      payments: (query: { offset?: number; limit?: number } = {}) => {
        if (spark.payments === undefined) return Promise.resolve({ payments: [] });
        if (spark.payments === 'hold') return new Promise(() => undefined);
        if (spark.payments === 'fails') {
          return Promise.reject(
            Object.assign(new Error('unavailable'), { statusCode: 503, code: 'ServiceUnavailable' }),
          );
        }
        // As wallet-api answers a payment: every field is always present.
        const received = {
          id: '0b7c2d1e-3a4f-4b5c-8d6e-7f8091a2b3c4',
          direction: 'in',
          kind: 'lightning',
          status: 'completed',
          amountSats: 21000,
          feeSats: 0,
          time: '2026-12-01T10:07:30.000Z',
          invoice,
          address: null,
          description: 'Coffee',
        };
        const sent = {
          ...received,
          id: '1c8d3e2f-4b5a-4c6d-9e7f-8091a2b3c4d5',
          direction: 'out',
          status: 'pending',
          amountSats: 1500,
          feeSats: 12,
          time: '2026-12-01T09:00:00.000Z',
          description: null,
        };
        const toSpark = {
          ...sent,
          id: '2d9e4f30-5c6b-4d7e-8f80-91a2b3c4d5e6',
          kind: 'spark',
          status: 'failed',
          amountSats: 700,
          feeSats: 3,
          time: '2026-11-30T08:00:00.000Z',
          invoice: null,
          address,
        };
        if (spark.payments === 'list')
          return Promise.resolve({ payments: query.offset ? [] : [received, sent, toSpark] });
        // 'more': the first page is full, so older payments may follow; the read of the next page never answers.
        if (query.offset) return new Promise(() => undefined);
        return Promise.resolve({
          payments: Array.from({ length: query.limit ?? 20 }, (_, index) => ({
            ...received,
            id: `3e0f5a41-6d7c-4e8f-9a91-${String(index).padStart(12, '0')}`,
            amountSats: 21000 + index,
            description: `Coffee ${index + 1}`,
          })),
        });
      },
      sends: () => Promise.resolve({ sends: declined ? [] : (spark.openSends ?? []) }),
      declineSend: (id: string) => {
        if (spark.decline === 'refused') {
          return Promise.reject(
            Object.assign(new Error('SparkRequestClosed'), { statusCode: 409, code: 'SparkRequestClosed' }),
          );
        }
        declined = true;
        return Promise.resolve({ id, status: 'refused' });
      },
      followSend: (id: string) =>
        spark.follow !== undefined
          ? Promise.resolve({
              send:
                spark.follow === 'open-figures'
                  ? { id, amountSat: 21000, feeSat: 12 }
                  : { id, amountSat: null, feeSat: null },
              outcome: 'open',
              final: false,
              mayPayAgain: false,
            })
          : new Promise(() => undefined),
      send: async (
        request: {
          destination?: string;
          lookupId?: string;
          lnurlInvoice?: { bolt11: string; amountSats: number; address?: string; host: string };
          amountSats?: number;
          amountFiat?: { amount: string; currency: string };
        },
        // The package hands every confirmation its approval (`WalletPaymentApproval`): whether the click asks the
        // passkey, and `approve()`, which the hook calls in the confirming click. No ceremony runs here.
        confirm: (prepared: unknown, approval: { passkeyRequired: boolean; approve: () => void }) => Promise<unknown>,
        options: { onProgress: (progress: unknown) => void },
      ) => {
        const mode = spark.send;
        const clientRequestId = '3f2b0c9e-6d55-4c57-9a55-0d1f6f1f2a01';
        const sendId = '8a1e4c0d-5b7f-4f43-b1de-6c2a9d7e0b22';
        if (mode === 'retryable' || mode === 'final') throw refusal(mode === 'retryable');
        if (mode === 'open') {
          throw Object.assign(new Error('open'), { code: 'spark-send-open', sendId });
        }
        if (mode === 'lookup-expired') {
          throw Object.assign(new Error('SparkInvoiceExpired'), {
            statusCode: 410,
            code: 'SparkInvoiceExpired',
            retryable: false,
          });
        }
        // A send of a lookup, or of an invoice the device fetched itself (owner decision D2): the device decoded the
        // invoice and shows what it checked (`lnurl`).
        const fetched = request.lnurlInvoice;
        const lnurl = fetched
          ? {
              lookupId: '',
              kind: 'lightningAddress',
              address: fetched.address,
              description: 'Tips for Alice',
              merchant: null,
              fiat: null,
              host: fetched.host,
              amountSats: fetched.amountSats,
              paymentHash: '8f'.repeat(32),
              expiresAt: '2026-12-01T10:10:00.000Z',
            }
          : request.lookupId === undefined
            ? null
            : {
                lookupId: request.lookupId,
                kind: 'openCryptoPay',
                description: 'Café Paradeplatz - CHF 15.00',
                merchant: { displayName: 'Café Paradeplatz' },
                fiat: { asset: 'CHF', amount: 15 },
                host: 'dev.api.dfx.swiss',
                amountSats: 21000,
                paymentHash: '8f'.repeat(32),
                expiresAt: '2026-12-01T10:10:00.000Z',
              };
        options.onProgress({ stage: 'preparing', clientRequestId, sendId });
        if (mode === undefined || mode === 'hold') return new Promise(() => undefined);
        if (mode === 'signed-before') {
          throw Object.assign(new Error('This device already signed this payment'), { code: 'spark-send-signed' });
        }
        if (mode === 'swap-cap') {
          throw Object.assign(new Error('swap too large'), {
            code: 'spark-swap-too-large',
            sendId,
            swapSats: 2097152,
            maxSwapSats: 1000000,
          });
        }
        sendCalls += 1;
        if (mode.restartHold && sendCalls > 1) return new Promise(() => undefined);
        const fiat = mode.prepared === 'fiat';
        const amountSat = fiat ? 14481 : (request.amountSats ?? fetched?.amountSats ?? 21000);
        const feeSat = mode.prepared === 'renewed' ? 15 : 12;
        const answer = await confirm(
          {
            id: sendId,
            clientRequestId,
            destination: { kind: 'bolt11', invoice: request.destination ?? fetched?.bolt11 ?? invoice },
            amountSat,
            ...(mode.prepared === 'incomplete' ? {} : { feeSat, totalSat: amountSat + feeSat }),
            swapSats: mode.prepared === 'swap' ? 32768 : null,
            amountFiat: fiat ? { amount: '10.50', currency: 'chf' } : null,
            rate: fiat ? { currency: 'chf', price: 72514.31, time: '2026-12-01T10:00:00.000Z' } : null,
            invoiceExpiresAt: '2026-12-01T11:00:00.000Z',
            expiresAt: '2026-12-01T10:05:00.000Z',
            renewals: mode.prepared === 'renewed' ? 1 : 0,
            lnurl,
          },
          { passkeyRequired: mode.passkey !== undefined, approve: () => undefined },
        );
        if (answer === false && mode.holdDecline) return new Promise(() => undefined);
        if (mode.restartHold) {
          throw Object.assign(new Error('confirmation required'), { code: 'transaction-confirmation-restart' });
        }
        if (mode.unreachable) {
          throw Object.assign(new Error('The device could not ask the server of the payment request itself'), {
            code: 'spark-lnurl-unreachable',
          });
        }
        if (mode.passkey) {
          options.onProgress({ stage: 'verifying', clientRequestId, sendId });
          if (mode.passkey === 'hold') return new Promise(() => undefined);
          // wallet-api could not verify the assertion (another key under this credential id): 400 ChallengeInvalid.
          if (mode.passkey === 'not-verified') {
            throw Object.assign(new Error('ChallengeInvalid'), { statusCode: 400, code: 'ChallengeInvalid' });
          }
          throw Object.assign(new Error('The passkey did not confirm'), { code: 'passkey-declined' });
        }
        if (mode.swap) {
          options.onProgress({ stage: 'swapping', clientRequestId, sendId });
          if (mode.swap === 'hold') return new Promise(() => undefined);
          throw Object.assign(new Error('changed'), { code: 'spark-swap-changed', sendId });
        }
        options.onProgress({ stage: 'signing', clientRequestId, sendId });
        if (mode.later) {
          await new Promise<void>((resolve) => {
            (window as unknown as { __dfxSparkSettle?: () => void }).__dfxSparkSettle = resolve;
          });
          if (mode.ends) throw Object.assign(new Error(mode.ends), { code: mode.ends });
        }
        const outcome = mode.outcome;
        if (outcome === undefined) return new Promise(() => undefined);
        const notPaid = outcome === 'failed' || outcome === 'refused' || outcome === 'expired';
        return {
          send: { id: sendId, amountSat, feeSat: mode.storedFee ?? feeSat, errorCode: mode.errorCode ?? null },
          outcome,
          final: notPaid || outcome === 'published',
          mayPayAgain: notPaid,
        };
      },
      // The Spark address; the glass design asks for no invoice. An address is not paid once and names no expiry.
      receive: (request: { method: string }) => {
        if (spark.receive === 'hold') return new Promise(() => undefined);
        if (spark.receive === 'retryable') return Promise.reject(refusal(true));
        return Promise.resolve({
          id: '5d0c7a52-7a0f-4a0e-9c53-2f1d8e3b6a11',
          method: request.method,
          amountSats: null,
          amountFiat: null,
          rate: null,
          description: null,
          status: 'ready',
          paymentRequest: address,
          errorCode: null,
          invoiceExpiresAt: null,
          paid: null,
          paidAt: null,
          paymentId: null,
          createdAt: '2026-12-01T10:00:00.000Z',
          updatedAt: '2026-12-01T10:00:01.000Z',
        });
      },
    };
    (window as unknown as { __dfxHandbookSpark?: unknown }).__dfxHandbookSpark = session;
    // The device's own requests of a third-party Lightning address (owner decision D2): scripted, no request leaves.
    if (spark.lnurl) {
      const payRequest = {
        kind: 'lightningAddress',
        address: 'alice@pay.example.com',
        link: 'https://pay.example.com/.well-known/lnurlp/alice',
        host: 'pay.example.com',
        metadata: '[["text/plain","Tips for Alice"]]',
        description: 'Tips for Alice',
        minSats: spark.lnurl === 'single' ? 21000 : 1,
        maxSats: spark.lnurl === 'single' ? 21000 : 100000,
        callback: 'https://pay.example.com/lnurlp/cb/alice',
      };
      (window as unknown as { __dfxHandbookSparkLnurl?: unknown }).__dfxHandbookSparkLnurl = {
        payRequest: () =>
          spark.lnurl === 'hold'
            ? new Promise(() => undefined)
            : spark.lnurl === 'unreachable'
              ? Promise.reject(
                  Object.assign(new Error('The device could not ask the server of the payment request itself'), {
                    code: 'spark-lnurl-unreachable',
                  }),
                )
              : Promise.resolve(payRequest),
        invoice: (asked: typeof payRequest, amountSats: number) =>
          spark.lnurl === 'invoice-hold' || spark.lnurl === 'single'
            ? new Promise(() => undefined)
            : Promise.resolve({
                kind: asked.kind,
                address: asked.address,
                link: asked.link,
                host: asked.host,
                metadata: asked.metadata,
                bolt11: invoice,
                amountSats,
              }),
      };
    }
  }, fixture);
}

// `bitcoin` false: wallet-api offers no Bitcoin Onchain, so the home has no Bitcoin history to wait for.
// The Lightning balance is part of the asset BTC of the asset list and shows nowhere else on the home, also without that
// list (`registryOff`); this returns the place of the Lightning notice.
async function openSparkWallet(
  page: Page,
  fixture: SparkFixture,
  options: DeskRouteOptions = {},
  bitcoin = true,
): Promise<Locator> {
  await installSpark(page, fixture);
  // With the spark family on, the wallet stores its Spark address with the proof of its identity when it opens; the
  // fixture answers that challenge. The shot waits until the address was stored, so no toast of a late answer of it
  // can fall into the picture.
  let sparkAddressStored = 0;
  page.on('requestfinished', (request) => {
    if (request.method() !== 'PUT' || !new URL(request.url()).pathname.endsWith('/wallet/addresses')) return;
    if ((request.postData() ?? '').includes('"spark"')) sparkAddressStored += 1;
  });
  await (bitcoin ? openLoadedWallet : openWallet)(page, { config: SPARK_FAMILIES, sparkAccount: true, ...options });
  const listed = options.portfolio !== 'registryOff';
  if (listed) await expect(region(page, 'Your assets')).toBeVisible();
  else await expect(page.getByTestId('passkey-portfolio-chart')).toBeVisible();
  await expect(page.getByTestId('passkey-spark-balance')).toHaveCount(0);
  // Once by the sign-in of the package, once by the desk's own address sync.
  await expect.poll(() => sparkAddressStored, { timeout: 30000 }).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole('status').filter({ hasText: 'wallet account' })).toHaveCount(0);
  return page.getByTestId('passkey-spark-notice');
}

// Receive, then the network Spark, which shows the Spark address of wallet-api's answer.
async function openSparkReceive(page: Page, fixture: SparkFixture): Promise<Locator> {
  await openSparkWallet(page, fixture);
  await chooseDeskAction(page, 'Receive');
  const receive = region(page, 'Receive');
  await receive.getByRole('button', { name: 'Spark', exact: true }).click();
  await expect(receive.getByTestId('passkey-network-spark')).toBeVisible();
  return receive;
}

test.describe('Passkey Spark states', () => {
  // A home without the asset list (wallet-api has its registry off) has no balance per asset: the account's Bitcoin and
  // its Lightning balance would be two balances of one asset, so neither shows. The total stays wallet-api's.
  test('shows no balance of the Bitcoin account and none of Lightning without the asset list', async ({ page }) => {
    const notice = await openSparkWallet(page, SPARK_RUNNING, { portfolio: 'registryOff' });
    await expandWallet(page);
    await expect(page.getByTestId('passkey-assets-error')).toHaveText('Assets not available');
    await expect(page.locator('#passkey-wallet-details')).not.toContainText('BTC');
    // The portfolio's total, not the account's value (120.00) of the fixture.
    await expect(page.getByRole('button', { name: /^Total balance/ })).toContainText(/126\s*\.00\s*CHF/);
    await expect(page.getByText('21000 sats')).toHaveCount(0);
    await expect(notice).toHaveCount(0);
    await shot(page, 'passkey-spark-home-no-list.png');
  });

  test('counts the Lightning wallet in the one row of Bitcoin, without a balance of its own', async ({ page }) => {
    const notice = await openSparkWallet(page, SPARK_RUNNING, { portfolio: 'lightning' });
    // wallet-api's holding, which is not the sum of its parts in the fixture (150 000 and 21 000 sats), its total, and no
    // word about a session that runs.
    await expect(page.getByTestId('passkey-asset-row')).toHaveCount(1);
    await expect(page.getByTestId('passkey-asset-value')).toContainText('0.001715 BTC');
    await expect(notice).toHaveCount(0);
    await shot(page, 'passkey-spark-home-portfolio.png');
  });

  // The sessions that need no word on the home: its screen is the one of a running session.
  for (const [name, fixture] of [
    ['connecting', { status: 'starting' }],
    ['paused', { ...SPARK_RUNNING, status: 'paused' }],
  ] as [string, SparkFixture][]) {
    test(`says nothing of the Lightning session state ${name} on the home`, async ({ page }) => {
      await expect(await openSparkWallet(page, fixture, { portfolio: 'lightning' })).toHaveCount(0);
    });
  }

  const noticeStates: [string, SparkFixture, string][] = [
    ['retrying', { ...SPARK_RUNNING, status: 'retrying' }, 'Lightning is not reachable right now. Trying again…'],
    [
      'stopped-in-use',
      { ...SPARK_RUNNING, status: 'stopped', stopReason: 'identity-in-use' },
      'Lightning of this wallet is open in another account. Close it there first.',
    ],
    ['stopped-off', { status: 'stopped', stopReason: 'family-disabled' }, 'Lightning is switched off.'],
    [
      'stopped-locked',
      { ...SPARK_RUNNING, status: 'stopped', stopReason: 'locked' },
      'The wallet is locked. Open it again to use Lightning.',
    ],
    [
      'stopped-unauthorized',
      { ...SPARK_RUNNING, status: 'stopped', stopReason: 'unauthorized' },
      'Your wallet session has ended. Open the wallet again to use Lightning.',
    ],
    [
      'unavailable',
      { status: 'stopped', stopReason: 'address-missing' },
      'Lightning could not be started for this wallet.',
    ],
  ];
  for (const [name, fixture, sentence] of noticeStates) {
    test(`shows the Lightning session state ${name} on the home without a balance`, async ({ page }) => {
      const notice = await openSparkWallet(page, fixture, { portfolio: 'lightning' });
      await expect(notice.getByRole('status')).toHaveText(sentence);
      await expect(notice).not.toContainText('sats');
      await shot(page, `passkey-spark-notice-${name}.png`);
    });
  }

  // Receive on Spark while the session does not run: why, beside the last Lightning balance with wallet-api's value.
  const SPARK_FIAT = { chf: '15.23', eur: '16.31', usd: '19.08', priceTime: '2026-12-01T09:59:30.000Z', stale: false };
  const receiveStates: [string, SparkFixture, string, string | undefined][] = [
    ['connecting', { status: 'starting' }, 'Connecting to Lightning…', undefined],
    [
      'paused',
      { ...SPARK_RUNNING, status: 'paused', fiat: SPARK_FIAT },
      'Lightning is paused while this page is in the background or offline.',
      'CHF 15.23',
    ],
    [
      'paused-stale',
      { ...SPARK_RUNNING, status: 'paused', fiat: { ...SPARK_FIAT, usd: null, stale: true } },
      'Lightning is paused while this page is in the background or offline.',
      'CHF 15.23',
    ],
  ];
  for (const [name, fixture, sentence, fiat] of receiveStates) {
    test(`shows the Lightning session state ${name} on Receive`, async ({ page }) => {
      const balance = (await openSparkReceive(page, fixture)).getByTestId('passkey-spark-balance');
      await expect(balance.getByRole('status')).toHaveText(sentence);
      await expect(balance.getByTestId('passkey-spark-sats')).toHaveCount(fiat ? 1 : 0);
      if (fiat) await expect(balance.getByTestId('passkey-spark-fiat')).toHaveText(fiat);
      await expect(balance.getByTestId('passkey-spark-fiat-stale')).toHaveCount(name === 'paused-stale' ? 1 : 0);
      await shot(page, `passkey-spark-receive-${name}.png`);
    });
  }

  // The Lightning payments of the History view (passkey-spark-history.tsx): the list wallet-api answers, as it is.
  async function openSparkHistory(page: Page, fixture: SparkFixture): Promise<Locator> {
    await openSparkWallet(page, fixture);
    const history = page.getByTestId('passkey-spark-history');
    await history.scrollIntoViewIfNeeded();
    await expect(history.getByRole('heading', { name: 'Lightning payments', exact: true })).toBeVisible();
    return history;
  }

  test('says that the Lightning payments are loading', async ({ page }) => {
    const history = await openSparkHistory(page, { status: 'running', payments: 'hold' });
    await expect(history.getByTestId('passkey-spark-history-loading')).toHaveText('Loading the Lightning payments…');
    await shot(page, 'passkey-spark-history-loading.png');
  });

  test('says that there are no Lightning payments yet', async ({ page }) => {
    const history = await openSparkHistory(page, SPARK_RUNNING);
    await expect(history.getByTestId('passkey-spark-history-empty')).toHaveText('No Lightning payments yet.');
    await shot(page, 'passkey-spark-history-empty.png');
  });

  test('says that the Lightning payments could not be updated', async ({ page }) => {
    const history = await openSparkHistory(page, { ...SPARK_RUNNING, payments: 'fails' });
    await expect(history.getByRole('alert')).toContainText('The Lightning payments could not be updated.');
    await expect(history.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
    await shot(page, 'passkey-spark-history-failed.png');
  });

  test('lists the received and sent Lightning payments and opens their detail view', async ({ page }) => {
    const history = await openSparkHistory(page, { ...SPARK_RUNNING, payments: 'list' });
    const rows = history.getByTestId('passkey-spark-payment');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('Received');
    await expect(rows.nth(0)).toContainText('Coffee');
    await expect(rows.nth(0)).toContainText('21000 sats');
    await expect(rows.nth(1)).toContainText('Pending');
    await expect(rows.nth(2)).toContainText('Failed');
    await expect(history.getByTestId('passkey-spark-history-more')).toHaveCount(0);
    await shot(page, 'passkey-spark-history-list.png');

    await rows.nth(0).click();
    const detail = page.getByTestId('passkey-spark-payment-detail');
    await expect(detail).toContainText('Completed');
    await expect(detail.getByRole('button', { name: 'Copy invoice', exact: true })).toBeVisible();
    await shot(page, 'passkey-spark-history-detail-received.png');
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
    await expect(detail).toHaveCount(0);

    await rows.nth(2).click();
    await expect(detail).toContainText('Spark address');
    await expect(detail.getByRole('button', { name: 'Copy address', exact: true })).toBeVisible();
    await shot(page, 'passkey-spark-history-detail-sent-spark.png');
  });

  test('offers older Lightning payments and says that they are loading', async ({ page }) => {
    const history = await openSparkHistory(page, { ...SPARK_RUNNING, payments: 'more' });
    await expect(history.getByTestId('passkey-spark-payment')).toHaveCount(20);
    const more = history.getByTestId('passkey-spark-history-more');
    await more.scrollIntoViewIfNeeded();
    await expect(more).toHaveText('Show more');
    // The card of the payments ends round, the button stands below it.
    await expect(more).toHaveCSS('margin-top', '12px');
    await expect(history.getByTestId('passkey-spark-payment').last()).toHaveCSS('border-bottom-left-radius', '26px');
    await shot(page, 'passkey-spark-history-more.png');

    await more.click();
    await expect(more).toHaveText('Loading…');
    await expect(more).toBeDisabled();
    await shot(page, 'passkey-spark-history-more-loading.png');
  });

  test('says that the Spark address is being loaded', async ({ page }) => {
    await openSparkReceive(page, { ...SPARK_RUNNING, receive: 'hold' });
    await expect(page.getByTestId('passkey-spark-receive-pending')).toHaveText('Loading the Spark address…');
    await shot(page, 'passkey-spark-receive-address-pending.png');
  });

  test("shows the Spark address of wallet-api's answer", async ({ page }) => {
    const receive = await openSparkReceive(page, { ...SPARK_RUNNING, receive: 'ready' });
    const address = receive.getByTestId('passkey-receive-address');
    await expect(address).toHaveAttribute('aria-label', /^sparkrt1/);
    await expect(address).toHaveAttribute('aria-expanded', 'false');
    await expect(receive.getByRole('button', { name: 'Create invoice', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-spark-receive-address-ready.png');
  });

  test('shows a Spark address that could not be loaded', async ({ page }) => {
    await openSparkReceive(page, { ...SPARK_RUNNING, receive: 'retryable' });
    await expect(page.getByTestId('passkey-spark-receive-failed')).toContainText(
      'The Spark address could not be loaded',
    );
    await shot(page, 'passkey-spark-receive-address-failed.png');
  });

  test('offers no receive while the Lightning session does not run', async ({ page }) => {
    const receive = await openSparkReceive(page, {
      ...SPARK_RUNNING,
      status: 'stopped',
      stopReason: 'identity-in-use',
    });
    await expect(receive.getByTestId('passkey-spark-receive').getByRole('status')).toHaveText(
      'Lightning of this wallet is open in another account. Close it there first.',
    );
    await expect(receive.getByRole('button', { name: 'Create invoice', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-spark-receive-not-running.png');
  });

  // wallet-api's networks Spark and Lightning each switch their own way of receiving (sparkReceiveMethods): the family
  // of the receive panel is named by the offered network, and a single way opens at once, without its choice. Where
  // wallet-api offers one network alone, Receive is that network's page without a choice. Desktop.
  test('names the family Spark where only Spark is offered and shows its Spark address at once', async ({ page }) => {
    await openSparkWallet(
      page,
      { ...SPARK_RUNNING, receive: 'ready' },
      { config: sparkNetworks(...GATE_BITCOIN, 'Spark') },
    );
    await page.setViewportSize(DESKTOP);
    await navigateInApp(page, '/wallet/receive');
    const receive = region(page, 'Receive');
    await expect(receive.getByRole('button', { name: 'Spark', exact: true })).toBeVisible();
    await expect(receive.getByRole('button', { name: 'Lightning', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-receive-family-spark-desktop.png');
    await receive.getByRole('button', { name: 'Spark', exact: true }).click();
    await expect(receive.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', /^sparkrt1/);
    await expect(page.getByRole('button', { name: 'Lightning invoice', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-spark-receive-spark-only-desktop.png');
  });

  // The wallet makes no Lightning invoice of its own: Lightning is the wallet's Lightning address (wallet-api's feature
  // lightningAddress, off in this config: DESK_FEATURES names only portfolioHistory), so the page says that Lightning is
  // not available, also where Lightning is the only network offered besides Bitcoin. Without Expert mode (off in these
  // specs, visual/fixtures.ts) Receive names Lightning only for a wallet with a Lightning address, or where a link does.
  test('makes no invoice where only Lightning is offered besides Bitcoin', async ({ page }) => {
    await openSparkWallet(page, SPARK_RUNNING, { config: sparkNetworks(...GATE_BITCOIN, 'Lightning') });
    await page.setViewportSize(DESKTOP);
    await navigateInApp(page, '/wallet/receive');
    const receive = region(page, 'Receive');
    await expect(receive.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', /^bcrt1/);
    await expect(receive.getByRole('button', { name: 'Lightning', exact: true })).toHaveCount(0);

    await navigateInApp(page, '/wallet/receive?network=lightning');
    await expect(receive.getByRole('button', { name: 'Lightning', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(receive.getByTestId('passkey-receive-address')).toHaveCount(0);
    await expect(receive.getByTestId('passkey-deposit-unavailable')).toHaveText(
      /Lightning is not available for this wallet right now\./,
    );
    await expect(receive.getByRole('button', { name: 'Create invoice', exact: true })).toHaveCount(0);
    await expect(receive.getByTestId('passkey-spark-receive')).toHaveCount(0);
    await shot(page, 'passkey-receive-lightning-unavailable-desktop.png');
  });

  // Where wallet-api offers one network alone, Receive is that network's page without a choice.
  test('says that Lightning is not available where it is offered alone', async ({ page }) => {
    await openSparkWallet(page, SPARK_RUNNING, { config: sparkNetworks('Lightning') }, false);
    await page.setViewportSize(DESKTOP);
    await chooseDeskAction(page, 'Receive');
    await expect(page.getByRole('group', { name: 'Network' })).toHaveCount(0);
    const receive = region(page, 'Receive');
    await expect(receive.getByTestId('passkey-deposit-unavailable')).toHaveText(
      /Lightning is not available for this wallet right now\./,
    );
    await expect(receive.getByRole('button', { name: 'Create invoice', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-network-lightning-unavailable-desktop.png');
  });

  test('shows the Spark page with its Spark address at once where Spark is offered alone', async ({ page }) => {
    await openSparkWallet(page, { ...SPARK_RUNNING, receive: 'ready' }, { config: sparkNetworks('Spark') }, false);
    await page.setViewportSize(DESKTOP);
    await chooseDeskAction(page, 'Receive');
    await expect(page.getByRole('group', { name: 'Network' })).toHaveCount(0);
    const spark = page.getByTestId('passkey-network-spark');
    await expect(spark.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', /^sparkrt1/);
    await expect(spark.getByRole('button', { name: 'Create invoice', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-network-spark-address-desktop.png');
  });
});

// The send page with wallet-api's destination check (config feature destinationCheck on in the fixture): the typed
// text goes to POST /v1/wallet/destination, whose answer is a fixture. The Lightning payments run in the handbook's
// Spark session above. These shots prove neither an answer of wallet-api nor a payment.
const CHECK_ON = {
  families: { bitcoin: true, evm: false, spark: false },
  features: { destinationCheck: true },
  networks: walletNetworks(...WALLET_NETWORK_IDS),
};
const SPARK_CHECK_ON = { ...SPARK_FAMILIES, features: { destinationCheck: true } };
// Checksum-valid invoices and a Spark address of regtest: the device reads the scanned text itself and pays only
// what it read (passkey-scanned-destination.ts), so the text and the fixture answer must name the same destination.
const LN_INVOICE =
  'lnbcrt210u1pvjluezpp5378clru0378clru0378clru0378clru0378clru0378clru0378sdq2gdhkven9v5xqrqpuqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq4r3u7v';
const LN_INVOICE_OPEN =
  'lnbcrt1pvjluezpp5378clru0378clru0378clru0378clru0378clru0378clru0378sdq2gdhkven9v5xqrqpuqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqmexmcr';
const LN_FIXED = {
  kind: 'bolt11',
  family: 'spark',
  normalized: LN_INVOICE,
  amountSats: 21000,
  amountSource: 'invoice',
  expiresAt: '2026-12-01T11:00:00.000Z',
};
const LN_OPEN = {
  kind: 'bolt11',
  family: 'spark',
  normalized: LN_INVOICE_OPEN,
  expiresAt: '2026-12-01T11:00:00.000Z',
};
const LN_ADDRESS = {
  kind: 'sparkAddress',
  family: 'spark',
  normalized: 'sparkrt1pgss9x56n2df4x56n2df4x56n2df4x56n2df4x56n2df4x56n2df4x56ft8ssd',
};

// What was scanned for a destination answer of the fixtures: the text the device reads (a payment link's page link, a
// Lightning address); for every other answer the destination itself.
function scannedTextOf(destination: Record<string, unknown>): string {
  if (destination.normalized === SCAN_PAY_LINK.normalized) return SCAN_LINK;
  if (typeof destination.address === 'string') return destination.address;
  return String(destination.normalized);
}

// The text in the address field of the send form: the page asks wallet-api what it is.
async function enterDestination(page: Page, text: string): Promise<void> {
  await enterSendAddress(await openSendForm(page), text);
}

// The wallet with Lightning, and a text wallet-api answers as `destination`: the Lightning payment view.
async function openLightning(
  page: Page,
  fixture: SparkFixture,
  destination: Record<string, unknown>,
  options: DeskRouteOptions = {},
  // The text entered; by default what was scanned for the destination. The device reads it and pays only what it
  // names (passkey-scanned-destination.ts).
  text = scannedTextOf(destination),
): Promise<Locator> {
  await openSparkWallet(page, fixture, { config: SPARK_CHECK_ON, destination, ...options });
  await enterDestination(page, text);
  const view = page.getByTestId('passkey-send-lightning');
  await expect(view).toBeVisible();
  return view;
}

// The invoice with its own amount: once the destination check has answered, the view hands the send to the Spark session
// by itself, without Continue.
async function startLightning(page: Page, fixture: SparkFixture): Promise<Locator> {
  const view = await openLightning(page, fixture, LN_FIXED);
  await expectBarTop(page);
  return view;
}

test.describe('Passkey send destination states', () => {
  test('says that the destination is being checked', async ({ page }) => {
    // A camera that runs, so the page behind the check is always the camera stage and never depends on whether the
    // runner has a camera (the shot raced with the camera start before).
    await openCameraFixture(page);
    await openLoadedWallet(page, { config: CHECK_ON, destination: 'hold' });
    await enterDestination(page, SEND_DESTINATION);
    await expect(page.getByTestId('passkey-send-checking')).toHaveText('Checking the destination…');
    await shot(page, 'passkey-send-destination-checking.png');
  });

  test("shows wallet-api's sentence for a destination it refuses", async ({ page }) => {
    await openLoadedWallet(page, {
      config: CHECK_ON,
      destination: {
        statusCode: 400,
        code: 'DestinationUnrecognized',
        message: 'DestinationUnrecognized',
        userMessage: 'This is neither a Bitcoin address nor a Lightning invoice.',
        retryable: false,
      },
    });
    await enterDestination(page, 'hello');
    await expect(page.locator('#passkey-send-address-note')).toContainText(
      'This is neither a Bitcoin address nor a Lightning invoice.',
    );
    await shot(page, 'passkey-send-destination-refused.png');
  });

  // The device reads the scanned text itself (passkey-scanned-destination.ts): an answer that names another address
  // than the code is refused and nothing is offered (security review, finding #1).
  test('refuses an answer that names another destination than the code', async ({ page }) => {
    await openLoadedWallet(page, {
      config: CHECK_ON,
      destination: {
        kind: 'bitcoinAddress',
        family: 'bitcoin',
        normalized: 'bcrt1qd7spv5q28348xl4myc8zmh983w5jx32cs707jh',
        blockchain: 'BitcoinRegtest',
      },
    });
    await enterDestination(page, 'bcrt1q6rz28mcfaxtmd6v789l9rrlrusdprr9pz3cppk');
    await expect(page.locator('#passkey-send-address-note')).toContainText(
      'The server named another destination than the code you scanned. Nothing was paid.',
    );
    await shot(page, 'passkey-send-destination-not-scanned.png');
  });

  test('shows a Lightning destination as unsupported in a wallet without Lightning', async ({ page }) => {
    await openLoadedWallet(page, { config: CHECK_ON, destination: LN_FIXED });
    await enterDestination(page, LN_INVOICE);
    await expect(page.locator('#passkey-send-address-note')).toContainText(
      'This destination cannot be paid from this wallet.',
    );
    await shot(page, 'passkey-send-destination-unsupported.png');
  });

  // A destination pays only on its own network (sparkNetworkFor): wallet-api's check names an invoice, which needs
  // Lightning, while it offers Spark alone. Desktop.
  test('says that Lightning is not available for an invoice where only Spark is offered, with Back', async ({
    page,
  }) => {
    await openSparkWallet(page, SPARK_RUNNING, {
      config: sparkNetworks(...GATE_BITCOIN, 'Spark'),
      destination: LN_FIXED,
    });
    await page.setViewportSize(DESKTOP);
    await enterDestination(page, LN_INVOICE);
    const refused = page.getByTestId('passkey-spark-destination-unavailable');
    await expect(refused.getByRole('status')).toHaveText('Lightning is not available for this wallet right now.');
    await expect(refused.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
    // It has the column of the other steps of Send (376px on this window), without a second gutter.
    const backBox = await refused.getByRole('button', { name: 'Back', exact: true }).boundingBox();
    expect(backBox && [Math.round(backBox.x), Math.round(backBox.width)]).toEqual([376, 528]);
    // The refusal is the Lightning stage of the send page (passkey-transfer.tsx, passkey-send-lightning), so that frame is
    // there; inside it nothing of a Lightning payment opens: no amount entry, no confirmation, no merchant offer.
    const stage = page.getByTestId('passkey-send-lightning');
    await expect(stage).toContainText('Lightning is not available for this wallet right now.');
    await expect(stage.getByTestId(/^passkey-spark-(send|merchant)-(entry|confirm)$/)).toHaveCount(0);
    await expect(stage.getByTestId('passkey-spark-send-off')).toHaveCount(0);
    await shot(page, 'passkey-spark-destination-unavailable-desktop.png');
  });

  test('prefills the amount wallet-api read from the code', async ({ page }) => {
    await openLoadedWallet(page, {
      config: CHECK_ON,
      destination: {
        kind: 'bitcoinAddress',
        family: 'bitcoin',
        normalized: SEND_DESTINATION,
        blockchain: 'BitcoinRegtest',
        amountSats: 10000,
      },
    });
    await enterDestination(page, `bitcoin:${SEND_DESTINATION}?amount=0.0001`);
    const amount = page.getByTestId('passkey-send-amount');
    // The amount opens in BTC (walletBtcAmount, on in test.json): the 10000 sats of the code are 0.0001 BTC.
    await expect(amount.getByLabel('Amount (BTC)')).toHaveValue('0.0001');
    await expect(page.getByText('The amount comes from the scanned or pasted code.', { exact: true })).toBeVisible();
    await shot(page, 'passkey-send-amount-from-code.png');
  });

  test('names no family on the camera page while both can be paid', async ({ page }) => {
    await openCameraFixture(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { readText: () => Promise.resolve('   ') },
      });
    });
    await openSparkWallet(page, SPARK_RUNNING, { config: SPARK_CHECK_ON });
    await chooseDeskAction(page, 'Send');
    await expect(region(page, 'Scan').getByText('Point the camera at a QR code', { exact: true })).toBeVisible();
    await shot(page, 'passkey-send-camera-any.png');
    const form = await openSendForm(page);
    await expect(form.getByRole('textbox', { name: 'Address or invoice' })).toBeVisible();
    await shot(page, 'passkey-send-manual-any.png');
    await form.getByRole('button', { name: 'Paste', exact: true }).click();
    await expect(form.locator('#passkey-send-address-note')).toHaveText('Clipboard is empty');
    await shot(page, 'passkey-send-paste-empty-any.png');
  });

  test('takes a plain Bitcoin address over while Lightning can be paid as well', async ({ page }) => {
    await openSparkWallet(page, SPARK_RUNNING, {
      config: SPARK_CHECK_ON,
      destination: {
        kind: 'bitcoinAddress',
        family: 'bitcoin',
        normalized: SEND_DESTINATION,
        blockchain: 'BitcoinRegtest',
      },
    });
    await enterDestination(page, SEND_DESTINATION);
    // The amount opens in BTC (walletBtcAmount, on in test.json).
    await expect(page.getByTestId('passkey-send-amount').getByLabel('Amount (BTC)')).toBeVisible();
    await expect(page.getByTestId('passkey-send-recipient')).toHaveAttribute('aria-label', SEND_DESTINATION);
    await shot(page, 'passkey-send-on-chain.png');
  });

  // G1 (owner decision of 2026-12-17): a BIP-21 code whose Lightning part the wallet does not pay is paid to its
  // Bitcoin address only with this labelled on-chain confirmation, never silently; wallet-api names the reason.
  test('labels the fallback to the Bitcoin address of a code with its reason, on the amount and on the review', async ({
    page,
  }) => {
    const code = `bitcoin:${SEND_DESTINATION}?lightning=lnbc1expired`;
    await openSparkWallet(page, SPARK_RUNNING, {
      config: SPARK_CHECK_ON,
      prepare: true,
      destination: {
        kind: 'bitcoinAddress',
        family: 'bitcoin',
        normalized: SEND_DESTINATION,
        blockchain: 'BitcoinRegtest',
        fallback: { from: 'lightning', reason: 'expired' },
      },
    });
    await enterDestination(page, code);
    const amount = page.getByTestId('passkey-send-form');
    await expect(amount.getByLabel('Amount (BTC)')).toBeVisible();
    const note = page.getByTestId('passkey-send-fallback');
    await expect(note).toHaveAttribute('data-reason', 'expired');
    await expect(note).toHaveText(
      'On-chain, not Lightning The Lightning invoice of this code has expired. ' +
        'This payment goes to the Bitcoin address of the code, on-chain. Check the on-chain network fee before you confirm.',
    );
    await expect(page.getByTestId('passkey-send-on-chain')).toHaveCount(0);
    await shot(page, 'passkey-send-fallback-amount.png');

    await amount.getByLabel('Amount (BTC)').fill(SEND_AMOUNT_BTC);
    await amount.getByRole('button', { name: TO_REVIEW }).click();
    const review = page.getByTestId('passkey-send-review');
    await expect(review).toBeVisible();
    await expect(page.getByTestId('passkey-send-review-fallback')).toHaveText(
      'On-chain, not Lightning The Lightning invoice of this code has expired.',
    );
    await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
    await expect(page.getByTestId('passkey-send-review-fallback')).toHaveCSS('border-radius', '26px');
    await shot(page, 'passkey-send-fallback-review.png');
  });
});

// A payment wallet-api lists as unfinished (GET /v1/wallet/spark/sends), prepared and not confirmed.
const openSend = (patch: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: '8a1e4c0d-5b7f-4f43-b1de-6c2a9d7e0b22',
  destination: LN_INVOICE,
  kind: 'bolt11',
  invoiceExpiresAt: '2026-12-01T11:00:00.000Z',
  amountSats: 21000,
  amountFiat: null,
  rate: null,
  clientRequestId: '3f2b0c9e-6d55-4c57-9a55-0d1f6f1f2a01',
  status: 'prepared',
  package: null,
  amountSat: 21000,
  feeSat: 12,
  target: null,
  paymentId: null,
  errorCode: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  preparedAt: '2026-12-01T10:00:02.000Z',
  signedAt: null,
  publishedAt: null,
  expiresAt: '2026-12-01T10:05:00.000Z',
  updatedAt: '2026-12-01T10:00:02.000Z',
  ...patch,
});

test.describe('Passkey Lightning payment states', () => {
  // The payment of a scan starts by itself once. When it is gone while the page stays open, a new one waits for Continue:
  // here wallet-api switches Lightning off, which ends the payment, and on again; the refresh on focus of the live updates
  // (switch walletLiveUpdates, passkey-live.ts) reads the config each time. Without Expert mode's pages, which a
  // build has with the switch walletExpertMode where wallet-api offers a network of Testnet, on a Mainnet that keeps two or
  // more networks, and opened without a network in the link: with those pages, on
  // Testnet, on a Mainnet with fewer than two networks and no EVM address (networkPages in passkey-desk.tsx), or opened by
  // a link that names a network (`?network=`, linkedNetwork there) the scan page starts anew as well whenever the offered
  // networks change, and the code is gone.
  test('waits for Continue after Lightning was switched off and on again during a payment with a fixed amount', async ({
    page,
  }) => {
    // The camera reads the invoice: here the scan page keeps its payment view while the offered networks change. The page
    // with the address field always starts anew then (networkPage in passkey-desk.tsx), so nothing of the code would be
    // left there.
    await openCameraFixture(page);
    await page.addInitScript((invoice) => {
      type Detector = { prototype: { detect: () => Promise<{ rawValue: string }[]> } };
      (window as unknown as { BarcodeDetector: Detector }).BarcodeDetector.prototype.detect = () =>
        Promise.resolve([{ rawValue: invoice }]);
    }, LN_INVOICE);
    await openSparkWallet(page, SPARK_RUNNING, { config: SPARK_CHECK_ON, destination: LN_FIXED });
    await chooseDeskAction(page, 'Send');
    const view = page.getByTestId('passkey-send-lightning');
    await expect(view.getByTestId('passkey-spark-send-preparing')).toBeVisible();

    const gone = view.getByTestId('passkey-spark-destination-unavailable');
    const offer = async (...on: WalletNetworkFixtureId[]) => {
      await page.route(
        (url) => url.pathname.endsWith('/wallet/config'),
        (route) =>
          route.request().method() === 'GET' ? fulfillJson(route, deskConfig(sparkNetworks(...on))) : route.fallback(),
      );
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    };
    await offer(...WALLET_NETWORK_IDS.filter((id) => id !== 'Lightning'));
    await expect(gone.getByRole('status')).toHaveText('Lightning is not available for this wallet right now.');
    await offer(...WALLET_NETWORK_IDS);
    await expect(gone).toHaveCount(0);

    const entry = view.getByTestId('passkey-spark-send-entry');
    await expect(entry).toContainText('21000 sats');
    await expect(entry.getByRole('textbox')).toHaveCount(0);
    await expect(entry.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
    await shot(page, 'passkey-lightning-invoice.png');
  });

  test('shows the amount of the code around an invoice without one as coming from the code', async ({ page }) => {
    // wallet-api read the amount from the BIP-21 URI (`amountSource` uri): it is shown, not asked for, and paid. The
    // payment is prepared without Continue, and the note stands on the confirm step.
    const view = await openLightning(
      page,
      { ...SPARK_RUNNING, send: { prepared: 'sats' } },
      { ...LN_OPEN, amountSats: 21000, amountSource: 'uri' },
      {},
      `bitcoin:?amount=0.00021&lightning=${LN_INVOICE_OPEN}`,
    );
    await expect(view.getByRole('button', { name: 'Confirm and send', exact: true })).toBeEnabled();
    await expect(view.getByTestId('passkey-spark-send-amount-from-code')).toBeVisible();
    await expect(view.getByRole('textbox')).toHaveCount(0);
    await shot(page, 'passkey-lightning-amount-from-code.png');
  });

  test('notes an amount of the code that contradicts the invoice', async ({ page }) => {
    const view = await openLightning(
      page,
      { ...SPARK_RUNNING, send: { prepared: 'sats' } },
      { ...LN_FIXED, uriAmountSats: 99000 },
      {},
      `bitcoin:?amount=0.00099&lightning=${LN_INVOICE}`,
    );
    await expect(view.getByRole('button', { name: 'Confirm and send', exact: true })).toBeEnabled();
    await expect(view.getByRole('note').filter({ hasText: 'another amount' })).toHaveText(
      'The code names another amount (99000 sats). The amount of the invoice is paid.',
    );
    await shot(page, 'passkey-lightning-amount-other.png');
  });

  test('asks for the amount of an invoice without one, in sats or in the display currency', async ({ page }) => {
    const view = await openLightning(page, SPARK_RUNNING, LN_OPEN, { prices: true });
    await expect(view.getByRole('button', { name: 'CHF', exact: true })).toBeVisible();
    await view.getByLabel('Amount (sats)').fill('1000');
    await shot(page, 'passkey-lightning-amount.png');
    await view.getByRole('button', { name: 'CHF', exact: true }).click();
    await view.getByLabel('Amount (CHF)').fill('10.50');
    await expect(view.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
    await shot(page, 'passkey-lightning-amount-fiat.png');
  });

  test('requires the amount for a Spark address, in sats only without prices', async ({ page }) => {
    const view = await openLightning(page, SPARK_RUNNING, LN_ADDRESS);
    await expect(view.getByText('Spark address', { exact: true })).toBeVisible();
    await expect(view.getByLabel('Amount (sats)')).toBeVisible();
    await expect(view.getByRole('button', { name: 'CHF', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-lightning-address.png');
  });

  // A payment to a Spark address while it is prepared: the address and the entered sats as values, fee, total and offer
  // time as grey bars and no expiry row (a Spark address names none); after about ten seconds the long line.
  for (const long of [false, true]) {
    test(`says that a payment to a Spark address is being prepared${long ? ', after ten seconds' : ''}`, async ({
      page,
    }) => {
      if (long) await page.clock.install();
      const view = await openLightning(page, { ...SPARK_RUNNING, send: 'hold' }, LN_ADDRESS);
      await view.getByLabel('Amount (sats)').fill('1000');
      await view.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(page.getByTestId('passkey-spark-send-preparing')).toHaveText('Preparing the payment…');
      const payment = page.getByTestId('passkey-spark-send-payment');
      await expect(payment.locator('dt')).toHaveText(['To', 'Amount', 'Network fee', 'Total', 'Offer valid until']);
      await expect(payment.getByText('1000 sats', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Confirm and send', exact: true })).toHaveCount(0);
      if (long) {
        await page.clock.runFor(10_000);
        await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText(
          'This is taking longer than usual. Nothing has been sent.',
        );
      }
      await shot(page, `passkey-lightning-address-preparing${long ? '-long' : ''}.png`);
    });
  }

  // The steady screen: the payment keeps its place from the first known fact, what is not known yet is a grey bar, and
  // the progress stands where the confirm button will be.
  test('says that the payment is being prepared, on the screen of the payment', async ({ page }) => {
    await startLightning(page, { ...SPARK_RUNNING, send: 'hold' });
    await expect(page.getByTestId('passkey-spark-send-preparing')).toHaveText('Preparing the payment…');
    const payment = page.getByTestId('passkey-spark-send-payment');
    await expect(payment.locator('dt')).toHaveText([
      'To',
      'Amount',
      'Network fee',
      'Total',
      'Expires',
      'Offer valid until',
    ]);
    await expect(payment.getByText('21000 sats', { exact: true })).toBeVisible();
    await expect(payment.getByTestId('passkey-spark-unknown')).toHaveCount(4);
    // The bar of the total stands out from the ground of the glass design.
    await expect(payment.getByTestId('passkey-spark-payment-total').getByTestId('passkey-spark-unknown')).toHaveCSS(
      'background-color',
      'rgb(182, 188, 198)',
    );
    await expect(page.getByRole('button', { name: 'Confirm and send', exact: true })).toHaveCount(0);
    // The progress is a card like the others of the glass design.
    const progress = page.getByTestId('passkey-spark-progress');
    await expect(progress).toHaveCSS('border-radius', '26px');
    await expect(progress).toHaveCSS('padding-left', '16px');
    await shot(page, 'passkey-lightning-preparing.png');
  });

  test('says after about ten seconds of preparing that it takes longer and that nothing has been sent', async ({
    page,
  }) => {
    await page.clock.install();
    await startLightning(page, { ...SPARK_RUNNING, send: 'hold' });
    await expect(page.getByTestId('passkey-spark-send-preparing')).toHaveText('Preparing the payment…');
    await page.clock.runFor(10_000);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText(
      'This is taking longer than usual. Nothing has been sent.',
    );
    await shot(page, 'passkey-lightning-preparing-long.png');
  });

  test('shows amount, fee and total of the prepared payment', async ({ page }) => {
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'sats' } });
    await expect(view.getByRole('button', { name: 'Confirm and send', exact: true })).toBeVisible();
    // The page stands where every page of the wallet stands, in the wallet's own font.
    const back = await page.locator('[data-glass="back"]').boundingBox();
    expect(back && [Math.round(back.x), Math.round(back.y)]).toEqual([16, 12]);
    await expect(view).toHaveCSS('font-family', /^"DFX Passkey Inter"/);
    await shot(page, 'passkey-lightning-confirm.png');
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-sending')).toHaveText('Sending…');
    // The confirmed payment keeps its place while it is sent.
    const payment = page.getByTestId('passkey-spark-send-payment');
    await expect(payment.getByTestId('passkey-spark-payment-total')).toHaveText('21012 sats');
    await expect(payment.getByTestId('passkey-spark-unknown')).toHaveCount(0);
    await shot(page, 'passkey-lightning-sending.png');
  });

  test('says after about ten seconds of sending that it takes longer, never that nothing was sent', async ({
    page,
  }) => {
    await page.clock.install();
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'sats' } });
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-sending')).toHaveText('Sending…');
    await page.clock.runFor(10_000);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText('This is taking longer than usual.');
    await shot(page, 'passkey-lightning-sending-long.png');
  });

  // A confirmed payment whose result is not known yet and whose stored fee differs from the confirmed one, followed by
  // Check again (the follow of the fixture never ends): the receiver and the stored amount and fee stand, the total is
  // a grey bar, the expiry rows of the confirmed offer keep their place and Sending… stands in the place of the confirm
  // button; after about ten seconds the long line.
  for (const long of [false, true]) {
    test(`shows the stored figures without a total while Check again follows a payment${long ? ' after ten seconds' : ''}`, async ({
      page,
    }) => {
      if (long) await page.clock.install();
      const view = await startLightning(page, {
        ...SPARK_RUNNING,
        send: { prepared: 'sats', outcome: 'unknown', storedFee: 15 },
      });
      await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
      const done = page.getByTestId('passkey-spark-send-done');
      await expect(done).toHaveAttribute('data-outcome', 'unknown');
      await done.getByRole('button', { name: 'Check again', exact: true }).click();
      const payment = page.getByTestId('passkey-spark-send-payment');
      await expect(payment.getByTestId('passkey-spark-send-sending')).toHaveText('Sending…');
      await expect(payment.getByText('21000 sats', { exact: true })).toBeVisible();
      await expect(payment.getByText('15 sats', { exact: true })).toBeVisible();
      await expect(payment.getByText('21012 sats', { exact: true })).toHaveCount(0);
      await expect(payment.getByTestId('passkey-spark-unknown').first()).toBeVisible();
      await expect(payment.locator('dt', { hasText: 'Offer valid until' })).toBeVisible();
      if (long) {
        await page.clock.runFor(10_000);
        await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText('This is taking longer than usual.');
      }
      await shot(page, `passkey-lightning-check-stored${long ? '-long' : ''}.png`);
    });
  }

  // wallet-api closes the confirmed send for a new confirmation and the view starts it again at once (the package's
  // retrySend sets `checking` in the same call, so its restart line is never held): the wait is the preparing screen,
  // which after about ten seconds never says that nothing was sent.
  test('never says nothing was sent while a payment is started again for a new confirmation', async ({ page }) => {
    await page.clock.install();
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'sats', restartHold: true } });
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-preparing')).toHaveText('Preparing the payment…');
    await expect(page.getByRole('button', { name: 'Confirm and send', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-lightning-restart-preparing.png');
    await page.clock.runFor(10_000);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText('This is taking longer than usual.');
    await shot(page, 'passkey-lightning-restart-preparing-long.png');
  });

  // The same restart of a payment to a Spark address: the address and the entered sats as values, no expiry row (a
  // Spark address names none), and after about ten seconds only the long line.
  test('never says nothing was sent while a payment to a Spark address is started again', async ({ page }) => {
    await page.clock.install();
    const view = await openLightning(
      page,
      { ...SPARK_RUNNING, send: { prepared: 'sats', restartHold: true } },
      LN_ADDRESS,
    );
    await view.getByLabel('Amount (sats)').fill('1000');
    await view.getByRole('button', { name: 'Continue', exact: true }).click();
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-preparing')).toHaveText('Preparing the payment…');
    const payment = page.getByTestId('passkey-spark-send-payment');
    await expect(payment.locator('dt')).toHaveText(['To', 'Amount', 'Network fee', 'Total', 'Offer valid until']);
    await expect(payment.locator('dd').first()).toContainText(LN_ADDRESS.normalized);
    await expect(payment.getByText('1000 sats', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm and send', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-lightning-address-restart-preparing.png');
    await page.clock.runFor(10_000);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText('This is taking longer than usual.');
    await shot(page, 'passkey-lightning-address-restart-preparing-long.png');
  });

  test('shows the fiat payment started again for a new confirmation, never saying nothing was sent', async ({
    page,
  }) => {
    await page.clock.install();
    const view = await openLightning(
      page,
      { ...SPARK_RUNNING, send: { prepared: 'fiat', restartHold: true } },
      LN_OPEN,
      { prices: true },
    );
    await view.getByRole('button', { name: 'CHF', exact: true }).click();
    await view.getByLabel('Amount (CHF)').fill('10.50');
    await view.getByRole('button', { name: 'Continue', exact: true }).click();
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-preparing')).toHaveText('Preparing the payment…');
    const payment = page.getByTestId('passkey-spark-send-payment');
    await expect(payment.getByText('10.50 CHF', { exact: true })).toBeVisible();
    await expect(payment.getByText('Price of 1 BTC', { exact: true })).toBeVisible();
    await shot(page, 'passkey-lightning-restart-preparing-fiat.png');
    await page.clock.runFor(10_000);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText('This is taking longer than usual.');
    await shot(page, 'passkey-lightning-restart-preparing-fiat-long.png');
  });

  test("shows the fiat amount and wallet-api's price of a payment entered in fiat", async ({ page }) => {
    const view = await openLightning(page, { ...SPARK_RUNNING, send: { prepared: 'fiat' } }, LN_OPEN, {
      prices: true,
    });
    await view.getByRole('button', { name: 'CHF', exact: true }).click();
    await view.getByLabel('Amount (CHF)').fill('10.50');
    await view.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(view.getByText('10.50 CHF', { exact: true })).toBeVisible();
    await shot(page, 'passkey-lightning-confirm-fiat.png');
  });

  test('shows the amount entered in fiat while the payment is prepared, the price as not known yet', async ({
    page,
  }) => {
    const view = await openLightning(page, { ...SPARK_RUNNING, send: 'hold' }, LN_OPEN, { prices: true });
    await view.getByRole('button', { name: 'CHF', exact: true }).click();
    await view.getByLabel('Amount (CHF)').fill('10.50');
    await view.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-preparing')).toHaveText('Preparing the payment…');
    const payment = page.getByTestId('passkey-spark-send-payment');
    await expect(payment.getByText('10.50 CHF', { exact: true })).toBeVisible();
    await expect(payment.getByText('Price of 1 BTC', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm and send', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-lightning-preparing-fiat.png');
  });

  test('says after about ten seconds of preparing an amount entered in fiat that nothing has been sent', async ({
    page,
  }) => {
    await page.clock.install();
    const view = await openLightning(page, { ...SPARK_RUNNING, send: 'hold' }, LN_OPEN, { prices: true });
    await view.getByRole('button', { name: 'CHF', exact: true }).click();
    await view.getByLabel('Amount (CHF)').fill('10.50');
    await view.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-preparing')).toHaveText('Preparing the payment…');
    await page.clock.runFor(10_000);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText(
      'This is taking longer than usual. Nothing has been sent.',
    );
    await shot(page, 'passkey-lightning-preparing-fiat-long.png');
  });

  test('cannot be confirmed while the prepared payment names no fee and no total', async ({ page }) => {
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'incomplete' } });
    await expect(view.getByRole('button', { name: 'Confirm and send', exact: true })).toBeDisabled();
    await expect(view.getByRole('alert')).toContainText(
      'This payment cannot be confirmed: its amount, fee or total is missing.',
    );
    await shot(page, 'passkey-lightning-confirm-incomplete.png');
  });

  test('says that amount or fee changed after a renewal', async ({ page }) => {
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'renewed' } });
    await expect(view.getByRole('status')).toHaveText(
      'The amount or the fee has changed. Please check the payment again.',
    );
    await shot(page, 'passkey-lightning-confirm-renewed.png');
  });

  test("keeps the place of a renewal's notice while the renewed payment is sent", async ({ page }) => {
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'renewed' } });
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-sending')).toHaveText('Sending…');
    const payment = page.getByTestId('passkey-spark-send-payment');
    await expect(payment.getByTestId('passkey-spark-send-renewed-place')).toBeHidden();
    await expect(payment.getByTestId('passkey-spark-send-renewed-place')).toHaveCount(1);
    await expect(payment.getByTestId('passkey-spark-payment-total')).toHaveText('21015 sats');
    await shot(page, 'passkey-lightning-sending-renewed.png');
  });

  // A payment that needs a leaf swap first: its value, what it means and the limit of one confirmation (1,000,000
  // sats) stand on the confirm step; after the yes the swap runs.
  test('shows the leaf swap a payment needs before the confirmation, then the swap that runs', async ({ page }) => {
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'swap', swap: 'hold' } });
    const swap = page.getByTestId('passkey-spark-send-swap');
    await expect(swap.getByText('32768 sats', { exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-spark-send-swap-limit')).toContainText('1,000,000 sats');
    await expect(page.getByTestId('passkey-spark-send-fee-binding')).toBeVisible();
    // The button stands below the figures of the swap: the picture shows it whole.
    const confirm = view.getByRole('button', { name: 'Confirm and send', exact: true });
    await confirm.evaluate((node) => node.scrollIntoView({ block: 'center' }));
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await shot(page, 'passkey-lightning-confirm-swap.png');
    await confirm.click();
    await expect(page.getByTestId('passkey-spark-send-swapping')).toHaveText(
      'Exchanging sats with the service provider…',
    );
    await shot(page, 'passkey-lightning-swapping.png');
  });

  test('says after about ten seconds of the leaf swap that it takes longer, never that nothing was sent', async ({
    page,
  }) => {
    await page.clock.install();
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'swap', swap: 'hold' } });
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-swapping')).toContainText(
      'Exchanging sats with the service provider…',
    );
    await page.clock.runFor(10_000);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText('This is taking longer than usual.');
    // Below the figures of a long payment the sentence scrolls into view by itself.
    await expect(page.getByTestId('passkey-spark-progress-long')).toBeInViewport({ ratio: 1 });
    // The box keeps a distance from the lower edge of the screen.
    const progress = await page.getByTestId('passkey-spark-progress').boundingBox();
    expect((progress?.y ?? Infinity) + (progress?.height ?? 0)).toBeLessThanOrEqual(MOBILE.height - 12);
    await shot(page, 'passkey-lightning-swapping-long.png');
  });

  // The window gets smaller (a keyboard, a turned phone) while a payment longer than the screen waits for its yes: the
  // page scrolls to the button, nothing of it is cut off.
  test('scrolls to the button of a long payment after the window got smaller', async ({ page }) => {
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'swap', swap: 'hold' } });
    const confirm = view.getByRole('button', { name: 'Confirm and send', exact: true });
    await expect(confirm).toBeVisible();
    await page.setViewportSize({ width: 390, height: 560 });
    await page.mouse.move(195, 280);
    await expect(async () => {
      await page.mouse.wheel(0, 2000);
      await expect(confirm).toBeInViewport({ ratio: 1, timeout: 500 });
    }).toPass({ timeout: 10_000 });
  });

  // The header Back leaves a payment that is still under way, and the next code is entered: wallet-api answers it as
  // a Spark address. Its view pays nothing while the earlier payment is not over.
  async function enterNextCode(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.route('**/v1/wallet/destination', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(LN_ADDRESS) }),
    );
    const form = page.getByTestId('passkey-send-form');
    await enterSendAddress((await form.isVisible()) ? form : await openSendForm(page), String(LN_ADDRESS.normalized));
  }

  // Leaving a payment the view started cancels it, so nothing of it is left to close. One continued from the unfinished
  // list is not cancelled: it is the payment the next code finds while it is still being prepared.
  async function continueUnfinished(page: Page): Promise<void> {
    await openSparkWallet(
      page,
      { ...SPARK_RUNNING, send: 'hold', openSends: [openSend()] },
      { config: SPARK_CHECK_ON, destination: LN_ADDRESS },
    );
    await chooseDeskAction(page, 'Send');
    await page.getByTestId('passkey-spark-open-hint').getByRole('button', { name: 'Show', exact: true }).click();
    await page
      .getByTestId('passkey-spark-open-sends')
      .getByRole('button', { name: 'Continue this payment', exact: true })
      .click();
    await expect(page.getByTestId('passkey-spark-send-preparing')).toBeVisible();
  }

  test('says that the earlier payment is being closed while it was not confirmed', async ({ page }) => {
    await continueUnfinished(page);
    await enterNextCode(page);
    await expect(page.getByTestId('passkey-spark-send-earlier')).toHaveText('The earlier payment is being closed.');
    await shot(page, 'passkey-lightning-earlier.png');
  });

  test('says that the earlier payment the user confirmed is on its way', async ({ page }) => {
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'swap', swap: 'hold' } });
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-swapping')).toBeVisible();
    await enterNextCode(page);
    await expect(page.getByTestId('passkey-spark-send-earlier-on-way')).toHaveText(
      'The earlier payment is on its way.',
    );
    await shot(page, 'passkey-lightning-earlier-on-way.png');
  });

  test('says after about ten seconds of closing the earlier payment that it takes longer and that nothing has been sent', async ({
    page,
  }) => {
    await page.clock.install();
    await continueUnfinished(page);
    await enterNextCode(page);
    await expect(page.getByTestId('passkey-spark-send-earlier')).toContainText('The earlier payment is being closed.');
    await page.clock.runFor(10_000);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText(
      'This is taking longer than usual. Nothing has been sent.',
    );
    await shot(page, 'passkey-lightning-earlier-long.png');
  });

  test('says after about ten seconds of the confirmed earlier payment only that it takes longer', async ({ page }) => {
    await page.clock.install();
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'swap', swap: 'hold' } });
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-swapping')).toBeVisible();
    await enterNextCode(page);
    await expect(page.getByTestId('passkey-spark-send-earlier-on-way')).toContainText(
      'The earlier payment is on its way.',
    );
    await page.clock.runFor(10_000);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText('This is taking longer than usual.');
    await shot(page, 'passkey-lightning-earlier-on-way-long.png');
  });

  // How an earlier payment the user confirmed ended, shown by the view of the next code before its own payment: sent,
  // not paid, not known yet, failed with its sentence, or ended by wallet-api for a new confirmation (never started
  // again from this view). Continue starts the next payment, Back leaves.
  for (const [name, ending, sentence] of [
    ['sent', { outcome: 'published' }, 'The earlier payment was sent.'],
    ['not-paid', { outcome: 'failed' }, 'The payment failed. Nothing was sent.'],
    ['unknown', { outcome: 'unknown' }, 'The result of this payment is not known yet. Do not pay it again.'],
    ['failed', { ends: 'spark-signer-timeout' }, 'The payment could not be completed'],
    [
      'restart',
      { ends: 'transaction-confirmation-restart' },
      'The earlier payment was not sent: it needs a new confirmation. Scan its code again to pay it.',
    ],
  ] as const) {
    test(`shows how the earlier payment the user confirmed ended (${name})`, async ({ page }) => {
      const view = await startLightning(page, {
        ...SPARK_RUNNING,
        send: { prepared: 'sats', later: true, ...ending },
      });
      await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
      await expect(page.getByTestId('passkey-spark-send-sending')).toBeVisible();
      await enterNextCode(page);
      await expect(page.getByTestId('passkey-spark-send-earlier-on-way')).toBeVisible();
      await page.evaluate(() => (window as unknown as { __dfxSparkSettle?: () => void }).__dfxSparkSettle?.());
      const ended = page.getByTestId('passkey-spark-send-earlier-end');
      await expect(ended).toContainText(sentence);
      await expect(ended.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
      await expect(ended.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
      await shot(page, `passkey-lightning-earlier-end-${name}.png`);
    });
  }

  test('says that a payment needing a swap above the cap cannot be made, before anything is asked', async ({
    page,
  }) => {
    await startLightning(page, { ...SPARK_RUNNING, send: 'swap-cap' });
    await expect(page.getByTestId('passkey-spark-send-failed')).toContainText(
      'the wallet would have to exchange more than 1,000,000 sats with the service provider in one step',
    );
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-lightning-swap-cap.png');
  });

  // Security review A1: a payment this device signed before is never signed again; only a new scan, with the warning
  // that the earlier payment may still complete.
  test('says that the device already signed the payment, and offers only a new scan', async ({ page }) => {
    await startLightning(page, { ...SPARK_RUNNING, send: 'signed-before' });
    const failed = page.getByTestId('passkey-spark-send-failed');
    await expect(failed).toHaveAttribute('data-code', 'spark-send-signed');
    await expect(failed).toContainText('This device already signed this payment, and it may still complete.');
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Scan the code again', exact: true })).toBeVisible();
    await shot(page, 'passkey-lightning-signed-before.png');
  });

  test('says that the package after the swap is not the confirmed payment, with a new offer', async ({ page }) => {
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'swap', swap: 'changed' } });
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-failed')).toContainText(
      'The payment no longer matches what you confirmed.',
    );
    // The failure stands below the figures of the payment: its sentence and its buttons scroll into view by themselves.
    await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Show the new offer', exact: true })).toBeInViewport({ ratio: 1 });
    await shot(page, 'passkey-lightning-swap-changed.png');
  });

  test('says why a send ended when its swap was interrupted', async ({ page }) => {
    const view = await startLightning(page, {
      ...SPARK_RUNNING,
      send: { prepared: 'sats', outcome: 'failed', errorCode: 'swap-interrupted' },
    });
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-done')).toContainText(
      'The exchange with the service provider was interrupted.',
    );
    await shot(page, 'passkey-lightning-swap-interrupted.png');
  });

  const outcomes: [string, string][] = [
    ['published', 'Payment sent'],
    ['unknown', 'The result of this payment is not known yet. Do not pay it again.'],
    ['failed', 'The payment failed. Nothing was sent.'],
    ['refused', 'The payment was refused. Nothing was sent.'],
    ['expired', 'The payment expired. Nothing was sent.'],
  ];
  for (const [outcome, sentence] of outcomes) {
    test(`shows the final status ${outcome}`, async ({ page }) => {
      const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'sats', outcome } });
      await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
      await expect(page.getByTestId('passkey-spark-send-done')).toContainText(sentence);
      await shot(page, `passkey-lightning-${outcome}.png`);
    });
  }

  test("shows wallet-api's sentence for a payment it refuses, with Try again", async ({ page }) => {
    await startLightning(page, { ...SPARK_RUNNING, send: 'retryable' });
    await expect(page.getByTestId('passkey-spark-send-failed')).toContainText('The payment could not be completed');
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
    await shot(page, 'passkey-lightning-request-failed.png');
  });

  test('offers no Try again for a payment wallet-api refuses for good', async ({ page }) => {
    await startLightning(page, { ...SPARK_RUNNING, send: 'final' });
    await expect(page.getByTestId('passkey-spark-send-failed')).toContainText('This amount cannot be received.');
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-lightning-request-failed-final.png');
  });

  test('offers to follow the payment that is already on its way to this invoice', async ({ page }) => {
    await startLightning(page, { ...SPARK_RUNNING, send: 'open' });
    await expect(page.getByRole('button', { name: 'Show the payment that is on its way', exact: true })).toBeVisible();
    await shot(page, 'passkey-lightning-open-send.png');
  });

  test('shows a Lightning destination as unsupported while the session does not run', async ({ page }) => {
    const view = await openLightning(
      page,
      { ...SPARK_RUNNING, status: 'stopped', stopReason: 'identity-in-use' },
      LN_FIXED,
    );
    await expect(view.getByTestId('passkey-spark-send-off')).toContainText(
      'This destination cannot be paid from this wallet.',
    );
    await shot(page, 'passkey-lightning-off.png');
  });
});

// Scan to pay: wallet-api answers a payment link, an LNURL-pay or a Lightning address of a listed host as `lnurlPay` or
// `lightningAddress` (here the destination fixture), and its lookup (/v1/wallet/lnurl/lookups, here the lookup
// fixture) answers what the merchant's server offers. The payment is the handbook's fixed Spark session.
// The payment page's link with the LNURL of a payment link of the local DFX API (the handbook runs as `loc`, whose
// DFX API the device asks itself, D1); wallet-api answers the pay request URL in it.
const SCAN_LINK =
  'https://dev.app.dfx.swiss/pl?lightning=LNURL1DP68GUP69UHKCMMRV9KXSMMNWSARXVPSXQHHVVF0D3H82UNVWQHHQMZLXA3RZEPEVVDDJ77J';
const SCAN_PAY_LINK = { kind: 'lnurlPay', family: 'spark', normalized: 'http://localhost:3000/v1/lnurlp/pl_7b1d9c' };
// A Lightning address of a third-party server: wallet-api only classifies it (`resolver` `device`, owner decision D2).
const SCAN_ADDRESS = {
  kind: 'lightningAddress',
  family: 'spark',
  normalized: 'https://pay.example.com/.well-known/lnurlp/alice',
  resolver: 'device',
  address: 'alice@pay.example.com',
};
const SCAN_OFFER = {
  kind: 'openCryptoPay',
  link: 'https://dev.api.dfx.swiss/v1/lnurlp/pl_7b1d9c',
  host: 'dev.api.dfx.swiss',
  linkId: 'pl_7b1d9c',
  callback: 'https://dev.api.dfx.swiss/v1/lnurlp/cb/pl_7b1d9c',
  metadata: '[["text/plain","Café Paradeplatz - CHF 15.00"]]',
  description: 'Café Paradeplatz - CHF 15.00',
  merchant: { displayName: 'Café Paradeplatz' },
  minSendableMsat: 21000000,
  maxSendableMsat: 21000000,
  fiat: { asset: 'CHF', amount: 15 },
};

function scanLookup(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: '6c1f2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b',
    kind: 'lnurlPay',
    target: SCAN_OFFER.link,
    address: null,
    amountSats: null,
    seenAmountSats: null,
    status: 'pending',
    errorCode: null,
    offer: null,
    requestedAt: '2026-12-01T10:00:00.000Z',
    resolvedAt: null,
    ...patch,
  };
}

function scanFailed(errorCode: string, offer: Record<string, unknown> | null = SCAN_OFFER): Record<string, unknown> {
  return scanLookup({ status: 'failed', errorCode, offer, resolvedAt: '2026-12-01T10:00:02.000Z' });
}

test.describe('Passkey scan to pay states', () => {
  test('shows the progress while the merchant is asked for the invoice', async ({ page }) => {
    const view = await openLightning(page, SPARK_RUNNING, SCAN_PAY_LINK, { lnurl: { create: 'hold' } });
    await expect(view.getByTestId('passkey-spark-lookup-looking').getByRole('status')).toHaveText(
      'Looking up the payment request…',
    );
    // The screen of the merchant confirmation it leads to: the receiver and the figures are not known yet.
    await expect(view.getByTestId('passkey-spark-merchant-unknown')).toBeVisible();
    await expect(view.getByTestId('passkey-spark-lookup-looking').locator('dt')).toHaveText([
      'Amount (sats)',
      'Network fee',
      'Total',
      'To',
    ]);
    await shot(page, 'passkey-scan-looking.png');
  });

  test('says after about ten seconds of looking up that it takes longer and that nothing has been sent', async ({
    page,
  }) => {
    await page.clock.install();
    const view = await openLightning(page, SPARK_RUNNING, SCAN_PAY_LINK, { lnurl: { create: 'hold' } });
    await expect(view.getByTestId('passkey-spark-lookup-looking').getByRole('status')).toContainText(
      'Looking up the payment request…',
    );
    await page.clock.runFor(10_000);
    await expect(view.getByTestId('passkey-spark-progress-long')).toHaveText(
      'This is taking longer than usual. Nothing has been sent.',
    );
    await shot(page, 'passkey-scan-looking-long.png');
  });

  test('says when the merchant has not answered yet, with Keep waiting', async ({ page }) => {
    const view = await openLightning(page, SPARK_RUNNING, SCAN_PAY_LINK, { lnurl: { create: scanLookup() } });
    await expect(view.getByTestId('passkey-spark-lookup-slow')).toContainText(
      "The merchant's server has not answered yet.",
    );
    await expect(view.getByRole('button', { name: 'Keep waiting', exact: true })).toBeVisible();
    await shot(page, 'passkey-scan-slow.png');
  });

  test('asks the amount only for an LNURL-pay of the DFX API that leaves it open', async ({ page }) => {
    const open = scanLookup({
      status: 'amountRequired',
      offer: {
        ...SCAN_OFFER,
        kind: 'lnurlPay',
        description: 'Donation to Café Paradeplatz',
        minSendableMsat: 1000,
        maxSendableMsat: 100000000,
        fiat: undefined,
      },
    });
    const view = await openLightning(page, SPARK_RUNNING, SCAN_PAY_LINK, { lnurl: { create: open } });
    const amount = view.getByTestId('passkey-spark-lookup-amount');
    await expect(amount).toContainText('Donation to Café Paradeplatz');
    await expect(amount).toContainText('dev.api.dfx.swiss');
    await amount.getByLabel('Amount (sats)').fill('1000');
    await expect(amount.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
    await shot(page, 'passkey-scan-amount.png');
  });

  test('shows the entered sats while the payment request is looked up with that amount', async ({ page }) => {
    const open = scanLookup({
      status: 'amountRequired',
      offer: {
        ...SCAN_OFFER,
        kind: 'lnurlPay',
        description: 'Donation to Café Paradeplatz',
        minSendableMsat: 1000,
        maxSendableMsat: 100000000,
        fiat: undefined,
      },
    });
    const view = await openLightning(page, SPARK_RUNNING, SCAN_PAY_LINK, { lnurl: { create: open } });
    const amount = view.getByTestId('passkey-spark-lookup-amount');
    await amount.getByLabel('Amount (sats)').fill('1000');
    // The lookup of the entered amount does not answer while the case runs.
    await page.route(/\/v1\/wallet\/lnurl\/lookups/, () => undefined);
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    const looking = view.getByTestId('passkey-spark-lookup-looking');
    await expect(looking.getByRole('status')).toHaveText('Looking up the payment request…');
    await expect(looking.locator('dt').first()).toHaveText('Amount (sats)');
    await expect(looking.locator('dd').first().getByTestId('passkey-spark-unknown')).toHaveCount(0);
    await expect(looking.locator('dd').getByTestId('passkey-spark-unknown')).toHaveCount(2);
    await shot(page, 'passkey-scan-looking-amount.png');
  });

  test('keeps the entered sats when the lookup with that amount takes longer than usual', async ({ page }) => {
    await page.clock.install();
    const open = scanLookup({
      status: 'amountRequired',
      offer: {
        ...SCAN_OFFER,
        kind: 'lnurlPay',
        description: 'Donation to Café Paradeplatz',
        minSendableMsat: 1000,
        maxSendableMsat: 100000000,
        fiat: undefined,
      },
    });
    const view = await openLightning(page, SPARK_RUNNING, SCAN_PAY_LINK, { lnurl: { create: open } });
    const amount = view.getByTestId('passkey-spark-lookup-amount');
    await amount.getByLabel('Amount (sats)').fill('1000');
    // The lookup of the entered amount does not answer while the case runs.
    await page.route(/\/v1\/wallet\/lnurl\/lookups/, () => undefined);
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    const looking = view.getByTestId('passkey-spark-lookup-looking');
    await expect(looking.getByRole('status')).toContainText('Looking up the payment request…');
    await page.clock.runFor(10_000);
    await expect(looking.getByTestId('passkey-spark-progress-long')).toHaveText(
      'This is taking longer than usual. Nothing has been sent.',
    );
    await expect(looking.locator('dd').first().getByTestId('passkey-spark-unknown')).toHaveCount(0);
    await shot(page, 'passkey-scan-looking-amount-long.png');
  });

  test('says that a payment link without Lightning is not supported', async ({ page }) => {
    const view = await openLightning(page, SPARK_RUNNING, SCAN_PAY_LINK, {
      lnurl: { create: scanFailed('noLightning') },
    });
    await expect(view.getByRole('alert')).toContainText('This payment request is not supported');
    await expect(view.getByRole('alert')).toContainText('This payment link offers no Lightning payment.');
    await shot(page, 'passkey-scan-no-lightning.png');
  });

  test('says that a voucher to withdraw is not supported', async ({ page }) => {
    const view = await openLightning(page, SPARK_RUNNING, SCAN_PAY_LINK, {
      lnurl: { create: scanFailed('notPayRequest', null) },
    });
    await expect(view.getByRole('alert')).toContainText('This code is not a payment request');
    await shot(page, 'passkey-scan-withdraw.png');
  });

  const refusals: [string, string, string][] = [
    ['hostNotAllowed', 'passkey-scan-host-not-allowed.png', 'leads to a server the wallet does not pay'],
    ['expired', 'passkey-scan-expired.png', 'This payment link has expired.'],
  ];
  for (const [code, name, sentence] of refusals) {
    test(`refuses a lookup that ended with ${code}`, async ({ page }) => {
      const view = await openLightning(page, SPARK_RUNNING, SCAN_PAY_LINK, { lnurl: { create: scanFailed(code) } });
      await expect(view.getByTestId('passkey-spark-lookup-failed')).toHaveAttribute('data-code', code);
      await expect(view.getByRole('alert')).toContainText(sentence);
      await shot(page, name);
    });
  }

  test("shows wallet-api's sentence when the lookup is refused, with Try again", async ({ page }) => {
    const view = await openLightning(page, SPARK_RUNNING, SCAN_PAY_LINK, {
      lnurl: {
        create: {
          statusCode: 429,
          code: 'LnurlLookupTooMany',
          message: 'LnurlLookupTooMany',
          userMessage: 'Other payment requests are still being looked up. Please wait a moment and try again.',
          retryable: true,
        },
      },
    });
    await expect(view.getByTestId('passkey-spark-lookup-error')).toContainText('Other payment requests');
    await shot(page, 'passkey-scan-refused.png');
  });

  test('gets a new invoice after the invoice ran out, and shows when the merchant changed the amount', async ({
    page,
  }) => {
    const invoiceLookup = scanLookup({ status: 'invoice', offer: SCAN_OFFER, resolvedAt: '2026-12-01T10:00:02.000Z' });
    const view = await openLightning(page, { ...SPARK_RUNNING, send: 'lookup-expired' }, SCAN_PAY_LINK, {
      lnurl: { create: invoiceLookup, renew: scanFailed('amountChanged') },
    });
    await expect(page.getByTestId('passkey-spark-send-failed')).toHaveAttribute('data-code', 'SparkInvoiceExpired');
    await expect(view.getByRole('button', { name: 'Get a new invoice', exact: true })).toBeVisible();
    await shot(page, 'passkey-scan-invoice-expired.png');
    await view.getByRole('button', { name: 'Get a new invoice', exact: true }).click();
    await expect(view.getByRole('alert')).toContainText('The receiver changed the amount since you saw it.');
    await expect(view.getByRole('button', { name: 'Show the new amount', exact: true })).toBeVisible();
    await shot(page, 'passkey-scan-amount-changed.png');
  });

  // The merchant confirmation of what the device checked (`lnurl` of the prepared send of the handbook's session): the
  // bound description, the fiat amount and the sats, fee, total, server and the time left. The page's clock stands
  // still, so the countdown of the picture does not move.
  const confirmLookup = scanLookup({ status: 'invoice', offer: SCAN_OFFER, resolvedAt: '2026-12-01T10:00:02.000Z' });

  test('shows the merchant confirmation with the time left, and pays in the click', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-01T10:05:55.000Z'));
    const view = await openLightning(page, { ...SPARK_RUNNING, send: { prepared: 'sats' } }, SCAN_PAY_LINK, {
      lnurl: { create: confirmLookup },
    });
    await expect(view.getByTestId('passkey-spark-merchant')).toHaveText('Café Paradeplatz - CHF 15.00');
    await expect(view.getByRole('timer')).toHaveText('Valid for 4:05');
    // Security review A2: the sats first, then the fiat amount the bound invoice text names, then the scanned server.
    await expect(view.locator('dt')).toHaveText([
      'Amount (sats)',
      'Network fee',
      'Total',
      'Amount in the invoice text',
      'Server',
    ]);
    await shot(page, 'passkey-scan-confirm.png');
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-merchant-paying')).toContainText('Paying Café Paradeplatz');
    await shot(page, 'passkey-scan-paying.png');
  });

  test('shows the merchant layout while the payment of the found invoice is prepared', async ({ page }) => {
    const view = await openLightning(page, { ...SPARK_RUNNING, send: 'hold' }, SCAN_PAY_LINK, {
      lnurl: { create: confirmLookup },
    });
    await expect(page.getByTestId('passkey-spark-send-preparing')).toHaveText('Preparing the payment…');
    const payment = page.getByTestId('passkey-spark-send-payment');
    await expect(payment.getByTestId('passkey-spark-unknown').first()).toBeVisible();
    await expect(view.getByRole('button', { name: 'Confirm and send', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-scan-preparing.png');
  });

  test('says after about ten seconds of preparing a scan to pay that nothing has been sent', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-01T10:05:55.000Z') });
    await openLightning(page, { ...SPARK_RUNNING, send: 'hold' }, SCAN_PAY_LINK, {
      lnurl: { create: confirmLookup },
    });
    await expect(page.getByTestId('passkey-spark-send-preparing')).toHaveText('Preparing the payment…');
    await page.clock.runFor(10_000);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText(
      'This is taking longer than usual. Nothing has been sent.',
    );
    await shot(page, 'passkey-scan-preparing-long.png');
  });

  test('shows the merchant layout while a scan to pay is started again for a new confirmation', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-01T10:05:55.000Z') });
    const view = await openLightning(
      page,
      { ...SPARK_RUNNING, send: { prepared: 'sats', restartHold: true } },
      SCAN_PAY_LINK,
      { lnurl: { create: confirmLookup } },
    );
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-preparing')).toHaveText('Preparing the payment…');
    const payment = page.getByTestId('passkey-spark-send-payment');
    await expect(payment.getByTestId('passkey-spark-unknown').first()).toBeVisible();
    await shot(page, 'passkey-scan-restart-preparing.png');
    await page.clock.runFor(10_000);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText('This is taking longer than usual.');
    await shot(page, 'passkey-scan-restart-preparing-long.png');
  });

  // After the yes the merchant layout keeps the confirmed payment while the passkey is asked and while the leaf swap
  // runs, with the stage's own text in the place of the confirm button; after about ten seconds only that it takes
  // longer.
  for (const [name, send, testId, text] of [
    ['passkey', { prepared: 'sats', passkey: 'hold' }, 'passkey-spark-send-verifying', 'Confirm with your passkey…'],
    [
      'swapping',
      { prepared: 'swap', swap: 'hold' },
      'passkey-spark-send-swapping',
      'Exchanging sats with the service provider…',
    ],
  ] as const) {
    test(`keeps the merchant layout after the yes while it waits (${name})`, async ({ page }) => {
      await page.clock.install({ time: new Date('2026-12-01T10:05:55.000Z') });
      const view = await openLightning(page, { ...SPARK_RUNNING, send }, SCAN_PAY_LINK, {
        lnurl: { create: confirmLookup },
      });
      await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
      await expect(page.getByTestId(testId)).toContainText(text);
      await expect(view.getByRole('button', { name: 'Confirm and send', exact: true })).toHaveCount(0);
      await shot(page, `passkey-scan-${name}.png`);
      await page.clock.runFor(10_000);
      await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText('This is taking longer than usual.');
      await expect(page.getByTestId('passkey-spark-progress-long')).toBeInViewport({ ratio: 1 });
      await shot(page, `passkey-scan-${name}-long.png`);
    });
  }

  // A confirmed scan to pay whose result is not known yet and whose stored fee differs from the confirmed one, followed
  // by Check again (the follow of the fixture never ends): the checked merchant details, the stored amount and fee and
  // the total as a grey bar, Paying … in the place of the confirm button; after about ten seconds the long line.
  for (const long of [false, true]) {
    test(`keeps the merchant layout with the stored figures while Check again follows${long ? ' after ten seconds' : ''}`, async ({
      page,
    }) => {
      await page.clock.install({ time: new Date('2026-12-01T10:05:55.000Z') });
      const view = await openLightning(
        page,
        { ...SPARK_RUNNING, send: { prepared: 'sats', outcome: 'unknown', storedFee: 15 } },
        SCAN_PAY_LINK,
        { lnurl: { create: confirmLookup } },
      );
      await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
      const done = page.getByTestId('passkey-spark-send-done');
      await expect(done).toHaveAttribute('data-outcome', 'unknown');
      await done.getByRole('button', { name: 'Check again', exact: true }).click();
      const paying = page.getByTestId('passkey-spark-merchant-paying');
      await expect(paying.getByTestId('passkey-spark-send-sending')).toContainText('Paying');
      await expect(paying.getByText('15 sats', { exact: true })).toBeVisible();
      await expect(paying.getByText('21012 sats', { exact: true })).toHaveCount(0);
      if (long) {
        await page.clock.runFor(10_000);
        await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText('This is taking longer than usual.');
      }
      await shot(page, `passkey-scan-check-stored${long ? '-long' : ''}.png`);
    });
  }

  // The result of a confirmed scan to pay that was not paid, or whose result is not known yet (before Check again): the
  // checked receiver under To, the amount and the fee wallet-api stored (here another fee than the confirmed one, so no
  // total), with the state of the payment where the progress was.
  for (const outcome of ['unknown', 'failed', 'refused', 'expired']) {
    test(`keeps the checked merchant and the stored figures on the ${outcome} result of a scan to pay`, async ({
      page,
    }) => {
      await page.clock.install({ time: new Date('2026-12-01T10:05:55.000Z') });
      const view = await openLightning(
        page,
        { ...SPARK_RUNNING, send: { prepared: 'sats', outcome, storedFee: 15 } },
        SCAN_PAY_LINK,
        { lnurl: { create: confirmLookup } },
      );
      await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
      const done = page.getByTestId('passkey-spark-send-done');
      await expect(done).toHaveAttribute('data-outcome', outcome);
      const payment = done.locator('dl');
      await expect(payment.locator('dt')).toHaveText(['To', 'Amount', 'Network fee']);
      await expect(payment.locator('dd').first()).toHaveText('Café Paradeplatz - CHF 15.00');
      await expect(payment.getByText('21000 sats', { exact: true })).toBeVisible();
      await expect(payment.getByText('15 sats', { exact: true })).toBeVisible();
      await expect(done.getByText('21012 sats', { exact: true })).toHaveCount(0);
      await shot(page, `passkey-scan-result-${outcome}.png`);
    });
  }

  test('says after about ten seconds of paying that it takes longer, without saying that nothing was sent', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2026-12-01T10:05:55.000Z') });
    const view = await openLightning(page, { ...SPARK_RUNNING, send: { prepared: 'sats' } }, SCAN_PAY_LINK, {
      lnurl: { create: confirmLookup },
    });
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    const paying = page.getByTestId('passkey-spark-merchant-paying');
    await expect(paying).toContainText('Paying Café Paradeplatz');
    await page.clock.runFor(10_000);
    await expect(paying.getByTestId('passkey-spark-progress-long')).toHaveText('This is taking longer than usual.');
    await shot(page, 'passkey-scan-paying-long.png');
  });

  test("keeps the place of a renewal's notice while the renewed scan to pay is paid", async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-01T10:05:55.000Z'));
    const view = await openLightning(page, { ...SPARK_RUNNING, send: { prepared: 'renewed' } }, SCAN_PAY_LINK, {
      lnurl: { create: confirmLookup },
    });
    await expect(view.getByRole('status')).toHaveText(
      'The amount or the fee has changed. Please check the payment again.',
    );
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    const paying = page.getByTestId('passkey-spark-merchant-paying');
    await expect(paying).toContainText('Paying Café Paradeplatz');
    await expect(paying.getByTestId('passkey-spark-send-renewed-place')).toHaveCount(1);
    await expect(paying.getByTestId('passkey-spark-send-renewed-place')).toBeHidden();
    await shot(page, 'passkey-scan-paying-renewed.png');
  });

  test('offers only a new invoice once the invoice of the confirmation has run out', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-01T10:10:30.000Z'));
    const view = await openLightning(page, { ...SPARK_RUNNING, send: { prepared: 'sats' } }, SCAN_PAY_LINK, {
      lnurl: { create: confirmLookup },
    });
    await expect(view.getByTestId('passkey-spark-merchant-expired')).toContainText('This invoice has run out.');
    await expect(view.getByRole('button', { name: 'Confirm and send', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-scan-confirm-expired.png');
  });

  // Get a new invoice declines the send whose invoice ran out; while the package closes it, the merchant layout says
  // that the payment request is looked up again, and after about ten seconds that nothing has been sent.
  test('looks up a new invoice on the screen of the payment while the declined send closes', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-01T10:10:30.000Z') });
    const view = await openLightning(
      page,
      { ...SPARK_RUNNING, send: { prepared: 'sats', holdDecline: true } },
      SCAN_PAY_LINK,
      { lnurl: { create: confirmLookup } },
    );
    await view.getByRole('button', { name: 'Get a new invoice', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-renewing')).toHaveText('Looking up the payment request…');
    await expect(page.getByTestId('passkey-spark-send-payment')).toBeVisible();
    await shot(page, 'passkey-scan-renewing.png');
    await page.clock.runFor(10_000);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText(
      'This is taking longer than usual. Nothing has been sent.',
    );
    await shot(page, 'passkey-scan-renewing-long.png');
  });

  test('says to whom the payment was paid', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-01T10:05:55.000Z'));
    const view = await openLightning(
      page,
      { ...SPARK_RUNNING, send: { prepared: 'sats', outcome: 'published' } },
      SCAN_PAY_LINK,
      { lnurl: { create: confirmLookup } },
    );
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-merchant-paid')).toContainText('Paid to Café Paradeplatz');
    await shot(page, 'passkey-scan-paid.png');
  });

  // Owner decision D1: after the yes the device asks the DFX API itself for the invoice; without an answer (offline,
  // CORS) nothing is signed and the page says so.
  test('says that the device could not check the invoice itself, and signs nothing', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-01T10:05:55.000Z'));
    const view = await openLightning(
      page,
      { ...SPARK_RUNNING, send: { prepared: 'sats', unreachable: true } },
      SCAN_PAY_LINK,
      { lnurl: { create: confirmLookup } },
    );
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-failed')).toHaveAttribute('data-code', 'spark-lnurl-unreachable');
    await expect(page.getByTestId('passkey-spark-send-failed')).toContainText(
      "The wallet could not check the invoice with the receiver's server itself.",
    );
    // The checked receiver and the confirmed figures stay, with the notice where the progress was.
    await expect(page.getByTestId('passkey-spark-merchant-ended')).toContainText('Café Paradeplatz - CHF 15.00');
    await shot(page, 'passkey-scan-unreachable.png');
  });

  // Owner decision D2, reversed flow: a Lightning address of a third-party server. wallet-api only classifies it; the
  // device fetches the pay request and the invoice of the entered amount itself (here scripted), and the send pays
  // exactly that invoice. The confirmation names the server; there is no fiat amount and no given name.
  test('shows the screen of the confirmation while the device fetches the pay request itself', async ({ page }) => {
    const view = await openLightning(page, { ...SPARK_RUNNING, lnurl: 'hold' }, SCAN_ADDRESS);
    const fetching = view.getByTestId('passkey-spark-device-fetching');
    await expect(fetching.getByRole('status')).toHaveText('Looking up the payment request…');
    await expect(fetching.getByTestId('passkey-spark-merchant-unknown')).toBeVisible();
    await expect(fetching.getByRole('button', { name: 'Confirm and send', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-scan-address-fetching.png');
  });

  test('says after about ten seconds of the device fetching that it takes longer and that nothing has been sent', async ({
    page,
  }) => {
    await page.clock.install();
    const view = await openLightning(page, { ...SPARK_RUNNING, lnurl: 'hold' }, SCAN_ADDRESS);
    const fetching = view.getByTestId('passkey-spark-device-fetching');
    await expect(fetching.getByRole('status')).toContainText('Looking up the payment request…');
    await page.clock.runFor(10_000);
    await expect(fetching.getByTestId('passkey-spark-progress-long')).toHaveText(
      'This is taking longer than usual. Nothing has been sent.',
    );
    await shot(page, 'passkey-scan-address-fetching-long.png');
  });

  test('shows the pay request the device fetched from a third-party server and asks the amount', async ({ page }) => {
    const view = await openLightning(page, { ...SPARK_RUNNING, lnurl: 'answers' }, SCAN_ADDRESS);
    const amount = view.getByTestId('passkey-spark-device-amount');
    await expect(amount).toContainText('Tips for Alice');
    await expect(amount).toContainText('alice@pay.example.com');
    await expect(amount).toContainText('pay.example.com');
    await expect(amount).toContainText('It accepts 1 to 100000 sats.');
    await amount.getByLabel('Amount (sats)').fill('21000');
    await expect(amount.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
    await shot(page, 'passkey-scan-address-amount.png');
  });

  test('shows the entered sats while the device fetches the invoice of that amount', async ({ page }) => {
    const view = await openLightning(page, { ...SPARK_RUNNING, lnurl: 'invoice-hold' }, SCAN_ADDRESS);
    const amount = view.getByTestId('passkey-spark-device-amount');
    await amount.getByLabel('Amount (sats)').fill('21000');
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    const fetching = view.getByTestId('passkey-spark-device-fetching');
    await expect(fetching.getByRole('status')).toHaveText('Looking up the payment request…');
    await expect(fetching.locator('dt').first()).toHaveText('Amount (sats)');
    await expect(fetching.locator('dd').first().getByTestId('passkey-spark-unknown')).toHaveCount(0);
    await expect(fetching.locator('dd').getByTestId('passkey-spark-unknown')).toHaveCount(2);
    await shot(page, 'passkey-scan-address-fetching-amount.png');
  });

  test('shows the sats of the invoice the device checked while its payment is prepared', async ({ page }) => {
    await page.clock.install();
    const view = await openLightning(page, { ...SPARK_RUNNING, lnurl: 'answers', send: 'hold' }, SCAN_ADDRESS);
    const amount = view.getByTestId('passkey-spark-device-amount');
    await amount.getByLabel('Amount (sats)').fill('21000');
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-preparing')).toHaveText('Preparing the payment…');
    const payment = page.getByTestId('passkey-spark-send-payment');
    await expect(payment.locator('dt').first()).toHaveText('Amount (sats)');
    await expect(payment.locator('dd').first().getByTestId('passkey-spark-unknown')).toHaveCount(0);
    await shot(page, 'passkey-scan-preparing-amount.png');
    await page.clock.runFor(10_000);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText(
      'This is taking longer than usual. Nothing has been sent.',
    );
    await shot(page, 'passkey-scan-preparing-amount-long.png');
  });

  test('keeps the entered sats when the device fetching that invoice takes longer than usual', async ({ page }) => {
    await page.clock.install();
    const view = await openLightning(page, { ...SPARK_RUNNING, lnurl: 'invoice-hold' }, SCAN_ADDRESS);
    const amount = view.getByTestId('passkey-spark-device-amount');
    await amount.getByLabel('Amount (sats)').fill('21000');
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    const fetching = view.getByTestId('passkey-spark-device-fetching');
    await expect(fetching.getByRole('status')).toContainText('Looking up the payment request…');
    await page.clock.runFor(10_000);
    await expect(fetching.getByTestId('passkey-spark-progress-long')).toHaveText(
      'This is taking longer than usual. Nothing has been sent.',
    );
    await expect(fetching.locator('dd').first().getByTestId('passkey-spark-unknown')).toHaveCount(0);
    await shot(page, 'passkey-scan-address-fetching-amount-long.png');
  });

  test('shows the one amount of a pay request while the device fetches its invoice, without an entry', async ({
    page,
  }) => {
    const view = await openLightning(page, { ...SPARK_RUNNING, lnurl: 'single' }, SCAN_ADDRESS);
    const fetching = view.getByTestId('passkey-spark-device-fetching');
    await expect(fetching.locator('dd').first().getByTestId('passkey-spark-unknown')).toHaveCount(0);
    await expect(fetching.locator('dd').getByTestId('passkey-spark-unknown')).toHaveCount(2);
    await expect(fetching.getByRole('status')).toHaveText('Looking up the payment request…');
    await expect(view.getByTestId('passkey-spark-device-amount')).toHaveCount(0);
    await shot(page, 'passkey-scan-address-fetching-single.png');
  });

  test('confirms a Lightning address of a third-party server with its server and without a fiat amount', async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date('2026-12-01T10:05:55.000Z'));
    const view = await openLightning(
      page,
      { ...SPARK_RUNNING, lnurl: 'answers', send: { prepared: 'sats', address: true } },
      SCAN_ADDRESS,
    );
    const amount = view.getByTestId('passkey-spark-device-amount');
    await amount.getByLabel('Amount (sats)').fill('21000');
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(view.getByTestId('passkey-spark-merchant')).toHaveText('Tips for Alice');
    await expect(view.getByText('pay.example.com', { exact: true })).toBeVisible();
    await expect(view.getByTestId('passkey-spark-merchant-name')).toHaveCount(0);
    await shot(page, 'passkey-scan-confirm-address.png');
  });

  test('says that the device could not ask a third-party server that blocks the request of the browser', async ({
    page,
  }) => {
    const view = await openLightning(page, { ...SPARK_RUNNING, lnurl: 'unreachable' }, SCAN_ADDRESS);
    await expect(view.getByTestId('passkey-spark-device-error')).toContainText(
      "The wallet could not reach the receiver's server.",
    );
    await shot(page, 'passkey-scan-address-unreachable.png');
  });
});

// OpenCryptoPay (wallet-api's feature openCryptoPay, on in this case's config): the payment of a link as wallet-api
// answers it, with every method of the link. The Bitcoin review is a real PSBT the package verifies.
test.describe('Passkey OpenCryptoPay states', () => {
  const OCP_ID = '4b7d2c9e-1f3a-4c58-9e6b-7a8c9d0e1f2a';
  const SENT_TXID = 'ab'.repeat(32);
  const ON_CHAIN = {
    address: SEND_DESTINATION,
    amountSats: 50_000,
    minFeeRateSatPerVb: 1,
    txid: null as string | null,
    outcomeUnknown: false,
    recoverableAt: null as string | null,
  };
  const method = (id: string, family: string, patch: Record<string, unknown> = {}): Record<string, unknown> => ({
    id,
    family,
    network: family === 'spark' ? 'Lightning' : 'Bitcoin',
    assetId: 'BTC',
    symbol: 'BTC',
    decimals: 8,
    amount: '50000',
    available: true,
    reason: null,
    ...patch,
  });
  const ocpPayment = (patch: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: OCP_ID,
    status: 'offered',
    errorCode: null,
    link: SCAN_PAY_LINK.normalized,
    merchant: { displayName: 'Café Paradeplatz', recipientName: 'Café Paradeplatz AG' },
    description: null,
    requested: { currency: 'CHF', amount: '36.25' },
    quote: { id: 'quote-1', expiresAt: '2026-12-01T10:10:00.000Z' },
    methods: [method('lightning', 'spark'), method('bitcoin', 'bitcoin')],
    selectedMethodId: null,
    amountChanged: false,
    lightning: null,
    bitcoin: null,
    createdAt: '2026-12-01T10:05:00.000Z',
    updatedAt: '2026-12-01T10:05:00.000Z',
    ...patch,
  });
  const onChain = (status: string, patch: Partial<typeof ON_CHAIN> = {}): Record<string, unknown> =>
    ocpPayment({ status, selectedMethodId: 'bitcoin', bitcoin: { ...ON_CHAIN, ...patch } });
  // As wallet-api does, a read with `waitSeconds` is held while the payment is on its way; the view reads without a pause.
  const isHeld = (route: Route, payment: Record<string, unknown>): boolean =>
    payment.status === 'submitted' && Number(new URL(route.request().url()).searchParams.get('waitSeconds')) > 0;

  // The view of the link, whose payment wallet-api answers on every route; 'hold' answers nothing. The page's clock
  // stands still, so the time left does not move. `refusal` is wallet-api's refusal of the prepare.
  async function openOcp(
    page: Page,
    payment: Record<string, unknown> | 'hold',
    refusal?: Record<string, unknown>,
  ): Promise<Locator> {
    await page.clock.setFixedTime(new Date('2026-12-01T10:05:55.000Z'));
    await openSparkWallet(page, SPARK_RUNNING, {
      config: { ...SPARK_CHECK_ON, features: { destinationCheck: true, openCryptoPay: true } },
      destination: { ...SCAN_PAY_LINK, openCryptoPay: true },
    });
    await page.route('**/v1/wallet/open-crypto-pay/payments**', (route) => {
      if (payment === 'hold' || isHeld(route, payment)) return undefined;
      return fulfillJson(route, payment, Number(payment.statusCode ?? 200));
    });
    await page.route('**/v1/wallet/open-crypto-pay/payments/*/prepare', (route) =>
      refusal
        ? fulfillJson(route, refusal, Number(refusal.statusCode))
        : fulfillJson(
            route,
            {
              ...preparedPayment(JSON.stringify({ ...route.request().postDataJSON(), destination: SEND_DESTINATION })),
              paymentId: OCP_ID,
              // The payment of a link cannot be replaced; the package refuses any other answer.
              rbf: false,
            },
            201,
          ),
    );
    await enterDestination(page, SCAN_LINK);
    const view = page.getByTestId('passkey-send-ocp');
    await expect(view).toBeVisible();
    await expectBarTop(page);
    return view;
  }

  test('shows the progress while wallet-api reads the link', async ({ page }) => {
    const view = await openOcp(page, 'hold');
    await expect(view.getByTestId('passkey-ocp-progress')).toHaveText('Looking up the payment request…');
    await shot(page, 'passkey-ocp-looking.png');
  });

  test('says when the merchant has not answered yet', async ({ page }) => {
    const view = await openOcp(page, ocpPayment({ status: 'resolving' }));
    await expect(view.getByRole('button', { name: 'Keep waiting', exact: true })).toBeVisible();
    await shot(page, 'passkey-ocp-slow.png');
  });

  test('offers every way to pay with merchant, amount and time left', async ({ page }) => {
    const view = await openOcp(page, ocpPayment());
    await expect(view.getByTestId('passkey-ocp-method')).toHaveCount(2);
    await expect(view.getByRole('timer')).toHaveText('Valid for 4:05');
    await shot(page, 'passkey-ocp-offer.png');
  });

  test('says that the amount changed and why a method is not available', async ({ page }) => {
    const methods = [
      method('lightning', 'spark', { available: false, reason: 'providerUnavailable' }),
      method('bitcoin', 'bitcoin', { available: false, reason: 'networkOff' }),
    ];
    const view = await openOcp(page, ocpPayment({ amountChanged: true, methods }));
    await expect(view.getByTestId('passkey-ocp-changed')).toBeVisible();
    await expect(view.getByText('Not available from the merchant right now', { exact: true })).toBeVisible();
    await shot(page, 'passkey-ocp-offer-changed.png');
  });

  test('offers only a new offer once it ran out', async ({ page }) => {
    const quote = { id: 'quote-1', expiresAt: '2026-12-01T10:05:00.000Z' };
    const view = await openOcp(page, ocpPayment({ quote }));
    await expect(view.getByRole('button', { name: 'Get a new offer', exact: true })).toBeVisible();
    await shot(page, 'passkey-ocp-offer-expired.png');
  });

  test('shows the review of the payment on the Bitcoin network', async ({ page }) => {
    const view = await openOcp(page, onChain('ready'));
    await expect(view.getByTestId('passkey-ocp-review')).toContainText(SEND_DESTINATION);
    await expect(view.getByRole('button', { name: 'Confirm and send', exact: true })).toBeEnabled();
    await shot(page, 'passkey-ocp-review.png');
  });

  // As for a Lightning payment: the page scrolls to the last button, nothing of the payment is cut off.
  test('scrolls to the end of the review after the window got smaller', async ({ page }) => {
    const view = await openOcp(page, onChain('ready'));
    await expect(view.getByRole('button', { name: 'Confirm and send', exact: true })).toBeEnabled();
    const last = view.getByRole('button', { name: 'Back', exact: true });
    await page.setViewportSize({ width: 390, height: 400 });
    await expect(last).not.toBeInViewport();
    await page.mouse.move(195, 200);
    await expect(async () => {
      await page.mouse.wheel(0, 2000);
      await expect(last).toBeInViewport({ ratio: 1, timeout: 500 });
    }).toPass({ timeout: 10_000 });
  });

  test('offers only a new offer once it ran out during the review', async ({ page }) => {
    const view = await openOcp(page, onChain('ready'));
    await expect(view.getByRole('button', { name: 'Confirm and send', exact: true })).toBeEnabled();
    await page.clock.setFixedTime(new Date('2026-12-01T10:10:01.000Z'));
    await expect(view.getByRole('button', { name: 'Get a new offer', exact: true })).toBeVisible();
    await expect(view.getByTestId('passkey-ocp-expired')).toBeVisible();
    await expect(view.getByRole('button', { name: 'Confirm and send', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-ocp-review-expired.png');
  });

  test('offers another way to pay when the payment cannot be prepared', async ({ page }) => {
    const view = await openOcp(page, onChain('ready'), {
      statusCode: 422,
      code: 'InsufficientFunds',
      message: 'InsufficientFunds',
      userMessage: 'Your balance is not enough for this payment and its network fee.',
      retryable: false,
    });
    await expect(view.getByRole('alert')).toContainText('Your balance is not enough for this payment');
    await expect(view.getByRole('button', { name: 'Choose another way to pay', exact: true })).toBeVisible();
    await shot(page, 'passkey-ocp-error-other.png');
  });

  // The device really signs the fixture's transaction; wallet-api's fixture then refuses to take it for now.
  test('offers to hand the same signed payment in again while wallet-api did not take it', async ({ page }) => {
    const view = await openOcp(page, onChain('ready'));
    await page.route('**/v1/wallet/open-crypto-pay/payments/*/submit', (route) =>
      fulfillJson(
        route,
        {
          statusCode: 409,
          code: 'PaymentUnresolved',
          message: 'PaymentUnresolved',
          userMessage: 'Another payment is still being sent.',
          retryable: true,
        },
        409,
      ),
    );
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(view.getByTestId('passkey-ocp-unsent')).toContainText('Try again submits this same payment again.');
    await shot(page, 'passkey-ocp-unsent.png');
  });

  test('prepares a payment again that can no longer be sent', async ({ page }) => {
    const view = await openOcp(page, onChain('ready'));
    const answer = { statusCode: 410, code: 'PrepareExpired', message: 'PrepareExpired', retryable: false };
    await page.route('**/v1/wallet/open-crypto-pay/payments/*/submit', (route) =>
      fulfillJson(route, { ...answer, userMessage: 'This payment can no longer be sent.' }, 410),
    );
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(view.getByTestId('passkey-ocp-prepared-again')).toContainText(
      'This payment had to be prepared again. Nothing was sent. Check it and confirm again.',
    );
    await expect(view.getByRole('button', { name: 'Confirm and send', exact: true })).toBeEnabled();
    await shot(page, 'passkey-ocp-prepared-again.png');
  });

  // The network had taken the transaction and now refuses it: it may still be confirmed, so nothing here pays again.
  test('offers no second payment for one that may still be confirmed', async ({ page }) => {
    const view = await openOcp(page, onChain('ready'));
    await page.route('**/v1/wallet/open-crypto-pay/payments/*/submit', (route) =>
      fulfillJson(
        route,
        {
          statusCode: 422,
          code: 'BroadcastRejected',
          reason: 'refusedAfterSent',
          message: 'BroadcastRejected',
          userMessage:
            'The Bitcoin network had accepted this payment and now refuses it. It may still be confirmed. Please check the status in the history.',
          retryable: false,
        },
        422,
      ),
    );
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(view.getByTestId('passkey-ocp-out')).toContainText('It may still be confirmed.');
    await expect(view.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
    await expect(view.getByRole('button', { name: 'Choose another way to pay', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-ocp-out.png');
  });

  test('shows the review of taking the bitcoin back', async ({ page }) => {
    // @dfx.swiss/wallet takes coins back only from a payment it proves: wallet-api sends it signed, and the fee stays
    // within the rate the recovery asks for (fast of DESK_FEES, 3 sat/vB for 110 vB).
    const original = cancelledPayment(deskReceiveAddress(1));
    const txid = original.getId();
    const payment = onChain('submitted', { txid, outcomeUnknown: true, recoverableAt: '2026-12-01T10:00:00.000Z' });
    const view = await openOcp(page, payment);
    await page.route('**/v1/wallet/open-crypto-pay/payments/*/recover/prepare', (route) => {
      const { changeAddress } = route.request().postDataJSON();
      const prepared = preparedCancel(txid, String(changeAddress), original.toHex(), { fee: 330, feeRate: 3 });
      return fulfillJson(route, { ...prepared, paymentId: OCP_ID, amount: prepared.refund }, 201);
    });
    await view.getByRole('button', { name: 'Take the bitcoin back', exact: true }).click();
    await expect(view.getByTestId('passkey-ocp-review')).toContainText(
      'Your bitcoin goes back to an address of your own wallet.',
    );
    await expect(view.getByRole('button', { name: 'Confirm and send', exact: true })).toBeEnabled();
    await shot(page, 'passkey-ocp-recover-review.png');
  });

  // wallet-api refuses a step of the recovery: its preparation, or the signed transaction for now.
  async function refuseRecovery(page: Page, step: 'prepare' | 'submit', refusal: Record<string, unknown>) {
    const txid = 'ab'.repeat(32);
    const payment = onChain('submitted', { txid, outcomeUnknown: true, recoverableAt: '2026-12-01T10:00:00.000Z' });
    const view = await openOcp(page, payment);
    await page.route('**/v1/wallet/open-crypto-pay/payments/*/recover/prepare', (route) => {
      if (step === 'prepare') return fulfillJson(route, refusal, Number(refusal.statusCode));
      const prepared = preparedCancel(txid, String(route.request().postDataJSON().changeAddress));
      return fulfillJson(route, { ...prepared, paymentId: OCP_ID, amount: prepared.refund }, 201);
    });
    await page.route('**/v1/wallet/open-crypto-pay/payments/*/recover/submit', (route) =>
      fulfillJson(route, refusal, Number(refusal.statusCode)),
    );
    await view.getByRole('button', { name: 'Take the bitcoin back', exact: true }).click();
    return view;
  }

  test('says that the bitcoin could not be taken back', async ({ page }) => {
    const view = await refuseRecovery(page, 'prepare', {
      statusCode: 409,
      code: 'OpenCryptoPayNotRecoverable',
      message: 'OpenCryptoPayNotRecoverable',
      userMessage: 'The bitcoin of this payment cannot be taken back right now.',
      retryable: false,
    });
    await expect(view.getByTestId('passkey-ocp-error')).toContainText('Your bitcoin could not be taken back');
    await shot(page, 'passkey-ocp-recover-failed.png');
  });

  test('offers to hand the same signed recovery in again while wallet-api did not take it', async ({ page }) => {
    const view = await refuseRecovery(page, 'submit', {
      statusCode: 409,
      code: 'PaymentUnresolved',
      message: 'PaymentUnresolved',
      userMessage: 'Another payment is still being sent.',
      retryable: true,
    });
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(view.getByTestId('passkey-ocp-unsent')).toContainText('submits the same transaction again.');
    await shot(page, 'passkey-ocp-recover-unsent.png');
  });

  // After a reload the text of the link is gone: the page of the transaction leads back to its payment.
  async function openSentPayment(page: Page, answer: (route: Route) => unknown): Promise<Locator> {
    const sent = { ...deskOutgoing(SENT_TXID, 'broadcast'), openCryptoPayId: OCP_ID };
    await openLoadedWallet(page, {
      config: { ...DESK_CONFIG, features: { openCryptoPay: true } },
      account: { outgoing: [sent] },
    });
    await page.route('**/v1/wallet/open-crypto-pay/payments/**', answer);
    await navigateInApp(page, `/wallet/tx/${SENT_TXID}?feature=Passkey`);
    const reopen = page.getByRole('button', { name: 'Show the state of this payment', exact: true });
    await reopen.scrollIntoViewIfNeeded();
    return reopen;
  }

  test('says that the outcome is not known while the state of a sent payment is read', async ({ page }) => {
    const reopen = await openSentPayment(page, () => undefined);
    await reopen.click();
    await expect(page.getByTestId('passkey-ocp-working')).toContainText('Its outcome is not known yet.');
    await expect(page.getByTestId('passkey-ocp-progress')).toHaveText('Checking the state of your payment…');
    // One way back, at the top left.
    await expect(page.getByRole('button', { name: 'Back', exact: true })).toHaveCount(1);
    await shot(page, 'passkey-tx-ocp-reading.png');
  });

  test('leads from the page of a transaction to the state of its payment', async ({ page }) => {
    const payment = onChain('submitted', { txid: SENT_TXID });
    const reopen = await openSentPayment(page, (route) =>
      isHeld(route, payment) ? undefined : fulfillJson(route, payment),
    );
    await expect(reopen).toBeInViewport();
    await shot(page, 'passkey-tx-ocp-reopen.png');
    await reopen.click();
    await expect(page.getByTestId('passkey-ocp-sending')).toContainText('Your payment is being sent…');
    await shot(page, 'passkey-tx-ocp-reopened.png');
  });

  test("shows wallet-api's sentence when the link cannot be read", async ({ page }) => {
    const view = await openOcp(page, {
      statusCode: 429,
      code: 'OpenCryptoPayRateLimited',
      message: 'OpenCryptoPayRateLimited',
      userMessage: 'Too many payment requests were looked up. Please try again in a minute.',
      retryable: true,
    });
    await expect(view.getByRole('alert')).toContainText('Please try again in a minute.');
    await shot(page, 'passkey-ocp-refused.png');
  });

  const states: [string, Record<string, unknown>, string][] = [
    ['sending', onChain('submitted', { txid: 'ab'.repeat(32) }), 'Your payment is being sent…'],
    [
      'unknown',
      onChain('submitted', { outcomeUnknown: true, recoverableAt: '2026-12-01T11:00:00.000Z' }),
      'you can take your bitcoin back from',
    ],
    [
      'recoverable',
      onChain('submitted', { outcomeUnknown: true, recoverableAt: '2026-12-01T10:00:00.000Z' }),
      'Take the bitcoin back',
    ],
    ['paid', onChain('accepted', { txid: 'ab'.repeat(32) }), 'Paid to Café Paradeplatz'],
    [
      'missing',
      onChain('accepted', { txid: 'ab'.repeat(32), recoverableAt: '2026-12-01T10:00:00.000Z' }),
      'it has not reached the Bitcoin network',
    ],
    ['recovered', onChain('recovered', { txid: 'cd'.repeat(32) }), 'Your bitcoin is back in your wallet.'],
    ['rejected', onChain('rejected'), 'The merchant did not accept this payment'],
    ['already-paid', ocpPayment({ status: 'failed', errorCode: 'alreadyPaid' }), 'has already been paid'],
  ];
  for (const [name, payment, sentence] of states) {
    test(`shows the state ${name} of a payment`, async ({ page }) => {
      const view = await openOcp(page, payment);
      await expect(view).toContainText(sentence);
      await shot(page, `passkey-ocp-${name}.png`);
    });
  }
});

// The unfinished Lightning payments are what wallet-api lists (GET /v1/wallet/spark/sends, here the list of the
// handbook's fixed Spark session); nothing about a payment is read from the browser.
test.describe('Passkey unfinished Lightning payment states', () => {
  // One of each: a signed send (only checked), a prepared one with its request id (continue or decline) and a
  // prepared one without a request id (decline or scan the code again: the package lists a send this device holds no
  // code of without its request id).
  const THREE = [
    openSend({
      id: 'a1e4c0d5-5b7f-4f43-b1de-6c2a9d7e0b01',
      status: 'publishing',
      signedAt: '2026-12-01T10:00:05.000Z',
    }),
    openSend({ amountSats: 14481, amountFiat: { amount: '10.50', currency: 'chf' } }),
    openSend({ id: 'c1e4c0d5-5b7f-4f43-b1de-6c2a9d7e0b03', clientRequestId: null, amountSats: null }),
  ];

  async function openList(page: Page, fixture: SparkFixture, options: DeskRouteOptions = {}): Promise<Locator> {
    await openSparkWallet(page, fixture, { config: SPARK_CHECK_ON, ...options });
    await page.getByTestId('passkey-spark-open-hint').getByRole('button', { name: 'Show', exact: true }).click();
    const list = page.getByTestId('passkey-spark-open-sends');
    await expect(list).toBeVisible();
    return list;
  }

  test('says on the wallet home that a Lightning payment is unfinished', async ({ page }) => {
    await openSparkWallet(page, { ...SPARK_RUNNING, openSends: [openSend()] }, { config: SPARK_CHECK_ON });
    await expect(page.getByTestId('passkey-spark-open-hint')).toContainText('A Lightning payment is unfinished');
    await shot(page, 'passkey-spark-home-unfinished.png');
  });

  test('says the same on the camera page of Send', async ({ page }) => {
    await openSparkWallet(page, { ...SPARK_RUNNING, openSends: [openSend()] }, { config: SPARK_CHECK_ON });
    await chooseDeskAction(page, 'Send');
    await expect(page.getByTestId('passkey-send-scan-notice').getByTestId('passkey-spark-open-hint')).toContainText(
      'A Lightning payment is unfinished',
    );
    await expect(page.getByTestId('passkey-send-scan-notice')).toHaveCSS('margin-bottom', '16px');
    await shot(page, 'passkey-lightning-open-hint.png');
  });

  test('lists the unfinished payments with what can be done with each', async ({ page }) => {
    const list = await openList(page, { ...SPARK_RUNNING, openSends: THREE });
    await expect(list.getByTestId('passkey-spark-open-send')).toHaveCount(3);
    await expect(list.getByRole('button', { name: 'Check this payment', exact: true })).toHaveCount(1);
    await expect(list.getByRole('button', { name: 'Continue this payment', exact: true })).toHaveCount(1);
    await expect(list.getByRole('button', { name: 'Decline this payment', exact: true })).toHaveCount(2);
    await expect(list.getByRole('button', { name: 'Scan the code again', exact: true })).toHaveCount(1);
    await expect(list).toContainText('this device does not hold the code it was started with');
    await shot(page, 'passkey-lightning-open-list.png');
  });

  // Security review A1: wallet-api lists a payment this device signed before as unsigned again; the package lists it
  // decline-only with `deviceSigned`, and the page warns that the earlier payment may still complete.
  test('warns for a payment this device signed before, and never offers to continue it', async ({ page }) => {
    const list = await openList(page, {
      ...SPARK_RUNNING,
      openSends: [openSend({ clientRequestId: null, deviceSigned: true })],
    });
    const entry = list.getByTestId('passkey-spark-open-send');
    await expect(entry).toHaveAttribute('data-device-signed', 'true');
    await expect(entry).toContainText('This device already signed this payment, and it may still complete.');
    await expect(entry.getByRole('button', { name: 'Continue this payment', exact: true })).toHaveCount(0);
    await expect(entry.getByRole('button', { name: 'Scan the code again', exact: true })).toBeVisible();
    await shot(page, 'passkey-lightning-open-signed.png');
  });

  test('shows the empty list after the last unfinished payment was declined', async ({ page }) => {
    const list = await openList(page, {
      ...SPARK_RUNNING,
      openSends: [openSend({ clientRequestId: null })],
      decline: 'closes',
    });
    await list.getByRole('button', { name: 'Decline this payment', exact: true }).click();
    await expect(list.getByRole('status')).toHaveText('No Lightning payment is unfinished.');
    await shot(page, 'passkey-lightning-open-none.png');
  });

  test('says that the list could not be updated when wallet-api refuses the decline', async ({ page }) => {
    const list = await openList(page, { ...SPARK_RUNNING, openSends: [openSend()], decline: 'refused' });
    await list.getByRole('button', { name: 'Decline this payment', exact: true }).click();
    await expect(list.getByRole('alert')).toContainText('The unfinished payments could not be updated.');
    await shot(page, 'passkey-lightning-open-failed.png');
  });

  // A send whose network wallet-api does not offer (`networks`, by the kind it stored) is never taken up again: only
  // checking a signed one and declining a prepared one stay. Desktop.
  test('says that Lightning is not available on an unfinished Lightning payment where only Spark is offered', async ({
    page,
  }) => {
    const list = await openList(
      page,
      { ...SPARK_RUNNING, openSends: [openSend()] },
      { config: sparkNetworks(...GATE_BITCOIN, 'Spark') },
    );
    await page.setViewportSize(DESKTOP);
    const entry = list.getByTestId('passkey-spark-open-send');
    await expect(entry).toHaveAttribute('data-refused', 'Lightning');
    await expect(entry).toContainText('Lightning is not available for this wallet right now.');
    await expect(entry.getByRole('button', { name: 'Continue this payment', exact: true })).toHaveCount(0);
    // The secondary buttons have the glass surface, on the layer below their text.
    for (const name of ['Decline this payment', 'Back']) {
      const button = list.getByRole('button', { name, exact: true });
      await expect(button).toBeVisible();
      expect(await button.evaluate((node) => getComputedStyle(node, '::after').backgroundImage)).toContain('gradient');
    }
    await shot(page, 'passkey-lightning-open-refused-desktop.png');
  });

  // A payment taken up from the list (no destination, so the send view stays whatever the networks say) ends open: the
  // invoice already has a send on its way, and following it reads it as not signed yet. Then wallet-api switches
  // Lightning off; the refresh on focus of the live updates (switch walletLiveUpdates, passkey-live.ts) reads the config
  // again in the background, and the end of the send no longer offers to continue it. Desktop.
  test('says that Lightning is not available at the end of a payment that stayed open once Lightning was switched off', async ({
    page,
  }) => {
    const list = await openList(
      page,
      { ...SPARK_RUNNING, send: 'open', follow: 'open', openSends: [openSend()] },
      { config: sparkNetworks(...GATE_BITCOIN, 'Spark', 'Lightning') },
    );
    await page.setViewportSize(DESKTOP);
    await list.getByRole('button', { name: 'Continue this payment', exact: true }).click();
    await page.getByRole('button', { name: 'Show the payment that is on its way', exact: true }).click();
    const done = page.getByTestId('passkey-spark-send-done');
    await expect(done).toHaveAttribute('data-outcome', 'open');
    await expect(done.getByRole('button', { name: 'Continue this payment', exact: true })).toBeVisible();

    await page.route(
      (url) => url.pathname.endsWith('/wallet/config'),
      (route) =>
        route.request().method() === 'GET'
          ? fulfillJson(route, deskConfig(sparkNetworks(...GATE_BITCOIN, 'Spark')))
          : route.fallback(),
    );
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(done).toHaveAttribute('data-refused', 'Lightning');
    await expect(done.getByRole('status')).toHaveText('Lightning is not available for this wallet right now.');
    await expect(done.getByRole('button', { name: 'Check again', exact: true })).toBeVisible();
    await expect(done.getByRole('button', { name: 'Continue this payment', exact: true })).toHaveCount(0);
    await shot(page, 'passkey-lightning-open-send-refused-desktop.png');
  });

  // The same payment whose follow names the amount and fee wallet-api stored: they stand next to its state and the
  // offer to continue it, before anything about Lightning changes. Desktop.
  test('shows the stored amount and fee of a payment that stayed open, with Continue this payment', async ({
    page,
  }) => {
    const list = await openList(
      page,
      { ...SPARK_RUNNING, send: 'open', follow: 'open-figures', openSends: [openSend()] },
      { config: sparkNetworks(...GATE_BITCOIN, 'Spark', 'Lightning') },
    );
    await page.setViewportSize(DESKTOP);
    await list.getByRole('button', { name: 'Continue this payment', exact: true }).click();
    await page.getByRole('button', { name: 'Show the payment that is on its way', exact: true }).click();
    const done = page.getByTestId('passkey-spark-send-done');
    await expect(done).toHaveAttribute('data-outcome', 'open');
    await expect(done.getByText('21000 sats', { exact: true })).toBeVisible();
    await expect(done.getByText('12 sats', { exact: true })).toBeVisible();
    await expect(done.getByRole('button', { name: 'Continue this payment', exact: true })).toBeVisible();
    await shot(page, 'passkey-lightning-open-send-figures-desktop.png');
  });

  // A signed payment this view did not confirm, checked from the list: the package follows it by its id alone (the
  // follow of the fixture never ends), so its receiver and figures stay grey bars with Sending… in the place of the
  // confirm button, and after about ten seconds the long line, never that nothing was sent.
  for (const long of [false, true]) {
    test(`shows a payment checked from the list with its figures not known yet${long ? ' after ten seconds' : ''}`, async ({
      page,
    }) => {
      if (long) await page.clock.install();
      const list = await openList(page, { ...SPARK_RUNNING, openSends: [THREE[0]] });
      await list.getByRole('button', { name: 'Check this payment', exact: true }).click();
      const payment = page.getByTestId('passkey-spark-send-payment');
      await expect(payment.getByTestId('passkey-spark-send-sending')).toHaveText('Sending…');
      await expect(payment.getByTestId('passkey-spark-unknown').first()).toBeVisible();
      await expect(payment.getByText('sats')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Confirm and send', exact: true })).toHaveCount(0);
      if (long) {
        await page.clock.runFor(10_000);
        await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText('This is taking longer than usual.');
      }
      await shot(page, `passkey-lightning-check-following${long ? '-long' : ''}.png`);
    });
  }
});

// The passkey confirmation of a Lightning payment while wallet-api's transactionPasskeyConfirmation is on: the Spark
// session of the handbook names it (`passkey` of its send), the click opens the prompt. These shots prove neither an
// assertion wallet-api would accept nor a payment.
test.describe('Passkey confirmation of a Lightning payment states', () => {
  test('asks to confirm a Lightning payment with the passkey after Confirm and send', async ({ page }) => {
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'sats', passkey: 'hold' } });
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-verifying')).toHaveText('Confirm with your passkey…');
    await shot(page, 'passkey-lightning-passkey-prompt.png');
  });

  test('says after about ten seconds of the passkey prompt that it takes longer, never that nothing was sent', async ({
    page,
  }) => {
    await page.clock.install();
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'sats', passkey: 'hold' } });
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-verifying')).toContainText('Confirm with your passkey…');
    await page.clock.runFor(10_000);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText('This is taking longer than usual.');
    await shot(page, 'passkey-lightning-passkey-prompt-long.png');
  });

  test('says that the passkey was not confirmed for a Lightning payment, with Try again', async ({ page }) => {
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'sats', passkey: 'declined' } });
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-failed')).toContainText(
      'The passkey was not confirmed. Nothing was sent.',
    );
    await shot(page, 'passkey-lightning-passkey-declined.png');
  });

  test('says that the passkey could not be verified when wallet-api refuses its answer', async ({ page }) => {
    const view = await startLightning(page, { ...SPARK_RUNNING, send: { prepared: 'sats', passkey: 'not-verified' } });
    await view.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-failed')).toContainText(
      'Your passkey could not be verified. Nothing was sent or changed.',
    );
    await shot(page, 'passkey-lightning-passkey-not-verified.png');
  });
});

// The referral page of the wallet (switch walletReferral, on in test.json, which this gate builds with): the referral
// link and the invitations of the account page in the wallet. The DFX API answers the wallet's sign-in, the user, its
// ref data and its recommendations with fixtures of invented people, e-mail addresses under example.com and the default
// code 000-000, which belongs to nobody. These shots prove no answer of the DFX API; the full-stack spec
// e2e-stack/specs/passkey-referral.spec.ts runs the page against the API.
type ReferralFixture = {
  level?: number;
  code?: boolean;
  recommendations?: Record<string, unknown>[];
  failRef?: boolean;
  // GET /v2/user/ref gets no answer, so the page keeps its loading outline.
  holdRef?: boolean;
  // A Confirm is refused with the DFX API's message for an account below KYC level 50.
  failConfirm?: boolean;
  // The wallet's DFX sign-in (POST /v1/auth) gets no answer, or is refused.
  holdAuth?: boolean;
  failAuth?: boolean;
  // A Confirm or a new invitation gets no answer, so its button stays busy.
  holdConfirm?: boolean;
  holdCreate?: boolean;
};

const REFERRAL_DATA = {
  code: '000-000',
  commission: 0.0025,
  volume: 65000,
  credit: 162.5,
  paidCredit: 120,
  userCount: 7,
  activeUserCount: 4,
};
const REFERRAL_EXPIRY = '2027-01-31T00:00:00.000Z';
const REFERRAL_REQUEST = {
  id: 9,
  type: 'Request',
  status: 'Pending',
  method: 'Mail',
  name: 'Mira Beispiel',
  mail: 'mira.beispiel.with.a.long.address@example.com',
  expirationDate: REFERRAL_EXPIRY,
};
const REFERRAL_INVITATIONS = [
  {
    id: 8,
    type: 'Invitation',
    status: 'Created',
    method: 'RecommendationCode',
    name: 'Erika Example-Mustermann von Beispielhausen',
    mail: 'erika.example@example.com',
    code: '000-000',
    expirationDate: REFERRAL_EXPIRY,
  },
  { id: 7, type: 'Invitation', status: 'Pending', method: 'Mail', name: 'Tim Probe', expirationDate: REFERRAL_EXPIRY },
  {
    id: 6,
    type: 'Invitation',
    status: 'Completed',
    method: 'Mail',
    name: 'Jonas Test',
    expirationDate: REFERRAL_EXPIRY,
  },
  { id: 5, type: 'Invitation', status: 'Expired', method: 'Mail', name: 'Lea Muster', expirationDate: REFERRAL_EXPIRY },
  {
    id: 4,
    type: 'Invitation',
    status: 'Rejected',
    method: 'Mail',
    name: 'Noah Beispiel',
    expirationDate: REFERRAL_EXPIRY,
  },
];

async function installReferral(page: Page, fixture: ReferralFixture = {}): Promise<void> {
  let address = '';
  await page.route(/\/v[12]\//, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path.endsWith('/wallet/dfx-link')) {
      return fulfillJson(route, { state: 'active', linkedAt: null, lastSyncAt: null, lastError: null });
    }
    if (path.startsWith('/v1/wallet/')) return route.fallback();
    if (method === 'GET' && path === '/v1/auth/signMessage') {
      address = url.searchParams.get('address') ?? '';
      return fulfillJson(route, { message: `${DFX_LOGIN_TEXT}${address}`, blockchains: ['BitcoinRegtest'] });
    }
    if (method === 'POST' && path === '/v1/auth') {
      if (fixture.holdAuth) return;
      if (fixture.failAuth) return fulfillJson(route, { statusCode: 503, message: 'Service Unavailable' }, 503);
      const body = (request.postDataJSON() ?? {}) as { address?: string };
      return fulfillJson(route, { accessToken: unsignedDfxToken(body.address ?? address) }, 201);
    }
    if (method === 'GET' && path === '/v2/user') {
      return fulfillJson(route, {
        ...dfxUser(address),
        kyc: { level: fixture.level ?? 50, status: 'Completed', hash: '' },
        // as the DFX API derives it (customer-kyc-access.ts of DFXswiss/backend: recommendations from level 50)
        capabilities: { canRecommend: (fixture.level ?? 50) >= 50 },
      });
    }
    if (method === 'GET' && path === '/v2/user/ref') {
      if (fixture.holdRef) return;
      if (fixture.failRef) return fulfillJson(route, { statusCode: 503, message: 'Service Unavailable' }, 503);
      return fulfillJson(route, fixture.code === false ? { ...REFERRAL_DATA, code: undefined } : REFERRAL_DATA);
    }
    if (method === 'GET' && path === '/v1/recommendation') {
      return fulfillJson(route, fixture.recommendations ?? [REFERRAL_REQUEST, ...REFERRAL_INVITATIONS]);
    }
    if (method === 'POST' && path === '/v1/recommendation') {
      if (fixture.holdCreate) return;
      return fulfillJson(route, { statusCode: 400, message: 'Trade history required', error: 'Bad Request' }, 400);
    }
    if (method === 'PUT' && /^\/v1\/recommendation\/\d+\/confirm$/.test(path)) {
      if (fixture.holdConfirm) return;
      if (fixture.failConfirm) {
        return fulfillJson(route, { statusCode: 400, message: 'Missing KYC', error: 'Bad Request' }, 400);
      }
    }
    // What the app's DFX contexts load after every sign-in, as installDfxLink answers it. The asset context of
    // @dfx.swiss/react catches no failure of its load, so a refused GET /v1/asset would end as an uncaught error.
    if (method === 'GET' && path === '/v1/asset') {
      return fulfillJson(route, [
        { ...BTC, id: 334, uniqueName: 'BitcoinRegtest/BTC', blockchain: 'BitcoinRegtest', buyable: false },
      ]);
    }
    if (method === 'GET' && path === '/v1/fiat') return fulfillJson(route, [CHF, EUR]);
    if (method === 'GET' && path === '/v1/bankAccount') return fulfillJson(route, []);
    if (method === 'POST' && path === '/v1/log/clientError') return route.fulfill({ status: 204, body: '' });
    return fulfillJson(route, { statusCode: 404, message: 'No fixture' }, 404);
  });
}

async function openReferral(page: Page, size: { width: number; height: number }, fixture: ReferralFixture = {}) {
  await openWallet(page);
  await installReferral(page, fixture);
  await page.setViewportSize(size);
  await navigateInApp(page, '/wallet/referral');
  return region(page, 'Recommendations');
}

// Create Invitation is a page of its own, not a dialog over the recommendations.
async function openInvitation(page: Page, referral: Locator): Promise<Locator> {
  await referral.getByRole('button', { name: 'Create Invitation' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Create Invitation');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  return region(page, 'Create Invitation');
}

for (const [suffix, size] of [
  ['', MOBILE],
  ['-desktop', DESKTOP],
] as const) {
  test.describe(`Passkey referral page${suffix}`, () => {
    test('shows the settings with the referral row right below the passkey tile', async ({ page }) => {
      await openWallet(page);
      await page.setViewportSize(size);
      await page.getByRole('button', { name: 'Settings' }).click();
      const settings = page.getByRole('dialog', { name: 'Settings' });
      await expect(settings.getByRole('button', { name: /^Recommendations/ })).toBeVisible();
      await shot(page, `passkey-referral-settings${suffix}.png`);
    });

    test('shows the referral link, the requests and the invitations', async ({ page }) => {
      const referral = await openReferral(page, size);
      await expect(referral.getByRole('button', { name: 'Create Invitation' })).toBeVisible();
      if (size === MOBILE) expect((await referral.getByTestId('wallet-referral').boundingBox())?.x).toBe(16);
      await expect(referral.getByText('Mira Beispiel', { exact: true })).toBeVisible();
      await shot(page, `passkey-referral-page${suffix}.png`);

      await referral.getByRole('button', { name: 'Your referral stats' }).click();
      await expect(referral.getByText('Active user count')).toBeVisible();
      await shot(page, `passkey-referral-stats${suffix}.png`);

      await referral.getByRole('button', { name: /^Erika Example/ }).click();
      await expect(referral.getByRole('button', { name: 'Copy code' })).toBeVisible();
      await shot(page, `passkey-referral-invitation${suffix}.png`);
    });

    test('shows the page without requests and invitations', async ({ page }) => {
      const referral = await openReferral(page, size, { recommendations: [] });
      await expect(referral.getByRole('button', { name: 'Create Invitation' })).toBeVisible();
      await expect(referral.getByText('Referral commission')).toBeVisible();
      await shot(page, `passkey-referral-empty${suffix}.png`);
    });

    test('shows Create Invitation first on a page without ref code and requests', async ({ page }) => {
      const referral = await openReferral(page, size, { code: false, recommendations: REFERRAL_INVITATIONS });
      await expect(referral.getByRole('button', { name: 'Create Invitation' })).toBeVisible();
      await expect(referral.getByRole('heading', { name: 'Your Invitations' })).toBeVisible();
      await expect(referral.getByText('Referral link')).toHaveCount(0);
      await shot(page, `passkey-referral-no-code${suffix}.png`);
    });

    test('shows the page with invitations and no requests', async ({ page }) => {
      const referral = await openReferral(page, size, { recommendations: REFERRAL_INVITATIONS });
      await expect(referral.getByRole('heading', { name: 'Your Invitations' })).toBeVisible();
      await expect(referral.getByRole('heading', { name: 'Pending Requests' })).toHaveCount(0);
      await expect(referral.getByText('Referral commission')).toBeVisible();
      await shot(page, `passkey-referral-no-requests${suffix}.png`);
    });

    test('shows the requests first on a page without ref code', async ({ page }) => {
      const referral = await openReferral(page, size, {
        code: false,
        recommendations: [REFERRAL_REQUEST, ...REFERRAL_INVITATIONS],
      });
      await expect(referral.getByRole('heading', { name: 'Pending Requests' })).toBeVisible();
      await expect(referral.getByText('Referral link')).toHaveCount(0);
      await expect(referral.getByRole('button', { name: 'Create Invitation' })).toBeVisible();
      await shot(page, `passkey-referral-no-code-requests${suffix}.png`);
    });

    test('shows the referral group alone for a ref code below KYC level 50', async ({ page }) => {
      const referral = await openReferral(page, size, { level: 20 });
      await expect(referral.getByText('Referral commission')).toBeVisible();
      await expect(referral.getByRole('button', { name: 'Create Invitation' })).toHaveCount(0);
      await shot(page, `passkey-referral-code-only${suffix}.png`);
    });

    test('shows a refused Confirm at its request', async ({ page }) => {
      const referral = await openReferral(page, size, { failConfirm: true });
      const request = referral.getByRole('region', { name: 'Mira Beispiel' });
      await request.getByRole('button', { name: 'Confirm' }).click();
      await expect(request.getByRole('alert')).toHaveText('For an invitation, your account must be verified first.');
      await shot(page, `passkey-referral-request-error${suffix}.png`);
    });

    test('shows the page while the wallet signs in to DFX', async ({ page }) => {
      const referral = await openReferral(page, size, { holdAuth: true });
      await expect(referral.getByText('Connecting to your DFX account…')).toBeVisible();
      await shot(page, `passkey-referral-connecting${suffix}.png`);
    });

    test('shows a failed DFX sign-in of the page with Try again', async ({ page }) => {
      const referral = await openReferral(page, size, { failAuth: true });
      await expect(referral.getByText('DFX could not be reached')).toBeVisible();
      await expect(referral.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(referral.getByTestId('wallet-referral-failed')).toHaveCount(0);
      await shot(page, `passkey-referral-signin-error${suffix}.png`);
    });

    test('shows a Confirm while the DFX API answers', async ({ page }) => {
      const referral = await openReferral(page, size, { holdConfirm: true });
      const request = referral.getByRole('region', { name: 'Mira Beispiel' });
      await request.getByRole('button', { name: 'Confirm' }).click();
      await expect(request.locator('button[aria-busy="true"]')).toBeVisible();
      await expect(referral.getByRole('button', { name: 'Create Invitation' })).toBeDisabled();
      await shot(page, `passkey-referral-request-busy${suffix}.png`);
    });

    test('shows the copied referral link', async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      const referral = await openReferral(page, size, { recommendations: [] });
      await referral.getByRole('button', { name: 'Copy referral link' }).click();
      await expect(referral.getByRole('button', { name: 'Copied' })).toBeVisible();
      await shot(page, `passkey-referral-copied${suffix}.png`);
    });

    test('shows that the referral link could not be copied', async ({ page }) => {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
        document.execCommand = () => false;
      });
      const referral = await openReferral(page, size, { recommendations: [] });
      await referral.getByRole('button', { name: 'Copy referral link' }).click();
      await expect(referral.getByRole('button', { name: 'Clipboard is not available.' })).toBeVisible();
      await shot(page, `passkey-referral-no-clipboard${suffix}.png`);
    });

    test('shows the invitation page with the errors of its fields', async ({ page }) => {
      const referral = await openReferral(page, size, { recommendations: [] });
      const invitation = await openInvitation(page, referral);
      await invitation.getByLabel('Name').focus();
      await invitation.getByLabel('Name').blur();
      await invitation.getByLabel('Email').fill('not-an-address');
      await invitation.getByLabel('Email').blur();
      await expect(invitation.getByRole('alert')).toHaveCount(2);
      for (const field of ['Name', 'Email']) {
        await expect(invitation.getByLabel(field)).toHaveCSS('border', '2px solid rgb(174, 68, 95)');
      }
      await shot(page, `passkey-referral-invite-fields${suffix}.png`);
    });

    test('shows the invitation page while the DFX API creates the invitation', async ({ page }) => {
      const referral = await openReferral(page, size, { recommendations: [], holdCreate: true });
      const invitation = await openInvitation(page, referral);
      await invitation.getByLabel('Name').fill('Erika Example');
      await invitation.getByLabel('Name').blur();
      await invitation.getByRole('button', { name: 'Create Invitation' }).click();
      await expect(invitation.locator('button[aria-busy="true"]')).toBeVisible();
      await expect(invitation.getByRole('button', { name: 'Back', exact: true })).toBeDisabled();
      await shot(page, `passkey-referral-invite-busy${suffix}.png`);
    });

    test('shows the loading outline in the order of the page', async ({ page }) => {
      const referral = await openReferral(page, size, { holdRef: true });
      await expect(referral.getByTestId('wallet-referral-loading')).toBeVisible();
      await shot(page, `passkey-referral-loading${suffix}.png`);
    });

    test('shows the hint of an account that is not verified yet', async ({ page }) => {
      const referral = await openReferral(page, size, { level: 20, code: false });
      const notice = referral.getByTestId('wallet-referral-not-verified');
      await expect(notice).toBeVisible();
      await expect(notice).toHaveCSS('padding-inline', '16px');
      await shot(page, `passkey-referral-not-verified${suffix}.png`);
    });

    test('shows a failed load with Try again', async ({ page }) => {
      const referral = await openReferral(page, size, { failRef: true });
      await expect(referral.getByRole('button', { name: 'Try again' })).toBeVisible();
      await shot(page, `passkey-referral-load-error${suffix}.png`);
    });

    test('shows the page to create an invitation, its refusal and the way back', async ({ page }) => {
      const referral = await openReferral(page, size, { recommendations: [] });
      const invitation = await openInvitation(page, referral);
      await expect(invitation.getByLabel('Name')).toBeVisible();
      if (size === MOBILE) {
        // The main button stands at the bottom of the screen, not right below the fields.
        const main = await invitation.getByRole('button', { name: 'Create Invitation' }).boundingBox();
        expect((main?.y ?? 0) + (main?.height ?? 0)).toBeGreaterThan(size.height * 0.75);
      }
      await shot(page, `passkey-referral-invite${suffix}.png`);

      await invitation.getByLabel('Name').fill('Erika Example');
      await invitation.getByLabel('Name').blur();
      await invitation.getByRole('button', { name: 'Create Invitation' }).click();
      await expect(invitation.getByRole('alert')).toHaveText(
        'For an invitation, you first need a purchase or sale with DFX.',
      );
      await shot(page, `passkey-referral-invite-error${suffix}.png`);

      // Back leads to the recommendations, not out of them.
      await invitation.getByRole('button', { name: 'Back', exact: true }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Recommendations');
      await expect(referral.getByRole('button', { name: 'Create Invitation' })).toBeVisible();
    });
  });
}

// The wallet's own identity verification page /wallet/kyc (switch walletKyc, on in test.json): the frame while the wallet
// signs in to DFX and after that sign-in failed, and the app's KYC flow inside it in each state a visitor sees there: the
// status with Start, the contact step, the question whether the mail is right, the hint of the confirmation mail of an
// account merge, the hint of a step that needs two-factor authentication, and the completed status with Continue. The
// DFX API answers are synthetic fixtures (the sign-in, the user, the KYC info and session, the contact data and its
// refusal); these shots prove no answer of the DFX API, e2e-stack/specs/passkey-kyc.spec.ts runs the page against it.
type WalletKycState = 'overview' | 'complete' | 'tfa' | 'tfa-app';

const KYC_MAIL = 'wallet.kyc@example.com';
const KYC_LANGUAGE = { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true };

function walletKycInfo(state: WalletKycState): Record<string, unknown> {
  const done = state === 'complete';
  return {
    kycLevel: done ? 50 : 0,
    tradingLimit: { limit: done ? 100000 : 1000, period: 'Year' },
    language: KYC_LANGUAGE,
    kycClients: [],
    kycSteps: [
      { name: 'ContactData', status: done ? 'Completed' : 'NotStarted', sequenceNumber: 0, isCurrent: !done },
      { name: 'PersonalData', status: done ? 'Completed' : 'NotStarted', sequenceNumber: 0, isCurrent: false },
      { name: 'NationalityData', status: done ? 'Completed' : 'NotStarted', sequenceNumber: 0, isCurrent: false },
      { name: 'Ident', status: done ? 'Completed' : 'NotStarted', sequenceNumber: 0, isCurrent: false },
    ],
  };
}

// The DFX sign-in of the KYC page and the KYC calls of its flow (x-kyc-code). `signIn`: how the login text answers
// (`hold`: never, the page keeps connecting; `fail`: 503). Every other DFX API call answers 404 and is recorded.
async function installWalletKyc(
  page: Page,
  state: WalletKycState,
  signIn: 'ok' | 'hold' | 'fail' = 'ok',
): Promise<string[]> {
  const unexpected: string[] = [];
  let address = '';
  await page.route(/\/v[12]\//, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path.startsWith('/v1/wallet/')) {
      if (path.endsWith('/wallet/dfx-link'))
        return fulfillJson(route, { state: 'active', linkedAt: null, lastSyncAt: null, lastError: null });
      return route.fallback();
    }
    if (method === 'GET' && path === '/v1/auth/signMessage') {
      if (signIn === 'hold') return;
      if (signIn === 'fail') return fulfillJson(route, { statusCode: 503, message: 'Service Unavailable' }, 503);
      address = url.searchParams.get('address') ?? '';
      return fulfillJson(route, { message: `${DFX_LOGIN_TEXT}${address}`, blockchains: ['BitcoinRegtest'] });
    }
    if (method === 'POST' && path === '/v1/auth') {
      const body = (request.postDataJSON() ?? {}) as { address?: string };
      return fulfillJson(route, { accessToken: unsignedDfxToken(body.address ?? address) }, 201);
    }
    if (method === 'GET' && path === '/v2/user') {
      return fulfillJson(route, {
        ...dfxUser(address),
        mail: undefined,
        kyc: { level: 0, status: 'NA', hash: 'WALLETKYC' },
      });
    }
    if (method === 'POST' && path === '/v1/historyGrant') {
      return fulfillJson(route, { id: 1, token: `dfxh_${'C'.repeat(43)}`, created: '2026-12-08T08:00:00.000Z' }, 201);
    }
    // What the app loads once a DFX session is open, as the trade-page fixture answers it.
    if (method === 'GET' && path === '/v1/asset') return fulfillJson(route, []);
    if (method === 'GET' && path === '/v1/fiat') return fulfillJson(route, [CHF, EUR]);
    if (method === 'GET' && path === '/v1/bankAccount') return fulfillJson(route, []);
    if (method === 'GET' && path === '/v2/kyc') return fulfillJson(route, walletKycInfo(state));
    if (method === 'PUT' && path === '/v2/kyc') {
      if (state === 'tfa' || state === 'tfa-app') {
        return fulfillJson(route, { statusCode: 403, message: '2FA required', code: 'TFA_REQUIRED' }, 403);
      }
      return fulfillJson(route, {
        ...walletKycInfo(state),
        currentStep: {
          name: 'ContactData',
          status: 'InProgress',
          sequenceNumber: 0,
          isCurrent: true,
          session: { url: `${url.origin}/v2/kyc/data/contact/1`, type: 'API' },
        },
      });
    }
    // The mail of a verified account: the API sends the merge mail and fails the step with AccountMergeRequested.
    if (method === 'PUT' && path === '/v2/kyc/data/contact/1') {
      return fulfillJson(route, {
        name: 'ContactData',
        status: 'Failed',
        sequenceNumber: 0,
        reason: 'AccountMergeRequested',
      });
    }
    // The two-factor setup of the account: a mail code for a wallet account with a mail address, an authenticator app
    // only for staff (the variant `tfa-app` shows the wallet's hint for it).
    if (method === 'POST' && path === '/v2/kyc/2fa') {
      return fulfillJson(
        route,
        state === 'tfa-app'
          ? {
              type: 'App',
              secret: 'JBSWY3DPEHPK3PXP',
              uri: 'otpauth://totp/DFX.swiss:placeholder?secret=JBSWY3DPEHPK3PXP',
            }
          : { type: 'Mail' },
      );
    }
    if (method === 'POST' && path === '/v1/log/clientError') return route.fulfill({ status: 204, body: '' });
    unexpected.push(`${method} ${path}`);
    return fulfillJson(route, { statusCode: 404, message: 'Not found' }, 404);
  });
  return unexpected;
}

async function openWalletKyc(page: Page, state: WalletKycState, signIn: 'ok' | 'hold' | 'fail' = 'ok') {
  await openWallet(page);
  const unexpected = await installWalletKyc(page, state, signIn);
  await navigateInApp(page, '/wallet/kyc?return=buy');
  return { kyc: region(page, 'Verify identity'), unexpected };
}

test.describe('Passkey KYC page states', () => {
  test('shows the KYC page while the wallet signs in to DFX', async ({ page }) => {
    const { kyc } = await openWalletKyc(page, 'overview', 'hold');
    await expect(kyc.getByTestId('passkey-trade-pending')).toBeVisible();
    await shot(page, 'passkey-kyc-connecting.png');
  });

  test('shows the KYC page after the DFX sign-in failed', async ({ page }) => {
    const { kyc } = await openWalletKyc(page, 'overview', 'fail');
    await expect(kyc.getByRole('button', { name: 'Try again' })).toBeEnabled();
    await shot(page, 'passkey-kyc-dfx-error.png');
  });

  test('shows the status, the contact step, the mail question and the merge mail hint', async ({ page }) => {
    const { kyc, unexpected } = await openWalletKyc(page, 'overview');
    const start = kyc.getByRole('button', { name: 'Start' });
    await expect(start).toBeVisible({ timeout: 30_000 });
    await shot(page, 'passkey-kyc-overview.png');

    await start.click();
    const mail = kyc.getByPlaceholder('example@mail.com');
    await expect(mail).toBeVisible();
    await mail.fill(KYC_MAIL);
    await shot(page, 'passkey-kyc-contact.png');

    await kyc.getByRole('button', { name: 'Next' }).click();
    await expect(kyc.getByText('Is this email address correct?')).toBeVisible();
    await expect(kyc.getByRole('button', { name: 'Change' })).toHaveCSS('background-image', /gradient/);
    await shot(page, 'passkey-kyc-contact-confirm.png');

    await kyc.getByRole('button', { name: 'Confirm' }).click();
    await expect(kyc.getByText(/We have just sent you an email/)).toBeVisible();
    await shot(page, 'passkey-kyc-mail-sent.png');
    expect(unexpected).toEqual([]);
  });

  test('shows the contact step on a small phone with its header below the notch', async ({ page }) => {
    const { kyc } = await openWalletKyc(page, 'overview');
    await page.setViewportSize({ width: 320, height: 568 });
    await kyc.getByRole('button', { name: 'Start' }).click();
    await expect(kyc.getByPlaceholder('example@mail.com')).toBeVisible();
    await expect(kyc.getByRole('button', { name: 'Back' })).toBeInViewport();
    await shot(page, 'passkey-kyc-contact-small.png');
  });

  test('shows the two-factor step with the mail code in place, on a phone and on a small phone', async ({ page }) => {
    const { kyc, unexpected } = await openWalletKyc(page, 'tfa');
    await kyc.getByRole('button', { name: 'Start' }).click();
    const tfa = kyc.getByTestId('wallet-kyc-tfa');
    await expect(tfa.getByText('We have emailed you a 6-digit code. Please enter it here.')).toBeVisible();
    await expect(tfa.getByLabel('Email code')).toBeVisible();
    await shot(page, 'passkey-kyc-tfa.png');
    await page.setViewportSize({ width: 320, height: 568 });
    await expect(kyc.getByRole('button', { name: 'Back' })).toBeInViewport();
    await shot(page, 'passkey-kyc-tfa-small.png');
    expect(unexpected).toEqual([]);
  });

  test('shows the hint of a two-factor step that needs an authenticator app', async ({ page }) => {
    const { kyc } = await openWalletKyc(page, 'tfa-app');
    await kyc.getByRole('button', { name: 'Start' }).click();
    await expect(kyc.getByTestId('wallet-tfa-app')).toBeVisible();
    await shot(page, 'passkey-kyc-tfa-app.png');
  });

  test('shows the completed status with Continue back to the wallet', async ({ page }) => {
    const { kyc } = await openWalletKyc(page, 'complete');
    await expect(kyc.getByRole('button', { name: 'Continue' })).toBeVisible({ timeout: 30_000 });
    await shot(page, 'passkey-kyc-complete.png');
  });
});
