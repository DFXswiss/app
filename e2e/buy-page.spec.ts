import {
  addressSelect,
  amount,
  assetSelect,
  confirmButton,
  currencyOption,
  eachShot,
  offer,
  openBuy,
  openOffer,
  personalOffer,
  qrCodeTab,
  rateDetails,
  refused,
  WITHOUT_PERSONAL_IBAN,
  type BuyApi,
  type ShotOptions,
} from './helpers/buy-page';
import { expect, test, type Page } from './visual/fixtures';

/**
 * Handbook baselines: the buy page (/buy) with its payment information in the standalone app, in every state, on a phone
 * and on a desktop, light and dark. How it looks inside other pages and brands is in buy-embedded.spec.ts.
 *
 * The session is a synthetic unsigned JWT, every answer a synthetic fixture (helpers/buy-page.ts). The spec brings the
 * page into each state and takes its picture; it proves no price, no decision of the API and no payment
 * (e2e-stack/specs/buy.spec.ts does). It also fails when the page sends a call the fixtures do not know.
 */

test.describe.configure({ mode: 'parallel' });

const PHONE_LIGHT: ShotOptions = { devices: ['phone'], themes: ['light'] };
const FORM: ShotOptions = { height: 'form' };
const LONG: ShotOptions = { height: 'long' };
// Opening the page calls exactly these; a display that is rebuilt adds none.
const CALLS_OF_THE_PAGE = [
  'GET /v1/asset',
  'GET /v1/bankAccount',
  'GET /v1/buy/personalIban',
  'GET /v1/country',
  'GET /v1/fiat',
  'GET /v1/language',
  'GET /v1/setting/infoBanner',
  'GET /v2/user',
  'PUT /v1/buy/paymentInfos',
];

async function shoot(page: Page, api: BuyApi, name: string, options: ShotOptions = {}): Promise<void> {
  // away from the button just pressed, so no picture depends on how far its hover got
  await page.mouse.move(0, 0);
  await eachShot(page, name, options, (file) => expect(page).toHaveScreenshot(file));
  expect(api.unexpected, 'calls the fixtures do not know').toEqual([]);
}

// --- The offer and its payment information --- //

test('an offer with its payment information, and the calls that open it', async ({ page }) => {
  const api = await openOffer(page);
  await shoot(page, api, 'offer');
  expect([...api.calls].sort()).toEqual(CALLS_OF_THE_PAGE);
  // the price first, then the exact one
  expect(api.quotes.map(({ exactPrice }) => exactPrice === true)).toEqual([false, true]);
});

test('an offer as a screen shows it, the main action at hand', async ({ page }) => {
  const api = await openOffer(page);
  await shoot(page, api, 'offer-screen', { height: 'screen' });
});

for (const lang of ['de', 'fr', 'it'] as const) {
  test(`an offer in ${lang}`, async ({ page }) => {
    const api = await openOffer(page, { lang });
    await shoot(page, api, `offer-${lang}`, PHONE_LIGHT);
  });
}

test('an offer on a narrow phone', async ({ page }) => {
  const api = await openOffer(page, { lang: 'de' });
  await shoot(page, api, 'offer', { devices: ['narrow'], themes: ['light'] });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'width the page has beyond the phone').toBeLessThanOrEqual(0);
});

test('the QR code', async ({ page }) => {
  const api = await openOffer(page);
  await qrCodeTab(page).click();
  await expect(page.getByText('QR-bill', { exact: true })).toBeVisible();
  await shoot(page, api, 'qr-code');
});

test('without a QR code, for an instant transfer', async ({ page }) => {
  const api = await openOffer(page, {
    quote: (request) => offer(request, { paymentRequest: undefined, sepaInstant: true }),
  });
  await expect(qrCodeTab(page)).toHaveCount(0);
  await shoot(page, api, 'without-qr-code');
});

