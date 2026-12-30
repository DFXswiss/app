import { expect, type Page, type Request } from '@playwright/test';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './hosted-wallet';
import { followSwitch, followWalletApiFeature } from './follow-switch';
import {
  expectNoSettingsEntry,
  installPrfAuthenticator,
  registerPasswordWallet,
  registerWallet,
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

/** The recorded requests whose path is `path` or lies below it. */
export function requestsTo(sent: readonly string[], path: string): string[] {
  return sent
    .map((request) => request.split('\n', 1)[0])
    .filter((line) => {
      const { pathname } = new URL(line.slice(line.indexOf(' ') + 1));
      return pathname === path || pathname.startsWith(`${path}/`);
    });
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
