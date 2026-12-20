import type { Locator, Page } from '@playwright/test';
import { expect, imagesLoaded, test } from './visual/fixtures';
import { openCameraFixture } from './helpers/passkey-spec';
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
// and its Receive and Send sheets, and the Network choice of /wallet/receive and /wallet/send with its sheet, with the
// wallet's triple Waystone wallet of the pinned @dfx.swiss/wallet (WaystoneTripleWallet, DFXswiss/packages#392).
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
  await openDesk(page, 'unlocked', true, { origin: DEV_ORIGIN, config: WAYSTONE_CONFIG });
  const routes = await installWaystoneRoutes(page, patch);
  // The sheets over /wallet show the page behind them: wait for its last part, the wallet's Bitcoin account and its
  // history, as registerUnlockedDesk does for the same page.
  // The DEV host's build is Bitcoin mainnet (DFXswiss/packages#393); the gate's local host is BitcoinRegtest.
  const account = page.waitForResponse((response) =>
    /\/bitcoin\/(Bitcoin|BitcoinRegtest)\/account$/.test(response.url()),
  );
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await account;
  await expect(page.getByText('Received Bitcoin', { exact: true })).toBeVisible();
  expect(new URL(page.url()).origin).toBe(DEV_ORIGIN);
  return routes;
}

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

  test('shows a grant of an earlier address as such, without status or link, and no balance from it', async ({
    page,
  }) => {
    await openWaystone(page, SECTION_VIEWPORT, { grant: 'retired' });
    await expectShared(page);
    const grant = section(page).getByTestId('waystone-grant');
    await expect(grant).toHaveAttribute('data-retired', 'true');
    await expect(grant).toContainText(
      'The one-time grant is linked to an earlier address of this wallet. No new grant is available.',
    );
    await expect(section(page).getByTestId('waystone-grant-link')).toHaveCount(0);
    await expect(section(page).getByTestId('waystone-balance')).toHaveText('0 sats');
    await expect(section(page)).toHaveScreenshot('passkey-waystone-section-grant-retired.png');
  });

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

  test('stops where wallet-api refuses the key of the wallet', async ({ page }) => {
    await openWaystone(page, SECTION_VIEWPORT, { address: 'key-refused' });
    await expect(section(page).getByTestId('waystone-stopped')).toHaveText(
      'The DFX server refused the key of this wallet. Waystone stopped.',
    );
    await expect(section(page).getByTestId('waystone-retry')).toHaveCount(0);
    await expect(section(page)).toHaveScreenshot('passkey-waystone-section-key-refused.png');
  });
});

for (const size of Object.keys(SIZES) as Size[]) {
  test.describe(`the Waystone sheets on the ${size}`, () => {
    test('Receive, then a payment from the recipient to its result', async ({ page }) => {
      const routes = await openWaystone(page, SIZES[size], { submit: 'hold' });
      await expectShared(page);

      await section(page).getByRole('button', { name: 'Receive', exact: true }).click();
      const receive = page.getByRole('dialog', { name: 'Receive on Waystone' });
      await expect(receive.getByTestId('waystone-receive-address')).toHaveText(routes.own() ?? '');
      await expect(receive.getByTestId('waystone-receive-qr')).toBeVisible();
      await shootSheet(page, `passkey-waystone-${size}-receive.png`);
      await page.keyboard.press('Escape');
      await expect(receive).toHaveCount(0);

      await section(page).getByRole('button', { name: 'Send', exact: true }).click();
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
      // wallet-api#231's fee of a triple payment with one input: its exact vsize at 1 sat/vB, 1670 sats.
      await expect(send.getByTestId('waystone-review-fee')).toHaveText('1670 sats');
      await expect(send.getByTestId('waystone-review')).toContainText('3670 sats');
      // The coin of 10000 sats pays 2000 and the fee; 6330 come back.
      await expect(send.getByTestId('waystone-review-change')).toHaveText('6330 sats');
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

    test("wallet-api's refusal of a prepare made before the triple address shows at the amount and sends nothing", async ({
      page,
    }) => {
      await openWaystone(page, SIZES[size], { submit: 'stale' });
      await expectShared(page);
      await section(page).getByRole('button', { name: 'Send', exact: true }).click();
      const send = page.getByRole('dialog', { name: 'Send on Waystone' });
      await send.getByRole('button', { name: 'Enter', exact: true }).click();
      await send.getByRole('textbox', { name: 'Waystone address' }).fill(WAYSTONE_DESTINATION);
      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      await send.getByLabel('Amount in sats (at least 1000)').fill('2000');
      await send.getByRole('button', { name: 'Continue', exact: true }).click();
      await send.getByTestId('waystone-confirm').click();
      await expect(send.getByRole('alert')).toHaveText(
        'This payment was prepared for an earlier address of this wallet. Nothing was sent. Please start the payment again.',
      );
      await expect(send.getByTestId('waystone-send')).toHaveAttribute('data-stage', 'amount');
      await shootSheet(page, `passkey-waystone-${size}-send-stale.png`);
    });

    test('the Network choice of the Receive and Send pages and its sheet', async ({ page }) => {
      const routes = await openWaystone(page, SIZES[size]);
      await expectShared(page);

      await deskAction(page, 'Receive').click();
      await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/);
      const network = page.getByRole('group', { name: 'Network' });
      await expect(network).toBeVisible();
      // The shot waits for the last part of the page, the receive panel of the wallet's Bitcoin, not only the choice.
      await expect(page.getByTestId('passkey-receive-qr')).toBeVisible();
      await shootSheet(page, `passkey-waystone-${size}-choice.png`);

      await network.getByRole('button', { name: 'Waystone' }).click();
      const receive = page.getByRole('dialog', { name: 'Receive on Waystone' });
      await expect(receive.getByTestId('waystone-receive-address')).toHaveText(routes.own() ?? '');
      await shootSheet(page, `passkey-waystone-${size}-choice-receive.png`);
      await page.keyboard.press('Escape');
      await expect(receive).toHaveCount(0);

      // The sheet of the Send page opens its own Waystone wallet: its states while it loads, when the read is refused,
      // when Waystone stops, and where the account names another mode.
      await page.goBack();
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
      await deskAction(page, 'Send').click();
      await expect(page).toHaveURL(/\/wallet\/send(\?|$)/);
      // The page behind the sheet is in every shot: wait for its last part, the action row, before the first one.
      await expect(page.getByRole('button', { name: 'Paste', exact: true })).toBeVisible();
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
