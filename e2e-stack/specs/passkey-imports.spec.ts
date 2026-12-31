/**
 * Imported wallets of the passkey wallet (M-03 part B) against the real wallet-api, end to end: the real frontend,
 * wallet-api with its own Postgres and sync service, and the Bitcoin regtest chain (bitcoind + electrs). The device
 * is the Chromium virtual authenticator with the PRF extension (fixtures/passkey-wallet.ts): the slot key of the
 * imports comes from a real PRF output of the logged-in passkey, and the words are encrypted on the page.
 *
 * Owns no route: the imports live in a sheet of the /wallet desk (Settings › Imported wallets), whose routes
 * auth.spec.ts claims (registry/auth-account.ts).
 *
 * Covered: an import stored only as ciphertext with one passkey-PRF slot, opened again after a new login; an own
 * wallet for a BIP-39 passphrase; refusal of a duplicate and of the 21st import; the warning when the passkey is
 * blocked; invisibility for another account (and its refusal of the same words); complete removal; a payment to and
 * from the import on regtest up to its confirmation; a cancelled prepared payment whose coins are free at once
 * (wallet-api#94), and removal once the payment is final.
 *
 * What the tests plant: nothing in wallet-api. The recovery words are made in the test (fixtures/bip84.ts), and
 * every address the screen shows is checked against an address the test derives from those words itself. Outcomes
 * are checked on the screen first, then where they land: wallet-api's tables and the chain. After each test its
 * imports are deleted in wallet-api's database, so the sync service is not left with their addresses (afterEach).
 *
 * Not covered here: spending from Taproot, Nested SegWit and Legacy addresses (E-28: shown read-only by the app,
 * covered by the unit tests of the sheet), and the imports of a password account under its `passphrase` slot
 * (passkey-imports-password.spec.ts, on the isolated loc build, whose wallet-api feature `passwordWallet` it reads).
 */

