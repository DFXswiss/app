import { expect, type Page, type Route } from '@playwright/test';
import { BTC, CHF, EUR } from './handbook-api-fixtures';
import { fulfillJson, openDesk, registerThroughGuidance, WALLET_NETWORK_IDS, walletNetworks } from './passkey-wallet';

/**
 * The swap page of the DFX Web Wallet (/wallet/swap, wallet-api's feature dfxSwap) for the visual gate. Every answer is
 * a synthetic fixture (docs/test-architecture.md, "The wallet swap visuals answer the DFX API and wallet-api
 * themselves"): wallet-api's swap assets (`GET /v1/wallet/swap/assets`) name one source, the wallet's Lightning Bitcoin,
 * and one target, its Bitcoin Onchain; the DFX API answers the wallet's login, the user, the catalogues and the swap
 * order (`PUT /v1/swap/paymentInfos`). The Spark session is a scripted one (window.__dfxHandbookSpark, passkey-spark.tsx).
 * A green run proves the screens' layout and states, not a rate, a fee, an invoice or a payment of the real services.
 */

// The local API's login text (as wallet-sell-fixtures.ts).
const LOGIN_TEXT =
  '[loc]_By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_';

const BTC_REGTEST = { ...BTC, id: 334, uniqueName: 'BitcoinRegtest/BTC', blockchain: 'BitcoinRegtest' };
const BTC_LIGHTNING = { ...BTC, id: 335, uniqueName: 'Lightning/BTC', blockchain: 'Lightning' };

const SWAP_ASSETS = {
  updated: '2026-12-30T09:00:00.000Z',
  sources: [{ assetId: 'Spark:BTC', networkId: 'Lightning', dfxAssetId: BTC_LIGHTNING.id, payment: 'lightning' }],
  targets: [
    { assetId: 'BitcoinRegtest:BTC', networkId: 'BitcoinRegtest', dfxAssetId: BTC_REGTEST.id, login: 'bitcoin' },
  ],
};

// The scripted Lightning balance, and an amount of it that can be swapped.
const LIGHTNING_SATS = 21000;
export const SWAP_PAYABLE = '0.0002';

// A placeholder of an invoice; the scripted session names the same one in its prepared payment.
const INVOICE = `lnbcrt200u1p${'5qqqsyqcyq5rqwzqfqqqsyqcyq'.repeat(9)}`;

// What the order answers: an offer, the amount below the minimum, a verification first, a trading limit, DFX
// unreachable, a refusal of DFX, an offer that runs out at once, or no answer at all.
export type SwapScenario = 'ok' | 'min' | 'kyc' | 'limit' | 'dfx' | 'refused' | 'expiring' | 'loading';

