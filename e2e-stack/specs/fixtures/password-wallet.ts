import * as fs from 'fs';
import * as path from 'path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { allowHostedNames, ensureLocalBuildPage, openWalletAt } from './hosted-wallet';
import { expectDesk, installPrfAuthenticator, type VirtualPasskeyDevice } from './passkey-wallet';
import { waitFor, walletAccountOfCredential, walletDb, type WalletApiEnv } from './wallet-api';

/**
 * The password wallet against the real wallet-api (switch `passwordWallet` of the app and of wallet-api; CONTRIBUTING.md,
 * "Password wallets are equal to PRF wallets"). The device is the Chromium virtual authenticator WITHOUT the PRF
 * extension (`installPrfAuthenticator(page, { prf: false })`), as many password managers are: the app then registers a
 * password account, and the personal password opens its seed on the device. The helpers drive the screens the way a
 * visitor does; they plant no session, no seed and no answer.
 *
 * The harness runs the password wallet on a hosted build of the app against its wallet-api behind front-api: with the
 * switch set `test` the DEV pair (http://localhost:3003), with the switch set `prd` the STG pair (http://localhost:3002)
 * (the switch set of the run: `E2E_SWITCH_SET`, scripts/up.sh, and fixtures/hosted-wallet.ts featurePair where the
 * harness has it).
 *
 * The cases follow every switch they depend on: the app switches as the switch set of the run holds them (the files are
 * in src/config/features/), the wallet-api features as that wallet-api's GET /v1/wallet/config names them. They run the
 * feature while it is on and prove it unreachable while it is off, never skip, and record each position on the case
 * (annotation `switch`, `<name>=on|off` and `wallet-api:<name>=on|off`, as fixtures/feature-switches.ts followSwitch does
 * where the harness has it). The helpers below read the set themselves so that these specs hold with and without that
 * harness mode; once it is on develop they give way to followSwitch and featurePair.
 */

/** The switch set of this run (E2E_SWITCH_SET, default `test`); any other value is an error, never a default. */
export function switchSetOfRun(): 'test' | 'prd' {
  const value = process.env.E2E_SWITCH_SET ?? '';
  if (value === '' || value === 'test') return 'test';
  if (value === 'prd') return 'prd';
  throw new Error(`E2E_SWITCH_SET must be test or prd (got '${value}')`);
}

/** The hosted build and wallet-api pair of the password wallet: DEV with the switch set `test`, STG with `prd`. */
export const PASSWORD_ENV = (switchSetOfRun() === 'prd' ? 'stg' : 'dev') as WalletApiEnv & ('stg' | 'dev');
/** A password the wallet package accepts (at least 10 characters). */
export const PASSWORD = 'correct horse battery';
export const NEW_PASSWORD = 'staple battery horse 2';

export const SET_HEADING = 'Set your wallet password';
export const UNLOCK_HEADING = 'Unlock your wallet';
export const WRONG_PASSWORD = 'This password is not correct.';
export const RATE_LIMITED = 'Too many attempts. Please wait a while and try again.';
export const TOO_SHORT = 'The password needs at least 10 characters.';
export const MISMATCH = 'The passwords do not match.';
export const EMPTY = 'Please enter the password.';
export const KEEP_UNLOCKED = /^Keep the wallet unlocked on this device for 7 days/;

/**
 * The further features a password account must get exactly as their switches say (wallet management, imported seeds,
 * hardware wallets, DFX Ultra): the settings and the requests of the cases follow each of them in either position.
 */
export const EXCLUDED_FEATURES = ['walletManagement', 'walletSeedImport', 'hardwareWallets', 'ultra'] as const;

/** The switches of the set of this run: src/config/features/<set>.json of the checkout the builds use. */
function switchesOfRun(): Readonly<Record<string, unknown>> {
  const name = `${switchSetOfRun()}.json`;
  const candidates = [
    path.join('/work/app-source/features', name),
    path.join(__dirname, '../../../src/config/features', name),
    path.join(process.cwd(), 'src/config/features', name),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`No switch set ${name} (looked in ${candidates.join(', ')})`);
  return JSON.parse(fs.readFileSync(found, 'utf8')) as Record<string, unknown>;
}

