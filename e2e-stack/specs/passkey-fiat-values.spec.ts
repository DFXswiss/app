/**
 * The values in the display currency of the passkey wallet's send flow against the real wallet-api (switch
 * `walletFiatValues` of the app, read from test.json; wallet-api's feature `fiatValues`, DFXswiss/wallet-api#139, of
 * its `dev` environment): the amount step's value from wallet-api's value route, the amount and the fee on
 * «Check the payment» from `fiat` of wallet-api's prepare answer, and the value on «Payment sent». The device is a
 * Chromium virtual authenticator with the PRF extension; the chain is the regtest chain of the harness.
 *
 * The case runs on the isolated loc build of the app (compose.yml frontend-locdev: a local API, BitcoinRegtest, test.json) on
 * http://localhost:3005 against wallet-api of DEV's profile (wallet-api-locdev) behind front-api-locdev (compose.yml, "The isolated loc build on DEV's wallet-api profile"), the one wallet-api of the harness with
 * `fiatValues` on; its loc environment, which the loc app of this stack uses, keeps it off and has no switch to turn it
 * on. The amount is typed in BTC, the unit of walletBtcAmount in test.json; the value is the same in sats.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the test plants: a payment from the funding wallet of the regtest chain to the wallet's receive address, and the
 * blocks it mines. The price comes from the sync service's job price-quotes, which stores the price mock's quotes
 * (72 514.31 CHF/BTC); nothing is planted for it. Outcomes are checked on the screen first, then where they land:
 * wallet-api's value route, its outbox (`btc_outgoing_transaction`) and the chain.
 *
 * Not covered here (docs/test-architecture.md): EUR or USD (the display currency stays CHF), a stale price, the values
 * on mainnet (no `testValue`) or with a real price source, the values with a custom fee rate, and the loc app.
 */

import { expect, test } from './fixtures';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  backToDesk,
  glassOn,
  installPrfAuthenticator,
  openReceiveAddress,
  openSendAmount,
  registerWallet,
  reloadUntilShown,
  reviewFeeFiat,
  reviewFeeSats,
  sendContinue,
} from './fixtures/passkey-wallet';
import { fundedCoinRow, switchAmountUnit } from './fixtures/passkey-send-flow';
import { blockCount, mempoolTxids, mineBlocks, payTo, receiverAddress } from './fixtures/regtest';
import {
  outgoingTransactions,
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  waitForSyncJobSuccess,
  walletAccountOfCredential,
  walletApiGet,
} from './fixtures/wallet-api';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build calls its local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** The wallet-api of DEV's profile behind the isolated loc build: the one environment of the harness with `fiatValues` on. */
const ENV = 'locdev';
/** The CHF price of the price mock in hundredths (images/price-mock/server.mjs). */
const CHF_CENTS_PER_BTC = 7_251_431n;

/** The value of `sats` in CHF as wallet-api writes it: 2 decimals, rounded half-up. */
function chfOf(sats: number): string {
  const cents = (BigInt(sats) * CHF_CENTS_PER_BTC + 50_000_000n) / 100_000_000n;
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}

/** wallet-api's public value route in DEV for regtest coins. */
function valueRoute(sats: number) {
  return walletApiGet(`/v1/wallet/prices/btc/value?sats=${sats}&currency=chf&blockchain=BitcoinRegtest`, ENV);
}

