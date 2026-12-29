/**
 * Add wallet with content recognition against the real wallet-api (switch walletManagement,
 * src/config/features/): the visitor pastes or types (Enter) what a wallet can be added from, the real
 * `@dfx.swiss/wallet` in the page recognises it on the device, the sheet shows what it recognised, and Add wallet adds it. End to end: the real frontend, wallet-api with its
 * own Postgres and its sync service, and the Bitcoin regtest chain. The device is the Chromium virtual authenticator
 * with PRF (fixtures/passkey-wallet.ts).
 *
 * The cases run on the isolated loc build of the app (compose.yml frontend-locdev) against wallet-api in its `dev` environment, as passkey-wallets.spec.ts
 * does (fixtures/further-wallets.ts): wallet-api's `loc` environment keeps `walletManagement` off.
 * While the app switch is off, newWallet proves the further wallets unreachable and the case ends there.
 *
 * Owns no route: the wallets are a sheet of /wallet, whose route auth.spec.ts claims (registry/auth-account.ts).
 *
 * The browser of this file has no camera: Add wallet opens the camera at once, and the page answers "No camera was
 * found" (or "Camera access is off"), so Paste and Enter are what the visitor uses. The camera read is in
 * passkey-wallets-scan.spec.ts. Paste reads the real clipboard of the browser.
 *
 * The password case runs a passkey without PRF (fixtures/passkey-wallet.ts): it needs wallet-api's `passwordWallet` on
 * in the harness, as the password steps of the app do.
 *
 * Needs wallet-api with `POST /v1/wallet/wallets/descriptor` and `POST /v1/wallet/wallets/xpub/candidates` and the
 * package release with `recognizeWalletImport` (task 01a2666a); until they are merged, a run names the wallet-api pull
 * request as its override.
 *
 * What the tests plant: nothing in wallet-api. The keys, words, descriptors and addresses a visitor brings are made
 * here, independently of the app and of `@dfx.swiss/wallet` (fixtures/bip84.ts); a payment to one comes from the
 * funding wallet of the regtest chain. Outcomes are checked on the screen first, then in wallet-api's tables. Every
 * request the page sends is recorded, and no request may carry a private key or recovery words in plaintext.
 */

import type { Locator, Page } from '@playwright/test';
import { ethers } from 'ethers';
import { expect, test } from './fixtures';
import {
  randomRegtestWif,
  regtestAccountTpub,
  regtestAccountVprv,
  regtestReceiveAddress,
  withDescriptorChecksum,
} from './fixtures/bip84';
import {
  accountSeedImports,
  accountWallets,
  carries,
  FURTHER_WALLETS_BROWSER_ARGS,
  FURTHER_WALLETS_ENV as ENV,
  newWallet,
  openWallets,
  seedImportAddresses,
  submitAdd,
  walletAddresses,
  walletRow,
} from './fixtures/further-wallets';
import { loginWallet, openSettingsGroup } from './fixtures/passkey-wallet';
import { passwordWalletOn } from './fixtures/password-wallet';
import { blockCount, mineBlocks, payTo, receiverAddress } from './fixtures/regtest';
import { setPriceMockMode, setWalletApiReachable, waitFor, waitForChainTip } from './fixtures/wallet-api';

// The launch arguments of the further-wallets specs (fixtures/further-wallets.ts); the isolated loc build calls its
// local API http://localhost:3015.
test.use({ launchOptions: { args: [...FURTHER_WALLETS_BROWSER_ARGS] } });

/** 12 new random recovery words, made here, independently of the app and of `@dfx.swiss/wallet`. */
function randomMnemonic(): string {
  const { mnemonic } = ethers.Wallet.createRandom();
  if (!mnemonic) throw new Error('ethers made a wallet without recovery words');
  return mnemonic.phrase;
}