/** Records a position on the running case (annotation `switch`), as the switch report of the harness reads it. */
function recordPosition(description: string): void {
  const annotations = test.info().annotations;
  if (!annotations.some((item) => item.type === 'switch' && item.description === description)) {
    annotations.push({ type: 'switch', description });
  }
}

/**
 * Whether the builds of this run have the app switch on, recorded on the running case (`<name>=on|off`). A switch the
 * set does not hold is an error, never a default.
 */
export function switchOn(name: string): boolean {
  const value = switchesOfRun()[name];
  if (typeof value !== 'boolean') throw new Error(`The switch set ${switchSetOfRun()} holds no switch ${name}`);
  recordPosition(`${name}=${value ? 'on' : 'off'}`);
  return value;
}

/** The wallet-api of the loc app itself, past front-api (compose.yml). */
export const LOC_WALLET_API_URL = process.env.E2E_WALLET_API_URL ?? 'http://wallet-api:3000';

/** The wallet-api of the password pair itself, past front-api (compose.yml). */
const PASSWORD_WALLET_API_URL =
  switchSetOfRun() === 'prd'
    ? (process.env.E2E_WALLET_API_STG_URL ?? 'http://wallet-api-stg:3000')
    : (process.env.E2E_WALLET_API_DEV_URL ?? 'http://wallet-api-dev:3000');

/**
 * The position of a wallet-api feature in the wallet-api of the password pair, read from its GET /v1/wallet/config (the
 * set it really runs with) and recorded on the running case (`wallet-api:<name>=on|off`).
 */
export async function walletApiFeatureOn(name: string, url = PASSWORD_WALLET_API_URL): Promise<boolean> {
  const response = await fetch(`${url}/v1/wallet/config`);
  const features = ((await response.json()) as { features?: Record<string, unknown> }).features;
  const value = features?.[name];
  if (response.status !== 200 || typeof value !== 'boolean') {
    throw new Error(`wallet-api at ${url} names no feature ${name} in GET /v1/wallet/config (HTTP ${response.status})`);
  }
  recordPosition(`wallet-api:${name}=${value ? 'on' : 'off'}`);
  return value;
}

/**
 * Asks wallet-api at `url` itself, past front-api and without a session, for a route and checks that it refuses it with
 * 403 `WalletFeatureDisabled`: wallet-api's feature guard runs before the session check, so the answer proves that the
 * feature of the route is off there.
 */
export async function expectWalletApiRefuses(
  method: 'GET' | 'POST',
  route: string,
  url = PASSWORD_WALLET_API_URL,
): Promise<void> {
  const response = await fetch(`${url}${route}`, {
    method,
    headers: method === 'POST' ? { 'content-type': 'application/json' } : undefined,
    body: method === 'POST' ? '{}' : undefined,
  });
  const body = (await response.json().catch(() => ({}))) as { code?: unknown };
  expect({ status: response.status, code: body.code }, `${method} ${route} of wallet-api at ${url}`).toEqual({
    status: 403,
    code: 'WalletFeatureDisabled',
  });
}

/**
 * The registration of a passkey without PRF while the password wallet is off on one side of `url`'s pair (the app switch
 * passwordWallet, or wallet-api's feature of the same name): the passkey holds no wallet. The registration ends with the
 * sentence of such a passkey, shows no password step and asks for no seed; wallet-api keeps no account for any passkey
 * the device holds (its database of `env`); where wallet-api's feature is off, wallet-api refuses the seed route itself.
 * The page must show the login of the build.
 */
