import type { Locator, Page } from '@playwright/test';
import { expect, test } from './visual/fixtures';
import {
  TO_REVIEW,
  enterSendAddress,
  fulfillJson,
  installPasskeySpecHooks,
  openCameraFixture,
  openDesk,
  openSendAmount,
  openSendForm,
  openSettings,
} from './helpers/passkey-spec';
import { answerSparkChallenge, openSettingsGroup, walletNetworks, WALLET_NETWORK_IDS } from './helpers/passkey-wallet';
import { KEEP_UNLOCKED } from './helpers/wallet-texts';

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

// Playwright's clock replaces `performance`, so its navigation entries are empty and its time origin and `now` are fake.
// passkey-opening.ts reads exactly these to tell a reload of the open tab from a new opening (switch walletPasskeyOnOpen),
// so with the clock alone every reload would count as an opening. As in e2e-stack/specs/passkey-open.spec.ts
// (installClock), a script before the clock keeps each document's real navigation entries, time origin and `now`, and
// one after it answers them again; `Date` stays the clock's fixed time.
async function setFixedTimeKeepingReloads(page: Page, time: Date): Promise<void> {
  await page.addInitScript(() => {
    const entries = performance.getEntriesByType('navigation').map((entry) => entry.toJSON() as unknown);
    Object.defineProperty(window, '__e2eNavigation', { value: entries, configurable: true });
    const real = { origin: performance.timeOrigin, now: performance.now.bind(performance) };
    Object.defineProperty(window, '__e2eTimeline', { value: real, configurable: true });
  });
  await page.clock.setFixedTime(time);
  await page.addInitScript(() => {
    const kept = window as unknown as {
      __e2eNavigation?: unknown[];
      __e2eTimeline?: { origin: number; now: () => number };
    };
    const saved = kept.__e2eNavigation ?? [];
    const original = performance.getEntriesByType?.bind(performance);
    performance.getEntriesByType = ((type: string) =>
      type === 'navigation' ? saved : original ? original(type) : []) as Performance['getEntriesByType'];
    const real = kept.__e2eTimeline;
    if (real) {
      Object.defineProperty(performance, 'timeOrigin', { get: () => real.origin, configurable: true });
      performance.now = real.now;
    }
  });
}

// The passkey login of /wallet (the desk's routes), then the routes of the e-mail account.
// `lightning`: wallet-api names the spark family and its destination check as well (the Lightning cases below).
async function openEmail(page: Page, offered = true, lightning = false): Promise<EmailState> {
  await setFixedTimeKeepingReloads(page, new Date('2026-12-15T09:00:00Z'));
  await page.addInitScript(() => {
    (window as unknown as { __dfxHandbookPortfolioOff?: boolean }).__dfxHandbookPortfolioOff = true;
  });
  // wallet-api offers the e-mail account: its config names the feature as on.
  await openDesk(page, 'locked', false, {
    features: { emailPasswordLogin: offered, ...(lightning ? { destinationCheck: true } : {}) },
    ...(lightning ? { families: SPARK_FAMILIES } : {}),
  });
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

// A button of the e-mail login. The glass design shows it on a sheet over the choice or the login card, whose buttons of
// the same names stay behind it; the sheet comes last.
function sheetButton(page: Page, name: string): Locator {
  return page.getByRole('button', { name, exact: true }).last();
}

async function createAccount(page: Page, keepUnlocked = true): Promise<void> {
  await sheetButton(page, 'Create a new wallet').click();
  if (!keepUnlocked) await page.getByLabel(KEEP_UNLOCKED).uncheck();
  await page.getByLabel('E-mail address').fill(ADDRESS);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByLabel('Wallet name').fill('Savings');
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 60000 });
}

