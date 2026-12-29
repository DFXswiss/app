import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { DESK_CREDENTIAL_BYTES, deskBase64Url, installDeskAuthenticator } from '../passkey-desk-authenticator';
import { installPasskeyBrandAssets } from './passkey-brand-assets';
import { portfolioRoute } from './passkey-portfolio';
import { receiveScan } from './passkey-wallet';

// The desk runs against wallet-api (front-api /v1/wallet/*). On localhost walletApiBitcoinNetwork()
// answers regtest, so every Bitcoin address the device derives from DESK_PRF_BYTES starts with bcrt1q.
export const BCRT1_ADDRESS = /^bcrt1q[023456789acdefghjklmnpqrstuvwxyz]{38}$/;
const WALLET_TOKEN = 'visual-wallet-token';

export type HistoryWindow = {
  __dfxUncaughtErrorEvents?: string[];
  __dfxHandbookShared?: ShareData;
  __dfxHandbookPasskeyBalance?: { chf: number; eur: number };
  // How often the page called __dfxHandbookPasskeySend (each call is one prepare).
  __dfxHandbookPasskeySendCount?: number;
  __dfxHandbookPasskeySend?: (
    input: {
      destination: string;
      amount: string;
      feeRate: 'fast' | 'normal' | 'slow' | { custom: number } | { ultra: number };
    },
    confirm: (review: {
      destination: string;
      amount: number;
      fee: number;
      feeRate: number;
      change: number;
    }) => Promise<boolean>,
  ) => Promise<{ txid: string }>;
  __dfxHandbookPasskeyAssets?: { name: string; amount: string; chf: number; eur: number; network?: string }[];
  __dfxHandbookPasskeyReceiveError?: 'evm' | 'bitcoin' | 'spark';
  __dfxHandbookPasskeyHistory?: {
    items: {
      type: 'buy' | 'sell' | 'swap' | 'send' | 'receive' | 'pay';
      title: string;
      date: string;
      amount: string;
      direction: 'in' | 'out';
      fiatValue: string;
      pending?: boolean;
    }[];
    hasMore: boolean;
    loadMore: () => Promise<void>;
  };
};

// Bootstrap calls are mocked so the login screen renders without a live API. The tile shots stub
// WebAuthn before navigation, so each variant settles on one platform report. The desk shots use a
// fixed in-page authenticator and fulfil the wallet-api routes (config, passkey, Bitcoin account and
// fees). They do not prove a real signature, a real wallet-api answer or a broadcast.

type DeskLanguage = {
  id: number;
  name: string;
  symbol: string;
  enable: boolean;
  foreignName?: string;
};

const LANGUAGES: DeskLanguage[] = [
  { id: 1, name: 'Deutsch', symbol: 'DE', enable: true },
  { id: 2, name: 'English', symbol: 'EN', enable: true },
  { id: 3, name: 'Français', symbol: 'FR', enable: true },
  { id: 4, name: 'Italiano', symbol: 'IT', enable: true },
];

export async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

export async function installLoginRoutes(page: Page, languages: DeskLanguage[] = LANGUAGES): Promise<void> {
  await page.route('https://geolocation-db.com/**', (route) => fulfillJson(route, { country_code: 'CH' }));

  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/v1/language') return fulfillJson(route, languages);
    if (request.method() === 'GET' && path === '/v1/fiat') {
      return fulfillJson(route, [{ id: 1, name: 'CHF', buyable: true, sellable: true }]);
    }
    if (request.method() === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
    if (request.method() === 'GET' && ['/v1/country', '/v1/asset', '/v1/bankAccount'].includes(path)) {
      return fulfillJson(route, []);
    }
    return fulfillJson(route, []);
  });

  await page.route('**/v2/**', async (route) => {
    // All account requests receive 401 so the login screen stays signed out.
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Unauthorized' }),
    });
  });
}

export async function stubPasskeyPlatform(page: Page, available: boolean): Promise<void> {
  await page.addInitScript((isAvailable) => {
    const flag = '__passkeyPlatformReady';
    if (!isAvailable) {
      try {
        Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: undefined });
      } catch {
        const credentials = navigator.credentials;
        if (credentials) {
          Object.defineProperty(credentials, 'create', { configurable: true, value: undefined });
          Object.defineProperty(credentials, 'get', { configurable: true, value: undefined });
        }
      }
      Object.defineProperty(window, flag, { configurable: true, value: true });
      return;
    }

    class PublicKeyCredential {
      static getClientCapabilities(): Promise<Record<string, boolean>> {
        Object.defineProperty(window, flag, { configurable: true, value: true });
        return Promise.resolve({ 'extension:prf': true });
      }
    }
    try {
      Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: PublicKeyCredential });
    } catch {
      const existing = window.PublicKeyCredential as { getClientCapabilities?: () => Promise<Record<string, boolean>> };
      if (existing) existing.getClientCapabilities = PublicKeyCredential.getClientCapabilities;
    }
    const create = () => Promise.resolve(null);
    const get = () => Promise.resolve(null);
    const credentials = navigator.credentials;
    if (credentials) {
      credentials.create = create as unknown as CredentialsContainer['create'];
      credentials.get = get as unknown as CredentialsContainer['get'];
    } else {
      Object.defineProperty(navigator, 'credentials', { configurable: true, value: { create, get } });
    }
  }, available);
}

export async function holdPasskeyPlatform(page: Page): Promise<void> {
  await page.addInitScript(() => {
    class PublicKeyCredential {
      static getClientCapabilities(): Promise<Record<string, boolean>> {
        return new Promise<Record<string, boolean>>(() => undefined);
      }
    }
    try {
      Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: PublicKeyCredential });
    } catch {
      const existing = window.PublicKeyCredential as {
        getClientCapabilities?: () => Promise<Record<string, boolean>>;
      };
      if (existing) existing.getClientCapabilities = PublicKeyCredential.getClientCapabilities;
    }
    const create = () => new Promise<null>(() => undefined);
    const get = () => new Promise<null>(() => undefined);
    const credentials = navigator.credentials;
    if (credentials) {
      credentials.create = create as unknown as CredentialsContainer['create'];
      credentials.get = get as unknown as CredentialsContainer['get'];
    } else {
      Object.defineProperty(navigator, 'credentials', { configurable: true, value: { create, get } });
    }
  });
}

export async function openLogin(page: Page): Promise<void> {
  await installLoginRoutes(page);
  await page.goto('/login?feature=Passkey&lang=en');
  await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible();
}

// /wallet with the answers of the login screen, for the views its platform check shows.
export async function openWalletPage(page: Page): Promise<void> {
  await installLoginRoutes(page);
  await page.goto('/wallet?feature=Passkey&lang=en');
}

export async function waitForPlatform(page: Page): Promise<void> {
  await page.waitForFunction(
    () => (window as unknown as { __passkeyPlatformReady?: boolean }).__passkeyPlatformReady === true,
  );
}

// /wallet opened directly, as a link or the home Wallet tile does: it opens the passkey prompt by itself (owner decision
// of 2026-12-26). The in-page authenticator refuses a prompt before the first click, so the wallet rests on the choice
// "Do you already have a DFX Web Wallet?"; the cases of the prompt itself are in passkey-login.spec.ts, "/wallet opened
// directly" and "/login/passkey".
export async function openWalletLogin(page: Page, query = ''): Promise<void> {
  await page.goto(`/wallet?feature=Passkey&lang=en${query}`);
}

export const DESK_CHALLENGE = {
  challengeId: '11111111-1111-4111-8111-111111111111',
  challenge: deskBase64Url(Array.from({ length: 32 }, (_, index) => index + 1)),
  rpId: 'localhost',
  timeout: 600000,
};

// The launch configuration: Bitcoin on-chain only. The app renders what GET /v1/wallet/config enables.
// wallet-api's feature portfolioHistory on, as the portfolio routes answer (portfolioRoute).
const BITCOIN_ONLY = {
  networks: {
    Bitcoin: true,
    BitcoinMutinynet: true,
    BitcoinTestnet4: true,
    BitcoinRegtest: true,
    Spark: true,
    Lightning: true,
    Ethereum: true,
    Waystone: true,
  },
  families: { bitcoin: true, evm: false, spark: false },
  features: { portfolioHistory: true },
};

