import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { installPasskeyBrandAssets } from './helpers/passkey-brand-assets';
import { DESK_CREDENTIAL_BYTES, deskBase64Url, installDeskAuthenticator } from './passkey-desk-authenticator';

// The desk runs against wallet-api (front-api /v1/wallet/*). On localhost walletApiBitcoinNetwork()
// answers regtest, so every Bitcoin address the device derives from DESK_PRF_BYTES starts with bcrt1q.
const BCRT1_ADDRESS = /^bcrt1q[023456789acdefghjklmnpqrstuvwxyz]{38}$/;
const WALLET_TOKEN = 'visual-wallet-token';

type HistoryWindow = {
  __dfxUncaughtErrorEvents?: string[];
  __dfxHandbookShared?: ShareData;
  __dfxHandbookPasskeyBalance?: { chf: number; eur: number };
  __dfxHandbookPasskeySend?: (
    input: { destination: string; amount: string; feeRate: 'fast' | 'normal' | 'slow' },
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

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installLoginRoutes(page: Page, languages: DeskLanguage[] = LANGUAGES): Promise<void> {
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

async function stubPasskeyPlatform(page: Page, available: boolean): Promise<void> {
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

async function holdPasskeyPlatform(page: Page): Promise<void> {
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

async function openLogin(page: Page): Promise<void> {
  await installLoginRoutes(page);
  await page.goto('/login?feature=Passkey&lang=en');
  await expect(page.getByText('Login to DFX Services', { exact: true })).toBeVisible();
}

async function waitForPlatform(page: Page): Promise<void> {
  await page.waitForFunction(
    () => (window as unknown as { __passkeyPlatformReady?: boolean }).__passkeyPlatformReady === true,
  );
}

const DESK_CHALLENGE = {
  challengeId: '11111111-1111-4111-8111-111111111111',
  challenge: deskBase64Url(Array.from({ length: 32 }, (_, index) => index + 1)),
  rpId: 'localhost',
  timeout: 600000,
};

// The launch configuration: Bitcoin on-chain only. The app renders what GET /v1/wallet/config enables.
const BITCOIN_ONLY = { families: { bitcoin: true, evm: false, spark: false } };

// wallet-api session answer of register/finish and authenticate/finish (wallet session, not a DFX token).
const DESK_SESSION = { token: WALLET_TOKEN, credentialId: deskBase64Url(DESK_CREDENTIAL_BYTES) };

const DESK_FEES = {
  blockchain: 'BitcoinRegtest',
  source: 'fallback',
  unit: 'sat/vB',
  rates: { fast: 3, normal: 2, slow: 1 },
};

// The fiat value wallet-api names for the account's 150 000 sats per currency (the SDK asks in lower
// case). The app shows it as it is and converts nothing. Placeholder values, not real prices.
const DESK_FIAT: Record<string, number> = { chf: 120, eur: 105, usd: 135 };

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

// Every wallet-api route the desk calls, matched by path suffix so the spec does not pin the
// passkey route prefix of the SDK. The answers follow the wallet-api HTTP contract.
async function installDeskRoutes(page: Page): Promise<void> {
  await page.route('**/v1/wallet/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (method === 'GET' && path.endsWith('/wallet/config')) return fulfillJson(route, BITCOIN_ONLY);
    if (method === 'POST' && path.endsWith('/register/begin')) return fulfillJson(route, DESK_CHALLENGE);
    if (method === 'POST' && path.endsWith('/register/finish')) return fulfillJson(route, DESK_SESSION);
    if (method === 'POST' && path.endsWith('/authenticate/begin')) return fulfillJson(route, DESK_CHALLENGE);
    if (method === 'POST' && path.endsWith('/authenticate/finish')) return fulfillJson(route, DESK_SESSION);
    if (method === 'POST' && path.endsWith('/revoke/begin')) return fulfillJson(route, DESK_CHALLENGE);
    if (method === 'POST' && path.endsWith('/revoke/finish')) return fulfillJson(route, {});
    if (method === 'GET' && path.endsWith('/credentials')) {
      return fulfillJson(route, [{ credentialId: DESK_SESSION.credentialId }]);
    }
    if (path.endsWith('/addresses')) return fulfillJson(route, method === 'GET' ? [] : {});
    if (method === 'POST' && path.endsWith('/diagnostics')) return fulfillJson(route, {});
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/account')) {
      return fulfillJson(route, deskAccount(postedAddresses(request.postData())));
    }
    if (method === 'GET' && path.endsWith('/bitcoin/BitcoinRegtest/fees')) return fulfillJson(route, DESK_FEES);
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/balance-history')) {
      return fulfillJson(route, deskBalanceHistory(request.postData()));
    }
    return fulfillJson(route, { statusCode: 404, code: 'NotFound', message: 'Not mocked' }, 404);
  });
}

// A 500 is not a 4xx, so the client retries begin and finish once. Both finish calls must stay 500.
// Login posts authenticate/begin before credentials.get. An empty body there is a generic error
// and never reaches the dismissed prompt that opens the account choice.
async function installRegisterErrorRoutes(page: Page): Promise<void> {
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

async function openDesk(
  page: Page,
  mode: 'unlocked' | 'locked',
  dismissFirstGet = false,
  options: { borderless?: boolean; languages?: DeskLanguage[] } = {},
): Promise<void> {
  await installDeskAuthenticator(page, mode !== 'locked', dismissFirstGet);
  await installLoginRoutes(page, options.languages);
  await installDeskRoutes(page);
  await page.goto(`/login?feature=Passkey&lang=en${options.borderless ? '&borderless=1' : ''}`);
  await expect(page.getByText('Login to DFX Services', { exact: true })).toBeVisible();
  await page.locator('img[src$="login-passkey.jpg"]').click();
  await waitForPlatform(page);
}

// Bitcoin only: one Regtest row with the device's receive address after discovery (index 1, since
// index 0 is used), and no EVM or Spark row.
async function expectBitcoinOnlyRows(page: Page): Promise<void> {
  const rows = page.locator('li [title]');
  await expect(rows).toHaveCount(1);
  expect(await rows.first().getAttribute('title')).toMatch(BCRT1_ADDRESS);
  await expect(page.getByText('Bitcoin Regtest').first()).toBeVisible();
  await expect(page.locator('li [title^="0x"]')).toHaveCount(0);
  await expect(page.locator('li [title^="spark1"]')).toHaveCount(0);
}

async function registerUnlockedDesk(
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

async function openSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
}

async function openRevoke(page: Page): Promise<void> {
  await openSettings(page);
  await page.getByRole('button', { name: 'Block passkey' }).click();
}

async function deskControls(page: Page): Promise<Locator[]> {
  return ['Settings', 'Receive', 'Send'].map((name) => page.getByRole('button', { name, exact: true }));
}

// Camera, blocked camera and manual entry use the Send heading.
const SEND_PAGE = 'Send';
const RECEIVE_PAGE = 'Receive';

// A wallet subpage: its own route, a heading with the page title and a Back button.
function walletPage(page: Page, title: string): Locator {
  return page.getByRole('region', { name: title });
}

async function pageControls(page: Page, title: string): Promise<Locator[]> {
  const region = walletPage(page, title);
  return [region.getByRole('button', { name: 'Back' }), region.getByRole('heading', { level: 1, name: title })];
}

// Receive opens the QR page and Send opens the camera. The assertions keep the feature flag but do
// not assume the router preserves the language parameter.
async function openReceive(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(page).toHaveURL(/\/wallet\/receive\?feature=Passkey(?:&|$)/);
  await expect(page).not.toHaveURL(/\/wallet\/receive\/address/);
}

async function openSend(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page).toHaveURL(/\/wallet\/send\?feature=Passkey(?:&|$)/);
  await expect(page).not.toHaveURL(/\/wallet\/send\/address/);
}

type BankBaselineDevice = 'phone' | 'desk';

const BANK_BASELINE_VIEWPORTS: Record<BankBaselineDevice, { width: number; height: number }> = {
  phone: { width: 390, height: 844 },
  desk: { width: 1280, height: 720 },
};

async function expectNoPageErrors(page: Page, run: () => Promise<void>): Promise<void> {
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

async function captureBankPurchasePending(page: Page, device: BankBaselineDevice): Promise<void> {
  await page.setViewportSize(BANK_BASELINE_VIEWPORTS[device]);
  await registerUnlockedDesk(page);
  await installPendingDfxRoutes(page);
  await openReceive(page);
  const receive = walletPage(page, RECEIVE_PAGE);
  const buy = receive.getByRole('button', { name: 'Bank purchase' });
  await buy.click();
  await expect(page).toHaveURL(/\/wallet\/receive\?feature=Passkey(?:&|$)/);
  await expect(page).not.toHaveURL(/\/wallet\/buy/);
  await expect(page).not.toHaveURL(/\/buy/);
  await expect(receive.getByRole('heading', { level: 1, name: 'Receive' })).toBeVisible();
  await expect(receive.getByTestId('passkey-receive-qr')).toBeVisible();
  await expect(receive.getByRole('heading', { level: 1, name: 'Buy with a bank transfer' })).toHaveCount(0);
  await expect(page.getByTestId('passkey-handoff-spinner')).toHaveCount(0);
  await expect(page.getByText('Connecting to your DFX account…')).toHaveCount(0);
  await expect(buy).toBeDisabled();
  await shootFitted(
    page,
    `passkey-${device}-receive-bank-pending.png`,
    receive.getByTestId('passkey-receive-stage'),
    buy,
  );
}

async function captureBankSalePending(page: Page, device: BankBaselineDevice): Promise<void> {
  await page.setViewportSize(BANK_BASELINE_VIEWPORTS[device]);
  await openCameraFixture(page);
  await registerUnlockedDesk(page);
  await installPendingDfxRoutes(page);
  await openSend(page);
  const send = walletPage(page, SEND_PAGE);
  await send.getByRole('button', { name: 'To bank', exact: true }).click();
  const opening = send.getByRole('button', { name: 'Opening…', exact: true });
  await expect(page).toHaveURL(/\/wallet\/send\?feature=Passkey(?:&|$)/);
  await expect(page).not.toHaveURL(/\/wallet\/sell/);
  await expect(page).not.toHaveURL(/\/sell(?:\?|$)/);
  await expect(send.getByRole('heading', { level: 1, name: 'Send' })).toBeVisible();
  await expect(send.getByRole('button', { name: 'Paste' })).toBeVisible();
  await expect(send.getByRole('heading', { level: 1, name: 'Sell to my bank account' })).toHaveCount(0);
  await expect(page.getByTestId('passkey-handoff-spinner')).toHaveCount(0);
  await expect(page.getByText('Connecting to your DFX account…')).toHaveCount(0);
  await expect(opening).toBeDisabled();
  await expect(opening).toHaveAttribute('aria-busy', 'true');
  await shootFitted(page, `passkey-${device}-send-bank-pending.png`, send.getByTestId('passkey-send-camera'), opening);
}

async function captureBankPurchaseError(page: Page, device: BankBaselineDevice): Promise<void> {
  await page.setViewportSize(BANK_BASELINE_VIEWPORTS[device]);
  await registerUnlockedDesk(page);
  await installFailedDfxRoutes(page);
  await openReceive(page);
  const receive = walletPage(page, RECEIVE_PAGE);
  const buy = receive.getByRole('button', { name: 'Bank purchase' });
  await buy.click();
  await expect(page).toHaveURL(/\/wallet\/receive\?feature=Passkey(?:&|$)/);
  const notice = receive.getByTestId('passkey-receive-dfx');
  await expect(notice).toContainText('DFX could not be reached');
  await expect(notice).toContainText('Your wallet is fine. Try again in a moment.');
  await expect(receive.getByText('DFX sign-in failed.')).toHaveCount(0);
  await expect(buy).toBeEnabled();
  await shootFitted(
    page,
    `passkey-${device}-receive-bank-error.png`,
    receive.getByTestId('passkey-receive-stage'),
    buy,
  );
}

async function captureBankSaleError(page: Page, device: BankBaselineDevice): Promise<void> {
  await page.setViewportSize(BANK_BASELINE_VIEWPORTS[device]);
  await openCameraFixture(page);
  await registerUnlockedDesk(page);
  await installFailedDfxRoutes(page);
  await openSend(page);
  const send = walletPage(page, SEND_PAGE);
  await send.getByRole('button', { name: 'To bank', exact: true }).click();
  await expect(page).toHaveURL(/\/wallet\/send\?feature=Passkey(?:&|$)/);
  const notice = send.getByTestId('passkey-send-dfx');
  const bank = send.getByRole('button', { name: 'To bank', exact: true });
  await expect(notice).toContainText('DFX could not be reached');
  await expect(notice).toContainText('Your wallet is fine. Try again in a moment.');
  await expect(send.getByText('DFX sign-in failed.')).toHaveCount(0);
  await expect(send.getByText('Camera access is blocked.')).toHaveCount(0);
  await expect(bank).toBeEnabled();
  await shootFitted(page, `passkey-${device}-send-bank-error.png`, send.getByTestId('passkey-send-camera'), bank);
}

const SEND_DESTINATION = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080';
const SEND_TXID = 'a'.repeat(64);
const PREPARE_CHECK = 'The network fee rate of this payment is above the current fast rate.';

type HandbookSendMode = 'complete' | 'sending' | 'prepare-error' | 'confirmed-error' | 'insufficient';

// Replaces only the desk send callback. wallet-api still answers fees; nothing is signed or broadcast.
async function installHandbookSend(page: Page, mode: HandbookSendMode): Promise<void> {
  await page.addInitScript((next: HandbookSendMode) => {
    const fees = {
      fast: { fee: 213, feeRate: 3 },
      normal: { fee: 141, feeRate: 2 },
      slow: { fee: 71, feeRate: 1 },
    };
    const historyWindow = window as HistoryWindow;
    historyWindow.__dfxHandbookPasskeySend = async (input, confirm) => {
      if (next === 'insufficient') throw new Error('Insufficient funds');
      if (next === 'prepare-error') {
        throw new Error('The network fee rate of this payment is above the current fast rate.');
      }
      const summary = fees[input.feeRate];
      const amount = input.amount === 'max' ? 15000 : Number(input.amount);
      const accepted = await confirm({
        destination: input.destination,
        amount,
        fee: summary.fee,
        feeRate: summary.feeRate,
        change: 0,
      });
      if (!accepted) throw new Error('Payment cancelled');
      if (next === 'confirmed-error') throw new Error('Broadcast failed');
      if (next === 'sending') return new Promise(() => undefined);
      return { txid: 'a'.repeat(64) };
    };
  }, mode);
}

async function openSendAmount(page: Page): Promise<Locator> {
  const send = walletPage(page, SEND_PAGE);
  await send.getByRole('button', { name: 'Enter', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Enter address' });
  await dialog.getByRole('textbox', { name: 'Bitcoin address' }).fill(SEND_DESTINATION);
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  const amount = page.getByTestId('passkey-send-amount');
  await expect(amount).toBeVisible();
  await expect(amount.getByText('Available 150000 sats', { exact: true })).toBeVisible();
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

async function openBlockedCamera(page: Page): Promise<Locator> {
  await denyCameraForScreenshot(page);
  await registerUnlockedDesk(page);
  await openSend(page);
  return walletPage(page, SEND_PAGE);
}

async function openCameraFixture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    class BarcodeDetectorStub {
      detect() {
        return Promise.resolve([]);
      }
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: BarcodeDetectorStub });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop() {} }] }) },
    });
  });
}

