import { CHF, ETH, EUR, USDC, quoteFixture, type TradeMode } from './helpers/handbook-api-fixtures';
import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';
import { withAccountPermissions, withStaffCapabilities } from './helpers/staff-capabilities';
import { expect, Locator, Page, Route, test } from './visual/fixtures';

/**
 * Visual variants of the KYC step TaxResidence (tax self-certification, crypto AEOI / CARF), which the app shows
 * whenever the API hands it out (the API's switch kycTaxResidence decides; the app has none): the form of an individual with the country of the residence address selected, a foreign country with its TIN
 * and the API's format finding for that row, the classification and a controlling person of a passive entity, the findings of a refused
 * submission, the hint when the step is not available, the criterion of an active entity and of an excluded person,
 * the quote hint TaxResidenceRequired with "Declare tax residence" on buy, sell and swap, the staff review tab
 * Steuerlicher Wohnsitz of an individual (with a row declared "no TIN received") and of a passive entity, and a row of a country
 * whose TIN is optional, declared as not received; then the error hint of a submission the API refuses without findings,
 * the error hint of a form info that cannot be loaded, the messages of the fields with the date of birth and the confirmation an API may require, the optional TIN before its tick, and
 * the row TaxResidence of the pending reviews of the compliance overview. Then the staff tab of an active entity (row
 * Kriterium), of an excluded person rejected with a reason, with the error of a save the API refuses, and of a decided
 * step; the form with a second controlling person; the quote hint on /buy/info, in the Safe (deposit, withdrawal and
 * swap) and on /buy outside the wallet design (the hint on /sell/info is in sell-info.spec.ts); the open lists of the
 * classifications (whole), of the criteria of an active entity (scrolled to their end) and of an excluded person and of
 * the roles (as they open; the lists scroll inside themselves); ten tax residences without a further row; the KYC
 * overview with the step in its list; the staff tab of a staff account
 * without a verified name and of one whose name cannot be loaded, of a save whose KYC log fails and of a step moved to
 * another account; twenty controlling persons; and the staff tab with a rejection without a reason (Save disabled) and of
 * a failed step whose stored comment holds a reason code (shown as its label in a row of its own); the form of an
 * organization with its known answers (an active and a passive entity from the onboarding, a renewal from the last
 * self-certification); and the staff tab with an onboarding answer that differs from the submitted classification and
 * with one that agrees; the declaration "no tax residence" of an individual and of a controlling person, and as staff
 * see it; the FAQ below the form, closed and with every answer open; the staff tab of a declaration without a
 * confirmation (row Eingereicht am); and the error of a country list that cannot be loaded, with Try again. The staff
 * tabs show the whole panel down to Save. The spec answers the API itself and only brings each screen into its state; what a
 * submission does is the real test's job in e2e-stack/.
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
  'entityType is only given for an organization',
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
  confirmationRequired?: boolean;
  // the country of the residence address; without it the form info has no such field
  residenceCountry?: { id: number; symbol: string };
  // the API takes the declaration "no tax residence"; without it the form info has no such field, as an older API
  noTaxResidenceAllowed?: boolean;
  // what the API knows already of an organization; without it the form info has no such field
  prefill?: object;
  formStatus?: number;
  findings?: string[];
  submitError?: { statusCode: number; message: string; error?: string };
  // the country list of the API (default: Germany, Switzerland, Austria and the optional country)
  countries?: object[];
  // the API cannot give the country list
  countriesFail?: boolean;
}

// ten synthetic countries that issue no TIN: nine of them fill the ten rows of the form with Switzerland, each country
// once, and the tenth keeps a second item in the list of the last row (a search dropdown with a single item is disabled)
const NO_TIN_COUNTRIES = Array.from({ length: 10 }, (_, i) => ({
  ...COUNTRY,
  id: 11 + i,
  symbol: `X${String.fromCharCode(65 + i)}`,
  name: `Example country ${i + 2}`,
  foreignName: `Example country ${i + 2}`,
}));

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installSyntheticApi(page: Page, options: Options = {}): Promise<void> {
  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (method === 'GET' && ['/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount'].includes(path)) {
      await fulfillJson(route, []);
      return;
    }
    if (method === 'GET' && path === '/v1/country') {
      if (options.countriesFail) {
        await fulfillJson(route, LOAD_FAILURE, 500);
        return;
      }
      await fulfillJson(route, options.countries ?? [COUNTRY_DE, COUNTRY_CH, COUNTRY_AT, COUNTRY_OPTIONAL]);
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
        confirmationRequired: options.confirmationRequired ?? false,
        ...(options.residenceCountry ? { residenceCountry: options.residenceCountry } : {}),
        ...(options.noTaxResidenceAllowed ? { noTaxResidenceAllowed: true } : {}),
        ...(options.prefill ? { prefill: options.prefill } : {}),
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

// The first tax residence has no title, so the open form is told by its first country field.
async function expectFormOpen(page: Page): Promise<void> {
  await expect(fieldLabel(page, 'Country of tax residence').first()).toBeVisible({ timeout: 20000 });
}

// The open list of a dropdown of @dfx.swiss/react-components: an overlay at most 15rem high that scrolls inside itself,
// so a longer list never shows all its items at once.
function openList(item: Locator): Locator {
  return item.locator(
    'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " overflow-y-auto ")][1]',
  );
}

async function chooseCountry(page: Page, index: number, name: string): Promise<void> {
  await inputAfter(page, 'Country of tax residence', index).click();
  await page.getByRole('button', { name, exact: true }).click();
}

test.describe('KYC step TaxResidence', () => {
  test('form of an individual with the country of the residence address selected', async ({ page }) => {
    await openStep(page, { residenceCountry: { id: COUNTRY_CH.id, symbol: COUNTRY_CH.symbol } });

    await expectFormOpen(page);
    await expect(inputAfter(page, 'Country of tax residence')).toHaveValue('Switzerland');
    await expect(page.getByText('Birthday', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled();
    await expect(page).toHaveScreenshot('kyc-tax-residence-01-individual.png', { fullPage: true });
  });

  test('foreign country with its TIN and a format finding', async ({ page }) => {
    await openStep(page, { findings: [FINDINGS[0]] }, 1100);
    await expectFormOpen(page);

    await chooseCountry(page, 0, 'Switzerland');
    await page.getByRole('button', { name: 'Add another country of tax residence' }).click();
    await chooseCountry(page, 1, 'Germany');
    await inputAfter(page, 'Tax identification number (TIN)').fill('12345');
    await inputAfter(page, 'Tax identification number (TIN)').blur();
    await page.getByRole('button', { name: 'Next' }).click();

    // the form checks no format: the API refuses the TIN with its finding, named with the row
    await expect(page.getByText('Please correct the following:')).toBeVisible();
    await expect(page.getByText(/Tax residence 2: tin does not match the TIN format of Germany/)).toBeVisible();
    await expect(page.getByText('Format: 11 digits (Steuer-IdNr.)')).toBeVisible();
    await expect(page).toHaveScreenshot('kyc-tax-residence-02-tin-format.png', { fullPage: true });
  });

  test('passive entity with a controlling person', async ({ page }) => {
    await openStep(page, { accountType: 'Organization' }, 1800);
    await expectFormOpen(page);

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
    await expectFormOpen(page);

    await chooseCountry(page, 0, 'Switzerland');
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
    await expectFormOpen(page);

    await chooseCountry(page, 0, 'Switzerland');
    await buttonAfter(page, 'Classification of the organisation').click();
    await page.getByRole('button', { name: /^Active entity/ }).click();
    await buttonAfter(page, 'Criterion the organisation meets').click();

    await expect(page.getByRole('button', { name: /^Start-up in its first 24 months/ })).toBeVisible();
    await expect(page).toHaveScreenshot('kyc-tax-residence-06-active-entity-criteria.png', { fullPage: true });
  });

  test('criterion of an excluded person', async ({ page }) => {
    await openStep(page, { accountType: 'Organization' });
    await expectFormOpen(page);

    await chooseCountry(page, 0, 'Switzerland');
    await buttonAfter(page, 'Classification of the organisation').click();
    await page.getByRole('button', { name: /^Excluded person/ }).click();
    await buttonAfter(page, 'Criterion the organisation meets').click();
    await page.getByRole('button', { name: 'Central bank', exact: true }).click();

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

  // The staff tab ends with the panel of compliance-review-panel.tsx: the seven info rows and the check items of the
  // account type (38 px and 47 px a row), the decision, the editor and Save. A full-page screenshot of this screen ends
  // at the edge of the viewport, so each case names a viewport that holds the whole panel down to Save, and checks it.
  test('staff review tab of an individual', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.individual });
    await installComplianceApi(page, INDIVIDUAL_RESULT, 'Personal', 'TaxResidenceCountryMismatch');
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

    await expect(page.getByText('Selbstauskunft', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('123/456/78901')).toBeVisible();
    await expect(page.getByText('keine TIN erhalten (erklärt)')).toBeVisible();
    await expectWholeStaffPanel(page);
    await expect(page).toHaveScreenshot('kyc-tax-residence-11-staff-individual.png', { fullPage: true });
  });

  test('staff review tab of a passive entity', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.entity });
    await installComplianceApi(page, PASSIVE_ENTITY_RESULT, 'Organization', 'EntitySelfCertification');
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

    await expect(page.getByText('Beherrschende Person 1', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Erika Muster')).toBeVisible();
    await expectWholeStaffPanel(page);
    await expect(page).toHaveScreenshot('kyc-tax-residence-12-staff-passive-entity.png', { fullPage: true });
  });

  test('optional TIN declared as not received', async ({ page }) => {
    await openStep(page);
    await expectFormOpen(page);

    await chooseCountry(page, 0, 'Example country (TIN optional)');
    await page.getByText('I have not received a TIN from this country', { exact: true }).click();

    await expect(inputAfter(page, 'Tax identification number (TIN)')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled();
    await expect(page).toHaveScreenshot('kyc-tax-residence-13-optional-no-tin.png', { fullPage: true });
  });

  test('submission that fails without findings', async ({ page }) => {
    await openStep(page, { submitError: SUBMIT_CONFLICT });
    await expectFormOpen(page);

    await chooseCountry(page, 0, 'Switzerland');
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

  // an API that requires the date of birth and the confirmation: the form asks both
  test('messages of the fields', async ({ page }) => {
    await openStep(page, { birthdayRequired: true, confirmationRequired: true }, 1300);
    await expectFormOpen(page);
    await expect(page.getByText(/^I confirm that the information in this self-certification/)).toBeVisible();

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
    await expectFormOpen(page);

    await chooseCountry(page, 0, 'Example country (TIN optional)');

    await expect(inputAfter(page, 'Tax identification number (TIN)')).toBeEnabled();
    await expect(inputAfter(page, 'Tax identification number (TIN)')).toHaveAttribute('placeholder', '9 digits');
    await expect(page.getByText('Format: 9 digits', { exact: true })).toBeVisible();
    await expect(page.getByText('I have not received a TIN from this country', { exact: true })).toBeVisible();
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

  test('staff review tab of an active entity with its criterion', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.activeEntity });
    await installComplianceApi(page, ACTIVE_ENTITY_RESULT, 'Organization', 'EntitySelfCertification');
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

    await expect(page.getByText('Kriterium', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('ActiveEntity', { exact: true })).toBeVisible();
    await expect(page.getByText('StartUp', { exact: true })).toBeVisible();
    await expectWholeStaffPanel(page);
    await expect(page).toHaveScreenshot('kyc-tax-residence-19-staff-active-entity.png', { fullPage: true });
  });

  test('staff review tab of an excluded person rejected with a reason', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.rejection });
    await installComplianceApi(page, EXCLUDED_PERSON_RESULT, 'Organization', 'EntitySelfCertification');
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

    await expect(page.getByText('Kriterium', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('CentralBank', { exact: true })).toBeVisible();
    // the rejection reasons of the tab are the options of the comment, which shows once the decision is Abgelehnt: each
    // shows its label and holds the code of the API (TaxResidenceRejectReason), which Save sends as the comment
    await decisionSelect(page).selectOption('Abgelehnt');
    await expect(page.getByText('Kommentar:', { exact: true })).toBeVisible();
    await rejectionReasonSelect(page).selectOption({ label: 'Klassifikation der Organisation nicht plausibel' });
    await expect(rejectionReasonSelect(page)).toHaveValue('EntityClassificationNotPlausible');
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeEnabled();
    await expectWholeStaffPanel(page);
    await expect(page).toHaveScreenshot('kyc-tax-residence-20-staff-rejection.png', { fullPage: true });
  });

  test('staff review tab with a save the API refuses', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.saveError });
    await installComplianceApi(page, INDIVIDUAL_RESULT, 'Personal', 'TaxResidenceCountryMismatch', {
      saveError: SAVE_REFUSED,
      clerkName: LONG_CLERK_NAME,
    });
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

    await expect(page.getByText('Selbstauskunft', { exact: true })).toBeVisible({ timeout: 20000 });
    await decisionSelect(page).selectOption('Akzeptiert');
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();

    // the screen shows the API's message above the account and keeps the panel as it was
    await expect(page.getByText(SAVE_REFUSED.message, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeEnabled();
    await expectWholeStaffPanel(page, LONG_CLERK_NAME);
    await expect(page).toHaveScreenshot('kyc-tax-residence-21-staff-save-error.png', { fullPage: true });
  });

  // what the tab shows after an accepted save: the API answers the step as Completed with its comment and its stored
  // self-certification unchanged (an accepted save sends no comment, and the API never writes a result into a
  // TaxResidence step, so the check items show empty); the panel offers no decision outside ManualReview
  test('staff review tab of a decided step', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.decided });
    await installComplianceApi(page, INDIVIDUAL_RESULT, 'Personal', 'TaxResidenceCountryMismatch', {
      status: 'Completed',
    });
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

    await expect(page.getByText('Selbstauskunft', { exact: true })).toBeVisible({ timeout: 20000 });
    const decidedHint = page.getByText('Steps im Status Manual Review können akzeptiert oder abgelehnt werden.', {
      exact: true,
    });
    await expect(decidedHint).toBeVisible();
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toHaveCount(0);
    await expect(decidedHint).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-22-staff-decided.png', { fullPage: true });
  });

  // a second controlling person: both persons offer Remove (the rows of a second tax residence with their Remove are in
  // kyc-tax-residence-02-tin-format)
  test('passive entity with a second controlling person', async ({ page }) => {
    await openStep(page, { accountType: 'Organization' }, 2550);
    await expectFormOpen(page);

    await chooseCountry(page, 0, 'Switzerland');
    await buttonAfter(page, 'Classification of the organisation').click();
    await page.getByRole('button', { name: /^Passive entity/ }).click();
    await expect(page.getByText('Controlling person 1', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Add another controlling person' }).click();

    await expect(page.getByText('Controlling person 2', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Next' })).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-23-second-controlling-person.png', { fullPage: true });
  });

  test('quote hint on the buy info page', async ({ page }) => {
    await installTradeApi(page, 'buy');
    await page.goto(
      `/buy/info?asset-in=CHF&asset-out=ETH&amount-in=200&blockchain=Ethereum&session=${encodeURIComponent(tradeJwt())}&lang=en`,
    );

    await expect(page.getByText(QUOTE_HINT)).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Declare tax residence' })).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-24-quote-buy-info.png', { fullPage: true });
  });

  // The three order forms of the Safe (OrderInterface with its PaymentInfo): each its own form above the same hint. The
  // Safe scrolls inside its own container, so a full-page screenshot ends at the viewport: 1600 px hold the portfolio,
  // the form with the hint and the activity list with its one order (an empty list renders nothing, not even its
  // heading: transaction-history.tsx), and the case checks that the list is in view.
  for (const [index, mode] of [
    [25, 'deposit'],
    [26, 'withdraw'],
    [27, 'swap'],
  ] as const) {
    test(`quote hint in the Safe on ${mode}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 1600 });
      const bankAccountsLoaded = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/v1/bankAccount',
      );
      await installSafeApi(page);
      await page.goto(`/safe?session=${encodeURIComponent(safeJwt())}&lang=en`);

      await expect(page.getByText('Assets', { exact: true })).toBeVisible({ timeout: 20000 });
      await expect(page.getByRole('heading', { name: 'Recent Activity' })).toBeVisible();
      // the withdrawal takes the default bank account when its form opens
      await bankAccountsLoaded;
      await page.getByRole('button', { name: SAFE_MODES[mode], exact: true }).click();

      if (mode === 'deposit') {
        await expect(page.getByText('Standard bank transaction')).toBeVisible();
      } else {
        // the source asset is chosen by itself (ZCHF, the only one with a balance): its balance "500 ZCHF" and MAX show
        // (the swap's target shows none: the swap asks no wallet balances)
        await expect(page.getByRole('button', { name: 'MAX', exact: true })).toBeVisible();
      }
      if (mode === 'swap') {
        await page.getByText('Select...', { exact: true }).click();
        await page.getByRole('button', { name: /^dEURO/ }).click();
      }
      await page
        .getByPlaceholder('0.00')
        .first()
        .fill(mode === 'deposit' ? '100' : '50');

      await expect(page.getByText(QUOTE_HINT)).toBeVisible({ timeout: 20000 });
      await expect(page.getByRole('button', { name: 'Declare tax residence' })).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole('heading', { name: 'Recent Activity' })).toBeInViewport({ ratio: 1 });
      // the lowest content: the order of the activity list (the withdrawal's balance above reads "500 ZCHF" as well)
      await expect(
        page
          .getByRole('heading', { name: 'Recent Activity' })
          .locator('xpath=..')
          .getByText('500 ZCHF', { exact: true }),
      ).toBeInViewport({ ratio: 1 });
      await expect(page).toHaveScreenshot(`kyc-tax-residence-${index}-quote-safe-${mode}.png`, { fullPage: true });
    });
  }

  // outside the wallet design (an integration with headless=true) the button keeps the app's default colour
  test('quote hint on buy outside the wallet design', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await installTradeApi(page, 'buy');
    await page.goto(
      `/buy?asset-in=CHF&asset-out=ETH&amount-in=200&blockchain=Ethereum&headless=true&session=${encodeURIComponent(tradeJwt())}&lang=en`,
    );

    await expect(page.getByText('You spend', { exact: true }).first()).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(QUOTE_HINT)).toBeVisible({ timeout: 20000 });
    await expect(page.locator('[data-dfx-wallet="standalone"]')).toHaveCount(0);
    await page.getByText(QUOTE_HINT).scrollIntoViewIfNeeded();
    await expect(page.getByRole('button', { name: 'Declare tax residence' })).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-28-quote-buy-headless.png', { fullPage: true });
  });

  // The open lists of the form. A list is at most 15rem high and scrolls inside itself (openList): the three
  // classifications with their explanations fit whole; the six criteria of an active entity, the six criteria of an
  // excluded person and the thirteen roles of a controlling person do not. The criteria of an active entity show
  // scrolled to their end, since case 06 shows that list as it opens; the other two lists show as they open, with their
  // first items. Each viewport holds the whole open list, and the case checks it.
  test('classifications of an organisation', async ({ page }) => {
    await openStep(page, { accountType: 'Organization' }, 1100);
    await expectFormOpen(page);

    await chooseCountry(page, 0, 'Switzerland');
    await buttonAfter(page, 'Classification of the organisation').click();

    await expect(page.getByRole('button', { name: /^Active entity/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Passive entity/ })).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-29-classifications.png', { fullPage: true });
  });

  test('all criteria of an active entity', async ({ page }) => {
    await openStep(page, { accountType: 'Organization' }, 1300);
    await expectFormOpen(page);

    await chooseCountry(page, 0, 'Switzerland');
    await buttonAfter(page, 'Classification of the organisation').click();
    await page.getByRole('button', { name: /^Active entity/ }).click();
    await buttonAfter(page, 'Criterion the organisation meets').click();

    await expect(page.getByRole('button', { name: /^Start-up in its first 24 months/ })).toBeVisible();
    const lastCriterion = page.getByRole('button', { name: /^Non-profit organisation exempt from income tax/ });
    await openList(lastCriterion).evaluate((list) => {
      list.scrollTop = list.scrollHeight;
    });
    await expect(lastCriterion).toBeInViewport({ ratio: 1 });
    await expect(openList(lastCriterion)).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-30-active-entity-all-criteria.png', { fullPage: true });
  });

  test('criteria of an excluded person', async ({ page }) => {
    await openStep(page, { accountType: 'Organization' }, 1300);
    await expectFormOpen(page);

    await chooseCountry(page, 0, 'Switzerland');
    await buttonAfter(page, 'Classification of the organisation').click();
    await page.getByRole('button', { name: /^Excluded person/ }).click();
    await buttonAfter(page, 'Criterion the organisation meets').click();

    const firstCriterion = page.getByRole('button', { name: /^Its shares are regularly traded/ });
    await expect(firstCriterion).toBeInViewport({ ratio: 1 });
    await expect(openList(firstCriterion)).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-31-excluded-person-criteria.png', { fullPage: true });
  });

  test('roles of a controlling person', async ({ page }) => {
    await openStep(page, { accountType: 'Organization' }, 1900);
    await expectFormOpen(page);

    await chooseCountry(page, 0, 'Switzerland');
    await buttonAfter(page, 'Classification of the organisation').click();
    await page.getByRole('button', { name: /^Passive entity/ }).click();
    await expect(page.getByText('Controlling person 1', { exact: true })).toBeVisible();
    await buttonAfter(page, 'Role').click();

    const firstRole = page.getByText('Controls the legal person by ownership', { exact: true });
    await expect(firstRole).toBeInViewport({ ratio: 1 });
    await expect(openList(firstRole)).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-32-controlling-person-roles.png', { fullPage: true });
  });

  // the tenth tax residence: the form offers no further row (MaxTaxResidences)
  test('ten tax residences', async ({ page }) => {
    await openStep(page, { countries: [COUNTRY_CH, ...NO_TIN_COUNTRIES] }, 2100);
    await expectFormOpen(page);

    await chooseCountry(page, 0, 'Switzerland');
    for (const [i, country] of NO_TIN_COUNTRIES.slice(0, 9).entries()) {
      await page.getByRole('button', { name: 'Add another country of tax residence' }).click();
      await chooseCountry(page, i + 1, country.name);
    }

    await expect(page.getByText('Tax residence 10', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add another country of tax residence' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(10);
    await expect(page.getByRole('button', { name: 'Next' })).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-33-ten-tax-residences.png', { fullPage: true });
  });

  // the KYC overview with the step in its list, where the way back of the step leads: the steps are the expansion of
  // the row "KYC level" (kyc-status.tsx), closed until its level is clicked
  test('KYC overview with the step', async ({ page }) => {
    await installSyntheticApi(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/kyc?code=${KYC_CODE}&lang=en`);

    await expect(page.getByText('Level 20', { exact: true })).toBeVisible({ timeout: 20000 });
    await page.getByText('Level 20', { exact: true }).click();
    await expect(page.getByText('Tax residence', { exact: true })).toBeVisible();
    await expect(page.getByText('In progress', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-34-kyc-overview.png', { fullPage: true });
  });

  // The editor of the panel without a verified name (src/components/compliance/staff-identity.tsx): the hint above the
  // editor's "—", and Save stays disabled although a decision is chosen, so such a save never reaches the API.
  for (const [index, name, options, hint] of [
    [
      35,
      'without a verified name',
      { clerkName: '' },
      'Staff identification requires a verified name on this account.',
    ],
    [
      36,
      'whose verified name cannot be loaded',
      { clerkError: LOAD_FAILURE },
      'Could not load your verified name: Internal server error',
    ],
  ] as const) {
    test(`staff review tab of a staff account ${name}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.saveError });
      await installComplianceApi(page, INDIVIDUAL_RESULT, 'Personal', 'TaxResidenceCountryMismatch', options);
      await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

      await expect(page.getByText('Selbstauskunft', { exact: true })).toBeVisible({ timeout: 20000 });
      await expect(page.getByText(hint, { exact: true })).toBeVisible();
      await decisionSelect(page).selectOption('Akzeptiert');
      await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeDisabled();
      await expectWholeStaffPanel(page, '—');
      await expect(page).toHaveScreenshot(
        `kyc-tax-residence-${index}-staff-${index === 35 ? 'no-verified-name' : 'verified-name-error'}.png`,
        { fullPage: true },
      );
    });
  }

  // The KYC log entry refused after the step update succeeded: the screen has read the step back before the log, which
  // the API answers as decided (Completed), and shows the error with the decided step and no second decision.
  test('staff review tab with a save that fails: log-error', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.saveError });
    await installComplianceApi(page, INDIVIDUAL_RESULT, 'Personal', 'TaxResidenceCountryMismatch', {
      logError: LOAD_FAILURE,
    });
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

    await expect(page.getByText('Selbstauskunft', { exact: true })).toBeVisible({ timeout: 20000 });
    await decisionSelect(page).selectOption('Akzeptiert');
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();

    await expect(
      page.getByText('The decision was saved, but the KYC log entry failed: Internal server error', { exact: true }),
    ).toBeVisible();
    const decidedHint = page.getByText('Steps im Status Manual Review können akzeptiert oder abgelehnt werden.', {
      exact: true,
    });
    await expect(decidedHint).toBeVisible();
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toHaveCount(0);
    await expect(decidedHint).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-37-staff-save-log-error.png', { fullPage: true });
  });

  // The step moved to another account by a merge while the clerk had it open: the API refuses the step update, nothing
  // is saved, and the screen shows the API's answer above the account like case 21 and keeps the decision.
  test('staff review tab with a save that fails: step-moved', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.saveError });
    await installComplianceApi(page, INDIVIDUAL_RESULT, 'Personal', 'TaxResidenceCountryMismatch', {
      saveError: SAVE_MOVED,
    });
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

    await expect(page.getByText('Selbstauskunft', { exact: true })).toBeVisible({ timeout: 20000 });
    await decisionSelect(page).selectOption('Akzeptiert');
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();

    await expect(page.getByText(SAVE_MOVED.message, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeEnabled();
    await expectWholeStaffPanel(page);
    await expect(page).toHaveScreenshot('kyc-tax-residence-38-staff-save-step-moved.png', { fullPage: true });
  });

  // twenty controlling persons (MaxControllingPersons): the form offers no further person. A full-page screenshot of
  // this screen ends at the viewport, so the case scrolls to Next, as case 16 does, and shows person 20 above it.
  test('twenty controlling persons', async ({ page }) => {
    await openStep(page, { accountType: 'Organization' }, 1200);
    await expectFormOpen(page);

    await chooseCountry(page, 0, 'Switzerland');
    await buttonAfter(page, 'Classification of the organisation').click();
    await page.getByRole('button', { name: /^Passive entity/ }).click();
    await expect(page.getByText('Controlling person 1', { exact: true })).toBeVisible();
    for (let person = 2; person <= 20; person++) {
      await page.getByRole('button', { name: 'Add another controlling person' }).click();
      await expect(page.getByText(`Controlling person ${person}`, { exact: true })).toBeVisible();
    }

    await expect(page.getByRole('button', { name: 'Add another controlling person' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(20);
    await page.getByRole('button', { name: 'Next' }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('button', { name: 'Next' })).toBeInViewport({ ratio: 1 });
    await expect(page.getByText('Controlling person 20', { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-39-twenty-controlling-persons.png', { fullPage: true });
  });

  // The API refuses a fail of the step without one of its reason codes (400, DFXswiss/backend
  // KycAdminService.updateTaxResidenceStep): with the decision Abgelehnt and no reason chosen, Save stays disabled.
  test('staff review tab with a rejection without a reason', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.rejection });
    await installComplianceApi(page, INDIVIDUAL_RESULT, 'Personal', 'TaxResidenceCountryMismatch');
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

    await expect(page.getByText('Selbstauskunft', { exact: true })).toBeVisible({ timeout: 20000 });
    await decisionSelect(page).selectOption('Abgelehnt');
    await expect(page.getByText('Kommentar:', { exact: true })).toBeVisible();
    await expect(rejectionReasonSelect(page)).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeDisabled();
    await expectWholeStaffPanel(page);
    await expect(page).toHaveScreenshot('kyc-tax-residence-40-staff-rejection-without-reason.png', { fullPage: true });
  });

  // What the tab shows after a rejection: the API answers the step as Failed, its stored comment the code of the review
  // job with the reason code of the fail added (KycStep.addComment); the tab shows the review job's code under "Gründe
  // der manuellen Prüfung" and the reason code as its label under "Ablehnungsgründe", and offers no decision outside
  // ManualReview.
  test('staff review tab of a failed step', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.decided });
    await installComplianceApi(page, INDIVIDUAL_RESULT, 'Personal', 'TaxResidenceCountryMismatch;TinNotPlausible', {
      status: 'Failed',
    });
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

    await expect(page.getByText('Selbstauskunft', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(
      page.getByRole('row', { name: 'Gründe der manuellen Prüfung TaxResidenceCountryMismatch' }),
    ).toBeVisible();
    await expect(page.getByRole('row', { name: 'Ablehnungsgründe TIN nicht plausibel' })).toBeVisible();
    const decidedHint = page.getByText('Steps im Status Manual Review können akzeptiert oder abgelehnt werden.', {
      exact: true,
    });
    await expect(decidedHint).toBeVisible();
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toHaveCount(0);
    await expect(decidedHint).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-41-staff-failed.png', { fullPage: true });
  });

  // The account type was changed after the self-certification: the declaration was made as an organization and the
  // account is personal now. The API evaluates the declaration by the type it was made for, so the tab asks the checks
  // of an organization, and names both types: "Kontotyp bei Abgabe" and, in red, "Aktueller Kontotyp" in the
  // Selbstauskunft, and both as info rows above the checks.
  test('staff review tab of an account whose type changed after the self-certification', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.activeEntity });
    await installComplianceApi(page, ACTIVE_ENTITY_RESULT, 'Personal', 'TaxResidenceAccountTypeMismatch');
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

    await expect(page.getByText('Selbstauskunft', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('row', { name: 'Kontotyp bei Abgabe Organization', exact: true })).toBeVisible();
    await expect(
      page.getByRole('row', {
        name: 'Aktueller Kontotyp Personal (weicht vom Kontotyp bei Abgabe ab; die Checks folgen dem Kontotyp bei Abgabe)',
        exact: true,
      }),
    ).toBeVisible();
    // the checks of an organization, although the account is personal now
    await expect(
      page.getByRole('combobox', { name: 'Die Klassifikation (und das Kriterium) der Organisation ist plausibel' }),
    ).toBeVisible();
    await expect(
      page.getByRole('combobox', { name: 'Das angegebene Geburtsdatum stimmt mit dem verifizierten überein' }),
    ).toHaveCount(0);
    await expectWholeStaffPanel(page);
    await expect(page).toHaveScreenshot('kyc-tax-residence-42-staff-account-type-changed.png', { fullPage: true });
  });

  // An item of the Pending Reviews overview opens the tab on its own step (the query parameter `step`), as an account
  // can have several self-certifications in review. A link that names a step the account does not have says so: the
  // tab shows no other attempt in its place, and nothing can be decided.
  test('staff review tab opened on a step the account does not have', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.stepNotOnAccount });
    await installComplianceApi(page, INDIVIDUAL_RESULT, 'Personal', 'TaxResidenceCountryMismatch');
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence&step=900099`);

    const hint = page
      .getByRole('alert')
      .filter({ hasText: 'Der Step 900099 ist kein TaxResidence-Step dieses Kontos.' });
    await expect(hint).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Selbstauskunft', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toHaveCount(0);
    await expect(hint).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-43-staff-step-not-on-account.png', { fullPage: true });
  });

  // The answers the API knows already (`prefill` of the form info of an organization): the classification with its hint,
  // the criterion left open, and the persons with their hint and only the missing fields empty.
  test('active entity known from the onboarding', async ({ page }) => {
    await openStep(page, { accountType: 'Organization', prefill: ONBOARDING_ACTIVE }, 1200);

    await expect(page.getByText(ONBOARDING_HINT)).toBeVisible({ timeout: 20000 });
    await expect(buttonAfter(page, 'Classification of the organisation')).toContainText('Active entity');
    await expect(buttonAfter(page, 'Criterion the organisation meets')).toContainText('Select...');
    await expect(page.getByRole('button', { name: 'Next' })).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-44-prefill-active-entity.png', { fullPage: true });
  });

  test('passive entity with a person known from the onboarding', async ({ page }) => {
    await openStep(page, { accountType: 'Organization', prefill: ONBOARDING_PASSIVE }, 2100);

    await expect(page.getByText(ONBOARDING_HINT)).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(PERSONS_HINT)).toBeVisible();
    await expect(inputAfter(page, 'Last name')).toHaveValue('Muster');
    await expect(inputAfter(page, 'Country')).toHaveValue('Austria');
    await expect(page.getByRole('button', { name: 'Next' })).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-45-prefill-passive-entity.png', { fullPage: true });
  });

  test('active entity known from the last self-certification', async ({ page }) => {
    await openStep(page, { accountType: 'Organization', prefill: RENEWAL }, 1200);

    await expect(page.getByText(/^Selected based on the last tax self-certification/)).toBeVisible({ timeout: 20000 });
    await expect(inputAfter(page, 'Tax identification number (TIN)')).toHaveValue('123456789');
    await expect(buttonAfter(page, 'Criterion the organisation meets')).toContainText('Start-up');
    await expect(page.getByRole('button', { name: 'Next' })).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-46-prefill-renewal.png', { fullPage: true });
  });

  // The onboarding answer on the operational activity beside the submitted classification: in red when it suggests
  // another one, plain when it suggests the same.
  for (const [index, name, isOperational, comment] of [
    [47, 'differs', false, 'EntitySelfCertification;TaxEntityOnboardingMismatch'],
    [48, 'agrees', true, 'EntitySelfCertification'],
  ] as const) {
    test(`staff review tab with an onboarding answer that ${name}`, async ({ page }) => {
      const entityType = isOperational ? 'ActiveEntity' : 'PassiveEntity';
      const onboardingClassification = { isOperational, entityType, kycStepId: 900002 };
      await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.rejection });
      await installComplianceApi(page, { ...ACTIVE_ENTITY_RESULT, onboardingClassification }, 'Organization', comment);
      await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

      await expect(page.getByText('Angabe im Onboarding', { exact: true })).toBeVisible({ timeout: 20000 });
      await expect(page.getByText(/\(weicht von der Klassifikation der Selbstauskunft ab\)$/)).toHaveCount(
        isOperational ? 0 : 1,
      );
      await expectWholeStaffPanel(page);
      await expect(page).toHaveScreenshot(`kyc-tax-residence-${index}-staff-onboarding-${name}.png`, {
        fullPage: true,
      });
    });
  }

  // The declaration "no tax residence", which the form offers only where the API says that it takes it: the tick alone
  // stands in the place of the countries and TINs, for the account and for a controlling person.
  test('individual without a tax residence', async ({ page }) => {
    await openStep(page, { noTaxResidenceAllowed: true });

    await expect(fieldLabel(page, 'Country of tax residence')).toBeVisible({ timeout: 20000 });
    await page.getByText('I have no tax residence', { exact: true }).click();

    await expect(fieldLabel(page, 'Country of tax residence')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled();
    await expect(page).toHaveScreenshot('kyc-tax-residence-49-no-tax-residence.png', { fullPage: true });
  });

  test('passive entity whose controlling person has no tax residence', async ({ page }) => {
    await openStep(page, { accountType: 'Organization', noTaxResidenceAllowed: true }, 1800);

    await expect(page.getByText('The organisation has no tax residence', { exact: true })).toBeVisible({
      timeout: 20000,
    });
    await chooseCountry(page, 0, 'Switzerland');
    await buttonAfter(page, 'Classification of the organisation').click();
    await page.getByRole('button', { name: /^Passive entity/ }).click();
    await page.getByText('This person has no tax residence', { exact: true }).click();

    await expect(fieldLabel(page, 'Country of tax residence')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Next' })).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-50-person-no-tax-residence.png', { fullPage: true });
  });

  // The FAQ below the form, which shows only where the country list names the states that receive data: closed as the
  // form opens, and with every answer open. Synthetic settings of real countries; Germany takes part without receiving.
  test('FAQ below the form, closed', async ({ page }) => {
    await openStep(page, { countries: CARF_COUNTRIES, noTaxResidenceAllowed: true }, 1300);

    await expect(page.getByText('FAQ', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText(/^The automatic transmission of transaction data concerns only/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: FAQ_QUESTIONS[5] })).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-51-faq-closed.png', { fullPage: true });
  });

  test('FAQ below the form with every answer open', async ({ page }) => {
    await openStep(page, { countries: CARF_COUNTRIES, noTaxResidenceAllowed: true }, 2500);

    await expect(page.getByText('FAQ', { exact: true })).toBeVisible({ timeout: 20000 });
    for (const question of FAQ_QUESTIONS) await page.getByRole('button', { name: question }).click();

    await expect(page.getByText(/^The automatic transmission of transaction data concerns only/)).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveText(['Austria', 'Liechtenstein', 'Norway']);
    await expect(page.getByText(/^If something changes, for example/)).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('kyc-tax-residence-52-faq-open.png', { fullPage: true });
  });

  test('staff review tab of a declaration without a tax residence', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.entity });
    await installComplianceApi(
      page,
      NO_TAX_RESIDENCE_RESULT,
      'Organization',
      'EntitySelfCertification;NoTaxResidenceDeclared',
    );
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

    await expect(page.getByText('kein steuerlicher Wohnsitz (erklärt)')).toHaveCount(2, { timeout: 20000 });
    await expectWholeStaffPanel(page);
    await expect(page).toHaveScreenshot('kyc-tax-residence-53-staff-no-tax-residence.png', { fullPage: true });
  });

  // a declaration of an API that asks no confirmation: the tab names the time of the submission and says that no
  // confirmation was asked
  test('staff review tab of a declaration without a confirmation', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: STAFF_HEIGHT.individual });
    await installComplianceApi(page, UNCONFIRMED_RESULT, 'Personal', 'TaxResidenceCountryMismatch');
    await page.goto(`/compliance/user/${USER_DATA_ID}/kyc?session=${staffJwt()}&tab=taxResidence`);

    await expect(page.getByRole('row', { name: /^Eingereicht am 14\.12\.2026, \d{2}:\d{2}:\d{2}$/ })).toBeVisible({
      timeout: 20000,
    });
    await expect(page.getByRole('row', { name: 'Bestätigt nicht abgefragt', exact: true })).toBeVisible();
    await expectWholeStaffPanel(page);
    await expect(page).toHaveScreenshot('kyc-tax-residence-54-staff-unconfirmed.png', { fullPage: true });
  });

  // the form selects the country of the residence address, so it waits for the country list
  test('country list that cannot be loaded', async ({ page }) => {
    await openStep(page, {
      residenceCountry: { id: COUNTRY_CH.id, symbol: COUNTRY_CH.symbol },
      countriesFail: true,
    });

    await expect(page.getByText('The countries could not be loaded.', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('kyc-tax-residence-55-countries-error.png', { fullPage: true });
  });
});

// --- FAQ --- //

const FAQ_QUESTIONS = [
  'Why does DFX ask for my tax residence?',
  'What is a tax residence?',
  'What is a TIN and where do I find it?',
  'What happens with my data?',
  'Which states receive transaction data?',
  'What do I have to observe when I give this information?',
];

const receives = { carfEnable: true, carfReciprocal: true };
const CARF_COUNTRIES = [
  { ...COUNTRY_DE, carfEnable: true, carfReciprocal: false },
  { ...COUNTRY_CH, carfEnable: null, carfReciprocal: null },
  { ...COUNTRY_AT, ...receives },
  { ...COUNTRY, ...receives, id: 5, symbol: 'NO', name: 'Norway', foreignName: 'Norge' },
  { ...COUNTRY, ...receives, id: 6, symbol: 'LI', name: 'Liechtenstein', foreignName: 'Liechtenstein' },
];

// --- KNOWN ANSWERS --- //

const ONBOARDING_HINT = /^Selected based on the answer in the onboarding/;
const PERSONS_HINT = /^Persons known from earlier answers are already entered/;

// the known answers as the API hands them out with the form info; a synthetic person and TIN
const ONBOARDING_PERSON = {
  origin: 'BeneficialOwner',
  firstName: 'Erika',
  lastName: 'Muster',
  address: { street: 'Hauptstrasse', houseNumber: '5', zip: '1010', city: 'Wien', country: { id: 3, symbol: 'AT' } },
  roles: ['Ownership'],
};
const ONBOARDING_ACTIVE = {
  source: 'Onboarding',
  entityType: 'ActiveEntity',
  controllingPersons: [ONBOARDING_PERSON],
};
const ONBOARDING_PASSIVE = { ...ONBOARDING_ACTIVE, entityType: 'PassiveEntity' };
const RENEWAL = {
  source: 'SelfCertification',
  entityType: 'ActiveEntity',
  entityCriterion: 'StartUp',
  taxResidences: [{ country: { id: 4, symbol: 'XO' }, tin: '123456789' }],
};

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
    // the customer's personal IBANs, which buy and /buy/info read before the first quote: none
    '/v1/buy/personalIban': [],
    '/v2/user': {
      id: 1,
      accountId: 1,
      activeAddress: TRADE_USER_ADDRESS,
      addresses: [TRADE_USER_ADDRESS],
      mail: 'tax-residence@example.com',
      currency: CHF,
      language: { id: 2, name: 'English', symbol: 'EN' },
      kyc: { level: 50, status: 'Completed', dataComplete: true },
      // the API's answer at level 50: the limit request is available, the link to a verified account is not
      capabilities: { requestLimitIncrease: { available: true }, canLinkVerifiedAccount: false },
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

// --- SAFE --- //

const SAFE_MODES = { deposit: 'Deposit', withdraw: 'Withdraw', swap: 'Swap' } as const;
const SAFE_ADDRESS = '0x4444444444444444444444444444444444444444';
// the Safe's address of the customer; signed in with it, the Safe needs no switch of the address
const SAFE_USER_ADDRESS = {
  address: SAFE_ADDRESS,
  wallet: 'DFX',
  explorerUrl: 'https://example.invalid',
  blockchains: ['Ethereum', 'Citrea'],
  isCustody: true,
};
// The tokens of the Safe as the API lists them, each with its chainId (the token's contract, here synthetic): the
// order form takes an item as an asset only when it has one (isAsset, src/util/utils.ts), and only an asset shows its
// balance and MAX (asset-input.tsx).
const ZCHF = {
  ...USDC,
  id: 601,
  name: 'ZCHF',
  uniqueName: 'Ethereum/ZCHF',
  description: 'Frankencoin',
  dexName: 'ZCHF',
  chainId: '0x0000000000000000000000000000000000000601',
  decimals: 18,
  sortOrder: 6,
};
const DEURO = {
  ...USDC,
  id: 602,
  name: 'dEURO',
  uniqueName: 'Ethereum/dEURO',
  description: 'Decentralized Euro',
  dexName: 'dEURO',
  chainId: '0x0000000000000000000000000000000000000602',
  decimals: 18,
  sortOrder: 7,
};
const SAFE_VALUE = { chf: 500, eur: 535.5, usd: 562.4 };

function safeJwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    address: SAFE_ADDRESS,
    role: 'User',
    blockchains: ['Ethereum', 'Citrea'],
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

// An order of the Safe as the API answers it (DFXswiss/backend, CustodyOrderResponseDtoMapper): the quote of the order
// is refused with TaxResidenceRequired.
function custodyOrder(body: Record<string, unknown>): Record<string, unknown> {
  const amount = Number(body.sourceAmount ?? 0);
  const fees = { rate: 0.0099, fixed: 0, min: 0, dfx: 0, network: 0, total: 0 };
  return {
    type: body.type,
    orderId: 7301,
    status: 'Created',
    paymentInfo: {
      id: 7301,
      uid: 'handbook-safe-order',
      timestamp: '2026-12-02T10:00:00.000Z',
      minVolume: 1,
      maxVolume: 100000,
      amount,
      sourceAsset: body.sourceAsset,
      targetAsset: body.targetAsset,
      fees,
      feesTarget: fees,
      minVolumeTarget: 1,
      maxVolumeTarget: 100000,
      exchangeRate: 1,
      rate: 1,
      priceSteps: [],
      estimatedAmount: amount,
      isValid: false,
      error: 'TaxResidenceRequired',
    },
  };
}

// A customer of KYC level 50 with the legacy Safe (write access) holding ZCHF; every order is refused with
// TaxResidenceRequired.
async function installSafeApi(page: Page): Promise<void> {
  const getResponses: Record<string, unknown> = {
    '/v1/language': [
      { id: 1, name: 'Deutsch', symbol: 'DE', foreignName: 'Deutsch', enable: true },
      { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
    ],
    '/v1/fiat': [CHF, EUR],
    '/v1/asset': [ETH, USDC, ZCHF, DEURO],
    '/v1/bankAccount': [
      {
        id: 501,
        iban: 'CH3500000123456789012',
        preferredCurrency: CHF,
        label: 'Synthetic payout',
        default: true,
        active: true,
      },
    ],
    '/v1/country': [COUNTRY_CH],
    '/v1/setting/infoBanner': null,
    '/v1/custody/account': [{ id: null, title: 'My Safe', isLegacy: true, accessLevel: 'Write' }],
    // the legacy Safe has no id: the page reads it as the account `legacy`, and orders on /v1/custody/order
    '/v1/custody/account/legacy/balance': {
      totalValue: SAFE_VALUE,
      balances: [{ asset: { name: 'ZCHF', description: 'Frankencoin' }, balance: 500, value: SAFE_VALUE }],
    },
    '/v1/custody/account/legacy/history': { totalValue: [] },
    // the order history of the activity list (CustodyOrderHistory): the received 500 ZCHF of the balance
    '/v1/custody/account/legacy/order': [
      {
        type: 'Receive',
        status: 'Completed',
        created: '2026-12-01T09:00:00.000Z',
        completedAt: '2026-12-01T09:05:00.000Z',
        inputAmount: 500,
        inputAsset: 'ZCHF',
      },
    ],
    '/v2/user': {
      id: 1,
      accountId: 1,
      activeAddress: SAFE_USER_ADDRESS,
      addresses: [SAFE_USER_ADDRESS],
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
    if (method === 'POST' && path === '/v1/custody/order') {
      return fulfillJson(route, custodyOrder((request.postDataJSON() ?? {}) as Record<string, unknown>), 201);
    }
    if (method === 'POST' && path === '/v1/log/clientError') return fulfillJson(route, {}, 201);

    await fulfillJson(route, { error: `Unexpected ${method} ${path}` }, 501);
  });
}

// --- STAFF REVIEW --- //

const USER_DATA_ID = 322190;

// The role of the staff session. The staff pages open and offer their actions only for what the API answers this role:
// the capabilities of GET /v2/user and the permissions of GET support/:id (helpers/staff-capabilities.ts).
const STAFF_ROLE = 'Compliance';
// The app counts a user only for the account of its session (src/contexts/session-user.context.tsx).
const STAFF_ACCOUNT = 1;

// the user of the staff session as the API answers GET /v2/user, in the language of the case
function staffUser(language: { id: number; name: string; symbol: string }): object {
  return withStaffCapabilities(
    {
      id: 1,
      accountId: STAFF_ACCOUNT,
      activeAddress: { address: '0x0000000000000000000000000000000000000001' },
      addresses: [],
      kyc: { level: 50, status: 'Completed' },
      language,
    },
    STAFF_ROLE,
  );
}

function staffJwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: STAFF_ACCOUNT,
    user: 1,
    role: STAFF_ROLE,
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

// the same declaration to an API that asks no confirmation: it stores the time of the submission alone
const UNCONFIRMED_RESULT = {
  ...INDIVIDUAL_RESULT,
  confirmed: undefined,
  confirmedAt: undefined,
  submittedAt: '2026-12-14T09:30:00.000Z',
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

// the declaration "no tax residence" of an organization and of its controlling person
const NO_TAX_RESIDENCE_RESULT = {
  ...PASSIVE_ENTITY_RESULT,
  taxResidences: [],
  noTaxResidence: true,
  controllingPersons: [{ ...PASSIVE_ENTITY_RESULT.controllingPersons[0], taxResidences: [], noTaxResidence: true }],
};

// an active entity (a start-up) and an excluded person (a central bank), each with the criterion it declared
const ACTIVE_ENTITY_RESULT = {
  accountType: 'Organization',
  residenceCountry: { id: 1, symbol: 'CH' },
  taxResidences: [{ country: { id: 1, symbol: 'CH' } }],
  entityType: 'ActiveEntity',
  entityCriterion: 'StartUp',
  confirmed: true,
  confirmedAt: '2026-12-14T09:30:00.000Z',
};

const EXCLUDED_PERSON_RESULT = {
  ...ACTIVE_ENTITY_RESULT,
  entityType: 'ExcludedPerson',
  entityCriterion: 'CentralBank',
};

// A clerk whose verified name is longer than every clerk column takes (245 characters): the app shows the name and
// offers Save, and the API refuses the staff action before it writes anything (DFXswiss/backend,
// StaffActorService.requireVerifiedName), with this answer.
const LONG_CLERK_NAME = `Test Operator ${'Example '.repeat(30)}`.trim();
const SAVE_REFUSED = {
  statusCode: 400,
  message: 'Staff identification requires a verified name of at most 245 characters on this account.',
  error: 'Bad Request',
};

// the API's refusal of a staff action on a step that a merge moved to another account after the clerk opened it
// (DFXswiss/backend, KycTaxResidenceService), as it sends it
const SAVE_MOVED = {
  statusCode: 400,
  message: 'The TaxResidence step moved to another account, reload it',
  error: 'Bad Request',
};

// The viewport of each staff case, from the content height of the tab (header table, tab bar, Selbstauskunft, the
// status, the checks, the decision, the editor and Save, plus about 100 px): an organization has two more header
// rows and a third row of tabs; a passive entity its controlling person; a rejection the comment; a refused save the
// error above the account; a decided step ends with the hint instead of the decision; a link to a step the account does
// not have ends with its message below the tab bar.
const STAFF_HEIGHT = {
  stepNotOnAccount: 1100,
  individual: 1850,
  entity: 2050,
  activeEntity: 1850,
  rejection: 1950,
  saveError: 1950,
  decided: 1650,
};

// the decision of the panel and the comment with the rejection reasons (compliance-review-panel.tsx)
function decisionSelect(page: Page): Locator {
  return page.locator('select').filter({ has: page.locator('option[value="Akzeptiert"]') });
}

function rejectionReasonSelect(page: Page): Locator {
  return page.locator('select').filter({ has: page.locator('option', { hasText: 'TIN nicht plausibel' }) });
}

// the panel ends with Save: the case fails instead of photographing a panel cut at the edge of the viewport
async function expectWholeStaffPanel(page: Page, clerkName = 'Test Operator'): Promise<void> {
  await expect(page.getByText('Die Selbstauskunft wird:', { exact: true })).toBeVisible();
  // the editor's verified name is loaded (not the "…" of its loading)
  await expect(page.getByText('Editor:', { exact: true }).locator('xpath=following-sibling::span[1]')).toHaveText(
    clerkName,
  );
  await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeInViewport({ ratio: 1 });
}

interface ComplianceOptions {
  // the status of the step (ManualReview: the panel offers the decision)
  status?: string;
  // the API's answer to a save (PUT kyc/admin/step/:id); without it the save is accepted
  saveError?: { statusCode: number; message: string; error?: string };
  // the verified name of the staff account (the editor of the panel)
  clerkName?: string;
  // the verified name of the staff account cannot be loaded: its clerk route and its account answer this error
  clerkError?: { statusCode: number; message: string };
  // the API's answer to the KYC log entry the screen writes after a successful save; without it the log is written
  logError?: { statusCode: number; message: string };
}

async function installComplianceApi(
  page: Page,
  result: object,
  accountType: string,
  comment: string,
  options: ComplianceOptions = {},
): Promise<void> {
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
        status: options.status ?? 'ManualReview',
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
    permissions: withAccountPermissions(
      {
        viewKycFiles: true,
        viewKycLogs: true,
        viewIpLogs: true,
        viewSupportIssues: true,
        canRequestLimit: true,
        canPerformTransactionActions: true,
        viewRecommendation: true,
      },
      STAFF_ROLE,
      { kycLevel: 30, accountType },
    ),
  };

  await page.route('**/v1/**', async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (method === 'GET' && path === `/v1/support/${USER_DATA_ID}`) return fulfillJson(route, fixture);
    if (method === 'GET' && path === '/v1/support/issue/clerk') {
      if (options.clerkError) return fulfillJson(route, options.clerkError, options.clerkError.statusCode);
      return fulfillJson(route, { clerk: options.clerkName ?? 'Test Operator' });
    }
    if (method === 'GET' && /^\/v1\/support\/\d+$/.test(path)) {
      if (options.clerkError) return fulfillJson(route, options.clerkError, options.clerkError.statusCode);
      return fulfillJson(route, { userData: { verifiedName: options.clerkName ?? 'Test Operator' } });
    }
    if (method === 'POST' && path === '/v1/kyc/admin/log') {
      return options.logError
        ? fulfillJson(route, options.logError, options.logError.statusCode)
        : fulfillJson(route, null, 201);
    }
    if (
      method === 'GET' &&
      ['/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)
    ) {
      return fulfillJson(route, []);
    }
    if (method === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
    if (method === 'PUT' && path === '/v1/kyc/admin/step/900001') {
      if (options.saveError) return fulfillJson(route, options.saveError, options.saveError.statusCode);
      // an accepted save: the next load answers the step as the API stores it, with the status and the comment added
      const body = (request.postDataJSON() ?? {}) as { status?: string; comment?: string };
      const [step] = fixture.kycSteps;
      if (body.status) step.status = body.status;
      if (body.comment) step.comment = [step.comment, body.comment].filter(Boolean).join(';');
      return fulfillJson(route, null);
    }
    if (method === 'POST' && path === '/v1/log/clientError') return fulfillJson(route, {});

    await fulfillJson(route, { error: `Unexpected ${method} ${path}` }, 501);
  });

  await page.route('**/v2/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (request.method() === 'GET' && path === '/v2/user') {
      return fulfillJson(route, staffUser({ id: 1, name: 'German', symbol: 'DE' }));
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
      return fulfillJson(route, staffUser({ id: 2, name: 'English', symbol: 'EN' }));
    }

    unexpectedRequests.push(`${request.method()} ${path}`);
    await fulfillJson(route, { error: `Unexpected ${request.method()} ${path}` }, 501);
  });

  return unexpectedRequests;
}
