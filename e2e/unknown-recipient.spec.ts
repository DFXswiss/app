import { test, expect, Page } from '@playwright/test';

/**
 * Handbook baselines: the hint for a recipient DFX does not know, on /invoice and /stickers. The name
 * comes from a shared link and carries tags; the hint shows them as text inside the bold name.
 *
 * Runs against the local API, which answers an unknown recipient with 404. These are handbook
 * baselines, not the real test of the hint; that is e2e-stack/specs/payment-links.spec.ts and
 * e2e-stack/specs/sepa-misc.spec.ts ("… with markup from the link is shown as text").
 */

const MARKUP_NAME = '<link>Pay here</link> <strong>now</strong>';

async function openWithName(page: Page, screenPath: string, param: string): Promise<void> {
  await page.goto(`${screenPath}?${param}=${encodeURIComponent(MARKUP_NAME)}`);
  await page.waitForLoadState('networkidle');
  const name = page.getByText(MARKUP_NAME, { exact: true });
  await expect(name).toBeVisible({ timeout: 15000 });
  // The app scrolls inside its own container, so a full-page shot does not reach the hint below the form.
  await name.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
}

test.describe('Unknown recipient hint - Visual Regression Tests', () => {
  test('1. invoice with an unknown recipient from the link', async ({ page }) => {
    await openWithName(page, '/invoice', 'recipient');

    await expect(page).toHaveScreenshot('unknown-recipient-01-invoice.png', { fullPage: true, maxDiffPixels: 5000 });
  });

  test('2. stickers with an unknown route from the link', async ({ page }) => {
    await openWithName(page, '/stickers', 'route');

    await expect(page).toHaveScreenshot('unknown-recipient-02-stickers.png', { fullPage: true, maxDiffPixels: 5000 });
  });
});
