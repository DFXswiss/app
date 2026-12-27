import { expect, Page, Route, test } from './visual/fixtures';

const IBAN = 'CH9300762011623852957';
const ADDRESS = '0x1111111111111111111111111111111111111111';

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    address: ADDRESS,
    role: 'User',
    blockchains: ['Ethereum'],
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

const CHF_FIAT = {
  id: 1,
  name: 'CHF',
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
};

const ETH_ASSET = {
  id: 111,
  name: 'ETH',
  uniqueName: 'Ethereum/ETH',
  description: 'Ethereum',
  type: 'Coin',
  category: 'Public',
  dexName: 'ETH',
  feeTier: 'Tier0',
  comingSoon: false,
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
  blockchain: 'Ethereum',
  decimals: 18,
  sortOrder: 0,
};

const FEES = {
  rate: 0.0099,
  fixed: 0,
  min: 0,
  dfx: 0.25,
  bank: 0,
  network: 0,
  total: 0.25,
  platform: 0,
};

const USER_ADDRESS = {
  address: ADDRESS,
  wallet: 'DFX',
  explorerUrl: 'https://example.invalid',
  blockchains: ['Ethereum'],
  isCustody: false,
};

const USER = {
  id: 1,
  accountId: 1,
  activeAddress: USER_ADDRESS,
  addresses: [USER_ADDRESS],
  mail: 'sell-info@example.com',
  currency: CHF_FIAT,
  language: { id: 2, name: 'English', symbol: 'EN' },
  kyc: { level: 30, status: 'Completed' },
  tradingLimit: { limit: 1000, period: 'Month' },
  disabledAddresses: [],
};

const GET_RESPONSES: Record<string, unknown> = {
  '/v1/language': [
    { id: 1, name: 'Deutsch', symbol: 'DE', foreignName: 'Deutsch', enable: true },
    { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
  ],
  '/v1/fiat': [CHF_FIAT],
  '/v1/asset': [ETH_ASSET],
  '/v1/bankAccount': [{ id: 1, iban: IBAN, preferredCurrency: CHF_FIAT, label: 'Main', default: true, active: true }],
  '/v1/country': [],
  '/v1/setting/infoBanner': null,
  '/v2/user': USER,
};

async function json(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installRoutes(
  page: Page,
  error: 'AmountTooLow' | 'KycRequired' | 'TaxResidenceRequired',
): Promise<void> {
  await page.route(/\/v[12]\//, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (method === 'GET' && path in GET_RESPONSES) return json(route, GET_RESPONSES[path]);

    if (method === 'PUT' && path === '/v1/sell/paymentInfos') {
      return json(route, {
        id: 1,
        uid: 'synthetic-sell-info',
        routeId: 1,
        timestamp: '2026-11-11T10:00:00.000Z',
        blockchain: 'Ethereum',
        fees: FEES,
        feesTarget: FEES,
        minVolume: 0.05,
        maxVolume: 100,
        minVolumeTarget: 125,
        maxVolumeTarget: 250000,
        amount: 0.01,
        asset: ETH_ASSET,
        estimatedAmount: 24.5,
        currency: CHF_FIAT,
        beneficiary: { name: 'Synthetic Customer', iban: IBAN },
        exchangeRate: 0.000407,
        rate: 0.000404,
        priceSteps: [],
        exactPrice: true,
        isValid: false,
        error,
      });
    }

    if (method === 'POST' && path === '/v1/log/clientError') return json(route, {}, 201);

    await json(route, { error: `Unexpected ${method} ${path}` }, 501);
  });
}

test.describe('Sell Info - UI Flow', () => {
  const token = jwt();

  test('shows the minimum amount and the way back at the top left', async ({ page }) => {
    await installRoutes(page, 'AmountTooLow');

    await page.goto(
      `/sell/info?session=${encodeURIComponent(token)}&blockchain=Ethereum&asset-in=ETH&asset-out=CHF&amount-in=0.01&bank-account=${IBAN}&lang=en`,
    );

    await expect(page.getByText(/Entered amount is below minimum deposit of [\d.,\s]+ ETH/)).toBeVisible({
      timeout: 15000,
    });
    // no partner to return to: the arrow at the top left is the way back, no Close at the bottom
    await expect(page.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Back' })).toBeVisible();
    await expect(page).toHaveScreenshot('sell-info-amount-too-low.png', {
      fullPage: true,
    });
  });

  // The way back of the page (CONTRIBUTING.md, "Navigation: the way back"), in the real browser router: opened directly
  // with URL parameters the app removes (session, lang, ...), it leads to the parent page, never nowhere, also after a
  // reload; reached from another page of the app, it returns to that page.
  test('leads back to the parent page when opened directly with URL parameters, also after a reload', async ({
    page,
  }) => {
    await installRoutes(page, 'AmountTooLow');
    await page.goto(
      `/sell/info?session=${encodeURIComponent(token)}&blockchain=Ethereum&asset-in=ETH&asset-out=CHF&amount-in=0.01&bank-account=${IBAN}&lang=en`,
    );
    await expect(page.getByText(/Entered amount is below minimum deposit of [\d.,\s]+ ETH/)).toBeVisible({
      timeout: 15000,
    });
    // the app removed the parameters from the address; a reload shows the page without them, still with its way back
    await expect(page).toHaveURL(/\/sell\/info$/);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Back' })).toBeVisible({ timeout: 15000 });

    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/sell(?:\?|$)/);
  });

  test('returns to the page before it inside the app', async ({ page }) => {
    await installRoutes(page, 'AmountTooLow');
    await page.goto(
      `/sell/info?session=${encodeURIComponent(token)}&blockchain=Ethereum&asset-in=ETH&asset-out=CHF&amount-in=0.01&bank-account=${IBAN}&lang=en`,
    );
    await expect(page.getByText(/Entered amount is below minimum deposit of [\d.,\s]+ ETH/)).toBeVisible({
      timeout: 15000,
    });
    // a navigation inside the app (the menu), then the way back of the page reached
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.locator('#dfx-navigation-menu').getByText('Support', { exact: true }).click();
    await expect(page).toHaveURL(/\/support(?:\?|$)/);

    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/sell\/info(?:\?|$)/);
  });

  test('shows the KYC hint', async ({ page }) => {
    await installRoutes(page, 'KycRequired');

    await page.goto(
      `/sell/info?session=${encodeURIComponent(token)}&blockchain=Ethereum&asset-in=ETH&asset-out=CHF&amount-in=0.01&bank-account=${IBAN}&lang=en`,
    );

    await expect(
      page.getByText(
        'This transaction is only possible with a verified account. Please complete our KYC (Know-Your-Customer) process.',
      ),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Complete KYC', exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('sell-info-kyc-required.png', {
      fullPage: true,
    });
  });

  // the API refuses the quote until the tax self-certification is declared (only while its switch kycTaxResidence is on)
  test('shows the tax residence hint', async ({ page }) => {
    await installRoutes(page, 'TaxResidenceRequired');

    await page.goto(
      `/sell/info?session=${encodeURIComponent(token)}&blockchain=Ethereum&asset-in=ETH&asset-out=CHF&amount-in=0.01&bank-account=${IBAN}&lang=en`,
    );

    await expect(
      page.getByText(
        'To trade, please declare the countries in which you are resident for tax purposes (tax self-certification).',
      ),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Declare tax residence', exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('sell-info-tax-residence-required.png', {
      fullPage: true,
    });
  });
});
