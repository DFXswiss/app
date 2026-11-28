import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { DESK_CREDENTIAL_BYTES, deskBase64Url, installDeskAuthenticator } from './passkey-desk-authenticator';

// EVM index 0 derived from the fixed DESK_PRF_BYTES by the wallet package.
const DESK_DERIVED_EVM = '0xA6EC3c72017965c5fAeEdaF020895ef1aDD7Ad72';
// BIP-84 receive index 1 on testnet4 (the loc network) derived from the fixed DESK_PRF_BYTES by the wallet package.
const DESK_DERIVED_BITCOIN_RECEIVE = 'tb1q0cxey6x9nz35jky4v0rh77ta34z63j4hzl6tvt';
// The DFX login text for the loc environment, byte-for-byte as @dfx.swiss/wallet builds it
// (SIGN_MESSAGE_PREFIX.loc + LOGIN_TEMPLATES.general + address). The package itself does not load under Playwright.
const LOC_LOGIN_TEXT =
  '[loc]_By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_';

type HistoryWindow = {
  __dfxHandbookPasskeyBalance?: { chf: number; eur: number };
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
// fixed in-page authenticator and fulfil the passkey routes. They do not prove a real signature.

const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', enable: true },
  { id: 2, name: 'English', symbol: 'EN', enable: true },
  { id: 3, name: 'Français', symbol: 'FR', enable: true },
  { id: 4, name: 'Italiano', symbol: 'IT', enable: true },
];

const DIFFER_BITCOIN = {
  address: 'bc1qdeskdiffers',
  family: 'Bitcoin',
  path: "m/84'/0'/0'/0/0",
  status: 'Active',
  blockchains: [],
};

async function fulfillJson(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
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

const DESK_EVM = {
  address: '0x00000000000000000000000000000000000000aa',
  family: 'Evm',
  path: "m/44'/60'/0'/0/0",
  status: 'Active',
  blockchains: [],
};
const DESK_SPARK = {
  address: 'spark1desklogin',
  family: 'Spark',
  path: "m/8797555'/1'/0'",
  status: 'Active',
  blockchains: [],
};

function deskWallet(seedCheckAddress: string, addresses: Record<string, unknown>[] = []): Record<string, unknown> {
  return {
    id: 7,
    credentialId: deskBase64Url(DESK_CREDENTIAL_BYTES),
    status: 'Active',
    created: '2026-01-01T00:00:00.000Z',
    derivationVersion: 'V1',
    seedCheckAddress,
    backupEligible: false,
    backedUp: false,
    backupRequired: true,
    addresses,
  };
}

function deskAuth(seedCheckAddress: string, addresses: Record<string, unknown>[] = []): Record<string, unknown> {
  return { accessToken: 'visual-passkey-token', wallet: deskWallet(seedCheckAddress, addresses) };
}

function shortened(address: string): string {
  return `${address.slice(0, 10)}…${address.slice(-8)}`;
}

// Unsigned on purpose: the shot only needs jwt-decode to read `account`. The header is base64url of `{}`.
function unsignedAccountToken(account: number, address: string): string {
  const payload = Buffer.from(JSON.stringify({ account, address, exp: 4102444800 })).toString('base64url');
  return ['e30', payload, 'sig'].join('.');
}

function unsignedTokenWithoutAccount(address: string): string {
  const payload = Buffer.from(JSON.stringify({ address, exp: 4102444800 })).toString('base64url');
  return ['e30', payload, 'sig'].join('.');
}

async function installDeskRoutes(page: Page, seedCheckAddress: string): Promise<void> {
  function listedWallet(): Record<string, unknown> {
    return deskWallet('', [DESK_EVM, DESK_SPARK, DIFFER_BITCOIN]);
  }

  await page.route('**/v1/passkey/wallets**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (method === 'GET' && path === '/v1/passkey/wallets') return fulfillJson(route, [listedWallet()]);
    return fulfillJson(route, []);
  });

  await page.route('**/v1/auth/passkey/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (method === 'POST' && path.endsWith('/register/begin')) return fulfillJson(route, DESK_CHALLENGE);
    if (method === 'POST' && path.endsWith('/register/finish')) {
      return fulfillJson(route, deskAuth('', [DESK_EVM, DESK_SPARK]));
    }
    if (method === 'POST' && path.endsWith('/authenticate/begin')) return fulfillJson(route, DESK_CHALLENGE);
    if (method === 'POST' && path.endsWith('/authenticate/finish')) {
      return fulfillJson(route, deskAuth(seedCheckAddress));
    }
    if (method === 'GET' && path.endsWith('/credentialStatus')) {
      return fulfillJson(route, [{ credentialId: deskBase64Url(DESK_CREDENTIAL_BYTES), status: 'Active' }]);
    }
    if (method === 'POST' && path.endsWith('/revoke/begin')) return fulfillJson(route, DESK_CHALLENGE);
    if (method === 'POST' && path.endsWith('/revoke/finish')) {
      return fulfillJson(route, { ...listedWallet(), status: 'Lost' });
    }
    return fulfillJson(route, []);
  });

  // Diagnostics is passkey/diagnostics, so the wallets glob and the auth passkey glob miss it.
  await page.route('**/v1/passkey/diagnostics', async (route) => {
    if (route.request().method() === 'POST') return fulfillJson(route, {});
    return fulfillJson(route, []);
  });
}

