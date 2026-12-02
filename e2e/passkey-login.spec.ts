import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { installPasskeyBrandAssets } from './helpers/passkey-brand-assets';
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

const DESK_FEES = { blockchain: 'BitcoinRegtest', source: 'fallback', unit: 'sat/vB', rates: { fast: 3, normal: 2, slow: 1 } };

// The fiat value wallet-api names for the account's 150 000 sats per currency (the SDK asks in lower
// case). The app shows it as it is and converts nothing. Placeholder values, not real prices.
const DESK_FIAT: Record<string, number> = { chf: 120, eur: 105, usd: 135 };

// POST bitcoin/BitcoinRegtest/balance-history with JSON { currency, period }: two points, the last one
// holding the account's 150 000 sats, marked as a test value as wallet-api does for regtest. The SDK
// posts this for CHF and for EUR. The wallet holds sats, so the desk never asks for the BTC price
// history and the spec does not answer it. The collapsed card hides the chart and the period
// controls; Show wallet shows them. This posted body is unchanged.
function deskBalanceHistory(raw: string | null): Record<string, unknown> {
  let currency = 'chf';
  let period = '1w';
  try {
    const body = JSON.parse(raw ?? '{}') as { currency?: unknown; period?: unknown };
    if (typeof body.currency === 'string' && body.currency !== '') currency = body.currency;
    if (typeof body.period === 'string' && body.period !== '') period = body.period;
  } catch {
    // A body that is not JSON keeps the CHF week fixture.
  }
  return {
    blockchain: 'BitcoinRegtest',
    currency,
    period,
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
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/balance-history')) {
      return fulfillJson(route, deskBalanceHistory(request.postData()));
    }
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/prepare') && options.prepareError) {
      return fulfillJson(route, options.prepareError, Number(options.prepareError.statusCode));
    }
    return fulfillJson(route, { statusCode: 404, code: 'NotFound', message: 'Not mocked' }, 404);
  });
}

