import { expect, test, type FrameLocator, type Page, type Route } from './visual/fixtures';

const ACCOUNT_TOKEN =
  'eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJleHAiOjQxMDI0NDQ4MDAsImJsb2NrY2hhaW5zIjpbXSwiYWNjb3VudCI6N30.x';

const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', enable: true },
  { id: 2, name: 'English', symbol: 'EN', enable: true },
  { id: 3, name: 'Français', symbol: 'FR', enable: true },
  { id: 4, name: 'Italiano', symbol: 'IT', enable: true },
];

const VISUAL_USER = {
  id: 17,
  accountId: 7,
  mail: 'embedded.account@example.com',
  language: LANGUAGES[1],
  currency: { id: 1, name: 'CHF', buyable: true, sellable: true },
  kyc: { hash: '', level: 20, status: 'Completed', dataComplete: true },
  capabilities: { screeningNoticeRequired: true },
  tradingLimit: { limit: 50000, period: 'Month' },
  volumes: {
    buy: { total: 0, annual: 0 },
    sell: { total: 0, annual: 0 },
    swap: { total: 0, annual: 0 },
  },
  addresses: [],
  disabledAddresses: [],
  paymentMethods: [],
};

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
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
    if (
      request.method() === 'GET' &&
      ['/v1/balance/pdf/blockchains', '/v1/transaction/detail', '/v1/transaction/unassigned'].includes(path)
    ) {
      return fulfillJson(route, []);
    }
    if (request.method() === 'GET') return fulfillJson(route, []);
    if (request.method() === 'POST' && path === '/v1/log/clientError') return fulfillJson(route, {}, 201);
    return fulfillJson(route, { error: `Unexpected ${request.method()} ${path}` }, 501);
  });

  await page.route('**/v2/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const authorization = request.headers()['authorization'] ?? '';
    if (authorization.includes(ACCOUNT_TOKEN)) {
      if (request.method() === 'GET' && path === '/v2/user') return fulfillJson(route, VISUAL_USER);
      if (request.method() === 'GET' && ['/v2/user/ref', '/v2/user/profile'].includes(path)) {
        return fulfillJson(route, {});
      }
      return fulfillJson(route, { error: `Unexpected ${request.method()} ${path}` }, 501);
    }
    return fulfillJson(route, { message: 'Unauthorized' }, 401);
  });
}

async function plantAccountToken(page: Page): Promise<void> {
  await page.addInitScript((token) => {
    window.localStorage.setItem('dfx.authenticationToken', token);
  }, ACCOUNT_TOKEN);
}

async function openEmbedded(page: Page, path: string): Promise<FrameLocator> {
  await page.goto('/?lang=en');
  await page.setContent(
    `<style>html,body{margin:0}</style><iframe title="embedded app" src="http://localhost:3001${path}" ` +
      'style="display:block;width:800px;height:700px;border:0"></iframe>',
  );
  return page.frameLocator('iframe[title="embedded app"]');
}

async function expectEmbeddedTitle(frame: FrameLocator): Promise<void> {
  const headerTitle = frame.locator('.dfx-wallet-navigation .text-dfxBlue-800.font-bold.text-lg');
  await expect(headerTitle).toHaveCount(1);
  await expect(headerTitle).toHaveText('DFX');
  await expect(frame.getByText('DFX services', { exact: true })).toHaveCount(0);
}

async function expectNoErrorOverlay(frame: FrameLocator): Promise<void> {
  // The shared fixture checks only top documents; this app runs in an iframe.
  await expect(frame.locator('#webpack-dev-server-client-overlay')).toHaveCount(0);
}

async function expectImagesDecoded(frame: FrameLocator): Promise<void> {
  const images = frame.locator('img');
  await images.evaluateAll(async (elements) => {
    await Promise.all(elements.map((element) => (element as HTMLImageElement).decode()));
  });
}

test.describe('Embedded header title', () => {
  test('shows DFX on the embedded home page', async ({ page }) => {
    await installRoutes(page);
    const frame = await openEmbedded(page, '/?lang=en');

    await expect(frame.locator('[data-dfx-tile="buy"]')).toBeVisible();
    await expectEmbeddedTitle(frame);
    await expectImagesDecoded(frame);
    await expect(page.locator('iframe[title="embedded app"]')).toHaveScreenshot('embedded-title-home.png', {
      animations: 'disabled',
    });
    await expectNoErrorOverlay(frame);
  });

  test('shows DFX on the embedded signed-in account page', async ({ page }) => {
    await plantAccountToken(page);
    await installRoutes(page);
    const frame = await openEmbedded(page, '/account?lang=en');

    await expect(frame.getByText('Activity', { exact: true })).toBeVisible();
    await expectEmbeddedTitle(frame);
    await expectImagesDecoded(frame);
    await expect(page.locator('iframe[title="embedded app"]')).toHaveScreenshot('embedded-title-account.png', {
      animations: 'disabled',
    });
    await expectNoErrorOverlay(frame);
  });
});