// wallet-api session answer of register/finish and authenticate/finish (wallet session, not a DFX token).
const DESK_SESSION = { token: WALLET_TOKEN, credentialId: deskBase64Url(DESK_CREDENTIAL_BYTES) };

// `custom`: the bounds of a custom rate wallet-api answers while its feature customFeeRate is on; `nextBlock`: its
// next-block rate (feature nextBlockFee, the Ultra option of the app switch walletUltraFee). The real wide bound is 1000
// sat/vB; the mock answers 500, so that a rate above it (600) is refused at the field by the device, and one inside it
// from 400 on (installHandbookSend) by wallet-api's FeeRateOutOfRange.
export const DESK_CUSTOM_MAX = 500;
const DESK_FEES = {
  blockchain: 'BitcoinRegtest',
  source: 'fallback',
  unit: 'sat/vB',
  rates: { fast: 3, normal: 2, slow: 1 },
  custom: { min: 1, max: DESK_CUSTOM_MAX },
  nextBlock: 4,
};

// The fiat value wallet-api names for the account's 150 000 sats per currency (the SDK asks in lower
// case). The app shows it as it is and converts nothing. Placeholder values, not real prices.
export const DESK_FIAT: Record<string, number> = { chf: 120, eur: 105, usd: 135 };

// POST bitcoin/BitcoinRegtest/balance-history with { addresses, currency, period } (@dfx.swiss/core): two points,
// the last one holding the account's 150 000 sats, marked as a test value as wallet-api does for regtest. The
// wallet holds sats, so the desk never asks for the BTC price history and the spec does not answer it.
function deskBalanceHistory(body: string | null): Record<string, unknown> {
  let request: { currency?: unknown; period?: unknown } = {};
  try {
    request = JSON.parse(body ?? '{}') as typeof request;
  } catch {
    request = {};
  }
  const currency = typeof request.currency === 'string' ? request.currency.toLowerCase() : 'chf';
  return {
    blockchain: 'BitcoinRegtest',
    currency,
    period: typeof request.period === 'string' ? request.period : '1w',
    points: [
      { time: 1764201600, btc: '0', fiat: 0 },
      { time: 1764288000, btc: '150000', fiat: DESK_FIAT[currency] ?? DESK_FIAT.chf },
    ],
    complete: true,
    testValue: true,
  };
}

// POST /account echoes the asked addresses; the first one received 0.0015 BTC in one confirmed transaction.
function deskAccount(addresses: string[]): Record<string, unknown> {
  return {
    blockchain: 'BitcoinRegtest',
    tipHeight: 210,
    balance: { confirmed: 150000, unconfirmed: 0, total: 150000 },
    addresses: addresses.map((address, index) => ({
      address,
      confirmed: index === 0 ? 150000 : 0,
      unconfirmed: 0,
      total: index === 0 ? 150000 : 0,
      txCount: index === 0 ? 1 : 0,
      used: index === 0,
    })),
    utxos: [],
    history: [
      {
        txid: 'f'.repeat(64),
        confirmed: true,
        height: 205,
        time: 1764288000,
        confirmations: 6,
        netAmount: 150000,
        fee: 141,
        direction: 'incoming',
      },
    ],
    historyLimit: 50,
    historyComplete: true,
  };
}

function postedAddresses(raw: string | null): string[] {
  try {
    const body = JSON.parse(raw ?? '{}') as { addresses?: unknown };
    return Array.isArray(body.addresses)
      ? body.addresses.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

// The account answer for BitcoinSend.receiveAccount(): wallet-api's receive scan of the sent addresses (the first one
// is used), or the asked addresses as they are.
function deskAccountAnswer(raw: string | null): Record<string, unknown> {
  let sent: string[] | undefined;
  try {
    const body = JSON.parse(raw ?? '{}') as { receiveAddresses?: unknown };
    if (Array.isArray(body.receiveAddresses)) {
      sent = body.receiveAddresses.filter((item): item is string => typeof item === 'string');
    }
  } catch {
    sent = undefined;
  }
  if (!sent) return deskAccount(postedAddresses(raw));
  const scan = receiveScan(sent, 1);
  return {
    ...deskAccount(scan.watched),
    receiveIndex: scan.receiveIndex,
    receiveAddress: scan.receiveAddress,
    receiveAddressReused: scan.receiveAddressReused,
  };
}

// Every wallet-api route the desk calls, matched by path suffix so the spec does not pin the
// passkey route prefix of the SDK. The answers follow the wallet-api HTTP contract.
// `features`: the wallet features wallet-api names as on in its config (for example `emailPasswordLogin`); none by
// default, as in wallet-api's answer without them.
// `families`: the families wallet-api names instead of Bitcoin only (with `sparkNetwork` for the spark family).
async function installDeskRoutes(
  page: Page,
  features?: Record<string, boolean>,
  families?: { families: Record<string, boolean>; sparkNetwork?: string },
): Promise<void> {
  await page.route('**/v1/wallet/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (method === 'GET' && path.endsWith('/wallet/config')) {
      return fulfillJson(route, { ...BITCOIN_ONLY, ...(families ?? {}), ...(features ? { features } : {}) });
    }
    const portfolio = portfolioRoute(url, method);
    if (portfolio) return fulfillJson(route, portfolio.body, portfolio.status);
    if (method === 'POST' && path.endsWith('/register/begin')) return fulfillJson(route, DESK_CHALLENGE);
    if (method === 'POST' && path.endsWith('/register/finish')) return fulfillJson(route, DESK_SESSION);
    if (method === 'POST' && path.endsWith('/authenticate/begin')) return fulfillJson(route, DESK_CHALLENGE);
    if (method === 'POST' && path.endsWith('/authenticate/finish')) return fulfillJson(route, DESK_SESSION);
    if (method === 'POST' && path.endsWith('/revoke/begin')) return fulfillJson(route, DESK_CHALLENGE);
    if (method === 'POST' && path.endsWith('/revoke/finish')) return fulfillJson(route, {});
    if (method === 'GET' && path.endsWith('/credentials')) {
      // wallet-api's answer for an account with one active passkey: it marks that one as the last active passkey (M-05).
      return fulfillJson(route, [
        {
          id: DESK_SESSION.credentialId,
          backupEligible: true,
          backedUp: true,
          revokedAt: null,
          createdAt: '2026-12-01T00:00:00.000Z',
          lastActive: true,
        },
      ]);
    }
    if (path.endsWith('/addresses')) return fulfillJson(route, method === 'GET' ? [] : {});
    if (method === 'POST' && path.endsWith('/diagnostics')) return fulfillJson(route, {});
    if (method === 'POST' && path.endsWith('/wallet/logout')) return route.fulfill({ status: 204 });
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/account')) {
      return fulfillJson(route, deskAccountAnswer(request.postData()));
    }
    if (method === 'GET' && path.endsWith('/bitcoin/BitcoinRegtest/fees')) return fulfillJson(route, DESK_FEES);
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/balance-history')) {
      return fulfillJson(route, deskBalanceHistory(request.postData()));
    }
    // wallet-api with its fiatBalances switch off: the config does not report it, so the desk neither asks for the
    // balances nor shows their section in these baselines; this answer only keeps such a request from going unanswered.
    if (method === 'GET' && path.endsWith('/wallet/fiat')) {
      return fulfillJson(
        route,
        { statusCode: 403, code: 'WalletFeatureDisabled', message: 'WalletFeatureDisabled' },
        403,
      );
    }
    // The merged history of wallet-api#96 is off here, as in wallet-api's loc environment: the desk keeps its Bitcoin
    // history (403 WalletFeatureDisabled, wallet-api's WalletFeatureGuard).
    if (path.includes('/wallet/history') || path.includes('/wallet/dfx-link')) {
      return fulfillJson(
        route,
        { statusCode: 403, code: 'WalletFeatureDisabled', message: 'This wallet feature is disabled' },
        403,
      );
    }
    return fulfillJson(route, { statusCode: 404, code: 'NotFound', message: 'Not mocked' }, 404);
  });
}