async function captureManualRecipient(page: Page, device: BankBaselineDevice): Promise<void> {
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

// Receive tiles use the reference columns, not the camera four-slot window.
async function expectReceiveTile(tile: Locator, width: { min: number; max: number }): Promise<void> {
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
  expect(metrics.background).toBe('rgb(255, 255, 255)');
}

function nearReceive(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThan(2);
}

// The outer address card, not the QR frame. A missing border or a desk top/bottom shift fails here.
async function expectReceiveCanvas(page: Page, receive: Locator, kind: 'desk' | 'phone'): Promise<void> {
  const card = receive.getByTestId('passkey-receive-card');
  const qr = receive.getByTestId('passkey-receive-qr');
  const copy = receive.getByRole('button', { name: 'Copy' });
  const heading = receive.getByRole('heading', { level: 1, name: RECEIVE_PAGE });
  await expect(heading).toHaveText('Receive');
  await expect(page).toHaveTitle(/^Receive · DFX Wallet$/);
  const chrome = await card.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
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
  expect(chrome.borderTopColor).toBe('rgb(234, 236, 240)');
  expect(chrome.background).toBe('rgb(255, 255, 255)');
  expect(chrome.radius).toBe('16px');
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
    nearReceive(headingBox.x, 420);
    nearReceive(headerBox.y, 24);
  } else {
    nearReceive(cardBox.x, 20);
    nearReceive(cardBox.width, 350);
    nearReceive(headerBox.y, 0);
    nearReceive(headingBox.x, 60);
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
async function repaintVisibleStage(stage: Locator): Promise<void> {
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

async function shootFitted(page: Page, name: string, panel: Locator, dfx?: Locator): Promise<void> {
  await expectFitsViewport(page, panel, dfx);
  await expect(page).toHaveScreenshot(name, { fullPage: false });
}

async function expectSendTileRow(send: Locator): Promise<void> {
  const paste = send.getByRole('button', { name: 'Paste', exact: true });
  const enter = send.getByRole('button', { name: 'Enter', exact: true });
  const contacts = send.getByRole('button', { name: 'Contacts', exact: true });
  const bank = send.getByRole('button', { name: 'To bank', exact: true });
  await expect(paste).toBeEnabled();
  await expect(enter).toBeEnabled();
  await expect(contacts).toBeVisible();
  await expect(contacts).toBeDisabled();
  await expect(bank).toBeEnabled();
  const boxes = await Promise.all([paste, enter, contacts, bank].map(async (tile) => tile.boundingBox()));
  if (boxes.some((box) => box === null)) throw new Error('send tile geometry is missing');
  const placed = boxes as { y: number }[];
  const tops = placed.map((box) => box.y);
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(2);
}

function sendShot(tag: string, leaf: string): string {
  if (tag === 'desk' || tag === 'phone') return `passkey-${tag}-${leaf}.png`;
  return `passkey-phone-${leaf}-${tag}.png`;
}

// Fixed-viewport capture. The receive stage fits 1280×720 and 390×844, so the shot must not grow the page.
async function shootReceive(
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
  await repaintVisibleStage(page.locator('main.passkey-receive-main'));
  await expect(page).toHaveScreenshot(name, { fullPage: false });
}

async function enableReceiveShare(page: Page): Promise<void> {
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
async function shoot(page: Page, name: string, controls: Locator[]): Promise<void> {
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

// On a phone the buttons follow the content. The gap from the bottom of the last element inside
// the content block to the top of the first button is the button area's pt-6 (24px), at most 32px.
// Pinning the buttons to the bottom of the screen leaves the empty height of the screen there.
async function expectButtonsFollowContent(page: Page): Promise<void> {
  const gap = await page.locator('[data-testid=passkey-flow]').evaluate((flow) => {
    const lastContent = flow.firstElementChild?.lastElementChild ?? null;
    const button = flow.children[1]?.querySelector('button') ?? null;
    if (lastContent === null || button === null) return null;
    return button.getBoundingClientRect().top - lastContent.getBoundingClientRect().bottom;
  });
  if (gap === null) throw new Error('passkey flow content or first button has no bounding box');
  expect(gap).toBeLessThanOrEqual(32);
}

// Opaque neutral cover. A public baseline must not show recovery words, including these fixture words.
// The box is drawn only into the screenshot. The test still asserts the words are on screen.
const RECOVERY_WORD_MASK = '#808080';

function maskRecoveryWords(page: Page): { mask: Locator[]; maskColor: string } {
  return { mask: [page.getByTestId('passkey-recovery-words')], maskColor: RECOVERY_WORD_MASK };
}

// The mask covers the list only in the PNG. Each row must already show a rendered word, not only its index.
// The word stays in the page: this check does not record it or write it out.
async function expectRevealedRecoveryWords(page: Page): Promise<void> {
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

// wallet-api registers without an e-mail. "Open a new account" opens the welcome step with the editable wallet
// name; its "Create wallet" button starts the passkey ceremony.
async function registerThroughGuidance(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Do you already have an account?')).toBeVisible();
  await page.getByRole('button', { name: 'Open a new account' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to your DFX wallet' })).toBeVisible();
  await page.getByRole('button', { name: 'Create wallet' }).click();
}

// Context routes only, so page-level fixture routes stay untouched. Both describes below share this.
test.beforeEach(async ({ context }) => {
  await installPasskeyBrandAssets(context);
});

test.describe('Passkey login', () => {
  test('shows the passkey tile when the feature flag is set', async ({ page }) => {
    await openLogin(page);
    const tiles = [
      page.locator('img[src$="cryptowallet_en.jpg"]'),
      page.locator('img[src$="mail_en.jpg"]'),
      page.locator('img[src$="login-passkey.jpg"]'),
    ];
    for (const tile of tiles) {
      await expect(tile).toBeVisible();
      await expect.poll(() => tile.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    }
    await shoot(page, 'passkey-login-tiles.png', tiles);
  });

  test('opens registration and login when this browser can use passkeys', async ({ page }) => {
    await stubPasskeyPlatform(page, true);
    await openLogin(page);
    await page.locator('img[src$="login-passkey.jpg"]').click();
    await waitForPlatform(page);
    await expect(page.getByText('This browser has no passkey support')).toHaveCount(0);
    await expect(page.getByText('Log in with your passkey')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in' })).toBeEnabled();
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-login-available.png', { fullPage: true });
  });

  test('opens the passkey placeholder when this browser has no passkeys', async ({ page }) => {
    await stubPasskeyPlatform(page, false);
    await openLogin(page);
    await page.locator('img[src$="login-passkey.jpg"]').click();
    await expect(page.getByText('This browser has no passkey support')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Passkey' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Close' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-blocked.png', { fullPage: true });
  });

  test('shows the preparing card while the platform check is open', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await holdPasskeyPlatform(page);
    await openLogin(page);
    await page.locator('img[src$="login-passkey.jpg"]').click();
    await expect(page.getByText('Preparing your login…', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in' })).toHaveCount(0);
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await page
      .getByTestId('passkey-dfx-spinner')
      .locator('img')
      .evaluate((node) => (node as HTMLImageElement).decode());
    await expect(page).toHaveScreenshot('passkey-login-preparing.png', { fullPage: true });
  });

  test('shows the register error on the form', async ({ page }) => {
    await installDeskAuthenticator(page, true, true);
    await installLoginRoutes(page);
    await installRegisterErrorRoutes(page);
    await page.goto('/login?feature=Passkey&lang=en');
    await expect(page.getByText('Login to DFX Services', { exact: true })).toBeVisible();
    await page.locator('img[src$="login-passkey.jpg"]').click();
    await waitForPlatform(page);
    await registerThroughGuidance(page);
    const sentence = page.getByText('Something went wrong. Please try again.', { exact: true });
    await expect(sentence).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-login-error.png', { fullPage: true });
  });

  test('shows the sentence when the passkey cannot hold a wallet', async ({ page }) => {
    await installDeskAuthenticator(page, false, true);
    await installLoginRoutes(page);
    await installRegisterErrorRoutes(page);
    await page.goto('/login?feature=Passkey&lang=en');
    await expect(page.getByText('Login to DFX Services', { exact: true })).toBeVisible();
    await page.locator('img[src$="login-passkey.jpg"]').click();
    await waitForPlatform(page);
    await registerThroughGuidance(page);
    const sentence = page.getByText('This passkey cannot hold a wallet on this device.', { exact: true });
    await expect(sentence).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close' })).toHaveCount(0);
    await expect(page.getByText('Something went wrong. Please try again.', { exact: true })).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-login-prf.png', { fullPage: true });
  });

  test('shows the unlocked desk after registration', async ({ page }) => {
    await registerUnlockedDesk(page);
    await page.mouse.move(0, 0);
    await shoot(page, 'passkey-desk-unlocked.png', await deskControls(page));
  });

  test('opens the QR page from Receive and returns Back to the wallet', async ({ page }) => {
    await registerUnlockedDesk(page);
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await expect(page).toHaveURL(/\/wallet\/receive\?feature=Passkey(?:&|$)/);
    await expect(page).not.toHaveURL(/\/wallet\/receive\/address/);
    const receive = walletPage(page, RECEIVE_PAGE);
    await expect(receive.getByRole('heading', { level: 1, name: 'Receive' })).toBeFocused();
    await expect(page).toHaveTitle(/^Receive · DFX Wallet$/);
    const buy = receive.getByRole('button', { name: 'Bank purchase' });
    await expect(receive.getByRole('button', { name: 'Copy' })).toBeEnabled();
    await expect(buy).toBeEnabled();
    await expect(buy.locator('svg')).toHaveCount(1);
    await expect(buy.locator('path[d="M9 6l6 6-6 6"]')).toHaveCount(0);
    await expect(receive.getByRole('button', { name: /Receive Bitcoin to my address/ })).toHaveCount(0);
    await expect(receive.getByRole('button', { name: /Buy with a bank transfer/ })).toHaveCount(0);

    // Back returns to /wallet. The desk was opened on /login, so Back replaces the page instead of
    // walking history back to the login screen.
    await receive.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet\?feature=Passkey(?:&|$)/);
    await expect(page.getByRole('button', { name: 'Receive', exact: true })).toBeFocused();
  });

  test('opens the camera from Send and keeps browser history with the wallet', async ({ page }) => {
    await registerUnlockedDesk(page);
    // The registration starts on /login. Use the Receive page's Back control to enter /wallet.
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await walletPage(page, RECEIVE_PAGE).getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet\?feature=Passkey(?:&|$)/);
    const source = page.url();
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page).toHaveURL(/\/wallet\/send\?feature=Passkey(?:&|$)/);
    await expect(page).not.toHaveURL(/\/wallet\/send\/address/);
    const send = walletPage(page, SEND_PAGE);
    const bank = send.getByRole('button', { name: 'To bank', exact: true });
    await expect(send.getByRole('button', { name: 'Paste' })).toBeEnabled();
    await expect(send.getByRole('button', { name: 'Enter' })).toBeEnabled();
    await expect(send.getByRole('button', { name: 'Contacts', exact: true })).toBeDisabled();
    await expect(bank).toBeEnabled();
    await expect(bank.locator('svg')).toHaveCount(1);
    await expect(bank.locator('path[d="M9 6l6 6-6 6"]')).toHaveCount(0);
    await expect(send.getByRole('button', { name: /Send Bitcoin to an address/ })).toHaveCount(0);
    await expect(send.getByRole('button', { name: /Sell to my bank account/ })).toHaveCount(0);

    // Genuine browser Back returns to the entry captured above. The wallet view stays on it.
    // In-app Back is a separate control and is not this path.
    await page.goBack();
    expect(page.url()).toBe(source);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Receive', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(/\/wallet\/send\?feature=Passkey(?:&|$)/);
    await expect(walletPage(page, SEND_PAGE).getByRole('button', { name: 'Enter' })).toBeVisible();
  });

  test('stays on the QR page while a bank purchase sign-in waits', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankPurchasePending(page, 'phone'));
  });

  test('stays on the QR page while a bank purchase sign-in waits on desktop', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankPurchasePending(page, 'desk'));
  });

  test('stays on the camera page while a bank sale sign-in waits', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankSalePending(page, 'phone'));
  });

  test('stays on the camera page while a bank sale sign-in waits on desktop', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankSalePending(page, 'desk'));
  });

  test('shows a failed bank purchase sign-in on the receive page', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankPurchaseError(page, 'phone'));
  });

  test('shows a failed bank purchase sign-in on the receive page on desktop', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankPurchaseError(page, 'desk'));
  });

  test('shows a failed bank sale sign-in on the send page', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankSaleError(page, 'phone'));
  });

  test('shows a failed bank sale sign-in on the send page on desktop', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankSaleError(page, 'desk'));
  });

  test('shows the Bitcoin Regtest receive address on the unlocked desk', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openReceive(page);
    const receive = walletPage(page, RECEIVE_PAGE);
    // Bitcoin is the only enabled family, so its address shows without a family row.
    await expect(receive.getByRole('button', { name: 'Bitcoin Regtest', exact: true })).toHaveCount(0);
    await expect(receive.getByRole('button', { name: 'EVM', exact: true })).toHaveCount(0);
    await expect(receive.getByRole('button', { name: 'Spark', exact: true })).toHaveCount(0);
    const address = page.getByTestId('passkey-receive-address');
    expect(await address.getAttribute('aria-label')).toMatch(BCRT1_ADDRESS);
    const copy = page.getByRole('button', { name: 'Copy' });
    const bank = page.getByRole('button', { name: 'Bank purchase' });
    await expect(copy).toBeVisible();
    await expect(bank).toBeVisible();
    await expect(page.getByRole('button', { name: 'Share' })).toHaveCount(0);
    await expect(bank.locator('svg')).toHaveCount(1);
    const qr = page.locator('[data-testid=passkey-receive-qr]');
    await expect(qr).toBeVisible();
    await expect(qr.locator('svg')).toBeVisible();
    await expectReceiveTile(copy, { min: 248, max: 264 });
    await expectReceiveTile(bank, { min: 248, max: 264 });
    const copyBox = await copy.boundingBox();
    const bankBox = await bank.boundingBox();
    const receiveBox = await receive.boundingBox();
    const qrBox = await qr.boundingBox();
    if (copyBox === null || bankBox === null || receiveBox === null || qrBox === null) {
      throw new Error('receive tile geometry is missing');
    }
    expect(copyBox.height).toBeLessThan(80);
    expect(bankBox.height).toBeLessThan(80);
    const tileGap = bankBox.x - (copyBox.x + copyBox.width);
    expect(tileGap).toBeGreaterThan(6);
    expect(tileGap).toBeLessThan(10);
    const groupRight = receiveBox.x + receiveBox.width - (bankBox.x + bankBox.width);
    const groupLeft = copyBox.x - receiveBox.x;
    expect(Math.abs(groupLeft - groupRight)).toBeLessThan(2);
    expect(groupLeft).toBeGreaterThan(16);
    expect(groupLeft).toBeLessThan(28);
    expect(Math.abs(qrBox.width - qrBox.height)).toBeLessThan(2);
    const frame = await qr.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        paddingTop: style.paddingTop,
        borderTopWidth: style.borderTopWidth,
        radius: style.borderTopLeftRadius,
        borderTopColor: style.borderTopColor,
        background: style.backgroundColor,
      };
    });
    expect(frame.paddingTop).toBe('10px');
    expect(frame.borderTopWidth).toBe('1px');
    expect(frame.radius).toBe('12px');
    expect(frame.borderTopColor).toBe('rgb(234, 236, 240)');
    expect(frame.background).toBe('rgb(255, 255, 255)');
    const addressStyle = await address.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        fontSize: style.fontSize,
        columnGap: style.columnGap,
        lineHeight: style.lineHeight,
        columns: style.gridTemplateColumns.split(' ').filter((part) => part !== '').length,
        color: style.color,
        fontFamily: style.fontFamily,
      };
    });
    expect(addressStyle.fontSize).toBe('15px');
    expect(addressStyle.columnGap).toBe('12px');
    expect(addressStyle.lineHeight).toBe('24px');
    expect(addressStyle.columns).toBe(4);
    expect(addressStyle.color).toBe('rgb(7, 36, 64)');
    expect(addressStyle.fontFamily.toLowerCase()).toContain('source code pro');
    await expectReceiveCanvas(page, receive, 'desk');
    await shootReceive(page, 'passkey-desk-receive-bitcoin.png', { width: 1280, height: 720 }, [
      ...(await pageControls(page, RECEIVE_PAGE)),
      page.getByRole('button', { name: 'Copy' }),
      page.getByRole('button', { name: 'Bank purchase' }),
      qr,
    ]);
  });

  test('shows the receive address with Copy and Share when the browser can share', async ({ page }) => {
    await enableReceiveShare(page);
    await registerUnlockedDesk(page);
    await openReceive(page);
    await expect(page).toHaveURL(/\/wallet\/receive\?feature=Passkey(?:&|$)/);
    await expect(page).not.toHaveURL(/\/address/);
    const copy = page.getByRole('button', { name: 'Copy' });
    const share = page.getByRole('button', { name: 'Share' });
    const bank = page.getByRole('button', { name: 'Bank purchase' });
    await expect(copy).toBeVisible();
    await expect(share).toBeVisible();
    await expect(bank).toBeVisible();
    const qr = page.locator('[data-testid=passkey-receive-qr]');
    await expect(qr).toBeVisible();
    await expectReceiveTile(copy, { min: 160, max: 176 });
    await expectReceiveTile(share, { min: 160, max: 176 });
    await expectReceiveTile(bank, { min: 160, max: 176 });
    const copyBox = await copy.boundingBox();
    const shareBox = await share.boundingBox();
    const bankBox = await bank.boundingBox();
    const receive = walletPage(page, RECEIVE_PAGE);
    const receiveBox = await receive.boundingBox();
    if (copyBox === null || shareBox === null || bankBox === null || receiveBox === null) {
      throw new Error('receive tile geometry is missing');
    }
    const gap = shareBox.x - (copyBox.x + copyBox.width);
    const bankGap = bankBox.x - (shareBox.x + shareBox.width);
    expect(gap).toBeGreaterThan(6);
    expect(gap).toBeLessThan(10);
    expect(bankGap).toBeGreaterThan(6);
    expect(bankGap).toBeLessThan(10);
    const groupRight = receiveBox.x + receiveBox.width - (bankBox.x + bankBox.width);
    const groupLeft = copyBox.x - receiveBox.x;
    expect(Math.abs(groupLeft - groupRight)).toBeLessThan(2);
    expect(groupLeft).toBeGreaterThan(16);
    expect(groupLeft).toBeLessThan(28);
    await expectReceiveCanvas(page, receive, 'desk');
    await shootReceive(page, 'passkey-desk-receive-bitcoin-share.png', { width: 1280, height: 720 }, [
      ...(await pageControls(page, RECEIVE_PAGE)),
      copy,
      share,
      bank,
      qr,
    ]);
  });

  test('shows the 390 phone receive address with Copy and Share when sharing is supported', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enableReceiveShare(page);
    await registerUnlockedDesk(page);
    await openReceive(page);
    const receive = walletPage(page, RECEIVE_PAGE);
    const copy = receive.getByRole('button', { name: 'Copy' });
    const share = receive.getByRole('button', { name: 'Share' });
    const bank = receive.getByRole('button', { name: 'Bank purchase' });
    await expect(copy).toBeVisible();
    await expect(share).toBeVisible();
    await expect(bank).toBeVisible();
    const qr = receive.locator('[data-testid=passkey-receive-qr]');
    await expect(qr.locator('svg')).toBeVisible();
    await expectReceiveTile(copy, { min: 104, max: 120 });
    await expectReceiveTile(share, { min: 104, max: 120 });
    await expectReceiveTile(bank, { min: 104, max: 120 });
    const copyBox = await copy.boundingBox();
    const shareBox = await share.boundingBox();
    const bankBox = await bank.boundingBox();
    const receiveBox = await receive.boundingBox();
    if (copyBox === null || shareBox === null || bankBox === null || receiveBox === null) {
      throw new Error('receive tile geometry is missing');
    }
    const gap = shareBox.x - (copyBox.x + copyBox.width);
    const bankGap = bankBox.x - (shareBox.x + shareBox.width);
    expect(gap).toBeGreaterThan(6);
    expect(gap).toBeLessThan(10);
    expect(bankGap).toBeGreaterThan(6);
    expect(bankGap).toBeLessThan(10);
    const groupRight = receiveBox.x + receiveBox.width - (bankBox.x + bankBox.width);
    expect(Math.abs(copyBox.x - receiveBox.x - groupRight)).toBeLessThan(12);
    expect(copyBox.x - receiveBox.x).toBeGreaterThan(12);
    expect(copyBox.x - receiveBox.x).toBeLessThan(28);
    await expectReceiveCanvas(page, receive, 'phone');
    await shootReceive(page, 'passkey-phone-receive-bitcoin-share.png', { width: 390, height: 844 }, [
      ...(await pageControls(page, RECEIVE_PAGE)),
      copy,
      share,
      bank,
      qr,
    ]);
  });

  const sendDesk = { width: 1280, height: 720, tag: 'desk' };
  const sendPhone = { width: 390, height: 844, tag: 'phone' };
  const sendPair = [sendDesk, sendPhone];
  const sendHeights = [
    sendDesk,
    sendPhone,
    { width: 390, height: 667, tag: 'h667' },
    { width: 390, height: 560, tag: 'h560' },
  ];

  for (const viewport of sendHeights) {
    test(`shows the live send camera at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const send = walletPage(page, SEND_PAGE);
      await expect(send.getByTestId('passkey-send-scan')).toBeVisible();
      await expect(send.getByText('Point the camera at a Bitcoin QR code', { exact: true })).toBeVisible();
      await expectSendTileRow(send);
      await shootFitted(
        page,
        sendShot(viewport.tag, 'send-camera'),
        send.getByTestId('passkey-send-camera'),
        send.getByRole('button', { name: 'To bank', exact: true }),
      );
    });
  }

  for (const viewport of sendPair) {
    test(`shows the send camera off at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const send = await openBlockedCamera(page);
      await expect(send.getByText('Camera access is off', { exact: true })).toBeVisible();
      await expect(
        send.getByText('Allow the camera to scan a QR code, or paste or enter the address below.'),
      ).toBeVisible();
      await expect(send.getByRole('button', { name: 'Allow camera' })).toBeVisible();
      await expect(send.getByText('Camera access is blocked.')).toHaveCount(0);
      await expectSendTileRow(send);
      await shootFitted(
        page,
        sendShot(viewport.tag, 'send-denied'),
        send.getByTestId('passkey-send-camera'),
        send.getByRole('button', { name: 'To bank', exact: true }),
      );
    });

    test(`shows send scanning unsupported at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.addInitScript(() => {
        Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: undefined });
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
      });
      await registerUnlockedDesk(page);
      await openSend(page);
      const send = walletPage(page, SEND_PAGE);
      await expect(send.getByRole('status')).toHaveText('QR scanning is not available in this browser.');
      await expect(send.getByRole('button', { name: 'Allow camera' })).toHaveCount(0);
      await expectSendTileRow(send);
      await shootFitted(
        page,
        sendShot(viewport.tag, 'send-scan-unsupported'),
        send.getByTestId('passkey-send-camera'),
        send.getByRole('button', { name: 'To bank', exact: true }),
      );
    });

    test(`shows paste unavailable on send at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { readText: () => Promise.reject(new Error('denied')) },
        });
      });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const send = walletPage(page, SEND_PAGE);
      await send.getByRole('button', { name: 'Paste', exact: true }).click();
      await expect(send.getByText('Paste is not available in this browser.', { exact: true })).toBeVisible();
      await expect(page.getByTestId('passkey-send-amount')).toHaveCount(0);
      await shootFitted(
        page,
        sendShot(viewport.tag, 'send-paste'),
        send.getByTestId('passkey-send-camera'),
        send.getByRole('button', { name: 'To bank', exact: true }),
      );
    });

    test(`shows the empty paste notice on send at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { readText: () => Promise.resolve('   ') },
        });
      });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const send = walletPage(page, SEND_PAGE);
      await send.getByRole('button', { name: 'Paste', exact: true }).click();
      const notice = send.getByTestId('passkey-send-paste-invalid');
      await expect(notice).toContainText('No Bitcoin address to paste');
      await expect(notice).toContainText('Copy a Bitcoin address first, or enter it by hand.');
      await expect(send.getByText('The clipboard is empty.')).toHaveCount(0);
      await expect(page.getByTestId('passkey-send-amount')).toHaveCount(0);
      await shootFitted(
        page,
        sendShot(viewport.tag, 'send-paste-empty'),
        send.getByTestId('passkey-send-camera'),
        send.getByRole('button', { name: 'To bank', exact: true }),
      );
    });

    test(`shows the empty send amount at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await expect(amount.getByText('bcrt1qw508…7kygt080', { exact: true })).toBeVisible();
      await expect(amount.getByLabel('Amount (sats)')).toHaveValue('');
      await expect(amount.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();
      await expect(amount.getByText('Enter an amount above 0 sats.')).toHaveCount(0);
      await expect(amount.getByText(/CHF|≈/)).toHaveCount(0);
      await shootFitted(page, sendShot(viewport.tag, 'send-amount-empty'), amount);
    });
  }

  for (const viewport of sendHeights) {
    test(`shows a send amount at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      const input = amount.getByLabel('Amount (sats)');
      await input.fill('15000');
      await expect(amount.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
      await input.blur();
      await shootFitted(page, sendShot(viewport.tag, 'send-amount'), amount);
    });
  }

  for (const viewport of sendPair) {
    test(`shows 21 digits in the send amount at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      const input = amount.getByLabel('Amount (sats)');
      await input.fill('9'.repeat(21));
      await input.blur();
      const measured = await input.evaluate((node) => ({
        scrollWidth: node.scrollWidth,
        clientWidth: node.clientWidth,
        fontSize: Number.parseFloat(getComputedStyle(node).fontSize),
      }));
      expect(measured.fontSize).toBeGreaterThanOrEqual(16);
      expect(measured.scrollWidth).toBeLessThanOrEqual(measured.clientWidth);
      await shootFitted(page, sendShot(viewport.tag, 'send-amount-21'), amount);
    });

    test(`shows a zero send amount at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      const input = amount.getByLabel('Amount (sats)');
      await input.fill('0');
      await expect(amount.getByRole('alert')).toHaveText('Enter an amount above 0 sats.');
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      await expect(amount.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();
      await input.blur();
      await shootFitted(page, sendShot(viewport.tag, 'send-amount-zero'), amount);
    });

    test(`shows send everything at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await amount.getByRole('button', { name: 'Send everything' }).click();
      await expect(amount.getByText('The network fee is taken from the amount.', { exact: true })).toBeVisible();
      await expect(amount.getByLabel('Amount (sats)')).toHaveCount(0);
      await expect(amount.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
      await shootFitted(page, sendShot(viewport.tag, 'send-all'), amount);
    });

    test(`shows insufficient funds on the send amount at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'insufficient');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      const input = amount.getByLabel('Amount (sats)');
      await input.fill('900000');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      const notice = amount.getByTestId('passkey-send-amount-over');
      await expect(notice).toContainText('That is more than you have.');
      await expect(notice).toContainText('Enter a smaller amount, or use Send everything.');
      await expect(notice).not.toContainText('Insufficient funds');
      await expect(input).toHaveValue('900000');
      await expect(page.getByTestId('passkey-send-review')).toHaveCount(0);
      await input.blur();
      const name =
        viewport.tag === 'phone' ? 'passkey-phone-insufficient-funds.png' : sendShot(viewport.tag, 'send-error');
      await shootFitted(page, name, amount);
    });
  }

  for (const viewport of sendHeights) {
    test(`shows the send review at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'complete');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await amount.getByLabel('Amount (sats)').fill('15000');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      const review = page.getByTestId('passkey-send-review');
      await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible();
      await expect(review.getByText('15000 sats', { exact: true })).toBeVisible();
      await expect(review.getByText('141 sats', { exact: true })).toBeVisible();
      await expect(review.getByLabel(SEND_DESTINATION)).toBeVisible();
      await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
      await expect(review.getByText('Speed')).toHaveCount(0);
      await expect(review.getByText(/CHF|≈/)).toHaveCount(0);
      await shootFitted(page, sendShot(viewport.tag, 'send-review'), review);
      if (viewport.tag !== 'desk' && viewport.tag !== 'phone') return;
      await review.getByRole('button', { name: /Fast/ }).click();
      await expect(review.getByRole('button', { name: /Fast/ })).toHaveAttribute('aria-pressed', 'true');
      await expect(review.getByText('213 sats', { exact: true })).toBeVisible();
      await shootFitted(page, sendShot(viewport.tag, 'send-review-fast'), review);
      await review.getByRole('button', { name: /Slow/ }).click();
      await expect(review.getByRole('button', { name: /Slow/ })).toHaveAttribute('aria-pressed', 'true');
      await expect(review.getByText('71 sats', { exact: true })).toBeVisible();
      await repaintVisibleStage(review);
      await shootFitted(page, sendShot(viewport.tag, 'send-review-slow'), review);
    });

    test(`shows the sent payment at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'complete');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await amount.getByLabel('Amount (sats)').fill('15000');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      const review = page.getByTestId('passkey-send-review');
      await review.getByRole('button', { name: 'Confirm and send' }).click();
      const done = page.getByTestId('passkey-send-done');
      await expect(done.getByRole('status')).toHaveText('Payment sent');
      await expect(done.getByText('15000 sats', { exact: true })).toBeVisible();
      await expect(done.getByText('Waiting for confirmation', { exact: true })).toBeVisible();
      await expect(done.getByTestId('passkey-send-txid')).toHaveText('aaaaaaaaaa…aaaaaaaa');
      await expect(done.getByText('This payment was already submitted.')).toHaveCount(0);
      await expect(done.getByText(SEND_TXID)).toHaveCount(0);
      await expect(done.getByRole('button', { name: 'Done' })).toBeVisible();
      await expect(page.locator('h1#passkey-wallet-page-title')).toHaveCount(0);
      await expect(done.locator('#passkey-wallet-page-title')).toHaveCount(1);
      await shootFitted(page, sendShot(viewport.tag, 'send-done'), done);
    });
  }

  for (const viewport of sendPair) {
    test(`shows send review while the payment is sending at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'sending');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await amount.getByLabel('Amount (sats)').fill('15000');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      const review = page.getByTestId('passkey-send-review');
      await review.getByRole('button', { name: 'Confirm and send' }).click();
      await expect(review.getByRole('button', { name: 'Sending…' })).toBeDisabled();
      await expect(page.getByTestId('passkey-send-done')).toHaveCount(0);
      await shootFitted(page, sendShot(viewport.tag, 'send-review-sending'), review);
    });

    test(`shows a prepare failure on send review at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'prepare-error');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await amount.getByLabel('Amount (sats)').fill('15000');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      const notice = page.getByTestId('passkey-send-review-error');
      await expect(notice).toContainText('The payment could not be prepared');
      await expect(notice).toContainText('Nothing was sent. Try again.');
      await expect(notice).toContainText(PREPARE_CHECK);
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(page.getByTestId('passkey-send-confirmed-error')).toHaveCount(0);
      await shootFitted(page, sendShot(viewport.tag, 'send-review-error'), page.getByTestId('passkey-send-review'));
    });

    test(`shows a failure after the payment is confirmed at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'confirmed-error');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await amount.getByLabel('Amount (sats)').fill('15000');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      await page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' }).click();
      const notice = page.getByTestId('passkey-send-confirmed-error');
      await expect(notice).toContainText('Broadcast failed');
      await expect(notice).not.toContainText('Nothing was sent');
      await expect(notice).not.toContainText('The payment could not be prepared');
      await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
      await expect(
        page.getByTestId('passkey-send-review').getByRole('button', { name: 'Back', exact: true }),
      ).toBeVisible();
      await shootFitted(page, sendShot(viewport.tag, 'send-confirmed-error'), page.getByTestId('passkey-send-review'));
    });
  }

  for (const viewport of [
    { height: 667, tag: 'h667' },
    { height: 560, tag: 'h560' },
  ]) {
    test(`shows receive with share at 390×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: viewport.height });
      await enableReceiveShare(page);
      await registerUnlockedDesk(page);
      await openReceive(page);
      const receive = walletPage(page, RECEIVE_PAGE);
      await expect(receive.getByTestId('passkey-receive-qr')).toBeVisible();
      await expect(receive.getByRole('button', { name: 'Copy' })).toBeVisible();
      await expect(receive.getByRole('button', { name: 'Share' })).toBeVisible();
      await shootReceive(
        page,
        `passkey-phone-receive-bitcoin-share-${viewport.tag}.png`,
        { width: 390, height: viewport.height },
        [
          ...(await pageControls(page, RECEIVE_PAGE)),
          receive.getByRole('button', { name: 'Copy' }),
          receive.getByRole('button', { name: 'Share' }),
          receive.getByRole('button', { name: 'Bank purchase' }),
          receive.getByTestId('passkey-receive-qr'),
        ],
      );
    });
  }

  test('shows the empty and filled address sheet', async ({ page }) => {
    await captureManualRecipient(page, 'desk');
  });

  test('shows the empty and filled address sheet on a phone', async ({ page }) => {
    await captureManualRecipient(page, 'phone');
  });

  test('returns to the form when starting another ceremony', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSettings(page);
    await page.getByRole('button', { name: 'Use another passkey' }).click();
    await expect(page.getByText('Log in with your passkey')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-login-another.png', { fullPage: true });
  });

  test('shows the revoked sentence after revoking with the passkey', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openRevoke(page);
    await page.getByLabel('I understand that this cannot be undone.').check();
    await page.getByRole('button', { name: 'Block', exact: true }).click();
    const sentence = page.getByText('The passkey wallet was revoked.', { exact: true });
    await expect(sentence).toBeVisible();
    await expect(page.getByText('Log in with your passkey')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-revoked.png', { fullPage: true });
  });

  test('shows the revocation error inside the dialog when wallet-api rejects it', async ({ page }) => {
    await registerUnlockedDesk(page);
    await page.route('**/v1/wallet/**/revoke/finish', (route) =>
      fulfillJson(route, { statusCode: 400, code: 'PasskeyInvalid', message: 'The passkey was not accepted.' }, 400),
    );
    await openRevoke(page);
    await page.getByLabel('I understand that this cannot be undone.').check();
    await page.getByRole('button', { name: 'Block', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Block passkey' });
    const alert = dialog.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toBeInViewport();
    const titleBar = dialog.getByRole('heading', { name: 'Block passkey' }).locator('..');
    await expect
      .poll(async () => {
        const alertBox = await alert.boundingBox();
        const titleBox = await titleBar.boundingBox();
        return alertBox && titleBox ? alertBox.y - (titleBox.y + titleBox.height) : -1;
      })
      .toBeGreaterThanOrEqual(0);
    await expect(page).toHaveScreenshot('passkey-desk-revoke-active.png', { fullPage: true });
  });

  test('shows and hides recovery words from the fixed authenticator output', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSettings(page);
    await page.getByRole('button', { name: /Export recovery phrase/ }).click();
    // Six warnings, each confirmed on its own; the passkey is asked for the words only after that.
    const dialog = page.getByRole('dialog', { name: 'Export recovery phrase' });
    const reveal = dialog.getByRole('button', { name: 'Show recovery phrase' });
    await expect(dialog.getByTestId('passkey-recovery-warnings')).toBeVisible();
    await expect(reveal).toBeDisabled();
    await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-desk-recovery-warnings.png', { fullPage: true });
    const boxes = dialog.getByRole('checkbox');
    await expect(boxes).toHaveCount(6);
    for (let index = 0; index < 6; index++) await boxes.nth(index).check();
    await expect(reveal).toBeEnabled();
    await expect(page).toHaveScreenshot('passkey-desk-recovery-confirmed.png', { fullPage: true });
    await reveal.click();
    await expect(page.getByTestId('passkey-recovery-reminder')).toBeVisible();
    await expectRevealedRecoveryWords(page);
    await expect(dialog.getByRole('heading', { name: 'Your 12 recovery words' })).toBeFocused();
    await expect.poll(() => dialog.evaluate((node) => node.scrollTop)).toBe(0);
    await expect(page).toHaveScreenshot('passkey-desk-recovery.png', { fullPage: true, ...maskRecoveryWords(page) });
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-desk-recovery-hidden.png', { fullPage: true });
  });

  test('shows the failed sign-in', async ({ page }) => {
    await openDesk(page, 'locked');
    await page.getByRole('button', { name: 'Log in' }).click();
    const sentence = page.getByText(
      'This passkey did not unlock the wallet. Please try again with the passkey of this wallet.',
      { exact: true },
    );
    const heading = page.getByText('Log in with your passkey');
    const login = page.getByRole('button', { name: 'Log in' });
    await expect(sentence).toBeVisible();
    await expect(heading).toBeVisible();
    await expect(login).toBeVisible();
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-login-failed.png', { fullPage: true });
  });

  test('reloads the wallet-api data', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSettings(page);
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expect(page.getByText('Data reloaded.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Check addresses/ })).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-desk-reload.png', { fullPage: true });
  });

  test('shows the passkeys of this wallet-api account', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSettings(page);
    await page.getByRole('button', { name: 'Check passkey status' }).click();
    await expect(page.getByText('Passkeys on this account: 1.', { exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-credential.png', { fullPage: true });
  });

  test('records a diagnostic', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSettings(page);
    await page.getByRole('button', { name: 'Record a diagnostic' }).click();
    await expect(page.getByText('Diagnostic recorded.', { exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-diagnostic.png', { fullPage: true });
  });

  test('shows the account choice after a dismissed login', async ({ page }) => {
    await openDesk(page, 'unlocked', true);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Do you already have an account?')).toBeVisible();
    await expect(page.getByTestId('passkey-choice-card')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-choice.png', { fullPage: true });
  });

  test('shows the welcome step with the editable wallet name before the passkey prompt', async ({ page }) => {
    await openDesk(page, 'unlocked', true);
    await page.clock.setFixedTime(new Date(2026, 10, 28, 9, 5));
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Do you already have an account?')).toBeVisible();
    await expect(page.getByTestId('passkey-choice-card')).toBeVisible();
    await page.getByRole('button', { name: 'Open a new account' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to your DFX wallet' })).toBeVisible();
    await expect(page.getByLabel('Wallet name')).toHaveValue('DFX Wallet 2026-11-28 09:05');
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot('passkey-login-welcome.png', { fullPage: true });

    await page.getByLabel('Wallet name').fill('   ');
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(page.getByRole('alert')).toHaveText('Please enter a wallet name.');
    await expect(page).toHaveScreenshot('passkey-login-welcome-invalid.png', { fullPage: true });

    await page.getByLabel('Wallet name').fill('a'.repeat(65));
    await expect(page.getByRole('alert')).toHaveText('The wallet name can have at most 64 characters.');
    await expect(page).toHaveScreenshot('passkey-login-welcome-too-long.png', { fullPage: true });

    await page.getByLabel('Wallet name').fill('🔑'.repeat(22));
    await expect(page.getByRole('alert')).toHaveText(
      'The wallet name is too long. Use fewer special characters or emoji.',
    );
    await expect(page).toHaveScreenshot('passkey-login-welcome-bytes.png', { fullPage: true });

    await page.getByLabel('Wallet name').fill('DFX\u0007Wallet');
    await expect(page.getByRole('alert')).toHaveText('The wallet name cannot contain control characters.');
    await expect(page).toHaveScreenshot('passkey-login-welcome-control.png', { fullPage: true });
  });

  test('shows the account choice and the welcome step on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDesk(page, 'unlocked', true);
    await page.clock.setFixedTime(new Date(2026, 10, 28, 9, 5));
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Do you already have an account?')).toBeVisible();
    await expect(page.getByTestId('passkey-choice-card')).toBeVisible();
    await expectButtonsFollowContent(page);
    await expect(page).toHaveScreenshot('passkey-login-choice-phone.png');
    await page.getByRole('button', { name: 'Open a new account' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to your DFX wallet' })).toBeVisible();
    await expect(page.getByLabel('Wallet name')).toHaveValue('DFX Wallet 2026-11-28 09:05');
    await expectButtonsFollowContent(page);
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot('passkey-login-welcome-phone.png');
  });

  test('shows the create screen while the new passkey is being saved', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openDesk(page, 'unlocked', true);
    await page.clock.setFixedTime(new Date(2026, 10, 28, 9, 5));
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByTestId('passkey-choice-card')).toBeVisible();
    await page.getByRole('button', { name: 'Open a new account' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to your DFX wallet' })).toBeVisible();
    await page.evaluate(() => {
      const credentials = navigator.credentials;
      if (!credentials) throw new Error('navigator.credentials is missing');
      credentials.create = (() => new Promise(() => undefined)) as CredentialsContainer['create'];
    });
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(page.getByRole('heading', { name: 'Creating your wallet' })).toBeVisible();
    await expect(page.getByTestId('passkey-creating-card')).toContainText('DFX Wallet 2026-11-28 09:05');
    await expect(page.getByRole('status')).toHaveText(
      'Your browser now asks you to save the passkey. Confirm it with your fingerprint, face or device PIN.',
    );
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await page
      .getByTestId('passkey-dfx-spinner')
      .locator('img')
      .evaluate((node) => (node as HTMLImageElement).decode());
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot('passkey-login-creating.png', { fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot('passkey-login-creating-phone.png');
  });

  test('shows the unknown passkey card when authenticate finish is unknown', async ({ page }) => {
    await stubPasskeyPlatform(page, true);
    await page.addInitScript(() => {
      const get = () =>
        Promise.resolve({
          id: 'cred',
          rawId: new Uint8Array(8).buffer,
          type: 'public-key',
          response: {
            clientDataJSON: new Uint8Array([1]).buffer,
            authenticatorData: new Uint8Array(37).buffer,
            signature: new Uint8Array([1]).buffer,
            userHandle: new Uint8Array([1]).buffer,
          },
          getClientExtensionResults: () => ({}),
        });
      const credentials = navigator.credentials;
      if (credentials) credentials.get = get as unknown as CredentialsContainer['get'];
    });
    await installLoginRoutes(page);
    await page.route('**/v1/wallet/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      const method = route.request().method();
      if (method === 'POST' && path.endsWith('/authenticate/begin')) return fulfillJson(route, DESK_CHALLENGE);
      if (method === 'POST' && path.endsWith('/authenticate/finish')) {
        return route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 400, message: 'Unknown credential', code: 'UnknownCredential' }),
        });
      }
      return fulfillJson(route, []);
    });
    await page.goto('/login?feature=Passkey&lang=en');
    await expect(page.getByText('Login to DFX Services', { exact: true })).toBeVisible();
    await page.locator('img[src$="login-passkey.jpg"]').click();
    await page.waitForFunction(
      () => (window as unknown as { __passkeyPlatformReady?: boolean }).__passkeyPlatformReady === true,
    );
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('This passkey is not an account')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-unknown.png', { fullPage: true });
  });

  test('shows the in-app browser card when the user agent contains Telegram', async ({ page }) => {
    await stubPasskeyPlatform(page, true);
    await page.addInitScript(() => {
      const ua = `${navigator.userAgent} Telegram`;
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: ua });
    });
    await openLogin(page);
    await page.locator('img[src$="login-passkey.jpg"]').click();
    await expect(page.getByText('Open this page in your browser')).toBeVisible();
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
    await expect(page).toHaveScreenshot('passkey-login-inapp.png', { fullPage: true });
  });

  test('shows the iPhone in-app card', async ({ page }) => {
    await stubPasskeyPlatform(page, true);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', {
        configurable: true,
        value:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1 Telegram',
      });
    });
    await openLogin(page);
    await page.locator('img[src$="login-passkey.jpg"]').click();
    await expect(page.getByText('Open this page in your browser', { exact: true })).toBeVisible();
    await expect(
      page.getByText("On iPhone, you'll find the compass or Safari icon at the top right.", { exact: true }),
    ).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-inapp-ios.png', { fullPage: true });
  });

  test('shows the operating system hint when the OS is too old', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', {
        configurable: true,
        value:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
      });
      const flag = '__passkeyPlatformReady';
      class PublicKeyCredential {
        static getClientCapabilities(): Promise<Record<string, boolean>> {
          Object.defineProperty(window, flag, { configurable: true, value: true });
          return Promise.resolve({ 'extension:prf': true });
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
      const create = () => Promise.resolve(null);
      const get = () => Promise.resolve(null);
      const credentials = navigator.credentials;
      if (credentials) {
        credentials.create = create as unknown as CredentialsContainer['create'];
        credentials.get = get as unknown as CredentialsContainer['get'];
      } else {
        Object.defineProperty(navigator, 'credentials', { configurable: true, value: { create, get } });
      }
    });
    await openLogin(page);
    await page.locator('img[src$="login-passkey.jpg"]').click();
    await expect(page.getByText('This operating system (16.0) cannot sign in with a passkey.')).toBeVisible();
    await expect(page.getByText('Open this page in your browser')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-login-os.png', { fullPage: true });
  });
});

test.describe('Passkey wallet design', () => {
  async function openWallet(page: Page): Promise<void> {
    await openDesk(page, 'unlocked', true);
    await registerThroughGuidance(page);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  }

  test('shows the wallet, expanded addresses and settings', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.getByTestId('passkey-test-value')).toBeVisible();
    await expect(page.getByTestId('passkey-chart')).toHaveCount(0);
    await expect(page.getByTestId('passkey-chart-skeleton')).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Period' })).toHaveCount(0);
    // The card header sits inside main, so it has no banner role.
    const card = page.locator('main header');
    const box = await card.boundingBox();
    if (box === null) throw new Error('wallet card is missing');
    expect(Math.abs(box.x - 20)).toBeLessThan(2);
    expect(Math.abs(box.y - 8)).toBeLessThan(2);
    expect(Math.abs(box.width - 350)).toBeLessThan(2);
    expect(box.height).toBeGreaterThan(200);
    expect(box.height).toBeLessThan(320);
    const pad = await card.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        top: style.paddingTop,
        right: style.paddingRight,
        bottom: style.paddingBottom,
        left: style.paddingLeft,
      };
    });
    expect(pad).toEqual({ top: '20px', right: '20px', bottom: '20px', left: '20px' });
    const stripBox = await page.getByRole('button', { name: 'Show wallet' }).first().boundingBox();
    if (stripBox === null) throw new Error('expand strip is missing');
    expect(stripBox.height).toBeGreaterThanOrEqual(48);
    expect(stripBox.height).toBeLessThan(56);
    const settings = page.getByRole('button', { name: 'Settings' });
    const settingsBox = await settings.boundingBox();
    if (settingsBox === null) throw new Error('settings button is missing');
    expect(settingsBox.width).toBeLessThanOrEqual(48);
    const weights = await page.evaluate(() => {
      const weight = (selector: string): string => {
        const node = document.querySelector(selector);
        return node ? getComputedStyle(node).fontWeight : '';
      };
      const wallet = Array.from(document.querySelectorAll('h1 span')).find((node) => node.textContent === 'Wallet');
      return {
        wallet: wallet ? getComputedStyle(wallet).fontWeight : '',
        integer: weight('.text-4xl'),
        fraction: weight('.text-xl'),
        strip: weight('[aria-expanded]'),
        receive: weight('nav[aria-label="Actions"] button'),
        history: weight('section[aria-label="History"] h2'),
      };
    });
    expect(weights).toEqual({
      wallet: '600',
      integer: '700',
      fraction: '400',
      strip: '400',
      receive: '400',
      history: '700',
    });
    const historyBox = await page.getByRole('heading', { name: 'History', level: 2 }).boundingBox();
    if (historyBox === null) throw new Error('history heading is missing');
    expect(historyBox.y).toBeLessThan(480);
    expect(historyBox.y).toBeGreaterThan(box.y + box.height);
    await page.setViewportSize({ width: 1280, height: 800 });
    const wide = await card.boundingBox();
    const wideSettings = await settings.boundingBox();
    if (wide === null || wideSettings === null) throw new Error('wide wallet card is missing');
    expect(Math.abs(wide.x - 380)).toBeLessThan(2);
    expect(Math.abs(wide.y - 32)).toBeLessThan(2);
    expect(Math.abs(wide.width - 520)).toBeLessThan(2);
    expect(wideSettings.width).toBeGreaterThan(80);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    const restored = await card.boundingBox();
    if (restored === null) throw new Error('wallet card is missing after restoring 390');
    expect(Math.abs(restored.x - 20)).toBeLessThan(2);
    expect(Math.abs(restored.y - 8)).toBeLessThan(2);
    expect(Math.abs(restored.width - 350)).toBeLessThan(2);
    await expect(page).toHaveScreenshot('passkey-wallet-start.png');
    await page.getByRole('button', { name: 'Show wallet' }).first().click();
    await expect(page.getByTestId('passkey-chart')).toBeVisible();
    await expect(page.getByRole('group', { name: 'Period' })).toBeVisible();
    await expect(page.getByText('Addresses', { exact: true })).toBeVisible();
    await expect(page.getByText('0.0015 BTC', { exact: true })).toBeVisible();
    await expectBitcoinOnlyRows(page);
    await expect(page).toHaveScreenshot('passkey-wallet-expanded.png');
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-settings.png');
  });

  test('shows the expanded wallet when the Bitcoin derivation fails', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyReceiveError = 'bitcoin';
    });
    await openWallet(page);
    await page.getByRole('button', { name: 'Show wallet' }).first().click();
    await expect(page.locator('li [title]')).toHaveCount(0);
    await expect(page.getByText('Something went wrong. Please try again.')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-expanded-receive-error.png');
  });

  test('shows the danger zone of the settings', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    const blockPasskey = dialog.getByRole('button', { name: 'Block passkey' });
    await blockPasskey.scrollIntoViewIfNeeded();
    await expect(blockPasskey).toBeInViewport();
    await expect(page).toHaveScreenshot('passkey-wallet-settings-danger.png');
  });

  test('shows the currency and language choice of the settings', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog.getByRole('group', { name: 'Currency' })).toBeVisible();
    await expect(dialog.getByRole('group', { name: 'Language' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'CHF', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByRole('button', { name: 'English', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByRole('button', { name: 'Deutsch', exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-settings-display.png');
  });

  test('shows the wallet with EUR selected', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    const eur = dialog.getByRole('button', { name: 'EUR', exact: true });
    await eur.click();
    await expect(eur).toHaveAttribute('aria-pressed', 'true');
    await dialog.getByRole('button', { name: 'Close' }).first().click();
    // The fiat value of the last balance-history point the spec answers for EUR, marked as a test value.
    await expect(page.getByRole('button', { name: /Total balance/ })).toContainText(String(DESK_FIAT.eur));
    await expect(page.getByTestId('passkey-test-value')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-start-eur.png');
  });

  test('shows an empty transaction history from test props', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyHistory = {
        items: [],
        hasMore: false,
        loadMore: async () => undefined,
      };
    });
    await openWallet(page);
    await expect(page.getByText('No transactions yet.', { exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-history-empty.png', { fullPage: true });
  });

  test('shows populated transaction history before and after show more', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyHistory = {
        items: [
          {
            type: 'buy',
            direction: 'in',
            title: 'Bitcoin purchase',
            date: '6 Nov 2026',
            amount: '+0.01 BTC',
            fiatValue: 'CHF 500',
          },
          {
            type: 'receive',
            direction: 'in',
            title: 'Received Bitcoin',
            date: '5 Nov 2026',
            amount: '+0.001 BTC',
            fiatValue: 'CHF 50',
          },
          {
            type: 'send',
            direction: 'out',
            title: 'Sent Bitcoin',
            date: '4 Nov 2026',
            amount: '-0.001 BTC',
            fiatValue: 'CHF 50',
            pending: true,
          },
          {
            type: 'swap',
            direction: 'in',
            title: 'Swap',
            date: '3 Nov 2026',
            amount: '+0.01 ETH',
            fiatValue: 'CHF 30',
          },
          {
            type: 'sell',
            direction: 'out',
            title: 'Bitcoin sale',
            date: '2 Nov 2026',
            amount: '-0.002 BTC',
            fiatValue: 'CHF 100',
          },
          {
            type: 'pay',
            direction: 'out',
            title: 'Payment',
            date: '1 Nov 2026',
            amount: '-0.0001 BTC',
            fiatValue: 'CHF 5',
          },
        ],
        hasMore: false,
        loadMore: async () => undefined,
      };
    });
    await openWallet(page);
    await expect(page.getByText('Payout pending')).toBeVisible();
    const showMore = page.getByRole('button', { name: 'Show more' });
    await showMore.scrollIntoViewIfNeeded();
    await expect(showMore).toBeInViewport();
    await expect(page).toHaveScreenshot('passkey-wallet-history-populated.png', { fullPage: true });
    await showMore.click();
    await expect(page.getByText('Payment', { exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-history-expanded.png', { fullPage: true });
  });

  test('shows the balance from test props', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyBalance = { chf: 12345.67, eur: 11890.2 };
    });
    await openWallet(page);
    // The history comes from the wallet-api account, so no placeholder remains.
    await expect(page.getByText('Received Bitcoin', { exact: true })).toBeVisible();
    await expect(page.getByText('Not available yet')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Total balance/ })).toContainText('12,345');
    await expect(page).toHaveScreenshot('passkey-wallet-balance.png');
  });

  test('shows the asset rows from test props', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyBalance = { chf: 12345.67, eur: 11890.2 };
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyAssets = [
        { name: 'Bitcoin', amount: '0.15 BTC', chf: 9000, eur: 8670, network: 'Bitcoin' },
        { name: 'Ether', amount: '1.2 ETH', chf: 3345.67, eur: 3220.2, network: 'Ethereum' },
      ];
    });
    await openWallet(page);
    await page.getByRole('button', { name: 'Show wallet' }).first().click();
    await expect(page.getByText('0.15 BTC')).toBeVisible();
    await expect(page.getByText('1.2 ETH')).toBeVisible();
    await expectBitcoinOnlyRows(page);
    await expect(page).toHaveScreenshot('passkey-wallet-assets.png', { fullPage: true });
  });

  test('shows a failed history page from test props', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyHistory = {
        items: [
          {
            type: 'buy',
            direction: 'in',
            title: 'Bitcoin purchase',
            date: '6 Nov 2026',
            amount: '+0.01 BTC',
            fiatValue: 'CHF 500',
          },
          {
            type: 'receive',
            direction: 'in',
            title: 'Received Bitcoin',
            date: '5 Nov 2026',
            amount: '+0.001 BTC',
            fiatValue: 'CHF 50',
          },
        ],
        hasMore: true,
        loadMore: () => Promise.reject(new Error('offline')),
      };
    });
    await openWallet(page);
    await page.getByRole('button', { name: 'Show more' }).click();
    await expect(page.getByText('Could not load transactions.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-history-error.png', { fullPage: true });
  });

  test('shows a pending history page from test props', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyHistory = {
        items: [
          {
            type: 'buy',
            direction: 'in',
            title: 'Bitcoin purchase',
            date: '6 Nov 2026',
            amount: '+0.01 BTC',
            fiatValue: 'CHF 500',
          },
          {
            type: 'receive',
            direction: 'in',
            title: 'Received Bitcoin',
            date: '5 Nov 2026',
            amount: '+0.001 BTC',
            fiatValue: 'CHF 50',
          },
        ],
        hasMore: true,
        loadMore: () => new Promise<void>(() => undefined),
      };
    });
    await openWallet(page);
    await page.getByRole('button', { name: 'Show more' }).click();
    await expect(page.getByLabel('Loading more transactions')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-history-loading.png', { fullPage: true });
  });

  test('shows recovery words and revocation confirmation', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Export recovery phrase/ }).click();
    const wordsDialog = page.getByRole('dialog', { name: 'Export recovery phrase' });
    await expect(page).toHaveScreenshot('passkey-wallet-words-warnings.png');
    const boxes = wordsDialog.getByRole('checkbox');
    await expect(boxes).toHaveCount(6);
    for (let index = 0; index < 6; index++) await boxes.nth(index).check();
    await wordsDialog.getByRole('button', { name: 'Show recovery phrase' }).click();
    await expectRevealedRecoveryWords(page);
    await expect(page).toHaveScreenshot('passkey-wallet-words.png', maskRecoveryWords(page));
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    await expect(page.getByRole('dialog', { name: 'Block passkey' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-revoke.png');
  });
});

test('wallet shows the wallet-api error when the Bitcoin account cannot be loaded', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  await page.clock.resume();
  await openDesk(page, 'unlocked', true);
  let releaseAccount = (): void => undefined;
  const accountGate = new Promise<void>((resolve) => {
    releaseAccount = resolve;
  });
  await page.route('**/v1/wallet/bitcoin/BitcoinRegtest/account', async (route) => {
    await accountGate;
    await fulfillJson(
      route,
      { statusCode: 502, code: 'OutboundRequestFailed', message: 'The Bitcoin node did not answer.' },
      502,
    );
  });
  await registerThroughGuidance(page);
  await page.getByRole('button', { name: 'Show wallet' }).first().click();
  await expectBitcoinOnlyRows(page);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 10000);
  releaseAccount();
  await expect(page.getByRole('status')).toBeVisible();
  await expect(page.getByText('Not available yet').first()).toBeVisible();
  await expect(page).toHaveScreenshot('passkey-wallet-bitcoin-offline.png');
});
