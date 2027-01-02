import { expect, test, type Page } from './visual/fixtures';
import { BTC, CHF, EUR, fulfillJson } from './helpers/handbook-api-fixtures';
import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';

/**
 * Handbook baselines of the fiat balance order page (/wallet/fiat-balance): the deposit details, the buy, sell and payout
 * forms, a placed order, a sale ready to pay and a refusal that asks for the verification.
 *
 * The frontend is real, while every API answer is a synthetic fixture: these screenshots do not prove a login, an
 * order, a balance or a payment. The real orders run against the DFX API in e2e-stack/specs/fiat-balance.spec.ts.
 * Requests without a fixture answer HTTP 501 and fail the test.
 */

const MOBILE = { width: 390, height: 844 };
const ADDRESS = 'bcrt1qfiatbalancehandbook0000000000000000000';
const TOKEN = unsignedVisualToken();

const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', foreignName: 'Deutsch', enable: true },
  { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
];

const USER_ADDRESS = {
  address: ADDRESS,
  wallet: 'Passkey',
  explorerUrl: 'https://example.invalid',
  blockchains: ['Bitcoin'],
  isCustody: false,
};

const USER = {
  id: 17,
  accountId: 7,
  activeAddress: USER_ADDRESS,
  addresses: [USER_ADDRESS],
  mail: 'handbook-fiat@example.com',
  currency: CHF,
  language: LANGUAGES[1],
  kyc: { level: 30, status: 'Completed', hash: '' },
  tradingLimit: { limit: 50000, period: 'Month' },
  disabledAddresses: [],
};

const BANK_ACCOUNTS = [
  {
    id: 501,
    iban: 'CH9300762011623852957',
    label: 'Salary account',
    preferredCurrency: CHF,
    default: true,
    active: true,
  },
];

const DEPOSIT = {
  currency: 'EUR',
  iban: 'LI95088110104693K000E',
  bic: 'BFRILI22',
  name: 'DFX AG',
  street: 'Bahnhofweg',
  number: '1',
  zip: '9490',
  city: 'Vaduz',
  country: 'Liechtenstein',
  reference: 'FB-2026-0001',
  personalIban: false,
  minAmount: 1,
};

const SELL = {
  id: 9,
  depositAddress: 'bcrt1qdfxdepositaddressfixture000000000000',
  blockchain: 'Bitcoin',
  asset: BTC,
  amount: 0.001,
  // The API answers the target currency as FiatDto, an object.
  currency: { id: 1, name: 'CHF' },
  estimatedAmount: 80.12,
  isValid: true,
};