// A 500 is not a 4xx, so the client retries begin and finish once. Both finish calls must stay 500.
// Login posts authenticate/begin before credentials.get. An empty body there is a generic error
// and never reaches the dismissed prompt that opens the account choice.
export async function installRegisterErrorRoutes(page: Page): Promise<void> {
  await page.route('**/v1/wallet/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (method === 'POST' && path.endsWith('/authenticate/begin')) return fulfillJson(route, DESK_CHALLENGE);
    if (method === 'POST' && path.endsWith('/register/begin')) return fulfillJson(route, DESK_CHALLENGE);
    if (method === 'POST' && path.endsWith('/register/finish')) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'The passkey could not be created.' }),
      });
      return;
    }
    // The SDK recovers a failed register/finish with a login; wallet-api knows no such passkey yet.
    if (method === 'POST' && path.endsWith('/authenticate/finish')) {
      return fulfillJson(
        route,
        { statusCode: 404, code: 'PasskeyCredentialNotFound', message: 'PasskeyCredentialNotFound' },
        404,
      );
    }
    return fulfillJson(route, []);
  });
}

export async function openDesk(
  page: Page,
  mode: 'unlocked' | 'locked',
  dismissFirstGet = false,
  options: {
    borderless?: boolean;
    languages?: DeskLanguage[];
    features?: Record<string, boolean>;
    families?: { families: Record<string, boolean>; sparkNetwork?: string };
  } = {},
): Promise<void> {
  await installDeskAuthenticator(page, mode !== 'locked', dismissFirstGet);
  await installLoginRoutes(page, options.languages);
  await installDeskRoutes(page, options.features, options.families);
  // The choice of the wallet with its Log in with existing wallet, which the cases press themselves (openWalletLogin).
  await openWalletLogin(page, options.borderless ? '&borderless=1' : '');
  await waitForPlatform(page);
}

const PROMPTS_KEY = 'e2e.passkeyPrompts';

// Counts every passkey prompt (navigator.credentials.get) of the tab, across reloads (sessionStorage), and notes every
// login card of the wallet that was ever added to the page, also one that showed for a moment only. Added after the
// authenticator, so it wraps that one.
async function watchPasskeyPrompts(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    const credentials = navigator.credentials;
    const get = credentials.get.bind(credentials);
    credentials.get = ((options?: CredentialRequestOptions) => {
      sessionStorage.setItem(key, String(Number(sessionStorage.getItem(key) ?? '0') + 1));
      return get(options);
    }) as CredentialsContainer['get'];
    const card = '[data-testid="passkey-login-card"]';
    new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => {
          if (node instanceof Element && (node.matches(card) || node.querySelector(card) != null)) {
            (window as unknown as { __loginCardShown?: boolean }).__loginCardShown = true;
          }
        });
      }
    }).observe(document, { childList: true, subtree: true });
  }, PROMPTS_KEY);
}

export async function passkeyPromptsOfTab(page: Page): Promise<number> {
  return page.evaluate((key) => Number(sessionStorage.getItem(key) ?? '0'), PROMPTS_KEY);
}

// Whether a login card of the wallet was added to this document at any moment since it loaded.
export async function loginCardShown(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as unknown as { __loginCardShown?: boolean }).__loginCardShown === true);
}

// The device of the cases about the prompt that opens by itself. `unlocked`: it answers without a click; `held`: the
// prompt stays open (no answer of the device); `refused`: it refuses the first prompt of each document.
// The in-page authenticator proves no real user activation, no Safari and no Touch ID.
async function installPromptedDesk(page: Page, mode: 'unlocked' | 'held' | 'refused'): Promise<void> {
  if (mode === 'held') {
    await stubPasskeyPlatform(page, true);
    await page.addInitScript(() => {
      navigator.credentials.get = (() => new Promise(() => undefined)) as CredentialsContainer['get'];
    });
  } else {
    await installDeskAuthenticator(page, true, mode === 'refused', undefined, true);
  }
  await watchPasskeyPrompts(page);
  await installLoginRoutes(page);
  // after the login routes: the route added last answers first
  await installDeskRoutes(page);
}

// /wallet opened directly, by a typed address, a link or a bookmark: no page and no click before it.
export async function openDeskDirectly(page: Page, mode: 'unlocked' | 'held' | 'refused'): Promise<void> {
  await installPromptedDesk(page, mode);
  await openWalletLogin(page);
}

// The local API's login text (prefix `[loc]_` of @dfx.swiss/wallet's SIGN_MESSAGE_PREFIX, its `general` template), which
// the wallet signs only for its own DFX login address.
const DFX_LOGIN_TEXT =
  '[loc]_By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_';

// The DFX sign-in of the passkey's login address with synthetic answers: an unsigned token and a plain customer. It
// proves no signature check of the real API.
async function installDfxLogin(page: Page): Promise<void> {
  let address = '';
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  await page.route(/\/v[12]\/(auth(\/signMessage)?|user)(\?|$)/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET' && url.pathname === '/v1/auth/signMessage') {
      address = url.searchParams.get('address') ?? '';
      return fulfillJson(route, { message: `${DFX_LOGIN_TEXT}${address}`, blockchains: ['BitcoinRegtest'] });
    }
    if (request.method() === 'POST' && url.pathname === '/v1/auth') {
      const token = { account: 7, user: 17, address, role: 'User', blockchains: ['BitcoinRegtest'], exp: 4102444800 };
      const accessToken = `${encode({ alg: 'none', typ: 'JWT' })}.${encode(token)}.visual`;
      return fulfillJson(route, { accessToken }, 201);
    }
    if (request.method() === 'GET' && url.pathname === '/v2/user' && request.headers()['authorization']) {
      const active = { address, wallet: 'DFX', blockchains: ['BitcoinRegtest'], isCustody: false };
      return fulfillJson(route, {
        id: 17,
        accountId: 7,
        activeAddress: active,
        addresses: [active],
        currency: { id: 1, name: 'CHF', buyable: true, sellable: true },
        language: { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
        kyc: { level: 30, status: 'Completed', hash: '' },
        tradingLimit: { limit: 50000, period: 'Month' },
        disabledAddresses: [],
        capabilities: {},
      });
    }
    return route.fallback();
  });
}

// The two ways into /login/passkey: the Passkey tile of /login, and the address itself. After the passkey the page signs in
// to DFX; the synthetic answers below let that sign-in end on /buy.
async function installPasskeyLogin(page: Page, mode: 'unlocked' | 'held' | 'refused'): Promise<void> {
  await installPromptedDesk(page, mode);
  await installDfxLogin(page);
}

export async function openPasskeyLoginFromTile(page: Page, mode: 'unlocked' | 'held' | 'refused'): Promise<void> {
  await installPasskeyLogin(page, mode);
  await page.goto('/login?feature=Passkey&lang=en');
  await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible();
  await page.locator('[data-dfx-tile="login-with-passkey"]').click();
}

// `dfxFails`: the first DFX sign-in of the page is refused.
export async function openPasskeyLoginDirectly(
  page: Page,
  mode: 'unlocked' | 'held' | 'refused',
  dfxFails = false,
): Promise<void> {
  await installPasskeyLogin(page, mode);
  if (dfxFails) {
    await page.route(
      '**/v1/auth/signMessage*',
      (route) => fulfillJson(route, { statusCode: 400, message: 'DFX sign-in failed.' }, 400),
      { times: 1 },
    );
  }
  await page.goto('/login/passkey?feature=Passkey&lang=en');
}

// Bitcoin only: one Regtest row with the device's receive address after discovery (index 1, since
// index 0 is used), and no EVM or Spark row.
export async function expectBitcoinOnlyRows(page: Page): Promise<void> {
  // The row shows the whole address in groups of four.
  const rows = page.getByTestId('passkey-asset-address');
  await expect(rows).toHaveCount(1);
  expect((await rows.locator('p').first().innerText()).replace(/\s/g, '')).toMatch(BCRT1_ADDRESS);
}