import type { Browser, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { randomMnemonic, regtestReceiveAddress } from './fixtures/bip84';
import { followSwitch } from './fixtures/follow-switch';
import {
  blockButton,
  blockStep,
  expectNoSettingsEntry,
  installPrfAuthenticator,
  openSettingsGroup,
  openWallet,
  registerWallet,
  SIGN_IN,
  type VirtualPasskeyDevice,
} from './fixtures/passkey-wallet';
import { recordRequests } from './fixtures/switch-off';
import { blockCount, mempoolTxids, mineBlocks, payTo, receivedSats, receiverAddress } from './fixtures/regtest';
import {
  outgoingTransactions,
  setPriceMockMode,
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  walletAccountOfCredential,
  walletDb,
} from './fixtures/wallet-api';
import { fillSecret, NO_RECORDING } from './fixtures/no-recording';

// Recovery words or keys are on the page: a failure keeps no recording of it.
test.use(NO_RECORDING);

const MAX_IMPORTS = 20;

/** Opens Settings › Imported wallets and returns the sheet. */
async function openImports(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Security');
  await page.getByRole('button', { name: /^Imported wallets/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Imported wallets' });
  await expect(sheet.getByRole('button', { name: 'Add existing wallet' })).toBeVisible({ timeout: 30_000 });
  return sheet;
}

/**
 * Adds an import the way a visitor does and returns the first address the form showed for comparison. Waits for the
 * new entry in the list unless `refusal` is given; then waits for that refusal and leaves the form open.
 */
async function addImport(
  sheet: Locator,
  input: { words: string; name: string; passphrase?: string },
  refusal?: string,
): Promise<string> {
  await sheet.getByRole('button', { name: 'Add existing wallet' }).click();
  await fillSecret(sheet.getByLabel('Recovery words'), input.words);
  if (input.passphrase !== undefined) {
    await sheet.getByLabel('This wallet uses a BIP39 passphrase (advanced)').check();
    await fillSecret(sheet.getByLabel(/^BIP39 passphrase/), input.passphrase);
  }
  const preview = sheet.locator('p', { hasText: 'First address' }).locator('b');
  await expect(preview).toHaveText(/^bcrt1q/, { timeout: 30_000 });
  const firstAddress = (await preview.textContent()) ?? '';
  await sheet.getByLabel('Name', { exact: true }).fill(input.name);
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  if (refusal !== undefined) {
    await expect(sheet.getByRole('alert')).toHaveText(refusal, { timeout: 60_000 });
  } else {
    await expect(sheet.getByRole('button', { name: input.name, exact: true })).toBeVisible({ timeout: 60_000 });
  }
  return firstAddress;
}

/** Opens an import from the list and waits for its screen. */
async function openImport(sheet: Locator, name: string): Promise<void> {
  await sheet.getByRole('button', { name, exact: true }).click();
  await expect(sheet.getByRole('heading', { level: 3, name })).toBeVisible({ timeout: 60_000 });
}

/** The receive address the screen of an opened import shows. */
async function importReceiveAddress(sheet: Locator): Promise<string> {
  const address = sheet.getByRole('heading', { level: 4, name: 'Receive' }).locator('xpath=following-sibling::p[1]');
  await expect(address).toHaveText(/^bcrt1q[02-9ac-hj-np-z]{38,58}$/, { timeout: 60_000 });
  return (await address.textContent()) ?? '';
}

/** The balance row of one address type of the opened import. */
function balanceRow(sheet: Locator, label: string): Locator {
  return sheet.getByRole('list', { name: 'Balance' }).getByRole('listitem').filter({ hasText: label });
}

/**
 * The import's screen reads balance and history when it opens. Goes back to the list and opens the import again, as a
 * visitor would, until `shown` is visible.
 */
async function reopenUntilShown(sheet: Locator, name: string, shown: Locator, timeoutMs = 120_000): Promise<void> {
  const started = Date.now();
  for (;;) {
    // Balance and history load after the screen opened. Each round waits up to 10 s for them; every reopen reads
    // the list again (120 reads an hour per account) and the four balances.
    const remaining = timeoutMs - (Date.now() - started);
    if (remaining <= 10_000) {
      await expect(shown, `still not shown after reopening for ${timeoutMs} ms`).toBeVisible({
        timeout: Math.max(remaining, 1),
      });
      return;
    }
    try {
      await expect(shown).toBeVisible({ timeout: 10_000 });
      return;
    } catch {
      await sheet.getByRole('button', { name: 'Back' }).click();
      await openImport(sheet, name);
    }
  }
}

/** wallet-api's id of a passkey (`passkey_credential.id`), which the PRF slots of the imports refer to. */
async function credentialRowId(credentialId: string): Promise<string> {
  const rows = await walletDb<{ id: string }>(`SELECT id FROM passkey_credential WHERE credential_id = $1`, [
    credentialId,
  ]);
  return rows[0].id;
}

type StoredImport = { id: string; purpose: string; format_version: number; alg: string; ciphertext: Buffer };

async function importsOfAccount(walletAccountId: string): Promise<StoredImport[]> {
  return walletDb<StoredImport>(
    `SELECT id, purpose, format_version, alg, ciphertext FROM encrypted_secret WHERE wallet_account_id = $1
      ORDER BY created_at`,
    [walletAccountId],
  );
}

async function slotsOfImport(importId: string): Promise<{ kind: string; credential_id: string | null }[]> {
  return walletDb(`SELECT kind, credential_id FROM encrypted_secret_slot WHERE encrypted_secret_id = $1`, [importId]);
}

/** Rows wallet-api keeps for one import besides its ciphertext: slots, descriptors and their watched addresses. */
async function rowsOfImport(importId: string): Promise<{ slots: number; descriptors: number; watched: number }> {
  const [row] = await walletDb<{ slots: number; descriptors: number; watched: number }>(
    `SELECT (SELECT count(*)::int FROM encrypted_secret_slot WHERE encrypted_secret_id = $1) AS slots,
            (SELECT count(*)::int FROM btc_wallet_descriptor WHERE encrypted_secret_id = $1) AS descriptors,
            (SELECT count(*)::int FROM btc_watched_address w JOIN btc_wallet_descriptor d ON d.id = w.descriptor_id
              WHERE d.encrypted_secret_id = $1) AS watched`,
    [importId],
  );
  return row;
}

/**
 * Waits until the sync service watches the addresses of the import's descriptors and has read each of them. Until then
 * wallet-api answers the import as still being read, and the screen says so instead of a receive address (a visitor
 * opens it again a moment later); a test that is not about that state waits here first.
 */
// 160 addresses take about 20 s in a work VM; a GitHub runner, with the wallets of the other specs syncing too, is slower.
async function waitForImportSynced(importId: string, timeoutMs = 300_000): Promise<void> {
  await waitFor(
    'the sync service to read the addresses of the import',
    async () => {
      const [row] = await walletDb<{ watched: number; unread: number }>(
        `SELECT count(*)::int AS watched, count(*) FILTER (WHERE w.synced_at IS NULL)::int AS unread
           FROM btc_watched_address w JOIN btc_wallet_descriptor d ON d.id = w.descriptor_id
          WHERE d.encrypted_secret_id = $1`,
        [importId],
      );
      return row;
    },
    (row) => row.watched > 0 && row.unread === 0,
    timeoutMs,
  );
}

/** The accounts the running test created; their imports are cleared after it (see afterEach). */
const accountsOfTest = new Set<string>();

/** The account of the only passkey of `device`. */
async function accountOf(device: VirtualPasskeyDevice): Promise<string> {
  const account = await waitFor(
    'wallet-api to store the passkey',
    async () => walletAccountOfCredential(await device.onlyCredentialId()),
    (row) => row !== undefined,
  );
  accountsOfTest.add(account!.wallet_account_id);
  return account!.wallet_account_id;
}

/** A second visitor with a device and a passkey wallet of their own, in a browser context of their own. */
async function otherVisitor(
  browser: Browser,
): Promise<{ page: Page; device: VirtualPasskeyDevice; close: () => Promise<void> }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const device = await installPrfAuthenticator(page);
  await openWallet(page);
  await registerWallet(page, 'E2E other visitor');
  return { page, device, close: () => context.close() };
}

/** The page's requests to wallet-api's imported-seed routes since the case began (beforeEach). */
let importRequests: string[] = [];

/**
 * The switch walletSeedImport in the set of the run (followSwitch, recorded on the case). While it is off the imports are
 * unreachable: the session builds no ImportedWallets, so Settings has no "Imported wallets" row, the sheet cannot open,
 * and the page sends no request to wallet-api's imported-seed routes (which have no switch of their own in wallet-api).
 * Returns whether the case goes on with the function.
 */
async function importsOn(page: Page): Promise<boolean> {
  if (followSwitch('walletSeedImport')) return true;
  await expectNoSettingsEntry(page, [/^Imported wallets/]);
  await expect(page.getByRole('dialog', { name: 'Imported wallets' })).toHaveCount(0);
  expect(importRequests, 'requests to the imported-seed routes').toEqual([]);
  return false;
}

test.describe('Imported wallets of the passkey wallet', () => {
  test.beforeEach(async ({ page }) => {
    importRequests = recordRequests(page, ['/v1/wallet/imported-seeds']);
    await setWalletApiReachable(true);
    await setPriceMockMode('ok');
  });

  // Each import gives the sync service 160 addresses to read (four script types, receive and change, gap limit 20);
  // the limit test alone leaves 3 200. Left behind, they would keep it busy while the later tests of the run wait for
  // their own addresses. The outcomes are checked by then, so the test's imports are deleted here, in wallet-api's
  // database: removal through the screen is the subject of its own test, and the limit test has used most of the
  // account's write budget of 30 an hour. Deleting an import deletes its slots, descriptors and watched addresses.
  test.afterEach(async () => {
    const accounts = [...accountsOfTest];
    accountsOfTest.clear();
    if (accounts.length > 0) {
      await walletDb(`DELETE FROM encrypted_secret WHERE wallet_account_id = ANY($1::uuid[])`, [accounts]);
    }
  });

  test('an import is stored only as ciphertext with a passkey slot and opens again after a new login', async ({
    page,
  }) => {
    test.setTimeout(600_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E import wallet');
    const account = await accountOf(device);
    if (!(await importsOn(page))) return;

    const words = randomMnemonic();
    const name = 'E2E savings';
    let sheet = await openImports(page);
    const firstAddress = await addImport(sheet, { words, name });
    // The form showed the first BIP-84 address the test derives from the words on its own.
    expect(firstAddress).toBe(regtestReceiveAddress(words, 0));

    // wallet-api holds one ciphertext of format 1 under AES-256-GCM and one slot for this passkey; neither a word,
    // nor the name, nor the address is in it as plaintext.
    const [stored] = await importsOfAccount(account);
    expect(stored).toMatchObject({ purpose: 'imported-seed', format_version: 1, alg: 'A256GCM' });
    const bytes = stored.ciphertext.toString('latin1');
    const secrets = [...words.split(' ').filter((word) => word.length >= 4), name, firstAddress];
    const readable = secrets.filter((plain) => bytes.includes(plain)).length;
    expect(readable, 'words, name and address the ciphertext holds as plaintext').toBe(0);
    expect(await slotsOfImport(stored.id)).toEqual([
      { kind: 'passkey-prf', credential_id: await credentialRowId(await device.onlyCredentialId()) },
    ]);
    const descriptors = await waitFor(
      'the four descriptors of the import',
      async () => (await rowsOfImport(stored.id)).descriptors,
      (count) => count === 4,
    );
    expect(descriptors).toBe(4);
    await waitForImportSynced(stored.id);

    // A reload ends the session; a new login with the same passkey opens the import with its name and addresses.
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
    sheet = await openImports(page);
    await openImport(sheet, name);
    expect(await importReceiveAddress(sheet)).toBe(regtestReceiveAddress(words, 0));
    await expect(sheet.getByText('No transactions yet.')).toBeVisible({ timeout: 30_000 });

    // The words come back from the ciphertext only after the warning is acknowledged.
    await sheet
      .getByLabel('Anyone who sees these words can take the coins. Show them only where nobody watches.')
      .check();
    await sheet.getByRole('button', { name: 'Show recovery words' }).click();
    const shown = sheet.getByRole('listitem').filter({ hasText: /^\d+\. / });
    await expect(shown).toHaveCount(12, { timeout: 30_000 });
    const again = (await shown.allInnerTexts()).map((text) => text.replace(/^\d+\.\s*/, '').trim()).join(' ');
    expect(again === words, 'the shown words are the imported ones').toBe(true);
  });

  test('a BIP39 passphrase opens its own wallet', async ({ page }) => {
    test.setTimeout(600_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E passphrase wallet');
    const account = await accountOf(device);
    if (!(await importsOn(page))) return;

    const words = randomMnemonic();
    const passphrase = 'E2E passphrase 25th word';
    const sheet = await openImports(page);
    const firstAddress = await addImport(sheet, { words, name: 'E2E with passphrase', passphrase });
    expect(firstAddress).toBe(regtestReceiveAddress(words, 0, passphrase));
    expect(firstAddress).not.toBe(regtestReceiveAddress(words, 0));

    const [stored] = await importsOfAccount(account);
    await waitForImportSynced(stored.id);
    await openImport(sheet, 'E2E with passphrase');
    expect(await importReceiveAddress(sheet)).toBe(regtestReceiveAddress(words, 0, passphrase));
    await sheet
      .getByLabel('Anyone who sees these words can take the coins. Show them only where nobody watches.')
      .check();
    await sheet.getByRole('button', { name: 'Show recovery words' }).click();
    await expect(sheet.getByText(`BIP39 passphrase: ${passphrase}`)).toBeVisible({ timeout: 30_000 });

    // The same words without the passphrase are another wallet, so they are no duplicate.
    await sheet.getByRole('button', { name: 'Back' }).click();
    expect(await addImport(sheet, { words, name: 'E2E without passphrase' })).toBe(regtestReceiveAddress(words, 0));
  });

  test('a duplicate and the 21st import are refused', async ({ page }) => {
    test.setTimeout(900_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E limit wallet');
    const account = await accountOf(device);
    if (!(await importsOn(page))) return;
    const sheet = await openImports(page);

    const first = randomMnemonic();
    await addImport(sheet, { words: first, name: 'E2E limit 1' });
    await addImport(sheet, { words: first, name: 'E2E limit copy' }, 'This wallet is already in your account.');
    // The refused copy was deleted again: only the first one is stored.
    expect(await importsOfAccount(account)).toHaveLength(1);
    await sheet.getByRole('button', { name: 'Cancel', exact: true }).click();

    for (let index = 2; index <= MAX_IMPORTS; index += 1) {
      await addImport(sheet, { words: randomMnemonic(), name: `E2E limit ${index}` });
    }
    expect(await importsOfAccount(account)).toHaveLength(MAX_IMPORTS);

    await addImport(
      sheet,
      { words: randomMnemonic(), name: 'E2E limit 21' },
      `You can add up to ${MAX_IMPORTS} wallets.`,
    );
    // wallet-api refused the 21st; nothing of it is left.
    expect(await importsOfAccount(account)).toHaveLength(MAX_IMPORTS);
  });

  test('blocking the passkey warns about the imports only it opens', async ({ page }) => {
    test.setTimeout(300_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E block import wallet');
    const account = await accountOf(device);
    if (!(await importsOn(page))) return;
    const sheet = await openImports(page);
    await addImport(sheet, { words: randomMnemonic(), name: 'E2E only this passkey' });
    const [stored] = await importsOfAccount(account);
    await sheet.getByRole('button', { name: 'Close', exact: true }).last().click();

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Danger zone' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    const block = blockStep(page);
    await expect(block.getByRole('note').filter({ hasText: 'imported wallets' })).toHaveText(
      'After this, DFX can no longer open these imported wallets: E2E only this passkey. Do you have their recovery words?',
      { timeout: 30_000 },
    );
    // A warning, never a forced step: blocking works as before.
    await block.getByLabel('I understand that this cannot be undone.').check();
    await blockButton(block).click();
    await expect(page.getByText('The DFX Web Wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });

    // The slot of the blocked passkey is gone; the ciphertext is left that no passkey of the account can open.
    expect(await slotsOfImport(stored.id)).toEqual([]);
  });

  test('another account sees no import and cannot add the same words', async ({ page, browser }) => {
    test.setTimeout(300_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E owner wallet');
    const owner = await accountOf(device);
    if (!(await importsOn(page))) return;
    const words = randomMnemonic();
    await addImport(await openImports(page), { words, name: 'E2E private import' });

    const other = await otherVisitor(browser);
    try {
      const sheet = await openImports(other.page);
      // Neither the import nor an entry it could not open: the list of the other account is empty.
      await expect(sheet.getByRole('button', { name: 'E2E private import' })).toHaveCount(0);
      await expect(sheet.getByText('This passkey cannot open this wallet.')).toHaveCount(0);
      await addImport(
        sheet,
        { words, name: 'E2E taken import' },
        'This wallet belongs to another DFX Web Wallet. It cannot be added here.',
      );
      // The other account's refused copy was deleted again; the owner keeps the one import.
      expect(await importsOfAccount(await accountOf(other.device))).toEqual([]);
    } finally {
      await other.close();
    }
    expect(await importsOfAccount(owner)).toHaveLength(1);
  });

  test('removing an import deletes its ciphertext, slots, descriptors and watched addresses', async ({ page }) => {
    test.setTimeout(300_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E remove wallet');
    const account = await accountOf(device);
    if (!(await importsOn(page))) return;
    const sheet = await openImports(page);
    await addImport(sheet, { words: randomMnemonic(), name: 'E2E to remove' });
    const [stored] = await importsOfAccount(account);
    await waitFor(
      'the sync service to watch the import',
      () => rowsOfImport(stored.id),
      (rows) => rows.watched > 0,
    );

    await openImport(sheet, 'E2E to remove');
    await sheet.getByRole('button', { name: 'Remove wallet' }).click();
    await expect(
      sheet.getByText('To add this wallet again later, you need its recovery words. Remove it now?'),
    ).toBeVisible();
    // The question brings itself into view with both answers, before any click scrolls to them.
    await expect(sheet.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 });
    await expect(sheet.getByRole('button', { name: 'Remove wallet' })).toBeInViewport({ ratio: 1 });
    await sheet.getByRole('button', { name: 'Remove wallet' }).click();
    await expect(sheet.getByRole('button', { name: 'E2E to remove' })).toHaveCount(0, { timeout: 30_000 });
    await expect(sheet.getByRole('button', { name: 'Add existing wallet' })).toBeVisible();

    expect(await importsOfAccount(account)).toEqual([]);
    expect(await rowsOfImport(stored.id)).toEqual({ slots: 0, descriptors: 0, watched: 0 });
  });

  test('a payment to the import arrives, a cancelled payment frees its coins at once, and a payment is sent and confirmed', async ({
    page,
  }) => {
    test.setTimeout(900_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E import payment wallet');
    const account = await accountOf(device);
    if (!(await importsOn(page))) return;
    const words = randomMnemonic();
    const name = 'E2E spending import';
    const sheet = await openImports(page);
    await addImport(sheet, { words, name });
    const [stored] = await importsOfAccount(account);
    await waitForImportSynced(stored.id);
    await openImport(sheet, name);
    const address = await importReceiveAddress(sheet);
    expect(address).toBe(regtestReceiveAddress(words, 0));

    // Into the import: one coin of 200 000 sats, first in the mempool, then confirmed.
    const incoming = await payTo(address, 200_000);
    const history = sheet.getByRole('list', { name: 'History' });
    await reopenUntilShown(sheet, name, history.getByRole('listitem').filter({ hasText: '+0.00200000 BTC' }));
    await mineBlocks(1);
    await waitForChainTip(await blockCount());
    await reopenUntilShown(
      sheet,
      name,
      history
        .getByRole('listitem')
        .filter({ hasText: incoming.slice(0, 12) })
        .filter({ hasText: '+0.00200000 BTC' }),
    );
    await expect(balanceRow(sheet, 'Native SegWit (BIP84)')).toContainText('0.00200000 BTC');
    await waitForAccountSynced(account);

    // A prepared payment of almost the whole coin is cancelled at the review: wallet-api releases it at once, so the
    // same coin can be prepared again right away (before wallet-api#94 it stayed reserved until the payment expired).
    const destination = await receiverAddress();
    const review = async (btc: string) => {
      await sheet.getByLabel('Recipient address').fill(destination);
      await sheet.getByLabel('Amount in BTC').fill(btc);
      await sheet.getByRole('button', { name: 'Review payment' }).click();
      await expect(sheet.getByRole('button', { name: 'Confirm and send' })).toBeVisible({ timeout: 60_000 });
      await expect(sheet.getByText(destination)).toBeVisible();
    };
    await review('0.0019');
    await sheet.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(sheet.getByRole('button', { name: 'Review payment' })).toBeVisible({ timeout: 30_000 });
    const cancelled = await waitFor(
      'the cancelled payment to be released',
      () =>
        walletDb<{ released: boolean; submitted_at: Date | null }>(
          `SELECT expires_at <= now() AS released, submitted_at FROM bitcoin_prepared_payment
            WHERE encrypted_secret_id = $1`,
          [stored.id],
        ),
      (rows) => rows.length === 1 && rows[0].released,
    );
    expect(cancelled[0].submitted_at).toBeNull();

    // The same coin again, now sent: signed on the device, broadcast by the sync service, confirmed.
    await review('0.00015');
    await expect(sheet.getByText('Amount: 0.00015000 BTC')).toBeVisible();
    await sheet.getByRole('button', { name: 'Confirm and send' }).click();
    const sent = sheet.getByRole('status').filter({ hasText: /^Sent\. Transaction: [0-9a-f]{64}$/ });
    await expect(sent).toBeVisible({ timeout: 60_000 });
    const txid = ((await sent.textContent()) ?? '').replace('Sent. Transaction: ', '');

    const [outgoing] = await waitFor(
      'the payment from the import to be broadcast',
      () => outgoingTransactions(account),
      (rows) => rows[0]?.status === 'broadcast',
    );
    expect(outgoing).toMatchObject({ txid, amount: '15000', destination });
    const fromImport = await walletDb<{ encrypted_secret_id: string }>(
      `SELECT encrypted_secret_id FROM btc_outgoing_transaction WHERE txid = $1`,
      [txid],
    );
    expect(fromImport).toEqual([{ encrypted_secret_id: stored.id }]);
    expect(await mempoolTxids()).toContain(txid);

    await mineBlocks(1);
    await waitFor(
      'the payment from the import to be confirmed',
      () => outgoingTransactions(account),
      (rows) => rows[0]?.status === 'confirmed',
    );
    expect(await receivedSats(destination, 1)).toBe(15_000);

    // Once the payment is final the import can be removed.
    await reopenUntilShown(sheet, name, history.getByRole('listitem').filter({ hasText: '-0.000' }));
    await sheet.getByRole('button', { name: 'Remove wallet' }).click();
    await sheet.getByRole('button', { name: 'Remove wallet' }).click();
    // The wallet's own page has no button with its name: only the list, shown once wallet-api has answered, tells.
    await expect(sheet.getByRole('button', { name: 'Add existing wallet' })).toBeVisible({ timeout: 30_000 });
    await expect(sheet.getByRole('button', { name, exact: true })).toHaveCount(0, { timeout: 30_000 });
    expect(await importsOfAccount(account)).toEqual([]);
  });
});