// The payment confirmation of an e-mail account (wallet-api#176): wallet-api's prepare and confirm/begin answer a
// payment of the wallet's own keys, which this spec has no funds for. So the desk's send callback of the handbook
// (`__dfxHandbookPasskeySend`) stands for the wallet package's BitcoinSend, and asks for the password where the package's
// gate (emailPasswordConfirmer) does: through the app's real request (`__dfxHandbookConfirmationPassword`, set outside
// production), so the real prompt shows over the real desk. `askAddress` is the prompt of a session a reload reopened
// after wallet-api answered 409 ConfirmationKeyMissing; `refused` the prompt after a wrong password (slot-auth-failed).
// Each answer the prompt gives is kept in `__dfxConfirmAnswers`.
type ConfirmMode = { askAddress?: boolean; refused?: boolean };

async function installConfirmSend(page: Page, options: ConfirmMode = {}): Promise<void> {
  await page.addInitScript((next: ConfirmMode) => {
    type Answer = { password: string; address?: string };
    const target = window as unknown as {
      __dfxConfirmAnswers?: Answer[];
      __dfxHandbookConfirmationPassword?: (options: { error?: unknown; askAddress?: boolean }) => Promise<Answer>;
      __dfxHandbookPasskeySend?: (
        input: { destination: string; amount: string },
        confirm: (review: Record<string, unknown>) => Promise<boolean>,
      ) => Promise<{ txid: string }>;
    };
    target.__dfxConfirmAnswers = [];
    target.__dfxHandbookPasskeySend = async (input, confirm) => {
      const accepted = await confirm({
        destination: input.destination,
        amount: Number(input.amount),
        fee: 213,
        feeRate: 3,
        change: 0,
      });
      if (!accepted) throw new Error('Payment cancelled');
      const ask = target.__dfxHandbookConfirmationPassword;
      if (!ask) throw new Error('The confirmation request is not on window');
      const error = next.refused ? { code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' } : undefined;
      target.__dfxConfirmAnswers?.push(await ask({ askAddress: next.askAddress === true, error }));
      return { txid: 'a'.repeat(64) };
    };
  }, options);
}

// What the prompt answered, in order.
function confirmAnswers(page: Page): Promise<unknown> {
  return page.evaluate(() => (window as unknown as { __dfxConfirmAnswers?: unknown[] }).__dfxConfirmAnswers);
}

// From the desk to the prompt: Send, an address, 0.00015 BTC, Confirm and send.
async function sendToPrompt(page: Page): Promise<void> {
  const amount = await openSendAmount(page);
  await amount.getByLabel('Amount (BTC)').fill('0.00015');
  await amount.getByRole('button', { name: TO_REVIEW }).click();
  await page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' }).click();
  await expect(page.getByRole('dialog', { name: 'Confirm the payment' })).toBeVisible();
}

// Whether the reload entry of the open session is stored as a reload opens it (passkey-reload.ts, Invariant C): the
// entry in the wallet's IndexedDB store ('dfx-wallet', object store 'kv', key ['passkey-open-session', 'current']) with
// the end that the reload marker in localStorage names. The sign-in sets the marker at once, but writes the entry in a
// queued task after the settings show (keepOpenPasskey: it loads the device store, removes the display copy, then
// writes); a reload before that write finds no entry and shows the start screen instead of the password step. Only
// read here: opening the store creates nothing, so a missing store counts as no entry.
function reloadEntryStored(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const marker = window.localStorage.getItem('dfx.wallet.reload.v1');
        if (marker === null) return resolve(false);
        const open = indexedDB.open('dfx-wallet');
        open.onupgradeneeded = () => open.transaction?.abort();
        open.onerror = () => resolve(false);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('kv')) {
            db.close();
            return resolve(false);
          }
          const read = db.transaction('kv', 'readonly').objectStore('kv').get(['passkey-open-session', 'current']);
          read.onsuccess = () => {
            const entry = read.result as { expiresAt?: unknown } | undefined;
            db.close();
            resolve(entry !== undefined && String(entry.expiresAt) === marker);
          };
          read.onerror = () => {
            db.close();
            resolve(false);
          };
        };
      }),
  );
}

// A reload of the tab that holds the open e-mail account, once its reload entry is stored (reloadEntryStored): the
// reload a person makes after the wallet was kept, not one that overtakes the keep.
async function reloadKeptTab(page: Page): Promise<void> {
  await expect.poll(() => reloadEntryStored(page)).toBe(true);
  await page.reload();
}

