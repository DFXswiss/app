import type { Locator, Page, Route } from '@playwright/test';
import { expect, imagesLoaded, test } from './visual/fixtures';
import {
  SCAN_PAGE,
  chooseDeskAction,
  openCameraFixture,
  openSendForm,
  openSettingsAtRest,
  receiveCode,
  waitForGlassRest,
  walletPage,
} from './helpers/passkey-spec';
import {
  answerSparkChallenge,
  BITCOIN_ONLY,
  installSparkSession,
  openDesk,
  openHistory,
  registerThroughGuidance,
  waitForFolds,
  walletNetworks,
  type WalletConfigFixture,
} from './helpers/passkey-wallet';
import type { PortfolioFixture } from './helpers/passkey-portfolio';
import {
  DEV_ORIGIN,
  installWaystoneRoutes,
  serveDevHost,
  WAYSTONE_CONFIG,
  WAYSTONE_DESTINATION,
  type WaystoneFixture,
  type WaystoneRoutes,
} from './helpers/passkey-waystone';

// Expert mode of the passkey wallet (switch walletExpertMode, on in test.json): the choice in the settings, the home
// page of Testnet, and the one Receive flow of every network (passkey-network-receive.tsx) with the network choice of
// Mainnet and Testnet, on the phone and on the desktop. The gate's other specs show the wallet with the switch off
// (visual/fixtures.ts switches it off at runtime); this spec lifts that switch-off. wallet-api's settings (GET and POST
// /v1/wallet/settings) are answered by the gate (helpers/passkey-wallet.ts, `settings`); a POST changes only the field
// it names. Mutinynet is the seed's own Mutinynet ring, its account answered by the gate (`mutinynet`); without that answer,
// as on the gate's local host Lightning and Waystone, it shows the unavailable state every network shares;
// Waystone itself runs on the DEV host, where the wallet offers it (helpers/passkey-waystone.ts). The network cases name
// wallet-api's whole `networks` table (helpers/passkey-wallet.ts, walletNetworks): none offered, one alone, a link to one
// not offered and a config that cannot be read. Every state is listed in e2e/visual/passkey-catalog.json.

test.describe.configure({ mode: 'parallel' });

// The end of a test closes its context while the dev server may still answer a read the page started on the DEV host
// (serveDevHost; the passkey card's background picture, which no step waits for); Playwright would then reject that
// route's fetch or fulfill into the finished test (release #2236 visual shard 8). The page's routes are removed first,
// and only the errors of routes still running are dropped; an error of a route during the test fails it as before.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

const SIZES = {
  desk: { width: 1280, height: 720 },
  phone: { width: 390, height: 844 },
} as const;
type Size = keyof typeof SIZES;

// The networks of each mode, as the choice names them. The gate's Bitcoin is the regtest chain of a build that never
// deploys, named by its chain.
const GATE_BITCOIN = 'Bitcoin Regtest';
const MAINNET_CHOICES = ['On-Chain', 'Spark', 'Lightning'];
const TESTNET_CHOICES = ['Bitcoin Testnet (Mutinynet)', 'Waystone'];

// Bitcoin and Spark, as wallet-api's config of the gate enables them; the Lightning address is off on the local host
// (LIGHTNING_ADDRESS_DOMAINS of @dfx.swiss/wallet names none for it), so its choice shows the unavailable state.
const BITCOIN_AND_SPARK: WalletConfigFixture = {
  ...BITCOIN_ONLY,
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
  families: { bitcoin: true, evm: false, spark: true },
};

const MAINNET = { currency: 'CHF', expertMode: false, networkMode: 'mainnet' };
const TESTNET = { currency: 'CHF', expertMode: true, networkMode: 'testnet' };

/** The switch walletExpertMode as test.json has it: on, without the gate's runtime switch-off. */
async function switchOn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    delete (window as unknown as { __dfxWalletExpertModeOff?: boolean }).__dfxWalletExpertModeOff;
  });
}

async function openExpert(
  page: Page,
  size: Size,
  settings: Record<string, unknown>,
  mutinynet?: { balanceSats: number },
  answers?: (page: Page) => Promise<void>,
  config: WalletConfigFixture = BITCOIN_AND_SPARK,
  portfolio?: PortfolioFixture,
): Promise<void> {
  await page.setViewportSize(SIZES[size]);
  await switchOn(page);
  await openCameraFixture(page);
  // The session names its account (slotKey), which the Spark identity proof binds.
  await openDesk(page, 'unlocked', true, { config, settings, slotKey: true, mutinynet, portfolio });
  // Answers of the case registered after the gate's own, so they answer their paths first.
  await answers?.(page);
  await answerSparkChallenge(page);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await expect(page.getByTestId('passkey-mode-loading')).toHaveCount(0);
}

async function shot(page: Page, name: string): Promise<void> {
  // No refusal of a background request of the wallet lies over a baseline.
  await expect(page.getByText('Something went wrong. Your bitcoin is safe. Please try again.')).toHaveCount(0);
  await imagesLoaded(page);
  await page.mouse.move(0, 0);
  await waitForGlassRest(page);
  await expect(page).toHaveScreenshot(name, { fullPage: false });
}

/**
 * Opens the settings over a Mainnet home that no longer moves. The gate reaches no Lightning network: the first attempt
 * fails, and from then on the home says so above its history. The notice moves the heading "Lightning payments" down,
 * whose first letter otherwise shows beside the lower left corner of the settings on the desktop.
 */
async function openSettingsOverSettledHome(page: Page): Promise<void> {
  await expect(page.getByText('Lightning is not reachable right now. Trying again…', { exact: true })).toBeAttached();
  await openSettingsAtRest(page);
}

/** Unfolds the row Expert mode of the settings and returns its choice, Off and On. */
async function unfoldExpertMode(sheet: Locator): Promise<Locator> {
  await sheet.getByRole('button', { name: 'Expert mode' }).click();
  const features = sheet.getByRole('group', { name: 'Additional features' });
  await expect(features).toBeVisible();
  await waitForFolds(sheet.page());
  return features;
}

