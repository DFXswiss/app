import { expect, test, type Page, type Route } from './visual/fixtures';

// Handbook baselines of the recommendations of /account, whose logic and links the passkey wallet's /wallet/referral
// shares: the section with a pending request and an invitation, the Create Invitation dialog with a refusal of the DFX
// API (shown in the dialog only), and the requests and Create Invitation held while one request is answered. The API
// calls are answered here; the real test of the section is e2e-stack/specs/account.spec.ts.
//
// Test data: invented names, addresses under example.com and the code 000-000.

// A value jwt-decode cannot read is removed on boot. The expiry is in the future. The signature is not checked.
function userToken(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    role: 'User',
    blockchains: [],
    exp: 4102444800,
  })}.synthetic`;
}

const USER_TOKEN = userToken();

const VISUAL_USER = {
  accountId: 1,
  mail: 'erika.recommender@example.com',
  language: { id: 2, name: 'English', symbol: 'EN' },
  currency: { id: 2, name: 'EUR' },
  kyc: { hash: '', level: 50, dataComplete: true },
  tradingLimit: { limit: 100000, period: 'Year' },
  volumes: { buy: { total: 0, annual: 0 }, sell: { total: 0, annual: 0 }, swap: { total: 0, annual: 0 } },
  addresses: [],
  activeAddress: undefined,
  paymentLink: { active: false },
};

const REFERRAL = {
  code: '000-000',
  commission: 0.0025,
  volume: 65000,
  credit: 162.5,
  paidCredit: 120,
  userCount: 7,
  activeUserCount: 4,
};

const EXPIRY = '2027-01-31T00:00:00.000Z';
const RECOMMENDATIONS = [
  {
    id: 9,
    type: 'Request',
    status: 'Pending',
    method: 'Mail',
    name: 'Mira Beispiel',
    mail: 'mira.beispiel@example.com',
    expirationDate: EXPIRY,
  },
  {
    id: 8,
    type: 'Invitation',
    status: 'Created',
    method: 'RecommendationCode',
    name: 'Erika Example',
    mail: 'erika.example@example.com',
    code: '000-000',
    expirationDate: EXPIRY,
  },
];

const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', enable: true },
  { id: 2, name: 'English', symbol: 'EN', enable: true },
  { id: 3, name: 'Français', symbol: 'FR', enable: true },
  { id: 4, name: 'Italiano', symbol: 'IT', enable: true },
];

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

interface Fixture {
  // A Confirm gets no answer, so the requests and Create Invitation stay held.
  holdConfirm?: boolean;
}

async function installRoutes(page: Page, fixture: Fixture): Promise<void> {
  await page.route('https://geolocation-db.com/**', (route) => fulfillJson(route, { country_code: 'CH' }));

  await page.route(/\/v[12]\//, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (method === 'GET' && path === '/v1/language') return fulfillJson(route, LANGUAGES);
    if (method === 'GET' && path === '/v1/fiat') {
      return fulfillJson(route, [{ id: 2, name: 'EUR', buyable: true, sellable: true }]);
    }
    if (method === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
    if (method === 'GET' && path === '/v2/user') return fulfillJson(route, VISUAL_USER);
    if (method === 'GET' && path === '/v2/user/ref') return fulfillJson(route, REFERRAL);
    if (method === 'GET' && path === '/v1/recommendation') return fulfillJson(route, RECOMMENDATIONS);
    if (method === 'POST' && path === '/v1/recommendation') {
      return fulfillJson(route, { statusCode: 400, message: 'Trade history required', error: 'Bad Request' }, 400);
    }
    if (method === 'PUT' && /^\/v1\/recommendation\/\d+\/confirm$/.test(path) && fixture.holdConfirm) return;
    if (method === 'POST' && path === '/v1/log/clientError') return route.fulfill({ status: 204, body: '' });
    return fulfillJson(route, []);
  });
}

async function openAccount(page: Page, fixture: Fixture = {}): Promise<void> {
  await page.addInitScript((token) => {
    window.localStorage.setItem('dfx.authenticationToken', token);
  }, USER_TOKEN);
  await installRoutes(page, fixture);
  await page.goto('/account?lang=en');
  await expect(page.getByRole('button', { name: 'Create Invitation' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Mira Beispiel (mira.beispiel@example.com)')).toBeVisible();
}

test.describe('account recommendations', () => {
  test('the section with a pending request and an invitation', async ({ page }) => {
    await openAccount(page);
    await expect(page).toHaveScreenshot('account-recommendations-01-section.png', { fullPage: true });
  });

  test('the Create Invitation dialog with a refusal of the DFX API', async ({ page }) => {
    await openAccount(page);
    await page.getByRole('button', { name: 'Create Invitation' }).click();
    const dialog = page.getByTestId('modal-surface');
    await dialog.getByPlaceholder('John Doe').fill('Erika Example');
    await dialog.getByPlaceholder('John Doe').blur();
    await dialog.getByRole('button', { name: 'Create Invitation' }).click();
    await expect(dialog.getByText('Trade history required', { exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('account-recommendations-02-refusal.png', { fullPage: true });
  });

  test('the requests and Create Invitation held while one request is answered', async ({ page }) => {
    await openAccount(page, { holdConfirm: true });
    await page.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByRole('button', { name: 'Reject' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Create Invitation' })).toBeDisabled();
    await expect(page).toHaveScreenshot('account-recommendations-03-held.png', { fullPage: true });
  });
});
