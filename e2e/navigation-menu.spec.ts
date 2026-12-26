import { expect, imagesLoaded, test, type Page, type Route } from './visual/fixtures';

// The signed-out burger menu on the home page. Local routes answer the bootstrap so the menu is photographed
// without a live API; the shared visual fixture supplies external pictures. A green run does not prove real API
// responses, authentication, navigation destinations or the signed-in menu.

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

test('shows the signed-out menu with blue icons and the Login action', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1040 });
  await installRoutes(page);
  await page.goto('/?lang=en');

  await expect(page.locator('[data-dfx-tile="buy"]')).toBeVisible();
  await page.getByRole('button', { name: 'Open menu', exact: true }).click();

  const menu = page.locator('#dfx-navigation-menu');
  await expect(menu.locator('.dfx-wallet-menu')).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Login', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Logout', exact: true })).toHaveCount(0);

  const firstIconFill = await menu
    .locator('svg')
    .first()
    .evaluate((element) => getComputedStyle(element).fill);
  expect(firstIconFill).toBe('rgb(30, 110, 247)');

  // The header logo and the tile pictures behind the open menu paint after the menu is shown.
  await imagesLoaded(page);
  await expect(page).toHaveScreenshot('navigation-menu-signed-out.png', {
    fullPage: true,
    animations: 'disabled',
  });
});