export async function expectNoPasswordWallet(
  page: Page,
  device: VirtualPasskeyDevice,
  walletName: string,
  walletApiOn: boolean,
  env: WalletApiEnv = PASSWORD_ENV,
  url = PASSWORD_WALLET_API_URL,
): Promise<void> {
  const requests = recordWalletRequests(page);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Do you already have a DFX wallet?')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await page.getByLabel('Wallet name').fill(walletName);
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expect(page.getByText('This passkey cannot hold a wallet on this device.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: SET_HEADING })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  expect(requests.filter((request) => request.includes('/v1/wallet/seed'))).toEqual([]);
  // No account kept: wallet-api stored no passkey of this device.
  for (const { credentialId } of await device.passkeys()) {
    expect(await walletAccountOfCredential(credentialId, env), `wallet-api (${env}) account of ${credentialId}`).toBe(
      undefined,
    );
  }
  if (!walletApiOn) await expectWalletApiRefuses('GET', '/v1/wallet/seed', url);
}

/**
 * The password wallet on both sides of the pair, followed: the app switch passwordWallet and wallet-api's feature of the
 * same name. While both are on it returns true and the case goes on with a password account; while one is off it proves
 * on `page` that a passkey without PRF holds no wallet (expectNoPasswordWallet) and returns false, and the case ends
 * there. Call it first in a case, on a fresh page.
 */
export async function passwordWalletOn(page: Page, walletName = 'E2E password switched off'): Promise<boolean> {
  const app = switchOn('passwordWallet');
  const walletApi = await walletApiFeatureOn('passwordWallet');
  if (app && walletApi) return true;
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: false });
  await openWalletAt(page, await ensureLocalBuildPage(PASSWORD_ENV));
  await expectNoPasswordWallet(page, device, walletName, walletApi);
  return false;
}

/**
 * A password wallet device on the build of the password pair: the virtual authenticator without PRF and the page of
 * that build. The case has followed the password wallet before (passwordWalletOn).
 */
export async function openPasswordDevice(
  page: Page,
  path = '/wallet',
): Promise<{ device: VirtualPasskeyDevice; origin: string }> {
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: false });
  const origin = await ensureLocalBuildPage(PASSWORD_ENV);
  if (path === '/wallet') {
    await openWalletAt(page, origin);
  } else {
    await page.goto(`${origin}${path}${path.includes('?') ? '&' : '?'}lang=en`);
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
  }
  return { device, origin };
}

/** The full-screen password step of the login flow (set or unlock). */
export function passwordStep(page: Page, mode: 'set' | 'unlock'): Locator {
  return page.getByTestId(`passkey-password-${mode}`);
}

/**
 * From the login start to the set step of a new password account: Log in finds no passkey, Create a new wallet, the
 * name, Create wallet; the browser saves a passkey without PRF and wallet-api registers a password account.
 */
export async function startPasswordRegistration(page: Page, walletName: string): Promise<Locator> {
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Do you already have a DFX wallet?')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to your DFX wallet' })).toBeVisible();
  await page.getByLabel('Wallet name').fill(walletName);
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expect(page.getByRole('heading', { name: SET_HEADING })).toBeVisible({ timeout: 30_000 });
  return passwordStep(page, 'set');
}

/**
 * Leaves the password step (set or unlock) with its way back, Back at the top left of the step (CONTRIBUTING.md,
 * "Navigation: the way back"): it gives the running step up.
 */
export async function leavePasswordStep(page: Page): Promise<void> {
  await page.getByTestId('passkey-flow-back').getByRole('button', { name: 'Back', exact: true }).click();
}

/** Ticks or clears "Keep the wallet unlocked on this device" of the password step. */
export async function setKeepUnlocked(page: Page, keep: boolean): Promise<void> {
  const box = page.getByLabel(KEEP_UNLOCKED);
  if (keep) await box.check();
  else await box.uncheck();
}

/** Fills the set step and presses Set password. */
export async function submitNewPassword(page: Page, password: string, confirm = password): Promise<void> {
  const step = passwordStep(page, 'set');
  await step.getByLabel('Password', { exact: true }).fill(password);
  await step.getByLabel('Confirm password').fill(confirm);
  await step.getByRole('button', { name: 'Set password' }).click();
}

/** Fills the unlock step and presses Unlock. */
export async function submitPassword(page: Page, password: string): Promise<void> {
  const step = passwordStep(page, 'unlock');
  await step.getByLabel('Password', { exact: true }).fill(password);
  await step.getByRole('button', { name: 'Unlock' }).click();
}

