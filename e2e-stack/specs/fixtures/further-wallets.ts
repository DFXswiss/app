import { expect, type Locator, type Page, type Request } from '@playwright/test';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './hosted-wallet';
import { followSwitch, followWalletApiFeature } from './follow-switch';
import { fillSecret, withoutPrivateKeys } from './no-recording';
import {
  expectNoSettingsEntry,
  glassOn,
  installPrfAuthenticator,
  leaveSettingsStep,
  registerPasswordWallet,
  registerWallet,
  settingsStep,
} from './passkey-wallet';
import { expectWalletApiSideOff } from './switch-off';
import { waitFor, walletAccountOfCredential, walletApiFeatures, walletDb } from './wallet-api';

/**
 * The further wallets of the passkey wallet (switch walletManagement) as the specs that import this file reach them
 * (passkey-wallets.spec.ts, passkey-wallets-scan.spec.ts, passkey-wallets-recognition.spec.ts,
 * passkey-password-once.spec.ts and passkey-password-manager.spec.ts): a new passkey wallet, Settings › Manage wallets,
 * the list and what wallet-api stored. Nothing here plants a wallet; the tables are read only.
 *
 * Every spec that imports this file runs on the isolated loc build of the app (compose.yml frontend-locdev, the switch set of the run) on http://localhost:3005 against
 * wallet-api in its `dev` environment, as passkey-portfolio.spec.ts does: wallet-api's `loc` environment keeps
 * `walletManagement` off and has no way to switch it on. The isolated loc build calls its local API http://localhost:3015 (front-api-locdev, a forwarder in the tests container, ensureLocalBuildPage);
 * every spec of this file launches its browser with `FURTHER_WALLETS_BROWSER_ARGS`, which also resolves the hosted names
 * to tls-edge.
 */

/** The wallet-api of DEV's profile behind the isolated loc build: the one environment of the harness with `walletManagement` on. */
export const FURTHER_WALLETS_ENV = 'locdev';

/** The launch arguments a browser of these specs needs, before any of its own (a fake camera). */
export const FURTHER_WALLETS_BROWSER_ARGS: readonly string[] = HOSTED_RESOLVER_ARGS;

export type AccountWallet = { id: string; kind: string; blockchain: string; descriptor: string | null };

/**
 * The further wallets wallet-api keeps for the account, oldest first. A failed check or a wait that timed out prints them,
 * so a private key in a descriptor is left out.
 */
export async function accountWallets(walletAccountId: string): Promise<AccountWallet[]> {
  const rows = await walletDb<AccountWallet>(
    `SELECT id::text, kind, blockchain, descriptor FROM account_wallet WHERE wallet_account_id = $1 ORDER BY created_at`,
    [walletAccountId],
    FURTHER_WALLETS_ENV,
  );
  return rows.map((row) => ({ ...row, descriptor: row.descriptor && withoutPrivateKeys(row.descriptor) }));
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

/** The recorded requests whose path is `path` or lies below it. */
export function requestsTo(sent: readonly string[], path: string): string[] {
  return sent
    .map((request) => request.split('\n', 1)[0])
    .filter((line) => {
      const { pathname } = new URL(line.slice(line.indexOf(' ') + 1));
      return pathname === path || pathname.startsWith(`${path}/`);
    });
}

/**
 * A step of the further wallets by its heading ('Wallets', 'Add wallet', 'Remove wallet', …): a page of its own in the
 * glass design, a dialog without it.
 */
export function walletsStep(page: Page, title: string): Locator {
  return settingsStep(page, title);
}

/** Settings › Manage wallets: the list of the account's wallets. */
export async function openWallets(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /^Manage wallets/ }).click();
  await expect(walletsStep(page, 'Wallets')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Wallets' })).toBeVisible({ timeout: 30_000 });
}

/** From the list of the wallets back to the desk with its own way back (leaveSettingsStep). */
export async function leaveWallets(page: Page): Promise<void> {
  await leaveSettingsStep(page, walletsStep(page, 'Wallets'));
}

/** The kinds of Add wallet, each with its row in the list behind «Choose type» (without the glass design). */
const KIND_ROWS = {
  'Recovery words': /12, 15, 18, 21 or 24 recovery words/,
  'Private key': /^Private key/,
  'Extended public key': /^Extended public key/,
  Descriptor: /output descriptor/,
  Addresses: /^Addresses/,
} as const;

export type WalletKind = keyof typeof KIND_ROWS;

/** From the list to the kinds of Add wallet: the glass design lists them on its page, else they are behind «Choose type». */
export async function openKinds(page: Page): Promise<Locator> {
  await walletsStep(page, 'Wallets').getByRole('button', { name: 'Add wallet' }).click();
  const step = walletsStep(page, 'Add wallet');
  if (!glassOn()) await step.getByRole('button', { name: 'Choose type' }).click();
  return step;
}

/** Opens the fields of a kind in the list of kinds (openKinds). The glass design names the access each kind gives. */
export async function chooseKind(step: Locator, kind: WalletKind): Promise<void> {
  const access = kind === 'Recovery words' || kind === 'Private key' ? 'Full access' : 'Watch-only';
  const name = glassOn() ? new RegExp(`^${kind}\\s*${access}$`) : KIND_ROWS[kind];
  await step.getByRole('button', { name }).click();
}

