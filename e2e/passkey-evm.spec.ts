import type { Page } from '@playwright/test';
import { EVM_CONFIG, EVM_RECIPIENT, installEvmRoutes, type EvmRouteOptions } from './helpers/passkey-evm';
import { waitForGlassRest, walletPage } from './helpers/passkey-spec';
import { openDesk, registerThroughGuidance } from './helpers/passkey-wallet';
import { expect, test } from './visual/fixtures';

// Sending on the EVM networks (`/wallet/send/evm`), which the wallet offers while wallet-api's config reports the family
// `evm` and one of its networks as on: the form, the review of the transaction the device checked, the result, and the
// payments on their way with Speed up and Cancel payment, on the phone and on the desktop, in the glass design and in the
// classic one. wallet-api is answered by the gate (helpers/passkey-evm.ts); the wallet package checks and signs as it
// does for a user. Every state is listed in e2e/visual/passkey-catalog.json.

test.describe.configure({ mode: 'parallel' });

const SIZES = {
  desk: { width: 1280, height: 720 },
  phone: { width: 390, height: 844 },
} as const;
const TITLE = 'Send on Ethereum & EVM';

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

async function openHome(page: Page, options: EvmRouteOptions): Promise<void> {
  // The session names its wallet account, as wallet-api does: the device keeps its payments under that id.
  await openDesk(page, 'unlocked', true, { config: EVM_CONFIG, sparkAccount: true });
  await installEvmRoutes(page, options);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await page.getByRole('link', { name: 'Wallet home' }).click();
  await expect(page).toHaveURL(/\/wallet(?:\?|$)/);
}

async function openForm(page: Page, options: EvmRouteOptions = {}): Promise<void> {
  await openHome(page, options);
  await page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name: 'Send or sell' }).click();
  await walletPage(page, 'Send')
    .getByRole('button', { name: new RegExp(`^${TITLE}`) })
    .click();
  await expect(page).toHaveURL(/\/wallet\/send\/evm/);
}

async function fill(page: Page, amount = '0.25'): Promise<void> {
  await page.getByLabel('Recipient').fill(EVM_RECIPIENT);
  await page.getByLabel(/^Amount \(/).fill(amount);
}

async function shoot(page: Page, name: string): Promise<void> {
  await page.mouse.move(0, 0);
  await waitForGlassRest(page);
  await expect(page).toHaveScreenshot(name, { fullPage: true });
}

// The payments on their way stand below the form; the wallet scrolls in its own frame, so a full-page shot cuts them off.
async function shootOutgoing(page: Page, name: string): Promise<void> {
  await page.getByTestId(/^passkey-evm-(?:outgoing|cancelled)$/).scrollIntoViewIfNeeded();
  await shoot(page, name);
}

for (const [device, viewport] of Object.entries(SIZES)) {
  test.describe(`sending on the EVM networks on ${device}`, () => {
    test.beforeEach(({ page }) => page.setViewportSize(viewport));

    test('sends a coin: the selection, the form, the review and the result', async ({ page }) => {
      await openHome(page, {});
      await page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name: 'Send or sell' }).click();
      const row = walletPage(page, 'Send').getByRole('button', { name: new RegExp(`^${TITLE}`) });
      await expect(row).toBeEnabled();
      await shoot(page, `passkey-evm-choice-${device}.png`);
      await row.click();
      await expect(page.getByTestId('passkey-evm-available')).toHaveText('Available 1.25 ETH');
      await shoot(page, `passkey-evm-form-${device}.png`);
      await fill(page);
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(page.getByTestId('passkey-evm-amount')).toContainText('0.25 ETH');
      await shoot(page, `passkey-evm-review-${device}.png`);
      await page.getByRole('button', { name: 'Confirm and send' }).click();
      await expect(page.getByRole('heading', { name: 'Payment sent' })).toBeVisible();
      await shoot(page, `passkey-evm-sent-${device}.png`);
      await page.getByRole('button', { name: 'Done' }).click();
      await expect(page).toHaveURL(/\/wallet(?:\?|$)/);
    });

    test('sends the maximum of a token at the fast fee', async ({ page }) => {
      await openForm(page);
      await page.getByLabel('Asset').selectOption('ZCHF');
      await page.getByLabel('Recipient').fill(EVM_RECIPIENT);
      await page.getByRole('button', { name: 'Maximum' }).click();
      await page.getByRole('button', { name: 'Fast' }).click();
      await shoot(page, `passkey-evm-form-maximum-${device}.png`);
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(page.getByTestId('passkey-evm-amount')).toContainText('ZCHF');
    });

    test('names the coin that does not cover the fee, and what a field still needs', async ({ page }) => {
      await openForm(page, { feeMissing: true });
      await page.getByRole('button', { name: 'Continue' }).click();
      await shoot(page, `passkey-evm-form-field-error-${device}.png`);
      await fill(page);
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(page.getByTestId('passkey-evm-failure')).toContainText('0.000042 ETH are missing');
      await shoot(page, `passkey-evm-fee-missing-${device}.png`);
    });

    test('holds the review while the payment is submitted', async ({ page }) => {
      await openForm(page, { submit: 'hold' });
      await fill(page);
      await page.getByRole('button', { name: 'Continue' }).click();
      await page.getByRole('button', { name: 'Confirm and send' }).click();
      await expect(page.getByRole('button', { name: 'Sending…' })).toBeDisabled();
      await shoot(page, `passkey-evm-sending-${device}.png`);
    });

    test('speeds a payment up and cancels it', async ({ page }) => {
      await openForm(page, { outgoing: 'open' });
      await shootOutgoing(page, `passkey-evm-outgoing-${device}.png`);
      await page.getByRole('button', { name: 'Speed up' }).click();
      await expect(page.getByRole('heading', { name: 'Speed up this payment?' })).toBeVisible();
      await shoot(page, `passkey-evm-speed-up-${device}.png`);
      // The one way back, top left: nothing was sent.
      await page.getByRole('button', { name: 'Back' }).click();
      await page.getByRole('button', { name: 'Cancel payment' }).click();
      await expect(page.getByRole('heading', { name: 'Cancel this payment?' })).toBeVisible();
      await shoot(page, `passkey-evm-cancel-${device}.png`);
      await page.getByRole('button', { name: 'Cancel payment' }).click();
      await expect(page.getByRole('heading', { name: 'The cancellation was sent.' })).toBeVisible();
      await shoot(page, `passkey-evm-cancel-sent-${device}.png`);
    });

    for (const outgoing of ['cancelling', 'refused'] as const) {
      test(`shows a payment on its way that is ${outgoing}`, async ({ page }) => {
        await openForm(page, { outgoing });
        await expect(page.getByTestId('passkey-evm-outgoing-status')).toHaveText(
          outgoing === 'cancelling' ? 'Cancelling…' : 'Being sent',
        );
        await expect(page.getByRole('button', { name: 'Speed up' })).toHaveCount(0);
        await shootOutgoing(page, `passkey-evm-outgoing-${outgoing}-${device}.png`);
      });
    }

    test('says that a cancelled payment does not arrive any more', async ({ page }) => {
      await openForm(page, { outgoing: 'cancelled' });
      await expect(page.getByTestId('passkey-evm-cancelled')).toContainText('This payment was cancelled.');
      await shootOutgoing(page, `passkey-evm-cancelled-${device}.png`);
    });

    test('offers to load the assets again', async ({ page }) => {
      await openForm(page, { registryFails: true });
      await expect(page.getByTestId('passkey-evm-assets-failed')).toBeVisible();
      await shoot(page, `passkey-evm-assets-failed-${device}.png`);
    });

    test('starts no payment while the storage of the browser does not respond', async ({ page }) => {
      // Only the records of the EVM payments are listed by their keys (passkey-evm-records.ts).
      await page.addInitScript(() => {
        IDBObjectStore.prototype.getAllKeys = () => {
          throw new Error('storage refused');
        };
      });
      await openForm(page);
      await expect(page.getByTestId('passkey-evm-assets-failed')).toContainText('The storage of this browser');
      await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(0);
      await shoot(page, `passkey-evm-storage-${device}.png`);
    });
  });
}

