import type { Page } from '@playwright/test';
import { expect, test } from './visual/fixtures';
import { fulfillJson, installPasskeySpecHooks, openDesk, openSettings } from './helpers/passkey-spec';

// The wallet of an e-mail address and a password, without a passkey (wallet-api feature emailPasswordLogin, which the
// app reads from `features` of GET /v1/wallet/config; DFXswiss/app#2065 on DFXswiss/wallet-api#183 and
// DFXswiss/packages#356). The steps run the real wallet package in the
// browser (Argon2id, the login proof, the password wallet's envelope); the routes below stand for wallet-api's e-mail
// routes: they store what the device sends and answer with it, as wallet-api does, and they answer every refusal the
// routes know (401 EmailLoginFailed, 429 EmailLoginRateLimited with its retry time, 409 EmailTaken, 403
// WalletFeatureDisabled). Every other wallet route is the desk's (helpers/passkey-spec.ts).

// Every step runs Argon2id in the page (64 MiB, 3 passes, one or several times): longer than the default test time.
test.describe.configure({ mode: 'parallel', timeout: 240_000 });

// The Argon2id parameters of the login proof wallet-api answers for an address without an account (its floor: 64 MiB,
// 3 passes, a 16-byte salt).
const FAKE_KDF = {
  name: 'argon2id',
  version: 19,
  memoryKiB: 65536,
  iterations: 3,
  parallelism: 1,
  salt: 'AAECAwQFBgcICQoLDA0ODw',
};

installPasskeySpecHooks();