export async function registerUnlockedDesk(
  page: Page,
  options: { borderless?: boolean; languages?: DeskLanguage[] } = {},
): Promise<void> {
  await openDesk(page, 'unlocked', true, options);
  const account = page.waitForResponse((response) => response.url().endsWith('/bitcoin/BitcoinRegtest/account'));
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await account;
  await expect(page.getByText('Received Bitcoin', { exact: true })).toBeVisible();
}

export async function openSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
}

export async function openRevoke(page: Page): Promise<void> {
  await openSettings(page);
  await page.getByRole('button', { name: 'Danger zone' }).click();
  await page.getByRole('button', { name: 'Block passkey' }).click();
}

// Add wallet (glass design): its choice of ways, the camera and the field are steps of one page.
export const ADD_WALLET_PAGE = /^(Add wallet|Scan QR code|Enter wallet)$/;

// Back through the steps of a settings page to the settings it was opened from.
export async function backToSettings(page: Page): Promise<void> {
  const settings = page.getByRole('dialog', { name: 'Settings' });
  for (let step = 0; step < 6 && !(await settings.isVisible()); step += 1) {
    await page.getByRole('button', { name: 'Back' }).first().click();
    // The step or page that follows is drawn before the next look.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  }
  await expect(settings).toBeVisible();
}

export async function deskControls(page: Page): Promise<Locator[]> {
  return ['Settings', /^Receive( or buy)?$/, /^Send( or sell)?$/].map((name) => page.getByRole('button', { name }));
}

// The form with the amount and the address, and the camera, a page of its own.
export const SEND_PAGE = 'Send';
export const SCAN_PAGE = 'Scan';
// The button of the send form.
export const TO_REVIEW = 'Continue to review';
export const RECEIVE_PAGE = 'Receive';

// A wallet subpage: its own route, a heading with the page title and a Back button.
export function walletPage(page: Page, title: string | RegExp): Locator {
  return page.getByRole('region', { name: title });
}

export async function pageControls(page: Page, title: string): Promise<Locator[]> {
  const region = walletPage(page, title);
  return [region.getByRole('button', { name: 'Back' }), region.getByRole('heading', { level: 1, name: title })];
}

export async function chooseDeskAction(page: Page, action: 'Receive' | 'Send'): Promise<void> {
  const actions = page.getByRole('navigation', { name: 'Actions' });
  const name = action === 'Receive' ? /^Receive( or buy)?$/ : /^Send( or sell)?$/;
  await actions.getByRole('button', { name }).click();

  // Where Receive offers Buy or Send offers Sell, the action opens its selection first. Send then goes to the camera,
  // a page called Scan; without a Bitcoin payment the page keeps the name of its action.
  const choice = page.locator('.passkey-action-choice');
  const target = action === 'Send' ? walletPage(page, /^(Send|Scan)$/) : walletPage(page, action);
  await expect(choice.or(target).first()).toBeVisible();
  if (await choice.isVisible()) {
    await choice.getByRole('button', { name: action === 'Receive' ? /^Receive / : /^Scan QR code / }).click();
    await expect(choice).toHaveCount(0);
  }
  await expect(target).toBeVisible();
}

// The selection behind Receive or Send, a page of its own.
export async function openSelection(page: Page, action: 'Receive' | 'Send'): Promise<Locator> {
  const name = action === 'Receive' ? 'Receive or buy' : 'Send or sell';
  await page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name }).click();
  await expect(page.locator('.passkey-action-choice')).toBeVisible();
  return walletPage(page, action);
}

// The form with the amount and the address: the row Send of the selection, from the home page or back from the camera.
export async function openSendForm(page: Page): Promise<Locator> {
  const camera = walletPage(page, SCAN_PAGE);
  if (await camera.isVisible()) await camera.getByRole('button', { name: 'Back' }).click();
  const row = page.locator('.passkey-action-choice').getByRole('button', { name: /^Send Enter/ });
  const dock = page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name: /^Send( or sell)?$/ });
  await expect(row.or(dock).first()).toBeVisible();
  if (await dock.isVisible()) await dock.click();
  await row.click();
  const form = page.getByTestId('passkey-send-form');
  await expect(form).toBeVisible();
  return form;
}

// Types a text into the address field of that form; Enter takes it over.
export async function enterSendAddress(form: Locator, text: string): Promise<void> {
  const field = form.getByRole('textbox', { name: 'Bitcoin address' });
  await field.fill(text);
  await field.press('Enter');
}

// Receive opens the QR page and Send the camera. The assertions keep the feature flag but do
// not assume the router preserves the language parameter.
export async function openReceive(page: Page): Promise<void> {
  await chooseDeskAction(page, 'Receive');
  await expect(page).toHaveURL(/\/wallet\/receive\?feature=Passkey(?:&|$)/);
  await expect(page).not.toHaveURL(/\/wallet\/receive\/address/);
}

export async function openSend(page: Page): Promise<void> {
  await chooseDeskAction(page, 'Send');
  await expect(page).toHaveURL(/\/wallet\/send\?feature=Passkey(?:&|$)/);
  await expect(page).not.toHaveURL(/\/wallet\/send\/address/);
}

type BankBaselineDevice = 'phone' | 'desk';

const BANK_BASELINE_VIEWPORTS: Record<BankBaselineDevice, { width: number; height: number }> = {
  phone: { width: 390, height: 844 },
  desk: { width: 1280, height: 720 },
};

export async function expectNoPageErrors(page: Page, run: () => Promise<void>): Promise<void> {
  await page.addInitScript(() => {
    const historyWindow = window as HistoryWindow;
    historyWindow.__dfxUncaughtErrorEvents = [];
    window.addEventListener('error', (event) => {
      historyWindow.__dfxUncaughtErrorEvents?.push(event.message);
    });
  });
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await run();
  const errorEvents = await page.evaluate(() => (window as HistoryWindow).__dfxUncaughtErrorEvents ?? []);
  expect(pageErrors).toEqual([]);
  expect(errorEvents).toEqual([]);
}

async function installPendingDfxRoutes(page: Page): Promise<void> {
  await page.route('**/v1/**', async (route) => {
    if (new URL(route.request().url()).pathname.includes('/wallet/')) await route.fallback();
    else await new Promise<void>(() => undefined);
  });
  await page.route('**/v2/**', async () => new Promise<void>(() => undefined));
}

async function installFailedDfxRoutes(page: Page): Promise<void> {
  await page.route('**/v1/**', async (route) => {
    if (new URL(route.request().url()).pathname.includes('/wallet/')) await route.fallback();
    else await fulfillJson(route, { statusCode: 400, code: 'PasskeyInvalid', message: 'DFX sign-in failed.' }, 400);
  });
  await page.route('**/v2/**', (route) =>
    fulfillJson(route, { statusCode: 400, code: 'PasskeyInvalid', message: 'DFX sign-in failed.' }, 400),
  );
}

export async function captureBankPurchasePending(page: Page, device: BankBaselineDevice): Promise<void> {
  await page.setViewportSize(BANK_BASELINE_VIEWPORTS[device]);
  await registerUnlockedDesk(page);
  await installPendingDfxRoutes(page);
  const receive = await openSelection(page, 'Receive');
  const buy = receive.getByRole('button', { name: /^Buy / });
  await buy.click();
  await expect(page).toHaveURL(/\/wallet\/receive\/choice\?feature=Passkey(?:&|$)/);
  await expect(page).not.toHaveURL(/\/buy/);
  await expect(receive.getByRole('heading', { level: 1, name: 'Receive' })).toBeVisible();
  await expect(receive.getByRole('heading', { level: 1, name: 'Buy with a bank transfer' })).toHaveCount(0);
  await expect(page.getByTestId('passkey-handoff-spinner')).toHaveCount(0);
  await expect(page.getByText('Connecting to your DFX account…')).toHaveCount(0);
  await expect(buy).toBeDisabled();
  await shootFitted(page, `passkey-${device}-receive-bank-pending.png`, receive, buy);
}

