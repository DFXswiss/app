/**
 * Further wallets of the passkey wallet against the real wallet-api (switch walletManagement, src/config/features/): the
 * wallet list, adding addresses, an extended public key, a descriptor, a private key and recovery words, and removing a
 * wallet, end to end: the real
 * frontend, wallet-api with its own Postgres and its sync service, and the Bitcoin regtest chain. The device is the
 * Chromium virtual authenticator with PRF (fixtures/passkey-wallet.ts).
 *
 * The cases run on the isolated loc build of the app (compose.yml frontend-locdev: a local API, BitcoinRegtest, the switch set of the run) on
 * http://localhost:3005, whose relying party is `localhost`, against wallet-api of DEV's profile (wallet-api-locdev) behind front-api-locdev on http://localhost:3015 (compose.yml, "The isolated loc build on
 * DEV's wallet-api profile"), as passkey-portfolio.spec.ts does: wallet-api's `loc` environment, which the loc app of this
 * harness uses, keeps `walletManagement` off (every `/v1/wallet/wallets` route answers 403 `WalletFeatureDisabled`)
 * and has no way to switch it on, while its `dev` environment has it on, as Develop runs it. The first case checks
 * before any screen that the routes follow that feature.
 *
 * Owns no route: the wallets are a sheet of /wallet, whose route auth.spec.ts claims (registry/auth-account.ts).
 *
 * What the tests plant: nothing in wallet-api. The keys and addresses a visitor brings are made here, independently of
 * the app and of `@dfx.swiss/wallet` (fixtures/bip84.ts); payments to them come from the funding wallet of the regtest
 * chain. Outcomes are checked on the screen first, then where they land: wallet-api's tables. Every request the page
 * sends is recorded, and no request may carry a private key, a private extended key or the name of a private-key
 * wallet in plaintext.
 *
 * Add wallet is the recipient field of Send (camera, Paste, Enter) with Choose type. These tests add by kind (Choose
 * type) in a browser without a camera; the recognition of what is pasted or typed is in
 * passkey-wallets-recognition.spec.ts, and the QR scan with Chromium's fake camera in passkey-wallets-scan.spec.ts.
 *
 * Wallet data on wallet-api (switch walletDataCentral; wallet-api's walletNames and walletSettings, on in its `dev`,
 * DFXswiss/wallet-api#145): the cases follow the switch in the switch set of the run (fixtures/follow-switch.ts).
 * While it is on, the name of a watch-only wallet is stored in `account_wallet.name`
 * (set right after the create, renamed and cleared in the sheet) and the display currency in
 * `wallet_account_setting`; neither is kept on the device (`dfx.wallet.labels.v1` and `dfx.wallet.currency` stay
 * empty), and the currency comes back from `GET /v1/wallet/settings` after the wallet was closed and opened again with
 * the passkey. While it is off, the currency stays on the device, comes back from there, and no request for it goes to
 * the settings route; the name of a watch-only wallet stays on the device, wallet-api stores none, and no request goes to
 * its name route.
 *
 * Every case that needs a further wallet follows walletManagement (fixtures/further-wallets.ts, newWallet): while it is
 * off the case proves the further wallets unreachable and ends there; none is skipped.
 *
 * Not covered here (see docs/test-architecture.md, reality declaration "wallet-api in the harness"):
 * - Spending from a private-key wallet: the app offers no payment from a further wallet yet.
 */

import type { Page } from '@playwright/test';
import { ethers } from 'ethers';
import { expect, test } from './fixtures';
import {
  randomRegtestWif,
  regtestAccountTpub,
  regtestAccountVprv,
  regtestAccountVpub,
  regtestReceiveAddress,
  withDescriptorChecksum,
} from './fixtures/bip84';
import { followSwitch, followWalletApiFeature } from './fixtures/follow-switch';
import {
  accountSeedImports,
  accountWallets,
  FURTHER_WALLETS_BROWSER_ARGS,
  FURTHER_WALLETS_ENV as ENV,
  newWallet,
  openWallets,
  requestsTo,
  seedImportAddresses,
  submitAdd,
  walletAddresses,
  walletRow,
} from './fixtures/further-wallets';
import { countPasskeySignIns, expectDesk, SIGN_IN, signOutWallet } from './fixtures/passkey-wallet';
import { blockCount, mineBlocks, payTo, receiverAddress } from './fixtures/regtest';
import { expectWalletFeatureDisabled } from './fixtures/switch-off';
import {
  setPriceMockMode,
  setWalletApiReachable,
  waitFor,
  waitForChainTip,
  walletApiFeatures,
  walletApiGet,
  walletDb,
} from './fixtures/wallet-api';

