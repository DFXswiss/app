import { expect, test, type Locator, type Page } from '@playwright/test';
import { testSwitch } from './feature-switches';
import { allowHostedNames, ensureLocalBuildPage, openWalletAt } from './hosted-wallet';
import {
  blockStep,
  expectDesk,
  installPrfAuthenticator,
  openSettingsGroup,
  openWallet,
  type SettingsGroup,
  showChoice,
  SIGN_IN,
  type VirtualPasskeyDevice,
  exitEntry,
  wordsEntry,
} from './passkey-wallet';
import { waitFor, walletAccountOfCredential, walletDb, type WalletApiEnv } from './wallet-api';

/**
 * The password wallet against the real wallet-api (switch `passwordWallet` of the app and of wallet-api; CONTRIBUTING.md,
 * "Password wallets are equal to PRF wallets"). The device is the Chromium virtual authenticator WITHOUT the PRF
 * extension (`installPrfAuthenticator(page, { prf: false })`), as many password managers are: the app then registers a
 * password account, and the personal password opens its seed on the device. The helpers drive the screens the way a
 * visitor does; they plant no session, no seed and no answer.
 *
 * The harness runs the password wallet on two builds: mostly on the isolated loc build of the app (compose.yml frontend-locdev) (http://localhost:3005)
 * against wallet-api of DEV's profile (wallet-api-locdev) behind front-api-locdev (the password pair, PASSWORD_ENV), and in some cases on the loc build
 * against the wallet-api of the loc build (LOC_WALLET_API_URL; passwordWalletOn with target `loc`). The password cases
 * that need the DFX sign-in of the wallet run there: PW-IN-007 / PW-XI-006 in passkey-invitation.spec.ts and PW-TR-006
 * in passkey-wallet.spec.ts. Both builds sign the `loc` login text of the harness's `api`: the loc build directly, the
 * isolated loc build through front-api-locdev (compose.yml).
 *
 * The cases follow every switch they depend on: the app switches as the harness builds hold them
 * (fixtures/feature-switches.ts, testSwitch), the wallet-api features as that wallet-api's GET /v1/wallet/config names
 * them. They run the feature while it is on and prove it unreachable while it is off, never skip, and record each
 * position on the case (annotation `switch`, `<name>=on|off` and `wallet-api:<name>=on|off`). Pull request #1962
 * replaces switchOn by its followSwitch (and the pair by its featurePair).
 */

/** The hosted build and wallet-api pair of the password wallet. */
export const PASSWORD_ENV = 'locdev' satisfies WalletApiEnv;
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

/** Records a position on the running case (annotation `switch`), as the switch report of the harness reads it. */
function recordPosition(description: string): void {
  const annotations = test.info().annotations;
  if (!annotations.some((item) => item.type === 'switch' && item.description === description)) {
    annotations.push({ type: 'switch', description });
  }
}

/**
 * Whether the harness builds have the app switch on (fixtures/feature-switches.ts, testSwitch), recorded on the running
 * case (`<name>=on|off`). A switch the set does not hold is an error, never a default.
 */
export function switchOn(name: string): boolean {
  const value = testSwitch(name);
  recordPosition(`${name}=${value ? 'on' : 'off'}`);
  return value;
}

/** The wallet-api of the loc app itself, past front-api (compose.yml). */
export const LOC_WALLET_API_URL = process.env.E2E_WALLET_API_URL ?? 'http://wallet-api:3000';

/** The wallet-api of the password pair itself (wallet-api-locdev, PASSWORD_ENV), past front-api (compose.yml). */
const PASSWORD_WALLET_API_URL = process.env.E2E_WALLET_API_LOCDEV_URL ?? 'http://wallet-api-locdev:3000';

/** The wallet-api of the isolated loc build of STG's profile itself (wallet-api-locstg), past front-api (compose.yml). */
const LOCSTG_WALLET_API_URL = process.env.E2E_WALLET_API_LOCSTG_URL ?? 'http://wallet-api-locstg:3000';

/**
 * The position of a wallet-api feature in the wallet-api at `url`, read from its GET /v1/wallet/config (the set it
 * really runs with) and recorded on the running case (`wallet-api:<name>=on|off`): by default the wallet-api of the
 * password pair, with LOC_WALLET_API_URL the wallet-api of the loc build.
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
 * sentence of such a passkey, shows no password step and asks for no seed; wallet-api keeps no account for the passkey
 * the ceremony created (its database of `env`; the id comes from the authenticator as it creates the passkey, since the
 * package removes a passkey that holds no wallet); where wallet-api's feature is off, wallet-api refuses the seed route
 * itself. With `env` null, for a wallet-api whose database the tests do not read (locstg), the account is not looked up.
 * The page must show the login of the build. Returns the request record of the registration (`METHOD /path`).
 */