// A 500 is not a 4xx, so the client retries begin and finish once. Both finish calls must stay 500.
// Login posts authenticate/begin before credentials.get. An empty body there is a generic error
// and never reaches the dismissed prompt that opens the account choice.
async function installRegisterErrorRoutes(page: Page): Promise<void> {
  await page.route('**/v1/auth/passkey/**', async (route) => {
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

async function openDesk(page: Page, mode: 'unlocked' | 'locked', dismissFirstGet = false): Promise<void> {
  await installDeskAuthenticator(page, mode !== 'locked', dismissFirstGet);
  await installLoginRoutes(page);
  await installDeskRoutes(page, '');
  await page.goto('/login?feature=Passkey&lang=en');
  await expect(page.getByText('Login to DFX Services', { exact: true })).toBeVisible();
  await page.locator('img[src$="login-passkey.jpg"]').click();
  await waitForPlatform(page);
}

async function expectDerivedReceiveRows(page: Page): Promise<void> {
  await expect(page.locator(`li [title="${DESK_DERIVED_EVM}"]`)).toHaveCount(1);
  await expect(page.locator(`li [title="${DESK_DERIVED_BITCOIN_RECEIVE}"]`)).toHaveCount(1);
  const spark = page.locator('li [title^="spark1"]');
  await expect(spark).toHaveCount(1);
  const sparkTitle = await spark.getAttribute('title');
  expect(sparkTitle).toMatch(/^spark1[023456789acdefghjklmnpqrstuvwxyz]{62}$/);
  expect(sparkTitle).not.toBe(DESK_SPARK.address);
  await expect(page.locator('li [title^="bc1q"]')).toHaveCount(0);
  await expect(page.locator(`li [title="${DESK_EVM.address}"]`)).toHaveCount(0);
}

async function registerUnlockedDesk(page: Page): Promise<void> {
  await openDesk(page, 'unlocked', true);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
}

async function openSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
}

async function openRevoke(page: Page): Promise<void> {
  await openSettings(page);
  await page.getByRole('button', { name: 'Block passkey' }).click();
}

async function deskControls(page: Page): Promise<Locator[]> {
  return ['Settings', 'Buy', 'Sell', 'Swap', 'Send', 'Receive', 'Pay'].map((name) =>
    page.getByRole('button', { name, exact: true }),
  );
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

async function registerThroughGuidance(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Do you already have an account?')).toBeVisible();
  await page.getByRole('button', { name: 'Open a new account' }).click();
  await page.getByLabel('Email address').fill('user@example.com');
  await page.getByRole('button', { name: 'Continue' }).click();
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
    await expect(page.getByText('Log in with your device')).toBeVisible();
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

  test('shows the receive address on the unlocked desk', async ({ page }) => {
    await registerUnlockedDesk(page);
    await page.getByRole('button', { name: 'Receive' }).click();
    await page.getByRole('button', { name: 'EVM', exact: true }).click();
    const address = page.getByTestId('passkey-receive-address');
    await expect(address).toHaveText(/^0x[0-9a-fA-F]{40}$/);
    await expect(address).toHaveText(DESK_DERIVED_EVM);
    await expect(address).not.toHaveText(DESK_EVM.address);
    await expect(page.getByRole('button', { name: 'Copy address' })).toBeVisible();
    const qr = page.locator('[data-testid=passkey-receive-qr]');
    await expect(qr).toBeVisible();
    await shoot(page, 'passkey-desk-receive.png', [
      ...(await deskControls(page)),
      page.getByRole('button', { name: 'Copy address' }),
      qr,
    ]);
  });

  test('shows the Bitcoin receive address on the unlocked desk', async ({ page }) => {
    await registerUnlockedDesk(page);
    await page.getByRole('button', { name: 'Receive' }).click();
    await page.getByRole('button', { name: 'Bitcoin', exact: true }).click();
    const address = page.getByTestId('passkey-receive-address');
    await expect(address).toHaveText(DESK_DERIVED_BITCOIN_RECEIVE);
    await expect(page.getByRole('button', { name: 'Copy address' })).toBeVisible();
    const qr = page.locator('[data-testid=passkey-receive-qr]');
    await expect(qr).toBeVisible();
    await shoot(page, 'passkey-desk-receive-bitcoin.png', [
      ...(await deskControls(page)),
      page.getByRole('button', { name: 'Copy address' }),
      qr,
    ]);
  });

  test('shows the Spark receive address on the unlocked desk', async ({ page }) => {
    await registerUnlockedDesk(page);
    await page.getByRole('button', { name: 'Receive' }).click();
    await page.getByRole('button', { name: 'Spark', exact: true }).click();
    const address = page.getByTestId('passkey-receive-address');
    await expect(address).toHaveText(/^spark1[023456789acdefghjklmnpqrstuvwxyz]{62}$/);
    await expect(page.getByRole('button', { name: 'Copy address' })).toBeVisible();
    const qr = page.locator('[data-testid=passkey-receive-qr]');
    await expect(qr).toBeVisible();
    await shoot(page, 'passkey-desk-receive-spark.png', [
      ...(await deskControls(page)),
      page.getByRole('button', { name: 'Copy address' }),
      qr,
    ]);
  });

  test('shows the send form without sending', async ({ page }) => {
    await registerUnlockedDesk(page);
    await page.getByRole('button', { name: 'Send' }).click();
    const destination = page.getByLabel('Destination');
    const amount = page.getByLabel('Amount');
    const paste = page.getByRole('button', { name: 'Paste' });
    const scan = page.getByRole('button', { name: 'Scan' });
    const sentence = page.getByText('Sending is not active yet.', { exact: true });
    await expect(destination).toBeVisible();
    await expect(amount).toBeVisible();
    await expect(paste).toBeVisible();
    await expect(scan).toBeVisible();
    await expect(sentence).toBeVisible();
    await shoot(page, 'passkey-desk-send.png', [
      ...(await deskControls(page)),
      destination,
      amount,
      paste,
      scan,
      sentence,
    ]);
  });

  test('shows the paste failure on the send form', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { readText: () => Promise.reject(new Error('denied')) },
      });
    });
    await registerUnlockedDesk(page);

    await page.getByRole('button', { name: 'Send' }).click();
    const dialog = page.getByRole('dialog', { name: 'Send' });
    const destination = dialog.getByLabel('Destination');
    const paste = dialog.getByRole('button', { name: 'Paste' });
    const scan = dialog.getByRole('button', { name: 'Scan' });
    await paste.click();
    const sentence = dialog.getByText('Paste is not available in this browser.', { exact: true });

    await expect(sentence).toBeVisible();
    await shoot(page, 'passkey-desk-send-paste.png', [
      ...(await deskControls(page)),
      destination,
      paste,
      scan,
      sentence,
    ]);
  });

  test('shows the scan failure on the send form', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          ...navigator.mediaDevices,
          getUserMedia: () => Promise.reject(new Error('denied')),
        },
      });
    });
    await registerUnlockedDesk(page);

    await page.getByRole('button', { name: 'Send' }).click();
    const dialog = page.getByRole('dialog', { name: 'Send' });
    const destination = dialog.getByLabel('Destination');
    const paste = dialog.getByRole('button', { name: 'Paste' });
    const scan = dialog.getByRole('button', { name: 'Scan' });
    await scan.click();
    const sentence = dialog.getByText('QR scanning is not available in this browser.', { exact: true });

    await expect(sentence).toBeVisible();
    await shoot(page, 'passkey-desk-send-scan.png', [
      ...(await deskControls(page)),
      destination,
      paste,
      scan,
      sentence,
    ]);
  });

  test('shows the scan camera on the send form', async ({ page }) => {
    await page.addInitScript(() => {
      class BarcodeDetectorStub {
        detect() {
          return Promise.resolve([]);
        }
      }

      Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: BarcodeDetectorStub });
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          ...navigator.mediaDevices,
          getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop() {} }] }),
        },
      });
    });
    await registerUnlockedDesk(page);

    await page.getByRole('button', { name: 'Send' }).click();
    const dialog = page.getByRole('dialog', { name: 'Send' });
    const destination = dialog.getByLabel('Destination');
    const paste = dialog.getByRole('button', { name: 'Paste' });
    const scan = dialog.getByRole('button', { name: 'Scan' });
    const sentence = dialog.getByText('Sending is not active yet.', { exact: true });
    await scan.click();
    const video = dialog.locator('[data-testid="passkey-send-scan"]');

    await expect(video).toBeVisible();
    await expect(destination).toHaveValue('');
    await expect(sentence).toBeVisible();
    await shoot(page, 'passkey-desk-send-camera.png', [
      ...(await deskControls(page)),
      destination,
      paste,
      scan,
      sentence,
      video,
    ]);
  });

  test('returns to the form when starting another ceremony', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSettings(page);
    await page.getByRole('button', { name: 'Use another passkey' }).click();
    await expect(page.getByText('Log in with your device')).toBeVisible();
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
    await expect(page.getByText('Log in with your device')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-revoked.png', { fullPage: true });
  });

  test('shows the unsuccessful revocation message when the wallet remains active', async ({ page }) => {
    await registerUnlockedDesk(page);
    await page.route('**/v1/auth/passkey/revoke/finish', (route) =>
      fulfillJson(route, { ...deskWallet('', [DESK_EVM, DESK_SPARK]), status: 'Active' }),
    );
    await openRevoke(page);
    await page.getByLabel('I understand that this cannot be undone.').check();
    await page.getByRole('button', { name: 'Block', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Block passkey' });
    const alert = dialog.getByRole('alert');
    await expect(alert).toHaveText('The passkey was not blocked. Please try again.');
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
    await expect(page.getByTestId('passkey-recovery-words')).toBeVisible();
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
    const heading = page.getByText('Log in with your device');
    const login = page.getByRole('button', { name: 'Log in' });
    await expect(sentence).toBeVisible();
    await expect(heading).toBeVisible();
    await expect(login).toBeVisible();
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-login-failed.png', { fullPage: true });
  });

  test('lists wallets on this account', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSettings(page);
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expect(page.getByText('Wallets on this account: 1.', { exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-desk-wallets.png', { fullPage: true });
  });

  test('checks server addresses', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSettings(page);
    await page.getByRole('button', { name: /Check addresses/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    // Check addresses reads the register-finish session wallet, not the GET list.
    await expect(dialog.getByText('0 / 2 addresses match', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    await expect(dialog.getByRole('listitem').filter({ hasText: shortened(DESK_EVM.address) })).toContainText(
      'Differs',
    );
    await expect(dialog.getByRole('listitem').filter({ hasText: shortened(DESK_SPARK.address) })).toContainText(
      'Differs',
    );
    await expect(page).toHaveScreenshot('passkey-desk-addresses.png', { fullPage: true });
  });

  test('shows credential status', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSettings(page);
    await page.getByRole('button', { name: 'Check passkey status' }).click();
    await expect(page.getByText(': Active')).toBeVisible();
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

  test('shows the email form for a new account', async ({ page }) => {
    await openDesk(page, 'unlocked', true);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Do you already have an account?')).toBeVisible();
    await page.getByRole('button', { name: 'Open a new account' }).click();
    await expect(page.getByText('Your email')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-login-email.png', { fullPage: true });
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
    await page.route('**/v1/auth/passkey/**', async (route) => {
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

  // Registered after openWallet so these beat the catch-all `**/v1/**`. LoginAutoSigner signs only
  // the loc login text of the requested address, so the sign-message fixture cannot be arbitrary text.
  async function installOptInRoutes(
    page: Page,
    options: {
      holdFirstAuth: boolean;
      evmAccount: number;
      bitcoinAccount: number;
      lastEvmAccount?: number;
      firstEvmWithoutAccount?: boolean;
    },
  ): Promise<{ releaseAuth: () => void; authHeld: () => boolean }> {
    let releaseAuth = (): void => undefined;
    const authGate = new Promise<void>((resolve) => {
      releaseAuth = resolve;
    });
    let heldFirst = false;
    let evmAuthCount = 0;
    await page.route('**/v1/auth', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== 'POST' || url.pathname !== '/v1/auth') return route.fallback();
      if (options.holdFirstAuth && !heldFirst) {
        heldFirst = true;
        await authGate;
      }
      const body = request.postDataJSON() as { address?: unknown };
      const address = typeof body.address === 'string' ? body.address : '';
      let account = options.bitcoinAccount;
      if (address.startsWith('0x')) {
        evmAuthCount += 1;
        account = options.evmAccount;
        if (evmAuthCount === 2 && options.lastEvmAccount !== undefined) account = options.lastEvmAccount;
      }
      const accessToken =
        options.firstEvmWithoutAccount && address.startsWith('0x') && evmAuthCount === 1
          ? unsignedTokenWithoutAccount(address)
          : unsignedAccountToken(account, address);
      await fulfillJson(route, { accessToken });
    });
    await page.route('**/v1/auth/signMessage**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== 'GET' || url.pathname !== '/v1/auth/signMessage') return route.fallback();
      const address = url.searchParams.get('address') ?? '';
      await fulfillJson(route, { message: LOC_LOGIN_TEXT + address });
    });
    // Registered after openWallet, so this beats the 401 catch-all on `**/v2/**`. A 401 here clears
    // the session the opt-in just signed, and Buy never stays on /buy.
    await page.route('**/v2/user**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== 'GET' || url.pathname !== '/v2/user') return route.fallback();
      await fulfillJson(route, {
        accountId: 1,
        mail: 'user@example.com',
        language: { id: 2, name: 'English', symbol: 'EN' },
        kyc: { hash: '' },
        addresses: [],
      });
    });
    return { releaseAuth: () => releaseAuth(), authHeld: () => heldFirst };
  }

  test('shows the wallet, expanded addresses and settings', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await expect(page).toHaveScreenshot('passkey-wallet-start.png');
    await page.getByRole('button', { name: 'Show wallet' }).first().click();
    await expect(page.getByText('Addresses', { exact: true })).toBeVisible();
    await expect(page.getByText('Not connected yet')).toHaveCount(0);
    await expectDerivedReceiveRows(page);
    await expect(page).toHaveScreenshot('passkey-wallet-expanded.png');
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-settings.png');
  });

  test('shows the expanded wallet when spark derivation fails', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyReceiveError = 'spark';
    });
    await openWallet(page);
    await page.getByRole('button', { name: 'Show wallet' }).first().click();
    await expect(page.locator(`li [title="${DESK_DERIVED_EVM}"]`)).toHaveCount(1);
    await expect(page.locator(`li [title="${DESK_DERIVED_BITCOIN_RECEIVE}"]`)).toHaveCount(1);
    await expect(page.locator('li [title^="spark1"]')).toHaveCount(0);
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

  test('shows the wallet with EUR selected', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    const eur = page.getByRole('button', { name: 'EUR', exact: true });
    await eur.click();
    await expect(eur).toHaveAttribute('aria-pressed', 'true');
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
    await expect(page.getByText('Not available yet')).toHaveCount(1);
    await expect(page.getByText('Not available yet')).toBeVisible();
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
    await expectDerivedReceiveRows(page);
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
    await expect(page.getByTestId('passkey-recovery-words')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-words.png');
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    await expect(page.getByRole('dialog', { name: 'Block passkey' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-revoke.png');
  });

  test('holds Buy while the wallet signs in', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    const optIn = await installOptInRoutes(page, { holdFirstAuth: true, evmAccount: 1, bitcoinAccount: 1 });
    await page.getByRole('button', { name: 'Buy', exact: true }).click();
    await expect.poll(() => optIn.authHeld()).toBe(true);
    for (const name of ['Buy', 'Sell', 'Swap', 'Send', 'Receive', 'Pay']) {
      await expect(page.getByRole('button', { name, exact: true })).toBeDisabled();
    }
    await expect(page).toHaveScreenshot('passkey-wallet-opt-in-waiting.png');
    const finished = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === 'POST' && url.pathname === '/v1/auth';
    });
    optIn.releaseAuth();
    await finished;
    await expect(page).toHaveURL(/\/buy/);
  });

  test('stays on the wallet when Bitcoin belongs to another account', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await installOptInRoutes(page, { holdFirstAuth: false, evmAccount: 1, bitcoinAccount: 2 });
    await page.getByRole('button', { name: 'Buy', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'This Bitcoin address belongs to another DFX account. Please contact support.',
    );
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page).toHaveURL(/\/login\?feature=Passkey/);
    await expect(page).toHaveScreenshot('passkey-wallet-opt-in-other-account.png');
  });

  test('stays on the wallet when the last Ethereum login returns another account', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await installOptInRoutes(page, { holdFirstAuth: false, evmAccount: 1, bitcoinAccount: 1, lastEvmAccount: 2 });
    await page.getByRole('button', { name: 'Buy', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'This Ethereum address belongs to another DFX account. Please contact support.',
    );
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page).toHaveURL(/\/login\?feature=Passkey/);
    await expect(page).toHaveScreenshot('passkey-wallet-opt-in-ethereum-other-account.png');
  });

  test('shows the generic error on the wallet when the first Ethereum login returns no account', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await installOptInRoutes(page, {
      holdFirstAuth: false,
      evmAccount: 1,
      bitcoinAccount: 1,
      firstEvmWithoutAccount: true,
    });
    await page.getByRole('button', { name: 'Buy', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('Something went wrong. Please try again.');
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page).toHaveURL(/\/login\?feature=Passkey/);
    await expect(page).toHaveScreenshot('passkey-wallet-opt-in-generic-error.png');
  });

  test('shows the language row in settings', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    const row = dialog.locator('label[for="passkey-language"]');
    await row.evaluate((element) => {
      element.scrollIntoView({ block: 'end', inline: 'nearest' });
      const scroller = element.closest('[role="dialog"]');
      if (!(scroller instanceof HTMLElement)) throw new Error('language row has no dialog');
      scroller.scrollTop += 48;
      const rowBox = element.getBoundingClientRect();
      const view = scroller.getBoundingClientRect();
      if (rowBox.top < view.top || rowBox.bottom > view.bottom - 16) {
        throw new Error(
          `language row is clipped: row ${rowBox.top}..${rowBox.bottom}, dialog ${view.top}..${view.bottom}`,
        );
      }
    });
    await expect(row).toBeInViewport();
    await expect(row).toContainText('Language');
    await expect(row).toContainText('Applies to the whole DFX app');
    await expect(page).toHaveScreenshot('passkey-wallet-settings-language.png');
  });

  test('shows the payment camera', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          ...navigator.mediaDevices,
          getUserMedia: () => Promise.resolve(new MediaStream()),
        },
      });
    });
    await openWallet(page);
    await page.getByRole('button', { name: 'Pay', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Scan QR code' });
    await expect(
      dialog.getByText('Point the camera at the payment QR code at the till.', { exact: true }),
    ).toBeVisible();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-wallet-pay-camera.png');
  });

  test('shows the denied payment camera', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          ...navigator.mediaDevices,
          getUserMedia: () => Promise.reject(new Error('denied')),
        },
      });
    });
    await openWallet(page);
    await page.getByRole('button', { name: 'Pay', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Scan QR code' });
    await expect(
      dialog.getByText('No camera access. Allow it in your browser settings or paste the payment link.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-pay-denied.png');
  });

  test('shows Coming soon after Paste in Pay', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          ...navigator.mediaDevices,
          getUserMedia: () => Promise.resolve(new MediaStream()),
        },
      });
    });
    await openWallet(page);
    await page.getByRole('button', { name: 'Pay', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Scan QR code' });
    await dialog.getByRole('button', { name: 'Paste payment link' }).click();
    await expect(page.getByRole('status')).toHaveText('Coming soon');
    await expect(page).toHaveScreenshot('passkey-wallet-pay-paste-soon.png');
  });
});