const ADDRESS = 'person@example.com';
const PASSWORD = 'correct horse battery';
const ACCOUNT = '00000000-0000-4000-8000-00000000e4a1';
// A wallet-api session token with an `exp` far ahead, so the reload entry of walletReload is written as for every
// other session.
const TOKEN = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ exp: 4102444800 })).toString('base64url')}.signature`;

type Refusal = { status: number; code: string; retryAfter?: number };

interface EmailState {
  kdf?: unknown;
  loginProof?: unknown;
  seed: Record<string, unknown> | null;
  loginRefusal?: Refusal;
  registerRefusal?: Refusal;
  holdRegister: boolean;
  passwordChanges: number;
}

function refuse(route: Parameters<typeof fulfillJson>[0], refusal: Refusal): Promise<void> {
  return fulfillJson(
    route,
    { statusCode: refusal.status, code: refusal.code, message: refusal.code, retryAfter: refusal.retryAfter },
    refusal.status,
  );
}

// The passkey login of /wallet (the desk's routes), then the routes of the e-mail account.
async function openEmail(page: Page, offered = true): Promise<EmailState> {
  await page.clock.setFixedTime(new Date('2026-12-15T09:00:00Z'));
  await page.addInitScript(() => {
    (window as unknown as { __dfxHandbookPortfolioOff?: boolean }).__dfxHandbookPortfolioOff = true;
  });
  // wallet-api offers the e-mail account: its config names the feature as on.
  await openDesk(page, 'locked', false, { features: { emailPasswordLogin: offered } });
  const state: EmailState = { seed: null, holdRegister: false, passwordChanges: 0 };
  await page.route('**/v1/wallet/email/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
    if (path.endsWith('/email/prelogin')) {
      // An unknown address gets valid parameters as well (wallet-api answers deterministic fake ones for it).
      return fulfillJson(route, { kdf: state.kdf ?? FAKE_KDF });
    }
    if (path.endsWith('/email/register')) {
      if (state.registerRefusal) return refuse(route, state.registerRefusal);
      if (state.holdRegister) return; // the busy state: the answer never comes in this test
      state.kdf = body.kdf;
      state.loginProof = body.loginProof;
      return fulfillJson(route, { token: TOKEN, accountId: ACCOUNT });
    }
    if (path.endsWith('/email/login')) {
      if (state.loginRefusal) return refuse(route, state.loginRefusal);
      if (state.loginProof === undefined || body.loginProof !== state.loginProof) {
        return refuse(route, { status: 401, code: 'EmailLoginFailed' });
      }
      return fulfillJson(route, { token: TOKEN, accountId: ACCOUNT });
    }
    if (path.endsWith('/email/password')) {
      if (body.loginProof !== state.loginProof) return refuse(route, { status: 401, code: 'EmailLoginFailed' });
      state.kdf = body.kdf;
      state.loginProof = body.newLoginProof;
      state.passwordChanges += 1;
      if (state.seed) state.seed = { ...state.seed, slots: body.slots };
      return fulfillJson(route, {});
    }
    return fulfillJson(route, { statusCode: 404, code: 'NotFound', message: 'Not mocked' }, 404);
  });
  await page.route('**/v1/wallet/seed', async (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as { slots: Record<string, unknown>[] };
      const createdAt = '2026-12-15T09:00:00.000Z';
      state.seed = {
        ...body,
        createdAt,
        updatedAt: createdAt,
        slots: body.slots.map((slot) => ({ ...slot, credentialId: null, createdAt })),
      };
      return fulfillJson(route, state.seed, 201);
    }
    return fulfillJson(route, { seedProtection: 'password', walletSeed: state.seed });
  });
  // An e-mail account has no passkey: wallet-api lists none.
  await page.route('**/v1/wallet/credentials', (route) => fulfillJson(route, []));
  // A password change re-wraps every secret with a password slot: this account has no import, and wallet management is
  // off, as in the password wallet's cases of passkey-login.spec.ts.
  await page.route('**/v1/wallet/imported-seeds', (route) => fulfillJson(route, { items: [] }));
  await page.route('**/v1/wallet/wallets', (route) =>
    fulfillJson(route, { statusCode: 403, code: 'WalletFeatureDisabled', message: 'off' }, 403),
  );
  if (!offered) return state;
  await page.getByRole('button', { name: 'Use e-mail and password' }).click();
  await expect(page.getByRole('heading', { name: 'Log in with e-mail and password' })).toBeVisible();
  return state;
}

async function createAccount(page: Page, keepUnlocked = true): Promise<void> {
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  if (!keepUnlocked) await page.getByLabel('Keep the wallet unlocked on this device for 7 days.').uncheck();
  await page.getByLabel('E-mail address').fill(ADDRESS);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByLabel('Wallet name').fill('Savings');
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 60000 });
}

async function logIn(page: Page, password = PASSWORD): Promise<void> {
  await page.getByLabel('E-mail address').fill(ADDRESS);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
}

test.describe('Wallet with e-mail and password', () => {
  test('offers nothing of it while wallet-api has the feature off, and asks none of its routes', async ({ page }) => {
    const emailRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/v1/wallet/email/')) emailRequests.push(request.url());
    });
    await openEmail(page, false);
    await expect(page.getByText('Log in with your passkey')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Use e-mail and password' })).toHaveCount(0);
    expect(emailRequests).toEqual([]);
  });

  test('shows the login step beside the passkey login and refuses what is not an address', async ({ page }) => {
    await openEmail(page);
    await expect(page.getByLabel('E-mail address')).toBeFocused();
    await expect(page).toHaveScreenshot('passkey-email-login.png', { fullPage: true });
    await page.getByLabel('E-mail address').fill('person@example');
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(page.getByText('Please enter a valid e-mail address.')).toBeVisible();
    await expect(page.getByText('Please enter the password.')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-email-login-invalid.png', { fullPage: true });
    await page.getByRole('button', { name: 'Use a passkey instead' }).click();
    await expect(page.getByText('Log in with your passkey')).toBeVisible();
  });

  test('creates a wallet, signs out, and opens it again with the e-mail address and the password', async ({ page }) => {
    const state = await openEmail(page);
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await expect(page.getByRole('heading', { name: 'Create a wallet with e-mail and password' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-email-create.png', { fullPage: true });
    await page.getByLabel('Password', { exact: true }).fill('short');
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(page).toHaveScreenshot('passkey-email-create-invalid.png', { fullPage: true });
    await page.getByRole('button', { name: 'I already have a wallet with this e-mail address' }).click();
    await createAccount(page);
    expect(state.seed).not.toBeNull();
    // The settings of an e-mail account: Change password and Sign out, no passkey entry.
    await openSettings(page);
    await expect(page.getByText('E-mail and password', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Use another passkey' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Check passkey status' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Danger zone' })).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-email-settings.png', { fullPage: true });
    await page.getByRole('button', { name: 'Sign out' }).click();
    // The lock shows the e-mail step again, with the address this tab knows.
    await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible();
    await expect(page.getByLabel('E-mail address')).toHaveValue(ADDRESS);
    await expect(page.getByLabel('Password', { exact: true })).toBeFocused();
    await expect(page).toHaveScreenshot('passkey-email-signed-out.png', { fullPage: true });
    await page.getByLabel('Password', { exact: true }).fill('not the password 0');
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('The e-mail address or the password is not correct.', {
      timeout: 60000,
    });
    await expect(page).toHaveScreenshot('passkey-email-login-failed.png', { fullPage: true });
    await logIn(page);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 60000 });
  });

  // A reload keeps the e-mail account as it keeps a password wallet (walletReload, on in test.json): without "Keep the
  // wallet unlocked on this device" it asks for the password, in sentences that name no passkey.
  test('asks for the password of a reopened e-mail account after a reload', async ({ page }) => {
    await openEmail(page);
    await createAccount(page, false);
    await page.goto('/wallet?lang=en');
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('Enter the password of your e-mail wallet.')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-email-reload-unlock.png', { fullPage: true });
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 60000 });
  });

  test('changes the password of an e-mail account with the current password', async ({ page }) => {
    const state = await openEmail(page);
    await createAccount(page);
    await openSettings(page);
    await page.getByRole('button', { name: 'Change password' }).click();
    const sheet = page.getByRole('dialog', { name: 'Change password' });
    await expect(sheet.getByText('Your current password confirms the change.')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-email-password-change.png', { fullPage: true });
    await sheet.getByLabel('Current password').fill(PASSWORD);
    await sheet.getByLabel('New password').fill('another horse battery');
    await sheet.getByLabel('Confirm password').fill('another horse battery');
    await sheet.getByRole('button', { name: 'Change password' }).click();
    await expect(sheet.getByText('The password was changed.')).toBeVisible({ timeout: 60000 });
    expect(state.passwordChanges).toBe(1);
  });

  test('says that an address has a wallet already', async ({ page }) => {
    const state = await openEmail(page);
    state.registerRefusal = { status: 409, code: 'EmailTaken' };
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page.getByLabel('E-mail address').fill(ADDRESS);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Confirm password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'There is already a wallet with this e-mail address. Log in instead.',
      { timeout: 60000 },
    );
    await expect(page).toHaveScreenshot('passkey-email-create-taken.png', { fullPage: true });
  });

  test('shows the busy line while the wallet is secured', async ({ page }) => {
    const state = await openEmail(page);
    state.holdRegister = true;
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page.getByLabel('E-mail address').fill(ADDRESS);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Confirm password').fill(PASSWORD);
    const sent = page.waitForRequest((request) => request.url().endsWith('/email/register'), { timeout: 60000 });
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await sent;
    await expect(page.getByRole('status')).toHaveText('Securing your wallet. This can take a few seconds…');
    await expect(page).toHaveScreenshot('passkey-email-create-busy.png', { fullPage: true });
  });

  for (const [name, refusal, text] of [
    [
      'rate-limited',
      { status: 429, code: 'EmailLoginRateLimited', retryAfter: 600 },
      'Too many attempts. Please try again in 10 minutes.',
    ],
    [
      'feature-off',
      { status: 403, code: 'WalletFeatureDisabled' },
      'Signing in with e-mail and password is not available right now. Please try again later.',
    ],
  ] as const) {
    test(`says why the sign-in was refused (${name})`, async ({ page }) => {
      const state = await openEmail(page);
      state.loginRefusal = refusal;
      await logIn(page);
      await expect(page.getByRole('alert')).toHaveText(text, { timeout: 60000 });
      await expect(page).toHaveScreenshot(`passkey-email-login-${name}.png`, { fullPage: true });
    });
  }
});
