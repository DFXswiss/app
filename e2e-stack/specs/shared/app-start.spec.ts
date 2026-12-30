/**
 * App start and login page: a visitor without a session opens the bare root `/`.
 *
 * Covered: `/` follows the switch rootLoginRedirect of the build under test. With it on, the app moves to /login and
 * shows the login card with the crypto wallet and mail tiles; with it off, `/` stays and shows the home screen with
 * its buy, sell and swap tiles. The switch is read from the switch set of the environment the run tests
 * (fixtures/environment.ts, featureSwitch): test.json in `ci`, dev.json, stg.json or prd.json on a real environment.
 * Also covered: the dark mode a link sets (`dark`, `theme`), on the login page.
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

  test(
    'a link with ?dark=1 turns the app dark until a link with ?theme=light turns it light again',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Start' },
        { type: 'topic-label', description: 'Dark mode by link' },
      ],
    },
    async ({ page }) => {
      const html = page.locator('html');
      const heading = page.getByText('Log in to DFX', { exact: true });
      const DARK = 'rgb(7, 36, 64)';
      const WHITE = 'rgb(255, 255, 255)';

      // The parameter leaves the address, the others stay.
      await page.goto('/login?lang=en&dark=1');
      await expect(heading).toBeVisible({ timeout: 15000 });
      await expect(html).toHaveClass(/(^|\s)dark(\s|$)/);
      await expect(page.locator('#app-root')).toHaveCSS('background-color', DARK);
      await expect(heading).toHaveCSS('color', WHITE);
      expect(new URL(page.url()).searchParams.has('dark')).toBe(false);

      // The choice is kept for the next visit, without a parameter.
      await page.goto('/login');
      await expect(heading).toBeVisible({ timeout: 15000 });
      await expect(page.locator('#app-root')).toHaveCSS('background-color', DARK);

      await page.goto('/login?theme=light');
      await expect(heading).toBeVisible({ timeout: 15000 });
      await expect(html).not.toHaveClass(/(^|\s)dark(\s|$)/);
      await expect(page.locator('#app-root')).toHaveCSS('background-color', WHITE);
      expect(new URL(page.url()).searchParams.has('theme')).toBe(false);

      // An encoded parameter counts as well, also behind a value that names no theme, which stays in the address.
      await page.goto('/login?dark=blue&%64ark=%31');
      await expect(heading).toBeVisible({ timeout: 15000 });
      await expect(html).toHaveClass(/(^|\s)dark(\s|$)/);
      await expect(page.locator('#app-root')).toHaveCSS('background-color', DARK);
      expect(new URL(page.url()).search).toBe('?dark=blue');

      await page.reload();
      await expect(heading).toBeVisible({ timeout: 15000 });
      await expect(html).toHaveClass(/(^|\s)dark(\s|$)/);
      await expect(page.locator('#app-root')).toHaveCSS('background-color', DARK);
      expect(new URL(page.url()).search).toBe('?dark=blue');

      // `1=extra` is no value of `dark`: `theme` decides, and the unknown value stays.
      await page.goto('/login?theme=light&dark=1=extra');
      await expect(heading).toBeVisible({ timeout: 15000 });
      await expect(html).not.toHaveClass(/(^|\s)dark(\s|$)/);
      await expect(page.locator('#app-root')).toHaveCSS('background-color', WHITE);
      expect(new URL(page.url()).search).toBe('?dark=1=extra');
    },
  );
});
