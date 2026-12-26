import { expect, imagesLoaded, Locator, Page, Route, test } from './visual/fixtures';

/**
 * Handbook baselines: the special-code confirmation (SEC-082)
 *
 * Route:
 *   - /settings?special-code=…  (the confirmation sits in the layout above every screen)
 *
 * A signed-in customer who opens a link with a special code sees the code and adds it only with
 * "Add special code". This spec only brings the confirmation into each visual state and takes its
 * screenshot: the resting view, the adding state, and the error view after a rejected add. It is not
 * the real test of the function; e2e-stack/specs/url-params-account.spec.ts runs it against the real
 * API and database.
 *
 * Auth is a synthetic unsigned JWT (`alg: none`, role User). Bootstrap GETs are mocked via
 * page.route(...); unmatched v1/v2 calls are fulfilled with 501. UI language is pinned with `lang=en`.
 *
 * Intercepted endpoints:
 *   - GET  /v1/language, /v1/fiat, /v1/asset, /v1/bankAccount, /v1/country, /v1/setting/infoBanner
 *   - GET  /v2/user   (one synthetic account)
 *   - PUT  /v1/user/specialCodes  (held open or rejected, per test)
 *
 * Synthetic fixtures: fake ids/addresses only — no production data.
 */

const CODE = 'HANDBOOK-CODE';

type SpecialCodeAnswer = 'hold' | 'reject';

async function json(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    role: 'User',
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

async function installRoutes(page: Page, specialCodeAnswer: SpecialCodeAnswer = 'hold'): Promise<void> {
  await page.route('**/v1/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (method === 'PUT' && path === '/v1/user/specialCodes') {
      // 'hold' never answers, so the confirmation stays in its adding state for the screenshot
      if (specialCodeAnswer === 'hold') return;
      return json(route, { statusCode: 400, message: 'Special code is not valid' }, 400);
    }

    if (method === 'GET' && path === '/v1/language') {
      return json(route, [
        { id: 1, name: 'Deutsch', symbol: 'DE' },
        { id: 2, name: 'English', symbol: 'EN' },
      ]);
    }

    if (method === 'GET' && path === '/v1/fiat') {
      return json(route, [{ id: 1, name: 'CHF', buyable: true, sellable: true }]);
    }

    if (method === 'GET' && ['/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)) {
      return json(route, []);
    }

    if (method === 'GET' && path === '/v1/setting/infoBanner') {
      return json(route, null);
    }

    return json(route, { error: 'Unexpected test request' }, 501);
  });

  await page.route('**/v2/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (request.method() === 'GET' && path === '/v2/user') {
      const address = {
        address: '0x0000000000000000000000000000000000000001',
        wallet: 'DFX',
        explorerUrl: 'https://example.invalid',
      };
      return json(route, {
        id: 1,
        activeAddress: address,
        addresses: [address],
        mail: 'special.code@example.com',
        currency: { id: 1, name: 'CHF' },
        language: { id: 2, name: 'English', symbol: 'EN' },
        kyc: { level: 20, status: 'InProgress' },
        capabilities: { screeningNoticeRequired: true },
        disabledAddresses: [],
      });
    }

    return json(route, { error: 'Unexpected test request' }, 501);
  });
}

async function openConfirmation(page: Page): Promise<Locator> {
  await page.goto(`/settings?session=${encodeURIComponent(jwt())}&lang=en&special-code=${CODE}`);
  const dialog = page.getByRole('dialog', { name: 'Special code' });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByText(CODE, { exact: true })).toBeVisible();
  // the confirmation shows while the screen below still loads: wait for the last part of the settings screen
  await expect(page.getByRole('button', { name: 'Danger Zone' })).toBeVisible({ timeout: 15_000 });
  return dialog;
}

test.describe('Special-code confirmation - Visual Regression Tests', () => {
  test('resting view shows the code of the link with Dismiss and Add special code', async ({ page }) => {
    await installRoutes(page);
    const dialog = await openConfirmation(page);

    await expect(dialog.getByRole('button', { name: 'Dismiss' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Add special code' })).toBeVisible();

    await imagesLoaded(page);
    await expect(page).toHaveScreenshot('special-code-confirmation-01-resting.png', { fullPage: true });
  });

  test('adding state while the code is being added', async ({ page }) => {
    await installRoutes(page, 'hold');
    const dialog = await openConfirmation(page);

    const sent = page.waitForRequest(
      (request) => request.method() === 'PUT' && new URL(request.url()).pathname === '/v1/user/specialCodes',
    );
    await dialog.getByRole('button', { name: 'Add special code' }).click();
    await sent;
    // while the code is being added, the button is disabled and shows its spinner
    await expect(dialog.getByRole('button', { name: 'Add special code' })).toBeDisabled();

    await imagesLoaded(page);
    await expect(page).toHaveScreenshot('special-code-confirmation-02-adding.png', {
      fullPage: true,
      animations: 'disabled',
    });
  });

  test('error view after a rejected add', async ({ page }) => {
    await installRoutes(page, 'reject');
    const dialog = await openConfirmation(page);

    await dialog.getByRole('button', { name: 'Add special code' }).click();
    await expect(dialog.getByText('Special code is not valid')).toBeVisible({ timeout: 10_000 });

    await imagesLoaded(page);
    await expect(page).toHaveScreenshot('special-code-confirmation-03-error.png', { fullPage: true });
  });
});
