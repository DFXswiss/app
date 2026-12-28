/**
 * #2225 "API blocked during login": the DFX API fails at the network level (as a request block in DevTools, an
 * extension, a firewall or an outage does) while the browser is online, before and after the signature. The visitor
 * learns what happened, nothing waits forever, and the login works once the API answers again. Kept apart from a
 * browser that is really offline.
 */
import type { Page } from '@playwright/test';
import { METAMASK, expect, expectSignedIn, installWallets, openBrowserWalletLogin, test } from './fixtures';

const STEPS = [
  { name: 'before the signature', blocked: 'GET /v1/auth/signMessage' },
  { name: 'after the signature', blocked: 'POST /v1/auth' },
];

async function failure(page: Page) {
  const alert = page.getByRole('alert');
  await expect(alert, 'the login ends with a message instead of waiting').toBeVisible({ timeout: 30_000 });
  return alert;
}

test.describe('the DFX API is blocked while the browser is online', () => {
  for (const { name, blocked } of STEPS) {
    test(`#2225-F4 a blocked API ${name} is not reported as the visitor being offline`, async ({
      page,
      context,
      api,
    }) => {
      api.block(blocked);
      await installWallets(context, [METAMASK]);
      await openBrowserWalletLogin(page);

      const alert = await failure(page);
      expect(await page.evaluate(() => navigator.onLine)).toBe(true);
      await expect(
        alert,
        `#2225-F4: with only ${blocked} blocked and the browser online, the screen tells the visitor to check their ` +
          'internet connection (every request that reached no server is typed offline)',
      ).not.toContainText(/offline|internet connection/i);
      await expect(alert).toContainText('DFX cannot be reached right now. Please try again in a moment.');
    });

    test(`control: after an API block ${name} the login recovers with Try again`, async ({ page, context, api }) => {
      api.block(blocked);
      await installWallets(context, [METAMASK]);
      await openBrowserWalletLogin(page);

      await failure(page);
      api.unblock(blocked);
      await page.getByRole('button', { name: 'Try again' }).click();
      await expectSignedIn(page);
      expect(api.signIns.map((s) => s.accepted)).toEqual([true]);
    });
  }
});

test.describe('the browser is offline', () => {
  for (const { name, held } of [
    { name: 'before the signature', held: 'eth_requestAccounts' },
    { name: 'after the signature', held: 'personal_sign' },
  ]) {
    test(`control: offline ${name} is reported as offline, and the login works once online again`, async ({
      page,
      context,
      api,
    }) => {
      const wallets = await installWallets(context, [METAMASK]);
      wallets.hold(held);
      await openBrowserWalletLogin(page);
      await expect.poll(() => wallets.open(held).length, { timeout: 30_000 }).toBe(1);

      await context.setOffline(true);
      wallets.stopHolding(held);
      wallets.release(wallets.open(held)[0]);
      const alert = await failure(page);
      await expect(alert).toContainText(/offline/i);

      await context.setOffline(false);
      await page.getByRole('button', { name: 'Try again' }).click();
      await expectSignedIn(page);
      expect(api.signIns.filter((s) => s.accepted)).toHaveLength(1);
    });
  }
});