// The package submits a payment without an answer six times, over about sixteen seconds, before it reports it.
test('keeps a payment whose submit got no answer', async ({ page }) => {
  await page.setViewportSize(SIZES.phone);
  await openForm(page, { submit: 'lost' });
  await fill(page);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Confirm and send' }).click();
  await expect(page.getByTestId('passkey-evm-unknown')).toBeVisible({ timeout: 45_000 });
  await shoot(page, 'passkey-evm-unknown-phone.png');
});

test('leads to a confirmed payment without an outcome after a reload, not to a new one', async ({ page }) => {
  await page.setViewportSize(SIZES.phone);
  await openForm(page, { submit: 'hold' });
  await fill(page);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Confirm and send' }).click();
  await expect(page.getByRole('button', { name: 'Sending…' })).toBeDisabled();
  await page.reload();
  // The reload locks the wallet, and the gate's authenticator dismisses the first prompt of every page.
  const unknown = page.getByTestId('passkey-evm-unknown');
  await expect(async () => {
    await page
      .getByRole('button', { name: /^Log in(?: with existing wallet)?$/ })
      .first()
      .click({ timeout: 3_000 });
    await expect(unknown).toBeVisible({ timeout: 8_000 });
  }).toPass({ timeout: 45_000 });
  await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(0);
  await shoot(page, 'passkey-evm-unknown-reload-phone.png');
});

test('says that sending is not available while the family evm is off', async ({ page }) => {
  await page.setViewportSize(SIZES.phone);
  await openDesk(page, 'unlocked', true);
  await registerThroughGuidance(page);
  await page.getByRole('link', { name: 'Wallet home' }).click();
  await page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name: 'Send or sell' }).click();
  await expect(walletPage(page, 'Send').getByRole('button', { name: /^Scan QR code/ })).toBeVisible();
  await expect(walletPage(page, 'Send').getByRole('button', { name: new RegExp(`^${TITLE}`) })).toHaveCount(0);
});

// walletGlassDesign has no runtime switch-off: the scripts arrive as built but for its value.
test.describe('in the classic design', () => {
  test.use({ serviceWorkers: 'block' });

  test.beforeEach(async ({ page }) => {
    await page.route(/\/static\/js\/.*\.js$/, async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(
        /(\\?"?walletGlassDesign\\?"?:\s*)(?:true|!0)/g,
        (_match, name: string) => `${name}false`,
      );
      await route.fulfill({ response, body });
    });
  });

  for (const [device, viewport] of Object.entries(SIZES)) {
    test(`opens from the Send page and shows the form and the review on ${device}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openHome(page, {});
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.getByTestId('passkey-evm-entry')).toBeVisible();
      await shoot(page, `passkey-evm-classic-entry-${device}.png`);
      await page.getByTestId('passkey-evm-entry').click();
      await expect(page.getByTestId('passkey-evm-available')).toHaveText('Available 1.25 ETH');
      await expect(page.locator('.dfx-wallet-glass')).toHaveCount(0);
      await shoot(page, `passkey-evm-classic-form-${device}.png`);
      await fill(page);
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(page.getByTestId('passkey-evm-amount')).toContainText('0.25 ETH');
      await shoot(page, `passkey-evm-classic-review-${device}.png`);
    });
  }
});
