import { expect, Page, Route, test } from './visual/fixtures';

/**
 * Handbook baselines: forms pre-filled from a link (SEC-082)
 *
 * Routes:
 *   - /kyc?code=…&step=ContactData&mail=…                         (KYC contact form)
 *   - /kyc?code=…&step=PersonalData&account-type=…&first-name=…   (KYC personal-data form)
 *   - /buy/success?session=…&mail=…                              (mail form after a purchase)
 *
 * The values of a link (`mail`, `account-type`, `first-name`, …) only pre-fill these forms: the customer
 * sees them and submits the form; nothing is sent for the account by itself. This spec only brings each
 * form into its pre-filled resting view and takes its screenshot. It is not the real test of the
 * function; e2e-stack/specs/url-params-account.spec.ts runs it against the real API and database.
 *
 * The KYC forms are opened with a synthetic KYC code, the purchase completion with a synthetic unsigned
 * JWT (`alg: none`, role User) of an account without a mail address. The API is answered via
 * page.route(...); unmatched v1/v2 calls are fulfilled with 501. UI language is pinned with `lang=en`.
 *
 * Intercepted endpoints:
 *   - GET  /v1/language, /v1/fiat, /v1/asset, /v1/bankAccount, /v1/country, /v1/setting/infoBanner
 *   - POST /v1/log/clientError
 *   - GET  /v2/kyc, /v2/kyc/ContactData, /v2/kyc/PersonalData
 *   - GET  /v2/user   (one synthetic account without a mail address)
 *   - GET  https://geolocation-db.com/**   (the country of the IP, which the personal-data form uses)
 *
 * Synthetic fixtures: fake codes, names and addresses only — no production data.
 */

const KYC_CODE = 'SYNTHETIC_KYC_CODE';
const MAIL = 'link.prefill@example.com';
const ADDRESS = '0x0000000000000000000000000000000000000001';

const COUNTRY_CH = {
  id: 1,
  symbol: 'CH',
  name: 'Switzerland',
  foreignName: 'Schweiz',
  kycAllowed: true,
  kycOrganizationAllowed: true,
  nationalityAllowed: true,
  bankAllowed: true,
  cardAllowed: true,
  cryptoAllowed: true,
};

const COUNTRY_DE = { ...COUNTRY_CH, id: 2, symbol: 'DE', name: 'Germany', foreignName: 'Deutschland' };

function kycInfo(step: string) {
  return {
    kycLevel: 0,
    tradingLimit: { limit: 1000, period: 'Year' },
    language: { id: 1, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
    kycClients: [],
    kycSteps: [{ name: step, status: 'InProgress', sequenceNumber: 0, isCurrent: true }],
  };
}

const PERSONAL_PARAMS = {
  'first-name': 'Anna',
  'last-name': 'Muster',
  street: 'Bahnhofstrasse',
  'house-number': '1',
  zip: '8001',
  city: 'Zurich',
  country: 'CH',
  phone: '+41791234567',
};

const ORGANIZATION_PARAMS = {
  'organization-name': 'Muster AG',
  'organization-street': 'Seestrasse',
  'organization-house-number': '5',
  'organization-zip': '6300',
  'organization-city': 'Zug',
  'organization-country': 'CH',
};

async function json(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    // the purchase completion needs a session with an active address
    address: ADDRESS,
    blockchains: ['Ethereum'],
    role: 'User',
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

function query(params: Record<string, string>): string {
  return new URLSearchParams({ lang: 'en', ...params }).toString();
}

type KycStep = 'ContactData' | 'PersonalData';

async function installRoutes(page: Page, step: KycStep = 'ContactData'): Promise<void> {
  // The personal-data form takes the country of the IP for an address without one.
  await page.route('https://geolocation-db.com/**', (route) =>
    json(route, { IPv4: '192.0.2.1', country_code: 'CH', country_name: 'Switzerland' }),
  );

  await page.route('**/v1/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (method === 'GET' && path === '/v1/language') {
      return json(route, [
        { id: 1, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
        { id: 2, name: 'Deutsch', symbol: 'DE', foreignName: 'Deutsch', enable: true },
      ]);
    }
    if (method === 'GET' && path === '/v1/fiat') {
      return json(route, [{ id: 1, name: 'CHF', buyable: true, sellable: true }]);
    }
    if (method === 'GET' && ['/v1/asset', '/v1/bankAccount'].includes(path)) {
      return json(route, []);
    }
    if (method === 'GET' && path === '/v1/country') {
      return json(route, [COUNTRY_CH, COUNTRY_DE]);
    }
    if (method === 'GET' && path === '/v1/setting/infoBanner') {
      return json(route, null);
    }
    if (method === 'POST' && path === '/v1/log/clientError') {
      return json(route, null);
    }

    return json(route, { error: `Unexpected ${method} ${path}` }, 501);
  });

  await page.route('**/v2/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'GET' && path === '/v2/user') {
      const address = {
        address: ADDRESS,
        wallet: 'DFX',
        blockchains: ['Ethereum'],
        explorerUrl: 'https://example.invalid',
      };
      // no mail address, so the purchase completion asks for one
      return json(route, {
        id: 1,
        accountId: 1,
        activeAddress: address,
        addresses: [address],
        currency: { id: 1, name: 'CHF' },
        language: { id: 1, name: 'English', symbol: 'EN' },
        kyc: { hash: 'handbook', level: 0, dataComplete: false },
        capabilities: { screeningNoticeRequired: true },
        disabledAddresses: [],
      });
    }
    if (method === 'GET' && path === '/v2/kyc') {
      return json(route, kycInfo(step));
    }
    if (method === 'GET' && path === `/v2/kyc/${step}`) {
      return json(route, {
        ...kycInfo(step),
        currentStep: {
          name: step,
          status: 'InProgress',
          sequenceNumber: 0,
          isCurrent: true,
          session: {
            url: `${url.origin}/v2/kyc/data/${step === 'ContactData' ? 'contact' : 'personal'}/1`,
            type: 'API',
          },
        },
      });
    }

    return json(route, { error: `Unexpected ${method} ${path}` }, 501);
  });
}