test('the rate and the fees', async ({ page }) => {
  const api = await openOffer(page);
  await rateDetails(page).click();
  await expect(page.getByText('Total fee', { exact: true })).toBeVisible();
  // every fee once, the total last
  await expect(page.locator('dt')).toHaveText(['DFX fee', 'Platform fee', 'Bank fee', 'Network fee', 'Total fee']);
  await shoot(page, api, 'fees-open', LONG);
});

test('an offer whose exact price is not known yet', async ({ page }) => {
  const api = await openBuy(page, { quote: (request) => (request.exactPrice ? 'hold' : offer(request)) });
  await expect(confirmButton(page)).toBeDisabled({ timeout: 30_000 });
  await shoot(page, api, 'offer-not-final');
});

test('an account that is not verified', async ({ page }) => {
  const api = await openOffer(page, { kycLevel: 10 });
  await expect(page.getByText(/^Note: Your account is not verified/)).toBeVisible();
  await shoot(page, api, 'not-verified', LONG);
});

test('an account that is provisionally approved', async ({ page }) => {
  const api = await openBuy(page, {
    quote: (request) => offer(request, { provisionalApproval: true, isValid: false, error: 'KycRequired' }),
  });
  await expect(page.getByText(/^Your account is only provisionally approved/)).toBeVisible({ timeout: 30_000 });
  await expect(confirmButton(page)).toHaveCount(0);
  await shoot(page, api, 'provisionally-approved');
});

// --- Personal IBAN --- //

test('a personal IBAN with the collection account as its alternative', async ({ page }) => {
  const api = await openOffer(page, { kycLevel: 50, personalIban: true, quote: personalOffer });
  await expect(page.getByText('Bank Frick', { exact: true })).toBeVisible();
  await shoot(page, api, 'personal-iban', LONG);

  await page.getByRole('button', { name: 'Show collection IBAN' }).click();
  await expect(page.getByText('Collection Bank', { exact: true })).toBeVisible();
  await shoot(page, api, 'collection-iban', LONG);
});

test('the QR code of a collection account without a payment request', async ({ page }) => {
  const api = await openOffer(page, {
    kycLevel: 50,
    personalIban: true,
    quote: (request) => personalOffer(request, { collectionPaymentRequest: undefined }),
  });
  await page.getByRole('button', { name: 'Show collection IBAN' }).click();
  await qrCodeTab(page).click();
  await expect(page.getByText(/^No QR code is available for the collection account/)).toBeVisible();
  await shoot(page, api, 'collection-iban-without-qr-code');
});

test('an account whose new personal IBAN needs a verification first', async ({ page }) => {
  const api = await openOffer(page, {
    kycLevel: 30,
    personalIban: true,
    quote: (request) =>
      request.personalIbanProvider === 'Frick'
        ? { status: 400, body: { statusCode: 400, code: 'KycRequired', message: 'KycRequired' } }
        : personalOffer(request),
  });
  await expect(page.getByText(/^Your new Bank Frick IBAN requires KYC level 50/)).toBeVisible();
  await shoot(page, api, 'personal-iban-existing');
});

test('the offer of a personal IBAN', async ({ page }) => {
  const api = await openOffer(page, { personalIbanForChf: false });
  await expect(page.getByRole('button', { name: 'Generate personal IBAN' })).toBeVisible();
  await shoot(page, api, 'personal-iban-offer', LONG);
});

test('a personal IBAN that the currency does not have', async ({ page }) => {
  const api = await openBuy(page, { personalIbanForChf: false, params: '&personal-iban=Frick' });
  const without = page.getByRole('button', { name: WITHOUT_PERSONAL_IBAN });
  await expect(without).toBeVisible({ timeout: 30_000 });
  await shoot(page, api, 'personal-iban-not-applicable', FORM);

  await without.click();
  await expect(confirmButton(page)).toBeEnabled();
  await shoot(page, api, 'personal-iban-not-applicable-continued', LONG);
});

