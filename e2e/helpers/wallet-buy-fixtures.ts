import { expect, type Page, type Route } from '@playwright/test';
import { BTC, CHF, EUR } from './handbook-api-fixtures';
import { fulfillJson, openDesk, registerThroughGuidance } from './passkey-wallet';

/**
 * The DFX API as the passkey wallet's own bank purchase (/wallet/buy, switch walletBuyFlow) asks it, for the visual
 * gate and the handbook. Every answer is a synthetic fixture shaped like the DFX API's answer (docs/test-architecture.md,
 * "The wallet buy flow visuals answer the DFX API themselves"): the wallet's DFX login, the user, the fiat and asset
 * catalogues and the buy quote (`PUT /v1/buy/paymentInfos`), its exact price and its confirmation. The bank details are
 * placeholders of zeros, the figures invented for the picture. A green run proves the screens' layout and states, not
 * what the real API answers: that is the full-stack case in e2e-stack/specs/passkey-wallet.spec.ts.
 */

// The local API's login text (prefix `[loc]_` of @dfx.swiss/wallet's SIGN_MESSAGE_PREFIX, its `general` template).
const LOGIN_TEXT =
  '[loc]_By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_';

export const BTC_REGTEST = { ...BTC, id: 334, uniqueName: 'BitcoinRegtest/BTC', blockchain: 'BitcoinRegtest' };

// What the quote answers: an offer, the amount below the minimum, a verification first, DFX unreachable, or no answer.
export type BuyScenario = 'ok' | 'min' | 'kyc' | 'dfx' | 'loading' | 'provisional';