test.describe('Passkey wallet: fiat values with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test('the amount, the network fee and the sent payment show their CHF value from wallet-api', async ({ page }) => {
    test.setTimeout(480_000);
    // The value route is public and checks its feature first: 403 WalletFeatureDisabled without fiatValues, which
    // wallet-api's dev environment has on, so a 403 fails the case. A fresh stack answers 503 PricesNotSynced until
    // the sync service's job price-quotes stored a price, so the case waits for that job once.
    let probe = await valueRoute(15_000);
    if (probe.status === 503) {
      await waitForSyncJobSuccess('price-quotes', 120_000, ENV);
      probe = await valueRoute(15_000);
    }
    expect(probe.status, `GET /v1/wallet/prices/btc/value of wallet-api in DEV: ${JSON.stringify(probe.body)}`).toBe(
      200,
    );
    // 15 000 sats at 72 514.31 CHF/BTC, and a regtest coin is a test value.
    expect(probe.body).toMatchObject({ sats: '15000', currency: 'chf', value: chfOf(15_000), testValue: true });

    await allowHostedNames(page);
    const device = await installPrfAuthenticator(page);
    await openWalletAt(page, await ensureLocalBuildPage(ENV));
    await registerWallet(page, 'E2E fiat value wallet');
    const credentialId = await device.onlyCredentialId();
    const account = await waitFor(
      'wallet-api in DEV to store the passkey',
      () => walletAccountOfCredential(credentialId, ENV),
      (row) => row !== undefined,
    );
    const accountId = account!.wallet_account_id;
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payTo(address, 200_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount(), 60_000, ENV);
    // 200 000 sats at 72 514.31 CHF/BTC, on the coin's row (fundedCoinRow: the total of DEV's profile counts the
    // account's Spark wallet, not the regtest coin).
    await reloadUntilShown(page, fundedCoinRow(page, 200_000), 180_000);
    // The desk asked about the next receive addresses after the payment; prepare refuses them until synced.
    await waitForAccountSynced(accountId, 90_000, ENV);

    // walletBtcAmount (test.json): the amount step opens in BTC. It asks the value route for the whole sats
    // of the typed BTC and shows its answer with the test-value mark; in sats the value is the same.
    const destination = await receiverAddress();
    const amount = await openSendAmount(page, destination, ENV);
    await amount.getByLabel('Amount (BTC)').fill('0.00015');
    const amountFiat = amount.getByTestId('passkey-amount-fiat');
    await expect(amountFiat).toContainText(`CHF ${chfOf(15_000)}`, { timeout: 30_000 });
    await expect(amountFiat).toContainText('≈');
    await expect(amountFiat).toContainText('Test value at the Bitcoin price');
    if (glassOn()) {
      // walletFiatAmount (test.json): the glass design offers BTC and the display currency; the way back gives the same
      // sats.
      await expect(await switchAmountUnit(amount, 'Amount (CHF)')).toHaveValue(chfOf(15_000));
      await expect(amount.getByTestId('passkey-amount-btc')).toContainText('0.00015 BTC');
      await switchAmountUnit(amount, 'Amount (BTC)');
    } else {
      await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
      await expect(amount.getByLabel('Amount (sats)')).toHaveValue('15000');
      await expect(amountFiat).toContainText(`CHF ${chfOf(15_000)}`, { timeout: 30_000 });
      // walletFiatAmount (test.json): with wallet-api's price the chip offers CHF, EUR and USD before BTC again; the way
      // back gives the same sats.
      for (const name of ['sats, switch to CHF', 'CHF, switch to EUR', 'EUR, switch to USD', 'USD, switch to BTC']) {
        await amount.getByRole('button', { name }).click();
      }
    }
    await expect(amount.getByLabel('Amount (BTC)')).toHaveValue('0.00015');
    await expect(amountFiat).toContainText(`CHF ${chfOf(15_000)}`, { timeout: 30_000 });
    await sendContinue(amount).click();

    // Check the payment: `fiat` of wallet-api's prepare answer for the amount and the fee it prepared.
    const review = page.getByTestId('passkey-send-review');
    await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
    // Until the sync service has read the addresses Send asked about, prepare answers 409 AccountSyncPending ("still
    // being synchronised") with Try again. The visitor waits and tries again; so does the test, a bounded number of
    // times (as passkey-cancel.spec.ts does).
    const confirm = review.getByRole('button', { name: 'Confirm and send' });
    const prepareError = page.getByTestId('passkey-send-review-error');
    for (let attempt = 0; ; attempt += 1) {
      await expect(confirm.or(prepareError)).toBeVisible({ timeout: 30_000 });
      if (await confirm.isVisible()) break;
      await expect(prepareError).toContainText('still being synchronised');
      expect(attempt, 'prepare still refused after the account was synced').toBeLessThan(5);
      await waitForAccountSynced(accountId, 90_000, ENV);
      await page.getByRole('button', { name: 'Try again' }).click();
    }
    await expect(review.getByText('0.00015 BTC', { exact: true })).toBeVisible();
    await expect(review.getByTestId('passkey-review-fiat')).toContainText(`CHF ${chfOf(15_000)}`);
    await expect(review.getByTestId('passkey-review-fiat')).toContainText('Test value at the Bitcoin price');
    const feeSats = await reviewFeeSats(review);
    await expect(reviewFeeFiat(review)).toContainText(`CHF ${chfOf(feeSats)}`);
    await confirm.click();

    // Payment sent shows the value of the sent amount, and the payment is the one of the typed BTC in sats.
    const done = page.getByTestId('passkey-send-done');
    await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
    await expect(done.getByText('0.00015 BTC', { exact: true })).toBeVisible();
    await expect(done.getByTestId('passkey-send-done-fiat')).toContainText(`CHF ${chfOf(15_000)}`);
    const [sent] = await waitFor(
      'the payment to be broadcast',
      () => outgoingTransactions(accountId, ENV),
      (rows) => rows[0]?.status === 'broadcast',
    );
    expect(sent).toMatchObject({ amount: '15000', destination, fee: String(feeSats) });
    expect(await mempoolTxids()).toContain(sent.txid);
  });
});
