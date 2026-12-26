/**
 * App start and login page: a visitor without a session opens the bare root `/`.
 *
 * Covered: `/` follows the switch rootLoginRedirect of the build under test. With it on, the app moves to /login and
 * shows the login card with the crypto wallet and mail tiles; with it off, `/` stays and shows the home screen with
 * its buy, sell and swap tiles. The switch is read from the switch set of the environment the run tests
 * (fixtures/environment.ts, featureSwitch): the switch set of the run in `ci`, dev.json, stg.json or prd.json on a real environment.
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json, so the same case runs in every place it is switched on for.
 *
 * Owns no route: `/` and `/login` are claimed by auth.spec.ts (registry/auth-account.ts), whose other cases open them.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import { expect, featureSwitch, test } from '../fixtures/environment';
import { normPath } from '../fixtures/routes';

test.describe('App start', () => {
  test(
    '/ follows rootLoginRedirect: the login screen, or the home screen when it is off',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Start' },
        { type: 'topic-label', description: 'Start page opens' },
      ],
    },
    async ({ page }) => {
      await page.goto('/');

      // Each branch waits for what its page shows (the login card, or the home screen's copy) before its checks.
      if (featureSwitch('rootLoginRedirect')) {
        await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/login');
        await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 15000 });
        await expect(page.locator('[data-dfx-tile="login-with-crypto-wallet"]')).toBeVisible();
        await expect(page.locator('[data-dfx-tile="login-with-mail"]')).toBeVisible();
      } else {
        await expect(page.getByText(/Access\s*DFX/i)).toBeVisible({ timeout: 15000 });
        expect(normPath(new URL(page.url()).pathname)).toBe('/');
        await expect(page.locator('img[src$="/kaufen_en.jpg"]')).toBeVisible();
        await expect(page.locator('img[src$="/verkaufen_en.jpg"]')).toBeVisible();
        await expect(page.locator('img[src*="swap"]')).toBeVisible();
      }
    },
  );
});
