/**
 * The entry points of the passkey wallet in the main app (switch `walletEntryPoints`): the home Wallet tile, the menu
 * entry Wallet, the passkey login tile of /login and the DFX Wallet tile of the wallet selection. With the switch on
 * they show to every visitor of the standalone app without `?feature=Passkey`; with it off only with that flag.
 *
 * Real tests: the real frontend (built with the test switch set test.json, where the switch is on), front-api,
 * wallet-api with its own Postgres and a Chromium virtual authenticator with the PRF extension
 * (fixtures/passkey-wallet.ts). Each case starts where a visitor starts, uses the entry point and creates a wallet
 * from there with a real WebAuthn ceremony; the outcome is checked on the screen and in wallet-api's table of
 * passkeys. The cases with the switch off switch it off themselves with the runtime override
 * `window.__dfxWalletEntryPointsOff`, which only a development build and a build of the test switch set read
 * (src/hooks/feature-flag.hook.ts), and check that the entry points are gone without the flag and back with it.
 *
 * Owns no route: /, /login, /login/wallet and /wallet are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * The page host decides one thing here: on `localhost` (the loc relying party, the only host of the harness where a
 * passkey ceremony runs) the DFX Wallet tile of the wallet selection shows anyway (`openOnTestNetwork`), so its
 * position of the switch is checked on `frontend.e2e.test`, which the app treats like the production host. The
 * framed and widget cases are auth.spec.ts ("a third-party page that frames the app never gets the passkey wallet")
 * and the unit tests: an embedded app shows no entry point in either position.
 */

import type { Page } from '@playwright/test';
import { expect, normPath, test } from './fixtures';
import { testSwitch } from './fixtures/feature-switches';
import {
  expectDesk,
  installPrfAuthenticator,
  PASSKEY_PAGE_ORIGIN,
  registerWallet,
} from './fixtures/passkey-wallet';
import { walletAccountOfCredential } from './fixtures/wallet-api';
import { ensurePasskeyPage } from './passkey-virtual-authenticator';

const FRONTEND = process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test';

const WIDTHS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

/** Switches `walletEntryPoints` off for every document of this page, as a build with the switch off has it. */
async function switchEntryPointsOff(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __dfxWalletEntryPointsOff?: boolean }).__dfxWalletEntryPointsOff = true;
  });
}

async function openMenu(page: Page): Promise<ReturnType<Page['getByRole']>> {
  await page.locator('div.absolute.right-4').click();
  const menu = page.getByRole('navigation');
  await expect(menu.getByText('Swap', { exact: true })).toBeVisible({ timeout: 15000 });
  return menu;
}

/** Creates a wallet from the passkey login form the entry point opened, and checks it in wallet-api. */
async function createWalletHere(page: Page, device: Awaited<ReturnType<typeof installPrfAuthenticator>>): Promise<void> {
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30000 });
  await registerWallet(page);
  await expectDesk(page);
  const account = await walletAccountOfCredential(await device.onlyCredentialId());
  expect(account, 'wallet-api registered the passkey the entry point created').toBeDefined();
  expect(account?.revoked_at).toBeNull();
}

