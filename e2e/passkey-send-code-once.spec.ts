import { expect, test, type Page } from './visual/fixtures';
import { openDesk, registerThroughGuidance, type DeskRouteOptions } from './helpers/passkey-wallet';
import { waitForGlassRest } from './helpers/passkey-spec';

// Temporary: a copy of one test of passkey-wallet-states.spec.ts, whose file is too long for one part of the update run.
// It goes again as soon as its picture is made.
const MOBILE = { width: 390, height: 844 };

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