/** The account wallet-api stored for the device's only passkey. */
export async function accountOfDevice(device: VirtualPasskeyDevice, env: WalletApiEnv = PASSWORD_ENV): Promise<string> {
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    `wallet-api (${env}) to store the passkey`,
    () => walletAccountOfCredential(credentialId, env),
    (row) => row !== undefined,
  );
  return account!.wallet_account_id;
}

/**
 * Creates a password wallet on the build of the password pair the way a visitor does and waits for the desk: Create, a passkey without
 * PRF, the password (twice), with "Keep the wallet unlocked on this device" as given.
 */
export async function registerPasswordWallet(
  page: Page,
  walletName: string,
  options: { keepUnlocked?: boolean; password?: string; path?: string } = {},
): Promise<{ device: VirtualPasskeyDevice; origin: string; accountId: string }> {
  const { device, origin } = await openPasswordDevice(page, options.path);
  await startPasswordRegistration(page, walletName);
  await expect(page.getByLabel(KEEP_UNLOCKED)).toBeChecked();
  await setKeepUnlocked(page, options.keepUnlocked ?? true);
  await submitNewPassword(page, options.password ?? PASSWORD);
  await expectDesk(page);
  const accountId = await accountOfDevice(device);
  return { device, origin, accountId };
}

/** Settings › Sign out: the wallet locks, its session ends on wallet-api, and the login form shows. */
export async function signOut(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible({ timeout: 30_000 });
}

/** Log in with the passkey of the device, then the unlock step: the password opens the wallet. */
export async function loginWithPassword(page: Page, password = PASSWORD): Promise<void> {
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30_000 });
  await submitPassword(page, password);
  await expectDesk(page);
}

type SeedRow = { seed_protection: string };
type SecretRow = { id: string; purpose: string; ciphertext: Buffer };
type SlotRow = { kind: string; credential_id: string | null };

/** wallet-api's record of the account's seed: how it is kept, and the stored wallet seed with its slots. */
export async function storedSeed(accountId: string): Promise<{
  protection: string;
  seeds: { id: string; ciphertext: Buffer; slots: SlotRow[] }[];
}> {
  const [account] = await walletDb<SeedRow>(
    `SELECT seed_protection FROM wallet_account WHERE id = $1`,
    [accountId],
    PASSWORD_ENV,
  );
  const secrets = await walletDb<SecretRow>(
    `SELECT id, purpose, ciphertext FROM encrypted_secret WHERE wallet_account_id = $1 AND purpose = 'wallet-seed'`,
    [accountId],
    PASSWORD_ENV,
  );
  const seeds = [];
  for (const secret of secrets) {
    const slots = await walletDb<SlotRow>(
      `SELECT kind, credential_id FROM encrypted_secret_slot WHERE encrypted_secret_id = $1`,
      [secret.id],
      PASSWORD_ENV,
    );
    seeds.push({ id: secret.id, ciphertext: secret.ciphertext, slots });
  }
  return { protection: account?.seed_protection, seeds };
}

type SessionRow = { id: string; revoked_at: Date | null };

/** The wallet-api session rows of an account, oldest first. */
export async function sessionsOf(accountId: string): Promise<SessionRow[]> {
  return walletDb<SessionRow>(
    'SELECT id, revoked_at FROM wallet_session WHERE wallet_account_id = $1 ORDER BY issued_at, id',
    [accountId],
    PASSWORD_ENV,
  );
}

/** Waits until the account has exactly `count` live wallet-api sessions (the app ends one without waiting for it). */
export async function waitForLiveSessions(accountId: string, count: number): Promise<SessionRow[]> {
  return waitFor(
    `${count} live wallet-api session(s)`,
    () => sessionsOf(accountId),
    (rows) => rows.filter((row) => row.revoked_at === null).length === count,
    30_000,
  );
}

/** Every request the page sends below /v1/wallet/ from now on, as `METHOD /path`. */
export function recordWalletRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.includes('/v1/wallet/')) requests.push(`${request.method()} ${path.slice(path.indexOf('/v1/wallet/'))}`);
  });
  return requests;
}