/** The confirmation of what the app recognised: the kind and its mark ('Watch-only' or 'Can send'). */
export async function expectRecognised(
  step: Locator,
  kind: WalletKind,
  mark: 'Watch-only' | 'Can send',
  timeout = 30_000,
): Promise<void> {
  if (glassOn()) {
    const row = step.getByTestId('passkey-wallet-recognised');
    await expect(row).toContainText(`Recognised · ${mark}`, { timeout });
    await expect(row.getByText(kind, { exact: true })).toBeVisible();
    return;
  }
  await expect(step.getByText('Recognised')).toBeVisible({ timeout });
  await expect(step.getByText(kind, { exact: true })).toBeVisible();
  await expect(step.getByText(mark, { exact: true })).toBeVisible();
}

/** The field of Add wallet for any wallet, in the open step; the glass design opens it as a page of its own. */
async function anyWalletField(step: Locator): Promise<Locator> {
  const field = step.getByLabel(glassOn() ? 'Words, key or address' : 'Address, key, descriptor or recovery words');
  if (!glassOn() || (await field.count()) === 0) {
    await step.getByRole('button', { name: glassOn() ? /^Enter / : 'Enter' }).click();
  }
  return field;
}

/**
 * Add wallet › Enter, the text as the visitor types it, Continue. The glass design recognises the text while it is typed
 * and leads on only once it is recognised.
 */
export async function enterWallet(step: Locator, text: string): Promise<void> {
  const field = await anyWalletField(step);
  const proceed = step.getByRole('button', { name: 'Continue' });
  if (glassOn()) {
    await expect(proceed).toBeDisabled();
    await fillSecret(field, text);
    await expect(step.getByTestId('passkey-wallet-recognised')).toContainText('Recognised');
  } else await fillSecret(field, text);
  await proceed.click();
}

/**
 * Add wallet › Enter with a text the device refuses with `sentence`. The glass design says so when the field is left and
 * never leads on; without it Continue asks and stays on the field.
 */
export async function enterRefused(step: Locator, text: string, sentence: string): Promise<void> {
  const field = await anyWalletField(step);
  const proceed = step.getByRole('button', { name: 'Continue' });
  await fillSecret(field, text);
  if (glassOn()) {
    await expect(proceed).toBeDisabled();
    await field.blur();
  } else await proceed.click();
  await expect(step.getByRole('alert')).toHaveText(sentence);
  if (!glassOn()) return;
  await expect(proceed).toBeDisabled();
  await expect(step.getByTestId('passkey-wallet-recognised')).toHaveCount(0);
}

/** Add wallet in the open step, then the list again. */
export async function submitAdd(page: Page): Promise<void> {
  await walletsStep(page, 'Add wallet').getByRole('button', { name: 'Add wallet' }).click();
  await expect(page.getByRole('list', { name: 'Wallets' })).toBeVisible({ timeout: 30_000 });
}

/** The row of a wallet in the list. */
export function walletRow(page: Page, name: string) {
  return page.getByRole('list', { name: 'Wallets' }).getByRole('button').filter({ hasText: name });
}

/**
 * A new passkey wallet on the isolated loc build, every request of the page recorded: with the PRF authenticator, or with
 * `password` a password wallet of a passkey without PRF (with `keepUnlocked`, kept unlocked on this device). `origin`
 * is the page's origin, for example for the clipboard permissions.
 *
 * `on` is true while the app switch walletManagement (the switch set of the run, src/config/features/) and wallet-api's
 * feature of the same name are on, both recorded on the case. While the app switch is off this proves before it returns
 * that no group of Settings has an entry for the further wallets and that the page has asked wallet-api for no wallet
 * since it was opened; while wallet-api's feature is off, that wallet-api refuses the wallet list. A case goes on with
 * the further wallets only while `on` is true.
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
  const origin = await ensureLocalBuildPage(FURTHER_WALLETS_ENV);
  await openWalletAt(page, origin);
  if (password === undefined) await registerWallet(page, name);
  else await registerPasswordWallet(page, name, password, keepUnlocked);
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    'wallet-api in DEV to store the passkey',
    () => walletAccountOfCredential(credentialId, FURTHER_WALLETS_ENV),
    (row) => row !== undefined,
  );
  const app = followSwitch('walletManagement');
  if (!app) {
    await expectNoSettingsEntry(page, [/^Manage wallets/]);
    expect(requestsTo(sent, '/v1/wallet/wallets'), 'requests to the wallets routes').toEqual([]);
  }
  await expectWalletApiSideOff('walletManagement', FURTHER_WALLETS_ENV);
  const on = followWalletApiFeature(await walletApiFeatures(FURTHER_WALLETS_ENV), 'walletManagement') && app;
  return { walletAccountId: account!.wallet_account_id, sent, origin, on };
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

/**
 * No recorded request carries one of `secrets`. The report names the place of the secret in the list and how many
 * requests carried it, never the secret or a request, which would hold it.
 */
export function expectNotSent(sent: string[], secrets: string[]): void {
  secrets.forEach((secret, at) => {
    const carrying = sent.filter((request) => carries(request, secret)).length;
    expect(carrying, `requests that carried secret ${at + 1} of ${secrets.length}`).toBe(0);
  });
}
