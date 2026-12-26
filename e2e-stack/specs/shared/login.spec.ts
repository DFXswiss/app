/**
 * The login pages for a visitor without a session: the way back to the start page from /login, /login/wallet and
 * /connect, the wallet tiles of /login/wallet and /connect, and the header logo of /login/mail. Moved unchanged from
 * auth.spec.ts; the case for /login/wallet and /connect, a loop there, is one test per page here, with the same titles.
 *
 * The switches rootLoginRedirect and walletEntryPoints are read from the switch set of the environment the run tests
 * (fixtures/environment.ts, featureSwitch): the switch set of the run in `ci`, as auth.spec.ts read them.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /login, /login/wallet, /login/mail and /connect are claimed by auth.spec.ts (registry/auth-account.ts),
 * whose other cases open them.
 *
 * What the test plants: nothing. No login, no database, no test data.
 */

import type { Page } from '@playwright/test';
import { expect, featureSwitch, test } from '../fixtures/environment';
import { normPath } from '../fixtures/routes';

/** Where a bare `/` ends for a visitor without a session: the login card, or the home screen with the switch off. */
async function expectSignedOutRoot(page: Page): Promise<void> {
  if (featureSwitch('rootLoginRedirect')) {
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/login');
    await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.locator('[data-dfx-tile="login-with-mail"]')).toBeVisible();
  } else {
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/');
    await expect(page.getByText(/Access\s*DFX/i)).toBeVisible({ timeout: 15000 });
    await expect(page.locator('img[src$="/kaufen_en.jpg"]')).toBeVisible();
    await expect(page.locator('img[src$="/verkaufen_en.jpg"]')).toBeVisible();
  }
}

