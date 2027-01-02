import { expect, type Page, type Route } from '@playwright/test';
import { BTC, CHF, EUR } from './handbook-api-fixtures';
import { fulfillJson, openDesk, registerThroughGuidance } from './passkey-wallet';
import { readRepeats } from './read-repeats';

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

type QuoteCurrency = 'CHF' | 'EUR';

// What the DFX API answers (an amount below 10 or above 50 000 is refused with its limit in every scenario; `min` and
// `max` name the cases that type such an amount): an offer, a verification first, DFX
// unreachable, no answer, a provisional approval, a refused login, or an offer whose confirmation fails
// (`confirm-error`), was confirmed before (`earlier`) or is no longer valid (`dead`); `personal` is a verified account
// with its Yapeal IBAN, which gets Bank Frick by default and may switch back (`switch-wait`: the same, but the quote
// of the Yapeal IBAN never answers); `catalog`: the asset list fails; `confirm-hang`: the confirmation never answers;
// `incomplete`: the quote names no IBAN. The acknowledgement of the personal IBAN: `unverified` answers the automatic Bank Frick request of a verified account with its Yapeal IBAN by the collection
// account, which the wallet cannot verify as Bank Frick.
// `trading`: a complete account whose quote names TradingNotAllowed. `signin-wait` and `signin-failed`: the wallet's DFX
// sign-in on /wallet/buy gets no answer, or a 503, before any form. `config-failed`: the wallet's own config read
// (GET /v1/wallet/config) fails with 500 once the passkey is registered, so /wallet/buy says the wallet could not be
// loaded. `provider-pending`: a verified account (the
// capability for Bank Frick) whose personal IBAN rows do not answer, so the choice of the provider stays open: the quote
// shows its price, Continue to transfer stays off (until the rows' own limit of 10 s). `confirm-paused`: buying is paused, the confirmation is
// answered 503 TRANSACTIONS_PAUSED with the API's message; `confirm-paused-unknown`: the first confirmation gets no
// answer (the result stays unknown), every later one the same pause. `collection`: as `personal`, but the Bank Frick
// quote carries its remittance info and names the collection account next to the personal IBAN (collectionAccount and
// its own payment request), which step 2 offers as the app's buy page does.
export type BuyScenario =
  | 'ok'
  | 'collection'
  | 'confirm-paused'
  | 'confirm-paused-unknown'
  | 'provider-pending'
  | 'trading'
  | 'signin-wait'
  | 'signin-failed'
  | 'config-failed'
  | 'unverified'
  | 'min'
  | 'max'
  | 'kyc'
  | 'dfx'
  | 'loading'
  | 'provisional'
  | 'expired'
  | 'confirm-error'
  | 'earlier'
  | 'dead'
  | 'personal'
  | 'personal-refused'
  | 'switch-wait'
  | 'catalog'
  | 'confirm-hang'
  | 'incomplete';

// The encoder react-qr-code draws with (a dev dependency of the app).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const encodeQr = require('qr.js') as (text: string, options: { errorCorrectLevel: number }) => { modules: boolean[][] };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const QR_LEVEL = require('qr.js/lib/ErrorCorrectLevel') as { M: number };

// The Swiss payment part's QR code as the DFX API sends it for CHF: an SVG of the code of the SPC text with the Swiss
// cross in its middle (7 of 46 mm, as the standard of the QR bill says).
export function swissQrSvg(payload: string): string {
  const modules = encodeQr(payload, { errorCorrectLevel: QR_LEVEL.M }).modules;
  const size = modules.length;
  const dark: string[] = [];
  modules.forEach((row, y) => row.forEach((on, x) => on && dark.push(`M${x} ${y}h1v1h-1z`)));
  const cross = (size * 7) / 46;
  const at = (size - cross) / 2;
  const unit = cross / 32;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">`,
    `<rect width="${size}" height="${size}" fill="#fff"/>`,
    `<path fill="#000" d="${dark.join('')}"/>`,
    `<rect x="${at}" y="${at}" width="${cross}" height="${cross}" fill="#fff"/>`,
    `<rect x="${at + 2 * unit}" y="${at + 2 * unit}" width="${cross - 4 * unit}" height="${cross - 4 * unit}" fill="#000"/>`,
    `<rect x="${at + 13 * unit}" y="${at + 7 * unit}" width="${6 * unit}" height="${18 * unit}" fill="#fff"/>`,
    `<rect x="${at + 7 * unit}" y="${at + 13 * unit}" width="${18 * unit}" height="${6 * unit}" fill="#fff"/>`,
    '</svg>',
  ].join('');
}

