import { CHF, ETH, USDC, quoteFixture, type TradeMode } from './helpers/handbook-api-fixtures';
import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';
import { expect, Locator, Page, Route, test } from './visual/fixtures';

/**
 * Visual variants of the KYC step TaxResidence (tax self-certification, crypto AEOI / CARF), which the app shows
 * whenever the API hands it out (the API's switch kycTaxResidence decides; the app has none): the form of an individual with the date of birth asked, a foreign country with its TIN
 * and the API's format finding for that row, the classification and a controlling person of a passive entity, the findings of a refused
 * submission, the hint when the step is not available, the criterion of an active entity and of an excluded person,
 * the quote hint TaxResidenceRequired with "Declare tax residence" on buy, sell and swap, the staff review tab
 * Steuerlicher Wohnsitz of an individual (with a row declared "no TIN received") and of a passive entity, and a row of a country
 * whose TIN is optional, declared as not received; then the error hint of a submission the API refuses without findings,
 * the error hint of a form info that cannot be loaded, the messages of the fields, the optional TIN before its tick, and
 * the row TaxResidence of the pending reviews of the compliance overview. The spec answers the API itself and only brings each screen
 * into its state; what a submission does is the real test's job in e2e-stack/.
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
  tinIndividual: 'NotIssued',
  tinEntity: 'NotIssued',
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
  tinIndividual: 'Required',
  tinEntity: 'Required',
  tinFormat: '\\d{11}',
  tinFormatDescription: '11 digits (Steuer-IdNr.)',
};

// a third country, so that a second row still has a choice: a search dropdown with a single item is disabled
const COUNTRY_AT = {
  ...COUNTRY,
  id: 3,
  symbol: 'AT',
  name: 'Austria',
  foreignName: 'Österreich',
  tinIndividual: 'Required',
  tinEntity: 'Required',
};

// a synthetic country whose TIN is optional (the API's level Optional): a TIN, or the tick "no TIN received"
const COUNTRY_OPTIONAL = {
  ...COUNTRY,
  id: 4,
  symbol: 'XO',
  name: 'Example country (TIN optional)',
  foreignName: 'Example country (TIN optional)',
  tinIndividual: 'Optional',
  tinEntity: 'Optional',
  tinFormat: '\\d{9}',
  tinFormatDescription: '9 digits',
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

// the answers of the API to a submission that fails without findings, and to a form info it cannot give (other than
// the 404 of a step that is not available), as the API sends them
const SUBMIT_CONFLICT = {
  statusCode: 409,
  message: 'The self-certification of this step is already submitted',
  error: 'Conflict',
};
const LOAD_FAILURE = { statusCode: 500, message: 'Internal server error' };

interface Options {
  accountType?: string;
  birthdayRequired?: boolean;
  formStatus?: number;
  findings?: string[];
  submitError?: { statusCode: number; message: string; error?: string };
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
      await fulfillJson(route, [COUNTRY_DE, COUNTRY_CH, COUNTRY_AT, COUNTRY_OPTIONAL]);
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
      if (options.formStatus === 500) {
        await fulfillJson(route, LOAD_FAILURE, 500);
        return;
      }
      await fulfillJson(route, {
        accountType: options.accountType ?? 'Personal',
        birthdayRequired: options.birthdayRequired ?? false,
      });
      return;
    }
    if (method === 'PUT' && path === STEP_URL_PATH) {
      if (options.submitError) {
        await fulfillJson(route, options.submitError, options.submitError.statusCode);
        return;
      }
      await fulfillJson(route, { statusCode: 400, message: options.findings ?? FINDINGS, error: 'Bad Request' }, 400);
      return;
    }

    await fulfillJson(route, { error: `Unexpected ${method} ${path}` }, 501);
  });
}

// A full-page screenshot of these screens ends at the edge of the viewport: a case whose form is longer than 900 px
// names a taller viewport, so that its resting view shows the whole form with its buttons.
async function openStep(page: Page, options: Options = {}, height = 900): Promise<void> {
  await installSyntheticApi(page, options);
  await page.setViewportSize({ width: 1280, height });
  await page.goto(`/kyc?code=${KYC_CODE}&step=TaxResidence&lang=en`);
}

// The labels of the form controls of @dfx.swiss/react-components carry no `for`, so getByLabel finds nothing: a control
// is the first input or button after its label.
function fieldLabel(page: Page, label: string): Locator {
  return page.locator('label', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) });
}

function inputAfter(page: Page, label: string, index = 0): Locator {
  return fieldLabel(page, label).nth(index).locator('xpath=following::input[1]');
}

function buttonAfter(page: Page, label: string, index = 0): Locator {
  return fieldLabel(page, label).nth(index).locator('xpath=following::button[1]');
}

async function chooseCountry(page: Page, index: number, name: string): Promise<void> {
  await inputAfter(page, 'Country of tax residence', index).click();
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
    await openStep(page, { findings: [FINDINGS[0]] }, 1100);
    await expect(page.getByText('Tax residence 1', { exact: true })).toBeVisible({ timeout: 20000 });

    await chooseCountry(page, 0, 'Switzerland');
    await page.getByRole('button', { name: 'Add another country of tax residence' }).click();
    await chooseCountry(page, 1, 'Germany');
    await inputAfter(page, 'Tax identification number (TIN)').fill('12345');
    await inputAfter(page, 'Tax identification number (TIN)').blur();
    await page.getByText(/^I confirm that the information in this self-certification/).click();
    await page.getByRole('button', { name: 'Next' }).click();

    // the form checks no format: the API refuses the TIN with its finding, named with the row
    await expect(page.getByText('Please correct the following:')).toBeVisible();
    await expect(page.getByText(/Tax residence 2: tin does not match the TIN format of Germany/)).toBeVisible();
    await expect(page.getByText('Format: 11 digits (Steuer-IdNr.)')).toBeVisible();
    await expect(page).toHaveScreenshot('kyc-tax-residence-02-tin-format.png', { fullPage: true });
  });

  test('passive entity with a controlling person', async ({ page }) => {
    await openStep(page, { accountType: 'Organization' }, 1800);
    await expect(page.getByText('Tax residence 1', { exact: true })).toBeVisible({ timeout: 20000 });

    await chooseCountry(page, 0, 'Switzerland');
    await buttonAfter(page, 'Classification of the organisation').click();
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

  test('criteria of an active entity', async ({ page }) => {
    await openStep(page, { accountType: 'Organization' });
    await expect(page.getByText('Tax residence 1', { exact: true })).toBeVisible({ timeout: 20000 });

    await chooseCountry(page, 0, 'Switzerland');
    await buttonAfter(page, 'Classification of the organisation').click();
    await page.getByRole('button', { name: /^Active entity/ }).click();
    await buttonAfter(page, 'Criterion the organisation meets').click();

    await expect(page.getByRole('button', { name: /^Start-up in its first 24 months/ })).toBeVisible();
    await expect(page).toHaveScreenshot('kyc-tax-residence-06-active-entity-criteria.png', { fullPage: true });
  });

  test('criterion of an excluded person', async ({ page }) => {
    await openStep(page, { accountType: 'Organization' });
    await expect(page.getByText('Tax residence 1', { exact: true })).toBeVisible({ timeout: 20000 });

    await chooseCountry(page, 0, 'Switzerland');
    await buttonAfter(page, 'Classification of the organisation').click();
    await page.getByRole('button', { name: /^Excluded person/ }).click();
    await buttonAfter(page, 'Criterion the organisation meets').click();
    await page.getByRole('button', { name: 'Central bank', exact: true }).click();
    await page.getByText(/^I confirm that the information in this self-certification/).click();

    await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled();
    await expect(page).toHaveScreenshot('kyc-tax-residence-07-excluded-person.png', { fullPage: true });
  });

  // the swap form is the longest (its info banner and the target address): at the default 720 px its button
  // "Declare tax residence" lies below the edge, so that case takes a taller viewport
  for (const [index, mode, path, ready, height] of [
    [8, 'buy', '/buy?asset-in=CHF&asset-out=ETH&amount-in=200&blockchain=Ethereum', 'You spend', undefined],
    [9, 'sell', '/sell?asset-in=ETH&asset-out=CHF&amount-in=0.1&blockchain=Ethereum', 'You get about', undefined],
    [10, 'swap', '/swap?asset-in=ETH&asset-out=USDC&amount-in=0.1&blockchain=Ethereum', 'You get about', 900],
  ] as const) {
    test(`quote hint on ${mode}`, async ({ page }) => {
      if (height) await page.setViewportSize({ width: 1280, height });
      await installTradeApi(page, mode);
      await page.goto(`${path}&session=${encodeURIComponent(tradeJwt())}&lang=en`);

      await expect(page.getByText(ready, { exact: true }).first()).toBeVisible({ timeout: 20000 });
      await expect(page.getByText(QUOTE_HINT)).toBeVisible({ timeout: 20000 });
      await expect(page.getByRole('button', { name: 'Declare tax residence' })).toBeVisible();
      await page.getByText(QUOTE_HINT).scrollIntoViewIfNeeded();
      await expect(page).toHaveScreenshot(`kyc-tax-residence-${String(index).padStart(2, '0')}-quote-${mode}.png`, {
        fullPage: true,
      });
    });
  }

  test('staff review tab of an individual', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1200 });
    await installComplianceApi(page, INDIVIDUAL_RESULT, 'Personal', 'TaxResidenceCountryMismatch');
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

    await expect(page.getByText('Selbstauskunft', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('123/456/78901')).toBeVisible();
    await expect(page.getByText('keine TIN erhalten (erklärt)')).toBeVisible();
    await expect(page).toHaveScreenshot('kyc-tax-residence-11-staff-individual.png', { fullPage: true });
  });

  test('staff review tab of a passive entity', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1400 });
    await installComplianceApi(page, PASSIVE_ENTITY_RESULT, 'Organization', 'EntitySelfCertification');
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

    await expect(page.getByText('Beherrschende Person 1', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Erika Muster')).toBeVisible();
    await expect(page).toHaveScreenshot('kyc-tax-residence-12-staff-passive-entity.png', { fullPage: true });
  });

  test('optional TIN declared as not received', async ({ page }) => {
    await openStep(page);
    await expect(page.getByText('Tax residence 1', { exact: true })).toBeVisible({ timeout: 20000 });

    await chooseCountry(page, 0, 'Example country (TIN optional)');
    await expect(page.getByText('A declaration without a TIN is reviewed by DFX.')).toBeVisible();
    await page.getByText('I have not received a TIN from this country', { exact: true }).click();
    await page.getByText(/^I confirm that the information in this self-certification/).click();

    await expect(inputAfter(page, 'Tax identification number (TIN)')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled();
    await expect(page).toHaveScreenshot('kyc-tax-residence-13-optional-no-tin.png', { fullPage: true });
  });

  test('submission that fails without findings', async ({ page }) => {
    await openStep(page, { submitError: SUBMIT_CONFLICT });
    await expect(page.getByText('Tax residence 1', { exact: true })).toBeVisible({ timeout: 20000 });

    await chooseCountry(page, 0, 'Switzerland');
    await page.getByText(/^I confirm that the information in this self-certification/).click();
    await page.getByRole('button', { name: 'Next' }).click();

    // an answer without findings is no list to correct: the form shows the shared error hint with the API's message
    await expect(
      page.getByText('The self-certification of this step is already submitted', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Please correct the following:')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled();
    await expect(page).toHaveScreenshot('kyc-tax-residence-14-submit-error.png', { fullPage: true });
  });

  test('form info that cannot be loaded', async ({ page }) => {
    await openStep(page, { formStatus: 500 });

    await expect(page.getByText('Internal server error', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('This step is currently not available. Please try again later.')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Back' }).last()).toBeVisible();
    await expect(page).toHaveScreenshot('kyc-tax-residence-15-load-error.png', { fullPage: true });
  });

  test('messages of the fields', async ({ page }) => {
    await openStep(page, { birthdayRequired: true }, 1300);
    await expect(page.getByText('Tax residence 1', { exact: true })).toBeVisible({ timeout: 20000 });

    // a country that requires the TIN, its field touched and left empty
    await chooseCountry(page, 0, 'Germany');
    await inputAfter(page, 'Tax identification number (TIN)').focus();
    await inputAfter(page, 'Tax identification number (TIN)').blur();
    // a country whose TIN is optional, with neither a TIN nor the tick
    await page.getByRole('button', { name: 'Add another country of tax residence' }).click();
    await chooseCountry(page, 1, 'Example country (TIN optional)');
    await inputAfter(page, 'Tax identification number (TIN)', 1).focus();
    await inputAfter(page, 'Tax identification number (TIN)', 1).blur();
    // a date of birth that is not YYYY-MM-DD
    await inputAfter(page, 'Birthday').fill('31.01.1980');
    await inputAfter(page, 'Birthday').blur();

    await expect(page.getByText('Enter the TIN or confirm that you have not received one.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
    await page.getByRole('button', { name: 'Next' }).scrollIntoViewIfNeeded();
    await expect(page).toHaveScreenshot('kyc-tax-residence-16-field-messages.png', { fullPage: true });
  });

  test('optional TIN before the tick', async ({ page }) => {
    await openStep(page);
    await expect(page.getByText('Tax residence 1', { exact: true })).toBeVisible({ timeout: 20000 });

    await chooseCountry(page, 0, 'Example country (TIN optional)');

    await expect(inputAfter(page, 'Tax identification number (TIN)')).toBeEnabled();
    await expect(inputAfter(page, 'Tax identification number (TIN)')).toHaveAttribute('placeholder', '9 digits');
    await expect(page.getByText('Format: 9 digits', { exact: true })).toBeVisible();
    await expect(page.getByText('I have not received a TIN from this country', { exact: true })).toBeVisible();
    await expect(page.getByText('A declaration without a TIN is reviewed by DFX.')).toBeVisible();
    await expect(page).toHaveScreenshot('kyc-tax-residence-17-optional-before-tick.png', { fullPage: true });
  });

  test('pending reviews of the compliance overview', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1600 });
    const unexpectedRequests = await installPendingReviewsApi(page);
    await page.goto(`/compliance?session=${staffJwt()}`);

    // the row of TaxResidence shows only because the API's summary names the step
    await page.getByText(/^Pending Reviews \(\d+\)$/).click();
    await expect(page.getByRole('cell', { name: 'TaxResidence', exact: true })).toBeVisible({ timeout: 20000 });
    await page.getByRole('cell', { name: 'TaxResidence', exact: true }).click();
    // exact: the expanded row is one cell around the items table, and its name holds the text of every item
    for (const item of PENDING_TAX_RESIDENCE_ITEMS) {
      await expect(page.getByRole('cell', { name: String(item.userDataId), exact: true })).toBeVisible();
      await expect(page.getByRole('cell', { name: item.userName, exact: true })).toBeVisible();
    }
    await expect(page).toHaveScreenshot('kyc-tax-residence-18-pending-reviews.png', { fullPage: true });
    expect(unexpectedRequests).toEqual([]);
  });
});

// --- QUOTE HINT --- //

const QUOTE_HINT =
  'To trade, please declare the countries in which you are resident for tax purposes (tax self-certification).';
const TRADE_ADDRESS = '0x1111111111111111111111111111111111111111';
const TRADE_USER_ADDRESS = {
  address: TRADE_ADDRESS,
  wallet: 'DFX',
  explorerUrl: 'https://example.invalid',
  blockchains: ['Ethereum'],
  isCustody: false,
};

function tradeJwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    address: TRADE_ADDRESS,
    role: 'User',
    blockchains: ['Ethereum'],
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

// A customer who may trade in every other respect; every quote is refused with TaxResidenceRequired.
async function installTradeApi(page: Page, mode: TradeMode): Promise<void> {
  const bankAccount = {
    id: 501,
    iban: 'CH3500000123456789012',
    preferredCurrency: CHF,
    label: 'Synthetic payout',
    default: true,
    active: true,
  };
  const getResponses: Record<string, unknown> = {
    '/v1/language': [
      { id: 1, name: 'Deutsch', symbol: 'DE', foreignName: 'Deutsch', enable: true },
      { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
    ],
    '/v1/fiat': [CHF],
    '/v1/asset': [ETH, USDC],
    '/v1/bankAccount': [bankAccount],
    '/v1/country': [COUNTRY_CH],
    '/v1/setting/infoBanner': null,
    '/v1/sell/address-check': { result: 'Ok' },
    '/v2/user': {
      id: 1,
      accountId: 1,
      activeAddress: TRADE_USER_ADDRESS,
      addresses: [TRADE_USER_ADDRESS],
      mail: 'tax-residence@example.com',
      currency: CHF,
      language: { id: 2, name: 'English', symbol: 'EN' },
      kyc: { level: 50, status: 'Completed', dataComplete: true },
      tradingLimit: { limit: 50000, period: 'Month' },
      disabledAddresses: [],
    },
  };

  await page.route(/\/v[12]\//, async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (method === 'GET' && path in getResponses) return fulfillJson(route, getResponses[path]);
    if (method === 'PUT' && path === `/v1/${mode}/paymentInfos`) {
      const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
      return fulfillJson(route, { ...quoteFixture(mode, false, body), isValid: false, error: 'TaxResidenceRequired' });
    }
    if (method === 'POST' && path === '/v1/log/clientError') return fulfillJson(route, {}, 201);

    await fulfillJson(route, { error: `Unexpected ${method} ${path}` }, 501);
  });
}

// --- STAFF REVIEW --- //

const USER_DATA_ID = 322190;

function staffJwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    role: 'Compliance',
    hardwareKey: 1, // a proven staff session: the hardware-key gate lets it through
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

// the step results as the API stores them (DFXswiss/backend, KycTaxResidenceResult); synthetic people and TINs
const INDIVIDUAL_RESULT = {
  accountType: 'Personal',
  residenceCountry: { id: 1, symbol: 'CH' },
  taxResidences: [
    { country: { id: 1, symbol: 'CH' } },
    { country: { id: 2, symbol: 'DE' }, tin: '123/456/78901' },
    { country: { id: 4, symbol: 'XO' }, noTin: true },
  ],
  birthday: '1980-01-31',
  confirmed: true,
  confirmedAt: '2026-12-14T09:30:00.000Z',
};

const PASSIVE_ENTITY_RESULT = {
  accountType: 'Organization',
  residenceCountry: { id: 1, symbol: 'CH' },
  taxResidences: [{ country: { id: 1, symbol: 'CH' } }],
  entityType: 'PassiveEntity',
  controllingPersons: [
    {
      firstName: 'Erika',
      lastName: 'Muster',
      address: {
        street: 'Hauptstrasse',
        houseNumber: '5',
        zip: '1010',
        city: 'Wien',
        country: { id: 3, symbol: 'AT' },
      },
      birthday: '1975-06-15',
      roles: ['Ownership', 'SeniorManagingOfficial'],
      taxResidences: [{ country: { id: 3, symbol: 'AT' }, tin: '12-345/6789' }],
    },
  ],
  confirmed: true,
  confirmedAt: '2026-12-14T09:30:00.000Z',
};

async function installComplianceApi(page: Page, result: object, accountType: string, comment: string): Promise<void> {
  const fixture = {
    userData: {
      id: USER_DATA_ID,
      created: '2026-07-31T08:00:00.000Z',
      status: 'Active',
      riskStatus: 'Normal',
      kycStatus: 'Completed',
      kycLevel: 30,
      accountType,
      firstname: 'Test',
      surname: 'Customer',
      verifiedName: 'Test Customer',
      mail: 'test.customer@example.com',
      language: { name: 'German', symbol: 'DE' },
      nationality: { name: 'Switzerland', symbol: 'CH' },
    },
    kycFiles: [],
    kycSteps: [
      {
        id: 900001,
        name: 'TaxResidence',
        status: 'ManualReview',
        sequenceNumber: 0,
        created: '2026-12-14T09:30:00.000Z',
        comment,
        result: JSON.stringify(result),
      },
    ],
    kycLogs: [],
    transactions: [],
    bankTxs: [],
    cryptoInputs: [],
    ipLogs: [],
    supportIssues: [],
    users: [],
    bankDatas: [],
    buyRoutes: [],
    sellRoutes: [],
    swapRoutes: [],
    virtualIbans: [],
    refRewards: [],
    notifications: [],
    notes: [],
    permissions: {
      viewKycFiles: true,
      viewKycLogs: true,
      viewIpLogs: true,
      viewSupportIssues: true,
      canRequestLimit: true,
      canPerformTransactionActions: true,
      viewRecommendation: true,
    },
  };

  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (method === 'GET' && path === `/v1/support/${USER_DATA_ID}`) return fulfillJson(route, fixture);
    if (method === 'GET' && path === '/v1/support/issue/clerk') return fulfillJson(route, { clerk: 'Test Operator' });
    if (method === 'GET' && /^\/v1\/support\/\d+$/.test(path)) {
      return fulfillJson(route, { userData: { verifiedName: 'Test Operator' } });
    }
    if (
      method === 'GET' &&
      ['/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)
    ) {
      return fulfillJson(route, []);
    }
    if (method === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);

    await fulfillJson(route, { error: `Unexpected ${method} ${path}` }, 501);
  });

  await page.route('**/v2/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (request.method() === 'GET' && path === '/v2/user') {
      return fulfillJson(route, {
        id: 1,
        activeAddress: { address: '0x0000000000000000000000000000000000000001' },
        addresses: [],
        kyc: { level: 50, status: 'Completed' },
        language: { id: 1, name: 'German', symbol: 'DE' },
      });
    }

    await fulfillJson(route, { error: `Unexpected ${request.method()} ${path}` }, 501);
  });
}