test.describe('Passkey wallet entry points', () => {
  test.beforeAll(() => {
    // The harness builds with test.json; these cases need the switch there as the file holds it.
    expect(testSwitch('walletEntryPoints'), 'test.json sets walletEntryPoints on').toBe(true);
  });

  test.beforeEach(async () => {
    await ensurePasskeyPage();
  });

  for (const size of WIDTHS) {
    test(`the home Wallet tile opens /wallet without the flag and a wallet is created there (${size.name})`, async ({
      page,
    }) => {
      test.setTimeout(120000);
      await page.setViewportSize({ width: size.width, height: size.height });
      const device = await installPrfAuthenticator(page);

      await page.goto(`${PASSKEY_PAGE_ORIGIN}/?lang=en`);
      const tile = page.getByAltText('Wallet', { exact: true });
      await expect(tile).toBeVisible({ timeout: 20000 });
      await tile.click();

      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
      expect(new URL(page.url()).searchParams.get('feature')).toBeNull();
      await createWalletHere(page, device);
    });

    test(`the menu entry Wallet opens /wallet without the flag and a wallet is created there (${size.name})`, async ({
      page,
    }) => {
      test.setTimeout(120000);
      await page.setViewportSize({ width: size.width, height: size.height });
      const device = await installPrfAuthenticator(page);

      await page.goto(`${PASSKEY_PAGE_ORIGIN}/?lang=en`);
      await expect(page.getByAltText('Wallet', { exact: true })).toBeVisible({ timeout: 20000 });
      const menu = await openMenu(page);
      await menu.getByText('Wallet', { exact: true }).click();

      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
      await expect(page.getByRole('navigation')).toHaveCount(0);
      await createWalletHere(page, device);
    });
  }

  test('the passkey login tile of /login opens the passkey sign-in without the flag and a wallet is created there', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const device = await installPrfAuthenticator(page);

    await page.goto(`${PASSKEY_PAGE_ORIGIN}/login?lang=en`);
    await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 20000 });
    const tile = page.locator('[data-dfx-tile="login-with-passkey"]');
    await expect(tile).toBeVisible();
    await tile.click();

    await createWalletHere(page, device);
  });

  test('the DFX Wallet tile of the wallet selection opens /wallet without the flag and a wallet is created there', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const device = await installPrfAuthenticator(page);

    // /login -> "crypto wallet" -> the wallet selection, as a visitor gets there.
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/login?lang=en`);
    await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
    const dfxWallet = page.getByRole('button', { name: 'DFX Bitcoin Wallet', exact: true });
    await expect(dfxWallet).toBeVisible({ timeout: 15000 });
    await expect(dfxWallet).toHaveAttribute('data-dfx-tile', 'dfx-passkey-wallet');
    await dfxWallet.click();

    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
    await createWalletHere(page, device);
  });

  for (const { lang, label } of [
    { lang: 'en', label: 'DFX Bitcoin Wallet' },
    { lang: 'de', label: 'DFX Bitcoin Wallet' },
    { lang: 'fr', label: 'Portefeuille Bitcoin DFX' },
    { lang: 'it', label: 'Portafoglio Bitcoin DFX' },
  ]) {
    test(`on a production-like host the wallet selection offers the DFX Wallet first without the flag (${lang})`, async ({
      page,
    }) => {
      await page.goto(`${FRONTEND}/login/wallet?lang=${lang}`);
      const dfxWallet = page.getByRole('button', { name: label, exact: true });
      await expect(dfxWallet).toBeVisible({ timeout: 20000 });
      await expect(page.locator('[data-dfx-tile]').first()).toHaveAttribute('data-dfx-tile', 'dfx-passkey-wallet');

      await dfxWallet.click();
      await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
    });
  }

  test('with the switch off the home tile, the menu entry and the login tile are gone and come back with the flag', async ({
    page,
  }) => {
    test.setTimeout(120000);
    await switchEntryPointsOff(page);

    await page.goto(`${PASSKEY_PAGE_ORIGIN}/?lang=en`);
    await expect(page.locator('img[src$="/kaufen_en.jpg"]')).toBeAttached({ timeout: 20000 });
    await expect(page.getByAltText('Wallet', { exact: true })).toHaveCount(0);
    let menu = await openMenu(page);
    await expect(menu.getByText('Wallet', { exact: true })).toHaveCount(0);

    await page.goto(`${PASSKEY_PAGE_ORIGIN}/login?lang=en`);
    await expect(page.locator('[data-dfx-tile="login-with-mail"]')).toBeVisible({ timeout: 20000 });
    await expect(page.locator('[data-dfx-tile="login-with-passkey"]')).toHaveCount(0);

    // The URL flag still shows them while the switch is off, as before the switch.
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/?feature=Passkey&lang=en`);
    await expect(page.getByAltText('Wallet', { exact: true })).toBeVisible({ timeout: 20000 });
    menu = await openMenu(page);
    await expect(menu.getByText('Wallet', { exact: true })).toBeVisible();
    await page.goto(`${PASSKEY_PAGE_ORIGIN}/login?feature=Passkey&lang=en`);
    await expect(page.locator('[data-dfx-tile="login-with-passkey"]')).toBeVisible({ timeout: 20000 });
  });

  test('with the switch off a production-like host offers the DFX Wallet tile only with the flag', async ({ page }) => {
    await switchEntryPointsOff(page);

    await page.goto(`${FRONTEND}/login/wallet?lang=en`);
    await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
    await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);

    await page.goto(`${FRONTEND}/login/wallet?feature=Passkey&lang=en`);
    await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toBeVisible({ timeout: 20000 });
  });
});
