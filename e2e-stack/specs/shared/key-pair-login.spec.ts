/**
 * The key pair login for a visitor without a session: the tile of the login card, its page /login/key-pair, the way
 * back, and what the page shows while the DFX API offers the login or does not. The login itself (a key, a signature,
 * a new account) writes: auth.spec.ts does it in the test stack, key-pair-new-customer.spec.ts on dev.
 *
 * The switch agentWalletLogin is read from the switch set of the environment the run tests (fixtures/environment.ts,
 * featureSwitch); without it neither the tile nor the page exists. Whether the DFX API offers the login is what the page
 * itself reads (keyPairLogin of GET /v1/auth/invite/config).
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json.
 *
 * Owns no route: /login and /login/key-pair are claimed by auth.spec.ts (registry/auth-account.ts), whose other cases
 * open them.
 *
 * What the test plants: nothing. No login, no key, no database, no test data.
 */

import { expect, featureSwitch, runEnvironment, test } from '../fixtures/environment';
import { normPath } from '../fixtures/routes';
import type { Response } from '@playwright/test';

const KEY_PAIR_TILE = '[data-dfx-tile="login-with-agent"]';
const KEY_PAIR_FORM = 'form[name="key-pair-login"]';

test.describe('Key pair login page', () => {
  test(
    'the key pair tile opens /login/key-pair and the way back leads to /login',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Login' },
        { type: 'topic-label', description: 'Key pair login leads back, or is absent if not offered' },
      ],
    },
    async ({ page }) => {
      const emailTile = page.getByRole('button', { name: 'Email', exact: true });

      // The test stack's page host frontend.e2e.test is no test host, so the feature tree offers the tile there only
      // with ?feature=Agent (src/config/feature-tree.ts); without it the login card has no such tile. DEV and a
      // frontend on localhost (E2E_FRONTEND_URL) are test hosts and show the tile anyway.
      if (runEnvironment().ci) {
        await page.goto('/login?lang=en');
        await expect(emailTile).toBeVisible({ timeout: 15000 });
        if (!['localhost', '127.0.0.1'].includes(new URL(page.url()).hostname)) {
          await expect(page.locator(KEY_PAIR_TILE)).toHaveCount(0);
        }
      }

      await page.goto('/login?lang=en&feature=Agent');
      await expect(emailTile).toBeVisible({ timeout: 15000 });
      if (!featureSwitch('agentWalletLogin')) {
        await expect(page.locator(KEY_PAIR_TILE)).toHaveCount(0);
        await page.goto('/login/key-pair?lang=en');
        await expect(emailTile).toBeVisible({ timeout: 15000 });
        await expect(page.locator(KEY_PAIR_FORM)).toHaveCount(0);
        return;
      }

      await page.locator(KEY_PAIR_TILE).click();
      await expect.poll(() => normPath(new URL(page.url()).pathname)).toBe('/login/key-pair');
      await expect(page.locator(KEY_PAIR_TILE)).toHaveCount(0);
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expect.poll(() => normPath(new URL(page.url()).pathname)).toBe('/login');
      await expect(page.locator(KEY_PAIR_TILE)).toBeVisible();
    },
  );

  test(
    '/login/key-pair shows the login the DFX API offers, and only that it is not available without it',
    {
      annotation: [
        { type: 'topic-group', description: 'App / Login' },
        { type: 'topic-label', description: 'Key pair login shows only what is offered' },
      ],
    },
    async ({ page }) => {
      if (!featureSwitch('agentWalletLogin')) {
        // Without the switch the address shows the login choices and no key pair page.
        await page.goto('/login/key-pair?lang=en');
        await expect(page.getByRole('button', { name: 'Email', exact: true })).toBeVisible({ timeout: 15000 });
        await expect(page.locator(KEY_PAIR_FORM)).toHaveCount(0);
        await expect(page.getByText('This login method is not available.', { exact: true })).toHaveCount(0);
        return;
      }

      const readsConfig = (response: Response): boolean =>
        response.request().method() === 'GET' && new URL(response.url()).pathname === '/v1/auth/invite/config';
      // The app reads the same address once at start, so the page is opened after that answer, from the tile.
      const start = page.waitForResponse(readsConfig);
      await page.goto('/login?lang=en&feature=Agent');
      await start;
      const answer = page.waitForResponse(readsConfig);
      await page.locator(KEY_PAIR_TILE).click();
      const response = await answer;
      await expect.poll(() => normPath(new URL(page.url()).pathname)).toBe('/login/key-pair');
      expect(response.status(), 'GET /v1/auth/invite/config of the DFX API').toBe(200);
      const { keyPairLogin } = (await response.json()) as { keyPairLogin?: unknown };

      const unavailable = page.getByText('This login method is not available.', { exact: true });
      if (keyPairLogin === true) {
        const form = page.locator(KEY_PAIR_FORM);
        await expect(form).toBeVisible({ timeout: 15000 });
        await expect(form.getByRole('textbox', { name: 'Public key' })).toBeEditable();
        await expect(form.getByRole('textbox', { name: 'Challenge' })).toHaveValue('');
        await expect(form.getByRole('textbox', { name: 'Signature' })).toBeEditable();
        await expect(unavailable).toHaveCount(0);
      } else {
        await expect(unavailable).toBeVisible({ timeout: 15000 });
        await expect(page.locator(KEY_PAIR_FORM)).toHaveCount(0);
      }
    },
  );
});