// The launch arguments of the further-wallets specs (fixtures/further-wallets.ts); the isolated loc build calls its
// local API http://localhost:3015.
test.use({ launchOptions: { args: [...FURTHER_WALLETS_BROWSER_ARGS] } });

/** The name wallet-api stores for one wallet (`account_wallet.name`, feature walletNames). */
async function storedName(walletId: string): Promise<string | null> {
  const [row] = await walletDb<{ name: string | null }>(
    `SELECT name FROM account_wallet WHERE id = $1`,
    [walletId],
    ENV,
  );
  return row.name;
}

/** The display currency wallet-api stores for the account; undefined while it has no row (the default CHF). */
async function storedCurrency(walletAccountId: string): Promise<string | undefined> {
  const rows = await walletDb<{ currency: string }>(
    `SELECT currency FROM wallet_account_setting WHERE wallet_account_id = $1`,
    [walletAccountId],
    ENV,
  );
  return rows[0]?.currency;
}

/** What the wallet once kept on the device; with walletDataCentral both stay empty. */
async function deviceWalletData(page: Page): Promise<{ labels: string | null; currency: string | null }> {
  return page.evaluate(() => ({
    labels: window.localStorage.getItem('dfx.wallet.labels.v1'),
    currency: window.localStorage.getItem('dfx.wallet.currency'),
  }));
}

/** Add wallet › Choose type › `kind`, then the name and the value as a visitor pastes them. */
async function fillAdd(page: Page, kind: RegExp, name: string, value: string): Promise<void> {
  await page.getByRole('button', { name: 'Add wallet' }).click();
  await page.getByRole('button', { name: 'Choose type' }).click();
  await page.getByRole('button', { name: kind }).click();
  const sheet = page.getByRole('dialog', { name: 'Add wallet' });
  await sheet.getByLabel('Name').fill(name);
  await sheet.getByLabel(/^(Addresses, one per line|Extended public key|Private key \(WIF\))$/).fill(value);
}

/** Closes and opens the list again until the row shows `text` (the balance of a wallet the sync service reads). */
async function reopenUntilRowShows(page: Page, name: string, text: string, timeoutMs = 120_000): Promise<void> {
  const started = Date.now();
  for (;;) {
    // Each open list asks for the balance once; its answer may come after the list shows, so the row is watched for
    // a while. wallet-api counts every balance request of the account against one budget: no faster than a visitor.
    try {
      await expect(walletRow(page, name)).toContainText(text, { timeout: 6_000 });
      return;
    } catch (error) {
      if (Date.now() - started > timeoutMs) throw error;
    }
    // The sheet has two buttons named Close (its header and its foot); the header one is first. Closing it leaves the
    // wallet home, so the list is opened again through Settings.
    const sheet = page.getByRole('dialog', { name: 'Wallets' });
    await sheet.getByRole('button', { name: 'Close', exact: true }).first().click();
    await expect(sheet).toBeHidden();
    await openWallets(page);
  }
}