export async function captureBankSalePending(page: Page, device: BankBaselineDevice): Promise<void> {
  await page.setViewportSize(BANK_BASELINE_VIEWPORTS[device]);
  await openCameraFixture(page);
  await registerUnlockedDesk(page);
  await installPendingDfxRoutes(page);
  const send = await openSelection(page, 'Send');
  const bank = send.getByRole('button', { name: /^Sell / });
  await bank.click();
  await expect(page).toHaveURL(/\/wallet\/send\/choice\?feature=Passkey(?:&|$)/);
  await expect(page).not.toHaveURL(/\/wallet\/sell/);
  await expect(page).not.toHaveURL(/\/sell(?:\?|$)/);
  await expect(send.getByRole('heading', { level: 1, name: 'Send' })).toBeVisible();
  await expect(send.getByRole('heading', { level: 1, name: 'Sell to my bank account' })).toHaveCount(0);
  await expect(page.getByTestId('passkey-handoff-spinner')).toHaveCount(0);
  await expect(page.getByText('Connecting to your DFX account…')).toHaveCount(0);
  await expect(bank).toBeDisabled();
  await shootFitted(page, `passkey-${device}-send-bank-pending.png`, send, bank);
}

export async function captureBankPurchaseError(page: Page, device: BankBaselineDevice): Promise<void> {
  await page.setViewportSize(BANK_BASELINE_VIEWPORTS[device]);
  await registerUnlockedDesk(page);
  await installFailedDfxRoutes(page);
  const receive = await openSelection(page, 'Receive');
  const buy = receive.getByRole('button', { name: /^Buy / });
  await buy.click();
  await expect(page).toHaveURL(/\/wallet\/receive\/choice\?feature=Passkey(?:&|$)/);
  await expect(receive.getByText('DFX could not be reached')).toBeVisible();
  await expect(receive.getByText('Your wallet is fine. Try again in a moment.')).toBeVisible();
  await expect(receive.getByText('DFX sign-in failed.')).toHaveCount(0);
  await expect(buy).toBeEnabled();
  await shootFitted(page, `passkey-${device}-receive-bank-error.png`, receive, buy);
}

export async function captureBankSaleError(page: Page, device: BankBaselineDevice): Promise<void> {
  await page.setViewportSize(BANK_BASELINE_VIEWPORTS[device]);
  await openCameraFixture(page);
  await registerUnlockedDesk(page);
  await installFailedDfxRoutes(page);
  const send = await openSelection(page, 'Send');
  const bank = send.getByRole('button', { name: /^Sell / });
  await bank.click();
  await expect(page).toHaveURL(/\/wallet\/send\/choice\?feature=Passkey(?:&|$)/);
  await expect(send.getByText('DFX could not be reached')).toBeVisible();
  await expect(send.getByText('Your wallet is fine. Try again in a moment.')).toBeVisible();
  await expect(send.getByText('DFX sign-in failed.')).toHaveCount(0);
  await expect(send.getByText('Camera access is blocked.')).toHaveCount(0);
  await expect(bank).toBeEnabled();
  await shootFitted(page, `passkey-${device}-send-bank-error.png`, send, bank);
}

export const SEND_DESTINATION = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080';
export const SEND_TXID = 'a'.repeat(64);
export const PREPARE_CHECK = 'The network fee rate of this payment is above the current fast rate.';

type HandbookSendMode =
  | 'complete'
  | 'sending'
  | 'prepare-error'
  | 'confirmed-error'
  | 'submit-unknown'
  | 'submit-refused'
  | 'submit-refused-reason'
  | 'insufficient'
  // DFXswiss/app#2110: Fast refused for the amount (FeeExceedsAmount with an unconfirmed parent), Normal prepared.
  | 'fee-fallback'
  // DFXswiss/app#2110: a refusal only the amount resolves (PsbtTooLarge).
  | 'too-many-coins';

// Replaces only the desk send callback. wallet-api still answers fees; nothing is signed or broadcast.
export async function installHandbookSend(page: Page, mode: HandbookSendMode): Promise<void> {
  await page.addInitScript((next: HandbookSendMode) => {
    const fees = {
      fast: { fee: 213, feeRate: 3 },
      normal: { fee: 141, feeRate: 2 },
      slow: { fee: 71, feeRate: 1 },
    };
    const historyWindow = window as HistoryWindow;
    historyWindow.__dfxHandbookPasskeySend = async (input, confirm) => {
      historyWindow.__dfxHandbookPasskeySendCount = (historyWindow.__dfxHandbookPasskeySendCount ?? 0) + 1;
      if (next === 'insufficient') {
        // wallet-api's InsufficientFunds as @dfx.swiss/core hands it over: the code and its catalog fields.
        throw Object.assign(new Error('InsufficientFunds'), {
          statusCode: 422,
          code: 'InsufficientFunds',
          userMessage: 'Your balance is not enough for this amount and the network fee.',
          retryable: false,
        });
      }
      if (next === 'prepare-error') {
        throw new Error('The network fee rate of this payment is above the current fast rate.');
      }
      if (next === 'fee-fallback' && input.feeRate === 'fast') {
        throw Object.assign(new Error('FeeExceedsAmount'), {
          statusCode: 422,
          code: 'FeeExceedsAmount',
          userMessage:
            'The network fee would be higher than the amount, because it also pays for an incoming payment that is not confirmed yet. Choose a lower fee, wait for the confirmation, or send a larger amount.',
          retryable: false,
          packageFee: 525,
        });
      }
      if (next === 'too-many-coins') {
        throw Object.assign(new Error('PsbtTooLarge'), {
          statusCode: 422,
          code: 'PsbtTooLarge',
          userMessage: 'This amount needs too many coins for one payment. Please send a smaller amount.',
          retryable: false,
        });
      }
      // A custom rate (switch walletCustomFee): 141 sats × n, i.e. a fixed size of 141 vB, about twice the size the
      // preset fees imply (about 71 vB). The app refuses a rate above the bounds of DESK_FEES (max DESK_CUSTOM_MAX, 500;
      // this script runs in the page and cannot read the constant) at the field before this callback; from 400 on this
      // callback refuses it with wallet-api's FeeRateOutOfRange, as @dfx.swiss/core hands it over, as if wallet-api's
      // bounds had narrowed after the fees were read. The Ultra rate (switch walletUltraFee) is priced like a preset:
      // 71 sats × n.
      const custom = typeof input.feeRate === 'object' && 'custom' in input.feeRate ? input.feeRate.custom : undefined;
      const ultra = typeof input.feeRate === 'object' && 'ultra' in input.feeRate ? input.feeRate.ultra : undefined;
      if (custom !== undefined && custom >= 400) {
        throw Object.assign(new Error('FeeRateOutOfRange'), {
          statusCode: 422,
          code: 'FeeRateOutOfRange',
          userMessage: 'This fee rate is not possible right now. Please enter a fee rate within the limits shown.',
          retryable: false,
          min: 1,
          max: 500,
        });
      }
      const summary =
        custom !== undefined
          ? { fee: 141 * custom, feeRate: custom }
          : ultra !== undefined
            ? { fee: 71 * ultra, feeRate: ultra }
            : fees[input.feeRate as keyof typeof fees];
      const amount = input.amount === 'max' ? 15000 : Number(input.amount);
      const accepted = await confirm({
        destination: input.destination,
        amount,
        fee: summary.fee,
        feeRate: summary.feeRate,
        change: 0,
      });
      if (!accepted) throw new Error('Payment cancelled');
      // wallet-api's answers as @dfx.swiss/core raises them: the code, and the message repeating it.
      if (next === 'confirmed-error') {
        throw Object.assign(new Error('BroadcastFailed'), { statusCode: 502, code: 'BroadcastFailed' });
      }
      // The shape of a BitcoinSubmitError after signing: its documented code and, when refused, wallet-api's answer.
      if (next === 'submit-unknown') throw Object.assign(new Error('submit failed'), { code: 'submit-unknown' });
      if (next === 'submit-refused') {
        // A BitcoinSubmitError with wallet-api's refusal as the package reads it: retryable PaymentUnresolved.
        throw Object.assign(new Error('wallet-api refused the transaction'), {
          code: 'submit-refused',
          refusal: {
            statusCode: 409,
            code: 'PaymentUnresolved',
            userMessage:
              'Another payment from your account is still being sent. Please wait until it is sent or has failed.',
            retryable: true,
          },
        });
      }
      if (next === 'submit-refused-reason') {
        // A refusal without wallet-api's sentence: the BitcoinSubmitError keeps wallet-api's ApiException as the
        // cause, here PrepareExpired (410), whose text the notice shows as the reason line (M-14).
        throw Object.assign(new Error('wallet-api refused the transaction'), {
          code: 'submit-refused',
          cause: Object.assign(new Error('PrepareExpired'), { statusCode: 410, code: 'PrepareExpired' }),
        });
      }
      if (next === 'sending') return new Promise(() => undefined);
      return { txid: 'a'.repeat(64) };
    };
  }, mode);
}

