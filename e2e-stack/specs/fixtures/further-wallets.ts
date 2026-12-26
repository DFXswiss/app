import { expect, type Page, type Request } from '@playwright/test';
import { followSwitch, followWalletApiFeature } from './feature-switches';
import {
  allowHostedNames,
  ensureLocalBuildPage,
  featureLocPair,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './hosted-wallet';
import {
  expectDesk,
  expectNoSettingsEntry,
  installPrfAuthenticator,
  registerPasswordWallet,
  registerWallet,
} from './passkey-wallet';
import { expectWalletApiSideOff } from './switch-off';
import { type WalletApiEnv, waitFor, walletAccountOfCredential, walletApiFeatures, walletDb } from './wallet-api';

/**
 * The further wallets of the passkey wallet (switch walletManagement) as the specs that import this file reach them
 * (passkey-wallets.spec.ts, passkey-wallets-scan.spec.ts, passkey-wallets-recognition.spec.ts,
 * passkey-password-once.spec.ts and passkey-password-manager.spec.ts): a new passkey wallet, Settings › Manage wallets,
 * the list and what wallet-api stored. Nothing here plants a wallet; the tables are read only.
 *
 * Every spec that imports this file runs on an isolated loc build of the app and its wallet-api (the pair featureLocPair()
 * picks, below: frontend-locdev on http://localhost:3005 or frontend-locstg on :3006), as passkey-portfolio.spec.ts does,
 * not on the loc app: the further wallets need wallet-api's feature `walletManagement`, and the specs read its position in
 * the pair at runtime (walletApiFeatures()). The browser of these specs starts with `FURTHER_WALLETS_BROWSER_ARGS`, the
 * resolver arguments of the hosted names, as the other pair specs do.
 */

/**
 * The build and wallet-api pair of these specs: featureLocPair() (fixtures/hosted-wallet.ts) picks it from the switch set
 * of the run, and the specs read the position of wallet-api's feature `walletManagement` in that pair at runtime
 * (walletApiFeatures()), never from a copy.
 */
export const FURTHER_WALLETS_ENV = featureLocPair();

/** The launch arguments a browser of these specs needs, before any of its own (a fake camera). */
export const FURTHER_WALLETS_BROWSER_ARGS: readonly string[] = HOSTED_RESOLVER_ARGS;

export type AccountWallet = { id: string; kind: string; blockchain: string; descriptor: string | null };

/** The further wallets wallet-api keeps for the account, oldest first. */
export async function accountWallets(walletAccountId: string): Promise<AccountWallet[]> {
  return walletDb<AccountWallet>(
    `SELECT id::text, kind, blockchain, descriptor FROM account_wallet WHERE wallet_account_id = $1 ORDER BY created_at`,
    [walletAccountId],
    FURTHER_WALLETS_ENV,
  );
}

/** The fixed addresses of one wallet. */
export async function walletAddresses(walletId: string): Promise<string[]> {
  const rows = await walletDb<{ address: string }>(
    `SELECT address FROM account_wallet_address WHERE wallet_id = $1 ORDER BY chain NULLS FIRST, derivation_index`,
    [walletId],
    FURTHER_WALLETS_ENV,
  );
  return rows.map((row) => row.address);
}

export type SeedImport = { id: string; purpose: string; descriptors: number };

/**
 * The imports wallet-api keeps for the account, oldest first. Recovery words added through Add wallet are one of them:
 * `@dfx.swiss/wallet` adds them through the flow of `ImportedWallets.add` (a ciphertext of purpose `imported-seed` with
 * four account descriptors), never as a row of `account_wallet`.
 */
export async function accountSeedImports(walletAccountId: string): Promise<SeedImport[]> {
  return walletDb<SeedImport>(
    `SELECT s.id::text, s.purpose,
            (SELECT count(*)::int FROM btc_wallet_descriptor d WHERE d.encrypted_secret_id = s.id) AS descriptors
       FROM encrypted_secret s WHERE s.wallet_account_id = $1 ORDER BY s.created_at`,
    [walletAccountId],
    FURTHER_WALLETS_ENV,
  );
}

/** The addresses wallet-api watches for the descriptors of one import. */
export async function seedImportAddresses(importId: string): Promise<string[]> {
  const rows = await walletDb<{ address: string }>(
    `SELECT w.address FROM btc_watched_address w JOIN btc_wallet_descriptor d ON d.id = w.descriptor_id
      WHERE d.encrypted_secret_id = $1`,
    [importId],
    FURTHER_WALLETS_ENV,
  );
  return rows.map((row) => row.address);
}

/** Records the body and URL of every request the page sends, to check that no secret leaves it. */
export function recordRequests(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (request: Request) => {
    sent.push(`${request.method()} ${request.url()}\n${request.postData() ?? ''}`);
  });
  return sent;
}

