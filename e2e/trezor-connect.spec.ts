import { expect, imagesLoaded, test, type Page, type Route } from './visual/fixtures';

// Handbook baseline of the Trezor connect screen at rest (/login/wallet → Hardware wallet → Trezor), reachable without
// Trezor Suite: Trezor Connect 10 opens Suite only when the visitor clicks "Continue in Trezor Suite". Bootstrap calls
// are answered here, so the signed-out selection renders without a live API. The sign-in itself, with a stand-in Suite,
// is e2e-stack/specs/trezor-suite.spec.ts; the "Trezor Suite not available!" hint is pinned by
// src/__tests__/install-hint.test.tsx.

const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', enable: true },
  { id: 2, name: 'English', symbol: 'EN', enable: true },
  { id: 3, name: 'Français', symbol: 'FR', enable: true },
  { id: 4, name: 'Italiano', symbol: 'IT', enable: true },
];

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installRoutes(page: Page, reports: string[]): Promise<void> {
  await page.route('https://geolocation-db.com/**', (route) => fulfillJson(route, { country_code: 'CH' }));

  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/v1/language') return fulfillJson(route, LANGUAGES);
    if (request.method() === 'GET' && path === '/v1/fiat') {
      return fulfillJson(route, [{ id: 1, name: 'CHF', buyable: true, sellable: true }]);
    }
    if (request.method() === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
    if (request.method() === 'POST' && path === '/v1/log/clientError') {
      reports.push(request.postData() ?? '');
      return fulfillJson(route, {}, 201);
    }
    return fulfillJson(route, []);
  });

  // every account request answers 401, so the selection stays signed out
  await page.route('**/v2/**', (route) => fulfillJson(route, { message: 'Unauthorized' }, 401));
}

test.describe('Trezor connect screen', () => {
  test('shows the steps and "Continue in Trezor Suite" without a running Trezor Suite', async ({ page }) => {
    const reports: string[] = [];
    await page.setViewportSize({ width: 1280, height: 1040 });
    await installRoutes(page, reports);
    await page.goto('/login/wallet?lang=en');

    await page.getByRole('button', { name: 'Hardware wallet', exact: true }).click();
    await page.getByRole('button', { name: 'Trezor', exact: true }).click();

    await expect(page.getByRole('button', { name: 'Continue in Trezor Suite' })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Confirm "Sign message" on your Trezor')).toBeVisible();
    await expect(page.getByText('Trezor Suite not available!')).toHaveCount(0);

    expect(reports).toEqual([]);
    await imagesLoaded(page);
    await expect(page).toHaveScreenshot('trezor-connect-resting.png', { fullPage: true, animations: 'disabled' });
  });
});
