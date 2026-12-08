import { expect, test, type Page, type Route } from './visual/fixtures';

// The wallet selection on /login/wallet (page id 'wallets'). Bootstrap calls are mocked so the signed-out
// selection renders without a live API; the wallet tile images other than the DFX Wallet come from their
// copies in e2e/fixtures/external. The suite runs on localhost, a test network host, so the DFX Wallet tile shows without
// ?feature=Passkey. A green run does not prove the PRD rule (tile only with ?feature=Passkey); the Jest
// suite feature-tree.test.tsx covers that, and e2e-stack/specs/auth.spec.ts runs on a non-test host.

const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', enable: true },
  { id: 2, name: 'English', symbol: 'EN', enable: true },
  { id: 3, name: 'Français', symbol: 'FR', enable: true },
  { id: 4, name: 'Italiano', symbol: 'IT', enable: true },
];

async function fulfillJson(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installRoutes(page: Page): Promise<void> {
  await page.route('https://geolocation-db.com/**', (route) => fulfillJson(route, { country_code: 'CH' }));

  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/v1/language') return fulfillJson(route, LANGUAGES);
    if (request.method() === 'GET' && path === '/v1/fiat') {
      return fulfillJson(route, [{ id: 1, name: 'CHF', buyable: true, sellable: true }]);
    }
    if (request.method() === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
    return fulfillJson(route, []);
  });

  await page.route('**/v2/**', async (route) => {
    // All account requests receive 401 so the selection stays signed out.
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Unauthorized' }),
    });
  });
}

async function stubPasskeyPlatform(page: Page): Promise<void> {
  await page.addInitScript(() => {
    class PublicKeyCredential {
      static getClientCapabilities(): Promise<Record<string, boolean>> {
        return Promise.resolve({ 'extension:prf': true });
      }
    }
    Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: PublicKeyCredential });
  });
}

test.describe('Login wallet selection', () => {
  test('starts with the DFX Wallet, followed by MetaMask and hardware wallets, without Alby', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1040 });
    await installRoutes(page);
    await page.goto('/login/wallet?lang=en');

    const options = page.locator('.dfx-wallet-auth-choices').getByRole('button');
    await expect(options.nth(0)).toHaveAccessibleName('DFX Bitcoin Wallet');
    await expect(options.nth(1)).toHaveAccessibleName('MetaMask or Rabby');
    await expect(options.nth(2)).toHaveAccessibleName('Hardware wallet');
    await expect(options.filter({ hasText: 'Alby' })).toHaveCount(0);
    await expect(page.locator('[data-dfx-tile="dfx-wallet"]')).toHaveCount(0);

    const officialWalletIcons = page.locator(
      '.dfx-wallet-auth-choices img[src^="https://dfx.swiss/images/app/"][src$="_en.jpg"]',
    );
    await expect(officialWalletIcons).toHaveCount(6);
    const iconDimensions = await officialWalletIcons.evaluateAll(async (images) => {
      await Promise.all(images.map((image) => (image as HTMLImageElement).decode()));
      return images.map((image) => ({
        src: (image as HTMLImageElement).src,
        width: (image as HTMLImageElement).naturalWidth,
        height: (image as HTMLImageElement).naturalHeight,
      }));
    });
    expect(iconDimensions).toHaveLength(6);
    for (const icon of iconDimensions) {
      expect(icon.width, `${icon.src} must decode with a non-zero width`).toBeGreaterThan(0);
      expect(icon.height, `${icon.src} must decode with a non-zero height`).toBeGreaterThan(0);
    }

    // The header logo loads on its own; a shot before it loaded would commit a page without it.
    const logo = page.getByRole('link', { name: 'DFX' }).getByRole('img', { name: 'DFX' });
    await expect(logo).toBeVisible();
    await logo.evaluate((element) => (element instanceof HTMLImageElement ? element.decode() : undefined));
    await expect(page).toHaveScreenshot('login-wallets-dfx-wallet.png', { fullPage: true, animations: 'disabled' });
  });

  test('opens the passkey wallet on /wallet from the DFX Wallet tile and keeps the query', async ({ page }) => {
    await stubPasskeyPlatform(page);
    await installRoutes(page);
    await page.goto('/login/wallet?feature=Passkey&lang=en');

    await page.getByRole('button', { name: 'DFX Bitcoin Wallet', exact: true }).click();

    await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
    expect(new URL(page.url()).searchParams.get('feature')).toBe('Passkey');
    await expect(page.getByText('Log in with your passkey')).toBeVisible();
  });
});