/** Settings › Manage wallets: the list of the account's wallets. */
export async function openWallets(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /^Manage wallets/ }).click();
  await expect(page.getByRole('dialog', { name: 'Wallets' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Wallets' })).toBeVisible({ timeout: 30_000 });
}

/** Add wallet in the open step of the sheet, then the list again. */
export async function submitAdd(page: Page): Promise<void> {
  await page.getByRole('dialog', { name: 'Add wallet' }).getByRole('button', { name: 'Add wallet' }).click();
  await expect(page.getByRole('list', { name: 'Wallets' })).toBeVisible({ timeout: 30_000 });
}

/** The row of a wallet in the list. */
export function walletRow(page: Page, name: string) {
  return page.getByRole('list', { name: 'Wallets' }).getByRole('button').filter({ hasText: name });
}

/**
 * The switch passwordWallet off (in the set of the run): a passkey without PRF holds no wallet. The registration of
 * `name` ends on the old answer, shows no password step, asks wallet-api for no password account (`sent` holds no
 * request to the seed route), and wallet-api refuses the seed where its own switch is off.
 */
async function expectNoPasswordWallet(page: Page, name: string, sent: string[]): Promise<void> {
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await page.getByLabel('Wallet name').fill(name);
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expect(page.getByRole('alert')).toHaveText('This passkey cannot hold a wallet on this device.', {
    timeout: 30_000,
  });
  await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toHaveCount(0);
  expect(sent.filter((request) => /^\w+ [^\n]*\/v1\/wallet\/seed/.test(request))).toEqual([]);
  await expectWalletApiSideOff('passwordWallet', FURTHER_WALLETS_ENV);
}

/** wallet-api's answers to the routes that create a password account (the seed, the registration's finish). */
export type PasswordAnswers = { path: string; status: number; code?: string }[];

/** Records wallet-api's answers to the routes that create a password account, from now on. */
export function recordPasswordAnswers(page: Page): PasswordAnswers {
  const answers: PasswordAnswers = [];
  page.on('response', async (response) => {
    const path = new URL(response.url()).pathname;
    if (!/\/v1\/wallet\/(seed|passkey\/register\/finish)/.test(path)) return;
    const body = (await response.json().catch(() => ({}))) as { code?: string };
    answers.push({ path, status: response.status(), code: body.code });
  });
  return answers;
}

/**
 * The app switch passwordWallet on, the pair's wallet-api feature passwordWallet off (read at runtime by the caller):
 * the registration of a passkey without PRF, after "Create wallet", ends without a password account. If the app offers
 * the password step, the password is set and its submission refused. wallet-api refuses the password account (403
 * WalletFeatureDisabled on the seed route or on the registration's finish with seedProtection), no desk opens, and
 * wallet-api refuses its password routes (expectWalletApiSideOff).
 */
export async function expectPasswordAccountRefused(
  page: Page,
  answers: PasswordAnswers,
  env: WalletApiEnv,
  password = 'E2E refused password 1',
): Promise<void> {
  const step = page.getByRole('heading', { name: 'Set your wallet password' });
  const alert = page.getByRole('alert');
  await expect(step.or(alert).first()).toBeVisible({ timeout: 30_000 });
  if (await step.isVisible()) {
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password').fill(password);
    await page.getByRole('checkbox').uncheck();
    await page.getByRole('button', { name: 'Set password' }).click();
    await expect(alert.first()).toBeVisible({ timeout: 30_000 });
  }
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Total balance/ })).toHaveCount(0);
  await expect
    .poll(() => answers.filter((answer) => answer.status === 403 && answer.code === 'WalletFeatureDisabled').length, {
      timeout: 30_000,
      message: 'wallet-api refuses the password account with 403 WalletFeatureDisabled',
    })
    .toBeGreaterThan(0);
  expect(answers.filter((answer) => answer.status < 400)).toEqual([]);
  await expectWalletApiSideOff('passwordWallet', env);
}

/**
 * A new passkey wallet on the build of FURTHER_WALLETS_ENV, every request of the page recorded: with the PRF
 * authenticator, or with `password` a password wallet of a passkey without PRF (with `keepUnlocked`, kept unlocked on
 * this device). `origin` is the page's origin, for example for the clipboard permissions. `on` is true while both the
 * app switch walletManagement in the set of the run (fixtures/feature-switches.ts) and wallet-api's feature of the same
 * name (read at runtime, followWalletApiFeature) are on. While the app switch is off the further wallets are
 * unreachable, which this proves before it returns: Settings has no Wallets entry, the page asks wallet-api for no
 * wallet, and wallet-api refuses the wallet list where its own feature is off. While only wallet-api's feature is off,
 * this proves that wallet-api refuses the list the sheet asks for (403 WalletFeatureDisabled). With `password` the case
 * also follows the switch passwordWallet and wallet-api's feature of the same name: while the switch is off this proves
 * the password wallet unreachable (expectNoPasswordWallet), while only wallet-api's feature is off that wallet-api
 * refuses the password account (expectPasswordAccountRefused); either way it returns `on` false with no account. A case
 * goes on with the function only while `on` is true.
 */
