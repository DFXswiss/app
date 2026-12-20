import type { Locator, Page } from '@playwright/test';
import { expect, imagesLoaded, test } from './visual/fixtures';
import { chooseNetwork, openCameraFixture, TESTNET_CHOICES, walletPage } from './helpers/passkey-spec';
import { openDesk, registerThroughGuidance } from './helpers/passkey-wallet';
import {
  DEV_ORIGIN,
  installWaystoneRoutes,
  serveDevHost,
  WAYSTONE_CONFIG,
  WAYSTONE_DESTINATION,
  type WaystoneFixture,
  type WaystoneRoutes,
} from './helpers/passkey-waystone';

// The Waystone network of the passkey wallet (passkey-waystone.tsx, src/util/waystone-wallet.ts): the section of /wallet
// and its Receive and Send, and the Network choice of /wallet/receive and /wallet/send with its sheet, with the
// wallet's stable Waystone wallet of the pinned @dfx.swiss/wallet (WaystoneSharedWallet, DFXswiss/packages#387).
//
// The gate builds with test.json, where the switch walletExpertMode is on: Waystone is a network of Testnet. The account
// is in Expert mode with Testnet (wallet-api's settings, answered by the gate), so the home page shows the section of
// Testnet; its Receive opens the wallet's one Receive flow with Waystone chosen (the deposit view every network shares),
// its Send the Send page with Waystone chosen, whose Waystone sheet holds the payment. The Network choice of the Receive
// and Send pages is the standard choice of the networks of Testnet.
//
// The app offers Waystone only on the DEV host itself, and the test keeps that rule: the page runs the gate's local test
// build under the DEV host name (helpers/passkey-waystone.ts, serveDevHost), so nothing reaches a deployed environment.
// wallet-api's answers are fixtures built from the address the device registers; a payment is checked, signed and
// checked again by the package on the device. Every state is listed in e2e/visual/passkey-catalog.json.

test.describe.configure({ mode: 'parallel' });

const SIZES = {
  desk: { width: 1280, height: 720 },
  phone: { width: 390, height: 844 },
} as const;
type Size = keyof typeof SIZES;

// The section is below the balances: a viewport tall enough for the whole home page, so its screenshot is never cut.
const SECTION_VIEWPORT = { width: 1280, height: 1800 };

/** Opens the wallet on the DEV host with a new wallet and the Waystone routes; the home page is shown. */
async function openWaystone(
  page: Page,
  viewport: { width: number; height: number },
  patch: Partial<WaystoneFixture> = {},
): Promise<WaystoneRoutes> {
  await page.setViewportSize(viewport);
  await openCameraFixture(page);
  await serveDevHost(page);
  await openDesk(page, 'unlocked', true, { origin: DEV_ORIGIN, config: WAYSTONE_CONFIG, settings: TESTNET });
  const routes = await installWaystoneRoutes(page, patch);
  // The sheets over /wallet show the page behind them: wait for its last part, the wallet's Bitcoin account and its
  // history, as registerUnlockedDesk does for the same page.
  const account = page.waitForResponse((response) => response.url().endsWith('/bitcoin/BitcoinRegtest/account'));
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await account;
  await expect(page.getByRole('region', { name: 'Testnet' })).toBeVisible();
  expect(new URL(page.url()).origin).toBe(DEV_ORIGIN);
  return routes;
}

// The account's settings: Expert mode with Testnet (switch walletExpertMode).
const TESTNET = { currency: 'CHF', expertMode: true, networkMode: 'testnet' };

function section(page: Page): Locator {
  return page.getByTestId('waystone');
}

async function expectShared(page: Page): Promise<void> {
  await expect(section(page).getByTestId('waystone-network-name')).toHaveText(
    'Official public test network of waystone.info',
  );
}

/** The desk's own Receive and Send, not the section's buttons of the same names. */
function deskAction(page: Page, name: 'Receive' | 'Send'): Locator {
  return page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name, exact: true });
}

/** A screenshot of the page with an open sheet, after its pictures are in and with the pointer out of the way. */
async function shootSheet(page: Page, name: string): Promise<void> {
  await imagesLoaded(page);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot(name, { fullPage: false });
}