export async function openSendAmount(page: Page): Promise<Locator> {
  const amount = await openSendForm(page);
  await enterSendAddress(amount, SEND_DESTINATION);
  await expect(amount.getByTestId('passkey-send-recipient')).toHaveAttribute('aria-label', SEND_DESTINATION);
  // The gate builds with test.json, where walletBtcAmount is on: the amount step opens in BTC.
  await expect(amount.getByText('Available 0.0015 BTC', { exact: true })).toBeVisible();
  return amount;
}

async function denyCameraForScreenshot(page: Page): Promise<void> {
  await page.addInitScript(() => {
    class BarcodeDetectorStub {
      detect() {
        return Promise.resolve([]);
      }
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: BarcodeDetectorStub });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')) },
    });
  });
}

export async function openBlockedCamera(page: Page): Promise<Locator> {
  await denyCameraForScreenshot(page);
  await registerUnlockedDesk(page);
  await openSend(page);
  return walletPage(page, SCAN_PAGE);
}

export async function openCameraFixture(page: Page, withVideo = false): Promise<void> {
  await page.addInitScript((withVideo) => {
    class BarcodeDetectorStub {
      detect() {
        return Promise.resolve([]);
      }
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: BarcodeDetectorStub });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: () => {
          if (!withVideo) return Promise.resolve({ getTracks: () => [{ stop() {} }] });
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 64;
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Camera fixture cannot draw video frames');
          const stream = canvas.captureStream(10);
          const [track] = stream.getVideoTracks();
          context.fillStyle = '#ffc700';
          const frame = () => {
            if (track.readyState === 'ended') return;
            context.fillRect(0, 0, canvas.width, canvas.height);
            requestAnimationFrame(frame);
          };
          frame();
          return Promise.resolve(stream);
        },
      },
    });
  }, withVideo);
}

export async function captureManualRecipient(page: Page, device: BankBaselineDevice): Promise<void> {
  await page.setViewportSize(BANK_BASELINE_VIEWPORTS[device]);
  await openCameraFixture(page);
  await registerUnlockedDesk(page);
  await openSend(page);
  const send = walletPage(page, SEND_PAGE);
  const enter = send.getByRole('button', { name: 'Enter', exact: true });
  const camera = send.getByTestId('passkey-send-camera');
  const bank = send.getByRole('button', { name: 'To bank', exact: true });
  await enter.click();

  const dialog = page.getByRole('dialog', { name: 'Enter address' });
  const input = dialog.getByRole('textbox', { name: 'Bitcoin address' });
  const advance = dialog.getByRole('button', { name: 'Continue', exact: true });
  await expect(dialog).toBeVisible();
  await expect(input).toBeFocused();
  await expect(advance).toBeDisabled();
  await expect(dialog.getByText('Starts with bcrt1.', { exact: true })).toBeVisible();
  await expect(dialog.getByText('This is not a Bitcoin address.')).toHaveCount(0);
  await dialog.getByRole('heading', { name: 'Enter address' }).click();
  const sheetFit = await dialog.evaluate((node) => ({
    slack: node.scrollHeight - node.clientHeight,
    top: node.scrollTop,
  }));
  expect(sheetFit.slack).toBeLessThanOrEqual(1);
  expect(sheetFit.top).toBe(0);
  await shootFitted(page, `passkey-${device}-send-manual-empty.png`, camera, bank);

  await input.fill(SEND_DESTINATION);
  await expect(advance).toBeEnabled();
  await dialog.getByRole('heading', { name: 'Enter address' }).click();
  await shootFitted(page, `passkey-${device}-send-manual.png`, camera, bank);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(enter).toBeFocused();
}

export async function expectPrimaryLook(button: Locator, enabled: boolean): Promise<void> {
  // Polled: right after a press the fill is still on its way to the colour of the new state.
  const fill = () =>
    button.evaluate((node, active) => {
      const glass = getComputedStyle(node, '::after');
      return active ? glass.backgroundImage : glass.backgroundColor;
    }, enabled);
  await expect
    .poll(fill)
    .toContain(enabled ? 'linear-gradient(rgb(30, 110, 247), rgb(11, 87, 207))' : 'rgb(232, 237, 244)');
  await expect(button).toHaveCSS('color', enabled ? 'rgb(255, 255, 255)' : 'rgb(86, 97, 116)');
}

// Receive tiles use the reference columns, not the camera four-slot window.
export async function expectReceiveTile(tile: Locator, width: { min: number; max: number }): Promise<void> {
  const box = await tile.boundingBox();
  if (box === null) throw new Error('receive tile is missing');
  expect(box.width).toBeGreaterThan(width.min);
  expect(box.width).toBeLessThan(width.max);
  expect(box.height).toBeGreaterThanOrEqual(72);
  const metrics = await tile.evaluate((node) => {
    const style = getComputedStyle(node);
    const svg = node.querySelector('svg');
    const svgBox = svg?.getBoundingClientRect();
    const buttonBox = node.getBoundingClientRect();
    return {
      paddingTop: style.paddingTop,
      radius: style.borderTopLeftRadius,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      color: style.color,
      background: style.backgroundColor,
      svgWidth: svgBox?.width ?? 0,
      svgTop: svgBox === undefined ? -1 : svgBox.y - buttonBox.y,
    };
  });
  expect(metrics.paddingTop).toBe('14px');
  expect(metrics.radius).toBe('16px');
  expect(metrics.fontSize).toBe('14px');
  expect(Number(metrics.fontWeight)).toBe(600);
  expect(metrics.svgWidth).toBeGreaterThan(22);
  expect(metrics.svgWidth).toBeLessThan(26);
  expect(metrics.svgTop).toBeGreaterThan(12);
  expect(metrics.svgTop).toBeLessThan(18);
  expect(metrics.color).toBe('rgb(7, 36, 64)');
  expect(metrics.background).toBe('rgba(0, 0, 0, 0)');
  await expect(tile.locator('..')).toHaveCSS(
    'background-image',
    'linear-gradient(rgba(255, 255, 255, 0.94), rgba(255, 255, 255, 0.88))',
  );
}

function nearReceive(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThan(2);
}