// --- PENDING REVIEWS --- //

// the summary of the compliance overview as the API sends it: the step TaxResidence is named, so its row shows
const PENDING_REVIEWS = [
  { type: 'BankData', name: 'BankData', manualReview: 1, internalReview: 0 },
  { type: 'KycStep', name: 'Ident', manualReview: 3, internalReview: 1 },
  { type: 'KycStep', name: 'TaxResidence', manualReview: 2, internalReview: 1 },
];

// the items of the row TaxResidence in manual review; synthetic customers
const PENDING_TAX_RESIDENCE_ITEMS = [
  {
    id: 900011,
    userDataId: 322190,
    userName: 'Test Customer',
    accountType: 'Personal',
    kycLevel: 30,
    date: '2026-12-14T09:30:00.000Z',
  },
  {
    id: 900012,
    userDataId: 322191,
    userName: 'Example AG',
    accountType: 'Organization',
    kycLevel: 30,
    date: '2026-12-15T14:05:00.000Z',
  },
];

// The compliance overview of a staff session. Every request is answered here; one the spec does not know is collected
// and fails the test.
async function installPendingReviewsApi(page: Page): Promise<string[]> {
  const unexpectedRequests: string[] = [];

  await page.route('**/v1/**', async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'GET' && path === '/v1/support/pending-reviews') return fulfillJson(route, PENDING_REVIEWS);
    if (method === 'GET' && path === '/v1/support/pending-reviews/items') {
      const query = Object.fromEntries(url.searchParams);
      if (query.type === 'KycStep' && query.status === 'ManualReview' && query.name === 'TaxResidence') {
        return fulfillJson(route, PENDING_TAX_RESIDENCE_ITEMS);
      }
    }
    if (method === 'GET' && ['/v1/support/pending-transactions', '/v1/support/call-queues'].includes(path)) {
      return fulfillJson(route, []);
    }
    if (
      method === 'GET' &&
      ['/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)
    ) {
      return fulfillJson(route, []);
    }
    if (method === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
    if (method === 'POST' && path === '/v1/log/clientError') return fulfillJson(route, {});

    unexpectedRequests.push(`${method} ${path}${url.search}`);
    await fulfillJson(route, { error: `Unexpected ${method} ${path}` }, 501);
  });

  await page.route('**/v2/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (request.method() === 'GET' && path === '/v2/user') {
      return fulfillJson(route, {
        id: 1,
        activeAddress: { address: '0x0000000000000000000000000000000000000001' },
        addresses: [],
        kyc: { level: 50, status: 'Completed' },
        language: { id: 2, name: 'English', symbol: 'EN' },
      });
    }

    unexpectedRequests.push(`${request.method()} ${path}`);
    await fulfillJson(route, { error: `Unexpected ${request.method()} ${path}` }, 501);
  });

  return unexpectedRequests;
}