test('a personal IBAN that could not be verified', async ({ page }) => {
  const api = await openBuy(page, { kycLevel: 50, personalIban: true });
  await expect(page.getByText(/^The personal IBAN response could not be verified/)).toBeVisible({ timeout: 30_000 });
  await shoot(page, api, 'personal-iban-not-verified', FORM);
});

test('a personal IBAN of an unknown bank', async ({ page }) => {
  const api = await openBuy(page, { params: '&personal-iban=Unknown' });
  await expect(page.getByRole('button', { name: WITHOUT_PERSONAL_IBAN })).toBeVisible({ timeout: 30_000 });
  await shoot(page, api, 'personal-iban-unknown', FORM);
});

test('a personal IBAN that the account does not have', async ({ page }) => {
  const message = 'PersonalIbanProviderNotAvailable';
  const api = await openBuy(page, {
    params: '&personal-iban=Yapeal',
    quote: () => ({ status: 400, body: { statusCode: 400, code: message, message } }),
  });
  await expect(page.getByRole('button', { name: 'Show available IBAN' })).toBeVisible({ timeout: 30_000 });
  await shoot(page, api, 'personal-iban-not-available', FORM);
});

// --- The form --- //

test('before the currencies have loaded', async ({ page }) => {
  const api = await openBuy(page, { holdCurrencies: true });
  await expect(page.getByRole('heading', { name: 'Buy', exact: true })).toBeVisible({ timeout: 30_000 });
  await shoot(page, api, 'loading', FORM);
});

test('while the offer loads', async ({ page }) => {
  const api = await openBuy(page, { quote: () => 'hold' });
  await expect.poll(() => api.quotes.length, { timeout: 30_000 }).toBe(1);
  await expect(amount(page, 'get')).toBeDisabled();
  await shoot(page, api, 'offer-loading', FORM);
});

test('without an amount', async ({ page }) => {
  const api = await openOffer(page);
  await amount(page, 'spend').fill('');
  await expect(confirmButton(page)).toHaveCount(0);
  await amount(page, 'spend').blur();
  await shoot(page, api, 'without-amount', FORM);
});

test('another currency', async ({ page }) => {
  const api = await openOffer(page);
  await currencyOption(page, 'EUR').check();
  await expect(page.getByText('Amount in EUR', { exact: true })).toBeVisible();
  await expect(confirmButton(page)).toBeEnabled();
  await shoot(page, api, 'currency-eur');
});

test('the choice of the asset', async ({ page }) => {
  const api = await openOffer(page);
  await assetSelect(page).click();
  await expect(page.getByText('USD Coin', { exact: true })).toBeVisible();
  await shoot(page, api, 'asset-open');
});

test('the choice of the address', async ({ page }) => {
  const api = await openOffer(page);
  await addressSelect(page).click();
  await expect(page.getByText('Login with a different address', { exact: true })).toBeVisible();
  await shoot(page, api, 'address-open');
});

test('an address the link fixed', async ({ page }) => {
  const api = await openOffer(page, { params: '&hide-target-selection=true' });
  await shoot(page, api, 'address-fixed');
});

test('another address', async ({ page }) => {
  const api = await openOffer(page);
  await addressSelect(page).click();
  await page.getByText('Login with a different address', { exact: true }).click();
  await expect(page.getByText('Are you sure you want to send to a different address?')).toBeVisible();
  await shoot(page, api, 'address-switch', FORM);
});

for (const { name, error, text } of [
  { name: 'amount-too-low', error: 'AmountTooLow', text: /^Entered amount is below minimum deposit/ },
  { name: 'amount-too-high', error: 'AmountTooHigh', text: /^Entered amount is above maximum deposit/ },
]) {
  test(`an amount outside the limits: ${name}`, async ({ page }) => {
    const api = await openBuy(page, { quote: refused(error) });
    await expect(page.getByText(text)).toBeVisible({ timeout: 30_000 });
    // the exact price, which ends the loading of the second field
    await expect(amount(page, 'get')).toBeEnabled();
    await shoot(page, api, name, FORM);
  });
}