export async function newWallet(
  page: Page,
  name: string,
  password?: string,
  keepUnlocked = false,
): Promise<{ walletAccountId: string; sent: string[]; origin: string; on: boolean }> {
  await allowHostedNames(page);
  // Without a password a passkey with PRF; with one a passkey without PRF, which registers a password account.
  const device = await installPrfAuthenticator(page, { prf: password === undefined });
  const sent = recordRequests(page);
  const passwordAnswers = recordPasswordAnswers(page);
  const origin = await ensureLocalBuildPage(FURTHER_WALLETS_ENV);
  await openWalletAt(page, origin);
  if (password !== undefined && !followSwitch('passwordWallet')) {
    await expectNoPasswordWallet(page, name, sent);
    return { walletAccountId: '', sent, origin, on: false };
  }
  if (
    password !== undefined &&
    !followWalletApiFeature(await walletApiFeatures(FURTHER_WALLETS_ENV), 'passwordWallet')
  ) {
    // The app offers the password wallet, the pair's wallet-api has its feature off: no password account.
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page.getByLabel('Wallet name').fill(name);
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expectPasswordAccountRefused(page, passwordAnswers, FURTHER_WALLETS_ENV, password);
    return { walletAccountId: '', sent, origin, on: false };
  }
  if (password === undefined) await registerWallet(page, name);
  else await registerPasswordWallet(page, name, password, keepUnlocked);
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    `wallet-api ${FURTHER_WALLETS_ENV} to store the passkey`,
    () => walletAccountOfCredential(credentialId, FURTHER_WALLETS_ENV),
    (row) => row !== undefined,
  );
  const app = followSwitch('walletManagement');
  const api = followWalletApiFeature(await walletApiFeatures(FURTHER_WALLETS_ENV), 'walletManagement');
  if (!app) {
    await expectNoSettingsEntry(page, [/^Manage wallets/]);
    await expect(page.getByRole('dialog', { name: 'Wallets' })).toHaveCount(0);
    expect(sent.filter((request) => /^\w+ [^\n]*\/v1\/wallet\/wallets/.test(request))).toEqual([]);
    if (!api) await expectWalletApiSideOff('walletManagement', FURTHER_WALLETS_ENV);
  } else if (!api) {
    // The app offers the further wallets, wallet-api has its feature off: the list the sheet asks for is refused with
    // 403 WalletFeatureDisabled, and the sheet shows no list of wallets.
    const listed = page.waitForResponse(
      (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === '/v1/wallet/wallets',
      { timeout: 60_000 },
    );
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /^Manage wallets/ }).click();
    const list = await listed;
    expect(list.status()).toBe(403);
    expect(((await list.json()) as { code?: string }).code).toBe('WalletFeatureDisabled');
    await expect(page.getByRole('list', { name: 'Wallets' })).toHaveCount(0);
    await expectWalletApiSideOff('walletManagement', FURTHER_WALLETS_ENV);
    // The sheet covers the whole screen (passkey-sheet.tsx, a modal dialog): it is closed, and Settings behind it, so
    // a case that goes on without the further wallets (the display currency) reaches the desk.
    const sheets = page.getByRole('dialog', { name: /^(Wallets|Settings)$/ });
    for (let step = 0; step < 3 && (await sheets.count()) > 0; step += 1) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    }
    await expect(page.getByRole('dialog', { name: 'Wallets' })).toHaveCount(0);
    await expect(sheets).toHaveCount(0);
    await expectDesk(page);
  }
  return { walletAccountId: account!.wallet_account_id, sent, origin, on: app && api };
}

/**
 * Compares a request and a secret as their runs of letters and digits, so a secret is found in whatever form it would
 * travel: split into a JSON list, with escaped line breaks or URL-encoded spaces, or in another case.
 */
export function carries(request: string, secret: string): boolean {
  const runs = (text: string) =>
    (
      text
        .replace(/\\[nrt]|%[0-9a-f]{2}/gi, ' ')
        .toLowerCase()
        .match(/[a-z0-9]+/g) ?? []
    ).join(' ');
  return runs(request).includes(runs(secret));
}
