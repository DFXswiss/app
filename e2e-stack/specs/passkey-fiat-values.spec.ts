/**
 * The values in the display currency of the passkey wallet's send flow against the real wallet-api (switch
 * `walletFiatValues` of the app in the switch set of the run; wallet-api's feature `fiatValues`, DFXswiss/wallet-api#139,
 * whose position is read at runtime): the amount step's value from wallet-api's value route, the amount and the fee on
 * «Check the payment» from `fiat` of wallet-api's prepare answer, and the value on «Payment sent». The device is a
 * Chromium virtual authenticator with the PRF extension; the chain is the regtest chain of the harness.
 *
 * The case runs on the isolated loc build and wallet-api pair featureLocPair() picks from the switch set of the run (fixtures/hosted-
 * wallet.ts; compose.yml, "The isolated loc build on DEV's wallet-api profile"), not on the loc app, and reads the position of `fiatValues` in
 * the pair's wallet-api at runtime (walletApiFeatures()). The amount is typed in the unit of the switch walletBtcAmount
 * of the set (fillSendAmount); the value is the same in either unit.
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
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import {
  allowHostedNames,
  ensureLocalBuildPage,
  featureLocPair,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './fixtures/hosted-wallet';
import { recordRequests } from './fixtures/switch-off';
import {
  backToDesk,
  fillSendAmount,
  installPrfAuthenticator,
  openReceiveAddress,
  openSendAmount,
  registerWallet,
  reloadUntilShown,
} from './fixtures/passkey-wallet';
import { fundedCoinRow } from './fixtures/passkey-send-flow';
import { blockCount, mempoolTxids, mineBlocks, payTo, receiverAddress } from './fixtures/regtest';
import {
  outgoingTransactions,
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  waitForSyncJobSuccess,
  walletAccountOfCredential,
  walletApiFeatures,
  walletApiGet,
} from './fixtures/wallet-api';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build of the pair calls its
// local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/**
 * The build and wallet-api pair of this case: featureLocPair() (fixtures/hosted-wallet.ts) picks it from the switch set of
 * the run, and the case reads the position of wallet-api's feature `fiatValues` in that pair at runtime
 * (walletApiFeatures()), never from a copy.
 */
const ENV = featureLocPair();
/** The CHF price of the price mock in hundredths (images/price-mock/server.mjs). */
const CHF_CENTS_PER_BTC = 7_251_431n;

/** The value of `sats` in CHF as wallet-api writes it: 2 decimals, rounded half-up. */
function chfOf(sats: number): string {
  const cents = (BigInt(sats) * CHF_CENTS_PER_BTC + 50_000_000n) / 100_000_000n;
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}

/** wallet-api's public value route in the pair for regtest coins. */
function valueRoute(sats: number) {
  return walletApiGet(`/v1/wallet/prices/btc/value?sats=${sats}&currency=chf&blockchain=BitcoinRegtest`, ENV);
}