function unsignedToken(address: string): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 7,
    user: 17,
    address,
    role: 'User',
    blockchains: ['BitcoinRegtest'],
    exp: 4102444800,
  })}.visual`;
}

function dfxUser(address: string, kycLevel: number): Record<string, unknown> {
  const active = { address, wallet: 'DFX', blockchains: ['BitcoinRegtest'], isCustody: false };
  return {
    id: 17,
    accountId: 7,
    activeAddress: active,
    addresses: [active],
    mail: 'wallet-buy-flow@example.com',
    currency: CHF,
    language: { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
    kyc: { level: kycLevel, status: 'Completed', hash: '', dataComplete: true },
    tradingLimit: { limit: 50000, period: 'Month' },
    disabledAddresses: [],
  };
}

const FEES = { rate: 0.0099, fixed: 0, min: 0, dfx: 0.99, bank: 0, network: 0.45, total: 1.44, platform: 0 };

// A buy quote of `amount` in `currency` for regtest BTC, its bank details placeholders of zeros.
export function buyQuote(amount: number, currency: 'CHF' | 'EUR', overrides: Record<string, unknown> = {}) {
  const fiat = currency === 'CHF' ? CHF : EUR;
  const exchangeRate = currency === 'CHF' ? 86420.5 : 92150;
  const estimatedAmount = Math.max(amount - FEES.total, 0) / exchangeRate;
  return {
    id: 4711,
    uid: 'Q0000000000000000',
    timestamp: '2026-12-16T09:00:00.000Z',
    routeId: 42,
    name: 'DFX AG',
    street: 'Bahnhofstrasse',
    number: '7',
    zip: '6300',
    city: 'Zug',
    country: 'Switzerland',
    iban: currency === 'CHF' ? 'CH0000000000000000000' : 'LI0000000000000000000',
    bic: currency === 'CHF' ? 'XXXXCHZZ' : 'XXXXLI22',
    sepaInstant: false,
    remittanceInfo: '8A6F-2C1D-94B7',
    fees: FEES,
    feesTarget: FEES,
    minVolume: 10,
    maxVolume: 50000,
    minVolumeTarget: 0.0001,
    maxVolumeTarget: 0.5,
    amount,
    currency: fiat,
    exchangeRate,
    rate: amount / Math.max(estimatedAmount, 1e-12),
    priceSteps: [],
    exactPrice: true,
    estimatedAmount: Number(estimatedAmount.toFixed(8)),
    asset: BTC_REGTEST,
    paymentRequest:
      'SPC\n0200\n1\nCH0000000000000000000\nS\nDFX AG\nBahnhofstrasse\n7\n6300\nZug\nCH\n\n\n\n\n\n\n\n100.00\nCHF\n\n\n\n\n\n\n\nNON\n\n8A6F-2C1D-94B7\nEPD',
    isValid: true,
    ...overrides,
  };
}

/**
 * Answers the DFX API of the wallet's bank purchase. Registered after the wallet's own routes, so it answers first;
 * the wallet's own calls go on to them (`fallback`). Every other DFX API call is recorded and answered 404.
 */
export async function installBuyRoutes(
  page: Page,
  scenario: BuyScenario,
  { kycLevel = 50 }: { kycLevel?: number } = {},
): Promise<string[]> {
  const unexpected: string[] = [];
  let address = '';
  await page.route(/\/v[12]\//, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path.startsWith('/v1/wallet/')) return route.fallback();
    if (method === 'GET' && path === '/v1/auth/signMessage') {
      address = url.searchParams.get('address') ?? '';
      return fulfillJson(route, { message: `${LOGIN_TEXT}${address}`, blockchains: ['BitcoinRegtest'] });
    }
    if (method === 'POST' && path === '/v1/auth') {
      const body = (request.postDataJSON() ?? {}) as { address?: string };
      return fulfillJson(route, { accessToken: unsignedToken(body.address ?? address) }, 201);
    }
    if (method === 'GET' && path === '/v2/user') return fulfillJson(route, dfxUser(address, kycLevel));
    if (method === 'GET' && path === '/v1/asset') return fulfillJson(route, [BTC_REGTEST]);
    if (method === 'GET' && path === '/v1/fiat') return fulfillJson(route, [CHF, EUR]);
    if (method === 'GET' && path === '/v1/bankAccount') return fulfillJson(route, []);
    if (method === 'GET' && path === '/v1/buy/personalIban') return fulfillJson(route, []);
    if (method === 'POST' && path === '/v1/log/clientError') return route.fulfill({ status: 204, body: '' });
    if (method === 'PUT' && path === '/v1/buy/paymentInfos') {
      const body = (request.postDataJSON() ?? {}) as { amount?: number; currency?: { name?: string } };
      const currency = body.currency?.name === 'EUR' ? 'EUR' : 'CHF';
      const amount = body.amount ?? 100;
      if (scenario === 'loading') return; // never answered: the offer keeps loading
      if (scenario === 'dfx') return fulfillJson(route, { statusCode: 503, message: 'Service Unavailable' }, 503);
      if (scenario === 'min')
        return fulfillJson(route, buyQuote(amount, currency, { error: 'AmountTooLow', isValid: false }));
      if (scenario === 'kyc')
        return fulfillJson(route, buyQuote(amount, currency, { error: 'KycRequired', isValid: false }));
      if (scenario === 'provisional')
        return fulfillJson(route, buyQuote(amount, currency, { provisionalApproval: true, isValid: false }));
      return fulfillJson(route, buyQuote(amount, currency));
    }
    if (method === 'PUT' && path === '/v1/buy/quote') {
      const body = (request.postDataJSON() ?? {}) as { amount?: number };
      const quote = buyQuote(body.amount ?? 100, 'CHF');
      return fulfillJson(route, {
        amount: quote.amount,
        estimatedAmount: quote.estimatedAmount,
        rate: quote.rate,
        exchangeRate: quote.exchangeRate,
        fees: quote.fees,
        priceSteps: [],
      });
    }
    if (method === 'PUT' && /^\/v1\/buy\/paymentInfos\/\d+\/confirm$/.test(path)) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '' });
    }
    unexpected.push(`${method} ${path}`);
    return fulfillJson(route, { statusCode: 404, message: 'No fixture' }, 404);
  });
  return unexpected;
}

/**
 * Opens the fixture wallet, then /wallet/buy by an in-app navigation, as the wallet's tile makes it: the wallet stays
 * unlocked and signs in to DFX against the routes above.
 */
export async function openWalletBuy(
  page: Page,
  scenario: BuyScenario,
  options: { kycLevel?: number } = {},
): Promise<string[]> {
  // The app loads its currencies at the start: the buy offers CHF and EUR.
  await openDesk(page, 'unlocked', true, {}, [CHF, EUR]);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  const unexpected = await installBuyRoutes(page, scenario, options);
  await page.evaluate(() => {
    window.history.pushState({}, '', '/wallet/buy');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByTestId('wallet-buy-form')).toBeVisible({ timeout: 30_000 });
  return unexpected;
}
