/**
 * The password of a password wallet belongs to that wallet in the browser's password manager, against the real
 * wallet-api (CONTRIBUTING.md, "Password wallets are equal to PRF wallets"): the real frontend, the wallet-api of the
 * feature pair with its own Postgres, and the Chromium virtual authenticator without PRF (fixtures/passkey-wallet.ts, `prf: false`), so
 * the app opens the wallet as a password account.
 *
 * Chrome saves a password together with the username field next to it. Without one it guessed, and offered to update
 * an unrelated saved login of this origin (the address of a command-line login) with the wallet password. The visitor
 * sets the password, signs out and unlocks the wallet again; both steps carry the same read-only username field
 * "DFX Wallet <wallet-api account>" before the password field, hidden from the eye but present in the page.
 *
 * The case runs on the isolated loc build and wallet-api pair featureLocPair() picks from the switch set of the run, as
 * passkey-password-once.spec.ts does (fixtures/further-wallets.ts); it needs wallet-api's feature `passwordWallet`, whose
 * position in that pair is read at runtime (walletApiFeatures()). It follows the app switch passwordWallet in the switch
 * set of the run.
 *
 * Owns no route: the password steps belong to the /wallet login, whose routes auth.spec.ts claims
 * (registry/auth-account.ts).
 *
 * What the test plants: nothing. wallet-api's tables are read only, for the account the passkey registered.
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import {
  expectPasswordAccountRefused,
  FURTHER_WALLETS_BROWSER_ARGS,
  FURTHER_WALLETS_ENV as ENV,
  recordPasswordAnswers,
} from './fixtures/further-wallets';
import { allowHostedNames, ensureLocalBuildPage, openWalletAt } from './fixtures/hosted-wallet';
import { expectDesk, installPrfAuthenticator, openSettingsGroup } from './fixtures/passkey-wallet';
import { expectWalletApiSideOff, recordRequests } from './fixtures/switch-off';
import {
  setPriceMockMode,
  setWalletApiReachable,
  waitFor,
  walletAccountOfCredential,
  walletApiFeatures,
} from './fixtures/wallet-api';

// The isolated loc build of the pair calls its local API; a browser with these arguments also resolves the hosted names
// to tls-edge.
test.use({ launchOptions: { args: [...FURTHER_WALLETS_BROWSER_ARGS] } });

/** The username field of the password step: what the password manager saves the password under. */
async function expectUsername(page: Page, value: string): Promise<void> {
  const usernames = page.locator('input[autocomplete="username"]');
  await expect(usernames).toHaveCount(1);
  const username = usernames.first();
  await expect(username).toHaveValue(value);
  await expect(username).toHaveAttribute('type', 'text');
  await expect(username).toHaveAttribute('readonly', '');
  // In the page for the password manager, not for the eye: a field with display:none is skipped by some managers.
  expect(await username.evaluate((field) => getComputedStyle(field).display)).not.toBe('none');
  const box = await username.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeLessThanOrEqual(1);
  expect(box!.height).toBeLessThanOrEqual(1);
  await expect(username).toHaveAttribute('aria-hidden', 'true');
  await expect(username).toHaveAttribute('tabindex', '-1');
  // It comes before the password field, where a password manager looks for the username.
  const precedes = await username.evaluate((field) => {
    const password = document.querySelector('input[type="password"]');
    return password !== null && Boolean(field.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(precedes).toBe(true);
}

test.describe('Passkey wallet: the password belongs to this wallet in the password manager', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    await setPriceMockMode('ok');
  });

  test('the set and the unlock step name the same wallet account as username', async ({ page }) => {
    test.setTimeout(300_000);
    const password = `E2E password ${Date.now()}`;

    await allowHostedNames(page);
    const device = await installPrfAuthenticator(page, { prf: false });
    const seedRequests = recordRequests(page, ['/v1/wallet/seed']);
    const passwordAnswers = recordPasswordAnswers(page);
    const origin = await ensureLocalBuildPage(ENV);
    await openWalletAt(page, origin);

    // A new wallet with a passkey without PRF: the password step follows.
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page.getByLabel('Wallet name').fill('E2E password manager');
    await page.getByRole('button', { name: 'Create wallet' }).click();
    // Switch passwordWallet off (in the set of the run): a passkey without PRF holds no wallet. The registration ends on
    // the old answer, shows no password step, asks wallet-api for no password account, and wallet-api refuses the seed
    // where its own switch is off (as passkey-imports-password.spec.ts proves it).
    if (!followSwitch('passwordWallet')) {
      await expect(page.getByRole('alert')).toHaveText('This passkey cannot hold a wallet on this device.', {
        timeout: 30_000,
      });
      await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toHaveCount(0);
      expect(seedRequests, 'requests to the seed route').toEqual([]);
      await expectWalletApiSideOff('passwordWallet', ENV);
      return;
    }
    // The app offers the password wallet; the pair's wallet-api feature passwordWallet, read here, decides whether a
    // password account can be made: off, wallet-api refuses it.
    if (!followWalletApiFeature(await walletApiFeatures(ENV), 'passwordWallet')) {
      await expectPasswordAccountRefused(page, passwordAnswers, ENV, password);
      return;
    }
    await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toBeVisible({ timeout: 30_000 });

    const credentialId = await device.onlyCredentialId();
    const account = await waitFor(
      `wallet-api ${ENV} to store the passkey`,
      () => walletAccountOfCredential(credentialId, ENV),
      (row) => row !== undefined,
    );
    const username = `DFX Wallet ${account!.wallet_account_id}`;
    await expectUsername(page, username);
    await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('autocomplete', 'new-password');

    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password').fill(password);
    await page.getByRole('checkbox').uncheck();
    await page.getByRole('button', { name: 'Set password' }).click();
    await expectDesk(page);

    // Sign out and in again: this device kept no key, so the unlock step asks for the password of the same wallet.
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible({ timeout: 30_000 });
    await expectUsername(page, username);
    await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('autocomplete', 'current-password');

    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expectDesk(page);
  });
});
