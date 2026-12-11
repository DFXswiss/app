import { expect, type Page, type Request } from '@playwright/test';
import {
  installAuthenticatorWithoutPrf,
  installPrfAuthenticator,
  openWallet,
  registerPasswordWallet,
  registerWallet,
} from './passkey-wallet';
import { waitFor, walletAccountOfCredential, walletDb } from './wallet-api';

/**
 * The further wallets of the passkey wallet (switch walletManagement) as passkey-wallets.spec.ts and
 * passkey-wallets-recognition.spec.ts reach them: a new passkey wallet, Settings › Manage wallets, the list and what
 * wallet-api stored. Nothing here plants a wallet; the tables are read only.
 */

export type AccountWallet = { id: string; kind: string; blockchain: string; descriptor: string | null };

/** The further wallets wallet-api keeps for the account, oldest first. */
export async function accountWallets(walletAccountId: string): Promise<AccountWallet[]> {
  return walletDb<AccountWallet>(
    `SELECT id::text, kind, blockchain, descriptor FROM account_wallet WHERE wallet_account_id = $1 ORDER BY created_at`,
    [walletAccountId],
  );
}

/** The fixed addresses of one wallet. */
export async function walletAddresses(walletId: string): Promise<string[]> {
  const rows = await walletDb<{ address: string }>(
    `SELECT address FROM account_wallet_address WHERE wallet_id = $1 ORDER BY chain NULLS FIRST, derivation_index`,
    [walletId],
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
 * A new passkey wallet, every request of the page recorded: with the PRF authenticator, or with `password` a password
 * wallet of a passkey without PRF (with `keepUnlocked`, kept unlocked on this device).
 */
export async function newWallet(
  page: Page,
  name: string,
  password?: string,
  keepUnlocked = false,
): Promise<{ walletAccountId: string; sent: string[] }> {
  const device =
    password === undefined ? await installPrfAuthenticator(page) : await installAuthenticatorWithoutPrf(page);
  const sent = recordRequests(page);
  await openWallet(page);
  if (password === undefined) await registerWallet(page, name);
  else await registerPasswordWallet(page, name, password, keepUnlocked);
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    'wallet-api to store the passkey',
    () => walletAccountOfCredential(credentialId),
    (row) => row !== undefined,
  );
  return { walletAccountId: account!.wallet_account_id, sent };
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
