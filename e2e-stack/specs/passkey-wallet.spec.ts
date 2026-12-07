/**
 * Passkey wallet against the real wallet-api — the functions of the unlocked wallet, end to end:
 * the real frontend, wallet-api with its own Postgres, its sync service, and a Bitcoin regtest chain
 * (bitcoind + electrs). The device is a Chromium virtual authenticator with the PRF extension
 * (fixtures/passkey-wallet.ts), so registration and login are real WebAuthn ceremonies that wallet-api
 * verifies, and the seed is derived on the page from a real PRF output.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts), which checks
 * that each of them opens the unlock form. This file covers what happens after the unlock.
 *
 * What the tests plant: nothing in wallet-api. The starting state of a payment test is a payment from the
 * funding wallet of the regtest chain to the address the wallet shows (fixtures/regtest.ts), and blocks the
 * test mines. Outcomes are checked on the screen first, then where they land: wallet-api's tables and the
 * chain.
 *
 * Not covered here (see docs/test-architecture.md, reality declaration "wallet-api in the harness"):
 * - Spark, Lightning, EVM, LNURL and ENS lookups: switched off in wallet-api's loc environment
 *   (403 WalletFamilyDisabled / LookupDisabled), as in every deployed environment; nothing to mock yet.
 * - Bitcoin mainnet and testnet4: the app uses regtest on the loc relying party.
 * - Fee estimates: regtest has none, wallet-api answers its fallback rates.
 */

import { expect, test } from './fixtures';
import {
  backToDesk,
  expectDesk,
  installPrfAuthenticator,
  loginWallet,
  openReceiveAddress,
  openSendAmount,
  openWallet,
  registerWallet,
} from './fixtures/passkey-wallet';
import { blockCount, mempoolTxids, mineBlocks, payTo, receivedSats, receiverAddress } from './fixtures/regtest';
import {
  outgoingTransactions,
  registeredAddresses,
  waitFor,
  waitForChainTip,
  walletAccountOfCredential,
  walletApiGet,
  whileWalletApiUnreachable,
} from './fixtures/wallet-api';

test.describe.configure({ mode: 'serial' });

test.describe('Passkey wallet with wallet-api', () => {
  test('wallet-api runs in the stack and offers Bitcoin only', async () => {
    const config = await walletApiGet('/v1/wallet/config');
    expect(config).toEqual({ status: 200, body: { families: { bitcoin: true, spark: false, evm: false } } });
  });

  test('a new wallet is registered with a PRF passkey and keeps its address after a new login', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E register wallet');

    // wallet-api stored the passkey the device holds and the address of the families it offers.
    const credentialId = await device.onlyCredentialId();
    const account = await waitFor(
      'wallet-api to store the passkey',
      () => walletAccountOfCredential(credentialId),
      (row) => row !== undefined,
    );
    expect(account?.revoked_at).toBeNull();
    const registered = await waitFor(
      'the wallet to register its Bitcoin address',
      () => registeredAddresses(account!.wallet_account_id),
      (rows) => typeof rows.bitcoin === 'string',
    );
    expect(registered.bitcoin).toMatch(/^bcrt1q/);

    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    // A reload ends the session (the keys live in the tab only). The same passkey opens the same wallet: the
    // seed comes from the passkey's PRF output, so the address is the same.
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await loginWallet(page);
    expect(await openReceiveAddress(page)).toBe(address);
    expect(await device.passkeys()).toHaveLength(1);
  });

  test('a payment to the receive address shows up, first unconfirmed, then confirmed', async ({ page }) => {
    test.setTimeout(240_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E receive wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    const txid = await payTo(address, 100_000);
    const history = page.getByTestId('passkey-wallet-history');
    await expect(history.getByText(/100[’',.\s]?000 sats/).first()).toBeVisible({ timeout: 90_000 });

    const tip = (await mineBlocks(1)).length + (await blockCount()) - 1;
    await waitForChainTip(tip);
    // The total is valued at the price mock's BTC price: 100 000 sats at 72 514.31 CHF/BTC = 72.51 CHF.
    await expect(page.getByText('Total balance').first()).toBeVisible();
    await expect(page.getByText(/72[.,]51/).first()).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId('passkey-test-value')).toBeVisible();

    // The transaction page of the payment, opened from the history.
    await history.getByText(/100[’',.\s]?000 sats/).first().click();
    await expect(page).toHaveURL(new RegExp(`/wallet/tx/${txid}`));
  });

  test('a payment is prepared by wallet-api, signed on the device, sent by the sync service and confirmed', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E send wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payTo(address, 200_000);
    await mineBlocks(1);
    await expect(page.getByText(/145[.,]0[23]/).first()).toBeVisible({ timeout: 90_000 });

    const destination = await receiverAddress();
    const amount = await openSendAmount(page, destination);
    await amount.getByLabel('Amount (sats)').fill('15000');
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    const review = page.getByTestId('passkey-send-review');
    await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
    await expect(review.getByText('15000 sats', { exact: true })).toBeVisible();
    await review.getByRole('button', { name: 'Confirm and send' }).click();

    const done = page.getByTestId('passkey-send-done');
    await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });

    // wallet-api's outbox holds the transaction, the sync service broadcast it, and the node has it.
    const credentialId = await device.onlyCredentialId();
    const account = await walletAccountOfCredential(credentialId);
    const [sent] = await waitFor(
      'the payment to be broadcast',
      () => outgoingTransactions(account!.wallet_account_id),
      (rows) => rows[0]?.status === 'broadcast',
    );
    expect(sent).toMatchObject({ amount: '15000', destination });
    expect(await mempoolTxids()).toContain(sent.txid);

    await mineBlocks(1);
    await waitFor(
      'the payment to be confirmed',
      () => outgoingTransactions(account!.wallet_account_id),
      (rows) => rows[0]?.status === 'confirmed',
    );
    expect(await receivedSats(destination, 1)).toBe(15_000);
  });

  test('more than the balance is refused before anything is signed', async ({ page }) => {
    test.setTimeout(240_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E insufficient wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payTo(address, 50_000);
    await mineBlocks(1);
    await expect(page.getByText(/36[.,]2[56]/).first()).toBeVisible({ timeout: 90_000 });

    const amount = await openSendAmount(page, await receiverAddress());
    await amount.getByLabel('Amount (sats)').fill('900000');
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    const notice = amount.getByTestId('passkey-send-amount-over');
    await expect(notice).toContainText('That is more than you have.', { timeout: 30_000 });
    await expect(page.getByTestId('passkey-send-review')).toHaveCount(0);

    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    expect(await outgoingTransactions(account!.wallet_account_id)).toEqual([]);
  });

  test('login while wallet-api is unreachable shows an error and works once it is back', async ({ page }) => {
    test.setTimeout(180_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E outage wallet');
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });

    await whileWalletApiUnreachable(async () => {
      await page.getByRole('button', { name: 'Log in' }).click();
      await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
      await expect(page.getByText(/Something went wrong|could not reach|not reachable|try again/i).first()).toBeVisible({
        timeout: 30_000,
      });
    });

    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await loginWallet(page);
    await expectDesk(page);
  });

  test('a passkey wallet-api never registered is not an account', async ({ page }) => {
    test.setTimeout(120_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E unknown wallet');
    const [registered] = await device.passkeys();
    await device.clear();
    // The same key material under a credential id wallet-api has never seen.
    await device.addPasskey({
      ...registered,
      credentialId: Buffer.from(`unknown-${Date.now()}`).toString('base64'),
    });
    await page.reload();
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('This passkey is not an account')).toBeVisible({ timeout: 30_000 });
  });
});