// A reload of the open tab of an e-mail account without the device unlock, opened again with the password: the tab knows
// no address. Only a reload of the same tab keeps the wallet (walletPasskeyOnOpen): a navigation to /wallet is a new
// opening, which drops the kept entry. The reload keeps the page's address with `feature=Passkey`, which the wallet's own
// links carry on (openReceive expects `/wallet/receive?feature=Passkey`).
async function reloadAndUnlock(page: Page): Promise<void> {
  await reloadKeptTab(page);
  await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible({ timeout: 30000 });
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 60000 });
}

async function logIn(page: Page, password = PASSWORD): Promise<void> {
  await page.getByLabel('E-mail address').fill(ADDRESS);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await sheetButton(page, 'Log in').click();
}

// Lightning of an e-mail account (the spark family on): the Spark session is the handbook's (window.__dfxHandbookSpark,
// passkey-spark.tsx), an object of the shape the package's hook takes; no device session runs. Its send prepares a
// payment whose confirmation wallet-api asks for (`passkeyRequired`), and stays at the confirmation after the click.
// With `restart`, wallet-api first closes the send for want of a confirmation (`transaction-confirmation-restart`), and
// the payment starts again once. An e-mail account confirms with its wallet password and never reads of a passkey.
// Every network offered (wallet-api's `networks`, DFXswiss/app#2322), as before the wallet followed that table.
const SPARK_FAMILIES = {
  families: { bitcoin: true, evm: false, spark: true },
  sparkNetwork: 'regtest',
  networks: walletNetworks(...WALLET_NETWORK_IDS),
};
// A regtest invoice of 21000 sats that the device decodes itself (the same as in passkey-wallet-states.spec.ts).
const LN_INVOICE =
  'lnbcrt210u1pvjluezpp5378clru0378clru0378clru0378clru0378clru0378clru0378sdq2gdhkven9v5xqrqpuqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq4r3u7v';

async function installEmailSpark(page: Page, restart: boolean): Promise<void> {
  await page.addInitScript((closeFirst: boolean) => {
    let attempts = 0;
    const session = {
      sessionState: { status: 'running', attempt: 0 },
      on: () => () => undefined,
      state: () =>
        Promise.resolve({
          session: null,
          wallet: { status: 'idle', errorCode: null, balanceSats: 21000, syncedAt: '2026-12-15T08:59:00.000Z' },
        }),
      payments: () => Promise.resolve({ payments: [] }),
      sends: () => Promise.resolve({ sends: [] }),
      send: async (
        request: { destination?: string },
        confirm: (prepared: unknown, approval: { passkeyRequired: boolean; approve: () => void }) => Promise<unknown>,
        options: { onProgress: (progress: unknown) => void },
      ) => {
        attempts += 1;
        const clientRequestId = `3f2b0c9e-6d55-4c57-9a55-0d1f6f1f2a0${attempts}`;
        const sendId = `8a1e4c0d-5b7f-4f43-b1de-6c2a9d7e0b2${attempts}`;
        options.onProgress({ stage: 'preparing', clientRequestId, sendId });
        if (closeFirst && attempts === 1) {
          throw Object.assign(new Error('confirmation required'), { code: 'transaction-confirmation-restart' });
        }
        await confirm(
          {
            id: sendId,
            clientRequestId,
            destination: { kind: 'bolt11', invoice: request.destination },
            amountSat: 21000,
            feeSat: 12,
            totalSat: 21012,
            swapSats: null,
            amountFiat: null,
            rate: null,
            invoiceExpiresAt: '2026-12-15T10:00:00.000Z',
            expiresAt: '2026-12-15T09:05:00.000Z',
            renewals: 0,
            lnurl: null,
          },
          { passkeyRequired: true, approve: () => undefined },
        );
        options.onProgress({ stage: 'verifying', clientRequestId, sendId });
        return new Promise(() => undefined);
      },
    };
    (window as unknown as { __dfxHandbookSpark?: unknown }).__dfxHandbookSpark = session;
  }, restart);
}