function unsignedVisualToken(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 7,
    user: 17,
    address: ADDRESS,
    role: 'User',
    blockchains: ['Bitcoin'],
    exp: 4102444800,
  })}.visual`;
}

interface Answers {
  depositError?: Record<string, unknown>;
  // The sale the API answers; SELL when absent.
  sell?: Record<string, unknown>;
}

async function installRoutes(page: Page, answers: Answers = {}): Promise<string[]> {
  const unexpected: string[] = [];
  await page.route('**/*', async (route) => {
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname;

    if (path.startsWith('/v1/') || path.startsWith('/v2/')) {
      if (method === 'GET' && path === '/v1/language') return fulfillJson(route, LANGUAGES);
      if (method === 'GET' && path === '/v1/fiat') return fulfillJson(route, [CHF, EUR]);
      if (method === 'GET' && path === '/v1/asset') return fulfillJson(route, [BTC]);
      if (method === 'GET' && path === '/v1/bankAccount') return fulfillJson(route, BANK_ACCOUNTS);
      if (method === 'GET' && path === '/v1/country') return fulfillJson(route, []);
      if (method === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
      if (method === 'GET' && path === '/v2/user') return fulfillJson(route, USER);
      if (method === 'GET' && path === '/v1/fiatBalance/deposit') {
        if (answers.depositError) {
          return fulfillJson(route, answers.depositError, Number(answers.depositError.statusCode));
        }
        return fulfillJson(route, DEPOSIT);
      }
      if (method === 'POST' && path === '/v1/fiatBalance/buy') {
        const body = request.postDataJSON() as { currency: string; amount: number };
        return fulfillJson(route, {
          id: 31,
          type: 'Buy',
          status: 'Reserved',
          currency: body.currency,
          amount: body.amount,
          assetId: BTC.id,
          created: '2026-12-08T08:00:00.000Z',
          updated: '2026-12-08T08:00:00.000Z',
        });
      }
      if (method === 'PUT' && path === '/v1/fiatBalance/sell') return fulfillJson(route, answers.sell ?? SELL);
      if (method === 'POST' && path === '/v1/log/clientError') return route.fulfill({ status: 204, body: '' });

      unexpected.push(`${method} ${path}`);
      return fulfillJson(route, { statusCode: 501, message: `No visual fixture for ${method} ${path}` }, 501);
    }

    const isLoopback = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
    if (isLoopback && (method === 'GET' || method === 'HEAD')) return route.continue();
    await route.abort('blockedbyclient');
  });
  return unexpected;
}

async function open(page: Page, action: string, currency: string, answers: Answers = {}): Promise<string[]> {
  await page.setViewportSize(MOBILE);
  const unexpected = await installRoutes(page, answers);
  await page.goto(
    `/wallet/fiat-balance?action=${action}&currency=${currency}&lang=en&session=${encodeURIComponent(TOKEN)}`,
    {
      waitUntil: 'domcontentloaded',
    },
  );
  return unexpected;
}

async function shot(page: Page, name: string): Promise<void> {
  await expect(page).toHaveScreenshot(name, { fullPage: true });
}

test.describe('Fiat balance orders', () => {
  test('shows the bank details of a deposit without choosing an asset', async ({ page }) => {
    const unexpected = await open(page, 'deposit', 'EUR');
    await expect(page.getByTestId('fiat-deposit-details')).toContainText('FB-2026-0001');
    await shot(page, 'fiat-balance-deposit.png');
    expect(unexpected).toEqual([]);
  });

  test('asks for the verification when the API refuses the deposit', async ({ page }) => {
    const unexpected = await open(page, 'deposit', 'CHF', {
      depositError: { statusCode: 403, code: 'KYC_REQUIRED', message: 'KYC required' },
    });
    await expect(page.getByRole('button', { name: 'Complete verification' })).toBeVisible();
    await shot(page, 'fiat-balance-kyc-required.png');
    expect(unexpected).toEqual([]);
  });

  test('buys a partial amount from the balance', async ({ page }) => {
    const unexpected = await open(page, 'buy', 'EUR');
    await page.getByLabel('Asset', { exact: true }).selectOption(String(BTC.id));
    await page.getByLabel('Amount in EUR').fill('250');
    await expect(page.getByRole('button', { name: 'Buy', exact: true })).toBeEnabled();
    await shot(page, 'fiat-balance-buy.png');
    await page.getByRole('button', { name: 'Buy', exact: true }).click();
    await expect(page.getByTestId('fiat-order')).toContainText('€ 250.00');
    await shot(page, 'fiat-balance-order-placed.png');
    expect(unexpected).toEqual([]);
  });

  test('sells into the balance and shows the payment', async ({ page }) => {
    const unexpected = await open(page, 'sell', 'CHF');
    await page.getByLabel('Asset', { exact: true }).selectOption(String(BTC.id));
    await page.getByLabel('Amount of the asset').fill('0.001');
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
    await shot(page, 'fiat-balance-sell.png');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByTestId('fiat-sell-details')).toContainText(SELL.depositAddress);
    await shot(page, 'fiat-balance-sell-payment.png');
    expect(unexpected).toEqual([]);
  });

  test('shows a sale the API refused without its deposit address', async ({ page }) => {
    const unexpected = await open(page, 'sell', 'CHF', { sell: { ...SELL, isValid: false, error: 'AmountTooLow' } });
    await page.getByLabel('Asset', { exact: true }).selectOption(String(BTC.id));
    await page.getByLabel('Amount of the asset').fill('0.00001');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByText('The amount is too low.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Change the sale', exact: true })).toBeVisible();
    await expect(page.getByText(SELL.depositAddress)).toHaveCount(0);
    await shot(page, 'fiat-balance-sell-refused.png');
    expect(unexpected).toEqual([]);
  });

  test('pays out to the own bank account', async ({ page }) => {
    const unexpected = await open(page, 'payout', 'CHF');
    await page.getByLabel('Bank account').selectOption('501');
    // The field cuts the account's text off at this width; the IBAN stands whole below it.
    await expect(page.getByTestId('fiat-payout-account')).toContainText(BANK_ACCOUNTS[0].iban);
    await page.getByLabel('Amount in CHF').fill('80.50');
    await expect(page.getByRole('button', { name: 'Pay out', exact: true })).toBeEnabled();
    await shot(page, 'fiat-balance-payout.png');
    expect(unexpected).toEqual([]);
  });
});
