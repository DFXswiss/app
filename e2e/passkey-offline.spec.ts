import { expect, test, type Page } from './visual/fixtures';
import { waitForGlassRest } from './helpers/passkey-spec';
import { openDesk, registerThroughGuidance } from './helpers/passkey-wallet';

// Baselines of the offline view of the passkey wallet (switch walletOfflineView): the wallet loaded from wallet-api,
// then the browser goes offline, and the desk shows the last synced state read-only with "Last synchronized on <date
// time>" (PasskeyOfflineDesk of passkey-desk.tsx). Two variants: with the asset list of the portfolio (wallet-api
// feature portfolioHistory on) and with the account's own Bitcoin row (the portfolio switched off with the handbook
// flag of passkey-desk.tsx), opened with Show wallet. The page clock is
// fixed, so the line shows the same date and time in every run. Every state is listed in
// e2e/visual/passkey-catalog.json. The wallet-api answers are fixtures (see helpers/passkey-wallet.ts); these shots do
// not prove the offline behaviour, which e2e-stack/specs/passkey-offline.spec.ts and passkey-reload.spec.ts test.

test.describe.configure({ mode: 'parallel' });

const MOBILE = { width: 390, height: 844 };
// The time of the sync the line names.
const SYNCED = new Date('2026-12-12T09:30:00.000Z');

async function openOffline(page: Page): Promise<void> {
  await page.clock.setFixedTime(SYNCED);
  await page.setViewportSize(MOBILE);
  await openDesk(page, 'unlocked', true);
  await registerThroughGuidance(page);
  await expect(page.getByText('Received Bitcoin', { exact: true })).toBeAttached();
  // The offline view shows what the desk showed last, and the total has an answer of its own: wait for it as well.
  await expect(page.getByTestId('passkey-test-value')).toBeVisible();
  await page.context().setOffline(true);
  const notice = page.getByTestId('passkey-offline');
  await expect(notice).toBeVisible();
  await expect(notice.getByText(/^Last synchronized on .+/)).toBeVisible();
}

test.describe('Passkey wallet offline states', () => {
  test.afterEach(async ({ context }) => {
    await context.setOffline(false);
  });

  test('shows the last synced state with the asset list read-only', async ({ page }) => {
    await openOffline(page);
    await expect(page.getByTestId('passkey-asset-row').first()).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-offline-assets.png', { fullPage: true });
  });

  test('shows the last synced state with the Bitcoin row of the account read-only', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __dfxHandbookPortfolioOff?: boolean }).__dfxHandbookPortfolioOff = true;
    });
    await openOffline(page);
    await page.getByRole('button', { name: 'Show wallet' }).first().click();
    await expect(page.locator('#passkey-wallet-details')).toContainText('BTC');
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-offline-bitcoin.png', { fullPage: true });
  });
});
