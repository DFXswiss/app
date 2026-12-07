import { test, expect, Route } from '@playwright/test';

/**
 * Handbook baselines: the error screen and what it shows.
 *  1. A message in the URL the app does not own → the generic text.
 *  2. A text the API's mail-login redirect sends (/error?msg=Login%20link%20expired) → the app's text.
 *  3. A failed mail login (/mail-login): the screen hands the API message over in router state.
 *
 * Variant 2 opens the address the API's redirect sends. Variant 3 needs a failing redirect call,
 * which the local API does not produce, so that one call is answered by page.route.
 * These are handbook baselines, not the real test of the screen; that is the /error block of
 * e2e-stack/specs/auth.spec.ts.
 */

test.describe('Error screen - Visual Regression Tests', () => {
  test('1. foreign message in the URL shows the generic text', async ({ page }) => {
    await page.goto(`/error?msg=${encodeURIComponent('Your account is locked. Call +41 00 000 00 00.')}`);
    await page.waitForLoadState('networkidle');
    await expect(page.getByText(/Please return to the previous page/)).toBeVisible({ timeout: 15000 });

    await expect(page).toHaveScreenshot('error-screen-01-foreign-message.png', { fullPage: true, maxDiffPixels: 5000 });
  });

  // The address the API's mail-login redirect sends for an expired or unknown login code. Opened
  // directly, because the redirect's host is the API's configured frontend, not this dev server.
  test('2. expired mail-login link shows the known API text', async ({ page }) => {
    await page.goto('/error?msg=Login%20link%20expired');
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('Login link expired', { exact: true })).toBeVisible({ timeout: 15000 });

    await expect(page).toHaveScreenshot('error-screen-02-login-link-expired.png', {
      fullPage: true,
      maxDiffPixels: 5000,
    });
  });

  test('3. failed mail login shows the API message', async ({ page }) => {
    await page.route('**/v1/auth/mail/redirect**', (route: Route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 503, message: 'Service temporarily unavailable' }),
      }),
    );
    await page.goto('/mail-login?otp=handbook-login-code');
    await page.waitForURL((url) => url.pathname === '/error', { timeout: 30000 });
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('Service temporarily unavailable', { exact: true })).toBeVisible({ timeout: 15000 });

    await expect(page).toHaveScreenshot('error-screen-03-mail-login-failed.png', {
      fullPage: true,
      maxDiffPixels: 5000,
    });
  });
});