// A 500 is not a 4xx, so the client retries begin and finish once. register/finish stays 500.
// The SDK then posts authenticate/begin and authenticate/finish. authenticate/begin stays the
// challenge, so the first mocked credentials.get is still dismissed. authenticate/finish must
// reject too: the catch-all below is HTTP 200, and a 200 on that finish opens the wallet, so
// the generic error card is never reached. An empty authenticate/begin body is a generic error
// and never reaches the dismissed prompt that opens the account choice.
async function installRegisterErrorRoutes(page: Page): Promise<void> {
  await page.route('**/v1/wallet/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (method === 'POST' && path.endsWith('/authenticate/begin')) return fulfillJson(route, DESK_CHALLENGE);
    if (method === 'POST' && path.endsWith('/register/begin')) return fulfillJson(route, DESK_CHALLENGE);
    if (method === 'POST' && (path.endsWith('/register/finish') || path.endsWith('/authenticate/finish'))) {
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
  options: { prepareError?: Record<string, unknown>; borderless?: boolean; languages?: DeskLanguage[] } = {},
): Promise<void> {
  await installDeskAuthenticator(page, mode !== 'locked', dismissFirstGet);
  await installLoginRoutes(page, options.languages);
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
  options: { prepareError?: Record<string, unknown>; borderless?: boolean; languages?: DeskLanguage[] } = {},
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

// Camera, blocked camera, manual entry and the address book use the Send heading.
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

const SEND_DESTINATION = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080';

// A synthetic prepare error that exercises wrapping of a longer message at 390px.
const WRAPPED_PREPARE_MESSAGE = 'Insufficient funds for the amount and the network fee of this payment.';

// Override only the geometry. Chromium still delivers the events to the real listener.
async function setSendVisualViewport(
  page: Page,
  keyboard: { height: number; offsetTop: number } | null,
): Promise<void> {
  await page.evaluate((next) => {
    const viewport = window.visualViewport;
    if (!viewport) throw new Error('VisualViewport is missing');
    if (next) {
      Object.defineProperties(viewport, {
        height: { configurable: true, value: next.height },
        offsetTop: { configurable: true, value: next.offsetTop },
      });
    } else {
      Reflect.deleteProperty(viewport, 'height');
      Reflect.deleteProperty(viewport, 'offsetTop');
    }
    viewport.dispatchEvent(new Event('resize'));
  }, keyboard);
}

async function fillSendAmount(page: Page): Promise<Locator> {
  const send = walletPage(page, SEND_PAGE);
  await send.getByRole('button', { name: 'Enter' }).click();
  const dialog = page.getByRole('dialog', { name: 'Enter recipient' });
  await dialog.getByLabel('Address or payment request').fill(SEND_DESTINATION);
  await dialog.getByRole('button', { name: 'Continue' }).click();
  const amountPage = page.getByRole('region', { name: 'Amount', exact: true });
  const amount = amountPage.getByLabel('Amount (sats)');
  await amount.fill('15000');
  return amountPage;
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
    (window as unknown as HistoryWindow).__dfxHandbookPasskeyAddressBook = { entries: [], save: () => undefined };
  });
}

async function openBlockedCameraInGerman(page: Page): Promise<Locator> {
  await denyCameraForScreenshot(page);
  return openSendInGerman(page);
}

async function openSendInGerman(page: Page): Promise<Locator> {
  await registerUnlockedDesk(page, {
    languages: LANGUAGES.map((language) => ({ ...language, foreignName: language.name })),
  });
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog');
  const deutsch = settings.getByRole('button', { name: 'Deutsch', exact: true });
  await deutsch.click();
  await expect(deutsch).toHaveAttribute('aria-pressed', 'true');
  const localizedSettings = page.getByRole('dialog', { name: 'Einstellungen' });
  await localizedSettings.getByLabel('Schliessen', { exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Senden', exact: true }).click();
  await expect(page).toHaveURL(/\/wallet\/send\?feature=Passkey(?:&|$)/);
  await expect(page).not.toHaveURL(/\/wallet\/send\/address/);
  return page.getByRole('region', { name: 'Senden', exact: true });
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

async function installSavedCameraAddressBook(
  page: Page,
  entries = [
    { name: 'Anna', address: 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080' },
    { name: 'Cold Storage', address: 'bcrt1q000000000000000000000000000000000000000' },
  ],
): Promise<void> {
  await openCameraFixture(page);
  await page.addInitScript((entries) => {
    (window as unknown as HistoryWindow).__dfxHandbookPasskeyAddressBook = {
      entries,
      save() {},
    };
  }, entries);
}

// Compact stacked tiles: four-slot width at 390px, 24px icon, 14px from the top.
async function expectCompactTile(tile: Locator, tone: 'camera' | 'light'): Promise<void> {
  const box = await tile.boundingBox();
  if (box === null) throw new Error('action tile is missing');
  expect(box.width).toBeGreaterThan(76);
  expect(box.width).toBeLessThan(96);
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
  if (tone === 'camera') {
    expect(metrics.color).toBe('rgb(255, 255, 255)');
    expect(metrics.background).toBe('rgba(7, 36, 64, 0.72)');
  } else {
    expect(metrics.color).toBe('rgb(7, 36, 64)');
    expect(metrics.background).toBe('rgb(255, 255, 255)');
  }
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

async function expectStageMinHeight(stage: Locator, expected: number): Promise<void> {
  const value = await stage.evaluate((node) => getComputedStyle(node).minHeight);
  expect(value.endsWith('px')).toBe(true);
  expect(value).not.toContain('dvh');
  nearReceive(Number.parseFloat(value), expected);
}

// A short wide host can scroll inside the stage when the text is taller. The page scrollport itself
// stays tight, and a control that already fits sits in the bottom band rather than on a fixed gap.
async function expectSendControlInHost(
  control: Locator,
  stage: Locator,
  host: Locator,
  pinned: boolean,
): Promise<void> {
  const hostBox = await host.boundingBox();
  let box = await control.boundingBox();
  if (hostBox === null || box === null) throw new Error('send host geometry is missing');
  const fullyInside =
    box.y >= hostBox.y - 1 &&
    box.y + box.height <= hostBox.y + hostBox.height + 1 &&
    box.x >= hostBox.x - 1 &&
    box.x + box.width <= hostBox.x + hostBox.width + 1;
  if (!fullyInside) {
    await stage.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    box = await control.boundingBox();
    if (box === null) throw new Error('scrolled send control is missing');
  }
  expect(box.y).toBeGreaterThanOrEqual(hostBox.y - 1);
  expect(box.y + box.height).toBeLessThanOrEqual(hostBox.y + hostBox.height + 1);
  expect(box.x).toBeGreaterThanOrEqual(hostBox.x - 1);
  expect(box.x + box.width).toBeLessThanOrEqual(hostBox.x + hostBox.width + 1);
  if (pinned && fullyInside) expect(box.y).toBeGreaterThan(hostBox.y + hostBox.height - 180);
  const frame = await stage.evaluate((node) => {
    const scroll = node.closest('#app-root')?.querySelector(':scope > div.overflow-auto');
    const minHeight = node.style.minHeight;
    const slack = scroll instanceof HTMLElement ? scroll.scrollHeight - scroll.clientHeight : 999;
    return { minHeight, slack, desk: node.hasAttribute('data-send-desk') };
  });
  expect(frame.desk).toBe(false);
  expect(frame.minHeight.endsWith('px')).toBe(true);
  expect(frame.minHeight).not.toContain('dvh');
  expect(Number.parseFloat(frame.minHeight)).toBeGreaterThan(0);
  expect(frame.slack).toBeLessThan(2);
}

// The alert is one content-sized row. Its own overflow stays visible, and the stage scrollport
// is what brings each wrapped line into view.
async function expectPrepareAlertReadable(stage: Locator, alert: Locator): Promise<void> {
  const metrics = await alert.evaluate((node) => {
    const host = node.closest('[data-testid="passkey-send-amount"]');
    if (!(host instanceof HTMLElement)) return null;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = Array.from(range.getClientRects());
    const hostRect = host.getBoundingClientRect();
    const alertRect = node.getBoundingClientRect();
    const topInScroll = alertRect.top - hostRect.top + host.scrollTop;
    return {
      overflowY: getComputedStyle(node).overflowY,
      clientHeight: node.clientHeight,
      scrollHeight: node.scrollHeight,
      lines: rects.length,
      lineHeight: rects.reduce((min, rect) => Math.min(min, rect.height), Number.POSITIVE_INFINITY),
      topInScroll,
      bottomInScroll: topInScroll + alertRect.height,
      hostScrollHeight: host.scrollHeight,
    };
  });
  if (metrics === null || !Number.isFinite(metrics.lineHeight)) throw new Error('prepare error geometry is missing');
  expect(metrics.overflowY).toBe('visible');
  expect(metrics.clientHeight).toBeGreaterThan(0);
  expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight + 1);
  expect(metrics.lines).toBeGreaterThan(1);
  expect(metrics.lineHeight).toBeGreaterThan(8);
  expect(metrics.topInScroll).toBeGreaterThanOrEqual(-1);
  expect(metrics.bottomInScroll).toBeLessThanOrEqual(metrics.hostScrollHeight + 1);

  for (const edge of ['first', 'last'] as const) {
    await stage.evaluate((node, which) => {
      const target = node.querySelector('[role="alert"]');
      if (!(target instanceof HTMLElement)) throw new Error('alert missing');
      const range = document.createRange();
      range.selectNodeContents(target);
      const rects = Array.from(range.getClientRects());
      const line = which === 'first' ? rects[0] : rects[rects.length - 1];
      if (!line) throw new Error('alert line is missing');
      const host = node.getBoundingClientRect();
      if (line.top < host.top) node.scrollTop -= host.top - line.top;
      if (line.bottom > host.bottom) node.scrollTop += line.bottom - host.bottom;
    }, edge);
    const placed = await alert.evaluate((node, which) => {
      const host = node.closest('[data-testid="passkey-send-amount"]');
      if (!(host instanceof HTMLElement)) return false;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = Array.from(range.getClientRects());
      const line = which === 'first' ? rects[0] : rects[rects.length - 1];
      if (!line || line.height <= 0) return false;
      const box = host.getBoundingClientRect();
      return line.top >= box.top - 1 && line.bottom <= box.bottom + 1;
    }, edge);
    expect(placed).toBe(true);
  }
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
    await page.getByTestId('passkey-dfx-spinner').locator('img').evaluate((node) => (node as HTMLImageElement).decode());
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
    const bank = send.getByRole('button', { name: 'Bank account' });
    await expect(send.getByRole('button', { name: 'Paste' })).toBeEnabled();
    await expect(send.getByRole('button', { name: 'Enter' })).toBeEnabled();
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
    await registerUnlockedDesk(page);
    await page.route('**/v1/**', async (route) => {
      if (new URL(route.request().url()).pathname.includes('/wallet/')) await route.fallback();
      else await new Promise(() => undefined);
    });
    await page.route('**/v2/**', async () => new Promise(() => undefined));
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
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
  });

  test('stays on the camera page while a bank sale sign-in waits', async ({ page }) => {
    await registerUnlockedDesk(page);
    await page.route('**/v1/**', async (route) => {
      if (new URL(route.request().url()).pathname.includes('/wallet/')) await route.fallback();
      else await new Promise(() => undefined);
    });
    await page.route('**/v2/**', async () => new Promise(() => undefined));
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const send = walletPage(page, SEND_PAGE);
    const bank = send.getByRole('button', { name: 'Bank account' });
    await bank.click();
    await expect(page).toHaveURL(/\/wallet\/send\?feature=Passkey(?:&|$)/);
    await expect(page).not.toHaveURL(/\/wallet\/sell/);
    await expect(page).not.toHaveURL(/\/sell(?:\?|$)/);
    await expect(send.getByRole('heading', { level: 1, name: 'Send' })).toBeVisible();
    await expect(send.getByRole('button', { name: 'Paste' })).toBeVisible();
    await expect(send.getByRole('heading', { level: 1, name: 'Sell to my bank account' })).toHaveCount(0);
    await expect(page.getByTestId('passkey-handoff-spinner')).toHaveCount(0);
    await expect(page.getByText('Connecting to your DFX account…')).toHaveCount(0);
    await expect(bank).toBeDisabled();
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
    await shootReceive(
      page,
      'passkey-desk-receive-bitcoin.png',
      { width: 1280, height: 720 },
      [
        ...(await pageControls(page, RECEIVE_PAGE)),
        page.getByRole('button', { name: 'Copy' }),
        page.getByRole('button', { name: 'Bank purchase' }),
        qr,
      ],
    );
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
    await shootReceive(
      page,
      'passkey-desk-receive-bitcoin-share.png',
      { width: 1280, height: 720 },
      [...(await pageControls(page, RECEIVE_PAGE)), copy, share, bank, qr],
    );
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
    await shootReceive(
      page,
      'passkey-phone-receive-bitcoin-share.png',
      { width: 390, height: 844 },
      [...(await pageControls(page, RECEIVE_PAGE)), copy, share, bank, qr],
    );
  });

  test('shows the blocked-camera send entry with Paste and Enter', async ({ page }) => {
    // Physical 1280×720 capture. shoot() would expand the page, so this case does not call it.
    await page.setViewportSize({ width: 1280, height: 720 });
    const send = await openBlockedCameraInGerman(page);
    const paste = send.getByRole('button', { name: 'Einfügen', exact: true });
    const enter = send.getByRole('button', { name: 'Eingeben', exact: true });
    const book = send.getByRole('button', { name: 'Adressbuch', exact: true });
    const bank = send.getByRole('button', { name: 'Bankkonto', exact: true });
    const alert = send.getByRole('alert');
    await expect(alert).toHaveText(
      'Der Kamerazugriff ist blockiert. Erlaube ihn in den Browser-Einstellungen oder wähle unten einen anderen Weg.',
    );
    await expect(paste).toBeVisible();
    await expect(enter).toBeVisible();
    await expect(book).toBeVisible();
    await expect(bank).toBeVisible();
    await expect(send.getByTestId('passkey-send-radial')).toHaveCount(0);
    await expect(bank.locator('svg')).toHaveCount(1);
    const heading = send.getByRole('heading', { level: 1, name: 'Senden' });
    const face = /^["']?DFX Passkey Inter["']?,/;
    await expect(heading).toBeVisible();
    await expect(heading).toHaveCSS('font-family', face);
    await expect(heading).toHaveCSS('font-weight', '700');
    for (const element of [alert, paste, enter, book, bank]) {
      await expect(element).toHaveCSS('font-family', face);
      await expect(element).toHaveCSS('font-weight', '600');
    }
    const weights = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts]
        .filter((font) => font.family.replace(/["']/g, '') === 'DFX Passkey Inter' && font.status === 'loaded')
        .map((font) => font.weight)
        .sort();
    });
    expect(weights).toEqual(expect.arrayContaining(['600', '700']));
    expect(page.viewportSize()).toEqual({ width: 1280, height: 720 });
    await expect(page).toHaveScreenshot('passkey-desk-send-denied.png');
  });

  test('places the blocked-camera warning above the footer tools', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await registerUnlockedDesk(page);
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    const panel = send.locator('[data-testid=passkey-send-camera]');
    const alert = send.getByRole('alert');
    const paste = send.getByRole('button', { name: 'Paste' });
    const enter = send.getByRole('button', { name: 'Enter' });
    const bank = send.getByRole('button', { name: 'Bank account' });
    await expect(alert).toBeVisible();
    await expect(paste).toBeVisible();
    await expect(enter).toBeVisible();
    await expect(bank).toBeVisible();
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
    const enterBox = await enter.boundingBox();
    const bankBox = await bank.boundingBox();
    if (enterBox === null || bankBox === null) throw new Error('camera geometry is missing');
    expect(pasteBox.width).toBeGreaterThan(110);
    expect(pasteBox.width).toBeLessThan(140);
    const tileGap = enterBox.x - (pasteBox.x + pasteBox.width);
    const bankGap = bankBox.x - (enterBox.x + enterBox.width);
    expect(tileGap).toBeGreaterThan(4);
    expect(tileGap).toBeLessThan(12);
    expect(bankGap).toBeGreaterThan(4);
    expect(bankGap).toBeLessThan(12);
    const pasteInset = pasteBox.x - panelBox.x;
    const bankInset = panelBox.x + panelBox.width - (bankBox.x + bankBox.width);
    expect(Math.abs(pasteInset - bankInset)).toBeLessThan(8);
    expect(pasteInset).toBeGreaterThan(16);
    const header = send.getByRole('heading', { level: 1 }).locator('..');
    const headerBox = await header.boundingBox();
    const viewport = page.viewportSize();
    if (viewport === null || headerBox === null) throw new Error('camera head is missing');
    expect(viewport.width).toBe(1280);
    expect(viewport.height).toBe(720);
    expect(Math.abs(headerBox.y - 24)).toBeLessThan(2);
    expect(Math.abs(headerBox.x - 360)).toBeLessThan(2);
    expect(Math.abs(headerBox.width - 560)).toBeLessThan(2);
    expect(Math.abs(panelBox.x - 360)).toBeLessThan(2);
    expect(Math.abs(panelBox.width - 560)).toBeLessThan(2);
    expect(Math.abs(panelBox.y - 76)).toBeLessThan(2);
    expect(Math.abs(panelBox.y + panelBox.height - 696)).toBeLessThan(2);
  });

  test('fills the phone width with the blocked camera and keeps its controls in view', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const send = await openBlockedCameraInGerman(page);
    const panel = send.getByTestId('passkey-send-camera');
    const alert = send.getByRole('alert');
    const paste = send.getByRole('button', { name: 'Einfügen', exact: true });
    const enter = send.getByRole('button', { name: 'Eingeben', exact: true });
    const book = send.getByRole('button', { name: 'Adressbuch', exact: true });
    const bank = send.getByRole('button', { name: 'Bankkonto', exact: true });
    await expect(alert).toContainText('Der Kamerazugriff ist blockiert.');
    await expect(alert).toHaveCSS('font-family', /^["']?DFX Passkey Inter["']?,/);
    await expect(bank.locator('svg')).toHaveCount(1);
    await expect(paste).toBeVisible();
    await expect(enter).toBeVisible();
    await expect(bank).toBeVisible();
    const viewport = page.viewportSize();
    const panelBox = await panel.boundingBox();
    const pasteBox = await paste.boundingBox();
    const enterBox = await enter.boundingBox();
    const bookBox = await book.boundingBox();
    const bankBox = await bank.boundingBox();
    if (!viewport || !panelBox || !pasteBox || !enterBox || !bookBox || !bankBox) {
      throw new Error('camera geometry is missing');
    }
    expect(Math.abs(panelBox.width - viewport.width)).toBeLessThan(2);
    expect(panelBox.x).toBeGreaterThan(-1);
    expect(panelBox.x).toBeLessThan(2);
    expect(pasteBox.y).toBeGreaterThanOrEqual(0);
    expect(enterBox.y).toBeGreaterThanOrEqual(0);
    expect(pasteBox.y + pasteBox.height).toBeLessThanOrEqual(viewport.height);
    expect(enterBox.y + enterBox.height).toBeLessThanOrEqual(viewport.height);
    expect(bankBox.y + bankBox.height).toBeLessThanOrEqual(viewport.height);
    const bottomGap = viewport.height - (panelBox.y + panelBox.height);
    expect(bottomGap).toBeGreaterThan(-2);
    expect(bottomGap).toBeLessThan(2);
    const tileInset = viewport.height - (pasteBox.y + pasteBox.height);
    expect(tileInset).toBeGreaterThan(12);
    expect(tileInset).toBeLessThan(20);
    await expectCompactTile(paste, 'camera');
    await expectCompactTile(enter, 'camera');
    await expectCompactTile(book, 'camera');
    await expectCompactTile(bank, 'camera');
    const tileGap = enterBox.x - (pasteBox.x + pasteBox.width);
    const bookGap = bookBox.x - (enterBox.x + enterBox.width);
    const bankGap = bankBox.x - (bookBox.x + bookBox.width);
    expect(tileGap).toBeGreaterThan(6);
    expect(tileGap).toBeLessThan(10);
    expect(bookGap).toBeGreaterThan(6);
    expect(bookGap).toBeLessThan(10);
    expect(bankGap).toBeGreaterThan(6);
    expect(bankGap).toBeLessThan(10);
    const groupRight = panelBox.x + panelBox.width - (bankBox.x + bankBox.width);
    expect(Math.abs(pasteBox.x - panelBox.x - groupRight)).toBeLessThan(8);
    expect(Math.abs(pasteBox.x - panelBox.x - 16)).toBeLessThan(2);
    const row = await paste.evaluate((node) => {
      const parent = node.parentElement;
      if (!parent) return null;
      const style = getComputedStyle(parent);
      return { paddingLeft: style.paddingLeft, paddingBottom: style.paddingBottom, columnGap: style.columnGap };
    });
    if (row === null) throw new Error('camera tile row is missing');
    expect(row.paddingLeft).toBe('16px');
    expect(row.paddingBottom).toBe('16px');
    expect(row.columnGap).toBe('8px');
    const header = send.getByRole('heading', { level: 1 }).locator('..');
    const headerBox = await header.boundingBox();
    if (headerBox === null) throw new Error('camera head is missing');
    expect(headerBox.height).toBeGreaterThanOrEqual(52);
    expect(headerBox.height).toBeLessThan(60);
    expect(Math.abs(headerBox.y)).toBeLessThan(2);
    expect(Math.abs(headerBox.x)).toBeLessThan(2);
    expect(Math.abs(panelBox.x)).toBeLessThan(2);
    expect(Math.abs(panelBox.width - 390)).toBeLessThan(2);
    expect(Math.abs(panelBox.y - 52)).toBeLessThan(2);
    expect(Math.abs(panelBox.y - (headerBox.y + headerBox.height))).toBeLessThan(2);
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

    const enter = send.getByRole('button', { name: 'Enter', exact: true });
    await enter.click();
    await expect(page.getByRole('dialog', { name: 'Enter recipient' })).toBeVisible();
    await expect(page.locator('.dfx-layout-content')).toHaveCSS('position', 'relative');
    await page.keyboard.press('Escape');
    await expect(enter).toBeFocused();
  });

  test('shows the live camera entry immediately', async ({ page }) => {
    await openCameraFixture(page);
    await registerUnlockedDesk(page);
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    const video = send.locator('[data-testid="passkey-send-scan"]');
    const radial = send.getByTestId('passkey-send-radial');
    await expect(video).toBeVisible();
    await expect(radial).toBeVisible();
    await expect(send.getByText('Point the camera at a QR code')).toBeVisible();
    for (const name of ['Paste', 'Enter', 'Bank account']) {
      await expect(send.getByRole('button', { name, exact: true })).toBeVisible();
    }
    await expect(send.getByRole('button', { name: 'Address book', exact: true })).toHaveCount(0);
  });

  test('shows the desktop live camera with four actions', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { readText: () => Promise.resolve('   ') },
      });
    });
    await installSavedCameraAddressBook(page);
    const send = await openSendInGerman(page);
    const camera = send.getByTestId('passkey-send-camera');
    const hint = camera.getByText('Richte die Kamera auf einen QR‑Code', { exact: true });
    await expect(camera.getByTestId('passkey-send-scan')).toBeVisible();
    await expect(camera.getByTestId('passkey-send-finder')).toBeVisible();
    await expect(hint).toBeVisible();
    await expect(hint).toHaveCSS('font-family', /^["']?DFX Passkey Inter["']?,/);
    await expect(hint).toHaveCSS('z-index', '0');
    await expect(camera).toHaveCSS('background-image', /^radial-gradient/);
    await expect(camera.getByTestId('passkey-send-radial')).toHaveCSS('background-image', 'none');
    for (const name of ['Einfügen', 'Eingeben', 'Adressbuch', 'Bankkonto']) {
      await expect(camera.getByRole('button', { name, exact: true })).toBeVisible();
    }
    await expect(camera.getByRole('button', { name: 'Bankkonto', exact: true }).locator('svg')).toHaveCount(1);
    await expect(page).toHaveScreenshot('passkey-desk-send-camera.png', { maxDiffPixels: 0, threshold: 0 });

    await camera.getByRole('button', { name: 'Einfügen', exact: true }).click();
    await expect(camera.getByRole('status')).toHaveText('Deine Zwischenablage ist leer.');
    await expect(hint).toHaveCSS('font-family', /^["']?DFX Passkey Inter["']?,/);
    await expect(hint).toHaveCSS('z-index', '0');
  });

  test('shows the mobile live camera with four actions', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installSavedCameraAddressBook(page);
    const send = await openSendInGerman(page);
    const paste = send.getByRole('button', { name: 'Einfügen', exact: true });
    const enter = send.getByRole('button', { name: 'Eingeben', exact: true });
    const addressBook = send.getByRole('button', { name: 'Adressbuch', exact: true });
    const bank = send.getByRole('button', { name: 'Bankkonto', exact: true });
    const hint = send.getByText('Richte die Kamera auf einen QR‑Code', { exact: true });
    await expect(send.getByTestId('passkey-send-scan')).toBeVisible();
    await expect(hint).toHaveCSS('font-family', /^["']?DFX Passkey Inter["']?,/);
    await expect(hint).toHaveCSS('z-index', '0');
    await expect(bank.locator('svg')).toHaveCount(1);
    await expect(addressBook).toBeVisible();
    await expect(bank).toBeVisible();
    await expectCompactTile(paste, 'camera');
    await expectCompactTile(enter, 'camera');
    await expectCompactTile(addressBook, 'camera');
    await expectCompactTile(bank, 'camera');
    const panelBox = await send.locator('[data-testid=passkey-send-camera]').boundingBox();
    const pasteBox = await paste.boundingBox();
    const enterBox = await enter.boundingBox();
    const bookBox = await addressBook.boundingBox();
    const bankBox = await bank.boundingBox();
    if (panelBox === null || pasteBox === null || enterBox === null || bookBox === null || bankBox === null) {
      throw new Error('camera geometry is missing');
    }
    const gaps = [
      enterBox.x - (pasteBox.x + pasteBox.width),
      bookBox.x - (enterBox.x + enterBox.width),
      bankBox.x - (bookBox.x + bookBox.width),
    ];
    for (const gap of gaps) {
      expect(gap).toBeGreaterThan(6);
      expect(gap).toBeLessThan(10);
    }
    const groupRight = panelBox.x + panelBox.width - (bankBox.x + bankBox.width);
    expect(Math.abs(pasteBox.x - panelBox.x - groupRight)).toBeLessThan(8);
    expect(pasteBox.x - panelBox.x).toBeGreaterThan(8);
    expect(pasteBox.x - panelBox.x).toBeLessThan(28);
    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
    await expect(page).toHaveScreenshot('passkey-desk-send-camera-address-book.png');
  });

  test('shows the saved entries in the address book', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await installSavedCameraAddressBook(page, [
      { name: 'Anna', address: 'bc1q8xk2fa…9d2r7k3m' },
      { name: 'Cold Storage', address: 'bc1qz9fmw4…h6t002wd' },
    ]);
    const send = await openSendInGerman(page);
    const book = send.getByRole('button', { name: 'Adressbuch', exact: true });
    await book.click();

    const dialog = page.getByRole('dialog', { name: 'Adressbuch' });
    await expect(dialog).toBeFocused();
    await expect(book).toBeHidden();
    const anna = dialog.getByRole('button', { name: /Anna/ });
    const coldStorage = dialog.getByRole('button', { name: /Cold Storage/ });
    await expect(anna.getByText('bc1q8xk2fa…9d2r7k3m', { exact: true })).toBeVisible();
    await expect(coldStorage.getByText('bc1qz9fmw4…h6t002wd', { exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-send-address-book.png', { maxDiffPixels: 0, threshold: 0 });

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(book).toBeFocused();
  });

  test('opens the empty address book when the camera is blocked', async ({ page }) => {
    await denyCameraForScreenshot(page);
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyAddressBook = { entries: [], save() {} };
    });
    await registerUnlockedDesk(page);
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    await expect(send.getByRole('alert')).toBeVisible();
    const book = send.getByRole('button', { name: 'Address book', exact: true });
    await book.click();
    const dialog = page.getByRole('dialog', { name: 'Address book' });
    await expect(dialog.getByText('No saved addresses yet.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(book).toBeFocused();
    await expect(send.getByRole('alert')).toBeVisible();
  });

  test('shows the German empty address-book design', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await installSavedCameraAddressBook(page, []);
    const send = await openSendInGerman(page);
    await expect(send.getByTestId('passkey-send-scan')).toBeVisible();
    const book = send.getByRole('button', { name: 'Adressbuch', exact: true });
    await book.click();
    const dialog = page.getByRole('dialog', { name: 'Adressbuch' });
    await expect(dialog).toBeFocused();
    await expect(book).toBeHidden();
    await expect(dialog.getByText('Noch keine Adressen gespeichert.', { exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-send-address-book-empty.png', { maxDiffPixels: 0, threshold: 0 });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(book).toBeFocused();
  });

  test('shows the filled German manual recipient dialog', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openCameraFixture(page);
    const send = await openSendInGerman(page);
    const enter = send.getByRole('button', { name: 'Eingeben', exact: true });
    await enter.click();

    const dialog = page.getByRole('dialog', { name: 'Empfänger eingeben' });
    const input = dialog.getByRole('textbox', { name: 'Adresse oder Zahlungsanforderung' });
    const advance = dialog.getByRole('button', { name: 'Weiter', exact: true });
    const layout = page.locator('.dfx-layout-content');
    await expect(dialog).toBeFocused();
    await expect(enter).toBeHidden();
    await expect(layout).toHaveCSS('position', 'fixed');
    await expect(advance).toBeDisabled();

    // The truncated address belongs to the design and is only displayed.
    await input.fill('bc1q8xk2fa…9d2r7k3m');
    await expect(advance).toBeEnabled();
    await dialog.getByRole('heading', { name: 'Empfänger eingeben' }).click();
    await expect(page).toHaveScreenshot('passkey-desk-send-manual.png', { maxDiffPixels: 0, threshold: 0 });

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(enter).toBeFocused();
    await expect(layout).toHaveCSS('position', 'relative');
  });

  test('shows the manual-recipient sheet and amount screen', async ({ page }) => {
    await openCameraFixture(page);
    await registerUnlockedDesk(page);
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    await expect(send.getByTestId('passkey-send-scan')).toBeVisible();
    await send.getByRole('button', { name: 'Enter' }).click();
    const dialog = page.getByRole('dialog', { name: 'Enter recipient' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();
    await dialog.getByLabel('Address or payment request').fill('bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080');
    await dialog.getByRole('button', { name: 'Continue' }).click();
    const amountPage = page.getByRole('region', { name: 'Amount', exact: true });
    const amount = amountPage.getByLabel('Amount (sats)');
    await amount.fill('15000');
    await expect(amountPage.getByText('Hold until the bar is full')).toBeVisible();
    const amountHeading = amountPage.getByRole('heading', { level: 1, name: 'Amount' });
    const amountHeader = await amountHeading.locator('..').boundingBox();
    const amountHeadingBox = await amountHeading.boundingBox();
    const amountBox = await amount.boundingBox();
    const hold = amountPage.getByRole('button', { name: 'Send everything' });
    const holdBox = await hold.boundingBox();
    const continueButton = amountPage.getByRole('button', { name: 'Continue' });
    const continueBox = await continueButton.boundingBox();
    if (
      amountHeader === null ||
      amountHeadingBox === null ||
      amountBox === null ||
      holdBox === null ||
      continueBox === null
    ) {
      throw new Error('amount stage geometry is missing');
    }
    nearReceive(amountHeader.x, 360);
    nearReceive(amountHeader.y, 24);
    nearReceive(amountHeader.width, 560);
    nearReceive(amountHeader.height, 52);
    nearReceive(amountHeadingBox.x, 420);
    nearReceive(amountHeadingBox.y, 37);
    nearReceive(amountHeadingBox.height, 26);
    nearReceive(amountBox.y, 192);
    nearReceive(holdBox.x, 530);
    nearReceive(holdBox.y, 431);
    nearReceive(holdBox.width, 220);
    nearReceive(holdBox.height, 44);
    nearReceive(continueBox.x, 380);
    nearReceive(continueBox.y, 531);
    nearReceive(continueBox.width, 520);
    nearReceive(continueBox.height, 52);
    nearReceive(continueBox.x - amountHeader.x, 20);
    await expect(amountPage.getByTestId('passkey-send-amount')).toHaveAttribute('data-send-desk', '');
  });

  test('shows the German desktop amount with the saved name and sats', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await installSavedCameraAddressBook(page);
    const send = await openSendInGerman(page);
    await send.getByRole('button', { name: 'Adressbuch', exact: true }).click();
    await page.getByRole('dialog', { name: 'Adressbuch' }).getByRole('button', { name: /Anna/ }).click();

    const amount = page.getByRole('region', { name: 'Betrag', exact: true });
    const input = amount.getByRole('textbox', { name: 'Betrag (Sats)' });
    await expect(amount.getByTestId('passkey-send-amount')).toHaveAttribute('data-send-desk', '');
    await expect(amount.getByText('Anna', { exact: true })).toBeVisible();
    await expect(amount.getByText('bcrt1qw508d6…xw7kygt080', { exact: true })).toBeVisible();
    await input.fill('125000');
    await expect(input).toHaveValue('125000');
    await expect(amount.getByRole('button', { name: 'Weiter', exact: true })).toBeEnabled();
    await input.blur();
    await expect(page).toHaveScreenshot('passkey-desk-send-amount.png', { maxDiffPixels: 0, threshold: 0 });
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
    const amountPage = page.getByRole('region', { name: 'Amount', exact: true });
    await amountPage.getByLabel('Amount (sats)').fill('15000');
    await amountPage.getByRole('button', { name: 'Continue' }).click();
    const reviewPage = page.getByRole('region', { name: 'Check the payment', exact: true });
    const review = reviewPage.getByTestId('passkey-send-review');
    const reviewHeading = reviewPage.getByRole('heading', { level: 1, name: 'Check the payment', exact: true });
    await expect(reviewHeading).toBeVisible();
    await expect(review.getByRole('heading')).toHaveCount(0);
    const reviewHeader = await reviewHeading.locator('..').boundingBox();
    const fast = review.getByRole('button', { name: /Fast/ });
    const fastBox = await fast.boundingBox();
    const sendButton = review.getByRole('button', { name: 'Send' });
    const sendBox = await sendButton.boundingBox();
    if (reviewHeader === null || fastBox === null || sendBox === null) {
      throw new Error('review stage geometry is missing');
    }
    nearReceive(reviewHeader.x, 360);
    nearReceive(reviewHeader.y, 24);
    nearReceive(reviewHeader.width, 560);
    nearReceive(fastBox.x, 384);
    nearReceive(fastBox.y, 295);
    nearReceive(fastBox.height, 56);
    nearReceive(fastBox.width, 170.65625);
    nearReceive(sendBox.x, 380);
    nearReceive(sendBox.y, 495);
    nearReceive(sendBox.width, 520);
    nearReceive(sendBox.height, 52);
    await expect(review).toHaveAttribute('data-send-desk', '');
    const cancel = review.getByRole('button', { name: 'Cancel' });
    await expect(cancel).toHaveCSS('border-top-width', '0px');
    // Step focus just landed on the live page heading. Blur it so this neutral shot is the resting review.
    await reviewHeading.blur();
    await expect(page).toHaveScreenshot('passkey-desk-send-review.png', { fullPage: true });
    await review.getByRole('button', { name: /Fast/ }).click();
    await expect(review.getByText('0.00000213 BTC (3 sat/vB)')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-send-review-fast.png', { fullPage: true });
    await review.getByRole('button', { name: /Slow/ }).click();
    await expect(review.getByText('0.00000071 BTC (1 sat/vB)')).toBeVisible();
    // Discard the previous composited fee view before capturing the fully visible Slow state.
    await repaintVisibleStage(page.locator('#app-root'));
    await expect(page).toHaveScreenshot('passkey-desk-send-review-slow.png', { fullPage: true });
    await review.getByRole('button', { name: 'Send' }).click();
    const done = page.getByRole('region', { name: 'Sent', exact: true });
    await expect(done.getByRole('status')).toHaveText('Sent');
    await expect(done.getByRole('heading', { level: 1 })).toHaveCount(0);
    const doneButton = done.getByRole('button', { name: 'Done' });
    await expect(doneButton).toBeVisible();
    const doneBox = await doneButton.boundingBox();
    if (doneBox === null) throw new Error('done stage geometry is missing');
    nearReceive(doneBox.x, 380);
    nearReceive(doneBox.width, 520);
    nearReceive(doneBox.height, 52);
    const doneStage = done.getByTestId('passkey-send-done');
    await expect(doneStage).toHaveAttribute('data-send-desk', '');
    const doneMin = await doneStage.evaluate((node) => node.style.minHeight);
    expect(doneMin.endsWith('px')).toBe(true);
    expect(doneMin).not.toContain('dvh');
    const doneMinPx = Number.parseFloat(doneMin);
    expect(doneMinPx).toBeGreaterThan(640);
    expect(doneMinPx).toBeLessThan(720);
    const doneSlack = await page
      .locator('#app-root > div.overflow-auto')
      .evaluate((node) => node.scrollHeight - node.clientHeight);
    expect(doneSlack).toBeLessThan(2);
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
    const amountPage = page.getByRole('region', { name: 'Amount', exact: true });
    await amountPage.getByLabel('Amount (sats)').fill('15000');
    await amountPage.getByRole('button', { name: 'Continue' }).click();
    await page
      .getByRole('region', { name: 'Check the payment', exact: true })
      .getByRole('button', { name: 'Send' })
      .click();
    const done = page.getByRole('region', { name: 'Sent', exact: true });
    await expect(done.getByRole('button', { name: 'Done' })).toBeVisible();
    await expect(done.getByRole('button', { name: 'Save address to address book' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-send-done-save-address.png', { fullPage: true });
  });

  test('pins the phone send actions to the scrollport bottom', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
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
    const amountPage = await fillSendAmount(page);
    const amount = amountPage.getByLabel('Amount (sats)');
    await expect(amount).toBeFocused();
    await expect(amount).toHaveValue('15000');
    await expect(amount).toHaveAttribute('inputmode', 'numeric');
    const amountHeading = amountPage.getByRole('heading', { name: 'Amount' });
    await expect(amountHeading).toHaveCount(1);
    const amountHeadingBox = await amountHeading.boundingBox();
    if (!amountHeadingBox) throw new Error('amount heading geometry is missing');
    nearReceive(amountHeadingBox.x, 60);
    await amount.press('Tab');
    const holdButton = amountPage.getByRole('button', { name: 'Send everything' });
    await expect(holdButton).toBeFocused();
    const amountBox = await amount.boundingBox();
    const holdBox = await holdButton.boundingBox();
    const continueButton = amountPage.getByRole('button', { name: 'Continue' });
    const continueBox = await continueButton.boundingBox();
    if (amountBox === null || holdBox === null || continueBox === null) {
      throw new Error('amount stage geometry is missing');
    }
    nearReceive(amountBox.y, 290.72);
    nearReceive(holdBox.x, 85);
    nearReceive(holdBox.y, 639.98);
    nearReceive(holdBox.width, 220);
    nearReceive(holdBox.height, 44);
    nearReceive(continueBox.x, 20);
    nearReceive(continueBox.y, 768);
    nearReceive(continueBox.width, 350);
    nearReceive(continueBox.height, 52);
    await expect(continueButton).toHaveCSS('border-top-width', '1px');
    await expectStageMinHeight(amountPage.getByTestId('passkey-send-amount'), 792);
    await holdButton.blur();
    await expect(page).toHaveScreenshot('passkey-phone-send-amount.png');
    await continueButton.click();

    const reviewPage = page.getByRole('region', { name: 'Check the payment', exact: true });
    const reviewHeading = reviewPage.getByRole('heading', { level: 1, name: 'Check the payment', exact: true });
    await expect(reviewHeading).toBeFocused();
    await expect(reviewPage.getByRole('heading')).toHaveCount(1);
    const reviewHeadingBox = await reviewHeading.boundingBox();
    if (!reviewHeadingBox) throw new Error('review heading geometry is missing');
    nearReceive(reviewHeadingBox.x, 60);
    await expect(reviewPage.getByText('0.00015 BTC')).toBeVisible();
    await expect(reviewPage.getByText(SEND_DESTINATION)).toBeVisible();
    await expect(reviewPage.getByText('0.00000141 BTC (2 sat/vB)')).toBeVisible();
    const sendButton = reviewPage.getByRole('button', { name: 'Send' });
    const sendBox = await sendButton.boundingBox();
    const cancel = reviewPage.getByRole('button', { name: 'Cancel' });
    const cancelBox = await cancel.boundingBox();
    if (sendBox === null || cancelBox === null) throw new Error('review stage geometry is missing');
    nearReceive(sendBox.x, 20);
    nearReceive(sendBox.y, 716);
    nearReceive(sendBox.width, 350);
    nearReceive(sendBox.height, 52);
    nearReceive(cancelBox.y, 776);
    nearReceive(cancelBox.height, 44);
    await expect(sendButton).toHaveCSS('border-top-width', '1px');
    await expect(cancel).toHaveCSS('border-top-width', '0px');
    const reviewStage = reviewPage.getByTestId('passkey-send-review');
    await expectStageMinHeight(reviewStage, 792);
    await reviewHeading.blur();
    await expect(page).toHaveScreenshot('passkey-phone-send-review.png');

    await setSendVisualViewport(page, { height: 500, offsetTop: 0 });
    try {
      await expect(reviewStage).toHaveCSS('overflow-y', 'auto');
      await expect(reviewStage).toHaveCSS('max-height', '448px');
      await expect.poll(() => reviewStage.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    } finally {
      await setSendVisualViewport(page, null);
    }
    await expectStageMinHeight(reviewStage, 792);
    await sendButton.click();

    const done = page.getByRole('region', { name: 'Sent', exact: true });
    await expect(done.getByRole('heading', { level: 1 })).toHaveCount(0);
    const sentHeading = done.getByRole('heading');
    await expect(sentHeading).toHaveCount(1);
    await expect(sentHeading).toBeFocused();
    await expect(done.getByText('0.00015 BTC')).toBeVisible();
    await expect(done.getByTestId('passkey-send-txid')).toHaveText('a'.repeat(64));
    await expect(done.getByRole('button', { name: 'Save address to address book' })).toHaveCount(0);
    const doneButton = done.getByRole('button', { name: 'Done' });
    const doneBox = await doneButton.boundingBox();
    if (doneBox === null) throw new Error('done stage geometry is missing');
    nearReceive(doneBox.x, 20);
    nearReceive(doneBox.y, 768);
    nearReceive(doneBox.width, 350);
    nearReceive(doneBox.height, 52);
    await expect(doneButton).toHaveCSS('border-top-width', '1px');
    await expectStageMinHeight(done.getByTestId('passkey-send-done'), 844);
    await sentHeading.blur();
    await expect(page).toHaveScreenshot('passkey-phone-send-done.png');

    await page.evaluate(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyAddressBook = { entries: [], save() {} };
    });
    await doneButton.click();
    await openSend(page);
    const savedAmount = await fillSendAmount(page);
    await savedAmount.getByRole('button', { name: 'Continue' }).click();
    await page
      .getByRole('region', { name: 'Check the payment', exact: true })
      .getByRole('button', { name: 'Send' })
      .click();
    const saved = page.getByRole('region', { name: 'Sent', exact: true });
    const savedDone = saved.getByRole('button', { name: 'Done' });
    const saveAddress = saved.getByRole('button', { name: 'Save address to address book' });
    const savedDoneBox = await savedDone.boundingBox();
    const saveBox = await saveAddress.boundingBox();
    if (savedDoneBox === null || saveBox === null) throw new Error('save-address stage geometry is missing');
    nearReceive(savedDoneBox.x, 20);
    nearReceive(savedDoneBox.y, 716);
    nearReceive(savedDoneBox.width, 350);
    nearReceive(savedDoneBox.height, 52);
    nearReceive(saveBox.y, 776);
    nearReceive(saveBox.height, 44);
    await expect(saveAddress).toHaveCSS('border-top-width', '0px');
    await expectStageMinHeight(saved.getByTestId('passkey-send-done'), 844);
    await saved.getByRole('heading').blur();
    await expect(page).toHaveScreenshot('passkey-phone-send-done-save-address.png');
  });

  test('keeps the phone send actions inside a shorter borderless host', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await registerUnlockedDesk(page, { borderless: true });
    await page.evaluate(() => {
      const root = document.getElementById('root');
      if (!root) throw new Error('root is missing');
      root.style.width = '390px';
      root.style.height = '480px';
      root.style.maxWidth = '390px';
      root.style.overflow = 'hidden';
    });
    await openSend(page);
    const amountPage = await fillSendAmount(page);
    const continueButton = amountPage.getByRole('button', { name: 'Continue' });
    const stage = amountPage.getByTestId('passkey-send-amount');
    const root = page.locator('#root');
    const continueBox = await continueButton.boundingBox();
    const rootBox = await root.boundingBox();
    if (continueBox === null || rootBox === null) throw new Error('short host geometry is missing');
    expect(continueBox.y).toBeGreaterThan(rootBox.y + rootBox.height - 140);
    expect(continueBox.y + continueBox.height).toBeLessThanOrEqual(rootBox.y + rootBox.height + 1);
    expect(continueBox.x).toBeGreaterThanOrEqual(rootBox.x - 1);
    expect(continueBox.x + continueBox.width).toBeLessThanOrEqual(rootBox.x + rootBox.width + 1);
    const minHeight = await stage.evaluate((node) => node.style.minHeight);
    expect(minHeight.endsWith('px')).toBe(true);
    expect(minHeight).not.toContain('dvh');
    const minPx = Number.parseFloat(minHeight);
    expect(minPx).toBeLessThan(rootBox.height);
    expect(minPx).toBeGreaterThan(rootBox.height - 120);
    expect(minPx).not.toBe(844);

    await page.evaluate(() => {
      const host = document.getElementById('root');
      if (!host) throw new Error('root is missing');
      host.style.height = '280px';
    });
    await expect.poll(() => stage.evaluate((node) => getComputedStyle(node).overflowY)).toBe('auto');
    const scrolled = await stage.evaluate((node) => {
      const overflows = node.scrollHeight > node.clientHeight;
      node.scrollTop = node.scrollHeight;
      return overflows;
    });
    expect(scrolled).toBe(true);
    const shrunkContinue = await continueButton.boundingBox();
    const shrunkRoot = await root.boundingBox();
    const stageBox = await stage.boundingBox();
    if (shrunkContinue === null || shrunkRoot === null || stageBox === null) {
      throw new Error('shrunk host geometry is missing');
    }
    expect(shrunkContinue.y).toBeGreaterThanOrEqual(shrunkRoot.y - 1);
    expect(shrunkContinue.y + shrunkContinue.height).toBeLessThanOrEqual(shrunkRoot.y + shrunkRoot.height + 1);
    expect(shrunkContinue.x).toBeGreaterThanOrEqual(shrunkRoot.x - 1);
    expect(shrunkContinue.x + shrunkContinue.width).toBeLessThanOrEqual(shrunkRoot.x + shrunkRoot.width + 1);
    expect(stageBox.y).toBeGreaterThanOrEqual(shrunkRoot.y - 1);
    expect(stageBox.y + stageBox.height).toBeLessThanOrEqual(shrunkRoot.y + shrunkRoot.height + 1);
    expect(stageBox.x).toBeGreaterThanOrEqual(shrunkRoot.x - 1);
    expect(stageBox.x + stageBox.width).toBeLessThanOrEqual(shrunkRoot.x + shrunkRoot.width + 1);
  });

  test('keeps landscape send actions inside the scrollport', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeySend = async (input, confirm) => {
        const accepted = await confirm({
          destination: input.destination,
          amount: Number(input.amount),
          fee: 141,
          feeRate: 2,
          change: 134859,
        });
        if (!accepted) throw new Error('Payment cancelled');
        return { txid: 'a'.repeat(64) };
      };
    });
    await registerUnlockedDesk(page);
    await openSend(page);
    const host = page.locator('#root');
    const amountPage = await fillSendAmount(page);
    const amountStage = amountPage.getByTestId('passkey-send-amount');
    await expectSendControlInHost(amountPage.getByRole('button', { name: 'Continue' }), amountStage, host, true);
    await amountPage.getByRole('button', { name: 'Continue' }).click();
    const reviewPage = page.getByRole('region', { name: 'Check the payment', exact: true });
    const reviewStage = reviewPage.getByTestId('passkey-send-review');
    await expectSendControlInHost(reviewPage.getByRole('button', { name: 'Send' }), reviewStage, host, true);
    await reviewPage.getByRole('button', { name: 'Send' }).click();
    const done = page.getByRole('region', { name: 'Sent', exact: true });
    await expectSendControlInHost(done.getByRole('button', { name: 'Done' }), done.getByTestId('passkey-send-done'), host, true);
  });

  test('measures send actions inside a 700px borderless host', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1200 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeySend = async (input, confirm) => {
        const accepted = await confirm({
          destination: input.destination,
          amount: Number(input.amount),
          fee: 141,
          feeRate: 2,
          change: 134859,
        });
        if (!accepted) throw new Error('Payment cancelled');
        return { txid: 'a'.repeat(64) };
      };
    });
    await registerUnlockedDesk(page, { borderless: true });
    await page.evaluate(() => {
      const root = document.getElementById('root');
      if (!root) throw new Error('root is missing');
      root.style.height = '700px';
      root.style.maxHeight = '700px';
      root.style.maxWidth = '600px';
      root.style.overflow = 'hidden';
    });
    await openSend(page);
    const host = page.locator('#root');
    const amountPage = await fillSendAmount(page);
    const amountStage = amountPage.getByTestId('passkey-send-amount');
    await expectSendControlInHost(amountPage.getByRole('button', { name: 'Continue' }), amountStage, host, true);
    await amountPage.getByRole('button', { name: 'Continue' }).click();
    const reviewPage = page.getByRole('region', { name: 'Check the payment', exact: true });
    const reviewStage = reviewPage.getByTestId('passkey-send-review');
    await expectSendControlInHost(reviewPage.getByRole('button', { name: 'Send' }), reviewStage, host, true);
    await reviewPage.getByRole('button', { name: 'Send' }).click();
    const done = page.getByRole('region', { name: 'Sent', exact: true });
    const doneButton = done.getByRole('button', { name: 'Done' });
    const doneStage = done.getByTestId('passkey-send-done');
    await expectSendControlInHost(doneButton, doneStage, host, true);
    const doneBox = await doneButton.boundingBox();
    const hostBox = await host.boundingBox();
    if (doneBox === null || hostBox === null) throw new Error('done stage geometry is missing');
    nearReceive(hostBox.width, 600);
    nearReceive(doneBox.x - hostBox.x, 40);
    nearReceive(doneBox.width, 520);
    nearReceive(doneBox.height, 52);
  });

  test('keeps focused send actions above a stubbed visual keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await registerUnlockedDesk(page);
    await openSend(page);
    const amountPage = await fillSendAmount(page);
    const amount = amountPage.getByLabel('Amount (sats)');
    const continueButton = amountPage.getByRole('button', { name: 'Continue' });
    const stage = amountPage.getByTestId('passkey-send-amount');
    await expect(amount).toBeFocused();
    const closedBox = await continueButton.boundingBox();
    if (closedBox === null) throw new Error('closed amount stage geometry is missing');
    nearReceive(closedBox.x, 20);
    nearReceive(closedBox.y, 768);
    nearReceive(closedBox.width, 350);
    nearReceive(closedBox.height, 52);
    await expectStageMinHeight(stage, 792);
    const closedSlack = await page.locator('#app-root > div.overflow-auto').evaluate((node) => {
      return node.scrollHeight - node.clientHeight;
    });
    expect(closedSlack).toBeLessThan(2);
    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });

    const keyboard = { height: 520, offsetTop: 96 };
    await amount.focus();
    await setSendVisualViewport(page, keyboard);
    await expect(amount).toBeFocused();
    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
    const openBox = await continueButton.boundingBox();
    const inputBox = await amount.boundingBox();
    if (openBox === null || inputBox === null) throw new Error('keyboard amount stage geometry is missing');
    const visualBottom = keyboard.offsetTop + keyboard.height;
    const open = await stage.evaluate((node) => {
      const scroll = node.closest('#app-root')?.querySelector(':scope > div.overflow-auto');
      const viewport = window.visualViewport;
      if (!(scroll instanceof HTMLElement) || viewport === null) return null;
      const stageTop = node.getBoundingClientRect().top;
      const scrollBottom = scroll.getBoundingClientRect().top + scroll.clientHeight;
      const bottom = viewport.offsetTop + viewport.height;
      const clipped = Math.round(bottom) < Math.round(scrollBottom);
      const available = Math.max(0, (clipped ? bottom : scrollBottom) - stageTop);
      return {
        minHeight: node.style.minHeight,
        marginBottom: node.style.marginBottom,
        expected: `${Math.round(available)}px`,
        windowSized: `${Math.round(window.innerHeight - stageTop)}px`,
        noOffset: `${Math.round(Math.max(0, Math.min(scrollBottom, viewport.height) - stageTop))}px`,
        innerHeight: window.innerHeight,
        overflowY: getComputedStyle(scroll).overflowY,
      };
    });
    if (open === null) throw new Error('keyboard scrollport is missing');
    expect(open.innerHeight).toBe(844);
    expect(open.expected).not.toBe(open.windowSized);
    expect(open.expected).not.toBe(open.noOffset);
    expect(open.minHeight).toBe(open.expected);
    expect(open.marginBottom).toBe('0px');
    expect(open.overflowY).toBe('auto');
    nearReceive(openBox.x, 20);
    nearReceive(openBox.width, 350);
    nearReceive(openBox.height, 52);
    expect(openBox.y).toBeLessThan(closedBox.y - 40);
    expect(openBox.y + openBox.height).toBeLessThanOrEqual(visualBottom + 1);
    expect(inputBox.y + inputBox.height).toBeLessThanOrEqual(visualBottom + 1);

    await setSendVisualViewport(page, null);
    await expect(amount).toBeFocused();
    const restoredBox = await continueButton.boundingBox();
    if (restoredBox === null) throw new Error('restored amount stage geometry is missing');
    nearReceive(restoredBox.x, 20);
    nearReceive(restoredBox.y, 768);
    nearReceive(restoredBox.width, 350);
    nearReceive(restoredBox.height, 52);
    await expectStageMinHeight(stage, 792);
    const restoredSlack = await page.locator('#app-root > div.overflow-auto').evaluate((node) => {
      return node.scrollHeight - node.clientHeight;
    });
    expect(restoredSlack).toBeLessThan(2);
  });

  test('uses the visual scrollport when the keyboard opens on a wide layout', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 760 });
    await registerUnlockedDesk(page);
    await openSend(page);
    const amountPage = await fillSendAmount(page);
    const stage = amountPage.getByTestId('passkey-send-amount');
    await expect(stage).toHaveAttribute('data-send-desk', '');

    await setSendVisualViewport(page, { height: 370, offsetTop: 34 });
    await expect(stage).not.toHaveAttribute('data-send-desk', '');
    const stageBox = await stage.boundingBox();
    if (!stageBox) throw new Error('wide keyboard stage geometry is missing');
    await expectStageMinHeight(stage, 404 - stageBox.y);
    await stage.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    const advanceBox = await amountPage.getByRole('button', { name: 'Continue' }).boundingBox();
    if (!advanceBox) throw new Error('wide keyboard Continue geometry is missing');
    expect(advanceBox.y + advanceBox.height).toBeLessThanOrEqual(405);
    expect(page.viewportSize()).toEqual({ width: 844, height: 760 });

    await setSendVisualViewport(page, null);
    await expect(stage).toHaveAttribute('data-send-desk', '');
    expect(await stage.evaluate((node) => node.style.minHeight)).toBe('');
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
    await expect(send.getByRole('alert')).toContainText('Camera access is blocked.');
    await paste.click();
    const sentence = send.getByText('Paste is not available in this browser.', { exact: true });
    await expect(sentence).toBeVisible();
    await paste.blur();
    await page.mouse.move(0, 0);
    await repaintVisibleStage(send.locator('.passkey-camera-surface'));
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
    await expect(send.getByRole('alert')).toContainText('Camera access is blocked.');
    await paste.click();
    const sentence = send.getByText('The clipboard is empty.', { exact: true });
    await expect(sentence).toBeVisible();
    await paste.blur();
    await page.mouse.move(0, 0);
    await repaintVisibleStage(send.locator('.passkey-camera-surface'));
    await shoot(page, 'passkey-desk-send-paste-empty.png', [
      ...(await pageControls(page, SEND_PAGE)),
      paste,
      send.getByRole('button', { name: 'Enter' }),
      sentence,
    ]);
  });

  test('shows the wallet-api error when the payment cannot be prepared', async ({ page }) => {
    await registerUnlockedDesk(page, {
      prepareError: { statusCode: 422, code: 'InsufficientFunds', message: 'InsufficientFunds' },
    });
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    await send.getByRole('button', { name: 'Enter' }).click();
    const dialog = page.getByRole('dialog', { name: 'Enter recipient' });
    await dialog.getByLabel('Address or payment request').fill(SEND_DESTINATION);
    await dialog.getByRole('button', { name: 'Continue' }).click();
    const amountPage = page.getByRole('region', { name: 'Amount', exact: true });
    const amount = amountPage.getByLabel('Amount (sats)');
    await amount.fill('900000');
    await amountPage.getByRole('button', { name: 'Continue' }).click();
    const stage = amountPage.getByTestId('passkey-send-amount');
    const alert = stage.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toBeInViewport();
    await expect(alert).toContainText('Insufficient funds');
    await expect(alert.getByText('Insufficient funds', { exact: true })).toBeVisible();
    await expect(alert.getByText('Enter a smaller amount.', { exact: true })).toBeVisible();
    await expect(stage.getByRole('alert')).toHaveCount(1);
    await expect(alert.locator('svg')).toHaveAttribute('aria-hidden', 'true');
    const alertId = await alert.getAttribute('id');
    expect(alertId).toBeTruthy();
    await expect(amount).toHaveAttribute('aria-describedby', alertId ?? '');
    await expect(amount).toBeFocused();
    await expect(amount).toHaveValue('900000');
    const recipientText = `${SEND_DESTINATION.slice(0, 12)}…${SEND_DESTINATION.slice(-10)}`;
    await expect(amountPage.getByText(recipientText)).toBeVisible();
    await expect(stage).toHaveAttribute('data-send-desk', '');
    const notice = await alert.evaluate((node) => {
      const title = node.querySelector('strong');
      const body = node.querySelector('p');
      const icon = node.querySelector('svg');
      const box = getComputedStyle(node);
      return {
        background: box.backgroundColor,
        radius: box.borderRadius,
        padding: box.paddingTop,
        gap: box.columnGap,
        titleSize: title === null ? '' : getComputedStyle(title).fontSize,
        titleLine: title === null ? '' : getComputedStyle(title).lineHeight,
        titleWeight: title === null ? '' : getComputedStyle(title).fontWeight,
        titleColor: title === null ? '' : getComputedStyle(title).color,
        bodySize: body === null ? '' : getComputedStyle(body).fontSize,
        bodyLine: body === null ? '' : getComputedStyle(body).lineHeight,
        bodyColor: body === null ? '' : getComputedStyle(body).color,
        iconColor: icon === null ? '' : getComputedStyle(icon).color,
        iconStroke: icon === null ? '' : getComputedStyle(icon).strokeWidth,
      };
    });
    expect(notice.background).toBe('rgb(247, 236, 239)');
    expect(notice.radius).toBe('16px');
    expect(notice.padding).toBe('16px');
    expect(notice.gap).toBe('12px');
    expect(notice.titleSize).toBe('16px');
    expect(notice.titleLine).toBe('24px');
    expect(notice.titleWeight).toBe('600');
    expect(notice.titleColor).toBe('rgb(174, 68, 95)');
    expect(notice.bodySize).toBe('14px');
    expect(notice.bodyLine).toBe('20px');
    expect(notice.bodyColor).toBe('rgb(7, 36, 64)');
    expect(notice.iconColor).toBe('rgb(174, 68, 95)');
    expect(notice.iconStroke).toBe('1.75px');
    const head = amountPage.getByRole('heading', { name: 'Amount', exact: true }).locator('xpath=..');
    const recipient = amountPage.getByText(recipientText).locator('xpath=..');
    const headBox = await head.boundingBox();
    const recipientBox = await recipient.boundingBox();
    const amountBox = await amount.boundingBox();
    const alertBox = await alert.boundingBox();
    const hold = amountPage.getByRole('button', { name: 'Send everything' });
    const holdBox = await hold.boundingBox();
    const continueButton = amountPage.getByRole('button', { name: 'Continue' });
    const continueBox = await continueButton.boundingBox();
    if (
      headBox === null ||
      recipientBox === null ||
      amountBox === null ||
      alertBox === null ||
      holdBox === null ||
      continueBox === null
    ) {
      throw new Error('amount error geometry is missing');
    }
    nearReceive(headBox.y, 24);
    nearReceive(headBox.height, 52);
    nearReceive(recipientBox.x, 380);
    nearReceive(recipientBox.y, 76);
    nearReceive(recipientBox.width, 520);
    nearReceive(recipientBox.height, 68);
    nearReceive(amountBox.y, 192);
    nearReceive(amountBox.height, 66);
    nearReceive(alertBox.x, 465);
    nearReceive(alertBox.y, 266);
    nearReceive(alertBox.width, 350);
    nearReceive(alertBox.height, 80);
    nearReceive(alertBox.y - (amountBox.y + amountBox.height), 8);
    expect(alertBox.y + alertBox.height).toBeLessThan(holdBox.y);
    expect(alertBox.y + alertBox.height).toBeLessThanOrEqual(720);
    nearReceive(holdBox.x, 530);
    nearReceive(holdBox.y, 431);
    nearReceive(holdBox.width, 220);
    nearReceive(holdBox.height, 44);
    nearReceive(continueBox.x, 380);
    nearReceive(continueBox.y, 531);
    nearReceive(continueBox.width, 520);
    nearReceive(continueBox.height, 52);
    expect(continueBox.y + continueBox.height).toBeLessThanOrEqual(720);
    await expect(continueButton).toBeEnabled();
    expect(page.viewportSize()).toEqual({ width: 1280, height: 720 });
    // The stage focused the amount again after the error. Blur it so this shot shows the resting control.
    await amount.blur();
    await expect(page).toHaveScreenshot('passkey-desk-send-error.png', { fullPage: false });
    expect(page.viewportSize()).toEqual({ width: 1280, height: 720 });

    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(async () => {
      const box = await hold.boundingBox();
      return box === null ? 1000 : Math.abs(box.y - 640);
    }).toBeLessThan(2);
    const phoneAlert = await alert.boundingBox();
    const phoneHold = await hold.boundingBox();
    const phoneContinue = await continueButton.boundingBox();
    if (phoneAlert === null || phoneHold === null || phoneContinue === null) {
      throw new Error('phone amount error geometry is missing');
    }
    nearReceive(phoneAlert.x, 20);
    nearReceive(phoneAlert.width, 350);
    nearReceive(phoneHold.x, 85);
    nearReceive(phoneHold.y, 640);
    nearReceive(phoneHold.width, 220);
    nearReceive(phoneHold.height, 44);
    nearReceive(phoneContinue.x, 20);
    nearReceive(phoneContinue.y, 768);
    nearReceive(phoneContinue.width, 350);
    nearReceive(phoneContinue.height, 52);
    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
    await expect(page).toHaveScreenshot('passkey-phone-insufficient-funds.png', { fullPage: false });
  });

  test('keeps a wrapped prepare error readable on a phone and in a short grid', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await registerUnlockedDesk(page, {
      prepareError: { statusCode: 422, code: 'PrepareFailed', message: WRAPPED_PREPARE_MESSAGE },
    });
    await openSend(page);
    const send = walletPage(page, SEND_PAGE);
    await send.getByRole('button', { name: 'Enter' }).click();
    const dialog = page.getByRole('dialog', { name: 'Enter recipient' });
    await dialog.getByLabel('Address or payment request').fill(SEND_DESTINATION);
    await dialog.getByRole('button', { name: 'Continue' }).click();
    const amountPage = page.getByRole('region', { name: 'Amount', exact: true });
    const amount = amountPage.getByLabel('Amount (sats)');
    await amount.fill('900000');
    const continueButton = amountPage.getByRole('button', { name: 'Continue' });
    await continueButton.click();
    const stage = amountPage.getByTestId('passkey-send-amount');
    const alert = stage.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toHaveText(WRAPPED_PREPARE_MESSAGE);
    await expect(stage.getByRole('alert')).toHaveCount(1);
    await expect(amount).toBeFocused();
    await expect(amount).toHaveValue('900000');
    await expect(amount).toHaveAttribute('aria-invalid', 'true');
    await expect(amount.locator('xpath=following-sibling::span')).toHaveText('sats');
    const alertId = await alert.getAttribute('id');
    expect(alertId).toBeTruthy();
    await expect(amount).toHaveAttribute('aria-describedby', alertId ?? '');
    const amountBox = await amount.boundingBox();
    const alertBox = await alert.boundingBox();
    const holdBox = await amountPage.getByRole('button', { name: 'Send everything' }).boundingBox();
    if (amountBox === null || alertBox === null || holdBox === null) throw new Error('amount error geometry is missing');
    expect(alertBox.y).toBeGreaterThanOrEqual(amountBox.y + amountBox.height - 1);
    expect(alertBox.y - (amountBox.y + amountBox.height)).toBeLessThan(24);
    expect(alertBox.y + alertBox.height).toBeLessThan(holdBox.y);
    await expectPrepareAlertReadable(stage, alert);
    await expect(continueButton).toBeEnabled();
    await continueButton.click();
    await expect(alert).toHaveText(WRAPPED_PREPARE_MESSAGE);
    await expect(stage.getByRole('alert')).toHaveCount(1);
    await expect(amount).toBeFocused();
    await expect(amount).toHaveValue('900000');
    await expect(page.getByTestId('passkey-send-review')).toHaveCount(0);
    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
    await stage.evaluate((node) => {
      node.scrollTop = 0;
    });
    // The stage focused the amount again after the error. Blur it so this shot shows the resting control.
    await amount.blur();
    await expect(page).toHaveScreenshot('passkey-phone-send-error.png');

    await page.setViewportSize({ width: 390, height: 200 });
    await expect.poll(() => stage.evaluate((node) => getComputedStyle(node).overflowY)).toBe('auto');
    await expect(alert).toHaveText(WRAPPED_PREPARE_MESSAGE);
    await expect(stage.getByRole('alert')).toHaveCount(1);
    await expectPrepareAlertReadable(stage, alert);
    await expect(continueButton).toBeEnabled();
    await continueButton.click();
    await expect(alert).toHaveText(WRAPPED_PREPARE_MESSAGE);
    await expect(stage.getByRole('alert')).toHaveCount(1);
    await expect(amount).toBeFocused();
    await expect(amount).toHaveValue('900000');
    await expect(page.getByTestId('passkey-send-review')).toHaveCount(0);
    await expect(amount).toHaveAttribute('aria-describedby', alertId ?? '');
    expect(page.viewportSize()).toEqual({ width: 390, height: 200 });
    await expectPrepareAlertReadable(stage, alert);
    await stage.evaluate((node) => {
      const target = node.querySelector('[role="alert"]');
      if (!(target instanceof HTMLElement)) throw new Error('alert missing');
      const host = node.getBoundingClientRect();
      const top = target.getBoundingClientRect().top;
      if (top < host.top) node.scrollTop -= host.top - top;
    });
    await amount.blur();
    await expect(page).toHaveScreenshot('passkey-phone-send-error-constrained.png');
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
    await repaintVisibleStage(page.getByTestId('passkey-flow'));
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
