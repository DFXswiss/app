/**
 * The start page for a visitor without a session: the home screen with a language query, Back to it, and an unknown
 * address. Moved unchanged from auth.spec.ts.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: `/` is claimed by auth.spec.ts (registry/auth-account.ts), whose other cases open it; the old address
 * /wallet/waystone is no route of the app.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import { expect, test } from '../fixtures/environment';
import { normPath } from '../fixtures/routes';

test.describe('Start page', () => {
  test(
    '/?lang=en keeps the home service tiles for a signed-out visitor',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Start' },
        { type: 'topic-label', description: 'Language change keeps the start page' },
      ],
    },
    async ({ page }) => {
      await page.goto('/?lang=en');
      await page.waitForLoadState('networkidle');

      expect(normPath(new URL(page.url()).pathname)).toBe('/');
      await expect(page.getByText(/Access\s*DFX/i)).toBeVisible({ timeout: 15000 });
      await expect(page.locator('img[src$="/kaufen_en.jpg"]')).toBeVisible();
      await expect(page.locator('img[src$="/verkaufen_en.jpg"]')).toBeVisible();
      await expect(page.locator('img[src*="swap"]')).toBeVisible();
    },
  );

  test(
    'a root query keeps the home screen after parameter removal and browser Back',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Start' },
        { type: 'topic-label', description: 'Back button returns to the start page' },
      ],
    },
    async ({ page }) => {
      await page.goto('/?lang=en');
      await expect(page.locator('[data-dfx-tile="buy"]')).toBeVisible({ timeout: 15000 });
      await expect.poll(() => new URL(page.url()).search).toBe('');

      await page.getByRole('button', { name: 'Open menu' }).click();
      await page.locator('#dfx-navigation-menu').getByText('Buy', { exact: true }).click();
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).not.toBe('/');
      await page.goBack();

      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/');
      await expect(page.locator('img[src*="dfx.swiss/images/app/"]').first()).toBeAttached({ timeout: 15000 });
      await expect(page.getByText('Log in to DFX', { exact: true })).toHaveCount(0);
    },
  );

  // The old page /wallet/waystone is gone (owner decision of 2026-12-18): Waystone is a network of the main wallet
  // (passkey-waystone.tsx), with no page, experiment or offline demo of its own. Its old address answers like any unknown
  // path: the wallet's error page.
  test(
    '/wallet/waystone answers like an unknown path, with no Waystone page or offline demo',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Start' },
        { type: 'topic-label', description: 'Unknown address shows a clear page' },
      ],
    },
    async ({ page }) => {
      await page.goto('/wallet/waystone?lang=en');

      await expect(page.getByText('Oh, sorry, something went wrong', { exact: true })).toBeVisible({ timeout: 15000 });
      await expect(page.getByRole('heading', { name: /Waystone/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Run the offline demo' })).toHaveCount(0);
    },
  );
});