test.describe('the Waystone section of /wallet', () => {
  test('says it is loading while the account is read, without a network name', async ({ page }) => {
    await openWaystone(page, SECTION_VIEWPORT, { account: 'hold' });
    await expect(section(page).getByTestId('waystone-loading')).toHaveText('Loading Waystone …');
    await expect(section(page).getByTestId('waystone-network-name')).toHaveCount(0);
    await expect(section(page)).toHaveScreenshot('passkey-waystone-section-loading.png');
  });

  test('shows the shared network with the balance from the coins, the grant, coins, received and payments', async ({
    page,
  }) => {
    await openWaystone(page, SECTION_VIEWPORT);
    await expectShared(page);
    await expect(section(page).getByTestId('waystone-balance')).toHaveText('13000 sats');
    await expect(section(page).getByTestId('waystone-grant')).toHaveAttribute('data-status', 'confirmed');
    await expect(section(page).getByTestId('waystone-coin')).toHaveCount(2);
    await expect(section(page).getByTestId('waystone-incoming-row')).toHaveCount(2);
    await expect(section(page).getByTestId('waystone-payment')).toHaveCount(2);
    await expect(section(page)).toHaveScreenshot('passkey-waystone-section-shared.png');
  });

  for (const grant of ['pending', 'failed'] as const) {
    test(`shows a ${grant} welcome grant as its state only, never as a balance`, async ({ page }) => {
      await openWaystone(page, SECTION_VIEWPORT, { grant });
      await expectShared(page);
      await expect(section(page).getByTestId('waystone-grant')).toHaveAttribute('data-status', grant);
      await expect(section(page).getByTestId('waystone-balance')).toHaveText('0 sats');
      await expect(section(page)).toHaveScreenshot(`passkey-waystone-section-grant-${grant}.png`);
    });
  }

  test('says when the network cannot be reached and keeps Send closed', async ({ page }) => {
    await openWaystone(page, SECTION_VIEWPORT, { node: 'unavailable' });
    await expect(section(page).getByTestId('waystone-node-unavailable')).toBeVisible();
    await expect(section(page).getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
    await expect(section(page)).toHaveScreenshot('passkey-waystone-section-node-unavailable.png');
  });

  test('shows a refused read with Try again', async ({ page }) => {
    await openWaystone(page, SECTION_VIEWPORT, { account: 'error' });
    await expect(section(page).getByTestId('waystone-error')).toHaveText(
      'The DFX server did not answer. Please try again in a moment.',
    );
    await expect(section(page).getByTestId('waystone-retry')).toBeVisible();
    await expect(section(page)).toHaveScreenshot('passkey-waystone-section-error.png');
  });

  test('stops where wallet-api keeps another stable address', async ({ page }) => {
    await openWaystone(page, SECTION_VIEWPORT, { address: 'locked' });
    await expect(section(page).getByTestId('waystone-stopped')).toHaveText(
      'The DFX server keeps another stable Waystone address for this wallet and does not replace it. Waystone stopped.',
    );
    await expect(section(page).getByTestId('waystone-retry')).toHaveCount(0);
    await expect(section(page)).toHaveScreenshot('passkey-waystone-section-stopped.png');
  });
});

for (const size of Object.keys(SIZES) as Size[]) {
  test.describe(`the Waystone sheets on the ${size}`, () => {
    test('Receive, then a payment from the recipient to its result', async ({ page }) => {
      const routes = await openWaystone(page, SIZES[size], { submit: 'hold' });
      await expectShared(page);

      // Receive of the section is the wallet's Receive page with Waystone chosen: the deposit view of every network.
      await section(page).getByRole('button', { name: 'Receive', exact: true }).click();
      await expect(page).toHaveURL(/\/wallet\/receive\?(?:.*&)?network=waystone(?:&|$)/);
      const receive = walletPage(page, 'Receive');
      await expect(page.getByTestId('passkey-deposit-network')).toHaveText(/^Waystone/);
      await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', routes.own() ?? '');
      await expect(page.getByTestId('passkey-receive-qr').locator('svg')).toBeVisible();
      await shootSheet(page, `passkey-waystone-${size}-receive.png`);
      await receive.getByRole('button', { name: 'Back' }).click();
      await expect(section(page)).toBeVisible();

      // Send of the section is the wallet's Send page with Waystone chosen; Waystone's sheet holds the payment.
      await section(page).getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page).toHaveURL(/\/wallet\/send\?(?:.*&)?network=waystone(?:&|$)/);
      const send = page.getByRole('dialog', { name: 'Send on Waystone' });
      await send.getByRole('button', { name: 'Enter', exact: true }).click();
      await send.getByRole('textbox', { name: 'Waystone address' }).fill(WAYSTONE_DESTINATION);
      await shootSheet(page, `passkey-waystone-${size}-send-recipient.png`);

      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(send.getByTestId('waystone-send-destination')).toHaveText(WAYSTONE_DESTINATION);
      await send.getByLabel('Amount in sats (at least 1000)').fill('2000');
      await shootSheet(page, `passkey-waystone-${size}-send-amount.png`);

      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(send.getByTestId('waystone-review')).toBeVisible();
      await expect(send.getByTestId('waystone-review-fee')).toHaveText('1000 sats');
      // The coin of 10000 sats pays 2000 and the fee; 7000 come back.
      await expect(send.getByTestId('waystone-review-change')).toHaveText('7000 sats');
      await shootSheet(page, `passkey-waystone-${size}-send-review.png`);

      await send.getByTestId('waystone-confirm').click();
      await expect(send.getByTestId('waystone-send')).toHaveAttribute('data-stage', 'confirming');
      await shootSheet(page, `passkey-waystone-${size}-send-confirming.png`);

      routes.release();
      await expect(send.getByRole('heading', { name: 'The payment is pending.' })).toBeVisible();
      await expect(send.getByTestId('waystone-sent-txid')).toContainText(/[0-9a-f]{64}/);
      await shootSheet(page, `passkey-waystone-${size}-send-done.png`);
    });

    test("wallet-api's refusal for too little balance shows at the amount and sends nothing", async ({ page }) => {
      await openWaystone(page, SIZES[size], { prepare: 'insufficient' });
      await expectShared(page);
      await section(page).getByRole('button', { name: 'Send', exact: true }).click();
      const send = page.getByRole('dialog', { name: 'Send on Waystone' });
      await send.getByRole('button', { name: 'Enter', exact: true }).click();
      await send.getByRole('textbox', { name: 'Waystone address' }).fill(WAYSTONE_DESTINATION);
      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      await send.getByLabel('Amount in sats (at least 1000)').fill('2000');
      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(send.getByRole('alert')).toHaveText('The balance is too low for this amount and the fee.');
      await expect(send.getByTestId('waystone-send')).toHaveAttribute('data-stage', 'amount');
      await shootSheet(page, `passkey-waystone-${size}-send-error.png`);
    });

    test('the Network choice of the Receive and Send pages and its sheet', async ({ page }) => {
      const routes = await openWaystone(page, SIZES[size]);
      await expectShared(page);

      await deskAction(page, 'Receive').click();
      await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/);
      const network = page.getByRole('group', { name: 'Network' });
      // The networks of Testnet, none chosen yet; nothing of Mainnet.
      await expect(network.getByRole('button')).toHaveText(TESTNET_CHOICES);
      await expect(page.getByTestId('passkey-network-hint')).toBeVisible();
      await shootSheet(page, `passkey-waystone-${size}-choice.png`);

      await chooseNetwork(page, 'Waystone');
      await expect(page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', routes.own() ?? '');
      await shootSheet(page, `passkey-waystone-${size}-choice-receive.png`);

      // The sheet of the Send page opens its own Waystone wallet: its states while it loads, when the read is refused,
      // when Waystone stops, and where the account names another mode.
      await page.goBack();
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
      await deskAction(page, 'Send').click();
      await expect(page).toHaveURL(/\/wallet\/send(\?|$)/);
      // The page behind the sheet is in every shot: wait for its last part, the hint under the choice, before the first
      // one. Testnet has no Mainnet send panel.
      await expect(page.getByTestId('passkey-network-hint')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Paste', exact: true })).toHaveCount(0);
      const sendChoice = page.getByRole('group', { name: 'Network' }).getByRole('button', { name: 'Waystone' });
      const sheet = page.getByRole('dialog', { name: 'Send on Waystone' });
      const states: [string, Partial<WaystoneFixture>, (dialog: Locator) => Promise<void>][] = [
        [
          'loading',
          { account: 'hold' },
          (dialog) => expect(dialog.getByRole('status')).toHaveText('Loading Waystone …'),
        ],
        [
          'error',
          { account: 'error' },
          (dialog) =>
            expect(dialog.getByRole('alert')).toHaveText(
              'The DFX server did not answer. Please try again in a moment.',
            ),
        ],
        [
          'stopped',
          { account: 'ok', address: 'locked' },
          (dialog) =>
            expect(dialog.getByRole('alert')).toHaveText(
              'The DFX server keeps another stable Waystone address for this wallet and does not replace it. Waystone stopped.',
            ),
        ],
        [
          'not-offered',
          { address: 'ok', mode: 'isolated' },
          (dialog) => expect(dialog.getByRole('alert')).toHaveText('Waystone is not available in this environment.'),
        ],
      ];
      for (const [state, patch, check] of states) {
        Object.assign(routes.fixture, patch);
        await sendChoice.click();
        await expect(sheet.getByTestId('waystone-page-sheet')).toBeVisible();
        await check(sheet);
        await shootSheet(page, `passkey-waystone-${size}-page-sheet-${state}.png`);
        // A stop ends the session's ready mark, and the page offers Waystone only once its own check verified the
        // session again: wallet-api answers as before, and the choice is back before the next state.
        Object.assign(routes.fixture, { account: 'ok', address: 'ok', mode: 'shared' });
        // Closed by pointer, not by Escape: a key would give the chip, and the next sheet, a keyboard focus ring that
        // depends on the order of the states.
        await sheet.getByRole('button', { name: 'Close', exact: true }).click();
        await expect(sheet).toHaveCount(0);
        await expect(sendChoice).toBeVisible();
      }
    });
  });
}