// The frame around the address keeps its geometry in both layouts. The QR frame has a separate border.
export async function expectReceiveCanvas(page: Page, receive: Locator, kind: 'desk' | 'phone'): Promise<void> {
  const card = receive.getByTestId('passkey-receive-card');
  const qr = receive.getByTestId('passkey-receive-qr');
  const copy = receive.getByRole('button', { name: 'Copy' });
  const heading = receive.getByRole('heading', { level: 1, name: RECEIVE_PAGE });
  await expect(heading).toHaveText('Receive');
  await expect(page).toHaveTitle(/^Receive · DFX Web Wallet$/);
  const chrome = await card.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      glass: Boolean(node.closest('.dfx-wallet-glass')),
      borderTopWidth: style.borderTopWidth,
      borderTopStyle: style.borderTopStyle,
      borderTopColor: style.borderTopColor,
      background: style.backgroundColor,
      radius: style.borderTopLeftRadius,
      paddingTop: style.paddingTop,
      paddingRight: style.paddingRight,
      paddingBottom: style.paddingBottom,
      paddingLeft: style.paddingLeft,
    };
  });
  expect(chrome.borderTopWidth).toBe('1px');
  expect(chrome.borderTopStyle).toBe('solid');
  expect(chrome.borderTopColor).toBe(chrome.glass ? 'rgba(0, 0, 0, 0)' : 'rgb(234, 236, 240)');
  expect(chrome.background).toBe('rgb(255, 255, 255)');
  expect(chrome.radius).toBe(chrome.glass ? '26px' : '16px');
  expect(chrome.paddingTop).toBe('20px');
  expect(chrome.paddingRight).toBe('20px');
  expect(chrome.paddingBottom).toBe('20px');
  expect(chrome.paddingLeft).toBe('20px');
  const qrChrome = await qr.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      paddingTop: style.paddingTop,
      radius: style.borderTopLeftRadius,
      borderTopWidth: style.borderTopWidth,
    };
  });
  expect(qrChrome.paddingTop).toBe('10px');
  expect(qrChrome.radius).toBe('12px');
  expect(qrChrome.borderTopWidth).toBe('1px');
  const fitPad = await receive.locator('.passkey-receive-fit').evaluate((node) => getComputedStyle(node).paddingBottom);
  expect(fitPad).toBe('24px');
  const cardBox = await card.boundingBox();
  const copyBox = await copy.boundingBox();
  const headingBox = await heading.boundingBox();
  const headerBox = await heading.locator('..').boundingBox();
  const qrBox = await qr.boundingBox();
  const viewport = page.viewportSize();
  if (
    cardBox === null ||
    copyBox === null ||
    headingBox === null ||
    headerBox === null ||
    qrBox === null ||
    viewport === null
  ) {
    throw new Error('receive canvas geometry is missing');
  }
  nearReceive(qrBox.width, 232);
  nearReceive(qrBox.height, 232);
  if (kind === 'desk') {
    nearReceive(cardBox.x, 380);
    nearReceive(cardBox.width, 520);
    nearReceive(cardBox.y, 76);
    nearReceive(cardBox.y + cardBox.height, 608);
    nearReceive(copyBox.y, 624);
    nearReceive(copyBox.y + copyBox.height, 696);
    nearReceive(headingBox.x, chrome.glass ? 432 : 420);
    nearReceive(headerBox.y, 24);
  } else {
    nearReceive(cardBox.x, 20);
    nearReceive(cardBox.width, 350);
    nearReceive(headerBox.y, 0);
    nearReceive(headingBox.x, chrome.glass ? 72 : 60);
    nearReceive(copyBox.y + copyBox.height, viewport.height - 24);
  }
  for (const control of [copy, receive.getByRole('button', { name: 'Back' })]) {
    await control.focus();
    const ring = await control.evaluate((node) => {
      const style = getComputedStyle(node);
      const box = node.getBoundingClientRect();
      const extra = (Number.parseFloat(style.outlineWidth) || 0) + (Number.parseFloat(style.outlineOffset) || 0);
      return {
        top: box.top - extra,
        left: box.left - extra,
        right: box.right + extra,
        bottom: box.bottom + extra,
      };
    });
    expect(ring.top).toBeGreaterThanOrEqual(-1);
    expect(ring.left).toBeGreaterThanOrEqual(-1);
    expect(ring.right).toBeLessThanOrEqual(viewport.width + 1);
    expect(ring.bottom).toBeLessThanOrEqual(viewport.height + 1);
  }
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
    window.scrollTo(0, 0);
  });
}

// Discard the previous composited frame and capture the stage after it is visible again.
export async function repaintVisibleStage(stage: Locator): Promise<void> {
  await stage.evaluate(async (element) => {
    const nextPaint = (): Promise<void> =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const visibility = element.style.visibility;
    try {
      element.style.visibility = 'hidden';
      await nextPaint();
    } finally {
      element.style.visibility = visibility;
    }
    await nextPaint();
  });
}

// On a phone the buttons follow the content. The gap from the bottom of the last element inside
// the content block to the top of the first button is the button area's pt-6 (24px), at most 32px.
// Pinning the buttons to the bottom of the screen leaves the empty height of the screen there.
export async function expectButtonsFollowContent(page: Page): Promise<void> {
  // By name, not by position: a step with a way back has its back row first (CONTRIBUTING.md, "Navigation: the way
  // back"), before the content and the buttons.
  const gap = await page.locator('[data-testid=passkey-flow]').evaluate((flow) => {
    const lastContent = flow.querySelector(':scope > [data-testid=passkey-flow-content]')?.lastElementChild ?? null;
    const button = flow.querySelector(':scope > [data-testid=passkey-flow-actions] button');
    if (lastContent === null || button === null) return null;
    return button.getBoundingClientRect().top - lastContent.getBoundingClientRect().bottom;
  });
  if (gap === null) throw new Error('passkey flow content or first button has no bounding box');
  expect(gap).toBeLessThanOrEqual(32);
}

// Page scroll is document.scrollingElement. This app also scrolls inside #app-root > div.overflow-auto,
// and a send or receive step scrolls inside its own panel. A fitted shot fails if any of the three can scroll.
async function expectFitsViewport(page: Page, panel: Locator, dfx?: Locator): Promise<void> {
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
    window.scrollTo(0, 0);
  });
  await page.mouse.move(0, 0);
  const fit = await page.evaluate(() => {
    const scrolling = document.scrollingElement;
    const port = document.querySelector('#app-root > div.overflow-auto');
    return {
      pageFits: scrolling !== null && scrolling.scrollHeight <= window.innerHeight,
      portSlack: port instanceof HTMLElement ? port.scrollHeight - port.clientHeight : 999,
      portTop: port instanceof HTMLElement ? port.scrollTop : 999,
    };
  });
  expect(fit.pageFits).toBe(true);
  expect(fit.portSlack).toBeLessThanOrEqual(1);
  expect(fit.portTop).toBe(0);
  const panelFit = await panel.evaluate((node) => ({
    slack: node.scrollHeight - node.clientHeight,
    top: node.scrollTop,
  }));
  expect(panelFit.slack).toBeLessThanOrEqual(1);
  expect(panelFit.top).toBe(0);
  if (dfx !== undefined) await expect(dfx).toBeInViewport();
}

// The lens keeps a copy of the label until it lands. A screenshot can otherwise capture both copies.
export async function waitForGlassRest(page: Page): Promise<void> {
  // The settings slide up from below.
  await page.evaluate(() =>
    Promise.all(
      Array.from(document.querySelectorAll('[role="dialog"]')).flatMap((sheet) =>
        sheet.getAnimations().map((animation) => animation.finished.catch(() => undefined)),
      ),
    ),
  );
  await expect(page.locator('[data-glass-lifted], [data-glass-sliding], [data-glass-pressed]')).toHaveCount(0);
}

export async function shootFitted(page: Page, name: string, panel: Locator, dfx?: Locator): Promise<void> {
  await waitForGlassRest(page);
  await expectFitsViewport(page, panel, dfx);
  await expect(page).toHaveScreenshot(name, { fullPage: false });
}

export async function expectSendTileRow(send: Locator, live = false): Promise<void> {
  const paste = send.getByRole('button', { name: 'Paste', exact: true });
  const enter = send.getByRole('button', { name: 'Enter', exact: true });
  const contacts = send.getByRole('button', { name: 'Contacts', exact: true });
  const bank = send.getByRole('button', { name: 'To bank', exact: true });
  await expect(paste).toBeEnabled();
  await expect(enter).toBeEnabled();
  await expect(contacts).toBeVisible();
  await expect(contacts).toBeDisabled();
  await expect(bank).toBeEnabled();
  await expect(paste).toHaveCSS('color', 'rgb(7, 36, 64)');
  await expect(contacts).toHaveCSS('color', 'rgb(101, 114, 138)');
  await expect(bank.locator('..').getByRole('button').last()).toHaveAccessibleName('To bank');
  const boxes = await Promise.all([paste, enter, contacts, bank].map(async (tile) => tile.boundingBox()));
  if (boxes.some((box) => box === null)) throw new Error('send tile geometry is missing');
  const placed = boxes as { y: number }[];
  const tops = placed.map((box) => box.y);
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(2);
  if (live) await expectSendCameraReach(send, true);
}

