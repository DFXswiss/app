import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { DESK_CREDENTIAL_BYTES, deskBase64Url, installDeskAuthenticator } from './passkey-desk-authenticator';

// The desk runs against wallet-api (front-api /v1/wallet/*). On localhost walletApiBitcoinNetwork()
// answers regtest, so every Bitcoin address the device derives from DESK_PRF_BYTES starts with bcrt1q.
const BCRT1_ADDRESS = /^bcrt1q[023456789acdefghjklmnpqrstuvwxyz]{38}$/;
const WALLET_TOKEN = 'visual-wallet-token';

type HistoryWindow = {
  __dfxHandbookShared?: ShareData;
  __dfxHandbookPasskeyBalance?: { chf: number; eur: number };
  __dfxHandbookPasskeyAssets?: { name: string; amount: string; chf: number; eur: number; network?: string }[];
  __dfxHandbookPasskeyReceiveError?: 'evm' | 'bitcoin' | 'spark';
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
  __dfxHandbookPasskeyAddressBook?: {
    entries: { name: string; address: string }[];
    save: (address: string) => void;
  };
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

const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', enable: true },
  { id: 2, name: 'English', symbol: 'EN', enable: true },
  { id: 3, name: 'Français', symbol: 'FR', enable: true },
  { id: 4, name: 'Italiano', symbol: 'IT', enable: true },
];

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installLoginRoutes(page: Page): Promise<void> {
  await page.route('https://geolocation-db.com/**', (route) => fulfillJson(route, { country_code: 'CH' }));

  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/v1/language') return fulfillJson(route, LANGUAGES);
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

const DESK_FEES = { blockchain: 'BitcoinRegtest', source: 'fallback', unit: 'sat/vB', rates: { fast: 3, normal: 2, slow: 1 } };

// The fiat value wallet-api names for the account's 150 000 sats per currency (the SDK asks in lower
// case). The app shows it as it is and converts nothing. Placeholder values, not real prices.
const DESK_FIAT: Record<string, number> = { chf: 120, eur: 105, usd: 135 };

// GET bitcoin/BitcoinRegtest/balance-history?currency=…&period=…: two points, the last one holding the
// account's 150 000 sats, marked as a test value as wallet-api does for regtest. The wallet holds sats,
// so the desk never asks for the BTC price history and the spec does not answer it.
function deskBalanceHistory(url: URL): Record<string, unknown> {
  const currency = url.searchParams.get('currency') ?? 'chf';
  return {
    blockchain: 'BitcoinRegtest',
    currency,
    period: url.searchParams.get('period') ?? '1w',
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
    return Array.isArray(body.addresses) ? body.addresses.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

// Every wallet-api route the desk calls, matched by path suffix so the spec does not pin the
// passkey route prefix of the SDK. The answers follow the wallet-api HTTP contract.
async function installDeskRoutes(page: Page, options: { prepareError?: Record<string, unknown> } = {}): Promise<void> {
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
    if (method === 'GET' && path.endsWith('/bitcoin/BitcoinRegtest/balance-history')) {
      return fulfillJson(route, deskBalanceHistory(url));
    }
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/prepare') && options.prepareError) {
      return fulfillJson(route, options.prepareError, Number(options.prepareError.statusCode));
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
    return fulfillJson(route, []);
  });
}

async function openDesk(
  page: Page,
  mode: 'unlocked' | 'locked',
  dismissFirstGet = false,
  options: { prepareError?: Record<string, unknown>; borderless?: boolean } = {},
): Promise<void> {
  await installDeskAuthenticator(page, mode !== 'locked', dismissFirstGet);
  await installLoginRoutes(page);
  await installDeskRoutes(page, options);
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
  options: { prepareError?: Record<string, unknown>; borderless?: boolean } = {},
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

const SEND_PAGE = 'Send Bitcoin to an address';

// A wallet subpage: its own route, a heading with the page title and a Back button.
function walletPage(page: Page, title: string): Locator {
  return page.getByRole('region', { name: title });
}

async function pageControls(page: Page, title: string): Promise<Locator[]> {
  const region = walletPage(page, title);
  return [region.getByRole('button', { name: 'Back' }), region.getByRole('heading', { level: 1, name: title })];
}

// Receive and Send open their choice page first; the option opens the page of the flow behind it.
// The assertions keep the feature flag but do not assume the router preserves the language parameter.
async function openReceive(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(page).toHaveURL(/\/wallet\/receive\?feature=Passkey(?:&|$)/);
  await walletPage(page, 'Receive')
    .getByRole('button', { name: /Receive Bitcoin to my address/ })
    .click();
  await expect(page).toHaveURL(/\/wallet\/receive\/address\?feature=Passkey(?:&|$)/);
}

async function openSend(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page).toHaveURL(/\/wallet\/send\?feature=Passkey(?:&|$)/);
  await walletPage(page, 'Send')
    .getByRole('button', { name: /Send Bitcoin to an address/ })
    .click();
  await expect(page).toHaveURL(/\/wallet\/send\/address\?feature=Passkey(?:&|$)/);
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

// wallet-api registers without an e-mail. "Open a new account" opens the welcome step with the editable wallet
// name; its "Create wallet" button starts the passkey ceremony.
async function registerThroughGuidance(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Do you already have an account?')).toBeVisible();
  await page.getByRole('button', { name: 'Open a new account' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to your DFX wallet' })).toBeVisible();
  await page.getByRole('button', { name: 'Create wallet' }).click();
}

test.describe('Passkey login', () => {
  test('shows the passkey tile when the feature flag is set', async ({ page }) => {
    await openLogin(page);
    const passkeyTile = page.locator('img[src$="login-passkey.jpg"]');
    await expect(passkeyTile).toBeVisible();
    await expect.poll(async () => passkeyTile.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await shoot(page, 'passkey-login-tiles.png', [passkeyTile]);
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
    await holdPasskeyPlatform(page);
    await openLogin(page);
    await page.locator('img[src$="login-passkey.jpg"]').click();
    await expect(page.getByText('Preparing your login…', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in' })).toHaveCount(0);
    await expect(page.getByLabel('Email address')).toHaveCount(0);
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
    await shoot(page, 'passkey-desk-unlocked.png', await deskControls(page));
  });

  test('shows the Receive choice page with the own address and a bank transfer purchase', async ({ page }) => {
    await registerUnlockedDesk(page);
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await expect(page).toHaveURL(/\/wallet\/receive\?feature=Passkey(?:&|$)/);
    const choice = walletPage(page, 'Receive');
    await expect(choice.getByRole('heading', { level: 1, name: 'Receive' })).toBeFocused();
    await expect(page).toHaveTitle(/^Receive · DFX Wallet$/);
    const own = choice.getByRole('button', { name: /Receive Bitcoin to my address/ });
    const buy = choice.getByRole('button', { name: /Buy with a bank transfer/ });
    await expect(own).toBeEnabled();
    await expect(buy).toBeEnabled();
    await expect(own.locator('path[d="M9 6l6 6-6 6"]')).toHaveCount(1);
    await expect(buy.locator('path[d="M9 6l6 6-6 6"]')).toHaveCount(0);
    await shoot(page, 'passkey-desk-receive-choice.png', [...(await pageControls(page, 'Receive')), own, buy]);

    // Back returns to /wallet. The desk was opened on /login, so Back replaces the page instead of
    // walking history back to the login screen.
    await choice.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet\?feature=Passkey(?:&|$)/);
    await expect(page.getByRole('button', { name: 'Receive', exact: true })).toBeFocused();
  });

  test('shows the Send choice page with exactly an address and a sale to the bank account', async ({ page }) => {
    await registerUnlockedDesk(page);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page).toHaveURL(/\/wallet\/send\?feature=Passkey(?:&|$)/);
    const choice = walletPage(page, 'Send');
    const address = choice.getByRole('button', { name: /Send Bitcoin to an address/ });
    const sell = choice.getByRole('button', { name: /Sell to my bank account/ });
    await expect(address).toBeEnabled();
    await expect(sell).toBeEnabled();
    await expect(address.locator('path[d="M9 6l6 6-6 6"]')).toHaveCount(1);
    await expect(sell.locator('path[d="M9 6l6 6-6 6"]')).toHaveCount(0);
    await expect(choice.getByRole('button')).toHaveCount(3);
    await shoot(page, 'passkey-desk-send-choice.png', [...(await pageControls(page, 'Send')), address, sell]);

    // Browser back and forward move between the wallet pages without leaving the unlocked desk.
    await address.click();
    await expect(page).toHaveURL(/\/wallet\/send\/address\?feature=Passkey(?:&|$)/);
    await expect(walletPage(page, SEND_PAGE).getByRole('button', { name: 'Enter' })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/wallet\/send\?feature=Passkey(?:&|$)/);
    await page.goForward();
    await expect(walletPage(page, SEND_PAGE)).toBeVisible();
  });

  test('stays on the Receive choice while a bank purchase sign-in waits', async ({ page }) => {
    await registerUnlockedDesk(page);
    await page.route('**/v1/**', async (route) => {
      if (new URL(route.request().url()).pathname.includes('/wallet/')) await route.fallback();
      else await new Promise(() => undefined);
    });
    await page.route('**/v2/**', async () => new Promise(() => undefined));
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await walletPage(page, 'Receive').getByRole('button', { name: /Buy with a bank transfer/ }).click();
    const choice = walletPage(page, 'Receive');
    await expect(page).toHaveURL(/\/wallet\/receive\?feature=Passkey(?:&|$)/);
    await expect(page).not.toHaveURL(/\/wallet\/buy/);
    await expect(choice.getByRole('heading', { level: 1, name: 'Receive' })).toBeVisible();
    await expect(choice.getByRole('heading', { level: 1, name: 'Buy with a bank transfer' })).toHaveCount(0);
    await expect(page.getByTestId('passkey-handoff-spinner')).toHaveCount(0);
    await expect(page.getByText('Connecting to your DFX account…')).toHaveCount(0);
  });

  test('stays on the Send choice while a bank sale sign-in waits', async ({ page }) => {
    await registerUnlockedDesk(page);
    await page.route('**/v1/**', async (route) => {
      if (new URL(route.request().url()).pathname.includes('/wallet/')) await route.fallback();
      else await new Promise(() => undefined);
    });
    await page.route('**/v2/**', async () => new Promise(() => undefined));
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await walletPage(page, 'Send').getByRole('button', { name: /Sell to my bank account/ }).click();
    const choice = walletPage(page, 'Send');
    await expect(page).toHaveURL(/\/wallet\/send\?feature=Passkey(?:&|$)/);
    await expect(page).not.toHaveURL(/\/wallet\/sell/);
    await expect(choice.getByRole('heading', { level: 1, name: 'Send' })).toBeVisible();
    await expect(choice.getByRole('heading', { level: 1, name: 'Sell to my bank account' })).toHaveCount(0);
    await expect(page.getByTestId('passkey-handoff-spinner')).toHaveCount(0);
    await expect(page.getByText('Connecting to your DFX account…')).toHaveCount(0);
  });

  test('shows the Bitcoin Regtest receive address on the unlocked desk', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openReceive(page);
    const receive = walletPage(page, 'Receive Bitcoin to my address');
    // Bitcoin is the only enabled family, so its address shows without a choice.
    await expect(receive.getByRole('button', { name: 'Bitcoin Regtest', exact: true })).toHaveCount(0);
    await expect(receive.getByRole('button', { name: 'EVM', exact: true })).toHaveCount(0);
    await expect(receive.getByRole('button', { name: 'Spark', exact: true })).toHaveCount(0);
    const address = page.getByTestId('passkey-receive-address');
    expect(await address.getAttribute('aria-label')).toMatch(BCRT1_ADDRESS);
    await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
    const qr = page.locator('[data-testid=passkey-receive-qr]');
    await expect(qr).toBeVisible();
    await shoot(page, 'passkey-desk-receive-bitcoin.png', [
      ...(await pageControls(page, 'Receive Bitcoin to my address')),
      page.getByRole('button', { name: 'Copy' }),
      qr,
    ]);
  });

  test('shows the receive address with Copy and Share when the browser can share', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: (data?: ShareData) => {
          (window as unknown as HistoryWindow).__dfxHandbookShared = data;
          return Promise.resolve();
        },
      });
    });
    await registerUnlockedDesk(page);
    await openReceive(page);
    await expect(page).toHaveURL(/\/wallet\/receive\/address\?feature=Passkey(?:&|$)/);
    const copy = page.getByRole('button', { name: 'Copy' });
    const share = page.getByRole('button', { name: 'Share' });
    await expect(copy).toBeVisible();
    await expect(share).toBeVisible();
    const qr = page.locator('[data-testid=passkey-receive-qr]');
    await shoot(page, 'passkey-desk-receive-bitcoin-share.png', [
      ...(await pageControls(page, 'Receive Bitcoin to my address')),
      copy,
      share,
      qr,
    ]);
  });

  test('shows the blocked-camera send entry with Paste and Enter', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    const paste = send.getByRole('button', { name: 'Paste' });
    const enter = send.getByRole('button', { name: 'Enter' });
    const alert = send.getByRole('alert');
    await expect(alert).toContainText('Camera access is blocked.');
    await shoot(page, 'passkey-desk-send-denied.png', [...(await pageControls(page, SEND_PAGE)), alert, paste, enter]);
  });

  test('places the blocked-camera warning above the footer tools', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    const panel = send.locator('[data-testid=passkey-send-camera]');
    const alert = send.getByRole('alert');
    const paste = send.getByRole('button', { name: 'Paste' });
    const enter = send.getByRole('button', { name: 'Enter' });
    await expect(alert).toBeVisible();
    await expect(paste).toBeVisible();
    await expect(enter).toBeVisible();
    const panelBox = await panel.boundingBox();
    const alertBox = await alert.boundingBox();
    const pasteBox = await paste.boundingBox();
    if (panelBox === null || alertBox === null || pasteBox === null) throw new Error('camera geometry is missing');
    const alertTop = (alertBox.y - panelBox.y) / panelBox.height;
    expect(alertTop).toBeGreaterThan(0.16);
    expect(alertTop).toBeLessThan(0.3);
    const footerGap = panelBox.y + panelBox.height - (pasteBox.y + pasteBox.height);
    expect(footerGap).toBeGreaterThan(8);
    expect(footerGap).toBeLessThan(28);
    expect(pasteBox.y).toBeGreaterThan(alertBox.y + alertBox.height);
    const pasteInset = pasteBox.x - panelBox.x;
    expect(pasteInset).toBeGreaterThan(12);
    expect(pasteInset).toBeLessThan(24);
  });

  test('fills the phone width with the blocked camera and keeps its controls in view', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await registerUnlockedDesk(page);
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    const panel = send.locator('[data-testid=passkey-send-camera]');
    const alert = send.getByRole('alert');
    const paste = send.getByRole('button', { name: 'Paste' });
    const enter = send.getByRole('button', { name: 'Enter' });
    await expect(alert).toBeVisible();
    await expect(paste).toBeVisible();
    await expect(enter).toBeVisible();
    const viewport = page.viewportSize();
    const panelBox = await panel.boundingBox();
    const pasteBox = await paste.boundingBox();
    const enterBox = await enter.boundingBox();
    if (viewport === null || panelBox === null || pasteBox === null || enterBox === null) {
      throw new Error('camera geometry is missing');
    }
    expect(Math.abs(panelBox.width - viewport.width)).toBeLessThan(2);
    expect(panelBox.x).toBeGreaterThan(-1);
    expect(panelBox.x).toBeLessThan(2);
    expect(pasteBox.y).toBeGreaterThanOrEqual(0);
    expect(enterBox.y).toBeGreaterThanOrEqual(0);
    expect(pasteBox.y + pasteBox.height).toBeLessThanOrEqual(viewport.height);
    expect(enterBox.y + enterBox.height).toBeLessThanOrEqual(viewport.height);
    const bottomGap = viewport.height - (panelBox.y + panelBox.height);
    expect(bottomGap).toBeGreaterThan(-2);
    expect(bottomGap).toBeLessThan(24);
    await expect(page).toHaveScreenshot('passkey-desk-send-denied-mobile.png');
  });

  test('keeps the blocked camera inside a borderless box that is smaller than the viewport', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await registerUnlockedDesk(page, { borderless: true });
    await page.evaluate(() => {
      const root = document.getElementById('root');
      if (!root) throw new Error('root is missing');
      root.style.width = '600px';
      root.style.height = '700px';
      root.style.maxWidth = '600px';
      root.style.overflow = 'hidden';
    });
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    const panel = send.locator('[data-testid=passkey-send-camera]');
    const alert = send.getByRole('alert');
    await expect(alert).toBeVisible();
    const viewport = page.viewportSize();
    const shell = await page.locator('#app-root').boundingBox();
    const panelBox = await panel.boundingBox();
    if (viewport === null || shell === null || panelBox === null) throw new Error('camera geometry is missing');
    expect(viewport.width).toBe(1280);
    expect(shell.width).toBeGreaterThan(560);
    expect(shell.width).toBeLessThan(640);
    expect(shell.height).toBeGreaterThan(660);
    expect(shell.height).toBeLessThan(740);
    expect(panelBox.x).toBeGreaterThanOrEqual(shell.x - 1);
    expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(shell.x + shell.width + 1);
    expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(shell.y + shell.height + 1);
    expect(panelBox.width).toBeLessThan(shell.width - 16);
    expect(panelBox.x + panelBox.width).toBeLessThan(viewport.width - 100);
    const bottomGap = shell.y + shell.height - (panelBox.y + panelBox.height);
    expect(bottomGap).toBeGreaterThanOrEqual(-1);
    expect(bottomGap).toBeLessThan(32);
    expect(panelBox.height).toBeGreaterThan(shell.height * 0.7);
    expect(await panel.evaluate((node) => getComputedStyle(node).borderTopLeftRadius)).toBe('20px');
  });

  test('shows the live camera entry immediately', async ({ page }) => {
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
    await registerUnlockedDesk(page);
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    const video = send.locator('[data-testid="passkey-send-scan"]');
    await expect(video).toBeVisible();
    await expect(send.getByText('Point the camera at a QR code')).toBeVisible();
    await shoot(page, 'passkey-desk-send-camera.png', [
      ...(await pageControls(page, SEND_PAGE)),
      send.getByRole('button', { name: 'Paste' }),
      send.getByRole('button', { name: 'Enter' }),
      video,
    ]);
  });

  test('shows the optional address-book tile and its saved entries', async ({ page }) => {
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
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyAddressBook = {
        entries: [
          { name: 'Anna', address: 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080' },
          { name: 'Cold Storage', address: 'bcrt1q000000000000000000000000000000000000000' },
        ],
        save() {},
      };
    });
    await registerUnlockedDesk(page);
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    const addressBook = send.getByRole('button', { name: 'Address book' });
    await expect(addressBook).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-send-camera-address-book.png', { fullPage: true });
    await addressBook.click();
    const dialog = page.getByRole('dialog', { name: 'Address book' });
    await expect(dialog.getByRole('button', { name: /Anna/ })).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Cold Storage/ })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-send-address-book.png', { fullPage: true });
  });

  test('shows the empty address-book design', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyAddressBook = { entries: [], save() {} };
    });
    await registerUnlockedDesk(page);
    await openSend(page);
    await walletPage(page, SEND_PAGE).getByRole('button', { name: 'Address book' }).click();
    const dialog = page.getByRole('dialog', { name: 'Address book' });
    await expect(dialog.getByText('No saved addresses yet.')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-send-address-book-empty.png', { fullPage: true });
  });

  test('shows the manual-recipient sheet and amount screen', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    await send.getByRole('button', { name: 'Enter' }).click();
    const dialog = page.getByRole('dialog', { name: 'Enter recipient' });
    await expect(dialog).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-send-manual.png', { fullPage: true });
    await dialog.getByLabel('Address or payment request').fill('bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080');
    await dialog.getByRole('button', { name: 'Continue' }).click();
    const amount = send.getByLabel('Amount (sats)');
    await amount.fill('15000');
    await expect(send.getByText('Hold until the bar is full')).toBeVisible();
    await shoot(page, 'passkey-desk-send-amount.png', [
      ...(await pageControls(page, SEND_PAGE)),
      amount,
      send.getByRole('button', { name: 'Send everything' }),
      send.getByRole('button', { name: 'Continue' }),
    ]);
  });

  test('shows the payment review and sent confirmation', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeySend = async (input, confirm) => {
        const summary = {
          fast: { fee: 213, feeRate: 3, change: 134787 },
          normal: { fee: 141, feeRate: 2, change: 134859 },
          slow: { fee: 71, feeRate: 1, change: 134929 },
        }[input.feeRate];
        const accepted = await confirm({
          destination: input.destination,
          amount: Number(input.amount),
          fee: summary.fee,
          feeRate: summary.feeRate,
          change: summary.change,
        });
        if (!accepted) throw new Error('Payment cancelled');
        return { txid: 'a'.repeat(64) };
      };
    });
    await registerUnlockedDesk(page);
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    await send.getByRole('button', { name: 'Enter' }).click();
    const dialog = page.getByRole('dialog', { name: 'Enter recipient' });
    await dialog.getByLabel('Address or payment request').fill('bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080');
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await send.getByLabel('Amount (sats)').fill('15000');
    await send.getByRole('button', { name: 'Continue' }).click();
    const review = send.getByTestId('passkey-send-review');
    await expect(review.getByRole('heading', { name: 'Check the payment' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-send-review.png', { fullPage: true });
    await review.getByRole('button', { name: /Fast/ }).click();
    await expect(review.getByText('0.00000213 BTC (3 sat/vB)')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-send-review-fast.png', { fullPage: true });
    await review.getByRole('button', { name: /Slow/ }).click();
    await expect(review.getByText('0.00000071 BTC (1 sat/vB)')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-send-review-slow.png', { fullPage: true });
    await review.getByRole('button', { name: 'Send' }).click();
    const done = send.getByTestId('passkey-send-done');
    await expect(done.getByRole('status')).toHaveText('Sent');
    await expect(done.getByTestId('passkey-send-txid')).toHaveText('a'.repeat(64));
    await expect(page).toHaveScreenshot('passkey-desk-send-done.png', { fullPage: true });
  });

  test('shows the optional save-to-address-book action after sending', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyAddressBook = { entries: [], save() {} };
      (window as unknown as HistoryWindow).__dfxHandbookPasskeySend = async (input, confirm) => {
        await confirm({
          destination: input.destination,
          amount: Number(input.amount),
          fee: 141,
          feeRate: 2,
          change: 134859,
        });
        return { txid: 'b'.repeat(64) };
      };
    });
    await registerUnlockedDesk(page);
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    await send.getByRole('button', { name: 'Enter' }).click();
    const dialog = page.getByRole('dialog', { name: 'Enter recipient' });
    await dialog.getByLabel('Address or payment request').fill('bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080');
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await send.getByLabel('Amount (sats)').fill('15000');
    await send.getByRole('button', { name: 'Continue' }).click();
    await send.getByTestId('passkey-send-review').getByRole('button', { name: 'Send' }).click();
    await expect(send.getByRole('button', { name: 'Save address to address book' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-send-done-save-address.png', { fullPage: true });
  });

  test('shows the paste failure without hiding the alternate entry', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { readText: () => Promise.reject(new Error('denied')) },
      });
    });
    await registerUnlockedDesk(page);
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    const paste = send.getByRole('button', { name: 'Paste' });
    await paste.click();
    const sentence = send.getByText('Paste is not available in this browser.', { exact: true });
    await expect(sentence).toBeVisible();
    await shoot(page, 'passkey-desk-send-paste.png', [
      ...(await pageControls(page, SEND_PAGE)),
      paste,
      send.getByRole('button', { name: 'Enter' }),
      sentence,
    ]);
  });

  test('shows the empty clipboard without hiding the alternate entry', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { readText: () => Promise.resolve('   ') },
      });
    });
    await registerUnlockedDesk(page);
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    const paste = send.getByRole('button', { name: 'Paste' });
    await paste.click();
    const sentence = send.getByText('The clipboard is empty.', { exact: true });
    await expect(sentence).toBeVisible();
    await shoot(page, 'passkey-desk-send-paste-empty.png', [
      ...(await pageControls(page, SEND_PAGE)),
      paste,
      send.getByRole('button', { name: 'Enter' }),
      sentence,
    ]);
  });

  test('shows the wallet-api error when the payment cannot be prepared', async ({ page }) => {
    await registerUnlockedDesk(page, {
      prepareError: { statusCode: 422, code: 'InsufficientFunds', message: 'Insufficient funds' },
    });
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    await send.getByRole('button', { name: 'Enter' }).click();
    const dialog = page.getByRole('dialog', { name: 'Enter recipient' });
    await dialog.getByLabel('Address or payment request').fill('bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080');
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await send.getByLabel('Amount (sats)').fill('900000');
    await send.getByRole('button', { name: 'Continue' }).click();
    const alert = send.getByRole('alert');
    await expect(alert).toContainText('Insufficient funds');
    await shoot(page, 'passkey-desk-send-error.png', [...(await pageControls(page, SEND_PAGE)), alert]);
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
    await expect(page.getByTestId('passkey-recovery-words')).toBeVisible();
    await expect(page.getByTestId('passkey-recovery-reminder')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-recovery.png', { fullPage: true });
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
    await expect(page).toHaveScreenshot('passkey-login-choice.png', { fullPage: true });
  });

  test('shows the welcome step with the editable wallet name before the passkey prompt', async ({ page }) => {
    await openDesk(page, 'unlocked', true);
    await page.clock.setFixedTime(new Date(2026, 10, 28, 9, 5));
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Do you already have an account?')).toBeVisible();
    await page.getByRole('button', { name: 'Open a new account' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to your DFX wallet' })).toBeVisible();
    await expect(page.getByLabel('Wallet name')).toHaveValue('DFX Wallet 2026-11-28 09:05');
    await expect(page).toHaveScreenshot('passkey-login-welcome.png', { fullPage: true });

    await page.getByLabel('Wallet name').fill('   ');
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(page.getByRole('alert')).toHaveText('Please enter a wallet name.');
    await expect(page).toHaveScreenshot('passkey-login-welcome-invalid.png', { fullPage: true });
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
    await expect(page).toHaveScreenshot('passkey-wallet-start.png');
    await page.getByRole('button', { name: 'Show wallet' }).first().click();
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
    await expect(page.getByTestId('passkey-recovery-words')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-words.png');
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
