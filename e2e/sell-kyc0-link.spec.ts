import { expect, test, type Page, type Route } from './visual/fixtures';

// A KYC level 0 account without a bank account sees the already-verified link below the IBAN selection.
// The spec answers every API call itself (moved out of sell-process.spec.ts, which signs in live).

const KYC0_ADDRESS = '0x1111111111111111111111111111111111111111';

function kyc0Jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    address: KYC0_ADDRESS,
    role: 'User',
    blockchains: ['Ethereum'],
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

const KYC0_EUR = {
  id: 2,
  name: 'EUR',
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
};

const KYC0_ETH = {
  id: 1,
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

const KYC0_USER_ADDRESS = {
  address: KYC0_ADDRESS,
  wallet: 'DFX',
  explorerUrl: 'https://example.invalid',
  blockchains: ['Ethereum'],
  isCustody: false,
};

const KYC0_GET_RESPONSES: Record<string, unknown> = {
  '/v1/language': [
    { id: 1, name: 'Deutsch', symbol: 'DE', foreignName: 'Deutsch', enable: true },
    { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
  ],
  '/v1/fiat': [KYC0_EUR],
  '/v1/asset': [KYC0_ETH],
  '/v1/bankAccount': [],
  '/v1/country': [],
  '/v1/setting/infoBanner': null,
  '/v1/sell/address-check': { result: 'Ok' },
  '/v2/user': {
    id: 1,
    accountId: 1,
    activeAddress: KYC0_USER_ADDRESS,
    addresses: [KYC0_USER_ADDRESS],
    currency: KYC0_EUR,
    language: { id: 2, name: 'English', symbol: 'EN' },
    kyc: { level: 0, status: 'NA' },
    // the API's answer at level 0: the screening notice and the link to an already verified account
    capabilities: { screeningNoticeRequired: true, canLinkVerifiedAccount: true },
    disabledAddresses: [],
  },
};

async function installKyc0Routes(page: Page): Promise<void> {
  await page.route(/\/v[12]\//, async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (method === 'GET' && path in KYC0_GET_RESPONSES) return json(KYC0_GET_RESPONSES[path]);
    if (method === 'POST' && path === '/v1/log/clientError') return json({}, 201);

    await json({ error: `Unexpected ${method} ${path}` }, 501);
  });
}

test.describe('Sell - KYC level 0 without bank account', () => {
  test('shows the already-verified link below the IBAN selection', async ({ page }) => {
    await installKyc0Routes(page);

    await page.goto(
      `/sell?session=${encodeURIComponent(kyc0Jwt())}&blockchain=Ethereum&asset-in=ETH&asset-out=EUR&amount-in=0.1&lang=en`,
    );

    await expect(page.getByText('Add or select your IBAN', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('I am already verified with DFX', { exact: true })).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('sell-kyc0-already-verified-link.png', { fullPage: true });
  });
});