/** Back on a wallet page (/login/wallet, /connect) leaves for / with the home screen. */
async function expectBackToHome(page: Page, route: string): Promise<void> {
  await page.goto(`${route}?lang=en`);

  // The page is ready when it shows its wallet tiles and the app has taken `lang` out of the address (a replace after
  // its start, src/contexts/app-handling.context.tsx): only then does Back act on the page's own history.
  await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 15000 });
  await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe(route);
  await expect.poll(() => new URL(page.url()).searchParams.has('lang'), { timeout: 15000 }).toBe(false);

  await page.getByRole('button', { name: 'Back', exact: true }).click();

  await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/');
  await expect(page.getByText(/Access\s*DFX/i)).toBeVisible({ timeout: 15000 });
  await expect(page.locator('img[src$="/kaufen_en.jpg"]')).toBeVisible();
  await expect(page.locator('img[src$="/verkaufen_en.jpg"]')).toBeVisible();
  await expect(page.getByText('Log in to DFX', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Choose a wallet to continue', { exact: true })).toHaveCount(0);
  await expect(page.locator('.dfx-wallet-auth')).toHaveCount(0);
}

test.describe('Login pages', () => {
  test(
    'Back on /login leaves for /, never Buy, Sell and Swap inside the login card',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Login' },
        { type: 'topic-label', description: 'Back from login returns to the start page' },
      ],
    },
    async ({ page }) => {
      await page.goto('/login?lang=en');

      const card = page.getByRole('region', { name: 'Log in to DFX' });
      await expect(card).toBeVisible({ timeout: 15000 });
      await expect(page.getByText('Choose how to continue', { exact: true })).toBeVisible();
      // Ready when the app has also taken `lang` out of the address (see expectBackToHome).
      await expect.poll(() => new URL(page.url()).searchParams.has('lang'), { timeout: 15000 }).toBe(false);

      await page.getByRole('button', { name: 'Back', exact: true }).click();

      // The grid of /: hero copy and image tiles. No sign-in heading or wallet prompt above the actions.
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/');
      await expect(page.getByText(/Access\s*DFX/i)).toBeVisible({ timeout: 15000 });
      await expect(page.locator('img[src$="/kaufen_en.jpg"]')).toBeVisible();
      await expect(page.locator('img[src$="/verkaufen_en.jpg"]')).toBeVisible();
      await expect(page.getByText('Log in to DFX', { exact: true })).toHaveCount(0);
      await expect(page.getByText('Choose a wallet to continue', { exact: true })).toHaveCount(0);
      await expect(page.locator('.dfx-wallet-auth')).toHaveCount(0);

      // A tile tapped from there follows the rules of /: Buy opens its asset grid, not a sign-in card.
      await page.locator('[data-dfx-tile="buy"]').click();
      await expect(page.locator('[data-dfx-tile="bitcoin"]')).toBeVisible({ timeout: 15000 });
      await expect(page.locator('.dfx-wallet-auth')).toHaveCount(0);
      await expect(page.getByText('Log in to DFX', { exact: true })).toHaveCount(0);
    },
  );

  test(
    'Back on /login/wallet leaves for / with the home screen',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Login' },
        { type: 'topic-label', description: 'Back from wallet login returns to the start page' },
      ],
    },
    async ({ page }) => {
      await expectBackToHome(page, '/login/wallet');
    },
  );

  test(
    'Back on /connect leaves for / with the home screen',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Login' },
        { type: 'topic-label', description: 'Back from connect returns to the start page' },
      ],
    },
    async ({ page }) => {
      await expectBackToHome(page, '/connect');
    },
  );

  test(
    '/login/wallet shows wallet selection tiles',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Login' },
        { type: 'topic-label', description: 'Wallet login lists the wallets' },
      ],
    },
    async ({ page }) => {
      await page.goto('/login/wallet');

      // Ready when the wallet tiles show; the checks of absence come after that, on the rendered page.
      await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 15000 });
      expect(normPath(new URL(page.url()).pathname)).toBe('/login/wallet');
      // Distinct from /login: no "Log in to DFX", wallets page tiles instead.
      await expect(page.getByText('Log in to DFX', { exact: true })).toHaveCount(0);
      await expect(page.locator('[data-dfx-tile="walletconnect"]')).toBeVisible();
      // Neither the DFX Bitcoin app nor Alby is offered any more.
      await expect(page.locator('[data-dfx-tile="dfx-wallet"]')).toHaveCount(0);
      await expect(page.locator('[data-dfx-tile="alby"]')).toHaveCount(0);
      // The DFX Wallet tile shows with the switch walletEntryPoints, and without it only with the flag or on a DEV/STG/local
      // page host.
      const testHost = ['localhost', '127.0.0.1', 'dev-app.dfx.swiss', 'stg-app.dfx.swiss'].includes(
        new URL(page.url()).hostname,
      );
      await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(
        testHost || featureSwitch('walletEntryPoints') ? 1 : 0,
      );
    },
  );

  test(
    '/connect when logged out shows the wallets tile grid',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Login' },
        { type: 'topic-label', description: 'Connect lists the wallets' },
      ],
    },
    async ({ page }) => {
      await page.goto('/connect');

      await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 15000 });
      expect(normPath(new URL(page.url()).pathname)).toBe('/connect');
      await expect(
        page.getByText('Please select an address or add a new one to continue.', { exact: true }),
      ).toHaveCount(0);
    },
  );

  // The header logo is a plain link to `/` (DfxLogo in src/components/navigation.tsx): a full page load of the bare
  // root, which follows rootLoginRedirect.
  test(
    '/login/mail: the header logo loads the root, which follows rootLoginRedirect',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Login' },
        { type: 'topic-label', description: 'Logo on email login leads home' },
      ],
    },
    async ({ page }) => {
      await page.goto('/login/mail');
      // Ready when the header logo, the link this test follows, shows.
      await expect(page.locator('a.dfx-wallet-logo')).toBeVisible({ timeout: 15000 });
      expect(normPath(new URL(page.url()).pathname)).toBe('/login/mail');

      await page.locator('a.dfx-wallet-logo').click();

      await expectSignedOutRoot(page);
    },
  );
});
