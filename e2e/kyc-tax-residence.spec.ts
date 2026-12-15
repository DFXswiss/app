import { expect, Page, Route, test } from './visual/fixtures';

/**
 * Visual variants of the KYC step TaxResidence (tax self-certification, crypto AEOI / CARF), switch kycTaxResidence
 * (on in the test switch set): the form of an individual with the date of birth asked, a foreign country with its TIN
 * and a format finding, the classification and a controlling person of a passive entity, the findings of a refused
 * submission, and the hint when the step is not available. The spec answers the API itself and only brings the
 * screen into each state; what a submission does is the real test's job in e2e-stack/.
 */

const KYC_CODE = 'SYNTHETIC_KYC_CODE';
const STEP_URL_PATH = '/v2/kyc/data/tax/1';

const COUNTRY = {
  kycAllowed: true,
  kycOrganizationAllowed: true,
  nationalityAllowed: true,
  bankAllowed: true,
  cardAllowed: true,
  cryptoAllowed: true,
  locationAllowed: true,
  tinRequired: false,
  tinFormat: null,
  tinFormatDescription: null,
};
const COUNTRY_CH = { ...COUNTRY, id: 1, symbol: 'CH', name: 'Switzerland', foreignName: 'Schweiz' };
const COUNTRY_DE = {
  ...COUNTRY,
  id: 2,
  symbol: 'DE',
  name: 'Germany',
  foreignName: 'Deutschland',
  tinRequired: true,
  tinFormat: '\\d{11}',
  tinFormatDescription: '11 digits (Steuer-IdNr.)',
};

const KYC_INFO = {
  kycLevel: 20,
  tradingLimit: { limit: 1000, period: 'Year' },
  language: { id: 1, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
  kycClients: [],
  kycSteps: [{ name: 'TaxResidence', status: 'InProgress', sequenceNumber: 0, isCurrent: true }],
};

const FINDINGS = [
  'taxResidences.1.tin does not match the TIN format of Germany (DE): 11 digits (Steuer-IdNr.)',
  'birthday is required',
];

interface Options {
  accountType?: string;
  birthdayRequired?: boolean;
  formStatus?: number;
  findings?: string[];
}

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installSyntheticApi(page: Page, options: Options = {}): Promise<void> {
  await page.route('https://geolocation-db.com/**', (route) =>
    fulfillJson(route, { IPv4: '192.0.2.1', country_code: 'CH', country_name: 'Switzerland' }),
  );

  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (method === 'GET' && ['/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount'].includes(path)) {
      await fulfillJson(route, []);
      return;
    }
    if (method === 'GET' && path === '/v1/country') {
      await fulfillJson(route, [COUNTRY_DE, COUNTRY_CH]);
      return;
    }
    if (method === 'GET' && path === '/v1/setting/infoBanner') {
      await fulfillJson(route, null);
      return;
    }
    if (method === 'POST' && path === '/v1/log/clientError') {
      await fulfillJson(route, null);
      return;
    }

    await fulfillJson(route, { error: `Unexpected ${method} ${path}` }, 501);
  });

  await page.route('**/v2/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'GET' && path === '/v2/kyc') {
      await fulfillJson(route, KYC_INFO);
      return;
    }
    if (method === 'GET' && path === '/v2/kyc/TaxResidence') {
      await fulfillJson(route, {
        ...KYC_INFO,
        currentStep: {
          name: 'TaxResidence',
          status: 'InProgress',
          sequenceNumber: 0,
          isCurrent: true,
          session: { url: `${url.origin}${STEP_URL_PATH}`, type: 'API' },
        },
      });
      return;
    }
    if (method === 'GET' && path === STEP_URL_PATH) {
      if (options.formStatus === 404) {
        await fulfillJson(route, { statusCode: 404, message: 'Not Found' }, 404);
        return;
      }
      await fulfillJson(route, {
        accountType: options.accountType ?? 'Personal',
        birthdayRequired: options.birthdayRequired ?? false,
      });
      return;
    }
    if (method === 'PUT' && path === STEP_URL_PATH) {
      await fulfillJson(route, { statusCode: 400, message: options.findings ?? FINDINGS, error: 'Bad Request' }, 400);
      return;
    }

    await fulfillJson(route, { error: `Unexpected ${method} ${path}` }, 501);
  });
}

