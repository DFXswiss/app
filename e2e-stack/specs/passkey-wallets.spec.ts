/**
 * Further wallets of the passkey wallet against the real wallet-api (switch walletManagement, on in test.json): the
 * wallet list, adding addresses, an extended public key and a private key, and removing a wallet, end to end: the real
 * frontend, wallet-api with its own Postgres and its sync service, and the Bitcoin regtest chain. The device is the
 * Chromium virtual authenticator with PRF (fixtures/passkey-wallet.ts).
 *
 * The cases run on the DEV build of the app (the API and public URL of scripts/build.sh dev; with the switch set prd the STG pair, featurePair) on
 * http://localhost:3003, whose relying party is `localhost`, against wallet-api in DEV behind front-api-dev on dev.api.dfx.swiss (compose.yml, "The hosted
 * relying parties"), as passkey-portfolio.spec.ts does: wallet-api's `loc` environment, which the loc app of this
 * harness uses, keeps `walletManagement` off (every `/v1/wallet/wallets` route answers 403 `WalletFeatureDisabled`)
 * and has no way to switch it on, while its `dev` environment has it on, as Develop runs it. The first case checks
 * that before any screen.
 *
 * Owns no route: the wallets are a sheet of /wallet, whose route auth.spec.ts claims (registry/auth-account.ts).
 *
 * What the tests plant: nothing in wallet-api. The keys and addresses a visitor brings are made here, independently of
 * the app and of `@dfx.swiss/wallet` (fixtures/bip84.ts); payments to them come from the funding wallet of the regtest
 * chain. Outcomes are checked on the screen first, then where they land: wallet-api's tables. Every request the page
 * sends is recorded, and no request may carry a private key, a private extended key or the name of a private-key
 * wallet in plaintext.
 *
 * The QR scan runs with Chromium's own fake camera (fixtures/qr-camera.ts): the browser of this file starts with a
 * camera that shows the QR code of an account key made here, and the page reads it from the real MediaStream. Paste
 * reads the real clipboard of the browser.
 *
 * Not covered here (see docs/test-architecture.md, reality declaration "wallet-api in the harness"):
 * - Spending from a private-key wallet: the app offers no payment from a further wallet yet.
 */

import type { Page, Request } from '@playwright/test';
import { ethers } from 'ethers';
import { expect, test } from './fixtures';
import { randomRegtestWif, regtestAccountVprv, regtestAccountVpub, regtestReceiveAddress } from './fixtures/bip84';
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import {
  allowHostedNames,
  ensureLocalBuildPage,
  featurePair,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './fixtures/hosted-wallet';
import {
  countPasskeySignIns,
  expectDesk,
  expectNoSettingsEntry,
  installPrfAuthenticator,
  registerWallet,
  signOutWallet,
} from './fixtures/passkey-wallet';
import { expectWalletApiSideOff } from './fixtures/switch-off';
import { fakeCameraArgs, writeQrVideo } from './fixtures/qr-camera';
import { blockCount, mineBlocks, payTo, receiverAddress } from './fixtures/regtest';
import {
  setPriceMockMode,
  setWalletApiReachable,
  waitFor,
  waitForChainTip,
  walletAccountOfCredential,
  walletApiFeatures,
  walletApiGet,
  walletDb,
} from './fixtures/wallet-api';

/**
 * The build and wallet-api pair of these cases (fixtures/hosted-wallet.ts, featurePair): with the switch set `test` the
 * DEV pair, whose wallet-api has `walletManagement` on; with the switch set `prd` the STG pair, whose wallet-api runs
 * the switches of Production.
 */
const ENV = featurePair();

// Another wallet's recovery words, made here; the camera of this file's browser shows the QR code of its account key.
// Chromium reads the video when it starts, so the file is written before the browser of this file launches. The DEV
// build calls dev.api.dfx.swiss, which only this browser resolves, to tls-edge.
const SCANNED_MNEMONIC = ethers.Wallet.createRandom().mnemonic.phrase;
const SCANNED_VPUB = regtestAccountVpub(SCANNED_MNEMONIC);
test.use({
  launchOptions: {
    args: [...HOSTED_RESOLVER_ARGS, ...fakeCameraArgs(writeQrVideo('passkey-wallets-vpub', SCANNED_VPUB))],
  },
});

type AccountWallet = { id: string; kind: string; blockchain: string; descriptor: string | null };

/** The further wallets wallet-api keeps for the account, oldest first. */
async function accountWallets(walletAccountId: string): Promise<AccountWallet[]> {
  return walletDb<AccountWallet>(
    `SELECT id::text, kind, blockchain, descriptor FROM account_wallet WHERE wallet_account_id = $1 ORDER BY created_at`,
    [walletAccountId],
    ENV,
  );
}

/** The fixed addresses of one wallet. */
async function walletAddresses(walletId: string): Promise<string[]> {
  const rows = await walletDb<{ address: string }>(
    `SELECT address FROM account_wallet_address WHERE wallet_id = $1 ORDER BY chain NULLS FIRST, derivation_index`,
    [walletId],
    ENV,
  );
  return rows.map((row) => row.address);
}

/** Records the body and URL of every request the page sends, to check that no secret leaves it. */
function recordRequests(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (request: Request) => {
    sent.push(`${request.method()} ${request.url()}\n${request.postData() ?? ''}`);
  });
  return sent;
}

