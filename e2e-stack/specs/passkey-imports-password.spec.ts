/**
 * Imported wallets of a password account against the real wallet-api (M-03 part B; CONTRIBUTING.md, "Password wallets
 * are equal to PRF wallets"): the real frontend, wallet-api with its own Postgres and sync service, and the Bitcoin
 * regtest chain. The device is the Chromium virtual authenticator without PRF (fixtures/passkey-wallet.ts,
 * `prf: false`), so the app opens the wallet as a password account and the password key (a `passphrase` slot) takes
 * the role the passkey's PRF slot key has for an account with PRF.
 *
 * The case runs on the isolated loc build and wallet-api pair featureLocPair() picks from the switch set of the run (fixtures/hosted-
 * wallet.ts; compose.yml, "The isolated loc build on DEV's wallet-api profile"), as passkey-wallets.spec.ts does, and follows the app switches
 * `passwordWallet` and `walletSeedImport` of the set. It needs wallet-api's feature `passwordWallet`: the first case
 * reads its position in the pair at runtime (walletApiFeatures()) and, where it is off, proves wallet-api's refusal.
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
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import { expectPasswordAccountRefused, recordPasswordAnswers } from './fixtures/further-wallets';
import {
  allowHostedNames,
  ensureLocalBuildPage,
  featureLocPair,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './fixtures/hosted-wallet';
import {
  expectDesk,
  expectNoSettingsEntry,
  installPrfAuthenticator,
  openSettingsGroup,
} from './fixtures/passkey-wallet';
import { expectWalletApiSideOff, recordRequests } from './fixtures/switch-off';
import {
  setPriceMockMode,
  setWalletApiReachable,
  waitFor,
  walletAccountOfCredential,
  walletApiFeatures,
  walletApiGet,
  walletDb,
} from './fixtures/wallet-api';

/**
 * The build and wallet-api pair of this case: featureLocPair() (fixtures/hosted-wallet.ts) picks it from the switch set of
 * the run, and the case reads the position of wallet-api's feature `passwordWallet` in that pair at runtime
 * (walletApiFeatures()), never from a copy.
 */
const ENV = featureLocPair();
const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'staple battery horse 2';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build of the pair calls its
// local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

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
    await allowHostedNames(page);
    const device = await installPrfAuthenticator(page, { prf: false });
    const seedRequests = recordRequests(page, ['/v1/wallet/seed']);
    const passwordAnswers = recordPasswordAnswers(page);
    const origin = await ensureLocalBuildPage(ENV);
    await openWalletAt(page, origin);

    // A new wallet with a passkey without PRF: the app asks for a password and keeps the wallet unlocked on this device.
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page.getByLabel('Wallet name').fill('E2E password imports');
    await page.getByRole('button', { name: 'Create wallet' }).click();
    // Switch passwordWallet off: a passkey without PRF holds no wallet. The registration ends on the old answer, shows no
    // password step, asks wallet-api for no password account, and wallet-api refuses the seed where its own switch is off.
    if (!followSwitch('passwordWallet')) {
      await expect(page.getByRole('alert')).toHaveText('This passkey cannot hold a wallet on this device.', {
        timeout: 30_000,
      });
      await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
      expect(seedRequests, 'requests to the seed route').toEqual([]);
      await expectWalletApiSideOff('passwordWallet', ENV);
      return;
    }
    // The app offers the password wallet; the pair's wallet-api feature passwordWallet, read here, decides whether a
    // password account can be made: off, wallet-api refuses it.
    if (!followWalletApiFeature(await walletApiFeatures(ENV), 'passwordWallet')) {
      await expectPasswordAccountRefused(page, passwordAnswers, ENV, PASSWORD);
      return;
    }
    await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel(/^Keep the wallet unlocked on this device/)).toBeChecked();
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
      return;
    }

    // The import is added with the password key in memory, as after a PRF sign-in with the passkey's slot key.
    const words = randomMnemonic();
    const name = 'E2E password savings';
    let sheet = await openImportsSheet(page);
    await sheet.getByRole('button', { name: 'Add existing wallet' }).click();
    await sheet.getByLabel('Recovery words').fill(words);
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
    for (const plain of [
      ...words.split(' ').filter((word) => word.length >= 4),
      name,
      regtestReceiveAddress(words, 0),
    ]) {
      expect(bytes.includes(plain), `the ciphertext holds "${plain}" as plaintext`).toBe(false);
    }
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