// The payment text of a quote, from its final fields as the DFX API builds it (generateQRCode of
// src/subdomains/core/buy-crypto/routes/buy/buy.service.ts in DFXswiss/backend): the Swiss QR bill's SPC text for
// CHF, and for every other currency the GiroCode text of PdfUtil.generateGiroCode with that currency in its amount
// line. The remittance line is the quote's own, empty where the quote names none (a personal IBAN).
function paymentText(quote: {
  amount: number;
  currency: { name: string };
  iban: string;
  bic?: string;
  name?: string;
  remittanceInfo?: string;
}): string {
  const value = quote.amount.toFixed(2);
  const remittance = quote.remittanceInfo ?? '';
  const iban = quote.iban;
  if (quote.currency.name !== 'CHF') {
    return [
      'BCD',
      '002',
      '1',
      'SCT',
      quote.bic ?? '',
      quote.name ?? '',
      iban,
      `${quote.currency.name}${value}`,
      '',
      '',
      remittance,
    ].join('\n');
  }
  return [
    'SPC',
    '0200',
    '1',
    iban,
    'S',
    'DFX AG',
    'Bahnhofstrasse',
    '7',
    '6300',
    'Zug',
    'CH',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    value,
    'CHF',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    'NON',
    '',
    remittance,
    'EPD',
  ].join('\n');
}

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
    // The capabilities the wallet's buy reads instead of the KYC level, as the API derives them
    // (src/subdomains/generic/user/models/user-data/customer-kyc-access.ts of DFXswiss/backend: a personal IBAN from
    // level 50, the screening notice below level 30, the limit request from level 50 and the link to a verified account
    // exactly at level 0), so every scenario shows what it showed before.
    capabilities: {
      canRequestPersonalIban: kycLevel >= 50,
      screeningNoticeRequired: kycLevel < 30,
      requestLimitIncrease: kycLevel >= 50 ? { available: true } : { available: false, missingPrerequisite: 'Kyc' },
      canLinkVerifiedAccount: kycLevel === 0,
    },
    tradingLimit: { limit: 50000, period: 'Month' },
    disabledAddresses: [],
  };
}

// The account's existing Yapeal IBAN of the `personal` scenario, a placeholder of zeros.
const YAPEAL_ROW = {
  id: 1,
  iban: 'CH0000000000000000001',
  currency: 'CHF',
  bank: 'Yapeal',
  active: true,
  acceptsPayments: true,
  status: 'Active',
};

// The collection account the `collection` scenario's Bank Frick quote names (collectionAccount of the DFX API's buy
// quote), an invented IBAN of the placeholder form.
const COLLECTION_ACCOUNT = {
  iban: 'CH0000000000000000002',
  bic: 'XXXXCHZZ',
  bank: 'Collection Bank',
  sepaInstant: false,
};

const FEES = { rate: 0.0099, fixed: 0, min: 0, dfx: 0.99, bank: 0, network: 0.45, total: 1.44, platform: 0 };

// A buy quote of `amount` in `currency` for regtest BTC, its bank details placeholders of zeros.
export function buyQuote(amount: number, currency: QuoteCurrency, overrides: Record<string, unknown> = {}) {
  const fiat = currency === 'CHF' ? CHF : EUR;
  const exchangeRate = currency === 'CHF' ? 86420.5 : 92150;
  const estimatedAmount = Math.max(amount - FEES.total, 0) / exchangeRate;
  const iban = currency === 'CHF' ? 'CH0000000000000000000' : 'LI0000000000000000000';
  const quote = {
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
    iban,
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
    isValid: true,
    ...overrides,
  };
  // The payment request from the final fields of the quote (its IBAN, BIC, remittance info and currency after the
  // overrides), and only where the DFX API sends one: for a valid quote or a provisional approval (buy.service.ts:563).
  // CHF: the Swiss QR bill's code as an SVG; every other currency: the GiroCode text the app draws itself.
  const text = paymentText(quote as Parameters<typeof paymentText>[0]);
  const requested = quote.isValid !== false || overrides.provisionalApproval === true;
  const paymentRequest = !requested ? undefined : quote.currency.name === 'CHF' ? swissQrSvg(text) : text;
  return 'paymentRequest' in overrides ? quote : { ...quote, paymentRequest };
}

