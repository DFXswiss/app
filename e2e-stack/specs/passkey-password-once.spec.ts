/**
 * A password account enters its password once for its further wallets and its imported wallets, against the real
 * wallet-api (CONTRIBUTING.md, "Password wallets are equal to PRF wallets"): the real frontend, wallet-api with its own
 * Postgres and its sync service, and the Bitcoin regtest chain. The device is the Chromium virtual authenticator without
 * PRF (fixtures/passkey-wallet.ts, `prf: false`), so the app opens the wallet as a password account.
 *
 * A sign-in with the key this device kept ("Keep the wallet unlocked") opens the seed but holds no password key: both
 * the further wallets (switch walletManagement) and the imported wallets (switch walletSeedImport) need it. The password
 * entered on either screen brings the key back for both (wallet-client.ts, shareKeyWithImports and
 * shareKeyWithWallets), so the other screen does not ask again:
 * - the password entered in the Wallets sheet to add a recognised private key, then Imported wallets opens without a
 *   password step;
 * - the password entered in Imported wallets, then the Wallets list shows the name of a key without a prompt.
 *
 * Both cases follow the password wallet on both sides (passwordWalletOn), then the two switches in the switch set of the
 * run (src/config/features/): while one is off, the settings show no entry of it, and the case ends there. While both are
 * on and the wallet-api of the run has its feature `walletManagement` off, no key can be added: the case proves that the
 * Wallets sheet says so and lists nothing, and ends there.
 *
 * The cases run on the isolated loc build of the app (compose.yml frontend-locdev: built for the local API
 * http://localhost:3015, the switch set of the run) on http://localhost:3005 against wallet-api in DEV, as
 * passkey-wallets.spec.ts and passkey-imports-password.spec.ts do (fixtures/further-wallets.ts).
 *
 * Owns no route: both sheets belong to the /wallet desk, whose routes auth.spec.ts claims (registry/auth-account.ts).
 *
 * What the tests plant: nothing in wallet-api. The private key is made here (fixtures/bip84.ts). Every request the page
 * sends is recorded; none may carry the password, the key or its name.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { randomRegtestWif } from './fixtures/bip84';
import {
  accountWallets,
  carries,
  FURTHER_WALLETS_BROWSER_ARGS,
  FURTHER_WALLETS_ENV as ENV,
  newWallet,
  openWallets,
  submitAdd,
  walletRow,
} from './fixtures/further-wallets';
import { followSwitch } from './fixtures/follow-switch';
import { expectNoSettingsEntry, loginWallet, openSettingsGroup } from './fixtures/passkey-wallet';
import { passwordWalletOn, walletApiFeatureOn } from './fixtures/password-wallet';
import { setPriceMockMode, setWalletApiReachable, waitFor, walletApiGet } from './fixtures/wallet-api';

// The launch arguments of the further-wallets specs (fixtures/further-wallets.ts); the isolated loc build calls its
// local API http://localhost:3015.
test.use({ launchOptions: { args: [...FURTHER_WALLETS_BROWSER_ARGS] } });

const IMPORTS_PASSWORD_STEP = 'Enter your password to open your imported wallets.';
const NAME_WAITS = 'Enter the password to show its name';

/** Sign out, then the passkey sign-in: the wallet opens with the key this device kept, without the password. */
async function signInWithKeptKey(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Help');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible({ timeout: 30_000 });
  await loginWallet(page);
  await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);
}

