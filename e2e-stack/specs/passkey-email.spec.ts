/**
 * The wallet of an e-mail address and a password, without a passkey (wallet-api feature `emailPasswordLogin`, which the app
 * reads from `features` of `GET /v1/wallet/config`, with the app's `passwordWallet`; DFXswiss/app#2065 on DFXswiss/wallet-api#183 and DFXswiss/packages#356), against the real
 * wallet-api: the real frontend, wallet-api with its own Postgres and sync service, and the Bitcoin regtest chain. No
 * authenticator is installed: nothing of it asks the browser for a passkey.
 *
 * The cases run on the isolated loc build of the app (compose.yml frontend-locdev, test.json) on
 * http://localhost:3005 against wallet-api of DEV's profile (wallet-api-locdev) behind front-api-locdev (compose.yml, "The isolated loc build on DEV's wallet-api profile"), as
 * passkey-imports-password.spec.ts does, because they need wallet-api's features `passwordWallet` and
 * `emailPasswordLogin`, which its environment files set (src/config/environments/ of wallet-api). The first case checks
 * that they are on there. wallet-api reports `emailPasswordLogin` as its effective state: on only while the two secrets
 * of the e-mail login are set as well (`WALLET_EMAIL_LOOKUP_SECRET` and `WALLET_EMAIL_VERIFIER_SECRET`, wallet-api
 * README "Configuration"), which compose.yml gives `wallet-api-dev` as throwaway values of the harness.
 *
 * Owns no route: the e-mail steps live on /wallet, whose routes auth.spec.ts claims (registry/auth-account.ts).
 *
 * Covered: a visitor creates a wallet with an e-mail address and a password; wallet-api keeps its seed as the password
 * wallet's ciphertext; it receives a payment on regtest and sends one, which the sync service broadcasts (confirmed with
 * its wallet password in the prompt while wallet-api's transactionPasskeyConfirmation is on, without a prompt while it
 * is off); its recovery
 * words open with the password and derive the address it shows; Sign out shows the e-mail step again and the password
 * opens it; a reload without "Keep the wallet unlocked on this device" asks for the password; a second browser opens
 * the same wallet with the address and the password; a wrong password is refused with wallet-api's answer; a password
 * change replaces the password for the next sign-in.
 *
 * The cases follow the switches the screens depend on: the history row of the payment reads «Received» while the merged
 * history shows (app switch walletBusinessHistory and wallet-api's dfxHistory) and «Received Bitcoin» otherwise, and the
 * settings groups Security, Export and Help are opened as a visitor does (openSettingsGroup), whatever the position of
 * walletSettingsGroups.
 *
 * What the tests plant: nothing in wallet-api. Each run uses a new address, so the cases do not depend on each other's
 * accounts. Outcomes are checked on the screen first, then in wallet-api's tables.
 */