// --- What the customer has to do first --- //

for (const { name, error, button, kycLevel = 30, hasPrice = true } of [
  { name: 'verification', error: 'KycRequired', button: 'Complete KYC', kycLevel: 0 },
  { name: 'limit', error: 'LimitExceeded', button: 'Increase limit', kycLevel: 50 },
  { name: 'video', error: 'VideoIdentRequired', button: 'Start video identification' },
  { name: 'recommendation', error: 'RecommendationRequired', button: 'Enter recommendation' },
  { name: 'tax-residence', error: 'TaxResidenceRequired', button: 'Declare tax residence', hasPrice: false },
  { name: 'email', error: 'EmailRequired', button: 'Enter email' },
  { name: 'user-data', error: 'KycDataRequired', button: 'Enter user data' },
]) {
  test(`first: ${name}`, async ({ page }) => {
    const api = await openBuy(page, { kycLevel, quote: refused(error) });
    await expect(page.getByRole('button', { name: button })).toBeVisible({ timeout: 30_000 });
    await expect(amount(page, 'get')).toBeEnabled();
    await expect(page.getByText('CHF/ETH')).toHaveCount(hasPrice ? 1 : 0);
    await shoot(page, api, `first-${name}`, FORM);
  });
}

test('a restriction that no verification lifts', async ({ page }) => {
  const api = await openBuy(page, { quote: refused('NationalityNotAllowed') });
  await expect(page.getByText(/^We are unable to process this transaction/)).toBeVisible({ timeout: 30_000 });
  await expect(amount(page, 'get')).toBeEnabled();
  await shoot(page, api, 'not-allowed', FORM);
});

test('an asset that DFX does not sell', async ({ page }) => {
  const api = await openBuy(page, {
    asset: 'EDLC',
    quote: (request) =>
      offer(request, { asset: { name: 'EDLC', blockchain: 'Ethereum', uniqueName: 'Ethereum/EDLC' } }),
  });
  await expect(page.getByRole('button', { name: 'Open website' })).toBeVisible({ timeout: 30_000 });
  await shoot(page, api, 'private-asset');
});

// --- Errors --- //

test('an offer that could not be loaded', async ({ page }) => {
  const api = await openBuy(page, {
    quote: () => ({ status: 500, body: { statusCode: 500, message: 'Synthetic error of the API' } }),
  });
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible({ timeout: 30_000 });
  await shoot(page, api, 'offer-error', FORM);
});

test('a login that has expired', async ({ page }) => {
  await openBuy(page, {
    quote: () => ({ status: 401, body: { statusCode: 401, message: 'Unauthorized' } }),
  });
  // the session is dropped with the refusal, so the page's guard asks for a new login before any notice can show
  await expect(page).toHaveURL(/\/login(\?|$)/, { timeout: 30_000 });
});

// --- After the transfer --- //

test('while the transfer is confirmed', async ({ page }) => {
  const api = await openOffer(page, { confirm: 'hold' });
  await confirmButton(page).click();
  await expect.poll(() => [...api.calls].some((call) => call.endsWith('/confirm'))).toBe(true);
  await shoot(page, api, 'confirming');
});

test('a confirmation that failed', async ({ page }) => {
  const api = await openOffer(page, {
    confirm: { status: 500, body: { statusCode: 500, message: 'Synthetic error of the API' } },
  });
  await confirmButton(page).click();
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  await shoot(page, api, 'confirm-error', FORM);
});

test('done', async ({ page }) => {
  const api = await openOffer(page);
  await confirmButton(page).click();
  await expect(page.getByText(/^Nice! You are all set!/)).toBeVisible();
  await shoot(page, api, 'done', FORM);
});

test('done, without an e-mail address', async ({ page }) => {
  const api = await openOffer(page, { mail: null });
  await confirmButton(page).click();
  await expect(page.getByText(/^Enter your email address if you want to be informed/)).toBeVisible();
  await shoot(page, api, 'done-without-email', FORM);
});