/** Settings › Manage wallets › Add wallet: the recipient field of Send. */
async function openAdd(page: Page): Promise<Locator> {
  await openWallets(page);
  await page.getByRole('button', { name: 'Add wallet' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add wallet' });
  await expect(sheet.getByRole('button', { name: 'Choose type' })).toBeVisible();
  return sheet;
}

/** Enter, the text as the visitor types it, Continue. */
async function enter(sheet: Locator, text: string): Promise<void> {
  await sheet.getByRole('button', { name: 'Enter' }).click();
  await sheet.getByLabel('Address, key, descriptor or recovery words').fill(text);
  await sheet.getByRole('button', { name: 'Continue' }).click();
}

test.describe('Passkey wallet: Add wallet recognises what the visitor brings', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    await setPriceMockMode('ok');
  });

  test('an address pasted from the clipboard is recognised as watch-only, confirmed and added', async ({ page }) => {
    test.setTimeout(300_000);
    const { walletAccountId, origin, on } = await newWallet(page, 'E2E recognise paste');
    if (!on) return;
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    const pasted = await receiverAddress();
    await page.evaluate((text) => navigator.clipboard.writeText(text), `  ${pasted}\n`);
    const sheet = await openAdd(page);

    await sheet.getByRole('button', { name: 'Paste' }).click();
    await expect(sheet.getByText('Recognised')).toBeVisible();
    await expect(sheet.getByText('Addresses', { exact: true })).toBeVisible();
    await expect(sheet.getByText('Watch-only', { exact: true })).toBeVisible();
    await sheet.getByLabel('Name').fill('Pasted address');
    await submitAdd(page);
    await expect(walletRow(page, 'Pasted address')).toContainText('Watch-only');

    const [stored] = await waitFor(
      'the pasted address wallet',
      () => accountWallets(walletAccountId),
      (r) => r.length === 1,
    );
    expect(stored.kind).toBe('address');
    expect(await walletAddresses(stored.id)).toEqual([pasted]);
  });

  test('a private key typed in is recognised, needs its name, is added encrypted and is never sent', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const { walletAccountId, sent, on } = await newWallet(page, 'E2E recognise key');
    if (!on) return;
    const key = randomRegtestWif();
    const name = `Recognised key ${Date.now()}`;
    const sheet = await openAdd(page);

    await enter(sheet, key.wif);
    await expect(sheet.getByText('Private key', { exact: true })).toBeVisible();
    await expect(sheet.getByText('Can send')).toBeVisible();
    // The confirmation never shows the key.
    await expect(sheet.getByText(key.wif)).toHaveCount(0);
    await expect(sheet.getByRole('button', { name: 'Add wallet' })).toBeDisabled();
    await sheet.getByLabel('Name').fill(name);
    await submitAdd(page);
    await expect(walletRow(page, name)).not.toContainText('Watch-only');

    const [stored] = await waitFor(
      'the private-key wallet',
      () => accountWallets(walletAccountId),
      (r) => r.length === 1,
    );
    expect(stored.kind).toBe('private-key');
    expect(await walletAddresses(stored.id)).toContain(key.address);
    for (const secret of [key.wif, key.privateKeyHex, name]) {
      expect(
        sent.filter((request) => carries(request, secret)),
        `a request carried ${secret.slice(0, 6)}…`,
      ).toEqual([]);
    }
  });

  // A password wallet is equal to a PRF wallet (CONTRIBUTING.md): its key is encrypted under the key of its password.
  test('a password account adds a recognised private key, encrypted under its password and never sent', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const password = `E2E password ${Date.now()}`;
    if (!(await passwordWalletOn(page))) return;
    const { walletAccountId, sent, on } = await newWallet(page, 'E2E recognise password key', password);
    if (!on) return;
    const key = randomRegtestWif();
    const sheet = await openAdd(page);

    await enter(sheet, key.wif);
    await expect(sheet.getByText('Can send')).toBeVisible();
    await expect(
      sheet.getByText('The key is encrypted on this device with your password. DFX never sees it.'),
    ).toBeVisible();
    await sheet.getByLabel('Name').fill('Password key');
    await submitAdd(page);
    await expect(walletRow(page, 'Password key')).toBeVisible();

    const [stored] = await waitFor(
      'the private-key wallet of the password account',
      () => accountWallets(walletAccountId),
      (r) => r.length === 1,
    );
    expect(stored.kind).toBe('private-key');
    expect(await walletAddresses(stored.id)).toContain(key.address);
    for (const secret of [key.wif, key.privateKeyHex, password]) {
      expect(
        sent.filter((request) => carries(request, secret)),
        `a request carried ${secret.slice(0, 6)}…`,
      ).toEqual([]);
    }
  });

  // The device-kept key opens the seed, not the password key: the session's further wallets hold no key. Adding a key
  // asks for the password in place, the sheet derives the password key and goes on with the add on the new further
  // wallets, and the list then reads the key's name with them.
  test('a password account opened with the key this device kept asks for the password in place; the added key shows its name', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const password = `E2E password ${Date.now()}`;
    if (!(await passwordWalletOn(page))) return;
    const { walletAccountId, sent, on } = await newWallet(page, 'E2E recognise kept key', password, true);
    if (!on) return;
    // Sign out locks the wallet; the passkey sign-in opens it again with the key this device kept, without the password.
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible({ timeout: 30_000 });
    await loginWallet(page);
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);

    const key = randomRegtestWif();
    const name = `Kept key ${Date.now()}`;
    const sheet = await openAdd(page);
    await enter(sheet, key.wif);
    await expect(sheet.getByText('Can send')).toBeVisible();
    await sheet.getByLabel('Name').fill(name);
    await sheet.getByRole('button', { name: 'Add wallet' }).click();

    // The prompt in place: nothing was stored before the password.
    await expect(
      sheet.getByText('Enter the password of this wallet. The key or recovery words are encrypted with it.'),
    ).toBeVisible({ timeout: 30_000 });
    expect(await accountWallets(walletAccountId)).toEqual([]);
    await sheet.getByLabel('Password', { exact: true }).fill(password);
    await sheet.getByRole('button', { name: 'Unlock' }).click();

    await expect(page.getByRole('list', { name: 'Wallets' })).toBeVisible({ timeout: 60_000 });
    await expect(walletRow(page, name)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('list', { name: 'Wallets' })).not.toContainText('Not readable');
    await expect(page.getByRole('list', { name: 'Wallets' })).not.toContainText('Enter the password to show its name');

    const [stored] = await waitFor(
      'the private-key wallet added after the password',
      () => accountWallets(walletAccountId),
      (r) => r.length === 1,
    );
    expect(stored.kind).toBe('private-key');
    expect(await walletAddresses(stored.id)).toContain(key.address);
    for (const secret of [key.wif, key.privateKeyHex, password, name]) {
      expect(
        sent.filter((request) => carries(request, secret)),
        `a request carried ${secret.slice(0, 6)}…`,
      ).toEqual([]);
    }
  });

  // A session whose further wallets hold no password key names the keys of the list after the password, not "not
  // readable": opened with the key this device kept (a). A password change keeps the key of the new password in the
  // session, so the names show at once, without a prompt (b).
  test.describe('the names of a password account and the key of its password', () => {
    /** Adds a recognised private key with its name in a session that holds the password key: no prompt. */
    async function addKey(page: Page, walletAccountId: string, name: string) {
      const key = randomRegtestWif();
      const sheet = await openAdd(page);
      await enter(sheet, key.wif);
      await sheet.getByLabel('Name').fill(name);
      await submitAdd(page);
      await expect(walletRow(page, name)).toBeVisible();
      await waitFor(
        'the private-key wallet',
        () => accountWallets(walletAccountId),
        (r) => r.length === 1,
      );
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: 'Wallets' })).toBeHidden();
      return key;
    }

    /** Wallets: the key's name waits for the password; Enter password shows it. */
    async function namesAfterPassword(page: Page, password: string, name: string) {
      await openWallets(page);
      const list = page.getByRole('list', { name: 'Wallets' });
      await expect(list).toContainText('Enter the password to show its name');
      await expect(list).not.toContainText(name);
      await expect(list).not.toContainText('Not readable');
      const dialog = page.getByRole('dialog', { name: 'Wallets' });
      await dialog.getByRole('button', { name: 'Enter password' }).click();
      await expect(
        dialog.getByText('Enter the password of this wallet to show the names of its keys and recovery words.'),
      ).toBeVisible();
      await dialog.getByLabel('Password', { exact: true }).fill(password);
      await dialog.getByRole('button', { name: 'Unlock' }).click();
      await expect(walletRow(page, name)).toBeVisible({ timeout: 60_000 });
      await expect(list).not.toContainText('Enter the password to show its name');
      await expect(dialog.getByRole('button', { name: 'Enter password' })).toHaveCount(0);
    }

    function expectNotSent(sent: string[], secrets: string[]) {
      for (const secret of secrets) {
        expect(
          sent.filter((request) => carries(request, secret)),
          `a request carried ${secret.slice(0, 6)}…`,
        ).toEqual([]);
      }
    }

    test('(a) opened with the key this device kept: the list asks for the password, then shows the name', async ({
      page,
    }) => {
      test.setTimeout(300_000);
      const password = `E2E password ${Date.now()}`;
      const name = `Named key ${Date.now()}`;
      if (!(await passwordWalletOn(page))) return;
      const { walletAccountId, sent, on } = await newWallet(page, 'E2E names kept key', password, true);
      if (!on) return;
      const key = await addKey(page, walletAccountId, name);
      await page.getByRole('button', { name: 'Settings' }).click();
      await openSettingsGroup(page, 'Help');
      await page.getByRole('button', { name: 'Sign out' }).click();
      await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible({ timeout: 30_000 });
      await loginWallet(page);
      await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toHaveCount(0);

      await namesAfterPassword(page, password, name);
      expectNotSent(sent, [key.wif, key.privateKeyHex, password, name]);
    });

    test('(b) after a password change: the list shows the name without asking for the password', async ({ page }) => {
      test.setTimeout(300_000);
      const password = `E2E password ${Date.now()}`;
      const changed = `E2E changed ${Date.now()}`;
      const name = `Named key ${Date.now()}`;
      if (!(await passwordWalletOn(page))) return;
      const { walletAccountId, sent, on } = await newWallet(page, 'E2E names changed password', password);
      if (!on) return;
      const key = await addKey(page, walletAccountId, name);

      await page.getByRole('button', { name: 'Settings' }).click();
      await openSettingsGroup(page, 'Security');
      await page.getByRole('button', { name: 'Change password' }).click();
      const change = page.getByRole('dialog', { name: 'Change password' });
      await change.getByLabel('Current password').fill(password);
      await change.getByLabel('New password').fill(changed);
      await change.getByLabel('Confirm password').fill(changed);
      await change.getByRole('button', { name: 'Change password' }).click();
      await expect(change.getByText('The password was changed.')).toBeVisible({ timeout: 60_000 });
      await change.getByRole('button', { name: 'Close' }).last().click();
      await expect(change).toBeHidden();

      // The session holds the key of the new password: the name shows at once, and the old key is gone.
      await openWallets(page);
      const list = page.getByRole('list', { name: 'Wallets' });
      await expect(walletRow(page, name)).toBeVisible({ timeout: 60_000 });
      await expect(list).not.toContainText('Enter the password to show its name');
      await expect(list).not.toContainText('Not readable');
      await expect(
        page.getByRole('dialog', { name: 'Wallets' }).getByRole('button', { name: 'Enter password' }),
      ).toHaveCount(0);
      expectNotSent(sent, [key.wif, key.privateKeyHex, password, changed, name]);
    });
  });

  test('recovery words typed in are recognised and added as a wallet of their own; they are never sent', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const { walletAccountId, sent, on } = await newWallet(page, 'E2E recognise words');
    if (!on) return;
    const mnemonic = randomMnemonic();
    const sheet = await openAdd(page);

    // Typed one word per line, as from a paper backup.
    await enter(sheet, mnemonic.replace(/ /g, '\n'));
    await expect(sheet.getByText('Recovery words', { exact: true })).toBeVisible();
    await expect(sheet.getByText('Can send')).toBeVisible();
    await expect(sheet.getByLabel('Passphrase (optional)')).toBeVisible();
    await sheet.getByLabel('Name').fill('Paper wallet');
    await submitAdd(page);
    await expect(walletRow(page, 'Paper wallet')).toBeVisible();

    // The words are an import (ImportedWallets.add of @dfx.swiss/wallet): a ciphertext with four account descriptors.
    const [stored] = await waitFor(
      'the recovery-words wallet',
      () => accountSeedImports(walletAccountId),
      (r) => r.length === 1 && r[0].descriptors === 4,
    );
    expect(stored.purpose).toBe('imported-seed');
    expect(await accountWallets(walletAccountId)).toEqual([]);
    // wallet-api watches the words' BIP-84 account: its first receive address is the one computed here.
    const firstAddress = regtestReceiveAddress(mnemonic, 0);
    await waitFor(
      "the words' first receive address to be watched",
      () => seedImportAddresses(stored.id),
      (addresses) => addresses.includes(firstAddress),
    );
    expect(
      sent.filter((request) => carries(request, mnemonic)),
      'a request carried the recovery words',
    ).toEqual([]);
  });

  test('an output descriptor typed in is recognised and added as watch-only', async ({ page }) => {
    test.setTimeout(300_000);
    const { walletAccountId, on } = await newWallet(page, 'E2E recognise descriptor');
    if (!on) return;
    const mnemonic = randomMnemonic();
    const descriptor = withDescriptorChecksum(`wpkh([00000000/84'/1'/0']${regtestAccountTpub(mnemonic)}/0/*)`);
    const sheet = await openAdd(page);

    await enter(sheet, descriptor);
    await expect(sheet.getByText('Descriptor', { exact: true })).toBeVisible();
    await expect(sheet.getByText('Watch-only', { exact: true })).toBeVisible();
    // No name: the name of a watch-only wallet would stay on the device, and a descriptor wallet adds no such datum
    // (CONTRIBUTING.md, the device never stores wallet data); the list shows its kind.
    await expect(sheet.getByLabel('Name')).toHaveCount(0);
    await submitAdd(page);
    await expect(page.getByRole('list', { name: 'Wallets' })).toContainText('Watch-only');

    const [stored] = await waitFor(
      'the descriptor wallet',
      () => accountWallets(walletAccountId),
      (r) => r.length === 1,
    );
    expect(stored.descriptor).toMatch(/^wpkh\(/);
    expect(await walletAddresses(stored.id)).toContain(regtestReceiveAddress(mnemonic, 0));
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.wallet.labels.v1'))).toBeNull();
  });

  test('an extended public key that does not tell its script type: wallet-api lists them, the chosen one is added', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const { walletAccountId, on } = await newWallet(page, 'E2E recognise tpub list');
    if (!on) return;
    // A new account: no script type of it has ever been used, so wallet-api cannot pick one and the visitor chooses.
    const mnemonic = randomMnemonic();
    const sheet = await openAdd(page);

    await enter(sheet, regtestAccountTpub(mnemonic));
    const types = sheet.getByRole('list', { name: 'Address types' });
    await expect(types).toBeVisible({ timeout: 60_000 });
    await types.getByRole('button', { name: /Native SegWit/ }).click();
    await expect(sheet.getByText('Extended public key', { exact: true })).toBeVisible();
    await submitAdd(page);

    const [stored] = await waitFor(
      'the chosen xpub wallet',
      () => accountWallets(walletAccountId),
      (r) => r.length === 1,
    );
    expect(stored.descriptor).toMatch(/^wpkh\(/);
    expect(await walletAddresses(stored.id)).toContain(regtestReceiveAddress(mnemonic, 0));
  });

  test('an extended public key whose one script type holds coins is taken without a question', async ({ page }) => {
    test.setTimeout(300_000);
    const { walletAccountId, on } = await newWallet(page, 'E2E recognise tpub used');
    if (!on) return;
    const mnemonic = randomMnemonic();
    // A payment to the first BIP-84 (Native SegWit) address of the account, confirmed and synced.
    await payTo(regtestReceiveAddress(mnemonic, 0), 25_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount(), 60_000, ENV);
    const sheet = await openAdd(page);

    await enter(sheet, regtestAccountTpub(mnemonic));
    await expect(sheet.getByText('Recognised')).toBeVisible({ timeout: 60_000 });
    await expect(sheet.getByRole('list', { name: 'Address types' })).toHaveCount(0);
    await submitAdd(page);

    const [stored] = await waitFor(
      'the picked xpub wallet',
      () => accountWallets(walletAccountId),
      (r) => r.length === 1,
    );
    expect(stored.descriptor).toMatch(/^wpkh\(/);
  });

  test('a text that is no wallet and a private extended key are refused on the device; nothing is sent', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const { walletAccountId, sent, on } = await newWallet(page, 'E2E recognise refused');
    if (!on) return;
    const vprv = regtestAccountVprv(randomMnemonic());
    const sheet = await openAdd(page);

    await enter(sheet, 'not a wallet');
    await expect(sheet.getByRole('alert')).toHaveText(
      'This is not an address, key, descriptor or recovery words that can be added. Choose the type instead.',
    );
    await enter(sheet, vprv);
    await expect(sheet.getByRole('alert')).toHaveText(
      'This is a private extended key. It was not sent. Enter the extended public key instead.',
    );
    // The field stays usable: Choose type is still there.
    await expect(sheet.getByRole('button', { name: 'Choose type' })).toBeVisible();
    expect(await accountWallets(walletAccountId)).toEqual([]);
    expect(
      sent.filter((request) => carries(request, vprv)),
      'a request carried the private extended key',
    ).toEqual([]);
  });
});