import type { Browser, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { regtestReceiveAddress } from './fixtures/bip84';
import { BUSINESS_HISTORY_SWITCH, btc, followAppSwitch, historyRegion } from './fixtures/business-history';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import {
  backToDesk,
  expectDesk,
  openReceiveAddress,
  openSendAmount,
  openSettingsGroup,
  reloadUntilShown,
} from './fixtures/passkey-wallet';
import { blockCount, mineBlocks, payTo, receiverAddress } from './fixtures/regtest';
import {
  outgoingTransactions,
  setPriceMockMode,
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  walletApiGet,
  walletApiPost,
  walletDb,
} from './fixtures/wallet-api';
import { refusePromptBeforeClick } from './passkey-virtual-authenticator';

/** The wallet-api of DEV's profile behind the isolated loc build: the environment of the harness with `passwordWallet` and `emailPasswordLogin` on. */
const ENV = 'locdev';
const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'staple battery horse 2';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build calls its local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** A new address per run: wallet-api keeps one account per address. */
function newAddress(): string {
  return `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

/** /wallet of the isolated loc build, then "Use e-mail and password". */
async function openEmailStep(page: Page): Promise<void> {
  await allowHostedNames(page);
  // The prompt /wallet opens by itself is refused; the choice it rests on offers the e-mail sign-in.
  await refusePromptBeforeClick(page);
  const origin = await ensureLocalBuildPage(ENV);
  await page.goto(`${origin}/wallet?lang=en`);
  await page.getByRole('button', { name: 'Use e-mail and password' }).click({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Log in with e-mail and password' })).toBeVisible();
}

/** The create step: address, password twice, wallet name; returns wallet-api's account id from its answer. */
async function createEmailWallet(page: Page, address: string, keepUnlocked: boolean): Promise<string> {
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await page.getByLabel('E-mail address').fill(address);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByLabel('Wallet name').fill('E2E e-mail wallet');
  const keep = page.getByLabel('Keep the wallet unlocked on this device for 7 days.');
  if (keepUnlocked) await keep.check();
  else await keep.uncheck();
  const registered = page.waitForResponse((response) => response.url().endsWith('/v1/wallet/email/register'));
  await page.getByRole('button', { name: 'Create wallet' }).click();
  const answer = await registered;
  expect(answer.status()).toBeLessThan(300);
  const { accountId } = (await answer.json()) as { accountId: string };
  await expectDesk(page);
  return accountId;
}

/** The login step: address and password, then the desk. */
async function logInWithEmail(page: Page, address: string, password: string): Promise<void> {
  const field = page.getByLabel('E-mail address');
  if ((await field.inputValue()) !== address) await field.fill(address);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
}

/** Settings › Sign out: the e-mail step shows again, with the address this tab knows. */
async function signOut(page: Page, address: string): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  // Help holds «Use another passkey» for a passkey account; opened, it shows that an e-mail account has none.
  await openSettingsGroup(page, 'Help');
  await expect(page.getByRole('button', { name: 'Reload data' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use another passkey' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel('E-mail address')).toHaveValue(address);
}

/**
 * The row of a received payment of `sats` in the desk's history, settled. While the merged history shows (the app switch
 * walletBusinessHistory and wallet-api's feature dfxHistory, both recorded on the case) it reads «Received»; otherwise
 * the wallet shows its Bitcoin history, whose row reads «Received Bitcoin».
 */
async function receivedRow(page: Page, sats: number): Promise<{ row: Locator; merged: boolean }> {
  const appOn = followAppSwitch(BUSINESS_HISTORY_SWITCH);
  const config = await walletApiGet('/v1/wallet/config', ENV);
  expect(config.status, `GET /v1/wallet/config of wallet-api ${ENV}`).toBe(200);
  const dfxHistory = (config.body as { features?: Record<string, unknown> }).features?.dfxHistory;
  if (typeof dfxHistory !== 'boolean') throw new Error(`wallet-api ${ENV} names no feature dfxHistory`);
  test.info().annotations.push({ type: 'switch', description: `wallet-api:dfxHistory=${dfxHistory ? 'on' : 'off'}` });
  const merged = appOn && dfxHistory;
  const row = historyRegion(page)
    .getByRole('button')
    .filter({ hasText: merged ? 'Received' : 'Received Bitcoin' })
    .filter({ hasText: `+${btc(sats)}` })
    .filter({ hasNotText: /Pending|Processing|Unconfirmed/ });
  return { row, merged };
}

/** The recovery words of a password account: every warning ticked, the password, then the 12 words. */
async function recoveryWordsWithPassword(page: Page, password: string): Promise<string> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Export');
  await page.getByRole('button', { name: 'Export recovery phrase' }).click();
  const warnings = page.getByTestId('passkey-recovery-warnings').getByRole('checkbox');
  for (const box of await warnings.all()) await box.check();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Show recovery phrase' }).click();
  const words = page.getByTestId('passkey-recovery-words').getByRole('listitem');
  await expect(words).toHaveCount(12, { timeout: 60_000 });
  const mnemonic = (await words.allInnerTexts()).map((text) => text.replace(/^\s*\d+\s*/, '').trim()).join(' ');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Export recovery phrase' })).toHaveCount(0);
  return mnemonic;
}

async function secondBrowserPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
}

test.describe('Wallet with e-mail and password', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
    await setPriceMockMode('ok');
  });

  test('wallet-api in DEV has the e-mail login on', async () => {
    // The routes check their switches first (403 WalletFeatureDisabled while one is off); an unknown address gets
    // parameters, so the answer does not tell whether it has an account.
    const answer = await walletApiPost('/v1/wallet/email/prelogin', { email: newAddress() }, ENV);
    expect((answer.body as { code?: string }).code).not.toBe('WalletFeatureDisabled');
    expect(answer.status).toBeLessThan(300);
    expect((answer.body as { kdf?: unknown }).kdf).toBeDefined();
    // The app offers the e-mail account only from this answer (the app has no switch of its own for it).
    const config = await walletApiGet('/v1/wallet/config', ENV);
    expect((config.body as { features?: { emailPasswordLogin?: unknown } }).features?.emailPasswordLogin).toBe(true);
  });

  test('creates a wallet, receives and sends on regtest, signs out, reloads and opens it in a second browser', async ({
    page,
    browser,
  }) => {
    test.setTimeout(900_000);
    const address = newAddress();
    await openEmailStep(page);
    const walletAccountId = await createEmailWallet(page, address, false);

    // wallet-api keeps the seed of this account as the password wallet's ciphertext, with no passkey.
    const [account] = await walletDb<{ seed_protection: string }>(
      `SELECT seed_protection FROM wallet_account WHERE id = $1`,
      [walletAccountId],
      ENV,
    );
    expect(account.seed_protection).toBe('password');
    const rows = await walletDb<{ value: string }>(
      `SELECT row_to_json(t)::text AS value FROM wallet_account t WHERE id = $1`,
      [walletAccountId],
      ENV,
    );
    expect(rows[0].value).not.toContain(address);

    // Receive: a payment on regtest shows in the history, settled, with its amount.
    const receive = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payTo(receive, 200_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount(), 60_000, ENV);
    const received = await receivedRow(page, 200_000);
    await reloadUntilShown(page, received.row, 180_000);
    await expect(received.row).toHaveCount(1);
    // The merged history shows the payment in place of the Bitcoin history, never beside it.
    if (received.merged) await expect(historyRegion(page).getByText('Received Bitcoin')).toHaveCount(0);
    await waitForAccountSynced(walletAccountId, 60_000, ENV);

    // The recovery words open with the password and derive the address the wallet showed.
    const words = await recoveryWordsWithPassword(page, PASSWORD);
    expect([0, 1, 2].map((index) => regtestReceiveAddress(words, index))).toContain(receive);

    // Send: wallet-api prepares, the device signs, the sync service broadcasts.
    const destination = await receiverAddress();
    const amount = await openSendAmount(page, destination, ENV);
    await amount.getByLabel('Amount (BTC)').fill('0.0001');
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    const review = page.getByTestId('passkey-send-review');
    await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
    // wallet-api's switch transactionPasskeyConfirmation decides the confirmation (wallet-api#176): on, the e-mail wallet
    // has no passkey and confirms the payment with its wallet password in the app's prompt; off, no prompt shows.
    const config = await walletApiGet('/v1/wallet/config', ENV);
    const features = (config.body as { features?: { transactionPasskeyConfirmation?: unknown } }).features;
    const confirmationOn = features?.transactionPasskeyConfirmation === true;
    await review.getByRole('button', { name: 'Confirm and send' }).click();
    const prompt = page.getByRole('dialog', { name: 'Confirm the payment' });
    const done = page.getByTestId('passkey-send-done');
    if (confirmationOn) {
      await expect(prompt).toBeVisible({ timeout: 30_000 });
      await prompt.getByLabel('Password', { exact: true }).fill(PASSWORD);
      await prompt.getByRole('button', { name: 'Confirm', exact: true }).click();
      await expect(prompt).toBeHidden({ timeout: 60_000 });
    }
    await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
    if (!confirmationOn) await expect(prompt).toHaveCount(0);
    const [sent] = await waitFor(
      'the payment of the e-mail wallet to be broadcast',
      () => outgoingTransactions(walletAccountId, ENV),
      (list) => list[0]?.status === 'broadcast',
    );
    expect(sent).toMatchObject({ amount: '10000', destination });
    await done.getByRole('button', { name: 'Done' }).click();
    await expectDesk(page);

    // Sign out shows the e-mail step; a wrong password is refused with wallet-api's answer, the right one opens it.
    await signOut(page, address);
    await logInWithEmail(page, address, 'not the password 0');
    await expect(page.getByRole('alert')).toHaveText('The e-mail address or the password is not correct.', {
      timeout: 60_000,
    });
    await logInWithEmail(page, address, PASSWORD);
    await expectDesk(page);

    // A reload keeps the wallet as a password wallet: without "Keep the wallet unlocked" it asks for the password.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Unlock your wallet' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Enter the password of your e-mail wallet.')).toBeVisible();
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expectDesk(page);

    // A second browser opens the same wallet with the address and the password: the same receive chain.
    const other = await secondBrowserPage(browser);
    await openEmailStep(other);
    await logInWithEmail(other, address, PASSWORD);
    await expectDesk(other);
    const otherReceive = await openReceiveAddress(other);
    expect([0, 1, 2, 3].map((index) => regtestReceiveAddress(words, index))).toContain(otherReceive);
    await other.context().close();
  });

  test('a password change replaces the password for the next sign-in', async ({ page }) => {
    test.setTimeout(600_000);
    const address = newAddress();
    await openEmailStep(page);
    await createEmailWallet(page, address, true);

    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Security');
    await page.getByRole('button', { name: 'Change password' }).click();
    const change = page.getByRole('dialog', { name: 'Change password' });
    await expect(change.getByText('Your current password confirms the change.')).toBeVisible();
    await change.getByLabel('Current password').fill(PASSWORD);
    await change.getByLabel('New password').fill(NEW_PASSWORD);
    await change.getByLabel('Confirm password').fill(NEW_PASSWORD);
    await change.getByRole('button', { name: 'Change password' }).click();
    await expect(change.getByText('The password was changed.')).toBeVisible({ timeout: 60_000 });
    await change.getByRole('button', { name: 'Close' }).last().click();
    await expect(change).toBeHidden();

    await signOut(page, address);
    await logInWithEmail(page, address, PASSWORD);
    await expect(page.getByRole('alert')).toHaveText('The e-mail address or the password is not correct.', {
      timeout: 60_000,
    });
    await logInWithEmail(page, address, NEW_PASSWORD);
    await expectDesk(page);
  });

  test('refuses a second wallet for an address that has one', async ({ page }) => {
    test.setTimeout(300_000);
    const address = newAddress();
    await openEmailStep(page);
    await createEmailWallet(page, address, true);
    await signOut(page, address);
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Confirm password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'There is already a wallet with this e-mail address. Log in instead.',
      { timeout: 60_000 },
    );
  });
});
