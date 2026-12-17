import { expect, test, type Page } from './visual/fixtures';
import {
  expectButtonsFollowContent,
  installPasskeySpecHooks,
  openDesk,
  registerUnlockedDesk,
  repaintVisibleStage,
} from './helpers/passkey-spec';

// The direct entry for a new wallet, /wallet/new (switch walletNewEntry, on in test.json): the welcome step at once with
// the switch to the login of an existing wallet, and the question about a wallet that is already open on this device,
// with its confirmation. Desktop and phone. Synthetic fixtures of the passkey specs only; nothing leaves the browser.
test.describe.configure({ mode: 'parallel' });

installPasskeySpecHooks();

const PHONE = { width: 390, height: 844 };

// Moves the app's router to /wallet/new the way a link of the app does (history entry and popstate): the platform
// check and the routes of the spec stay as they are.
async function goToNewEntry(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.history.pushState({}, '', '/wallet/new');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet/new');
}

for (const phone of [false, true]) {
  const suffix = phone ? '-phone' : '';

  test(`shows the welcome step of a new wallet at once${phone ? ' on a phone' : ''}`, async ({ page }) => {
    if (phone) await page.setViewportSize(PHONE);
    await openDesk(page, 'unlocked');
    // 09:05 in the browser's time zone (Europe/Zurich, UTC+1 in November), whatever the runner's zone is.
    await page.clock.setFixedTime(new Date('2026-11-28T08:05:00Z'));
    await goToNewEntry(page);

    await expect(page.getByRole('heading', { name: 'Welcome to your DFX wallet' })).toBeVisible();
    await expect(page.getByLabel('Wallet name')).toHaveValue('DFX Wallet 2026-11-28 09:05');
    await expect(page.getByRole('button', { name: 'Log in with existing wallet' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in', exact: true })).toHaveCount(0);
    if (phone) await expectButtonsFollowContent(page);
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot(`passkey-new-entry-welcome${suffix}.png`, { fullPage: !phone });

    // the switch leads to the login card of /wallet, which waits for Log in
    await page.getByRole('button', { name: 'Log in with existing wallet' }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
    await expect(page.getByRole('button', { name: 'Log in', exact: true })).toBeVisible();
  });

  test(`asks about the wallet open on this device before a new one${phone ? ' on a phone' : ''}`, async ({ page }) => {
    if (phone) await page.setViewportSize(PHONE);
    await registerUnlockedDesk(page);
    await goToNewEntry(page);

    await expect(page.getByRole('heading', { name: 'Your wallet is open on this device' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open my wallet' })).toBeVisible();
    await expect(page.getByTestId('passkey-flow-back').getByRole('button', { name: 'Back to DFX' })).toBeVisible();
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot(`passkey-new-entry-open${suffix}.png`, { fullPage: !phone });

    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await expect(page.getByTestId('passkey-new-entry-confirm')).toContainText('It is not deleted');
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot(`passkey-new-entry-confirm${suffix}.png`, { fullPage: !phone });

    // Cancel keeps the wallet; Open my wallet shows it on /wallet
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Open my wallet' }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  });
}

// The confirmed path: the open wallet is signed out like Sign out of its settings, then the welcome step shows.
test('signs the open wallet out only after the confirmation and shows the welcome step', async ({ page }) => {
  await registerUnlockedDesk(page);
  await goToNewEntry(page);
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await page.getByRole('button', { name: 'Sign out and create a new wallet' }).click();

  await expect(page.getByRole('heading', { name: 'Welcome to your DFX wallet' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe('/wallet/new');
});