export async function expectNoPasswordWallet(
  page: Page,
  device: VirtualPasskeyDevice,
  walletName: string,
  walletApiOn: boolean,
  env: WalletApiEnv | null = PASSWORD_ENV,
  url = PASSWORD_WALLET_API_URL,
): Promise<string[]> {
  const requests = recordWalletRequests(page);
  const before = device.createdCredentialIds().length;
  await showChoice(page);
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await page.getByLabel('Wallet name').fill(walletName);
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expect(page.getByText('This passkey cannot hold a wallet on this device.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: SET_HEADING })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  expect(requests.filter((request) => request.includes('/v1/wallet/seed'))).toEqual([]);
  // No account kept: the ceremony created a passkey, and wallet-api stored no account for it.
  await expect
    .poll(() => device.createdCredentialIds().length, { message: 'the passkey the ceremony created', timeout: 10_000 })
    .toBeGreaterThan(before);
  const created = device.createdCredentialIds().slice(before);
  expect(created.length, 'credential ids checked in wallet-api').toBeGreaterThan(0);
  for (const credentialId of created) {
    if (env === null) break;
    expect(await walletAccountOfCredential(credentialId, env), `wallet-api (${env}) account of ${credentialId}`).toBe(
      undefined,
    );
  }
  if (!walletApiOn) await expectWalletApiRefuses('GET', '/v1/wallet/seed', url);
  return requests;
}

/**
 * The password wallet on both sides of the pair, followed: the app switch passwordWallet and wallet-api's feature of the
 * same name. While both are on it returns true and the case goes on with a password account; while one is off it proves
 * on `page` that a passkey without PRF holds no wallet (expectNoPasswordWallet) and returns false, and the case ends
 * there. Call it first in a case, on a fresh page. With `target` `loc` it follows the loc app and the wallet-api of the
 * loc build instead (LOC_WALLET_API_URL) and proves the refusal on the loc build, with `locstg` the isolated loc build of
 * STG's profile and its wallet-api.
 */
export async function passwordWalletOn(
  page: Page,
  walletName = 'E2E password switched off',
  target: 'password pair' | 'loc' | 'locstg' = 'password pair',
): Promise<boolean> {
  const loc = target === 'loc';
  const app = switchOn('passwordWallet');
  const urls = { 'password pair': PASSWORD_WALLET_API_URL, loc: LOC_WALLET_API_URL, locstg: LOCSTG_WALLET_API_URL };
  const url = urls[target];
  const walletApi = await walletApiFeatureOn('passwordWallet', url);
  if (app && walletApi) return true;
  if (loc) {
    const device = await installPrfAuthenticator(page, { prf: false });
    await openWallet(page);
    await expectNoPasswordWallet(page, device, walletName, walletApi, 'loc', LOC_WALLET_API_URL);
    return false;
  }
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page, { prf: false });
  await openWalletAt(page, await ensureLocalBuildPage(target === 'locstg' ? 'locstg' : PASSWORD_ENV));
  await expectNoPasswordWallet(page, device, walletName, walletApi, target === 'locstg' ? null : PASSWORD_ENV, url);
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
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
  }
  return { device, origin };
}

/**
 * Every row of the wallet's IndexedDB store (database `dfx-wallet`): its key as text (`<namespace>/<name>`) and its
 * value's fields, with what a structured clone cannot carry out of the page (a `CryptoKey`, bytes) named by its type.
 */
export async function walletStore(page: Page): Promise<{ key: string; fields: Record<string, unknown> }[]> {
  return page.evaluate(
    () =>
      new Promise<{ key: string; fields: Record<string, unknown> }[]>((resolve, reject) => {
        const open = indexedDB.open('dfx-wallet');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const names = Array.from(db.objectStoreNames);
          const rows: { key: string; fields: Record<string, unknown> }[] = [];
          if (names.length === 0) return resolve(rows);
          let pending = names.length;
          for (const name of names) {
            const store = db.transaction(name, 'readonly').objectStore(name);
            const request = store.openCursor();
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const cursor = request.result;
              if (!cursor) {
                pending -= 1;
                if (pending === 0) resolve(rows);
                return;
              }
              const raw = cursor.value as unknown;
              const value = ((raw as { value?: unknown })?.value ?? raw) as unknown;
              const fields: Record<string, unknown> = {};
              if (value !== null && typeof value === 'object') {
                for (const [field, item] of Object.entries(value as Record<string, unknown>)) {
                  fields[field] =
                    item instanceof CryptoKey
                      ? 'CryptoKey'
                      : item instanceof ArrayBuffer || ArrayBuffer.isView(item)
                        ? 'bytes'
                        : item !== null && typeof item === 'object'
                          ? 'object'
                          : item;
                }
              }
              const key = Array.isArray(cursor.key) ? cursor.key.join('/') : String(cursor.key);
              rows.push({ key, fields });
              cursor.continue();
            };
          }
        };
      }),
  );
}

