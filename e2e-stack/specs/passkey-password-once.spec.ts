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
 * The cases run on the build and wallet-api pair featurePair() picks from the switch set of the run, as
 * passkey-wallets.spec.ts and passkey-imports-password.spec.ts do (fixtures/further-wallets.ts), not on the loc app;
 * they need wallet-api's features `walletManagement` and `passwordWallet`, whose position in the pair is read at runtime
 * (walletApiFeatures()). Both cases follow walletManagement, the app switch and wallet-api's feature (newWallet), and
 * walletSeedImport in the switch set of the run: while one is off the case proves its entry absent or wallet-api's
 * refusal and ends.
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
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import { expectNoSettingsEntry, loginWallet, openSettingsGroup } from './fixtures/passkey-wallet';
import { expectWalletApiSideOff } from './fixtures/switch-off';
import {
  setPriceMockMode,
  setWalletApiReachable,
  waitFor,
  walletApiFeatures,
  walletApiGet,
} from './fixtures/wallet-api';

// The build of the pair calls its API host (dev.api.dfx.swiss or stg.api.dfx.swiss), which only a browser with these
// arguments resolves, to tls-edge.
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

/**
 * The switch walletSeedImport in the set of the run (fixtures/feature-switches.ts); both cases need it besides
 * walletManagement (newWallet). While it is off Settings shows no Imported wallets entry, which passkey-imports.spec.ts
 * proves with the rest of the off position; the case ends here.
 */
async function seedImportOn(page: Page): Promise<boolean> {
  if (followSwitch('walletSeedImport')) return true;
  await expectNoSettingsEntry(page, [/^Imported wallets/]);
  return false;
}

function expectNotSent(sent: string[], secrets: string[]): void {
  for (const secret of secrets) {
    expect(
      sent.filter((request) => carries(request, secret)),
      `a request carried ${secret.slice(0, 6)}…`,
    ).toEqual([]);
  }
}

test.describe('Passkey wallet: a password account enters its password once', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    await setPriceMockMode('ok');
  });

  test('wallet-api of the pair answers the password wallet and the further wallets in the position it runs', async () => {
    // Each route checks its switch first (403 WalletFeatureDisabled when off); without a session it answers 401 only
    // while the switch is on.
    const features = await walletApiFeatures(ENV);
    for (const [feature, appSwitch, route] of [
      ['passwordWallet', 'passwordWallet', '/v1/wallet/seed'],
      ['walletManagement', 'walletManagement', '/v1/wallet/wallets'],
    ] as const) {
      if (!followWalletApiFeature(features, feature)) {
        await expectWalletApiSideOff(appSwitch, ENV);
        continue;
      }
      const answer = await walletApiGet(route, ENV);
      expect((answer.body as { code?: string }).code, route).toBe('SessionRequired');
      expect(answer.status, route).toBe(401);
    }
  });

  test('the password entered in Wallets to add a key also opens Imported wallets', async ({ page }) => {
    test.setTimeout(300_000);
    const password = `E2E password ${Date.now()}`;
    const name = `Once key ${Date.now()}`;
    const { walletAccountId, sent, on } = await newWallet(page, 'E2E password once wallets', password, true);
    if (!on) return;
    if (!(await seedImportOn(page))) return;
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
    const password = `E2E password ${Date.now()}`;
    const name = `Once name ${Date.now()}`;
    const { walletAccountId, sent, on } = await newWallet(page, 'E2E password once imports', password, true);
    if (!on) return;
    if (!(await seedImportOn(page))) return;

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