async function openStep(page: Page, options: Options = {}): Promise<void> {
  await installSyntheticApi(page, options);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/kyc?code=${KYC_CODE}&step=TaxResidence&lang=en`);
}

async function chooseCountry(page: Page, index: number, name: string): Promise<void> {
  await page.getByLabel('Country of tax residence').nth(index).click();
  await page.getByRole('button', { name, exact: true }).click();
}

test.describe('KYC step TaxResidence', () => {
  test('form of an individual with the date of birth asked', async ({ page }) => {
    await openStep(page, { birthdayRequired: true });

    await expect(page.getByText('Tax residence 1', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Birthday', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
    await expect(page).toHaveScreenshot('kyc-tax-residence-01-individual.png', { fullPage: true });
  });

  test('foreign country with its TIN and a format finding', async ({ page }) => {
    await openStep(page);
    await expect(page.getByText('Tax residence 1', { exact: true })).toBeVisible({ timeout: 20000 });

    await chooseCountry(page, 0, 'Switzerland');
    await page.getByRole('button', { name: 'Add another country of tax residence' }).click();
    await chooseCountry(page, 1, 'Germany');
    await page.getByLabel('Tax identification number (TIN)').fill('12345');
    await page.getByLabel('Tax identification number (TIN)').blur();

    await expect(
      page.getByText('The TIN does not match the format of Germany: 11 digits (Steuer-IdNr.)'),
    ).toBeVisible();
    await expect(page.getByText('Format: 11 digits (Steuer-IdNr.)')).toBeVisible();
    await expect(page).toHaveScreenshot('kyc-tax-residence-02-tin-format.png', { fullPage: true });
  });

  test('passive entity with a controlling person', async ({ page }) => {
    await openStep(page, { accountType: 'Organization' });
    await expect(page.getByText('Tax residence 1', { exact: true })).toBeVisible({ timeout: 20000 });

    await chooseCountry(page, 0, 'Switzerland');
    await page.getByLabel('Classification of the organisation').click();
    await page.getByRole('button', { name: /^Passive entity/ }).click();

    await expect(page.getByText('Controlling person 1', { exact: true })).toBeVisible();
    await expect(
      page.getByText(/Its controlling persons and their tax residences must be declared/).first(),
    ).toBeVisible();
    await expect(page).toHaveScreenshot('kyc-tax-residence-03-passive-entity.png', { fullPage: true });
  });

  test('findings of a refused submission', async ({ page }) => {
    await openStep(page);
    await expect(page.getByText('Tax residence 1', { exact: true })).toBeVisible({ timeout: 20000 });

    await chooseCountry(page, 0, 'Switzerland');
    await page.getByText(/^I confirm that the information in this self-certification/).click();
    await page.getByRole('button', { name: 'Next' }).click();

    await expect(page.getByText('Please correct the following:')).toBeVisible();
    await expect(page.getByText(/Tax residence 2: tin does not match the TIN format of Germany/)).toBeVisible();
    await expect(page).toHaveScreenshot('kyc-tax-residence-04-findings.png', { fullPage: true });
  });

  test('step not available', async ({ page }) => {
    await openStep(page, { formStatus: 404 });

    await expect(page.getByText('This step is currently not available. Please try again later.')).toBeVisible({
      timeout: 20000,
    });
    await expect(page.getByRole('button', { name: 'Back' }).last()).toBeVisible();
    await expect(page).toHaveScreenshot('kyc-tax-residence-05-not-available.png', { fullPage: true });
  });
});
