import { expect, test, type Page, type Route } from '@playwright/test';
import { answerExternalImages } from './helpers/external-images';

// The wallet selection on /login/wallet (page id 'wallets'). Bootstrap calls are mocked so the signed-out
// selection renders without a live API; the wallet tile images other than the DFX Wallet still load from
// dfx.swiss. The suite runs on localhost, a test network host, so the DFX Wallet tile shows without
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
  await answerExternalImages(page);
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

async function expectLoaded(page: Page, selector: string): Promise<void> {
  const image = page.locator(selector);
  await expect(image).toBeVisible();
  await expect.poll(async () => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
}

test.describe('Login wallet selection', () => {
  test('starts with the DFX Wallet, followed by MetaMask and hardware wallets, without Alby', async ({ page }) => {
    await installRoutes(page);
    await page.goto('/login/wallet?lang=en');

    await expectLoaded(page, 'img[alt="DFX Wallet"]');
    await expectLoaded(page, 'img[src*="/metamaskrabby_"]');
    await expectLoaded(page, 'img[src*="/hardwarewallets_"]');

    const sources = await page
      .locator('div.aspect-square > img')
      .evaluateAll((images) => images.map((img) => (img as HTMLImageElement).getAttribute('src') ?? ''));
    expect(sources[0]).toBe('/images/wallet.jpg');
    expect(sources[1]).toContain('/metamaskrabby_');
    expect(sources[2]).toContain('/hardwarewallets_');
    expect(sources.some((src) => src.includes('bitcoinapp'))).toBe(false);
    expect(sources.some((src) => src.includes('alby'))).toBe(false);

    await expect(page).toHaveScreenshot('login-wallets-dfx-wallet.png', { fullPage: true, animations: 'disabled' });
  });

  test('opens the passkey wallet on /wallet from the DFX Wallet tile and keeps the query', async ({ page }) => {
    await stubPasskeyPlatform(page);
    await installRoutes(page);
    await page.goto('/login/wallet?feature=Passkey&lang=en');

    await page.getByAltText('DFX Wallet').click();

    await expect.poll(() => new URL(page.url()).pathname).toBe('/wallet');
    expect(new URL(page.url()).searchParams.get('feature')).toBe('Passkey');
    await expect(page.getByText('Log in with your device')).toBeVisible();
  });
});