export async function cameraThroughCapsule(send: Locator): Promise<boolean> {
  const video = send.getByTestId('passkey-send-scan');
  const capsule = send.locator('.passkey-send-tiles');
  const bounds = await capsule.boundingBox();
  if (!bounds) throw new Error('Send capsule is missing');
  // Sample the inside only. Rounded corners show the picture even with an opaque fill.
  const clip = {
    x: Math.floor(bounds.x + bounds.width / 2) - 8,
    y: Math.floor(bounds.y + bounds.height / 2) - 8,
    width: 16,
    height: 16,
  };
  const visible = await send.page().screenshot({ clip, animations: 'disabled' });
  const previous = await video.evaluate((node) => {
    const original = node.style.visibility;
    node.style.visibility = 'hidden';
    return original;
  });
  try {
    const hidden = await send.page().screenshot({ clip, animations: 'disabled' });
    return !visible.equals(hidden);
  } finally {
    await video.evaluate((node, value) => {
      node.style.visibility = value;
    }, previous);
  }
}

export async function expectSendCameraReach(send: Locator, glass: boolean): Promise<void> {
  const video = send.getByTestId('passkey-send-scan');
  await expect(video).toBeVisible();
  await expect
    .poll(() =>
      video.evaluate((node) => {
        const stage = node.parentElement;
        const surface = stage?.parentElement;
        const tools = surface?.querySelector('.passkey-send-tiles');
        if (!stage || !surface || !tools) throw new Error('Send camera, stage or tools are missing');
        const picture = node.getBoundingClientRect();
        const capsule = tools.getBoundingClientRect();
        return {
          fillsBehindTools:
            picture.top < capsule.top &&
            picture.bottom >= capsule.bottom - 1 &&
            picture.left <= capsule.left + 1 &&
            picture.right >= capsule.right - 1,
          clippedToStage: getComputedStyle(stage).overflow === 'hidden',
          anchoredToSurface: (node as HTMLVideoElement).offsetParent === surface,
        };
      }),
    )
    .toEqual({ fillsBehindTools: glass, clippedToStage: !glass, anchoredToSurface: glass });
  await expect.poll(() => cameraThroughCapsule(send)).toBe(glass);
}

export function sendShot(tag: string, leaf: string): string {
  if (tag === 'desk' || tag === 'phone') return `passkey-${tag}-${leaf}.png`;
  return `passkey-phone-${leaf}-${tag}.png`;
}

// Fixed-viewport capture. The receive stage fits 1280×720 and 390×844, so the shot must not grow the page.
export async function shootReceive(
  page: Page,
  name: string,
  size: { width: number; height: number },
  controls: Locator[],
): Promise<void> {
  const viewport = page.viewportSize();
  if (viewport === null || viewport.width !== size.width || viewport.height !== size.height) {
    throw new Error(
      `viewport ${viewport?.width ?? 'missing'}×${viewport?.height ?? 'missing'} ` +
        `is not ${size.width}×${size.height} before ${name}`,
    );
  }
  await expectFitsViewport(
    page,
    page.getByTestId('passkey-receive-stage'),
    page.getByRole('button', { name: 'Bank purchase' }),
  );
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  if (overflow > 1) throw new Error(`horizontal overflow ${overflow} before ${name}`);
  for (let index = 0; index < controls.length; index += 1) {
    const control = controls[index];
    if (control === undefined) throw new Error(`required control is missing (${name} #${index})`);
    const box = await control.boundingBox();
    if (box === null) throw new Error(`required control bounding box is null (${name} #${index})`);
    const outside =
      box.y < 0 || box.y + box.height > viewport.height || box.x < 0 || box.x + box.width > viewport.width + 1;
    if (outside) {
      throw new Error(
        `required control is outside the viewport (${name} #${index}): ` +
          `x=${box.x} y=${box.y} width=${box.width} height=${box.height} viewport=${viewport.width}×${viewport.height}`,
      );
    }
  }
  await waitForGlassRest(page);
  await repaintVisibleStage(page.locator('main.passkey-receive-main'));
  await expect(page).toHaveScreenshot(name, { fullPage: false });
}

export async function enableReceiveShare(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: (data?: ShareData) => {
        (window as unknown as HistoryWindow).__dfxHandbookShared = data;
        return Promise.resolve();
      },
    });
  });
}

// The login layout clips inside overflow-auto. Expanding those nodes and growing the viewport is
// what makes each control fully visible instead of a 1280×720 crop.
export async function shoot(page: Page, name: string, controls: Locator[]): Promise<void> {
  await waitForGlassRest(page);
  await page.evaluate(() => {
    const expanded: HTMLElement[] = [];
    const collect = (): HTMLElement[] =>
      Array.from(document.querySelectorAll('*')).filter(
        (node): node is HTMLElement => node instanceof HTMLElement && node.scrollHeight > node.clientHeight,
      );
    const expand = (nodes: HTMLElement[]): void => {
      for (const node of nodes) {
        node.style.overflow = 'visible';
        node.style.height = 'auto';
        node.style.maxHeight = 'none';
        expanded.push(node);
      }
    };
    expand(collect());
    expand(collect());
    window.scrollTo(0, 0);
    for (const node of expanded) node.scrollTop = 0;
  });
  const scrollHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  if (scrollHeight > 5000) throw new Error(`document scroll height ${scrollHeight} exceeds 5000`);
  await page.setViewportSize({ width: 1280, height: Math.max(720, scrollHeight) });
  await page.evaluate(() => window.scrollTo(0, 0));
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error(`viewport is missing before ${name}`);
  for (let index = 0; index < controls.length; index += 1) {
    const control = controls[index];
    if (control === undefined) throw new Error(`required control is missing (${name} #${index})`);
    const box = await control.boundingBox();
    if (box === null) throw new Error(`required control bounding box is null (${name} #${index})`);
    if (box.y < 0 || box.y + box.height > viewport.height) {
      throw new Error(
        `required control is outside the viewport (${name} #${index}): ` +
          `y=${box.y} height=${box.height} viewport=${viewport.height}`,
      );
    }
  }
  await expect(page).toHaveScreenshot(name, { fullPage: true });
}

// Opaque neutral cover. A public baseline must not show recovery words, including these fixture words.
// The box is drawn only into the screenshot. The test still asserts the words are on screen.
const RECOVERY_WORD_MASK = '#808080';

export function maskRecoveryWords(page: Page): { mask: Locator[]; maskColor: string } {
  return { mask: [page.getByTestId('passkey-recovery-words')], maskColor: RECOVERY_WORD_MASK };
}

// The mask covers the list only in the PNG. Each row must already show a rendered word, not only its index.
// The word stays in the page: this check does not record it or write it out.
export async function expectRevealedRecoveryWords(page: Page): Promise<void> {
  const items = page.getByTestId('passkey-recovery-words').getByRole('listitem');
  await expect(items).toHaveCount(12);
  for (let index = 0; index < 12; index++) {
    const item = items.nth(index);
    const position = String(index + 1);
    await expect(item).toBeVisible();
    await expect(item.getByText(position, { exact: true })).toBeVisible();
    const rendered = (await item.innerText()).replace(/\s+/g, ' ').trim();
    const word = rendered.startsWith(position) ? rendered.slice(position.length).trim() : '';
    if (!/^[a-z]+$/.test(word)) throw new Error(`recovery list item ${position} has no rendered word`);
  }
}

// wallet-api registers without an e-mail. "Create a new wallet" opens the welcome step with the editable wallet
// name; its "Create wallet" button starts the passkey ceremony.
export async function registerThroughGuidance(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible();
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeVisible();
  await page.getByRole('button', { name: 'Create wallet' }).click();
}

// Context routes only, so page-level fixture routes stay untouched. Each spec calls this once while
// that file is loading, so the hook is attached to that file.
export function installPasskeySpecHooks(): void {
  test.beforeEach(async ({ context }) => {
    await installPasskeyBrandAssets(context);
  });
}