test.describe('Passkey wallet: further wallets with wallet-api', () => {
  // A test that timed out inside a switch of the stack may not have switched it back; every test starts with
  // wallet-api reachable and the price source answering.
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    await setPriceMockMode('ok');
  });

  test('the wallets routes of wallet-api follow its walletManagement', async () => {
    // A wallets route checks its feature before the session, so without a session it answers 401 while the feature is on
    // and 403 WalletFeatureDisabled while it is off.
    if (!followWalletApiFeature(await walletApiFeatures(ENV), 'walletManagement')) {
      return expectWalletFeatureDisabled([{ method: 'GET', path: '/v1/wallet/wallets' }], ENV);
    }
    const answer = await walletApiGet('/v1/wallet/wallets', ENV);
    expect(answer.status).toBe(401);
    expect((answer.body as { code?: string }).code).toBe('SessionRequired');
  });

  test('the list shows the passkey wallet, which cannot be removed', async ({ page }) => {
    test.setTimeout(180_000);
    const { on } = await newWallet(page, 'E2E wallets list');
    if (!on) return;
    await openWallets(page);

    const passkey = walletRow(page, 'DFX Web Wallet');
    await expect(passkey).toContainText('Shown on the wallet home');
    await passkey.click();
    await expect(page.getByRole('dialog', { name: 'Wallet' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove wallet' })).toHaveCount(0);
  });

  test('watch-only addresses: added, synced with their balance, named, removed', async ({ page }) => {
    test.setTimeout(300_000);
    const { walletAccountId, on } = await newWallet(page, 'E2E wallets addresses');
    if (!on) return;
    const first = await receiverAddress();
    const second = await receiverAddress();
    await openWallets(page);

    await fillAdd(page, /^Addresses/, 'Savings watch', `${first}\n${second}`);
    await submitAdd(page);
    const row = walletRow(page, 'Savings watch');
    await expect(row).toContainText('Watch-only');

    // wallet-api stored an address wallet with both addresses.
    const [stored] = await waitFor(
      'the address wallet',
      () => accountWallets(walletAccountId),
      (r) => r.length === 1,
    );
    expect(stored).toMatchObject({ kind: 'address', blockchain: 'BitcoinRegtest', descriptor: null });
    expect((await walletAddresses(stored.id)).sort()).toEqual([first, second].sort());
    // Its name lies on wallet-api while walletDataCentral is on, else on the device, keyed by the wallet's id.
    if (followSwitch('walletDataCentral')) {
      expect(await storedName(stored.id)).toBe('Savings watch');
      expect(await deviceWalletData(page)).toEqual({ labels: null, currency: null });
    } else {
      expect(await storedName(stored.id)).toBeNull();
      expect(JSON.parse((await deviceWalletData(page)).labels ?? '{}')).toEqual({ [stored.id]: 'Savings watch' });
    }

    // A payment to the first address shows up as the balance of the wallet, read by the sync service.
    await payTo(first, 30_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount(), 60_000, ENV);
    await reopenUntilRowShows(page, 'Savings watch', '0.0003 BTC');

    // The detail of the wallet: watch-only, nothing can be sent. Removing it removes it from wallet-api.
    await row.click();
    await expect(page.getByText('This wallet only shows its coins. Nothing can be sent from it.')).toBeVisible();
    await page.getByRole('button', { name: 'Remove wallet' }).click();
    await expect(page.getByText('Remove Savings watch from this account?')).toBeVisible();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByRole('list', { name: 'Wallets' })).toBeVisible({ timeout: 30_000 });
    await expect(walletRow(page, 'Savings watch')).toHaveCount(0);
    expect(await accountWallets(walletAccountId)).toEqual([]);
  });

  test('an extended public key: its addresses are derived by wallet-api and its coins are shown', async ({ page }) => {
    test.setTimeout(300_000);
    const { walletAccountId, sent, on } = await newWallet(page, 'E2E wallets xpub');
    if (!on) return;
    // Another wallet's recovery words, made here: the visitor brings only its account public key.
    const mnemonic = ethers.Wallet.createRandom().mnemonic.phrase;
    const vpub = regtestAccountVpub(mnemonic);
    await openWallets(page);

    // A private extended key pasted by mistake is refused on the device and never sent.
    const vprv = regtestAccountVprv(mnemonic);
    await fillAdd(page, /^Extended public key/, 'Cold storage', vprv);
    await page.getByRole('dialog', { name: 'Add wallet' }).getByRole('button', { name: 'Add wallet' }).click();
    await expect(page.getByRole('alert')).toContainText('It was not sent.');
    expect(sent.filter((request) => request.includes(vprv))).toEqual([]);
    expect(await accountWallets(walletAccountId)).toEqual([]);

    await page.getByRole('dialog', { name: 'Add wallet' }).getByLabel('Extended public key').fill(vpub);
    await submitAdd(page);
    await expect(walletRow(page, 'Cold storage')).toContainText('Watch-only');

    const [stored] = await waitFor(
      'the xpub wallet',
      () => accountWallets(walletAccountId),
      (r) => r.length === 1,
    );
    expect(stored.kind).toBe('xpub');
    expect(stored.descriptor).toMatch(/^wpkh\(/);
    // wallet-api derived the same first receive address as BIP-84 computed here from the words.
    const first = regtestReceiveAddress(mnemonic, 0);
    expect(await walletAddresses(stored.id)).toContain(first);

    await payTo(first, 40_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount(), 60_000, ENV);
    await reopenUntilRowShows(page, 'Cold storage', '0.0004 BTC');
  });

  test('Choose type › Descriptor: added watch-only without a name, its addresses derived by wallet-api', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const { walletAccountId, on } = await newWallet(page, 'E2E wallets descriptor');
    if (!on) return;
    const mnemonic = ethers.Wallet.createRandom().mnemonic.phrase;
    const descriptor = withDescriptorChecksum(`wpkh([00000000/84'/1'/0']${regtestAccountTpub(mnemonic)}/0/*)`);
    await openWallets(page);

    await page.getByRole('button', { name: 'Add wallet' }).click();
    await page.getByRole('button', { name: 'Choose type' }).click();
    await page.getByRole('button', { name: /output descriptor/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Add wallet' });
    // No name: the device stores no new wallet datum (CONTRIBUTING.md, the device never stores wallet data).
    await expect(sheet.getByLabel('Name')).toHaveCount(0);
    await sheet.getByLabel('Descriptor').fill(descriptor);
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

  test('Choose type › Recovery words: a wrong word count is refused on the device; the words are added, never sent', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const { walletAccountId, sent, on } = await newWallet(page, 'E2E wallets words');
    if (!on) return;
    const mnemonic = ethers.Wallet.createRandom().mnemonic.phrase;
    await openWallets(page);

    await page.getByRole('button', { name: 'Add wallet' }).click();
    await page.getByRole('button', { name: 'Choose type' }).click();
    await page.getByRole('button', { name: /12, 15, 18, 21 or 24 recovery words/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Add wallet' });
    await sheet.getByLabel('Name').fill('Paper wallet');

    // Eleven words: the package refuses them on this device (mnemonic-word-count), nothing goes to wallet-api.
    const eleven = mnemonic.split(' ').slice(0, 11).join(' ');
    await sheet.getByLabel('Recovery words').fill(eleven);
    await sheet.getByRole('button', { name: 'Add wallet' }).click();
    await expect(sheet.getByRole('alert')).toHaveText('Enter 12, 15, 18, 21 or 24 recovery words.');
    expect(await accountWallets(walletAccountId)).toEqual([]);
    expect(await accountSeedImports(walletAccountId)).toEqual([]);

    await sheet.getByLabel('Recovery words').fill(mnemonic);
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
    const firstAddress = regtestReceiveAddress(mnemonic, 0);
    await waitFor(
      "the words' first receive address to be watched",
      () => seedImportAddresses(stored.id),
      (addresses) => addresses.includes(firstAddress),
    );
    expect(sent.filter((request) => request.includes(mnemonic))).toEqual([]);
    expect(sent.filter((request) => request.includes(eleven))).toEqual([]);
    // The name of recovery words is encrypted with them on wallet-api, never kept on this device.
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.wallet.labels.v1'))).toBeNull();
  });

  test('a secret typed into a watch-only field or as its name is refused on the device and never sent', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const { walletAccountId, sent, on } = await newWallet(page, 'E2E wallets secrets');
    if (!on) return;
    // Secrets made here: a private key with its raw bytes, a private extended key (also with its key origin) and
    // recovery words, one per line as well.
    const key = randomRegtestWif();
    const mnemonic = ethers.Wallet.createRandom().mnemonic.phrase;
    const vprv = regtestAccountVprv(mnemonic);
    const secrets = [
      key.wif,
      key.privateKeyHex,
      vprv,
      `[00000000/84h/1h/0h]${vprv}`,
      mnemonic,
      mnemonic.replace(/ /g, '\n'),
    ];
    await openWallets(page);
    await page.getByRole('button', { name: 'Add wallet' }).click();
    const sheet = page.getByRole('dialog', { name: 'Add wallet' });
    await sheet.getByRole('button', { name: 'Choose type' }).click();

    for (const [choice, label, value] of [
      [/^Addresses/, 'Addresses, one per line', await receiverAddress()],
      [/^Extended public key/, 'Extended public key', regtestAccountVpub(mnemonic)],
    ] as const) {
      for (const secret of secrets) {
        await sheet.getByRole('button', { name: choice }).click();
        await sheet.getByLabel(label).fill(secret);
        await sheet.getByRole('button', { name: 'Add wallet' }).click();
        await expect(sheet.getByRole('alert')).toContainText('It was not sent.');
        await sheet.getByRole('button', { name: 'Back' }).click();
      }
      // A secret as the name of a watch-only wallet is refused before anything is sent or kept on the device (the
      // name field takes 64 characters: a key fits, recovery words do not).
      await sheet.getByRole('button', { name: choice }).click();
      await sheet.getByLabel(label).fill(value);
      await sheet.getByLabel('Name').fill(key.wif);
      await sheet.getByRole('button', { name: 'Add wallet' }).click();
      await expect(sheet.getByRole('alert')).toHaveText(
        'The name looks like a key or recovery words. It was not saved. Choose another name.',
      );
      await sheet.getByLabel('Name').fill('');
      await sheet.getByRole('button', { name: 'Back' }).click();
    }

    // Nothing reached wallet-api, no request carried a secret and no name was kept on the device. Request and secret
    // are compared as their runs of letters and digits, so a secret is found in whatever form it would travel: split
    // into a JSON list of addresses, with escaped line breaks or URL-encoded spaces, or in another case.
    expect(await accountWallets(walletAccountId)).toEqual([]);
    const runs = (text: string) =>
      (
        text
          .replace(/\\[nrt]|%[0-9a-f]{2}/gi, ' ')
          .toLowerCase()
          .match(/[a-z0-9]+/g) ?? []
      ).join(' ');
    for (const secret of secrets) {
      expect(
        sent.filter((request) => runs(request).includes(runs(secret))),
        `a request carried ${secret.slice(0, 6)}…`,
      ).toEqual([]);
    }
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.wallet.labels.v1'))).toBeNull();
  });

  test('the name of a watch-only wallet lies where walletDataCentral puts it, and on wallet-api it is renamed and cleared', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const { walletAccountId, sent, on } = await newWallet(page, 'E2E wallets rename');
    if (!on) return;
    const dataCentral = followSwitch('walletDataCentral');
    await openWallets(page);
    await fillAdd(page, /^Addresses/, 'Till', await receiverAddress());
    await submitAdd(page);
    const [stored] = await waitFor(
      'the address wallet',
      () => accountWallets(walletAccountId),
      (r) => r.length === 1,
    );
    // Switch walletDataCentral off: the name stays on the device, keyed by the wallet's id; wallet-api stores none and gets
    // no request for its name route.
    if (!dataCentral) {
      await expect(walletRow(page, 'Till')).toBeVisible({ timeout: 30_000 });
      expect(await storedName(stored.id)).toBeNull();
      expect(JSON.parse((await deviceWalletData(page)).labels ?? '{}')).toEqual({ [stored.id]: 'Till' });
      expect(sent.filter((request) => /\/v1\/wallet\/wallets\/[^/\s]+\/name/.test(request))).toEqual([]);
      // Its detail offers no rename, which only wallet-api does.
      await walletRow(page, 'Till').click();
      await expect(page.getByRole('button', { name: 'Remove wallet' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Rename wallet' })).toHaveCount(0);
      return;
    }
    await waitFor(
      'the name on wallet-api',
      () => storedName(stored.id),
      (name) => name === 'Till',
    );

    // Rename: the sheet sends the new name, wallet-api stores it, the list shows it.
    await walletRow(page, 'Till').click();
    await page.getByRole('button', { name: 'Rename wallet' }).click();
    const sheet = page.getByRole('dialog', { name: 'Rename wallet' });
    await expect(sheet.getByLabel('Name')).toHaveValue('Till');
    await sheet.getByLabel('Name').fill('Shop till');
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(walletRow(page, 'Shop till')).toBeVisible({ timeout: 30_000 });
    expect(await storedName(stored.id)).toBe('Shop till');

    // A key as the name is refused on the device: nothing is sent, the name on wallet-api stays.
    await walletRow(page, 'Shop till').click();
    await page.getByRole('button', { name: 'Rename wallet' }).click();
    await sheet.getByLabel('Name').fill(randomRegtestWif().wif);
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(sheet.getByRole('alert')).toHaveText(
      'The name looks like a key or recovery words. It was not saved. Choose another name.',
    );
    expect(await storedName(stored.id)).toBe('Shop till');

    // An empty field clears the name: wallet-api stores none and the list shows the kind.
    await sheet.getByLabel('Name').fill('');
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('list', { name: 'Wallets' })).toBeVisible({ timeout: 30_000 });
    await expect(walletRow(page, 'Shop till')).toHaveCount(0);
    expect(await storedName(stored.id)).toBeNull();
    expect(await deviceWalletData(page)).toEqual({ labels: null, currency: null });
  });

  test('the display currency is stored where walletDataCentral puts it and comes back after the wallet is opened again', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    // The currency is a setting of the desk: the case needs no further wallet and goes on in every position of
    // walletManagement.
    const { walletAccountId, sent } = await newWallet(page, 'E2E wallets currency');
    expect(await storedCurrency(walletAccountId)).toBeUndefined();

    // Switch walletDataCentral off: the choice stays on this device and comes back from there after a new passkey
    // sign-in; wallet-api stores none, and no request for it goes to the settings route.
    if (!followSwitch('walletDataCentral')) {
      await page.getByRole('button', { name: 'Settings' }).click();
      const choice = page.getByRole('group', { name: 'Currency' });
      await expect(choice.getByRole('button', { name: 'CHF', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await choice.getByRole('button', { name: 'EUR', exact: true }).click();
      await expect(choice.getByRole('button', { name: 'EUR', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.press('Escape');
      expect((await deviceWalletData(page)).currency).toBe('EUR');
      await signOutWallet(page);
      await page.reload();
      await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Log in' }).click();
      await expectDesk(page);
      await page.getByRole('button', { name: 'Settings' }).click();
      await expect(choice.getByRole('button', { name: 'EUR', exact: true })).toHaveAttribute('aria-pressed', 'true');
      expect(await storedCurrency(walletAccountId)).toBeUndefined();
      // Expert mode reads its own setting from the same route.
      if (!followSwitch('walletExpertMode')) {
        expect(requestsTo(sent, '/v1/wallet/settings'), 'requests to the settings route').toEqual([]);
      }
      return;
    }

    // The visitor chooses EUR: the desk saves it with POST /v1/wallet/settings and wallet-api stores it.
    await page.getByRole('button', { name: 'Settings' }).click();
    const currency = page.getByRole('group', { name: 'Currency' });
    await expect(currency.getByRole('button', { name: 'CHF', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const saved = page.waitForResponse(
      (response) => response.url().endsWith('/v1/wallet/settings') && response.request().method() === 'POST',
    );
    await currency.getByRole('button', { name: 'EUR', exact: true }).click();
    expect((await saved).status()).toBe(200);
    expect(await storedCurrency(walletAccountId)).toBe('EUR');
    await page.keyboard.press('Escape');
    expect(await deviceWalletData(page)).toEqual({ labels: null, currency: null });

    // Use another passkey, then a new passkey sign-in: the currency comes from GET /v1/wallet/settings.
    await signOutWallet(page);
    await page.reload();
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    const read = page.waitForResponse(
      (response) => response.url().endsWith('/v1/wallet/settings') && response.request().method() === 'GET',
    );
    await page.getByRole('button', { name: 'Log in' }).click();
    await expectDesk(page);
    const answer = await read;
    expect(answer.status()).toBe(200);
    expect(await answer.json()).toMatchObject({ currency: 'EUR' });
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(currency.getByRole('button', { name: 'EUR', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(await deviceWalletData(page)).toEqual({ labels: null, currency: null });
  });

  test('a private key is encrypted on the device: wallet-api and every request see only its ciphertext', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const { walletAccountId, sent, on } = await newWallet(page, 'E2E wallets key');
    if (!on) return;
    const key = randomRegtestWif();
    const name = `Paper key ${Date.now()}`;
    await openWallets(page);

    // The key pasted into the address field is refused before anything is sent.
    await fillAdd(page, /^Addresses/, 'Wrong field', key.wif);
    await page.getByRole('dialog', { name: 'Add wallet' }).getByRole('button', { name: 'Add wallet' }).click();
    await expect(page.getByRole('alert')).toContainText('It was not sent.');
    // Back to the kinds, to the recipient field, to the list.
    for (let step = 0; step < 3; step += 1) {
      await page.getByRole('dialog', { name: 'Add wallet' }).getByRole('button', { name: 'Back' }).click();
    }
    await expect(page.getByRole('list', { name: 'Wallets' })).toBeVisible();

    await fillAdd(page, /^Private key/, name, key.wif);
    await submitAdd(page);
    const row = walletRow(page, name);
    await expect(row).toBeVisible();
    await expect(row).not.toContainText('Watch-only');

    // wallet-api holds a private-key wallet with the address of the key's public key and a ciphertext of 'private-key'.
    const [stored] = await waitFor(
      'the private-key wallet',
      () => accountWallets(walletAccountId),
      (r) => r.length === 1,
    );
    expect(stored.kind).toBe('private-key');
    expect(await walletAddresses(stored.id)).toContain(key.address);
    const secrets = await walletDb<{ ciphertext: Buffer; purpose: string }>(
      `SELECT ciphertext, purpose FROM encrypted_secret WHERE id = $1`,
      [stored.id],
      ENV,
    );
    expect(secrets).toHaveLength(1);
    expect(secrets[0].purpose).toBe('private-key');
    const ciphertext = secrets[0].ciphertext.toString('latin1');
    expect(ciphertext).not.toContain(key.wif);
    expect(secrets[0].ciphertext.toString('hex')).not.toContain(key.privateKeyHex);

    // No request of the page carried the key, its raw bytes or the wallet's name in plaintext.
    for (const secret of [key.wif, key.privateKeyHex, name]) {
      expect(
        sent.filter((request) => request.includes(secret)),
        `a request carried ${secret.slice(0, 6)}…`,
      ).toEqual([]);
    }

    // A reload keeps the open wallet without a passkey sign-in (switch walletReload, and wallet-api in
    // DEV hands out the session's reload secret; passkey-reload.spec.ts). The further wallets are not kept: they need
    // the passkey's slot key, which only a passkey sign-in gives (CONTRIBUTING.md, "Reload of the DFX Web Wallet"), so
    // Settings offers no "Manage wallets" in the restored session. With walletReload off the reload shows the sign-in.
    const reloadKeeps = followSwitch('walletReload');
    const signIns = countPasskeySignIns(page);
    await page.reload();
    if (reloadKeeps) {
      await expectDesk(page);
      expect(signIns()).toBe(0);
      await page.getByRole('button', { name: 'Settings' }).click();
      const settings = page.getByRole('dialog', { name: 'Settings' });
      await expect(settings).toBeVisible();
      await expect(settings.getByRole('button', { name: /^Manage wallets/ })).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(settings).toBeHidden();
      // "Use another passkey" closes the open wallet.
      await signOutWallet(page);
      await page.reload();
    }

    // After a new passkey sign-in the name comes back from the ciphertext, opened with the same passkey on this device.
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Log in' }).click();
    await expectDesk(page);
    // The prompt /wallet opened by itself, which the device refused, and Log in.
    expect(signIns()).toBe(2);
    await openWallets(page);
    await expect(walletRow(page, name)).toBeVisible();
  });
});
