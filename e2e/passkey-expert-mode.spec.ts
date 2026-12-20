import type { Page } from '@playwright/test';
import { expect, imagesLoaded, test } from './visual/fixtures';
import { openCameraFixture, openSettings, walletPage } from './helpers/passkey-spec';
import {
  answerSparkChallenge,
  BITCOIN_ONLY,
  openDesk,
  registerThroughGuidance,
  type WalletConfigFixture,
} from './helpers/passkey-wallet';
import {
  DEV_ORIGIN,
  installWaystoneRoutes,
  serveDevHost,
  WAYSTONE_CONFIG,
  WAYSTONE_DESTINATION,
} from './helpers/passkey-waystone';

// Expert mode of the passkey wallet (switch walletExpertMode, on in test.json): the choice in the settings, the home
// page of Testnet, and the one Receive flow of every network (passkey-network-receive.tsx) with the network choice of
// Mainnet and Testnet, on the phone and on the desktop. The gate's other specs show the wallet with the switch off
// (visual/fixtures.ts switches it off at runtime); this spec lifts that switch-off. wallet-api's settings (GET and POST
// /v1/wallet/settings) are answered by the gate (helpers/passkey-wallet.ts, `settings`); a POST changes only the field
// it names. Mutinynet is the seed's own Mutinynet ring, its account answered by the gate (`mutinynet`); without that answer,
// as on the gate's local host Lightning and Waystone, it shows the unavailable state every network shares;
// Waystone itself runs on the DEV host, where the wallet offers it (helpers/passkey-waystone.ts). Every state is listed
// in e2e/visual/passkey-catalog.json.

test.describe.configure({ mode: 'parallel' });

const SIZES = {
  desk: { width: 1280, height: 720 },
  phone: { width: 390, height: 844 },
} as const;
type Size = keyof typeof SIZES;

// The networks of each mode, as the choice names them. The gate's Bitcoin is the regtest chain of a build that never
// deploys, named by its chain.
const GATE_BITCOIN = 'Bitcoin Regtest';
const MAINNET_CHOICES = [GATE_BITCOIN, 'Spark', 'Lightning'];
const TESTNET_CHOICES = ['Bitcoin Testnet (Mutinynet)', 'Waystone'];

// Bitcoin and Spark, as wallet-api's config of the gate enables them; the Lightning address is off on the local host
// (LIGHTNING_ADDRESS_DOMAINS of @dfx.swiss/wallet names none for it), so its choice shows the unavailable state.
const BITCOIN_AND_SPARK: WalletConfigFixture = {
  ...BITCOIN_ONLY,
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
): Promise<void> {
  await page.setViewportSize(SIZES[size]);
  await switchOn(page);
  await openCameraFixture(page);
  // The session names its account (slotKey), which the Spark identity proof binds.
  await openDesk(page, 'unlocked', true, { config: BITCOIN_AND_SPARK, settings, slotKey: true, mutinynet });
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
  await expect(page).toHaveScreenshot(name, { fullPage: false });
}

function choices(page: Page) {
  return page.getByRole('group', { name: 'Network' });
}

/** The rows of the wallet's one asset list. */
function assetRows(page: Page) {
  return page.getByRole('region', { name: 'Your assets' }).getByTestId('passkey-asset-row');
}

function assetRow(page: Page, network: string) {
  return page.getByRole('region', { name: 'Your assets' }).locator(`[data-network="${network}"]`);
}

