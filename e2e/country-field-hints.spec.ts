import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';
import { withStaffCapabilities } from './helpers/staff-capabilities';
import { expect, Locator, Page, Route, test } from './visual/fixtures';

/**
 * Handbook baselines of the two hints of the country fields (#1932), on every form that has them:
 *
 * - the country hint "Please select a country from the list": a country field whose text names no country of the list
 *   once the field is left (src/hooks/country-field.hook.ts), and
 * - the submit hint "Please complete the marked fields.": a submit attempt that left invalid fields
 *   (src/components/submit-reason.tsx).
 *
 * The forms: the customer refund (/tx/:uid/:secret/refund), the KYC steps personal data (personal and organization
 * address), nationality, beneficial owner (the submit hints of the owner count and account-holder sub-steps, the
 * owner's address, and the managing director's address, which is the same form under another heading), manual ident
 * and address change, the recipient of a payment link (/routes, country hint only: the form has no submit hint), and
 * the staff forms manual bank transaction (/sepa/manual) and bank transaction return (/compliance/bank-tx/:id/return).
 * The chargeback dialog has its own spec (compliance-chargeback-dialog.spec.ts).
 *
 * The country list itself: the customer refund in German, French and Italian (`lang=`), with the list open, shows the
 * countries named and sorted in that language (src/util/country.util.ts); every other shot is English.
 *
 * Every API call is answered here with synthetic fixtures (fake ids, names and IBANs), the switches of the invitation
 * flow are off (e2e/helpers/invite-config.ts); a call without a fixture is answered with 501. This spec only brings each form into the state it photographs: what the country fields match and
 * what a submit sends is tested in the unit tests and in e2e-stack/ (docs/test-architecture.md).
 */

const COUNTRY_HINT = 'Please select a country from the list';
const SUBMIT_HINT = 'Please complete the marked fields.';
// A text that names no country of the list below.
const UNKNOWN_COUNTRY = 'Atlantis';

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
const COUNTRY_AT = { ...COUNTRY_CH, id: 3, symbol: 'AT', name: 'Austria', foreignName: 'Österreich' };
const COUNTRIES = [COUNTRY_CH, COUNTRY_DE, COUNTRY_AT];

const LANGUAGE_EN = { id: 1, name: 'English', symbol: 'EN', foreignName: 'English', enable: true };
const LANGUAGES = [
  LANGUAGE_EN,
  { id: 2, name: 'German', symbol: 'DE', foreignName: 'Deutsch', enable: true },
  { id: 3, name: 'French', symbol: 'FR', foreignName: 'Français', enable: true },
  { id: 4, name: 'Italian', symbol: 'IT', foreignName: 'Italiano', enable: true },
];

// The country list in each app language other than English: the labels in that language, sorted in it.
const LOCALIZED_COUNTRY_LISTS = [
  { lang: 'de', labels: ['Deutschland', 'Österreich', 'Schweiz'] },
  { lang: 'fr', labels: ['Allemagne', 'Autriche', 'Suisse'] },
  { lang: 'it', labels: ['Austria', 'Germania', 'Svizzera'] },
];

const KYC_CODE = 'SYNTHETIC_KYC_CODE';
const ACTION_SECRET = 'cd'.repeat(32);
const TX_UID = 'T-COUNTRY-HINT-REFUND';
const BANK_TX_ID = 9101;
const ADDRESS = '0x0000000000000000000000000000000000000001';

const FAILED_BUY = {
  id: 42,
  uid: TX_UID,
  date: '2026-01-15T00:00:00.000Z',
  type: 'Buy',
  state: 'Failed',
  inputAsset: 'EUR',
  inputAmount: 250,
  inputPaymentMethod: 'Bank',
  outputAsset: 'BTC',
  outputAmount: 0.004,
};