/** Settings › Manage wallets › Add wallet, Enter, the private key, its name. */
async function enterKey(page: Page, wif: string, name: string): Promise<Locator> {
  await openWallets(page);
  await page.getByRole('button', { name: 'Add wallet' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add wallet' });
  await sheet.getByRole('button', { name: 'Enter' }).click();
  await sheet.getByLabel('Address, key, descriptor or recovery words').fill(wif);
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await expect(sheet.getByText('Can send')).toBeVisible();
  await sheet.getByLabel('Name').fill(name);
  return sheet;
}

/** Closes the Wallets sheet. */
async function closeWallets(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Wallets' })).toBeHidden();
}

/** Settings › Imported wallets. */
async function openImports(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Security');
  await page.getByRole('button', { name: /^Imported wallets/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Imported wallets' });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Closes the imports sheet with its own Close button (the one under its content). */
async function closeImports(sheet: Locator): Promise<void> {
  await sheet.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(sheet).toBeHidden();
}

function expectNotSent(sent: string[], secrets: string[]): void {
  for (const secret of secrets) {
    expect(
      sent.filter((request) => carries(request, secret)),
      `a request carried ${secret.slice(0, 6)}…`,
    ).toEqual([]);
  }
}

/**
 * Whether the run has both screens (switches walletManagement and walletSeedImport); proves the absence of one it lacks.
 * With both, the case needs wallet-api's walletManagement to store a key: while that is off, wallet-api refuses the list
 * and the Wallets sheet says the wallets are not available.
 */
async function bothScreensOn(page: Page): Promise<boolean> {
  const absent = [
    ...(followSwitch('walletManagement') ? [] : [/^Manage wallets/]),
    ...(followSwitch('walletSeedImport') ? [] : [/^Imported wallets/]),
  ];
  if (absent.length > 0) {
    await expectNoSettingsEntry(page, absent);
    return false;
  }
  if (await walletApiFeatureOn('walletManagement')) return true;
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /^Manage wallets/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Wallets' });
  await expect(sheet.getByRole('alert')).toHaveText('Further wallets are not available yet.', { timeout: 30_000 });
  await expect(sheet.getByRole('list', { name: 'Wallets' })).toHaveCount(0);
  return false;
}

test.describe('Passkey wallet: a password account enters its password once', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    await setPriceMockMode('ok');
  });

  test('wallet-api in DEV guards the password wallet and the further wallets as its config says', async () => {
    // Each route checks its feature first (403 WalletFeatureDisabled while it is off); without a session it answers 401
    // only while the feature is on.
    for (const [feature, route] of [
      ['passwordWallet', '/v1/wallet/seed'],
      ['walletManagement', '/v1/wallet/wallets'],
    ]) {
      const on = await walletApiFeatureOn(feature);
      const answer = await walletApiGet(route, ENV);
      expect(answer.status, route).toBe(on ? 401 : 403);
      const code = (answer.body as { code?: string }).code;
      if (on) expect(code, route).not.toBe('WalletFeatureDisabled');
      else expect(code, route).toBe('WalletFeatureDisabled');
    }
  });

  test('the password entered in Wallets to add a key also opens Imported wallets', async ({ page }) => {
    test.setTimeout(300_000);
    if (!(await passwordWalletOn(page))) return;
    const password = `E2E password ${Date.now()}`;
    const name = `Once key ${Date.now()}`;
    const { walletAccountId, sent } = await newWallet(page, 'E2E password once wallets', password, true);
    if (!(await bothScreensOn(page))) return;
    await signInWithKeptKey(page);

    // Adding a key asks for the password in place: the session holds no password key.
    const key = randomRegtestWif();
    const sheet = await enterKey(page, key.wif, name);
    await sheet.getByRole('button', { name: 'Add wallet' }).click();
    await expect(
      sheet.getByText('Enter the password of this wallet. The key or recovery words are encrypted with it.'),
    ).toBeVisible({ timeout: 30_000 });
    await sheet.getByLabel('Password', { exact: true }).fill(password);
    await sheet.getByRole('button', { name: 'Unlock' }).click();
    await expect(walletRow(page, name)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('list', { name: 'Wallets' })).not.toContainText(NAME_WAITS);
    const [stored] = await waitFor(
      'the private-key wallet added after the password',
      () => accountWallets(walletAccountId),
      (rows) => rows.length === 1,
    );
    expect(stored.kind).toBe('private-key');
    await closeWallets(page);

    // Imported wallets opens with the same key: no password step.
    const imports = await openImports(page);
    await expect(imports.getByRole('button', { name: 'Add existing wallet' })).toBeVisible({ timeout: 30_000 });
    await expect(imports.getByText(IMPORTS_PASSWORD_STEP)).toHaveCount(0);
    await expect(imports.getByLabel('Password', { exact: true })).toHaveCount(0);
    await closeImports(imports);

    expectNotSent(sent, [password, key.wif, key.privateKeyHex, name]);
  });

  test('the password entered in Imported wallets also shows the names in Wallets', async ({ page }) => {
    test.setTimeout(300_000);
    if (!(await passwordWalletOn(page))) return;
    const password = `E2E password ${Date.now()}`;
    const name = `Once name ${Date.now()}`;
    const { walletAccountId, sent } = await newWallet(page, 'E2E password once imports', password, true);
    if (!(await bothScreensOn(page))) return;

    // A key added while the session still holds the password key (right after the password was set): no prompt.
    const key = randomRegtestWif();
    await enterKey(page, key.wif, name);
    await submitAdd(page);
    await expect(walletRow(page, name)).toBeVisible();
    await waitFor(
      'the private-key wallet',
      () => accountWallets(walletAccountId),
      (rows) => rows.length === 1,
    );
    await closeWallets(page);
    await signInWithKeptKey(page);

    // Imported wallets asks for the password once.
    const imports = await openImports(page);
    await expect(imports.getByText(IMPORTS_PASSWORD_STEP)).toBeVisible({ timeout: 30_000 });
    await imports.getByLabel('Password', { exact: true }).fill(password);
    await imports.getByRole('button', { name: 'Unlock' }).click();
    await expect(imports.getByRole('button', { name: 'Add existing wallet' })).toBeVisible({ timeout: 60_000 });
    await closeImports(imports);

    // Wallets shows the key's name with the same key: no prompt, no Enter password.
    await openWallets(page);
    const list = page.getByRole('list', { name: 'Wallets' });
    await expect(walletRow(page, name)).toBeVisible({ timeout: 60_000 });
    await expect(list).not.toContainText(NAME_WAITS);
    await expect(list).not.toContainText('Not readable');
    await expect(
      page.getByRole('dialog', { name: 'Wallets' }).getByRole('button', { name: 'Enter password' }),
    ).toHaveCount(0);

    expectNotSent(sent, [password, key.wif, key.privateKeyHex, name]);
  });
});
