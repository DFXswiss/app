import fs from 'node:fs';
import path from 'node:path';
import { expect, imagesLoaded, test, type Page, type Route } from './visual/fixtures';

const FEATURE_SWITCH_FILE = path.join(__dirname, '../src/config/features/test.json');
const featureSwitches = JSON.parse(fs.readFileSync(FEATURE_SWITCH_FILE, 'utf8')) as Record<string, unknown>;
const ROOT_LOGIN_REDIRECT = featureSwitches.rootLoginRedirect;
if (ROOT_LOGIN_REDIRECT !== true && ROOT_LOGIN_REDIRECT !== false) {
  throw new Error(`Feature switch "rootLoginRedirect" in ${FEATURE_SWITCH_FILE} must be true or false`);
}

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
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Unauthorized' }),
    });
  });
}

test('opening the bare root signed out follows rootLoginRedirect', async ({ page }) => {
  await installRoutes(page);

  await page.goto('/');

  if (ROOT_LOGIN_REDIRECT) {
    await expect(page.locator('[data-dfx-tile="login-with-mail"]')).toBeVisible();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/login');
  } else {
    await expect.poll(() => new URL(page.url()).pathname).toBe('/');
    await expect(page.locator('[data-dfx-tile="buy"]')).toBeVisible();
  }
  await imagesLoaded(page);
  await expect(page).toHaveScreenshot('root-redirect-signed-out.png');
});