test.describe('Passkey wallet: fiat values with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test('the amount, the network fee and the sent payment show their CHF value from wallet-api', async ({ page }) => {
    test.setTimeout(480_000);
    // The switch walletFiatValues (fixtures/feature-switches.ts): while it is off the send flow shows no value in the
    // display currency and asks the value route nothing; the case then proves that on each step.
    const fiat = followSwitch('walletFiatValues');
    // The value route is public and checks its feature first: 403 WalletFeatureDisabled without fiatValues. A fresh
    // stack answers 503 PricesNotSynced until the sync service's job price-quotes stored a price, so the case waits for
    // that job once. Where wallet-api has the feature off, its refusal is the proof of its side.
    const apiFiat = followWalletApiFeature(await walletApiFeatures(ENV), 'fiatValues');
    // The screen shows values only while both are on. With the app's switch on and wallet-api's feature off the app asks
    // the value route, which refuses it, and the prepare answer carries no `fiat`: no value shows on any step, as
    // passkey-fiat-values-bound.spec.ts proves for the review.
    const shown = fiat && apiFiat;
    if (apiFiat) {
      let probe = await valueRoute(15_000);
      if (probe.status === 503) {
        await waitForSyncJobSuccess('price-quotes', 120_000, ENV);
        probe = await valueRoute(15_000);
      }
      expect(probe.status, `GET /v1/wallet/prices/btc/value of wallet-api ${ENV}: ${JSON.stringify(probe.body)}`).toBe(
        200,
      );
      // 15 000 sats at 72 514.31 CHF/BTC, and a regtest coin is a test value.
      expect(probe.body).toMatchObject({ sats: '15000', currency: 'chf', value: chfOf(15_000), testValue: true });
    } else {
      expect((await valueRoute(15_000)).body).toMatchObject({ statusCode: 403, code: 'WalletFeatureDisabled' });
    }

    await allowHostedNames(page);
    const valueRequests = recordRequests(page, ['/v1/wallet/prices/btc/value']);
    const device = await installPrfAuthenticator(page);
    await openWalletAt(page, await ensureLocalBuildPage(ENV));
    await registerWallet(page, 'E2E fiat value wallet');
    const credentialId = await device.onlyCredentialId();
    const account = await waitFor(
      `wallet-api ${ENV} to store the passkey`,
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

    // The amount step opens in the unit of walletBtcAmount (fillSendAmount follows it). It asks the value route for the
    // whole sats of the typed amount and shows its answer with the test-value mark; in sats the value is the same.
    const destination = await receiverAddress();
    const amount = await openSendAmount(page, destination, ENV);
    const shownAmount = await fillSendAmount(amount, 15_000);
    const amountFiat = amount.getByTestId('passkey-amount-fiat');
    // Recorded in every position (no short circuit): walletBtcAmount, and walletFiatAmount, which acts only together
    // with walletBtcAmount and walletFiatValues.
    const btcUnit = followSwitch('walletBtcAmount');
    const fiatAmount = followSwitch('walletFiatAmount');
    if (shown) {
      await expect(amountFiat).toContainText(`CHF ${chfOf(15_000)}`, { timeout: 30_000 });
      await expect(amountFiat).toContainText('≈');
      await expect(amountFiat).toContainText('Test value at the Bitcoin price');
      if (btcUnit) {
        await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
        await expect(amount.getByLabel('Amount (sats)')).toHaveValue('15000');
        await expect(amountFiat).toContainText(`CHF ${chfOf(15_000)}`, { timeout: 30_000 });
        // walletFiatAmount (only with walletBtcAmount and walletFiatValues): while it is on, with wallet-api's price
        // the chip offers CHF, EUR and USD before BTC again, and the way back gives the same sats; while it is off the
        // chip switches BTC and sats only.
        const units = fiatAmount
          ? ['sats, switch to CHF', 'CHF, switch to EUR', 'EUR, switch to USD', 'USD, switch to BTC']
          : ['sats, switch to BTC'];
        for (const name of units) {
          await amount.getByRole('button', { name }).click();
        }
        await expect(amount.getByLabel('Amount (BTC)')).toHaveValue('0.00015');
        await expect(amountFiat).toContainText(`CHF ${chfOf(15_000)}`, { timeout: 30_000 });
      }
    } else {
      // A moment for the debounced value request the switch would send.
      await page.waitForTimeout(2_000);
      await expect(amountFiat).toHaveCount(0);
      if (fiat && btcUnit) {
        // App on, wallet-api's fiatValues off: without wallet-api's price the chip offers no currency (walletFiatAmount
        // in either position), only BTC and sats, and the way back gives the same BTC.
        await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
        await expect(amount.getByLabel('Amount (sats)')).toHaveValue('15000');
        await expect(amount.getByRole('button', { name: /^sats, switch to (CHF|EUR|USD)$/ })).toHaveCount(0);
        await amount.getByRole('button', { name: 'sats, switch to BTC' }).click();
        await expect(amount.getByLabel('Amount (BTC)')).toHaveValue('0.00015');
        await expect(amountFiat).toHaveCount(0);
      }
    }
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();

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
    await expect(review.getByText(shownAmount, { exact: true })).toBeVisible();
    const feeRow = review.locator('dl > div').filter({ has: page.locator('dt', { hasText: 'Network fee' }) });
    const feeSats = Number(/(\d+) sats/.exec((await feeRow.locator('dd').textContent()) ?? '')?.[1]);
    expect(Number.isInteger(feeSats) && feeSats > 0, `network fee ${feeSats}`).toBe(true);
    if (shown) {
      await expect(review.getByTestId('passkey-review-fiat')).toContainText(`CHF ${chfOf(15_000)}`);
      await expect(review.getByTestId('passkey-review-fiat')).toContainText('Test value at the Bitcoin price');
      await expect(review.getByTestId('passkey-review-fee-fiat')).toContainText(`CHF ${chfOf(feeSats)}`);
    } else {
      await expect(review.getByTestId('passkey-review-fiat')).toHaveCount(0);
      await expect(review.getByTestId('passkey-review-fee-fiat')).toHaveCount(0);
    }
    await confirm.click();

    // Payment sent shows the value of the sent amount, and the payment is the one of the typed BTC in sats.
    const done = page.getByTestId('passkey-send-done');
    await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
    await expect(done.getByText(shownAmount, { exact: true })).toBeVisible();
    if (shown) {
      await expect(done.getByTestId('passkey-send-done-fiat')).toContainText(`CHF ${chfOf(15_000)}`);
    } else {
      await expect(done.getByTestId('passkey-send-done-fiat')).toHaveCount(0);
      // App off: the page asked the value route nothing (app on, wallet-api off: it asked and was refused, above).
      if (!fiat) expect(valueRequests, 'requests to the value route').toEqual([]);
    }
    const [sent] = await waitFor(
      'the payment to be broadcast',
      () => outgoingTransactions(accountId, ENV),
      (rows) => rows[0]?.status === 'broadcast',
    );
    expect(sent).toMatchObject({ amount: '15000', destination, fee: String(feeSats) });
    expect(await mempoolTxids()).toContain(sent.txid);
  });
});
