import { expect, type Locator, type Page } from '@playwright/test';
import { testSwitch } from './feature-switches';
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
 * The harness runs the password wallet on the DEV build of the app (http://localhost:3003, the API and public URL of
 * scripts/build.sh dev) against wallet-api in DEV behind front-api-dev, the one wallet-api of the harness with its
 * switches `passwordWallet` and `sessionReloadSecret` on (its `loc` environment keeps both off).
 */

/** The wallet-api of the DEV build: the environment of the harness with `passwordWallet` and `sessionReloadSecret` on. */
export const PASSWORD_ENV = 'dev' satisfies WalletApiEnv;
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
 * The switches production keeps off while the password wallet and reload are on (wallet management, imported seeds,
 * hardware wallets, DFX Ultra). The harness builds with the test switch set src/config/features/test.json, where every
 * switch is on; a run of these cases with those features off is a build whose test set has them off (pull request
 * #1962 adds that harness mode). The cases follow the switches of the build they run on and assert both positions.
 */
export const EXCLUDED_FEATURES = ['walletManagement', 'walletSeedImport', 'hardwareWallets', 'ultra'] as const;

/** Whether the build under test has the switch on (src/config/features/test.json of this checkout). */
export function switchOn(name: string): boolean {
  return testSwitch(name);
}

/** A password wallet device on the DEV build: the virtual authenticator without PRF and the page of the DEV build. */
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
 * Creates a password wallet on the DEV build the way a visitor does and waits for the desk: Create, a passkey without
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