/** Every answer of wallet-api's seed routes to the page from now on: status and path. */
export function recordSeedAnswers(page: Page): { status: number; method: string; path: string }[] {
  const answers: { status: number; method: string; path: string }[] = [];
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname;
    if (!path.includes('/v1/wallet/seed')) return;
    answers.push({ status: response.status(), method: response.request().method(), path });
  });
  return answers;
}

/**
 * Opens a group of the open settings that starts closed (Advanced, Danger zone): a tap on its heading, as a visitor
 * does. The sheet closes both again each time it opens.
 */
export async function openSettingsGroup(page: Page, name: 'Advanced' | 'Danger zone'): Promise<void> {
  const toggle = page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name, exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** Settings › Danger zone › Block passkey: opens the block dialog of the passkey. */
export async function openBlockPasskey(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Danger zone');
  await page.getByRole('button', { name: 'Block passkey' }).click();
}

/**
 * The open settings of a password account show what the switches of the build allow, as for a PRF account: the
 * password change (the factor), the words and the exit data (under Advanced, which exists only while walletExit is on);
 * Manage wallets, Imported wallets, Hardware wallets and DFX Ultra exactly while their switch is on. Closes the settings
 * again.
 */
export async function expectPasswordSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings.getByRole('button', { name: 'Change password' })).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Export recovery phrase' })).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Advanced', exact: true })).toHaveCount(
    switchOn('walletExit') ? 1 : 0,
  );
  if (switchOn('walletExit')) await openSettingsGroup(page, 'Advanced');
  await expect(settings.getByRole('button', { name: /^Open your wallet outside DFX/ })).toHaveCount(
    switchOn('walletExit') ? 1 : 0,
  );
  await expect(settings.getByRole('button', { name: /^Manage wallets/ })).toHaveCount(
    switchOn('walletManagement') ? 1 : 0,
  );
  await expect(settings.getByRole('button', { name: /^Imported wallets/ })).toHaveCount(
    switchOn('walletSeedImport') ? 1 : 0,
  );
  await expect(settings.getByRole('button', { name: /^Hardware wallets/ })).toHaveCount(
    switchOn('hardwareWallets') ? 1 : 0,
  );
  await expect(settings.getByRole('button', { name: 'DFX Ultra' })).toHaveCount(switchOn('ultra') ? 1 : 0);
  await settings.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(settings).toBeHidden();
}

/**
 * The requests of a switched-off feature never leave the page (CONTRIBUTING.md, point 5 of the feature configuration
 * model): no wallet list (`/v1/wallet/wallets`) while walletManagement is off, no imported seed
 * (`/v1/wallet/imported-seeds`) while walletSeedImport is off, no Ultra route while ultra is off. `passwordChange`
 * admits the two reads a password change makes whatever the switches (`PasswordWallet.changePassword` of
 * `@dfx.swiss/wallet` collects every passphrase slot of the account and has no option to leave them out): `GET
 * /v1/wallet/imported-seeds` (named in CONTRIBUTING.md under walletSeedImport) and `GET /v1/wallet/wallets` (the private
 * keys of wallet management; wallet-api answers it 403 where its own switch is off, and the package skips that). No
 * write of either feature is admitted.
 */
export function expectNoRequestOfExcludedFeatures(requests: string[], passwordChange = false): void {
  if (!switchOn('walletManagement')) {
    const wallets = requests.filter((request) => request.includes('/v1/wallet/wallets'));
    expect(passwordChange ? wallets.filter((request) => request !== 'GET /v1/wallet/wallets') : wallets).toEqual([]);
  }
  if (!switchOn('walletSeedImport')) {
    const imports = requests.filter((request) => request.includes('/v1/wallet/imported-seeds'));
    expect(passwordChange ? imports.filter((request) => request !== 'GET /v1/wallet/imported-seeds') : imports).toEqual(
      [],
    );
  }
  if (!switchOn('ultra')) {
    expect(requests.filter((request) => request.includes('/v1/wallet/ultra'))).toEqual([]);
  }
}