test.describe('Forms pre-filled from a link - Visual Regression Tests', () => {
  test('KYC contact form with the mail address of the link', async ({ page }) => {
    await installRoutes(page);
    await page.goto(`/kyc?${query({ code: KYC_CODE, step: 'ContactData', mail: MAIL })}`);

    await expect(page.getByPlaceholder('example@mail.com')).toHaveValue(MAIL, { timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Next' })).toBeVisible();

    await expect(page).toHaveScreenshot('link-prefill-01-kyc-contact.png', { fullPage: true });
  });

  test('KYC personal-data form with the personal values of the link', async ({ page }) => {
    // the form is taller than 1280x720: the screenshot has to show it down to its Next button
    await page.setViewportSize({ width: 1280, height: 900 });
    await installRoutes(page, 'PersonalData');
    await page.goto(
      `/kyc?${query({ code: KYC_CODE, step: 'PersonalData', 'account-type': 'Personal', ...PERSONAL_PARAMS })}`,
    );

    // the phone number is the last field of the form; the country follows once the country list is loaded
    await expect(page.getByPlaceholder('+49 12345678')).toHaveValue(PERSONAL_PARAMS.phone, { timeout: 15_000 });
    await expect(page.getByPlaceholder('John')).toHaveValue(PERSONAL_PARAMS['first-name']);
    await expect(page.getByPlaceholder('Street')).toHaveValue(PERSONAL_PARAMS.street);
    await expect(page.getByRole('textbox', { name: 'Select...' })).toHaveValue('Switzerland', {
      timeout: 15_000,
    });
    await expect(page.getByRole('button', { name: 'Next' })).toBeVisible();

    await expect(page).toHaveScreenshot('link-prefill-02-kyc-personal.png', { fullPage: true });
  });

  test('KYC personal-data form with the organization values of the link', async ({ page }) => {
    // the organization part lies below the personal part: the screenshot has to show it down to the Next button
    await page.setViewportSize({ width: 1280, height: 1280 });
    await installRoutes(page, 'PersonalData');
    await page.goto(
      `/kyc?${query({
        code: KYC_CODE,
        step: 'PersonalData',
        'account-type': 'Organization',
        ...PERSONAL_PARAMS,
        ...ORGANIZATION_PARAMS,
      })}`,
    );

    // the organization address is the last part of the form
    await expect(page.getByPlaceholder('Example inc.')).toHaveValue(ORGANIZATION_PARAMS['organization-name'], {
      timeout: 15_000,
    });
    await expect(page.getByPlaceholder('Street').last()).toHaveValue(ORGANIZATION_PARAMS['organization-street']);
    await expect(page.getByPlaceholder('Berlin').last()).toHaveValue(ORGANIZATION_PARAMS['organization-city']);
    await expect(page.getByRole('textbox', { name: 'Select...' }).last()).toHaveValue('Switzerland', {
      timeout: 15_000,
    });
    await expect(page.getByRole('button', { name: 'Next' })).toBeVisible();

    await expect(page).toHaveScreenshot('link-prefill-03-kyc-organization.png', { fullPage: true });
  });

  test('mail form after a purchase with the mail address of the link', async ({ page }) => {
    await installRoutes(page);
    await page.goto(`/buy/success?${query({ session: jwt(), mail: MAIL })}`);

    const mail = page.locator('input[name="email"]');
    await expect(mail).toHaveValue(MAIL, { timeout: 15_000 });
    await expect(
      page.getByText('Enter your email address if you want to be informed about the progress of any purchase or sale'),
    ).toBeVisible();

    await expect(page).toHaveScreenshot('link-prefill-04-buy-mail.png', { fullPage: true });
  });
});
