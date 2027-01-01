/**
 * Imported wallets of a password account against the real wallet-api (M-03 part B; CONTRIBUTING.md, "Password wallets
 * are equal to PRF wallets"): the real frontend, wallet-api with its own Postgres and sync service, and the Bitcoin
 * regtest chain. The device is the Chromium virtual authenticator without PRF (fixtures/passkey-wallet.ts,
 * `prf: false`), so the app opens the wallet as a password account and the password key (a `passphrase` slot) takes
 * the role the passkey's PRF slot key has for an account with PRF.
 *
 * The cases run on the isolated loc build of the app (compose.yml frontend-locdev, built with the switch set of the run)
 * on http://localhost:3005 against wallet-api of DEV's profile (wallet-api-locdev) behind front-api-locdev (compose.yml,
 * "The isolated loc build on DEV's wallet-api profile"), as passkey-wallets.spec.ts does. They never skip and follow, each
 * recorded on the case, the app switches `passwordWallet` and `walletSeedImport` of the switch set of the run and
 * wallet-api's feature `passwordWallet`, read at runtime from its GET /v1/wallet/config. While the password wallet is off
 * on one side, a passkey without PRF holds no wallet (passwordWalletOn of fixtures/password-wallet.ts); while
 * `walletSeedImport` is off, the password account opens and its settings offer no imports.
 *
 * Owns no route: the imports live in a sheet of the /wallet desk (Settings › Imported wallets), whose routes
 * auth.spec.ts claims (registry/auth-account.ts).
 *
 * Covered: a password account sets its password, adds an import, which wallet-api stores only as ciphertext with one
 * `passphrase` slot; a new sign-in opens the wallet from this device ("Keep the wallet unlocked"), which keeps no
 * password key, so the imports screen asks for the password, refuses a wrong one and opens the import with the right
 * one; a password change re-wraps the import, the open session opens it with the new key, and after the next sign-in
 * only the new password opens it.
 *
 * What the tests plant: nothing in wallet-api. The recovery words are made in the test (fixtures/bip84.ts), and the
 * address the screen shows is checked against the address the test derives from those words itself. Outcomes are
 * checked on the screen first, then in wallet-api's tables. After the test its imports are deleted in wallet-api's
 * database, so the sync service is not left with their addresses (afterEach).
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { randomMnemonic, regtestReceiveAddress } from './fixtures/bip84';
import { followSwitch, followWalletApiFeature } from './fixtures/follow-switch';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  expectDesk,
  expectNoSettingsEntry,
  installPrfAuthenticator,
  openSettingsGroup,
  showChoice,
} from './fixtures/passkey-wallet';
import { passwordWalletOn } from './fixtures/password-wallet';
import { recordRequests } from './fixtures/switch-off';
import { KEEP_UNLOCKED, SET_HEADING, WALLET_NAME } from './fixtures/wallet-texts';
import {
  setPriceMockMode,
  setWalletApiReachable,
  waitFor,
  walletAccountOfCredential,
  walletApiFeatures,
  walletApiGet,
  walletDb,
} from './fixtures/wallet-api';
import { fillSecret, NO_RECORDING } from './fixtures/no-recording';

/**
 * The isolated loc build on DEV's wallet-api profile, in both switch sets: the position of wallet-api's feature
 * `passwordWallet` is read at runtime (walletApiFeatures), never assumed.
 */
const ENV = 'locdev';
const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'staple battery horse 2';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build of the pair calls its
// local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });
test.use(NO_RECORDING);