// The currencies of GET /v1/fiat where the account's own currency CHF offers no personal IBAN
// (`personalIbanAvailable: false`) and EUR does: a link's Bank Frick selector does not apply to the CHF the buy starts
// with, and the notice names EUR, the API's list.
export const CHF_WITHOUT_PERSONAL_IBAN = [{ ...CHF, personalIbanAvailable: false }, EUR];

// Holds an answer of the DFX API back until its promise ends, so one page passes through its waiting states in turn.
export interface TradeHold {
  signIn?: Promise<void>;
  quote?: Promise<void>;
}

/**
 * Answers the DFX API of the wallet's bank purchase. Registered after the wallet's own routes, so it answers first;
 * the wallet's own calls go on to them (`fallback`). Every other DFX API call is recorded and answered 404.
 */
export async function installBuyRoutes(
  page: Page,
  scenario: BuyScenario,
  { kycLevel = 50, fiat = [CHF, EUR], hold }: { kycLevel?: number; fiat?: unknown[]; hold?: TradeHold } = {},
): Promise<string[]> {
  const unexpected: string[] = [];
  let address = '';
  // The confirmations asked so far (`confirm-paused-unknown` lets the first get no answer).
  let confirmations = 0;
  await page.route(/\/v[12]\//, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path.startsWith('/v1/wallet/')) return route.fallback();
    if (method === 'GET' && path === '/v1/auth/signMessage') {
      if (scenario === 'signin-wait') return; // never answered: the page keeps connecting
      if (scenario === 'signin-failed') {
        return fulfillJson(route, { statusCode: 503, message: 'Service Unavailable' }, 503);
      }
      await hold?.signIn;
      address = url.searchParams.get('address') ?? '';
      return fulfillJson(route, { message: `${LOGIN_TEXT}${address}`, blockchains: ['BitcoinRegtest'] });
    }
    if (method === 'POST' && path === '/v1/auth') {
      const body = (request.postDataJSON() ?? {}) as { address?: string };
      return fulfillJson(route, { accessToken: unsignedToken(body.address ?? address) }, 201);
    }
    if (method === 'GET' && path === '/v2/user') return fulfillJson(route, dfxUser(address, kycLevel));
    if (method === 'GET' && path === '/v1/asset') {
      // `catalog`: the asset list of the DFX API does not come (no answer; a refusal ends in an uncaught error of the
      // app's asset context, outside the wallet buy).
      if (scenario === 'catalog') return;
      return fulfillJson(route, [BTC_REGTEST]);
    }
    if (method === 'GET' && path === '/v1/fiat') {
      return fulfillJson(route, fiat);
    }
    if (method === 'GET' && path === '/v1/bankAccount') return fulfillJson(route, []);
    if (method === 'GET' && path === '/v1/buy/personalIban') {
      // `provider-pending`: the rows never answer, so the choice of the provider stays open.
      if (scenario === 'provider-pending') return;
      const withYapeal =
        scenario === 'personal' ||
        scenario === 'personal-refused' ||
        scenario === 'switch-wait' ||
        scenario === 'unverified' ||
        scenario === 'collection';
      return fulfillJson(route, withYapeal ? [YAPEAL_ROW] : []);
    }
    if (method === 'POST' && path === '/v1/log/clientError') return route.fulfill({ status: 204, body: '' });
    if (method === 'PUT' && path === '/v1/buy/paymentInfos') {
      const body = (request.postDataJSON() ?? {}) as {
        amount?: number;
        currency?: { name?: string };
        personalIbanProvider?: string;
      };
      const currency: QuoteCurrency = body.currency?.name === 'EUR' ? 'EUR' : 'CHF';
      const amount = body.amount ?? 100;
      // `unverified`: the automatic Bank Frick request is answered with the collection account (no personal IBAN).
      if (scenario === 'unverified' && body.personalIbanProvider === 'Frick') {
        return fulfillJson(route, buyQuote(amount, currency, { isPersonalIban: false, bank: 'Bank Frick' }));
      }
      // `personal-refused`: the API refuses the quote for Bank Frick with 400 and the code KycRequired, as its
      // collectionAccountOrThrow does for an account below KYC 50 (buy.service.ts of DFXswiss/backend); the quote
      // without a personal IBAN then names the collection account, as the API answers for an account that gets no
      // personal IBAN: `isPersonalIban` false, its remittance info, an IBAN placeholder of zeros (below).
      if (scenario === 'personal-refused' && body.personalIbanProvider === 'Frick') {
        return fulfillJson(route, { statusCode: 400, code: 'KycRequired', message: 'KycRequired' }, 400);
      }
      if (scenario === 'loading') return; // never answered: the offer keeps loading
      await hold?.quote;
      if (scenario === 'dfx') return fulfillJson(route, { statusCode: 503, message: 'Service Unavailable' }, 503);
      if (scenario === 'expired') return fulfillJson(route, { statusCode: 401, message: 'Unauthorized' }, 401);
      // The limits of the quote (10 to 50 000): an amount outside them is refused with its limit.
      if (amount < 10) return fulfillJson(route, buyQuote(amount, currency, { error: 'AmountTooLow', isValid: false }));
      if (amount > 50000) {
        return fulfillJson(route, buyQuote(amount, currency, { error: 'AmountTooHigh', isValid: false }));
      }
      if (scenario === 'incomplete') return fulfillJson(route, buyQuote(amount, currency, { iban: '' }));
      // `switch-wait`: the quote of the legacy Yapeal IBAN never answers, so the transfer keeps waiting for it.
      if (scenario === 'switch-wait' && body.personalIbanProvider === 'Yapeal') return;
      // `personal-refused` without a provider: the collection account, as for `unverified`.
      if (scenario === 'personal-refused') {
        return fulfillJson(route, buyQuote(amount, currency, { isPersonalIban: false, bank: 'Bank Frick' }));
      }
      if (scenario === 'personal' || scenario === 'switch-wait') {
        // Bank Frick when the wallet asks for it, the account's Yapeal IBAN otherwise; both placeholders of zeros.
        const frick = body.personalIbanProvider === 'Frick';
        return fulfillJson(
          route,
          buyQuote(amount, currency, {
            isPersonalIban: true,
            bank: frick ? 'Bank Frick' : 'Yapeal',
            iban: frick ? 'LI0000000000000000000' : YAPEAL_ROW.iban,
            bic: frick ? 'XXXXLI22' : 'XXXXCHZZ',
            remittanceInfo: undefined,
          }),
        );
      }
      if (scenario === 'collection') {
        // Bank Frick when the wallet asks for it, with its remittance info, the collection account and that account's
        // own payment request (from the same fields with the collection IBAN); the account's Yapeal IBAN otherwise.
        if (body.personalIbanProvider !== 'Frick') {
          return fulfillJson(
            route,
            buyQuote(amount, currency, {
              isPersonalIban: true,
              bank: 'Yapeal',
              iban: YAPEAL_ROW.iban,
              remittanceInfo: undefined,
            }),
          );
        }
        const quote = buyQuote(amount, currency, {
          isPersonalIban: true,
          bank: 'Bank Frick',
          iban: 'LI0000000000000000000',
          bic: 'XXXXLI22',
        });
        const text = paymentText({ ...quote, iban: COLLECTION_ACCOUNT.iban, bic: COLLECTION_ACCOUNT.bic });
        return fulfillJson(route, {
          ...quote,
          collectionAccount: COLLECTION_ACCOUNT,
          collectionPaymentRequest: currency === 'CHF' ? swissQrSvg(text) : text,
        });
      }
      if (scenario === 'kyc')
        return fulfillJson(route, buyQuote(amount, currency, { error: 'KycRequired', isValid: false }));
      if (scenario === 'trading')
        return fulfillJson(route, buyQuote(amount, currency, { error: 'TradingNotAllowed', isValid: false }));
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
      if (scenario === 'confirm-hang') return; // never answered: the result stays unknown
      confirmations += 1;
      if (scenario === 'confirm-paused-unknown' && confirmations === 1) return; // no answer: the result is unknown
      if (scenario === 'confirm-paused' || scenario === 'confirm-paused-unknown') {
        // Buying is paused (CheckTransactionsAvailable of the DFX API): its 503 with the code and message it sends.
        return fulfillJson(
          route,
          {
            statusCode: 503,
            code: 'TRANSACTIONS_PAUSED',
            message: 'Transactions are temporarily paused. Your account, KYC and support remain available.',
          },
          503,
        );
      }
      if (scenario === 'confirm-error') {
        return fulfillJson(route, { statusCode: 500, message: 'Internal server error' }, 500);
      }
      if (scenario === 'earlier') {
        // The 409 of a quote confirmed already, with its typed code (confirmBuy of DFXswiss/backend); the wallet reads
        // the code, never the message.
        return fulfillJson(
          route,
          {
            statusCode: 409,
            code: 'TRANSACTION_REQUEST_ALREADY_CONFIRMED',
            message: 'Transaction request is already confirmed',
          },
          409,
        );
      }
      if (scenario === 'dead') {
        return fulfillJson(route, { statusCode: 400, message: 'Transaction request is expired' }, 400);
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '' });
    }
    unexpected.push(`${method} ${path}`);
    return fulfillJson(route, { statusCode: 404, message: 'No fixture' }, 404);
  });
  return unexpected;
}