/** The keys of the device unlock rows ("Keep the wallet unlocked") in the wallet's IndexedDB store. */
export async function deviceUnlockRows(page: Page): Promise<string[]> {
  return (await walletStore(page)).filter((row) => row.key.startsWith('password-device-unlock')).map((row) => row.key);
}

/** The full-screen password step of the login flow (set or unlock). */
export function passwordStep(page: Page, mode: 'set' | 'unlock'): Locator {
  return page.getByTestId(`passkey-password-${mode}`);
}

/**
 * From the sign-in at rest to the set step of a new password account: no passkey found, Create a new wallet, the
 * name, Create wallet; the browser saves a passkey without PRF and wallet-api registers a password account.
 */
export async function startPasswordRegistration(page: Page, walletName: string): Promise<Locator> {
  await showChoice(page);
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeVisible();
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
 * Opens a group of the open Settings sheet before one of its entries is used, as a visitor does: Security, Export and
 * Help as fixtures/passkey-wallet.ts opens them (they open in place while the switch walletSettingsGroups is on, Export
 * always), and the Danger zone, which starts closed each time the sheet opens.
 */
export async function openSettingsSection(page: Page, name: SettingsGroup | 'Danger zone'): Promise<void> {
  if (name !== 'Danger zone') return openSettingsGroup(page, name);
  const toggle = page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name, exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** Opens Settings and the entry `name` of its group `section`. */
export async function openSettingsEntry(
  page: Page,
  section: SettingsGroup | 'Danger zone',
  name: string | RegExp,
): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsSection(page, section);
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name }).click();
}

/** Settings › Danger zone › Block passkey: opens the block step of the passkey (a page in the glass design). */
export async function openBlockPasskey(page: Page): Promise<Locator> {
  await openSettingsEntry(page, 'Danger zone', 'Block passkey');
  const step = blockStep(page);
  await expect(step).toBeVisible();
  return step;
}

/**
 * The open settings of a password account show what the switches of the build allow, as for a PRF account: the
 * password change (the factor, under Security), the words and the exit data (under Export, the exit data only while
 * walletExit is on); Manage wallets, Imported wallets, Hardware wallets and DFX Ultra exactly while their switch is on.
 * Closes the settings again.
 */
export async function expectPasswordSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await openSettingsSection(page, 'Security');
  await expect(settings.getByRole('button', { name: 'Change password' })).toBeVisible();
  await openSettingsSection(page, 'Export');
  await expect(settings.getByRole('button', { name: wordsEntry() })).toBeVisible();
  await expect(settings.getByRole('button', { name: exitEntry() })).toHaveCount(switchOn('walletExit') ? 1 : 0);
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
 * admits the one read CONTRIBUTING.md declares for a password change (`walletSeedImport`, "Point 5 is not met for one
 * request": `PasswordWallet.changePassword` of `@dfx.swiss/wallet` reads `GET /v1/wallet/imported-seeds` whatever the
 * switch), and its read of `GET /v1/wallet/wallets` while wallet-api's own feature walletManagement is on
 * (`passwordChange.walletManagement`): the package asks wallet-api's config, so the change never leaves out a private key
 * wallet-api holds. While that feature is off as well, the change reads no wallet list. Whether this read stays is open
 * (DFXswiss/app#2115). No write of either feature is admitted.
 */
export function expectNoRequestOfExcludedFeatures(
  requests: string[],
  passwordChange?: { walletManagement: boolean },
): void {
  if (!switchOn('walletManagement')) {
    const wallets = requests.filter((request) => request.includes('/v1/wallet/wallets'));
    expect(
      passwordChange?.walletManagement ? wallets.filter((request) => request !== 'GET /v1/wallet/wallets') : wallets,
      'requests of wallet management while walletManagement is off',
    ).toEqual([]);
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