/** Settings › Imported wallets; returns the sheet, whatever it shows first. */
async function openImportsSheet(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Security');
  await page.getByRole('button', { name: /^Imported wallets/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Imported wallets' });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Closes the sheet with its own Close button (the one under its content). */
async function closeSheet(sheet: Locator): Promise<void> {
  await sheet.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(sheet).toBeHidden();
}

/** Settings › Sign out, then Log in with the passkey of the device: the wallet opens from this device. */
async function signInAgain(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Help');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Log in' }).click();
  // "Keep the wallet unlocked" was ticked: no password step, the desk opens.
  await expectDesk(page);
}

/** The password step of the imports screen: enters `password` and presses Unlock. */
async function unlockImports(sheet: Locator, password: string): Promise<void> {
  await expect(sheet.getByText('Enter your password to open your imported wallets.')).toBeVisible({ timeout: 30_000 });
  await sheet.getByLabel('Password', { exact: true }).fill(password);
  await sheet.getByRole('button', { name: 'Unlock' }).click();
}

type StoredImport = { id: string; purpose: string; format_version: number; alg: string; ciphertext: Buffer };

async function importsOfAccount(walletAccountId: string): Promise<StoredImport[]> {
  return walletDb<StoredImport>(
    `SELECT id, purpose, format_version, alg, ciphertext FROM encrypted_secret
      WHERE wallet_account_id = $1 AND purpose = 'imported-seed' ORDER BY created_at`,
    [walletAccountId],
    ENV,
  );
}

async function slotsOfImport(importId: string): Promise<{ kind: string; credential_id: string | null }[]> {
  return walletDb(
    `SELECT kind, credential_id FROM encrypted_secret_slot WHERE encrypted_secret_id = $1`,
    [importId],
    ENV,
  );
}

/** Waits until the sync service watches the addresses of the import's descriptors and has read each of them. */
async function waitForImportSynced(importId: string, timeoutMs = 300_000): Promise<void> {
  await waitFor(
    `the sync service ${ENV} to read the addresses of the import`,
    async () => {
      const [row] = await walletDb<{ watched: number; unread: number }>(
        `SELECT count(*)::int AS watched, count(*) FILTER (WHERE w.synced_at IS NULL)::int AS unread
           FROM btc_watched_address w JOIN btc_wallet_descriptor d ON d.id = w.descriptor_id
          WHERE d.encrypted_secret_id = $1`,
        [importId],
        ENV,
      );
      return row;
    },
    (row) => row.watched > 0 && row.unread === 0,
    timeoutMs,
  );
}

/** The accounts the running test created; their imports are cleared after it (see afterEach). */
const accountsOfTest = new Set<string>();

test.describe('Imported wallets of a password account', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    await setPriceMockMode('ok');
  });

  // Each import gives the sync service 160 addresses to read; they are deleted with the import after the test, so the
  // later specs on the pair's wallet-api do not wait for them. Deleting an import deletes its slots, descriptors and
  // watched addresses.
  test.afterEach(async () => {
    const accounts = [...accountsOfTest];
    accountsOfTest.clear();
    if (accounts.length > 0) {
      await walletDb(
        `DELETE FROM encrypted_secret WHERE wallet_account_id = ANY($1::uuid[]) AND purpose = 'imported-seed'`,
        [accounts],
        ENV,
      );
    }
  });

  test('wallet-api of the pair answers the password wallet in the position it runs', async () => {
    // The seed route checks its switch first (403 WalletFeatureDisabled when off); without a session it answers 401
    // only while the switch is on.
    const on = followWalletApiFeature(await walletApiFeatures(ENV), 'passwordWallet');
    const answer = await walletApiGet('/v1/wallet/seed', ENV);
    expect((answer.body as { code?: string }).code).toBe(on ? 'SessionRequired' : 'WalletFeatureDisabled');
    expect(answer.status).toBe(on ? 401 : 403);
  });

  test('a password account opens its import with the password key, also after a device unlock and a password change', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    // Off on one side, a passkey without PRF holds no wallet: proven here, and the case ends.
    if (!(await passwordWalletOn(page, 'E2E password imports'))) return;
    await allowHostedNames(page);
    const device = await installPrfAuthenticator(page, { prf: false });
    const importRequests = recordRequests(page, ['/v1/wallet/imported-seeds']);
    const origin = await ensureLocalBuildPage(ENV);
    await openWalletAt(page, origin);

    // A new wallet with a passkey without PRF: the app asks for a password and keeps the wallet unlocked on this device.
    await showChoice(page);
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page.getByLabel(WALLET_NAME).fill('E2E password imports');
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(page.getByRole('heading', { name: SET_HEADING })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel(KEEP_UNLOCKED)).toBeChecked();
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Confirm password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Set password' }).click();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 60_000 });
    await expectDesk(page);
    const credentialId = await device.onlyCredentialId();
    const account = await waitFor(
      `wallet-api ${ENV} to store the passkey`,
      () => walletAccountOfCredential(credentialId, ENV),
      (row) => row !== undefined,
    );
    const walletAccountId = account!.wallet_account_id;
    accountsOfTest.add(walletAccountId);
    // wallet-api keeps the seed of this account under the password.
    const [seed] = await walletDb<{ seed_protection: string }>(
      `SELECT seed_protection FROM wallet_account WHERE id = $1`,
      [walletAccountId],
      ENV,
    );
    expect(seed.seed_protection).toBe('password');
    // Switch walletSeedImport off: the password account opens, and its imports are unreachable.
    if (!followSwitch('walletSeedImport')) {
      await expectNoSettingsEntry(page, [/^Imported wallets/]);
      await expect(page.getByRole('dialog', { name: 'Imported wallets' })).toHaveCount(0);
      expect(importRequests, 'requests to the imported-seed routes').toEqual([]);
      return;
    }

    // The import is added with the password key in memory, as after a PRF sign-in with the passkey's slot key.
    const words = randomMnemonic();
    const name = 'E2E password savings';
    let sheet = await openImportsSheet(page);
    await sheet.getByRole('button', { name: 'Add existing wallet' }).click();
    await fillSecret(sheet.getByLabel('Recovery words'), words);
    const preview = sheet.locator('p', { hasText: 'First address' }).locator('b');
    await expect(preview).toHaveText(regtestReceiveAddress(words, 0), { timeout: 30_000 });
    // The note names the factor of this account.
    await expect(sheet.getByText(/If you forget your password, DFX cannot open this wallet any more/)).toBeVisible();
    await sheet.getByLabel('Name', { exact: true }).fill(name);
    await sheet.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(sheet.getByRole('button', { name, exact: true })).toBeVisible({ timeout: 60_000 });

    // wallet-api holds one ciphertext and one passphrase slot, which names no passkey; no word, no name and no
    // address is in it as plaintext.
    const [stored] = await importsOfAccount(walletAccountId);
    expect(stored).toMatchObject({ purpose: 'imported-seed', format_version: 1, alg: 'A256GCM' });
    const bytes = stored.ciphertext.toString('latin1');
    const secrets = [...words.split(' ').filter((word) => word.length >= 4), name, regtestReceiveAddress(words, 0)];
    const readable = secrets.filter((plain) => bytes.includes(plain)).length;
    expect(readable, 'words, name and address the ciphertext holds as plaintext').toBe(0);
    expect(await slotsOfImport(stored.id)).toEqual([{ kind: 'passphrase', credential_id: null }]);
    await waitForImportSynced(stored.id);
    await closeSheet(sheet);

    // Signed in again, the wallet opens from this device without the password, and so without the password key: the
    // imports screen asks for it instead of refusing, and refuses a wrong one.
    await signInAgain(page);
    sheet = await openImportsSheet(page);
    await expect(sheet.getByText('This passkey cannot open imported wallets.')).toHaveCount(0);
    await unlockImports(sheet, 'not the password 0');
    await expect(sheet.getByRole('alert')).toHaveText('This password is not correct.', { timeout: 30_000 });
    await unlockImports(sheet, PASSWORD);
    await sheet.getByRole('button', { name, exact: true }).click({ timeout: 60_000 });
    await expect(sheet.getByRole('heading', { level: 3, name })).toBeVisible({ timeout: 60_000 });
    const receive = sheet.getByRole('heading', { level: 4, name: 'Receive' }).locator('xpath=following-sibling::p[1]');
    await expect(receive).toHaveText(regtestReceiveAddress(words, 0), { timeout: 60_000 });
    await sheet.getByRole('button', { name: 'Back' }).click();
    await closeSheet(sheet);

    // A password change (with the passkey step-up) re-wraps the import; the open session opens it with the new key.
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Security');
    await page.getByRole('button', { name: 'Change password' }).click();
    const change = page.getByRole('dialog', { name: 'Change password' });
    await change.getByLabel('Current password').fill(PASSWORD);
    await change.getByLabel('New password').fill(NEW_PASSWORD);
    await change.getByLabel('Confirm password').fill(NEW_PASSWORD);
    await change.getByRole('button', { name: 'Change password' }).click();
    await expect(change.getByText('The password was changed.')).toBeVisible({ timeout: 60_000 });
    await change.getByRole('button', { name: 'Close' }).last().click();
    await expect(change).toBeHidden();
    sheet = await openImportsSheet(page);
    await expect(sheet.getByRole('button', { name, exact: true })).toBeVisible({ timeout: 60_000 });
    // Still one passphrase slot: wallet-api re-wrapped it, it did not add one.
    expect(await slotsOfImport(stored.id)).toEqual([{ kind: 'passphrase', credential_id: null }]);
    await closeSheet(sheet);

    // After the next sign-in only the new password opens the import.
    await signInAgain(page);
    sheet = await openImportsSheet(page);
    await unlockImports(sheet, PASSWORD);
    await expect(sheet.getByRole('alert')).toHaveText('This password is not correct.', { timeout: 30_000 });
    await unlockImports(sheet, NEW_PASSWORD);
    await expect(sheet.getByRole('button', { name, exact: true })).toBeVisible({ timeout: 60_000 });
  });
});