/**
 * GET /v1/wallet/config answers a server error once the passkey was registered: the sign-in had its config (the wallet
 * package reads it before register/finish), the desk's own read of it fails (as failConfigAfterSignIn of
 * passkey-expert-mode.spec.ts).
 */
async function failConfigAfterRegistration(page: Page): Promise<void> {
  let registered = false;
  await page.route(
    (url) => url.pathname.endsWith('/register/finish'),
    (route) => {
      registered = true;
      return route.fallback();
    },
  );
  await page.route(
    (url) => url.pathname.endsWith('/wallet/config'),
    (route) =>
      registered && route.request().method() === 'GET'
        ? fulfillJson(route, { statusCode: 500, message: 'Internal server error' }, 500)
        : route.fallback(),
  );
}

/**
 * Opens the fixture wallet, then /wallet/buy by an in-app navigation, as the wallet's tile makes it: the wallet stays
 * unlocked and signs in to DFX against the routes above.
 */
export async function openWalletBuy(
  page: Page,
  scenario: BuyScenario,
  options: { kycLevel?: number; form?: boolean; search?: string; fiat?: unknown[]; hold?: TradeHold } = {},
): Promise<string[]> {
  // The app loads its currencies at the start: the buy offers CHF and EUR (`fiat`: the same two with other flags).
  await openDesk(page, 'unlocked', true, {}, options.fiat ?? [CHF, EUR]);
  if (scenario === 'config-failed') await failConfigAfterRegistration(page);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  const unexpected = await installBuyRoutes(page, scenario, options);
  // A sign-in that fails every time: the page's clock passes the waits of its repeated read (read-repeats.ts).
  const passRepeats = scenario === 'signin-failed' ? await readRepeats(page, '/v1/auth/signMessage') : undefined;
  // `search`: the query of the link the page opens with (a personal IBAN selector).
  await page.evaluate((search) => {
    window.history.pushState({}, '', `/wallet/buy${search}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, options.search ?? '');
  await passRepeats?.(page.getByTestId('passkey-trade-dfx'));
  // `form: false`: a state before the form (the catalog that does not come).
  if (options.form !== false) await expect(page.getByTestId('wallet-buy-form')).toBeVisible({ timeout: 30_000 });
  return unexpected;
}