export interface SwapFixture {
  scenario?: SwapScenario;
  // How the scripted Lightning payment ends after the confirmation.
  payment?: 'published' | 'failed';
  // wallet-api's feature; without it the config reports the switch as off.
  feature?: boolean;
  // wallet-api names no asset to swap.
  noPair?: boolean;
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

function dfxUser(address: string): Record<string, unknown> {
  const active = { address, wallet: 'DFX', blockchains: ['BitcoinRegtest'], isCustody: false };
  return {
    id: 17,
    accountId: 7,
    activeAddress: active,
    addresses: [active],
    mail: 'wallet-swap-flow@example.com',
    currency: CHF,
    language: { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
    kyc: { level: 50, status: 'Completed', hash: '', dataComplete: true },
    capabilities: { canRequestPersonalIban: true, screeningNoticeRequired: false },
    tradingLimit: { limit: 50000, period: 'Month' },
    disabledAddresses: [],
  };
}

// An order of `amount` BTC over Lightning, its fees in the asset given.
function swapOrder(amount: number, lifeMs: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const round = (value: number) => Number(value.toFixed(8));
  const dfx = round(amount * 0.0099);
  const network = 0.0000005;
  const total = round(dfx + network);
  const fees = { rate: 0.0099, fixed: 0, min: 0, dfx, bank: 0, bankFixed: 0, bankVariable: 0, network, total };
  return {
    id: 816,
    uid: 'W0000000000000000',
    timestamp: '2026-12-30T09:00:00.000Z',
    routeId: 44,
    depositAddress: 'LNURL000000000000000000',
    paymentRequest: INVOICE,
    fees: { ...fees, platform: 0 },
    feesTarget: { ...fees, platform: 0 },
    minVolume: 0.0001,
    maxVolume: 0.1,
    minVolumeTarget: 0.0001,
    maxVolumeTarget: 0.1,
    amount,
    sourceAsset: BTC_LIGHTNING,
    targetAsset: BTC_REGTEST,
    exchangeRate: 1,
    rate: 1,
    exactPrice: true,
    priceSteps: [],
    estimatedAmount: round(Math.max(amount - total, 0)),
    isValid: true,
    expiryDate: new Date(Date.now() + lifeMs).toISOString(),
    ...overrides,
  };
}

// The scripted Spark session: running, with a balance; a send is prepared for exactly the invoice it is given, waits for
// the confirmation and ends as `payment` says.
async function installLightning(page: Page, payment: 'published' | 'failed'): Promise<void> {
  await page.addInitScript(
    ({ sats, end }) => {
      const sendId = '8a1e4c0d-5b7f-4f43-b1de-6c2a9d7e0b22';
      const clientRequestId = '3f2b0c9e-6d55-4c57-9a55-0d1f6f1f2a01';
      const amountSat = 20000;
      const feeSat = 12;
      (window as unknown as { __dfxHandbookSpark?: unknown }).__dfxHandbookSpark = {
        sessionState: { status: 'running', attempt: 0 },
        on: () => () => undefined,
        state: () =>
          Promise.resolve({
            session: null,
            wallet: { status: 'idle', errorCode: null, balanceSats: sats, syncedAt: '2026-12-01T10:00:00.000Z' },
          }),
        payments: () => Promise.resolve({ payments: [] }),
        sends: () => Promise.resolve({ sends: [] }),
        declineSend: (id: string) => Promise.resolve({ id, status: 'refused' }),
        followSend: () => new Promise(() => undefined),
        receive: () => new Promise(() => undefined),
        send: async (
          request: { destination?: string },
          confirm: (prepared: unknown, approval: { passkeyRequired: boolean; approve: () => void }) => Promise<unknown>,
          options: { onProgress: (progress: unknown) => void },
        ) => {
          options.onProgress({ stage: 'preparing', clientRequestId, sendId });
          const yes = await confirm(
            {
              id: sendId,
              clientRequestId,
              destination: { kind: 'bolt11', invoice: request.destination },
              amountSat,
              feeSat,
              totalSat: amountSat + feeSat,
              swapSats: null,
              amountFiat: null,
              rate: null,
              invoiceExpiresAt: '2099-01-01T00:00:00.000Z',
              expiresAt: '2099-01-01T00:00:00.000Z',
              renewals: 0,
              lnurl: null,
            },
            { passkeyRequired: false, approve: () => undefined },
          );
          if (yes === false) return new Promise(() => undefined);
          options.onProgress({ stage: 'signing', clientRequestId, sendId });
          return {
            send: { id: sendId, amountSat, feeSat, errorCode: null },
            outcome: end,
            final: true,
            mayPayAgain: end === 'failed',
          };
        },
      };
    },
    { sats: LIGHTNING_SATS, end: payment },
  );
}

async function answerOrder(route: Route, scenario: SwapScenario): Promise<void> {
  const { amount = 0 } = (route.request().postDataJSON() ?? {}) as { amount?: number };
  switch (scenario) {
    case 'loading':
      return; // never answered: the offer keeps loading
    case 'dfx':
      return fulfillJson(route, { statusCode: 503, message: 'Service Unavailable' }, 503);
    case 'refused':
      return fulfillJson(route, { statusCode: 400, message: 'Asset not sellable' }, 400);
    case 'min':
      return fulfillJson(route, swapOrder(amount, 900_000, { error: 'AmountTooLow', isValid: false }));
    case 'kyc':
      return fulfillJson(route, swapOrder(amount, 900_000, { error: 'KycRequired', isValid: false }));
    case 'limit':
      return fulfillJson(route, swapOrder(amount, 900_000, { error: 'LimitExceeded', isValid: false }));
    case 'expiring':
      return fulfillJson(route, swapOrder(amount, 4_000));
    default:
      return fulfillJson(route, swapOrder(amount, 900_000));
  }
}

export interface SwapRequests {
  // How often the page asked wallet-api for the swap assets and the DFX API for an order.
  assets: number;
  orders: Record<string, unknown>[];
  // Calls of the DFX API without a fixture: the page makes none.
  unexpected: string[];
}

/** Opens the fixture wallet with its Lightning balance at its home. */
export async function openSwapWallet(page: Page, fixture: SwapFixture = {}): Promise<SwapRequests> {
  const { scenario = 'ok', payment = 'published', feature = true, noPair = false } = fixture;
  const requests: SwapRequests = { assets: 0, orders: [], unexpected: [] };
  // The wallet stores its Spark address when it opens (once by the sign-in, once by the desk): a picture waits for it.
  let stored = 0;
  page.on('requestfinished', (request) => {
    if (request.method() !== 'PUT' || !new URL(request.url()).pathname.endsWith('/wallet/addresses')) return;
    if ((request.postData() ?? '').includes('"spark"')) stored += 1;
  });
  await installLightning(page, payment);
  await openDesk(
    page,
    'unlocked',
    true,
    {
      portfolio: 'lightning',
      sparkAccount: true,
      config: {
        families: { bitcoin: true, evm: false, spark: true },
        sparkNetwork: 'regtest',
        networks: walletNetworks(...WALLET_NETWORK_IDS),
        // The swap needs the asset registry too, which names the assets of a pair.
        features: { transactionPasskeyConfirmation: true, assetList: true, dfxSwap: feature },
      },
    },
    [CHF, EUR],
  );
  await page.route('**/v1/wallet/swap/assets', (route) => {
    requests.assets += 1;
    if (!feature) return fulfillJson(route, { statusCode: 403, code: 'WalletFeatureDisabled' }, 403);
    return fulfillJson(route, noPair ? { ...SWAP_ASSETS, sources: [], targets: [] } : SWAP_ASSETS);
  });
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await expect.poll(() => stored, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);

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
    if (method === 'GET' && path === '/v2/user') return fulfillJson(route, dfxUser(address));
    if (method === 'GET' && path === '/v1/asset') return fulfillJson(route, [BTC_REGTEST, BTC_LIGHTNING]);
    if (method === 'GET' && path === '/v1/fiat') return fulfillJson(route, [CHF, EUR]);
    if (method === 'GET' && path === '/v1/bankAccount') return fulfillJson(route, []);
    if (method === 'POST' && path === '/v1/log/clientError') return route.fulfill({ status: 204, body: '' });
    if (method === 'PUT' && path === '/v1/swap/paymentInfos') {
      requests.orders.push((request.postDataJSON() ?? {}) as Record<string, unknown>);
      return answerOrder(route, scenario);
    }
    requests.unexpected.push(`${method} ${path}`);
    return fulfillJson(route, { statusCode: 404, message: 'No fixture' }, 404);
  });
  return requests;
}

/** Opens a path of the wallet without a reload, so the wallet stays unlocked. */
export async function goInWallet(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

/** Opens the swap page by its entry on the wallet's home. */
export async function openWalletSwap(page: Page, fixture: SwapFixture = {}): Promise<SwapRequests> {
  const requests = await openSwapWallet(page, fixture);
  await page.getByTestId('passkey-swap-entry').getByRole('button', { name: /Swap/ }).click();
  await expect(page.getByTestId('wallet-swap-form')).toBeVisible({ timeout: 30_000 });
  return requests;
}
