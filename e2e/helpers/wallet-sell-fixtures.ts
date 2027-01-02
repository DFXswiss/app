import { expect, type Page, type Route } from '@playwright/test';
import { BTC, CHF, EUR } from './handbook-api-fixtures';
import {
  deskAccountAnswer,
  deskOutgoing,
  fulfillJson,
  openDesk,
  registerThroughGuidance,
  SEND_DESTINATION,
  type DeskRouteOptions,
} from './passkey-wallet';
import { readRepeats } from './read-repeats';
import type { TradeHold } from './wallet-buy-fixtures';

/**
 * The DFX API as the DFX Web Wallet's own sale (/wallet/sell, switch walletSellFlow) asks it, for the visual gate and
 * the handbook. Every answer is a synthetic fixture shaped like the DFX API's answer (docs/test-architecture.md, "The
 * wallet sell flow visuals answer the DFX API themselves"): the wallet's DFX login, the user, the fiat and asset
 * catalogues, the account's bank accounts, the sell quote (`PUT /v1/sell/paymentInfos`) and its exact price. The bank
 * accounts are placeholders of zeros, the figures invented for the picture. wallet-api is the fixture wallet of
 * passkey-wallet.ts, which prepares and accepts a payment of SEND_AMOUNT sats (0.0005 BTC) to SEND_DESTINATION, the
 * deposit address of the quote here. A green run proves the screens' layout and states, not what the real API and
 * wallet-api answer: that is the full-stack case in e2e-stack/specs/passkey-wallet.spec.ts.
 */

/**
 * The runtime switch-off of walletSellFlow (`window.__dfxWalletSellFlowOff`, walletSellFlowOn of
 * src/components/home/wallet/passkey-sell-switch.ts), set before the page loads: /wallet/sell then is the app's sell
 * form in the page, as a build with the switch off has it. Only a development build and a
 * build of the test switch set read it. The cases of the app's sell form in the wallet page call it, and so prove that
 * the page is unchanged with the switch off.
 */
export async function switchSellFlowOff(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __dfxWalletSellFlowOff?: boolean }).__dfxWalletSellFlowOff = true;
  });
}

// The local API's login text (prefix `[loc]_` of @dfx.swiss/wallet's SIGN_MESSAGE_PREFIX, its `general` template).
const LOGIN_TEXT =
  '[loc]_By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_';

export const BTC_REGTEST = { ...BTC, id: 334, uniqueName: 'BitcoinRegtest/BTC', blockchain: 'BitcoinRegtest' };

// The amount the fixture wallet can pay (SEND_AMOUNT sats of passkey-wallet.ts).
export const SELL_PAYABLE = '0.0005';

// Bank accounts of placeholders of zeros.
export const SELL_ACCOUNTS = [
  { id: 1, iban: 'CH0000000000000000000', label: 'Main account', active: true, default: true, preferredCurrency: CHF },
  { id: 2, iban: 'DE00000000000000000000', label: 'Current account', active: true, default: false },
];