// The e-mail account with Lightning, the invoice entered on Send, and its Lightning view up to the confirm step.
async function openLightningConfirm(page: Page, restart: boolean): Promise<void> {
  await installEmailSpark(page, restart);
  await openEmail(page, true, true);
  await answerSparkChallenge(page, ACCOUNT);
  await page.route('**/v1/wallet/destination', (route) =>
    fulfillJson(route, {
      kind: 'bolt11',
      family: 'spark',
      normalized: LN_INVOICE,
      amountSats: 21000,
      amountSource: 'invoice',
      expiresAt: '2026-12-15T10:00:00.000Z',
    }),
  );
  await createAccount(page);
  await enterSendAddress(await openSendForm(page), LN_INVOICE);
  await expect(page.getByTestId('passkey-spark-send-confirm')).toBeVisible({ timeout: 60000 });
}

test.describe('Wallet with e-mail and password', () => {
  test('offers nothing of it while wallet-api has the feature off, and asks none of its routes', async ({ page }) => {
    const emailRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/v1/wallet/email/')) emailRequests.push(request.url());
    });
    await openEmail(page, false);
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Use e-mail and password' })).toHaveCount(0);
    expect(emailRequests).toEqual([]);
  });

  test('offers the e-mail account on the start screen and in the welcome step', async ({ page }) => {
    // 10:00 in the browser's time zone (Europe/Zurich, UTC+1 in December): the default wallet name of the welcome step.
    await page.clock.setFixedTime(new Date('2026-12-15T09:00:00Z'));
    await openDesk(page, 'unlocked', false, { features: { emailPasswordLogin: true } });
    // The choice the prompt of /wallet ends on is the start screen, with the e-mail account as its third way.
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Use e-mail and password' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create a new wallet' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-email-start.png', { fullPage: true });
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Use e-mail and password instead' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-email-welcome.png', { fullPage: true });
    await page.getByRole('button', { name: 'Use e-mail and password instead' }).click();
    await expect(page.getByRole('heading', { name: 'Create a wallet with e-mail and password' })).toBeVisible();
  });

  test('confirms a payment with the wallet password', async ({ page }) => {
    await openCameraFixture(page);
    await installConfirmSend(page);
    await openEmail(page);
    await createAccount(page);
    await sendToPrompt(page);
    const prompt = page.getByRole('dialog', { name: 'Confirm the payment' });
    await expect(prompt.getByText('Enter the password of your wallet to confirm this payment.')).toBeVisible();
    await expect(prompt.getByLabel('E-mail address')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-email-confirm-password.png', { fullPage: true });
    await prompt.getByRole('button', { name: 'Confirm' }).click();
    await expect(prompt.getByText('Please enter the password.')).toBeVisible();
    await prompt.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await prompt.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByTestId('passkey-send-done').getByRole('status')).toHaveText('Payment sent');
    expect(await confirmAnswers(page)).toEqual([{ password: PASSWORD }]);
  });

  test('shows the refusal of a wrong password on the prompt', async ({ page }) => {
    await openCameraFixture(page);
    await installConfirmSend(page, { refused: true });
    await openEmail(page);
    await createAccount(page);
    await sendToPrompt(page);
    const prompt = page.getByRole('dialog', { name: 'Confirm the payment' });
    await expect(prompt.getByRole('alert')).toHaveText('This password is not correct.');
    await expect(page).toHaveScreenshot('passkey-email-confirm-password-refused.png', { fullPage: true });
  });

  test('asks for the address as well when a reopened account signs in again for a payment', async ({ page }) => {
    await openCameraFixture(page);
    await installConfirmSend(page, { askAddress: true });
    await openEmail(page);
    await createAccount(page, false);
    await reloadAndUnlock(page);
    await sendToPrompt(page);
    const prompt = page.getByRole('dialog', { name: 'Confirm the payment' });
    await expect(
      prompt.getByText('Your wallet signs in again to confirm payments. Enter its e-mail address as well.'),
    ).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-email-confirm-password-address.png', { fullPage: true });
    await prompt.getByLabel('E-mail address').fill(ADDRESS);
    await prompt.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await prompt.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByTestId('passkey-send-done').getByRole('status')).toHaveText('Payment sent');
    expect(await confirmAnswers(page)).toEqual([{ password: PASSWORD, address: ADDRESS }]);
  });

  test('asks for the address in the password change of a reopened account', async ({ page }) => {
    const state = await openEmail(page);
    await createAccount(page, false);
    await reloadAndUnlock(page);
    await openSettings(page);
    await openSettingsGroup(page, 'Security');
    await page.getByRole('button', { name: 'Change password' }).click();
    const sheet = page.getByRole('dialog', { name: 'Change password' });
    await expect(sheet.getByLabel('E-mail address')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-email-password-change-address.png', { fullPage: true });
    await sheet.getByLabel('E-mail address').fill(ADDRESS);
    await sheet.getByLabel('Current password').fill(PASSWORD);
    await sheet.getByLabel('New password').fill('another horse battery');
    await sheet.getByLabel('Confirm password').fill('another horse battery');
    await sheet.getByRole('button', { name: 'Change password' }).click();
    await expect(sheet.getByText('The password was changed.')).toBeVisible({ timeout: 60000 });
    expect(state.passwordChanges).toBe(1);
  });

  test('shows the login step beside the passkey login and refuses what is not an address', async ({ page }) => {
    await openEmail(page);
    await expect(page.getByLabel('E-mail address')).toBeFocused();
    await expect(page).toHaveScreenshot('passkey-email-login.png', { fullPage: true });
    await page.getByLabel('E-mail address').fill('person@example');
    await sheetButton(page, 'Log in').click();
    await expect(page.getByText('Please enter a valid e-mail address.')).toBeVisible();
    await expect(page.getByText('Please enter the password.')).toBeVisible();
    for (const field of ['E-mail address', 'Password']) {
      await expect(page.getByLabel(field, { exact: true })).toHaveCSS('border', '2px solid rgb(174, 68, 95)');
    }
    await expect(page).toHaveScreenshot('passkey-email-login-invalid.png', { fullPage: true });
    // Closing the sheet is the way back to the passkey; the choice stood behind it.
    const sheet = page.getByRole('dialog', { name: 'Log in with e-mail and password' });
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible();
  });

  test('creates a wallet, signs out, and opens it again with the e-mail address and the password', async ({ page }) => {
    const state = await openEmail(page);
    await sheetButton(page, 'Create a new wallet').click();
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
    const account = page.getByTestId('passkey-settings-account');
    await expect(account.getByText('Your account', { exact: true })).toBeVisible();
    await expect(account.locator('.passkey-settings-badge')).toHaveText('E-mail and password: Unlocked');
    await expect(page.getByRole('button', { name: 'Use another passkey' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Check passkey status' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Danger zone' })).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-email-settings.png', { fullPage: true });
    await page.getByRole('button', { name: 'Sign out' }).click();
    // The lock shows the e-mail step again, with the address this tab knows.
    await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible();
    await expect(page.getByLabel('E-mail address')).toHaveValue(ADDRESS);
    await expect(page.getByLabel('Password', { exact: true })).toBeFocused();
    // The picture comparison takes the light gray of the sheet for white, so the white card of the notice is checked here.
    await expect(page.getByRole('dialog').getByTestId('passkey-login-notice')).toHaveCSS(
      'background-color',
      'rgb(255, 255, 255)',
    );
    await expect(page).toHaveScreenshot('passkey-email-signed-out.png', { fullPage: true });
    const desktop = page.viewportSize() ?? { width: 1280, height: 720 };
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page).toHaveScreenshot('passkey-email-signed-out-390.png', { fullPage: true });
    await page.setViewportSize(desktop);
    await page.getByLabel('Password', { exact: true }).fill('not the password 0');
    await sheetButton(page, 'Log in').click();
    await expect(page.getByRole('alert')).toHaveText('The e-mail address or the password is not correct.', {
      timeout: 60000,
    });
    await expect(page).toHaveScreenshot('passkey-email-login-failed.png', { fullPage: true });
    await logIn(page);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 60000 });
  });

  // A reload of the open tab keeps the e-mail account as it keeps a password wallet (walletReload, on in test.json):
  // without "Keep the wallet unlocked on this device" it asks for the password, in sentences that name no passkey.
  test('asks for the password of a reopened e-mail account after a reload', async ({ page }) => {
    await openEmail(page);
    await createAccount(page, false);
    await reloadKeptTab(page);
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('Enter the password of your e-mail wallet.')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-email-reload-unlock.png', { fullPage: true });
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 60000 });
  });

  // A new opening of the app (walletPasskeyOnOpen, on in test.json) drops the kept entry, also of an account kept
  // unlocked on this device: like every opening it asks for a passkey once, the choice after it offers the e-mail account,
  // and its login with the address and the password opens the wallet again, without a further passkey ceremony.
  test('opens an e-mail account again through its e-mail login after a new opening', async ({ page }) => {
    const passkeyRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/authenticate/begin')) passkeyRequests.push(request.url());
    });
    await openEmail(page);
    await createAccount(page);
    passkeyRequests.length = 0;
    await page.goto('/wallet?feature=Passkey&lang=en');
    await expect(page.getByRole('button', { name: 'Use e-mail and password' })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Use e-mail and password' }).click();
    await expect(page.getByRole('heading', { name: 'Log in with e-mail and password' })).toBeVisible();
    await logIn(page);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 60000 });
    expect(passkeyRequests).toHaveLength(1);
  });

  test('changes the password of an e-mail account with the current password', async ({ page }) => {
    const state = await openEmail(page);
    await createAccount(page);
    await openSettings(page);
    await openSettingsGroup(page, 'Security');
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
    await sheetButton(page, 'Create a new wallet').click();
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
    await sheetButton(page, 'Create a new wallet').click();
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

  // A Lightning payment of an e-mail account: the confirm step says that the wallet password confirms it, the view
  // behind the password prompt says the same, and a confirmation wallet-api asks for again reads the neutral sentence.
  // No text names a passkey.
  test('confirms a Lightning payment with the wallet password, never with a passkey', async ({ page }) => {
    await openLightningConfirm(page, false);
    await expect(page.getByTestId('passkey-spark-send-passkey-asked')).toHaveText(
      'Enter the password of your wallet to confirm this payment.',
    );
    await expect(page.getByText(/passkey/i)).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-email-lightning-confirm.png', { fullPage: true });
    await page.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-verifying')).toHaveText(
      'Enter the password of your wallet to confirm this payment.',
    );
    await expect(page.getByText(/passkey/i)).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-email-lightning-verifying.png', { fullPage: true });
  });

  // The view behind the password prompt after about ten seconds: it takes longer, never that nothing was sent.
  test('says after about ten seconds behind the password prompt that it takes longer', async ({ page }) => {
    await page.clock.install();
    await openLightningConfirm(page, false);
    await page.getByRole('button', { name: 'Confirm and send', exact: true }).click();
    await expect(page.getByTestId('passkey-spark-send-verifying')).toContainText(
      'Enter the password of your wallet to confirm this payment.',
    );
    await page.clock.runFor(10_000);
    await expect(page.getByTestId('passkey-spark-progress-long')).toHaveText('This is taking longer than usual.');
    await expect(page.getByText(/passkey/i)).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-email-lightning-verifying-long.png', { fullPage: true });
  });

  test('asks the confirmation of a Lightning payment again in the words of an e-mail account', async ({ page }) => {
    await openLightningConfirm(page, true);
    await expect(page.getByTestId('passkey-spark-send-passkey-restart')).toHaveText(
      'Please confirm this payment. Nothing was sent.',
    );
    await expect(page.getByText(/passkey/i)).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-email-lightning-restart.png', { fullPage: true });
  });
});