function choices(page: Page) {
  return page.getByRole('group', { name: 'Network' });
}

/** The rows of the wallet's one asset list: one per asset, none of a network. */
function assetRows(page: Page) {
  return page.getByRole('region', { name: 'Your assets' }).getByTestId('passkey-asset-row');
}

/** Waits until the Testnet home has read a test network that far. */
async function expectNetwork(page: Page, network: string, state: 'loading' | 'ready' | 'unavailable' | 'error') {
  await expect(page.locator(`[data-testid="passkey-testnet"][data-networks~="${network}=${state}"]`)).toHaveCount(1);
}

/** The notice of a test network that is not available or failed, below the asset list. */
function networkNotice(page: Page, network: string) {
  return page.locator(`[data-testid="passkey-testnet-network-notice"][data-network="${network}"]`);
}

/** The one row of Testnet with wallet-api's balance of its test coins. */
async function expectTestBitcoin(page: Page, balance: string): Promise<void> {
  await expect(assetRows(page)).toHaveCount(1);
  await expect(assetRows(page)).toHaveAttribute('data-asset', 'test:BTC');
  await expect(assetRows(page).getByTestId('passkey-asset-value')).toHaveText(balance);
}

/**
 * The desk on the DEV host on Testnet, where the wallet offers Waystone, with the Waystone answers of `patch`,
 * wallet-api's `config` (WAYSTONE_CONFIG unless named) and its `portfolio` (coins on both test networks unless named).
 */
async function openDevTestnet(
  page: Page,
  size: Size,
  patch: Partial<WaystoneFixture> = {},
  config: WalletConfigFixture = WAYSTONE_CONFIG,
  portfolio: PortfolioFixture = 'testnets',
): Promise<WaystoneRoutes> {
  await page.setViewportSize(SIZES[size]);
  await switchOn(page);
  await openCameraFixture(page);
  await serveDevHost(page);
  await openDesk(page, 'unlocked', true, { origin: DEV_ORIGIN, config, settings: TESTNET, portfolio });
  const routes = await installWaystoneRoutes(page, patch);
  await registerThroughGuidance(page);
  return routes;
}

/**
 * The desk on the gate's local host whose wallet-api offers exactly `networks` (`networks` of GET /v1/wallet/config, the
 * Bitcoin family only), with the account's `settings` and the answers of the case (`answers`, registered after the
 * gate's own, so they answer their paths first). Without a Spark session: the spark family is off.
 */
async function openNetworks(
  page: Page,
  size: Size,
  settings: Record<string, unknown>,
  networks: Record<string, boolean>,
  answers?: (page: Page) => Promise<void>,
): Promise<void> {
  await page.setViewportSize(SIZES[size]);
  await switchOn(page);
  await openCameraFixture(page);
  await openDesk(page, 'unlocked', true, { config: { ...BITCOIN_ONLY, networks }, settings });
  await answers?.(page);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await expect(page.getByTestId('passkey-mode-loading')).toHaveCount(0);
}

/**
 * GET /v1/wallet/config answers a server error once the passkey was registered: the sign-in had its config (the wallet
 * package reads it before register/finish), the desk's own read of it fails.
 */
async function failConfigAfterSignIn(page: Page): Promise<void> {
  let registered = false;
  await page.route(
    (url) => url.pathname.endsWith('/register/finish'),
    (route) => {
      registered = true;
      return route.fallback();
    },
  );
  await page.route(
    (url) => url.pathname.endsWith('/wallet/config'),
    (route) =>
      registered && route.request().method() === 'GET'
        ? route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ statusCode: 500, message: 'Internal server error' }),
          })
        : route.fallback(),
  );
}

/** An in-app navigation, as a link inside the app makes it: the wallet stays unlocked. */
async function navigateInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

/**
 * Answers a server error to every request of `method` on `pattern`: the requests before `release` only once it is called
 * (it says whether one was waiting), every later one at once.
 */
async function failLater(page: Page, pattern: string, method: 'GET' | 'POST'): Promise<() => boolean> {
  const held: Route[] = [];
  let released = false;
  const fail = (route: Route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ statusCode: 500, message: 'Internal server error' }),
    });
  await page.route(pattern, (route) => {
    if (route.request().method() !== method) return route.fallback();
    if (released) return fail(route);
    held.push(route);
  });
  return () => {
    if (held.length === 0) return false;
    released = true;
    for (const route of held.splice(0)) void fail(route);
    return true;
  };
}

/** Chooses a network of the Receive page and waits until it is the chosen one (Send has no choice). */
async function chooseNetwork(page: Page, name: string): Promise<void> {
  const choice = choices(page).getByRole('button', { name, exact: true });
  if ((await choice.getAttribute('aria-pressed')) !== 'true') await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
}