/** Chooses a network of the Receive or Send page and waits until it is the chosen one. */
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
      await expect(page.getByText('Received Bitcoin', { exact: true })).toBeVisible();
      await openSettings(page);
      const sheet = page.getByRole('dialog', { name: 'Settings' });
      const expert = sheet.getByRole('group', { name: 'Expert mode' });
      await expect(expert.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
      await expert.scrollIntoViewIfNeeded();
      await shot(page, `passkey-expert-${size}-settings-off.png`);

      await expert.getByRole('button', { name: 'On' }).click();
      const network = sheet.getByRole('group', { name: 'Network' });
      await expect(network.getByRole('button', { name: 'Mainnet' })).toHaveAttribute('aria-pressed', 'true');
      await network.getByRole('button', { name: 'Testnet' }).click();
      await expect(network.getByRole('button', { name: 'Testnet' })).toHaveAttribute('aria-pressed', 'true');
      await shot(page, `passkey-expert-${size}-settings-testnet.png`);

      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      // Testnet on the wallet's one desk: the same asset list as Mainnet with Mutinynet and Waystone as its rows (both
      // unavailable on the gate's local host), the one Testnet warning, nothing of Mainnet.
      await expect(page.getByText('Received Bitcoin', { exact: true })).toHaveCount(0);
      await expect(assetRows(page)).toHaveCount(2);
      await expect(assetRow(page, 'mutinynet')).toHaveAttribute('data-state', 'unavailable');
      await expect(assetRow(page, 'waystone')).toHaveAttribute('data-state', 'unavailable');
      await expect(page.getByTestId('passkey-testnet-notice')).toHaveCount(1);
      await shot(page, `passkey-expert-${size}-testnet-home.png`);
    });

    test('Receive on Mainnet: the three networks, then the same deposit view for each', async ({ page }) => {
      await openExpert(page, size, MAINNET);
      await page.getByRole('button', { name: 'Receive', exact: true }).click();
      const receive = walletPage(page, 'Receive');
      await expect(receive.getByRole('heading', { level: 1, name: 'Receive' })).toBeVisible();
      await expect(choices(page).getByRole('button')).toHaveText(MAINNET_CHOICES);
      await expect(page.getByTestId('passkey-network-hint')).toBeVisible();
      await shot(page, `passkey-expert-${size}-receive-mainnet.png`);

      for (const [network, name] of [
        [GATE_BITCOIN, 'bitcoin'],
        ['Spark', 'spark'],
      ] as const) {
        await chooseNetwork(page, network);
        await expect(page.getByTestId('passkey-deposit-network')).toHaveText(network);
        await expect(page.getByTestId('passkey-receive-qr').locator('svg')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Copy' })).toBeEnabled();
        await shot(page, `passkey-expert-${size}-receive-${name}.png`);
      }
      await chooseNetwork(page, 'Lightning');
      await expect(page.getByTestId('passkey-deposit-unavailable')).toHaveText(
        /Lightning is not available for this wallet right now\./,
      );
      await shot(page, `passkey-expert-${size}-receive-lightning-unavailable.png`);
    });

    test('Receive and Send on Testnet: Mutinynet with its balance and deposit view, no Bank purchase', async ({
      page,
    }) => {
      await openExpert(page, size, TESTNET, { balanceSats: 125000 });
      await expect(assetRow(page, 'mutinynet')).toHaveAttribute('data-state', 'ready');
      await expect(assetRow(page, 'mutinynet').getByTestId('passkey-asset-balance')).toHaveText('0.00125 BTC');
      await shot(page, `passkey-expert-${size}-testnet-home-mutinynet.png`);
      // The wallet's one Receive: the choice of Testnet's networks, then the deposit view of every network.
      await page.getByRole('button', { name: 'Receive', exact: true }).click();
      await expect(choices(page).getByRole('button')).toHaveText(TESTNET_CHOICES);
      await expect(page.getByTestId('passkey-testnet-notice')).toHaveCount(1);
      await chooseNetwork(page, 'Bitcoin Testnet (Mutinynet)');
      await expect(page.getByTestId('passkey-deposit-network')).toHaveText('Bitcoin Testnet (Mutinynet)');
      await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', /^tb1q/);
      await expect(page.getByTestId('passkey-receive-qr').locator('svg')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Bank purchase' })).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-receive-mutinynet.png`);

      await walletPage(page, 'Receive').getByRole('button', { name: 'Back' }).click();
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(choices(page).getByRole('button')).toHaveText(TESTNET_CHOICES);
      await expect(page.getByTestId('passkey-network-hint')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Paste', exact: true })).toHaveCount(0);
      await shot(page, `passkey-expert-${size}-send-testnet.png`);
    });

    test('Testnet home while Mutinynet loads, then its read fails: the loading row, then the error with Try again', async ({
      page,
    }) => {
      await page.setViewportSize(SIZES[size]);
      await switchOn(page);
      await openCameraFixture(page);
      await openDesk(page, 'unlocked', true, { config: BITCOIN_AND_SPARK, settings: TESTNET, slotKey: true });
      // Mutinynet's account read waits (the loading row), then answers with a server error (the error row). Registered
      // after the gate's own answers, so it is the one that answers this path.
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
      await expect(assetRow(page, 'mutinynet')).toHaveAttribute('data-state', 'loading');
      await expect(assetRow(page, 'waystone')).toHaveAttribute('data-state', 'unavailable');
      await shot(page, `passkey-expert-${size}-testnet-home-loading.png`);
      await expect.poll(() => release !== undefined).toBe(true);
      await release?.();
      const row = assetRow(page, 'mutinynet');
      await expect(row).toHaveAttribute('data-state', 'error');
      await expect(row.getByRole('alert')).toHaveText('Your Bitcoin Testnet address could not be loaded.');
      await expect(row.getByRole('button', { name: 'Try again' })).toBeVisible();
      await shot(page, `passkey-expert-${size}-testnet-home-error.png`);
    });

    test('Waystone of Testnet on the DEV host: its asset row, the common history, its deposit view and its Send', async ({
      page,
    }) => {
      await page.setViewportSize(SIZES[size]);
      await switchOn(page);
      await openCameraFixture(page);
      await serveDevHost(page);
      await openDesk(page, 'unlocked', true, { origin: DEV_ORIGIN, config: WAYSTONE_CONFIG, settings: TESTNET });
      const routes = await installWaystoneRoutes(page);
      await registerThroughGuidance(page);
      // Mutinynet is not offered there (DEV syncs no Bitcoin chain), Waystone is: each row on its own, no section.
      await expect(assetRow(page, 'waystone')).toHaveAttribute('data-state', 'ready');
      await expect(assetRow(page, 'waystone').getByTestId('passkey-asset-balance')).toHaveText('13000 sats');
      await expect(assetRow(page, 'mutinynet')).toHaveAttribute('data-state', 'unavailable');
      await expect(page.getByTestId('waystone')).toHaveCount(0);
      await expect(page.getByTestId('passkey-testnet-notice')).toHaveCount(1);
      await shot(page, `passkey-expert-${size}-testnet-home-waystone.png`);
      // The same row as every asset: it expands to the wallet's Waystone address with Copy.
      await assetRow(page, 'waystone').getByRole('button', { expanded: false }).click();
      await expect(assetRow(page, 'waystone').getByTestId('passkey-asset-address')).toBeVisible();
      await expect(assetRow(page, 'waystone').getByRole('button', { name: /^Copy address/ })).toBeVisible();
      await shot(page, `passkey-expert-${size}-testnet-waystone-expanded.png`);
      // The common history: Waystone's rows with their transactions on the explorer of waystone.info.
      const history = page.getByRole('region', { name: 'History' });
      const link = history.locator('[data-testid="passkey-history-link"][data-network="waystone"]').first();
      await expect(link).toHaveAttribute('href', /^https:\/\/waystone\.info\/tx\/[0-9a-f]{64}$/);
      await history.scrollIntoViewIfNeeded();
      await shot(page, `passkey-expert-${size}-testnet-history.png`);

      // The wallet's one Receive: the choice of Testnet's networks, then the deposit view of Waystone.
      await page.getByRole('button', { name: 'Receive', exact: true }).click();
      await expect(choices(page).getByRole('button')).toHaveText(TESTNET_CHOICES);
      await shot(page, `passkey-expert-${size}-receive-testnet.png`);
      await chooseNetwork(page, 'Waystone');
      await expect(page.getByTestId('passkey-deposit-network')).toHaveText('Waystone');
      await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', routes.own() ?? '');
      await expect(page.getByTestId('passkey-receive-qr').locator('svg')).toBeVisible();
      await shot(page, `passkey-expert-${size}-receive-waystone.png`);

      // The wallet's one Send: Waystone's steps on the page itself, up to the review of the payment.
      await walletPage(page, 'Receive').getByRole('button', { name: 'Back' }).click();
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await chooseNetwork(page, 'Waystone');
      const send = page.getByTestId('waystone-send-inline');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(send.getByRole('button', { name: 'Enter', exact: true })).toBeVisible();
      await shot(page, `passkey-expert-${size}-send-waystone.png`);
      await send.getByRole('button', { name: 'Enter', exact: true }).click();
      await send.getByRole('textbox', { name: 'Waystone address' }).fill(WAYSTONE_DESTINATION);
      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      await send.getByLabel('Amount in sats (at least 1000)').fill('2000');
      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(send.getByTestId('waystone-review-fee')).toHaveText('1670 sats');
      await expect(send.getByTestId('waystone-review-change')).toHaveText('6330 sats');
      await shot(page, `passkey-expert-${size}-send-waystone-review.png`);
      // The result in the structure of every network's Send.
      await send.getByTestId('waystone-confirm').click();
      await expect(send.getByTestId('passkey-send-done')).toBeVisible();
      await expect(send.getByText('Payment sent', { exact: true })).toBeVisible();
      await shot(page, `passkey-expert-${size}-send-waystone-done.png`);
    });
  });
}
