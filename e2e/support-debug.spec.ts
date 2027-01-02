import { expect, test, type Page, type Route } from './visual/fixtures';
import { withStaffCapabilities } from './helpers/staff-capabilities';

// Handbook baselines of the staff page /support/debug: the resting page, the result table, the local check of the
// JSON and the API's answers to a refused query. The API calls are answered here; the real test of the page is
// e2e-stack/specs/support-debug.spec.ts.

const STAFF_ROLE = 'Support';
// The app counts a user only for the account of its session (src/contexts/session-user.context.tsx).
const STAFF_ACCOUNT = 1;

// A value jwt-decode cannot read is removed on boot. The expiry is in the future. The signature is not checked.
function supportToken(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: STAFF_ACCOUNT,
    user: 1,
    role: STAFF_ROLE,
    hardwareKey: 1, // a proven staff session: the hardware-key gate lets it through
    blockchains: [],
    exp: 4102444800,
  })}.synthetic`;
}

const SUPPORT_TOKEN = supportToken();

const VISUAL_USER = withStaffCapabilities(
  {
    accountId: STAFF_ACCOUNT,
    mail: 'user@example.com',
    language: { id: 2, name: 'English', symbol: 'EN' },
    kyc: { hash: '' },
    addresses: [],
  },
  STAFF_ROLE,
);

const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', enable: true },
  { id: 2, name: 'English', symbol: 'EN', enable: true },
  { id: 3, name: 'Français', symbol: 'FR', enable: true },
  { id: 4, name: 'Italiano', symbol: 'IT', enable: true },
];

interface DebugAnswer {
  status: number;
  body: unknown;
}

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installRoutes(page: Page, debugAnswer: DebugAnswer): Promise<void> {
  await page.route('https://geolocation-db.com/**', (route) => fulfillJson(route, { country_code: 'CH' }));

  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/v1/language') return fulfillJson(route, LANGUAGES);
    if (request.method() === 'GET' && path === '/v1/fiat') {
      return fulfillJson(route, [{ id: 1, name: 'CHF', buyable: true, sellable: true }]);
    }
    if (request.method() === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
    if (request.method() === 'POST' && path === '/v1/support/debug') {
      return fulfillJson(route, debugAnswer.body, debugAnswer.status);
    }
    return fulfillJson(route, []);
  });

  await page.route('**/v2/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const authorization = request.headers()['authorization'] ?? '';
    if (authorization.includes(SUPPORT_TOKEN)) {
      if (request.method() === 'GET' && path === '/v2/user') return fulfillJson(route, VISUAL_USER);
      return fulfillJson(route, []);
    }
    await fulfillJson(route, { message: 'Unauthorized' }, 401);
  });
}

async function openPage(page: Page, debugAnswer: DebugAnswer): Promise<void> {
  await page.addInitScript((token) => {
    window.localStorage.setItem('dfx.authenticationToken', token);
  }, SUPPORT_TOKEN);
  await installRoutes(page, debugAnswer);
  await page.goto('/support/debug?lang=en');
  await expect(page.getByLabel('Query (JSON)')).toBeVisible();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/support/debug');
}

const RESULT: DebugAnswer = {
  status: 200,
  body: {
    keys: ['id', 'uniqueName'],
    rows: [
      [1, 'Bitcoin/BTC'],
      [2, 'Ethereum/ETH'],
      [3, 'Ethereum/USDT'],
    ],
  },
};

test.describe('support debug query', () => {
  test('resting page with the example query', async ({ page }) => {
    await openPage(page, RESULT);

    await expect(page.getByRole('button', { name: 'Run' })).toBeVisible();
    await expect(page).toHaveScreenshot('support-debug-01-resting.png', { fullPage: true });
  });

  test('result table', async ({ page }) => {
    await openPage(page, RESULT);

    await page.getByRole('button', { name: 'Run' }).click();
    await expect(page.getByRole('cell', { name: 'Ethereum/USDT' })).toBeVisible();
    await expect(page).toHaveScreenshot('support-debug-02-result.png', { fullPage: true });
  });

  test('a text that is not JSON', async ({ page }) => {
    await openPage(page, RESULT);

    await page.getByLabel('Query (JSON)').fill('{ "table": ');
    await page.getByRole('button', { name: 'Run' }).click();
    await expect(page.getByRole('alert')).toHaveText('The query is not valid JSON.');
    await expect(page).toHaveScreenshot('support-debug-03-invalid-json.png', { fullPage: true });
  });

  test('a query the API refuses', async ({ page }) => {
    await openPage(page, {
      status: 400,
      body: {
        statusCode: 400,
        message: ['table must match /^[a-z_][a-z0-9_]{0,63}$/ regular expression', 'limit must not be less than 1'],
        error: 'Bad Request',
      },
    });

    await page.getByRole('button', { name: 'Run' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'table must match /^[a-z_][a-z0-9_]{0,63}$/ regular expression,limit must not be less than 1',
    );
    await expect(page).toHaveScreenshot('support-debug-04-refused.png', { fullPage: true });
  });

  test('the endpoint switched off in the API', async ({ page }) => {
    await openPage(page, {
      status: 403,
      body: { statusCode: 403, message: 'Endpoint disabled', error: 'Forbidden' },
    });

    await page.getByRole('button', { name: 'Run' }).click();
    await expect(page.getByRole('alert')).toHaveText('Endpoint disabled');
    await expect(page).toHaveScreenshot('support-debug-05-disabled.png', { fullPage: true });
  });
});