const REFUND = {
  refundTarget: undefined,
  inputAmount: 250,
  inputAsset: { id: 2, name: 'EUR' },
  refundAsset: { id: 2, name: 'EUR' },
  refundAmount: 245,
  fee: { dfx: 3, bank: 1, network: 1 },
  bankDetails: undefined,
};

const SELL_ROUTE = {
  id: 12,
  active: true,
  currency: { id: 1, name: 'CHF' },
  iban: 'CH9300762011623852957',
  deposit: { address: '0x0000000000000000000000000000000000000012', blockchains: ['Lightning'] },
  volume: 0,
  annualVolume: 0,
};

// a synthetic unsigned session (`alg: none`); Utils.isJwt rejects "="
// Payment links are created from a Lightning address only, so the session's address is one.
function sessionJwt(role: 'User' | 'Admin'): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    address: ADDRESS,
    role,
    blockchains: ['Lightning'],
    hardwareKey: 1, // a proven staff session: the hardware-key gate lets it through
    exp: 4102444800,
  })}.synthetic`;
}

// The role of the synthetic session a request carries in its Authorization header.
function sessionRole(authorization: string | undefined): string | undefined {
  const payload = authorization?.replace(/^Bearer /, '').split('.')[1];
  if (!payload) return undefined;
  return (JSON.parse(Buffer.from(payload, 'base64url').toString()) as { role?: string }).role;
}

function kycStep(name: string, origin: string, type?: string) {
  return {
    name,
    type,
    status: 'InProgress',
    sequenceNumber: 0,
    isCurrent: true,
    session: { url: `${origin}/v2/kyc/data/step/1`, type: 'API' },
  };
}

function kycInfo(stepName: string) {
  return {
    kycLevel: 10,
    tradingLimit: { limit: 1000, period: 'Year' },
    language: LANGUAGE_EN,
    kycClients: [],
    kycSteps: [{ name: stepName, status: 'InProgress', sequenceNumber: 0, isCurrent: true }],
  };
}

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installSyntheticApi(page: Page): Promise<string[]> {
  const unexpected: string[] = [];

  // The KYC forms prefill the country from the IP geolocation; it answers with no country of the list.
  await page.route('https://geolocation-db.com/**', (route) =>
    fulfillJson(route, { IPv4: '192.0.2.1', country_code: 'XX', country_name: 'Not found' }),
  );

  await page.route(/\/v[12]\//, async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'GET') {
      if (path === '/v1/language') return fulfillJson(route, LANGUAGES);
      if (path === '/v1/country') return fulfillJson(route, COUNTRIES);
      if (path === '/v1/fiat') return fulfillJson(route, [{ id: 1, name: 'CHF', buyable: true, sellable: true }]);
      if (['/v1/asset', '/v1/bankAccount', '/v1/paymentLink'].includes(path)) return fulfillJson(route, []);
      if (path === '/v1/setting/infoBanner') return fulfillJson(route, null);
      if (path === '/v1/route') return fulfillJson(route, { buy: [], sell: [SELL_ROUTE], swap: [] });
      if (path === '/v1/paymentLink/config') {
        return fulfillJson(route, {
          standards: ['OpenCryptoPay'],
          minCompletionStatus: 'TxMempool',
          displayQr: false,
          paymentTimeout: 60,
          cancellable: true,
        });
      }
      if (path === '/v1/transaction/single' && url.searchParams.get('uid') === TX_UID) {
        return fulfillJson(route, FAILED_BUY);
      }
      if (path === `/v1/transaction/uid/${TX_UID}/${ACTION_SECRET}/refund`) return fulfillJson(route, REFUND);
      if (path === `/v1/support/transaction/${BANK_TX_ID}/refund`) return fulfillJson(route, REFUND);
      if (path === '/v2/user') {
        const address = { address: ADDRESS, wallet: 'DFX', blockchains: ['Lightning'], isCustody: false };
        // The API answers the capabilities of the session's role, which the staff guards read (an Admin case on a
        // staff page, a User case on a customer page).
        return fulfillJson(
          route,
          withStaffCapabilities(
            {
              id: 1,
              accountId: 1,
              activeAddress: address,
              addresses: [address],
              mail: 'country.hints@example.com',
              currency: { id: 1, name: 'CHF' },
              language: LANGUAGE_EN,
              kyc: { level: 30, status: 'Completed', phoneCallStatus: 'Completed' },
              paymentLink: { active: true },
              disabledAddresses: [],
            },
            sessionRole(request.headers()['authorization']),
          ),
        );
      }

      // KYC: the overview of the code and the step of the address (`/v2/kyc/<step>?type=…`)
      if (path === '/v2/kyc') return fulfillJson(route, kycInfo('PersonalData'));
      const step = /^\/v2\/kyc\/([A-Za-z]+)$/.exec(path)?.[1];
      if (step && step !== 'data') {
        return fulfillJson(route, {
          ...kycInfo(step),
          currentStep: kycStep(step, url.origin, url.searchParams.get('type') ?? undefined),
        });
      }
    }

    // A shown error is reported to the API (useReportDisplayedError).
    if (method === 'POST' && path === '/v1/log/clientError') return fulfillJson(route, null);

    unexpected.push(`${method} ${path}`);
    return fulfillJson(route, { statusCode: 501, message: `No fixture for ${method} ${path}` }, 501);
  });

  return unexpected;
}

/** Types a text that names no country into the field and leaves it: the field shows the country hint. */
async function enterUnknownCountry(page: Page, field: Locator): Promise<void> {
  await field.fill(UNKNOWN_COUNTRY);
  await field.blur();
  await expect(page.getByText(COUNTRY_HINT)).toBeVisible();
}

/** Submits the form with its empty required fields: the fields show their errors and the form the submit hint. */
async function submitEmpty(page: Page, button: Locator): Promise<void> {
  await button.click();
  await expect(page.getByText(SUBMIT_HINT)).toBeVisible();
}

async function openKycStep(page: Page, step: string, lastField: Locator): Promise<void> {
  await page.goto(`/kyc?code=${KYC_CODE}&step=${step}`);
  await expect(lastField).toBeVisible({ timeout: 15_000 });
  // the country list and the geolocation arrive after the form
  await page.waitForLoadState('networkidle');
}

async function snap(page: Page, hint: string, file: string): Promise<void> {
  const shown = page.getByText(hint);
  await shown.scrollIntoViewIfNeeded();
  await expect(shown).toBeInViewport();
  await expect(page).toHaveScreenshot(file, { fullPage: true });
}

test.describe('Country field and submit hints', () => {
  let unexpected: string[];

  test.beforeEach(async ({ page }) => {
    // the page scrolls inside the layout: the viewport is tall enough for the whole form where it can be
    await page.setViewportSize({ width: 1280, height: 1200 });
    unexpected = await installSyntheticApi(page);
  });

  test.afterEach(() => {
    expect(unexpected).toEqual([]);
  });

  test('customer refund', async ({ page }) => {
    await page.goto(`/tx/${TX_UID}/${ACTION_SECRET}/refund`);
    const country = page.locator('input[name="country"]');
    await expect(country).toBeVisible({ timeout: 15_000 });

    await enterUnknownCountry(page, country);
    await snap(page, COUNTRY_HINT, 'country-field-hints-01-refund-country.png');

    await submitEmpty(page, page.getByRole('button', { name: 'Confirm refund' }));
    await snap(page, SUBMIT_HINT, 'country-field-hints-02-refund-submit.png');
  });

  LOCALIZED_COUNTRY_LISTS.forEach(({ lang, labels }, index) => {
    test(`customer refund: country list in ${lang}`, async ({ page }) => {
      await page.goto(`/tx/${TX_UID}/${ACTION_SECRET}/refund?lang=${lang}`);
      const country = page.locator('input[name="country"]');
      await expect(country).toBeVisible({ timeout: 15_000 });
      await page.waitForLoadState('networkidle');

      await country.click();
      for (const label of labels) await expect(page.getByText(label, { exact: true })).toBeVisible();
      await snap(page, labels[labels.length - 1], `country-field-hints-${24 + index}-refund-country-list-${lang}.png`);
    });
  });

  test('KYC personal data of a personal account', async ({ page }) => {
    await openKycStep(page, 'PersonalData', page.getByText('Select...').first());
    await page.getByText('Select...').first().click();
    await page.getByText('Personal', { exact: true }).click();
    const country = page.locator('input[name="country"]');
    await expect(country).toBeVisible();
    await page.waitForLoadState('networkidle');

    await enterUnknownCountry(page, country);
    await snap(page, COUNTRY_HINT, 'country-field-hints-03-kyc-personal-country.png');

    await submitEmpty(page, page.getByRole('button', { name: 'Next' }));
    await snap(page, SUBMIT_HINT, 'country-field-hints-04-kyc-personal-submit.png');
  });

  test('KYC personal data of an organization', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1500 });
    await openKycStep(page, 'PersonalData', page.getByText('Select...').first());
    await page.getByText('Select...').first().click();
    await page.getByText('Organization / company', { exact: true }).click();
    const organizationCountry = page.locator('input[name="country"]').nth(1);
    await expect(organizationCountry).toBeVisible();
    await page.waitForLoadState('networkidle');

    await enterUnknownCountry(page, organizationCountry);
    await snap(page, COUNTRY_HINT, 'country-field-hints-05-kyc-organization-country.png');

    await submitEmpty(page, page.getByRole('button', { name: 'Next' }));
    await snap(page, SUBMIT_HINT, 'country-field-hints-06-kyc-organization-submit.png');
  });

  test('KYC nationality', async ({ page }) => {
    const nationality = page.locator('input[name="nationality"]');
    await openKycStep(page, 'NationalityData', nationality);

    await enterUnknownCountry(page, nationality);
    await snap(page, COUNTRY_HINT, 'country-field-hints-07-kyc-nationality-country.png');

    await submitEmpty(page, page.getByRole('button', { name: 'Next' }));
    await snap(page, SUBMIT_HINT, 'country-field-hints-08-kyc-nationality-submit.png');
  });

  test('KYC beneficial owner', async ({ page }) => {
    const next = page.getByRole('button', { name: 'Next' });
    await openKycStep(page, 'BeneficialOwner', next);

    // each sub-step has its own submit hint: the owner count without an answer
    await submitEmpty(page, next);
    await snap(page, SUBMIT_HINT, 'country-field-hints-09-kyc-beneficial-owner-count-submit.png');

    // one beneficial owner: the account-holder sub-step without an answer
    await page.getByText('Select...').click();
    await page.getByText('1', { exact: true }).click();
    await next.click();
    await expect(page.getByText(SUBMIT_HINT)).toBeHidden();
    await submitEmpty(page, next);
    await snap(page, SUBMIT_HINT, 'country-field-hints-10-kyc-beneficial-owner-holder-submit.png');

    // the owner is not the account holder: the form asks for that owner's address
    await page.getByText('Select...').click();
    await page.getByText('No', { exact: true }).click();
    await next.click();
    const country = page.locator('input[name="country"]');
    await expect(country).toBeVisible();
    await expect(page.getByText(SUBMIT_HINT)).toBeHidden();

    await enterUnknownCountry(page, country);
    await snap(page, COUNTRY_HINT, 'country-field-hints-11-kyc-beneficial-owner-country.png');

    await submitEmpty(page, next);
    await snap(page, SUBMIT_HINT, 'country-field-hints-12-kyc-beneficial-owner-submit.png');
  });

  test('KYC managing director', async ({ page }) => {
    const next = page.getByRole('button', { name: 'Next' });
    await openKycStep(page, 'BeneficialOwner', next);

    // no beneficial owner and an account holder who is not the managing director: the form asks for the director
    await page.getByText('Select...').click();
    await page.getByText('None', { exact: true }).click();
    await next.click();
    await page.getByText('Select...').click();
    await page.getByText('No', { exact: true }).click();
    await next.click();
    const country = page.locator('input[name="country"]');
    await expect(page.getByText('Managing director', { exact: true })).toBeVisible();

    await enterUnknownCountry(page, country);
    await snap(page, COUNTRY_HINT, 'country-field-hints-13-kyc-managing-director-country.png');

    await submitEmpty(page, next);
    await snap(page, SUBMIT_HINT, 'country-field-hints-14-kyc-managing-director-submit.png');
  });

  test('KYC manual ident', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1400 });
    const nationality = page.locator('input[name="nationality"]');
    await openKycStep(page, 'Ident/Manual', nationality);

    await enterUnknownCountry(page, nationality);
    await snap(page, COUNTRY_HINT, 'country-field-hints-15-kyc-manual-ident-country.png');

    await submitEmpty(page, page.getByRole('button', { name: 'Next' }));
    await snap(page, SUBMIT_HINT, 'country-field-hints-16-kyc-manual-ident-submit.png');
  });

  test('KYC address change', async ({ page }) => {
    const country = page.locator('input[name="country"]');
    await openKycStep(page, 'AddressChange', country);

    await enterUnknownCountry(page, country);
    await snap(page, COUNTRY_HINT, 'country-field-hints-17-kyc-address-change-country.png');

    await submitEmpty(page, page.getByRole('button', { name: 'Next' }));
    await snap(page, SUBMIT_HINT, 'country-field-hints-18-kyc-address-change-submit.png');
  });

  test('payment link recipient', async ({ page }) => {
    await page.goto(`/routes?session=${encodeURIComponent(sessionJwt('User'))}&lang=en`);
    await page.getByRole('button', { name: 'Create Payment Link' }).click();
    await page.getByRole('button', { name: 'Next' }).click();
    const country = page.locator('input[name="country"]');
    await expect(country).toBeVisible({ timeout: 15_000 });

    await enterUnknownCountry(page, country);
    await snap(page, COUNTRY_HINT, 'country-field-hints-19-payment-link-recipient-country.png');
  });

  test('manual bank transaction (staff)', async ({ page }) => {
    // the form starts with the date of today
    await page.clock.setFixedTime(new Date('2026-12-01T10:00:00.000Z'));
    await page.setViewportSize({ width: 1280, height: 1950 });
    await page.goto(`/sepa/manual?session=${encodeURIComponent(sessionJwt('Admin'))}&lang=en`);
    const country = page.locator('input[name="country"]');
    await expect(country).toBeVisible({ timeout: 15_000 });
    await page.waitForLoadState('networkidle');

    await enterUnknownCountry(page, country);
    await snap(page, COUNTRY_HINT, 'country-field-hints-20-sepa-manual-country.png');

    await submitEmpty(page, page.getByRole('button', { name: 'Upload' }));
    await snap(page, SUBMIT_HINT, 'country-field-hints-21-sepa-manual-submit.png');
  });

  test('bank transaction return (staff)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1300 });
    await page.goto(`/compliance/bank-tx/${BANK_TX_ID}/return?session=${encodeURIComponent(sessionJwt('Admin'))}`);
    const country = page.locator('input[name="country"]');
    await expect(country).toBeVisible({ timeout: 15_000 });

    await enterUnknownCountry(page, country);
    await snap(page, COUNTRY_HINT, 'country-field-hints-22-bank-tx-return-country.png');

    await submitEmpty(page, page.getByRole('button', { name: 'Confirm refund' }));
    await snap(page, SUBMIT_HINT, 'country-field-hints-23-bank-tx-return-submit.png');
  });
});
