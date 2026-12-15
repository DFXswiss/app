import { expect, type Page, type Request } from '@playwright/test';
import { followSwitch } from './feature-switches';
import {
  allowHostedNames,
  ensureLocalBuildPage,
  featurePair,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './hosted-wallet';
import {
  expectNoSettingsEntry,
  installPrfAuthenticator,
  registerPasswordWallet,
  registerWallet,
} from './passkey-wallet';
import { expectWalletApiSideOff } from './switch-off';
import { waitFor, walletAccountOfCredential, walletDb } from './wallet-api';

/**
 * The further wallets of the passkey wallet (switch walletManagement) as the specs that import this file reach them
 * (passkey-wallets.spec.ts, passkey-wallets-scan.spec.ts, passkey-wallets-recognition.spec.ts,
 * passkey-password-once.spec.ts and passkey-password-manager.spec.ts): a new passkey wallet, Settings › Manage wallets,
 * the list and what wallet-api stored. Nothing here plants a wallet; the tables are read only.
 *
 * Every spec that imports this file runs on the DEV build of the app (scripts/build.sh dev; with the switch set prd the STG pair, featurePair)
 * on http://localhost:3003 against wallet-api in its `dev` environment, as passkey-portfolio.spec.ts does: wallet-api's
 * `loc` environment keeps `walletManagement` off and has no way to switch it on. The DEV build calls dev.api.dfx.swiss,
 * which only a browser started with `FURTHER_WALLETS_BROWSER_ARGS` resolves, to tls-edge.
 */

/**
 * The build and wallet-api pair of these specs (fixtures/hosted-wallet.ts, featurePair): with the switch set `test` the
 * DEV pair, whose wallet-api has `walletManagement` on; with the switch set `prd` the STG pair, whose wallet-api runs
 * the switches of Production.
 */
export const FURTHER_WALLETS_ENV = featurePair();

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
  await expect(page.getByText('Do you already have a DFX wallet?')).toBeVisible({ timeout: 30_000 });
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

/**
 * A new passkey wallet on the build of FURTHER_WALLETS_ENV, every request of the page recorded: with the PRF
 * authenticator, or with `password` a password wallet of a passkey without PRF (with `keepUnlocked`, kept unlocked on
 * this device). `origin` is the page's origin, for example for the clipboard permissions. `on` is the position of the
 * switch walletManagement in the set of the run (fixtures/feature-switches.ts); while it is off the further wallets are
 * unreachable, which this proves before it returns: Settings has no Wallets entry, the page asks wallet-api for no
 * wallet, and wallet-api refuses the wallet list where its own switch is off. With `password` the case also follows
 * the switch passwordWallet: while it is off this proves the password wallet unreachable (expectNoPasswordWallet) and
 * returns `on` false with no account. A case goes on with the function only while `on` is true.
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
  if (password !== undefined && !followSwitch('passwordWallet')) {
    await expectNoPasswordWallet(page, name, sent);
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
  const on = followSwitch('walletManagement');
  if (!on) {
    await expectNoSettingsEntry(page, [/^Manage wallets/]);
    await expect(page.getByRole('dialog', { name: 'Wallets' })).toHaveCount(0);
    expect(sent.filter((request) => /^\w+ [^\n]*\/v1\/wallet\/wallets/.test(request))).toEqual([]);
    await expectWalletApiSideOff('walletManagement', FURTHER_WALLETS_ENV);
  }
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