for (const size of Object.keys(SIZES) as Size[]) {
  test.describe(`Expert mode on the ${size}`, () => {
    test('turns Expert mode on in the settings and chooses Testnet, then the home page shows only Testnet', async ({
      page,
    }) => {
      await openExpert(page, size, MAINNET);
      await expect(page.getByText('Received Bitcoin', { exact: true })).toBeAttached();
      await openSettingsOverSettledHome(page);
      const sheet = page.getByRole('dialog', { name: 'Settings' });
      const row = sheet.getByRole('button', { name: 'Expert mode' });
      await expect(row).toHaveAttribute('aria-expanded', 'false');
      await expect(row).toContainText('Off');
      await row.scrollIntoViewIfNeeded();
      await shot(page, `passkey-expert-${size}-settings-closed.png`);

      const features = await unfoldExpertMode(sheet);
      await expect(features.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
      const network = sheet.getByRole('group', { name: 'Network' });
      await expect(network).toHaveCount(0);
      await features.scrollIntoViewIfNeeded();
      await shot(page, `passkey-expert-${size}-settings-off.png`);
      // Off, the functions are out of the tab order: the next stop after On is the group below.
      await features.getByRole('button', { name: 'On' }).focus();
      await page.keyboard.press('Tab');
      await expect(sheet.locator('#passkey-settings-expert-functions *:focus')).toHaveCount(0);

      await features.getByRole('button', { name: 'On' }).click();
      await expect(row).toContainText('On · Mainnet');
      await expect(network.getByRole('button', { name: 'Mainnet' })).toHaveAttribute('aria-pressed', 'true');
      await expect(sheet.getByText('Real bitcoin', { exact: true })).toBeVisible();
      await network.scrollIntoViewIfNeeded();
      await shot(page, `passkey-expert-${size}-settings-mainnet.png`);
      await network.getByRole('button', { name: 'Testnet' }).click();
      await expect(network.getByRole('button', { name: 'Testnet' })).toHaveAttribute('aria-pressed', 'true');
      await expect(row).toContainText('On · Testnet');
      await shot(page, `passkey-expert-${size}-settings-testnet.png`);

      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      // Testnet on the wallet's one desk: the asset list with the test coins of wallet-api's answer as one row, a notice
      // each of Mutinynet and Waystone (both unavailable on the gate's local host), the one Testnet warning, nothing of
      // Mainnet.
      await expect(page.getByText('Received Bitcoin', { exact: true })).toHaveCount(0);
      await expectTestBitcoin(page, '0.0015 BTC');
      await expectNetwork(page, 'mutinynet', 'unavailable');
      await expectNetwork(page, 'waystone', 'unavailable');
      await expect(page.getByTestId('passkey-testnet-network-notice')).toHaveCount(2);
      await expect(page.getByTestId('passkey-testnet-notice')).toHaveText('Testnet · coins without value');
      await shot(page, `passkey-expert-${size}-testnet-home.png`);

      // Switched off on Testnet, the wallet is back on Mainnet and the label is gone.
      await openSettingsAtRest(page);
      const off = (await unfoldExpertMode(sheet)).getByRole('button', { name: 'Off' });
      await off.click();
      await expect(off).toHaveAttribute('aria-pressed', 'true');
      await expect(network).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await expect(page.getByTestId('passkey-testnet-notice')).toHaveCount(0);
      await expect(page.getByText('Received Bitcoin', { exact: true })).toBeAttached();
    });

    test('Receive on Mainnet: the three networks, then the same deposit view for each', async ({ page }) => {
      await installSparkSession(page);
      await openExpert(page, size, MAINNET);
      await navigateInApp(page, '/wallet/receive');
      const receive = walletPage(page, 'Receive');
      await expect(receive.getByRole('heading', { level: 1, name: 'Receive' })).toBeVisible();
      await expect(choices(page).getByRole('button')).toHaveText(MAINNET_CHOICES);
      // The first network opens at once.
      await expect(choices(page).getByRole('button', { name: 'On-Chain' })).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('passkey-network-hint')).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-receive-mainnet.png`);

      await chooseNetwork(page, 'On-Chain');
      await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', /^bcrt1/);
      await expect(receiveCode(page)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Copy' })).toBeEnabled();
      await shot(page, `passkey-expert-${size}-receive-bitcoin.png`);
      // Spark shows the Spark address of wallet-api's receive answer (passkey-spark-receive.tsx), without an invoice
      // form. The device derives no Spark address.
      await chooseNetwork(page, 'Spark');
      await expect(page.getByTestId('passkey-network-spark').getByTestId('passkey-receive-address')).toHaveAttribute(
        'aria-label',
        /^sparkrt1/,
      );
      await expect(page.getByTestId('passkey-spark-invoice-form')).toHaveCount(0);
      await expect(page.getByTestId('passkey-deposit-unavailable')).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-receive-spark.png`);
      await chooseNetwork(page, 'Lightning');
      await expect(page.getByTestId('passkey-deposit-unavailable')).toHaveText(
        /Lightning is not available for this wallet right now\./,
      );
      await shot(page, `passkey-expert-${size}-receive-lightning-unavailable.png`);
    });

    test('Receive and Send on Testnet: Mutinynet with its balance and deposit view, no Bank purchase', async ({
      page,
    }) => {
      await openExpert(page, size, TESTNET, { balanceSats: 125000 }, undefined, BITCOIN_AND_SPARK, 'mutinynet');
      await expectNetwork(page, 'mutinynet', 'ready');
      await expectTestBitcoin(page, '0.00125 BTC');
      await expect(networkNotice(page, 'mutinynet')).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-testnet-home-mutinynet.png`);
      // The wallet's one Receive: the choice of Testnet's networks, then the deposit view of every network.
      await chooseDeskAction(page, 'Receive');
      await expect(choices(page).getByRole('button')).toHaveText(TESTNET_CHOICES);
      await expect(page.getByTestId('passkey-testnet-notice')).toHaveCount(1);
      await chooseNetwork(page, 'Bitcoin Testnet (Mutinynet)');
      await expect(page.getByTestId('passkey-deposit-network')).toHaveText('Bitcoin Testnet (Mutinynet)');
      await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', /^tb1q/);
      await expect(receiveCode(page)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Bank purchase' })).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-receive-mutinynet.png`);

      await walletPage(page, 'Receive').getByRole('button', { name: 'Back' }).click();
      // The wallet's one Send of Testnet is Waystone, without a network choice; the gate's local host offers no Waystone.
      await chooseDeskAction(page, 'Send');
      await expect(choices(page)).toHaveCount(0);
      await expect(page.getByTestId('passkey-send-unavailable')).toHaveText(
        'Waystone is not available for this wallet right now.',
      );
      await expect(page.getByTestId('passkey-testnet-notice')).toHaveCount(1);
      await expect(page.getByRole('button', { name: 'Paste', exact: true })).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-send-testnet.png`);
    });

    test('Testnet home while Mutinynet loads, then its read fails: the loading list, then the notice with Try again', async ({
      page,
    }) => {
      await page.setViewportSize(SIZES[size]);
      await switchOn(page);
      await openCameraFixture(page);
      await openDesk(page, 'unlocked', true, {
        config: BITCOIN_AND_SPARK,
        settings: TESTNET,
        slotKey: true,
        portfolio: 'none',
      });
      // wallet-api names no holding, so the list waits for Mutinynet's account read, which then answers with a server
      // error: whether there are test coins is not known. Registered after the gate's own answers, so it is the one that answers this path.
      let release: (() => Promise<void>) | undefined;
      await page.route('**/bitcoin/BitcoinMutinynet/account', (route) => {
        release = () =>
          route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ statusCode: 500, message: 'Internal server error' }),
          });
      });
      await answerSparkChallenge(page);
      await registerThroughGuidance(page);
      await expect(page.getByTestId('passkey-mode-loading')).toHaveCount(0);
      await expectNetwork(page, 'mutinynet', 'loading');
      await expect(assetRows(page)).toHaveCount(0);
      await expect(page.getByTestId('passkey-assets-error')).toHaveCount(0);
      await expectNetwork(page, 'waystone', 'unavailable');
      await shot(page, `passkey-expert-${size}-testnet-home-loading.png`);
      await expect.poll(() => release !== undefined).toBe(true);
      await release?.();
      const notice = networkNotice(page, 'mutinynet');
      await expect(notice).toHaveAttribute('data-state', 'error');
      await expect(notice.getByRole('alert')).toHaveText('Your Bitcoin Testnet address could not be loaded.');
      await expect(notice.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(page.getByTestId('passkey-assets-error')).toHaveText('Assets not available');
      await shot(page, `passkey-expert-${size}-testnet-home-error.png`);
    });

    test('Waystone of Testnet on the DEV host: the one row of test coins, the common history, its deposit view and its Send', async ({
      page,
    }) => {
      await page.setViewportSize(SIZES[size]);
      await switchOn(page);
      await openCameraFixture(page);
      await serveDevHost(page);
      await openDesk(page, 'unlocked', true, {
        origin: DEV_ORIGIN,
        config: WAYSTONE_CONFIG,
        settings: TESTNET,
        portfolio: 'testnets',
      });
      const routes = await installWaystoneRoutes(page);
      await registerThroughGuidance(page);
      // Mutinynet is not offered there (DEV syncs no Bitcoin chain), Waystone is. wallet-api's holding of the test coins,
      // which is not the sum of its parts in the fixture, is the one row.
      await expectNetwork(page, 'waystone', 'ready');
      await expectTestBitcoin(page, '0.001385 BTC');
      await expect(page.getByTestId('passkey-testnet-incomplete')).toHaveCount(0);
      await expectNetwork(page, 'mutinynet', 'unavailable');
      await expect(page.getByTestId('waystone')).toHaveCount(0);
      await expect(page.getByTestId('passkey-testnet-notice')).toHaveCount(1);
      await shot(page, `passkey-expert-${size}-testnet-home-waystone.png`);
      // The same row as every asset: its details name the networks, and the wallet's Waystone address with Copy.
      await assetRows(page).getByRole('button', { expanded: false }).click();
      await expect(assetRows(page).getByTestId('passkey-asset-network')).toHaveText([
        'Bitcoin Mutinynet0.00125 BTC',
        'Waystone0.00013 BTC',
      ]);
      await expect(assetRows(page).getByTestId('passkey-asset-address')).toBeVisible();
      await expect(assetRows(page).getByRole('button', { name: /^Copy address/ })).toBeVisible();
      await shot(page, `passkey-expert-${size}-testnet-waystone-expanded.png`);
      // The common history: Waystone's rows with their transactions on the explorer of waystone.info.
      const history = page.getByRole('region', { name: 'History' });
      await openHistory(page);
      const link = history.locator('[data-testid="passkey-history-link"][data-network="waystone"]').first();
      await expect(link).toHaveAttribute('href', /^https:\/\/waystone\.info\/tx\/[0-9a-f]{64}$/);
      await history.scrollIntoViewIfNeeded();
      await shot(page, `passkey-expert-${size}-testnet-history.png`);

      // The wallet's one Receive: the choice of Testnet's networks, then the deposit view of Waystone.
      await chooseDeskAction(page, 'Receive');
      await expect(choices(page).getByRole('button')).toHaveText(TESTNET_CHOICES);
      await shot(page, `passkey-expert-${size}-receive-testnet.png`);
      await chooseNetwork(page, 'Waystone');
      await expect(page.getByTestId('passkey-deposit-network')).toHaveText('Waystone');
      await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', routes.own() ?? '');
      await expect(receiveCode(page)).toBeVisible();
      await shot(page, `passkey-expert-${size}-receive-waystone.png`);

      // The wallet's one Send: Waystone's steps on the page itself, without a network choice, up to the review.
      await walletPage(page, 'Receive').getByRole('button', { name: 'Back' }).click();
      await chooseDeskAction(page, 'Send');
      await expect(choices(page)).toHaveCount(0);
      const send = page.getByTestId('waystone-send-inline');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(send.getByRole('button', { name: 'Enter', exact: true })).toBeVisible();
      const tools = send.locator('.passkey-send-tiles');
      const buttons = tools.getByRole('button');
      await expect(buttons).toHaveCount(2);
      const capsule = await tools.boundingBox();
      const left = await buttons.first().boundingBox();
      const right = await buttons.last().boundingBox();
      if (!capsule || !left || !right) throw new Error('Missing send tools');
      expect(left.x).toBeCloseTo(capsule.x, 0);
      expect(right.x + right.width).toBeCloseTo(capsule.x + capsule.width, 0);
      expect(left.width).toBeCloseTo(right.width, 0);
      const finder = send.getByTestId('passkey-send-finder');
      await expect(finder).toBeVisible();
      const target = await finder.boundingBox();
      if (!target) throw new Error('Missing camera finder');
      expect(target.height).toBeGreaterThanOrEqual(120);
      expect(target.width).toBeCloseTo(target.height, 0);
      const bottomGap = SIZES[size].height - (capsule.y + capsule.height);
      expect(bottomGap).toBeGreaterThanOrEqual(0);
      expect(bottomGap).toBeLessThanOrEqual(40);
      for (const id of ['passkey-testnet-notice', 'passkey-deposit-network']) {
        const line = page.getByTestId(id);
        await expect(line).toBeInViewport({ ratio: 1 });
        await expect(line).toHaveCSS('color', 'rgb(255, 255, 255)');
        await expect(line).toHaveCSS('background-color', 'rgb(4, 18, 31)');
        const visible = await line.evaluate((node) => {
          const box = node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        });
        expect(visible).toBe(true);
        const box = await line.boundingBox();
        if (!box) throw new Error('Missing testnet notice');
        expect(box.y + box.height).toBeLessThanOrEqual(target.y);
      }
      await shot(page, `passkey-expert-${size}-send-waystone.png`);
      await send.getByRole('button', { name: 'Enter', exact: true }).click();
      await send.getByRole('textbox', { name: 'Waystone address' }).fill(WAYSTONE_DESTINATION);
      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      await send.getByLabel('Amount in sats (at least 1000)').fill('2000');
      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(send.getByTestId('waystone-review-fee')).toHaveText('1670 sats');
      await expect(send.getByTestId('waystone-review-change')).toHaveText('6330 sats');
      // The steps after the camera stand where every page of the wallet stands: Back, the gutter and the font.
      const back = await page.locator('[data-glass="back"]').boundingBox();
      expect(back && [Math.round(back.x), Math.round(back.y)]).toEqual(size === 'phone' ? [16, 12] : [376, 24]);
      const confirm = await send.getByTestId('waystone-confirm').boundingBox();
      expect(confirm && Math.round(confirm.x)).toBe(size === 'phone' ? 16 : 376);
      await expect(page.getByTestId('passkey-deposit-network')).toHaveCSS('font-family', /^"DFX Passkey Inter"/);
      await shot(page, `passkey-expert-${size}-send-waystone-review.png`);
      // The result in the structure of every network's Send.
      await send.getByTestId('waystone-confirm').click();
      await expect(send.getByTestId('passkey-send-done')).toBeVisible();
      await expect(send.getByText('Payment sent', { exact: true })).toBeVisible();
      await shot(page, `passkey-expert-${size}-send-waystone-done.png`);
    });

    test('Send on Waystone: the amount step, its two refusals by wallet-api and the payment while it is confirmed', async ({
      page,
    }) => {
      // A wallet-api whose holdings name the test coins on Mutinynet only: the list says that coins are missing.
      const routes = await openDevTestnet(page, size, {}, WAYSTONE_CONFIG, 'mutinynet');
      await expectNetwork(page, 'waystone', 'ready');
      await expectTestBitcoin(page, '0.00125 BTC');
      await expect(page.getByTestId('passkey-testnet-incomplete')).toHaveText(
        'Some of your test coins are not in this list yet.',
      );
      await shot(page, `passkey-expert-${size}-testnet-home-incomplete.png`);
      await chooseDeskAction(page, 'Send');
      const send = page.getByTestId('waystone-send-inline');
      await send.getByRole('button', { name: 'Enter', exact: true }).click();
      await send.getByRole('textbox', { name: 'Waystone address' }).fill(WAYSTONE_DESTINATION);
      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      const stage = send.getByTestId('waystone-send');
      await expect(stage).toHaveAttribute('data-stage', 'amount');
      await expect(send.getByLabel('Amount in sats (at least 1000)')).toBeVisible();
      await shot(page, `passkey-expert-${size}-send-waystone-amount.png`);

      // wallet-api refuses to prepare the payment: the balance does not cover the amount and the fee.
      routes.fixture.prepare = 'insufficient';
      await send.getByLabel('Amount in sats (at least 1000)').fill('2000');
      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(send.getByRole('alert')).toHaveText('The balance is too low for this amount and the fee.');
      await expect(stage).toHaveAttribute('data-stage', 'amount');
      await shot(page, `passkey-expert-${size}-send-waystone-insufficient.png`);

      // wallet-api refuses the signed payment: it was prepared for an earlier address of this wallet.
      routes.fixture.prepare = 'ok';
      routes.fixture.submit = 'stale';
      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(send.getByTestId('waystone-review-fee')).toBeVisible();
      await send.getByTestId('waystone-confirm').click();
      await expect(send.getByRole('alert')).toHaveText(
        'This payment was prepared for an earlier address of this wallet. Nothing was sent. Please start the payment again.',
      );
      await expect(stage).toHaveAttribute('data-stage', 'amount');
      await shot(page, `passkey-expert-${size}-send-waystone-stale.png`);

      // The payment while wallet-api has not answered its submission yet.
      routes.fixture.submit = 'hold';
      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(send.getByTestId('waystone-review-fee')).toBeVisible();
      await send.getByTestId('waystone-confirm').click();
      await expect(stage).toHaveAttribute('data-stage', 'confirming');
      await expect(send.getByTestId('waystone-confirm')).toBeDisabled();
      await shot(page, `passkey-expert-${size}-send-waystone-confirming.png`);
      routes.release();
      await expect(send.getByText('Payment sent', { exact: true })).toBeVisible();
    });

    // The submission ends without a clear answer: the payment is open, never "nothing was sent", and is not sent again.
    test('Send on Waystone: a payment that may have been sent stays open and is not repeated', async ({ page }) => {
      const routes = await openDevTestnet(page, size, { submit: 'unknown' });
      await expectNetwork(page, 'waystone', 'ready');
      await chooseDeskAction(page, 'Send');
      const send = page.getByTestId('waystone-send-inline');
      await send.getByRole('button', { name: 'Enter', exact: true }).click();
      await send.getByRole('textbox', { name: 'Waystone address' }).fill(WAYSTONE_DESTINATION);
      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      await send.getByLabel('Amount in sats (at least 1000)').fill('2000');
      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      await send.getByTestId('waystone-confirm').click();
      await expect(send.getByTestId('waystone-send-unknown')).toBeVisible();
      await expect(send.getByText('Payment sent', { exact: true })).toHaveCount(0);
      await expect(send.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
      await expect(send.getByTestId('waystone-confirm')).toHaveCount(0);
      expect(routes.requests.filter((request) => request === 'POST submit')).toHaveLength(1);
      await shot(page, `passkey-expert-${size}-send-waystone-unknown.png`);
    });

    for (const grant of ['pending', 'failed', 'retired'] as const) {
      test(`the welcome grant of Waystone in the common history while it is ${grant}`, async ({ page }) => {
        await openDevTestnet(page, size, { grant });
        await expectNetwork(page, 'waystone', 'ready');
        const history = page.getByRole('region', { name: 'History' });
        const row = history.locator('[data-network="waystone"][data-kind="welcomeGrant"]');
        await expect(row).toHaveCount(1);
        await openHistory(page);
        await expect(row).toHaveAttribute('data-status', grant);
        await expect(row.getByRole('link')).toHaveCount(0);
        if (grant === 'failed') {
          // A grant that could not be sent paid nothing: an error, no amount, no sign, not the received icon.
          await expect(row.getByRole('alert')).toHaveText('The starting test coins could not be sent.');
          await expect(row.getByTestId('passkey-history-amount')).toBeEmpty();
          await expect(row).not.toContainText('sats');
          await expect(row.getByTestId('passkey-history-icon')).toHaveAttribute('data-icon', 'failed');
        }
        await history.scrollIntoViewIfNeeded();
        await shot(page, `passkey-expert-${size}-testnet-history-grant-${grant}.png`);
      });
    }

    // A wallet-api that does not offer the app's rules generation yet: Waystone is unavailable without an error, and the
    // page only read the account. The look is that of every unavailable network, so it needs no picture of its own.
    test('Waystone is unavailable, not an error, while wallet-api names no rules generation', async ({ page }) => {
      const routes = await openDevTestnet(page, size, { generation: undefined });
      await expectNetwork(page, 'waystone', 'unavailable');
      const notice = networkNotice(page, 'waystone');
      await expect(notice).toHaveAttribute('data-state', 'unavailable');
      await expect(notice.getByRole('alert')).toHaveCount(0);
      await expect(notice.getByRole('button', { name: 'Try again' })).toHaveCount(0);
      expect(routes.requests.length).toBeGreaterThan(0);
      expect(routes.requests.every((request) => request === 'GET account')).toBe(true);
      expect(routes.own()).toBeUndefined();
    });

    // The calls of the hour are used: the home keeps the balance and the history it has, and says that they are late.
    test('Testnet keeps the state of Waystone while its updates are delayed', async ({ page }) => {
      const routes = await openDevTestnet(page, size);
      await expectNetwork(page, 'waystone', 'ready');
      const rows = page.locator('[data-testid="passkey-history-link"][data-network="waystone"]');
      await expect(rows).not.toHaveCount(0);
      const before = await rows.count();
      routes.fixture.account = 'limited';
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      const notice = networkNotice(page, 'waystone');
      await expect(notice).toHaveAttribute('data-state', 'ready');
      await expect(notice).toContainText('Waystone was read too often in the last hour, so its updates are delayed.');
      await expect(notice.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expectNetwork(page, 'waystone', 'ready');
      await expect(rows).toHaveCount(before);
      await notice.scrollIntoViewIfNeeded();
      await shot(page, `passkey-expert-${size}-testnet-home-waystone-delayed.png`);
    });

    for (const account of ['hold', 'error'] as const) {
      test(`Send on Waystone while its account ${account === 'hold' ? 'loads' : 'cannot be read'}`, async ({
        page,
      }) => {
        await openDevTestnet(page, size, { account });
        await chooseDeskAction(page, 'Send');
        if (account === 'hold') {
          await expect(page.getByTestId('passkey-send-loading')).toBeVisible();
          await shot(page, `passkey-expert-${size}-send-waystone-loading.png`);
        } else {
          const note = page.getByTestId('passkey-send-error');
          await expect(note).toContainText('The DFX server did not answer. Please try again in a moment.');
          await expect(note.getByRole('button', { name: 'Try again' })).toBeVisible();
          await shot(page, `passkey-expert-${size}-send-waystone-error.png`);
        }
      });
    }

    test('Send on Mainnet: the one destination field, without a network choice', async ({ page }) => {
      await openExpert(page, size, MAINNET);
      await chooseDeskAction(page, 'Send');
      await expect(page.getByTestId('passkey-send-networks')).toHaveAttribute('data-mode', 'mainnet');
      await expect(choices(page)).toHaveCount(0);
      await expect(page.getByTestId('passkey-deposit-network')).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-send-mainnet.png`);
      // The form behind the camera takes the address of every kind.
      const form = await openSendForm(page);
      await expect(form.getByRole('button', { name: 'Paste', exact: true })).toBeVisible();
      await expect(choices(page)).toHaveCount(0);
    });

    test('Send on Mainnet where wallet-api does not offer Bitcoin Onchain: the note, no field and no choice', async ({
      page,
    }) => {
      const withoutBitcoin: WalletConfigFixture = {
        ...BITCOIN_AND_SPARK,
        networks: { ...BITCOIN_AND_SPARK.networks, Bitcoin: false, BitcoinRegtest: false },
      };
      await openExpert(page, size, MAINNET, undefined, undefined, withoutBitcoin);
      await chooseDeskAction(page, 'Send');
      await expect(page.getByTestId('passkey-send-networks')).toHaveAttribute('data-mode', 'mainnet');
      await expect(choices(page)).toHaveCount(0);
      // The gate's Bitcoin is named by its chain (GATE_BITCOIN); a hosted build names it Bitcoin Onchain.
      await expect(page.getByTestId('passkey-send-unavailable')).toHaveText(
        `${GATE_BITCOIN} is not available for this wallet right now.`,
      );
      await expect(page.getByRole('button', { name: 'Paste', exact: true })).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-send-mainnet-no-bitcoin.png`);
    });

    test('Receive on Testnet while the Mutinynet address loads, then its read fails', async ({ page }) => {
      let release: () => boolean = () => false;
      await openExpert(page, size, TESTNET, undefined, async (page) => {
        release = await failLater(page, '**/bitcoin/BitcoinMutinynet/account', 'POST');
      });
      await chooseDeskAction(page, 'Receive');
      await chooseNetwork(page, 'Bitcoin Testnet (Mutinynet)');
      await expect(page.getByTestId('passkey-deposit-loading')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Copy' })).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-receive-mutinynet-loading.png`);
      await expect.poll(() => release()).toBe(true);
      const error = page.getByTestId('passkey-deposit-error');
      await expect(error.getByRole('alert')).toHaveText('Your Bitcoin Testnet address could not be loaded.');
      await expect(error.getByRole('button', { name: 'Try again' })).toBeVisible();
      await shot(page, `passkey-expert-${size}-receive-mutinynet-error.png`);
    });

    test('Expert mode in the settings where wallet-api cannot store it', async ({ page }) => {
      // A wallet-api before DFXswiss/wallet-api#232 answers the settings without expertMode.
      await openExpert(page, size, { currency: 'CHF' });
      await openSettingsOverSettledHome(page);
      const sheet = page.getByRole('dialog', { name: 'Settings' });
      const features = await unfoldExpertMode(sheet);
      const reason = sheet.getByTestId('passkey-settings-expert-unavailable');
      await expect(reason).toHaveText('Expert mode cannot be saved for this wallet yet, so it stays off.');
      await expect(features.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
      await expect(features.getByRole('button', { name: 'On' })).toBeDisabled();
      await reason.scrollIntoViewIfNeeded();
      await shot(page, `passkey-expert-${size}-settings-unavailable.png`);
    });

    test('the home page while the network setting loads, then the settings after its read failed', async ({ page }) => {
      await page.setViewportSize(SIZES[size]);
      await switchOn(page);
      await openCameraFixture(page);
      await openDesk(page, 'unlocked', true, { config: BITCOIN_AND_SPARK, settings: MAINNET, slotKey: true });
      const release = await failLater(page, '**/v1/wallet/settings', 'GET');
      await answerSparkChallenge(page);
      await registerThroughGuidance(page);
      await expect(page.getByTestId('passkey-mode-loading')).toBeVisible();
      await shot(page, `passkey-expert-${size}-mode-loading.png`);
      await expect.poll(() => release()).toBe(true);
      await expect(page.getByTestId('passkey-mode-loading')).toHaveCount(0);
      await openSettingsOverSettledHome(page);
      const sheet = page.getByRole('dialog', { name: 'Settings' });
      const expert = sheet.getByTestId('passkey-settings-expert');
      // The closed row already says it.
      await expect(sheet.getByRole('button', { name: 'Expert mode' })).toContainText(
        'Your network setting could not be loaded.',
      );
      const features = await unfoldExpertMode(sheet);
      await expect(expert.getByRole('alert')).toHaveText('Your network setting could not be loaded.');
      await expect(expert.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(features.getByRole('button', { name: 'On' })).toBeDisabled();
      await expert.getByRole('alert').scrollIntoViewIfNeeded();
      await shot(page, `passkey-expert-${size}-settings-read-failed.png`);
    });

    test('Expert mode in the settings when wallet-api refuses to store the choice', async ({ page }) => {
      await openExpert(page, size, MAINNET, undefined, async (page) => {
        await page.route('**/v1/wallet/settings', (route) =>
          route.request().method() === 'POST'
            ? route.fulfill({
                status: 500,
                contentType: 'application/json',
                body: JSON.stringify({ statusCode: 500, message: 'Internal server error' }),
              })
            : route.fallback(),
        );
      });
      await openSettingsOverSettledHome(page);
      const sheet = page.getByRole('dialog', { name: 'Settings' });
      const expert = sheet.getByTestId('passkey-settings-expert');
      const features = await unfoldExpertMode(sheet);
      await features.getByRole('button', { name: 'On' }).click();
      await expect(expert.getByRole('alert')).toHaveText('Your choice could not be saved. Please try again.');
      await expect(features.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
      await expect(sheet.getByRole('button', { name: 'Expert mode' })).toContainText('Off');
      await expert.getByRole('alert').scrollIntoViewIfNeeded();
      await shot(page, `passkey-expert-${size}-settings-save-failed.png`);
    });

    test('the bank purchase page on Testnet', async ({ page }) => {
      await openExpert(page, size, TESTNET);
      // A link to the wallet's buy page while the wallet is on Testnet (Testnet itself offers no Bank purchase); opened
      // inside the app, as passkey-wallet-states.spec.ts opens the trade pages.
      await page.evaluate(() => {
        window.history.pushState({}, '', '/wallet/buy');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      await expect(page).toHaveURL(/\/wallet\/buy/);
      await expect(page.getByTestId('passkey-trade-testnet')).toHaveText(
        'Buying and selling with your bank is only available on Mainnet.',
      );
      await shot(page, `passkey-expert-${size}-trade-testnet.png`);
    });

    // wallet-api's `networks` decide alone which networks the wallet offers (passkey-network-mode.ts): one opens without a
    // choice, none says so, and a link to a network it does not offer opens nothing in its place.
    test('no network offered on Mainnet: the home page, Receive and Send say so', async ({ page }) => {
      await openNetworks(page, size, MAINNET, walletNetworks());
      const none = 'No network is available for this wallet right now.';
      await expect(page.getByTestId('passkey-no-network')).toHaveText(none);
      await shot(page, `passkey-expert-${size}-no-network-home.png`);
      await chooseDeskAction(page, 'Receive');
      await expect(walletPage(page, 'Receive').getByTestId('passkey-no-network')).toHaveText(none);
      // The note stands where Back stands, on Receive and on Send.
      const edge = size === 'phone' ? 16 : 376;
      const received = await walletPage(page, 'Receive').getByTestId('passkey-no-network').boundingBox();
      expect(received && Math.round(received.x)).toBe(edge);
      await expect(choices(page)).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-no-network-receive.png`);
      await walletPage(page, 'Receive').getByRole('button', { name: 'Back' }).click();
      await chooseDeskAction(page, 'Send');
      await expect(walletPage(page, 'Send').getByTestId('passkey-no-network')).toHaveText(none);
      const sent = await walletPage(page, 'Send').getByTestId('passkey-no-network').boundingBox();
      expect(sent && Math.round(sent.x)).toBe(edge);
      await expect(choices(page)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Enter', exact: true })).toHaveCount(0);
      await expect(page.getByTestId('passkey-send-form')).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-no-network-send.png`);
    });

    test('no network offered on Testnet: its home page says so', async ({ page }) => {
      await openNetworks(page, size, TESTNET, walletNetworks());
      await expect(page.getByTestId('passkey-no-network')).toHaveText(
        'No network is available for this wallet right now.',
      );
      await expect(assetRows(page)).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-no-network-testnet-home.png`);
    });

    test('Receive after the config read failed: the wallet could not be loaded, with Try again', async ({ page }) => {
      await openNetworks(page, size, MAINNET, walletNetworks('Bitcoin', 'BitcoinRegtest'), failConfigAfterSignIn);
      await chooseDeskAction(page, 'Receive');
      const failed = walletPage(page, 'Receive').getByTestId('passkey-config-failed');
      await expect(failed).toContainText('This wallet could not be loaded. Please try again.');
      await expect(failed.getByRole('button', { name: 'Try again' })).toBeVisible();
      const back = await walletPage(page, 'Receive').getByRole('button', { name: 'Back' }).boundingBox();
      expect(back && [Math.round(back.x), Math.round(back.y)]).toEqual(size === 'phone' ? [16, 12] : [376, 24]);
      await expect(choices(page)).toHaveCount(0);
      await expect(page.getByTestId('passkey-receive-address')).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-config-failed.png`);
    });

    test('only Bitcoin offered: Receive and Send open it without a choice; a link to another network is refused', async ({
      page,
    }) => {
      await openNetworks(page, size, MAINNET, walletNetworks('Bitcoin', 'BitcoinRegtest'));
      await chooseDeskAction(page, 'Receive');
      await expect(choices(page)).toHaveCount(0);
      await expect(page.getByTestId('passkey-deposit-network')).toHaveText(GATE_BITCOIN);
      await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', /^bcrt1/);
      await expect(receiveCode(page)).toBeVisible();
      await shot(page, `passkey-expert-${size}-receive-bitcoin-only.png`);

      // Back to the selection behind Receive, then home.
      await walletPage(page, 'Receive').getByRole('button', { name: 'Back' }).click();
      await expect(page.locator('.passkey-action-choice')).toBeVisible();
      await walletPage(page, 'Receive').getByRole('button', { name: 'Back' }).click();
      await chooseDeskAction(page, 'Send');
      await expect(choices(page)).toHaveCount(0);
      await expect(walletPage(page, SCAN_PAGE)).toBeVisible();
      await shot(page, `passkey-expert-${size}-send-bitcoin-only.png`);

      // A link to Lightning, which wallet-api does not offer here: the page says so and opens no other network.
      await navigateInApp(page, '/wallet/receive?network=lightning');
      const refused = page.getByTestId('passkey-link-unavailable');
      await expect(refused).toHaveText('Lightning is not available for this wallet right now.');
      await expect(page.getByTestId('passkey-receive-address')).toHaveCount(0);
      await expect(choices(page)).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-link-unavailable.png`);
    });

    test('Waystone alone on Testnet of the DEV host: its home page, Receive and Send without a choice', async ({
      page,
    }) => {
      // DEV: Mainnet as everywhere, Testnet Waystone alone (no Mutinynet). The DEV build's Bitcoin is Bitcoin mainnet.
      const routes = await openDevTestnet(
        page,
        size,
        {},
        { ...WAYSTONE_CONFIG, networks: walletNetworks('Bitcoin', 'Spark', 'Lightning', 'Ethereum', 'Waystone') },
        'none',
      );
      await expect(page.getByTestId('passkey-testnet')).toHaveAttribute('data-networks', 'waystone=ready');
      // wallet-api names no holding of Waystone's coins yet: no row of the network and no amount in its place.
      await expect(page.getByTestId('passkey-assets-error')).toHaveText('Assets not available');
      await expect(assetRows(page)).toHaveCount(0);
      await expect(page.getByTestId('passkey-testnet-notice')).toHaveCount(1);
      await shot(page, `passkey-expert-${size}-testnet-home-waystone-only.png`);

      await chooseDeskAction(page, 'Receive');
      await expect(choices(page)).toHaveCount(0);
      await expect(page.getByTestId('passkey-deposit-network')).toHaveText('Waystone');
      await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', routes.own() ?? '');
      await expect(receiveCode(page)).toBeVisible();
      await shot(page, `passkey-expert-${size}-receive-waystone-only.png`);

      await walletPage(page, 'Receive').getByRole('button', { name: 'Back' }).click();
      await chooseDeskAction(page, 'Send');
      await expect(choices(page)).toHaveCount(0);
      const send = page.getByTestId('waystone-send-inline');
      await expect(send.getByRole('button', { name: 'Enter', exact: true })).toBeVisible();
      await shot(page, `passkey-expert-${size}-send-waystone-only.png`);
    });
  });
}