/** Settings › Manage wallets: the list of the account's wallets. */
async function openWallets(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /^Manage wallets/ }).click();
  await expect(page.getByRole('dialog', { name: 'Wallets' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Wallets' })).toBeVisible({ timeout: 30_000 });
}

/** Add wallet › `kind`, then the name and the value as a visitor pastes them. */
async function fillAdd(page: Page, kind: RegExp, name: string, value: string): Promise<void> {
  await page.getByRole('button', { name: 'Add wallet' }).click();
  await page.getByRole('button', { name: kind }).click();
  const sheet = page.getByRole('dialog', { name: 'Add wallet' });
  await sheet.getByLabel('Name').fill(name);
  await sheet.getByLabel(/^(Addresses, one per line|Extended public key|Private key \(WIF\))$/).fill(value);
}

async function submitAdd(page: Page): Promise<void> {
  await page.getByRole('dialog', { name: 'Add wallet' }).getByRole('button', { name: 'Add wallet' }).click();
  await expect(page.getByRole('list', { name: 'Wallets' })).toBeVisible({ timeout: 30_000 });
}

/** The row of a wallet in the list. */
function walletRow(page: Page, name: string) {
  return page.getByRole('list', { name: 'Wallets' }).getByRole('button').filter({ hasText: name });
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

/**
 * Opens a new wallet on the build of ENV. `on` is the position of the switch walletManagement in the set of the run
 * (fixtures/feature-switches.ts); while it is off the further wallets are unreachable, which this proves before it
 * returns: Settings has no Wallets entry, the page asks wallet-api for no wallet, and wallet-api refuses the wallet
 * list where its own switch is off. A case goes on with the function only while `on` is true.
 */
async function newWallet(
  page: Page,
  name: string,
): Promise<{ walletAccountId: string; sent: string[]; origin: string; on: boolean }> {
  await allowHostedNames(page);
  const device = await installPrfAuthenticator(page);
  const sent = recordRequests(page);
  const origin = await ensureLocalBuildPage(ENV);
  await openWalletAt(page, origin);
  await registerWallet(page, name);
  const credentialId = await device.onlyCredentialId();
  const account = await waitFor(
    `wallet-api ${ENV} to store the passkey`,
    () => walletAccountOfCredential(credentialId, ENV),
    (row) => row !== undefined,
  );
  const on = followSwitch('walletManagement');
  if (!on) {
    await expectNoSettingsEntry(page, [/^Manage wallets/]);
    await expect(page.getByRole('dialog', { name: 'Wallets' })).toHaveCount(0);
    expect(sent.filter((request) => /^\w+ [^\n]*\/v1\/wallet\/wallets/.test(request))).toEqual([]);
    await expectWalletApiSideOff('walletManagement', ENV);
  }
  return { walletAccountId: account!.wallet_account_id, sent, origin, on };
}

test.describe('Passkey wallet: further wallets with wallet-api', () => {
  // A test that timed out inside a switch of the stack may not have switched it back; every test starts with
  // wallet-api reachable and the price source answering.
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    await setPriceMockMode('ok');
  });

  test('wallet-api of the pair answers the further wallets in the position it runs', async () => {
    // A wallets route checks its switch before the session (403 WalletFeatureDisabled when off), so without a session
    // it answers 401 only while the switch is on.
    const on = followWalletApiFeature(await walletApiFeatures(ENV), 'walletManagement');
    const answer = await walletApiGet('/v1/wallet/wallets', ENV);
    expect(answer.status).toBe(on ? 401 : 403);
    expect((answer.body as { code?: string }).code).toBe(on ? 'SessionRequired' : 'WalletFeatureDisabled');
  });

  test('the list shows the passkey wallet, which cannot be removed', async ({ page }) => {
    test.setTimeout(180_000);
    if (!(await newWallet(page, 'E2E wallets list')).on) return;
    await openWallets(page);

    const passkey = walletRow(page, 'Passkey wallet');
    await expect(passkey).toContainText('Shown on the wallet home');
    await passkey.click();
    await expect(page.getByRole('dialog', { name: 'Wallet' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove wallet' })).toHaveCount(0);
  });

  test('watch-only addresses: added, synced with their balance, named on this device only, removed', async ({
    page,
  }) => {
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

    // wallet-api stored an address wallet with both addresses, and no name: the name stays on this device.
    const [stored] = await waitFor(
      'the address wallet',
      () => accountWallets(walletAccountId),
      (r) => r.length === 1,
    );
    expect(stored).toMatchObject({ kind: 'address', blockchain: 'BitcoinRegtest', descriptor: null });
    expect((await walletAddresses(stored.id)).sort()).toEqual([first, second].sort());
    const [{ text }] = await walletDb<{ text: string }>(
      `SELECT row_to_json(w)::text AS text FROM account_wallet w WHERE id = $1`,
      [stored.id],
      ENV,
    );
    expect(text).not.toContain('Savings watch');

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

  test('an account key read with the camera and an address pasted from the clipboard are added', async ({ page }) => {
    test.setTimeout(300_000);
    const { walletAccountId, origin, on } = await newWallet(page, 'E2E wallets scan');
    if (!on) return;
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    await openWallets(page);
    const sheet = page.getByRole('dialog', { name: 'Add wallet' });

    // Scan QR code opens the camera; the first code it reads lands in the field and the form comes back.
    await page.getByRole('button', { name: 'Add wallet' }).click();
    await page.getByRole('button', { name: /^Extended public key/ }).click();
    await sheet.getByLabel('Name').fill('Scanned account');
    await sheet.getByRole('button', { name: 'Scan QR code' }).click();
    await expect(sheet.getByLabel('Extended public key')).toHaveValue(SCANNED_VPUB, { timeout: 30_000 });
    await expect(sheet.getByLabel('Name')).toHaveValue('Scanned account');
    await submitAdd(page);
    await expect(walletRow(page, 'Scanned account')).toContainText('Watch-only');

    // wallet-api stored the scanned key: its first receive address is the one BIP-84 computes here from the words.
    const [scanned] = await waitFor(
      'the scanned xpub wallet',
      () => accountWallets(walletAccountId),
      (r) => r.length === 1,
    );
    expect(scanned.kind).toBe('xpub');
    expect(await walletAddresses(scanned.id)).toContain(regtestReceiveAddress(SCANNED_MNEMONIC, 0));

    // Paste takes the text of the clipboard, trimmed.
    const pasted = await receiverAddress();
    await page.evaluate((text) => navigator.clipboard.writeText(text), `  ${pasted}\n`);
    await page.getByRole('button', { name: 'Add wallet' }).click();
    await page.getByRole('button', { name: /^Addresses/ }).click();
    await sheet.getByLabel('Name').fill('Pasted address');
    await sheet.getByRole('button', { name: 'Paste' }).click();
    await expect(sheet.getByLabel('Addresses, one per line')).toHaveValue(pasted);
    await submitAdd(page);
    await expect(walletRow(page, 'Pasted address')).toContainText('Watch-only');

    const stored = await waitFor(
      'the pasted address wallet',
      () => accountWallets(walletAccountId),
      (r) => r.length === 2,
    );
    expect(stored[1].kind).toBe('address');
    expect(await walletAddresses(stored[1].id)).toEqual([pasted]);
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
    await page.getByRole('dialog', { name: 'Add wallet' }).getByRole('button', { name: 'Back' }).click();
    await page.getByRole('dialog', { name: 'Add wallet' }).getByRole('button', { name: 'Back' }).click();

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

    // While walletReload is on and wallet-api hands out the session's reload secret (passkey-reload.spec.ts), a reload
    // keeps the open wallet without a passkey sign-in. The further wallets are not kept: they need the passkey's slot
    // key, which only a passkey sign-in gives (CONTRIBUTING.md, "Reload of the passkey wallet"), so Settings offers no
    // "Manage wallets" in the restored session. Without the kept wallet a reload asks for the passkey.
    const signIns = countPasskeySignIns(page);
    const kept =
      followSwitch('walletReload') && followWalletApiFeature(await walletApiFeatures(ENV), 'sessionReloadSecret');
    await page.reload();
    if (kept) {
      await expectDesk(page);
      expect(signIns()).toBe(0);
      await page.getByRole('button', { name: 'Settings' }).click();
      const settings = page.getByRole('dialog', { name: 'Settings' });
      await expect(settings).toBeVisible();
      await expect(settings.getByRole('button', { name: /^Manage wallets/ })).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(settings).toBeHidden();
    } else {
      await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Log in' }).click();
      await expectDesk(page);
      expect(signIns()).toBe(1);
      await openWallets(page);
      await expect(walletRow(page, name)).toBeVisible();
      return;
    }

    // After "Use another passkey" and a new passkey sign-in the name comes back from the ciphertext, opened with the
    // same passkey on this device.
    await signOutWallet(page);
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Log in' }).click();
    await expectDesk(page);
    expect(signIns()).toBe(1);
    await openWallets(page);
    await expect(walletRow(page, name)).toBeVisible();
  });
});