// What the quote answers: an offer, the amount below the minimum, a verification first, a trading limit, DFX
// unreachable, a refusal of DFX, or no answer at all; the account without a bank account, or with lists that do not
// load; and a chain DFX sells nothing on. (A refused login is no state of the page: the app ends the DFX session at a
// 401 and the wallet shows its login, so wallet-sell-flow.test.tsx covers that notice.)
// `signinFailed`: the wallet's DFX sign-in on /wallet/sell is answered 503, before any form.
export type SellScenario =
  | 'ok'
  | 'min'
  | 'kyc'
  | 'limit'
  | 'dfx'
  | 'refused'
  | 'loading'
  | 'noAccount'
  | 'listsFailed'
  | 'unavailable'
  | 'signinFailed';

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
    mail: 'wallet-sell-flow@example.com',
    currency: CHF,
    language: { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
    kyc: { level: kycLevel, status: 'Completed', hash: '', dataComplete: true },
    // The capabilities the wallet reads instead of the KYC level, as the API derives them (customer-kyc-access.ts of
    // DFXswiss/backend: the screening notice below level 30, the limit request from level 50 and the link to a verified
    // account exactly at level 0), as the fixtures of the wallet's bank purchase.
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

// A sell quote of `amount` BTC paid out in `currency`, its deposit the fixture wallet's payment destination. Rate, fees
// and payout all follow `price`, so a quote at another price is consistent in itself.
export function sellQuote(
  amount: number,
  currency: 'CHF' | 'EUR',
  overrides: Record<string, unknown> = {},
  price = currency === 'CHF' ? 86420.5 : 92150,
) {
  const fiat = currency === 'CHF' ? CHF : EUR;
  const gross = amount * price;
  const dfx = Number((gross * 0.0099).toFixed(2));
  const total = Number((dfx + 0.61).toFixed(2));
  const fees = { rate: 0.0099, fixed: 0, min: 0, dfx, bank: 0, network: 0.61, total, platform: 0 };
  return {
    id: 815,
    uid: 'S0000000000000000',
    timestamp: '2026-12-17T09:00:00.000Z',
    routeId: 43,
    depositAddress: SEND_DESTINATION,
    blockchain: 'BitcoinRegtest',
    fees,
    feesTarget: fees,
    minVolume: 0.0001,
    maxVolume: 10,
    minVolumeTarget: 10,
    maxVolumeTarget: 500000,
    amount,
    asset: BTC_REGTEST,
    currency: fiat,
    exchangeRate: 1 / price,
    rate: amount / Math.max(gross - fees.total, 1e-12),
    priceSteps: [],
    exactPrice: true,
    estimatedAmount: Number(Math.max(gross - fees.total, 0).toFixed(2)),
    beneficiary: { iban: 'CH0000000000000000000', name: 'Wallet Visual' },
    isValid: true,
    ...overrides,
  };
}

/**
 * Answers the DFX API of the wallet's sale, and wallet-api's account answer once the sale was submitted (its outgoing
 * row, so the confirmation names the payment's state). Registered after the wallet's own routes, so it answers first;
 * the wallet's other calls go on to them (`fallback`). Every other DFX API call is recorded and answered 404.
 */
export async function installSellRoutes(
  page: Page,
  scenario: SellScenario,
  { kycLevel = 50, sentRow = {}, hold }: Pick<WalletSellOptions, 'kycLevel' | 'sentRow' | 'hold'> = {},
): Promise<string[]> {
  const unexpected: string[] = [];
  let address = '';
  let sent = '';
  page.on('response', async (response) => {
    if (!response.url().endsWith('/bitcoin/BitcoinRegtest/submit') || !response.ok()) return;
    sent = String(((await response.json().catch(() => ({}))) as { txid?: string }).txid ?? '');
  });
  await page.route(/\/v[12]\//, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/account') && sent) {
      const row = { ...deskOutgoing(sent, 'broadcast'), ...sentRow, txid: sent };
      return fulfillJson(route, deskAccountAnswer(request.postData(), { outgoing: [row] }));
    }
    if (path.startsWith('/v1/wallet/')) return route.fallback();
    if (method === 'GET' && path === '/v1/auth/signMessage') {
      if (scenario === 'signinFailed') {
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
    if (method === 'GET' && path === '/v1/asset')
      return fulfillJson(route, [{ ...BTC_REGTEST, sellable: scenario !== 'unavailable' }]);
    if (method === 'GET' && path === '/v1/fiat') return fulfillJson(route, [CHF, EUR]);
    if (method === 'GET' && path === '/v1/bankAccount') {
      if (scenario === 'listsFailed') return fulfillJson(route, { statusCode: 503, message: 'Unavailable' }, 503);
      return fulfillJson(route, scenario === 'noAccount' ? [] : SELL_ACCOUNTS);
    }
    if (method === 'PUT' && /^\/v1\/bankAccount\/\d+$/.test(path)) {
      const id = Number(path.split('/').pop());
      return fulfillJson(route, SELL_ACCOUNTS.find((account) => account.id === id) ?? SELL_ACCOUNTS[0]);
    }
    if (path === '/v1/sell/address-check') return fulfillJson(route, { result: 'Ok' });
    if (method === 'POST' && path === '/v1/log/clientError') return route.fulfill({ status: 204, body: '' });
    if (method === 'PUT' && path === '/v1/sell/paymentInfos') {
      const body = (request.postDataJSON() ?? {}) as { amount?: number; currency?: { name?: string } };
      const currency = body.currency?.name === 'EUR' ? 'EUR' : 'CHF';
      const amount = body.amount ?? 0.001;
      if (scenario === 'loading') return; // never answered: the offer keeps loading
      await hold?.quote;
      if (scenario === 'dfx') return fulfillJson(route, { statusCode: 503, message: 'Service Unavailable' }, 503);
      if (scenario === 'refused') return fulfillJson(route, { statusCode: 400, message: 'Asset not sellable' }, 400);
      if (scenario === 'min')
        return fulfillJson(route, sellQuote(amount, currency, { error: 'AmountTooLow', isValid: false }));
      if (scenario === 'kyc')
        return fulfillJson(route, sellQuote(amount, currency, { error: 'KycRequired', isValid: false }));
      if (scenario === 'limit')
        return fulfillJson(route, sellQuote(amount, currency, { error: 'LimitExceeded', isValid: false }));
      return fulfillJson(route, sellQuote(amount, currency));
    }
    // A sale into the fiat balance (/wallet/fiat-balance), paid to the same deposit address.
    if (method === 'PUT' && path === '/v1/fiatBalance/sell') {
      const { id, depositAddress, blockchain, asset, amount, estimatedAmount } = sellQuote(Number(SELL_PAYABLE), 'CHF');
      const currency = { id: CHF.id, name: CHF.name };
      return fulfillJson(route, {
        id,
        depositAddress,
        blockchain,
        asset,
        amount,
        currency,
        estimatedAmount,
        isValid: true,
      });
    }
    unexpected.push(`${method} ${path}`);
    return fulfillJson(route, { statusCode: 404, message: 'No fixture' }, 404);
  });
  return unexpected;
}

// An in-app navigation, as the wallet's tiles make it: the wallet stays unlocked.
export async function navigateInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

export interface WalletSellOptions {
  kycLevel?: number;
  desk?: DeskRouteOptions;
  sentRow?: Record<string, unknown>;
  hold?: TradeHold;
  appForm?: boolean;
}

/**
 * Opens the fixture wallet, then /wallet/sell by an in-app navigation, and waits for no form: the wallet signs in to DFX
 * against the routes above. `desk` names how wallet-api answers the payment, `sentRow` the fields of its row in the
 * account answer after the submit; `appForm` opens the app's sell form in the page (switchSellFlowOff).
 */
export async function enterWalletSell(
  page: Page,
  scenario: SellScenario,
  options: WalletSellOptions = {},
): Promise<string[]> {
  if (options.appForm) await switchSellFlowOff(page);
  await openDesk(page, 'unlocked', true, { prepare: true, submit: 'ok', ...options.desk }, [CHF, EUR]);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  const unexpected = await installSellRoutes(page, scenario, options);
  // A sign-in that fails every time: the page's clock passes the waits of its repeated read (read-repeats.ts).
  const passRepeats = scenario === 'signinFailed' ? await readRepeats(page, '/v1/auth/signMessage') : undefined;
  await navigateInApp(page, '/wallet/sell');
  await passRepeats?.(page.getByTestId('passkey-trade-dfx'));
  return unexpected;
}

/** enterWalletSell, until the page shows what `scenario` names, or the app's sell form (`appForm`). */
export async function openWalletSell(
  page: Page,
  scenario: SellScenario,
  options: WalletSellOptions = {},
): Promise<string[]> {
  const unexpected = await enterWalletSell(page, scenario, options);
  if (options.appForm) {
    const amount = page.getByRole('region', { name: 'Sell' }).getByRole('spinbutton').first();
    await expect(amount).toBeVisible({ timeout: 30_000 });
    return unexpected;
  }
  const first =
    scenario === 'listsFailed'
      ? 'wallet-sell-load-failed'
      : scenario === 'unavailable'
        ? 'wallet-trade-unavailable'
        : scenario === 'signinFailed'
          ? 'passkey-trade-dfx'
          : options.hold?.signIn
            ? 'passkey-trade-pending-fit'
            : 'wallet-sell-form';
  await expect(page.getByTestId(first)).toBeVisible({ timeout: 30_000 });
  return unexpected;
}
