/**
 * The values in the display currency of the passkey wallet's send flow against the real wallet-api (switch
 * `walletFiatValues` of the app, read from test.json; wallet-api's feature `fiatValues`, DFXswiss/wallet-api#139, of
 * its `dev` environment): the amount step's value from wallet-api's value route, the amount and the fee on
 * «Check the payment» from `fiat` of wallet-api's prepare answer, and the value on «Payment sent». The device is a
 * Chromium virtual authenticator with the PRF extension; the chain is the regtest chain of the harness.
 *
 * The case runs on the DEV build of the app (the API and public URL of scripts/build.sh dev, test.json) on
 * http://localhost:3003 against wallet-api in DEV behind front-api-dev (compose.yml, "The hosted relying parties"), the one wallet-api of the harness with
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
 * Further cases: the amount typed in sats with its values and the rounding of the smallest amounts, for a PRF and for a
 * password account (a passkey without PRF); the display currency EUR and then USD (Settings › Display) on a phone-wide
 * screen; and a wallet-api without a stored price (503 `PricesNotSynced`), which shows no value and still sends. For that
 * case the test deletes the stored prices of wallet-api in DEV (`price_quote`) while the price source fails, and puts
 * them back through the sync service's job price-quotes once the source answers again: no screen of a visitor can empty
 * them (README, "Writing passkey wallet tests").
 *
 * Not covered here (docs/test-architecture.md): a stale price (wallet-api answers `stale`, which the app does not
 * show), the values on mainnet (no `testValue`) or with a real price source, and the loc app.
 */

import { expect, test } from './fixtures';
import { allowHostedNames, ensureLocalBuildPage, HOSTED_RESOLVER_ARGS, openWalletAt } from './fixtures/hosted-wallet';
import {
  backToDesk,
  installPrfAuthenticator,
  openReceiveAddress,
  openSendAmount,
  registerWallet,
  reloadUntilShown,
} from './fixtures/passkey-wallet';
import {
  broadcastPayments,
  confirmAndSend,
  createWallet,
  doneToDesk,
  englishMoney,
  fiatOf,
  fund,
  fundedWallet,
  outbox,
  preparedReview,
  reviewFeeSats,
} from './fixtures/passkey-send-flow';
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
  walletDb,
  whilePriceSource,
} from './fixtures/wallet-api';

// The DEV build calls dev.api.dfx.swiss, which only this browser resolves, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** The wallet-api of the DEV build: the one environment of the harness with `fiatValues` on. */
const ENV = 'dev';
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
    // 200 000 sats at 72 514.31 CHF/BTC.
    await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 145 \.03 CHF/ }), 180_000);
    // The desk asked about the next receive addresses after the payment; prepare refuses them until synced.
    await waitForAccountSynced(accountId, 90_000, ENV);

    // walletBtcAmount (test.json): the amount step opens in BTC. It asks the value route for the whole sats
    // of the typed BTC and shows its answer with the test-value mark; in sats the value is the same.
    const destination = await receiverAddress();
    const amount = await openSendAmount(page, destination);
    await amount.getByLabel('Amount (BTC)').fill('0.00015');
    const amountFiat = amount.getByTestId('passkey-amount-fiat');
    await expect(amountFiat).toContainText(`CHF ${chfOf(15_000)}`, { timeout: 30_000 });
    await expect(amountFiat).toContainText('≈');
    await expect(amountFiat).toContainText('Test value at the Bitcoin price');
    await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
    await expect(amount.getByLabel('Amount (sats)')).toHaveValue('15000');
    await expect(amountFiat).toContainText(`CHF ${chfOf(15_000)}`, { timeout: 30_000 });
    await amount.getByRole('button', { name: 'sats, switch to BTC' }).click();
    await expect(amount.getByLabel('Amount (BTC)')).toHaveValue('0.00015');
    await expect(amountFiat).toContainText(`CHF ${chfOf(15_000)}`, { timeout: 30_000 });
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
    await expect(review.getByText('0.00015 BTC', { exact: true })).toBeVisible();
    await expect(review.getByTestId('passkey-review-fiat')).toContainText(`CHF ${chfOf(15_000)}`);
    await expect(review.getByTestId('passkey-review-fiat')).toContainText('Test value at the Bitcoin price');
    const feeRow = review.locator('dl > div').filter({ has: page.locator('dt', { hasText: 'Network fee' }) });
    const feeSats = Number(/(\d+) sats/.exec((await feeRow.locator('dd').textContent()) ?? '')?.[1]);
    expect(Number.isInteger(feeSats) && feeSats > 0, `network fee ${feeSats}`).toBe(true);
    await expect(review.getByTestId('passkey-review-fee-fiat')).toContainText(`CHF ${chfOf(feeSats)}`);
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

  for (const kind of ['prf', 'password'] as const) {
    test(`${kind} account: an amount typed in sats shows its value, rounded as wallet-api rounds it, and sends`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      const { accountId } = await fundedWallet(page, `E2E sats value ${kind}`, kind);
      const destination = await receiverAddress();
      const step = await openSendAmount(page, destination);
      await step.getByRole('button', { name: 'BTC, switch to sats' }).click();
      const field = step.getByLabel('Amount (sats)');
      const amountFiat = step.getByTestId('passkey-amount-fiat');

      // The smallest amounts: 1 sat is CHF 0.0007, shown as 0.00; 7 sats are CHF 0.0051, rounded half-up to 0.01.
      await field.fill('1');
      await expect(amountFiat).toContainText('CHF 0.00', { timeout: 30_000 });
      await field.fill('7');
      await expect(amountFiat).toContainText(`CHF ${chfOf(7)}`, { timeout: 30_000 });
      expect(chfOf(7)).toBe('0.01');
      // More than 21 million BTC has no value: wallet-api refuses it, and the line goes.
      await field.fill('2100000000000001');
      await expect(amountFiat).toHaveCount(0, { timeout: 30_000 });
      // A large amount with thousands: 123 456 789 sats are CHF 89 523.80.
      await field.fill('123456789');
      await expect(amountFiat).toContainText(`CHF ${englishMoney(chfOf(123_456_789))}`, { timeout: 30_000 });

      // The payment in sats: the same values on the amount step, on «Check the payment» and on «Payment sent».
      await field.fill('15000');
      await expect(amountFiat).toContainText(`CHF ${chfOf(15_000)}`, { timeout: 30_000 });
      await expect(amountFiat).toContainText('Test value at the Bitcoin price');
      await step.getByRole('button', { name: 'Continue', exact: true }).click();
      const review = await preparedReview(page, accountId);
      await expect(review.getByText('15000 sats', { exact: true })).toBeVisible();
      await expect(review.getByTestId('passkey-review-fiat')).toContainText(`CHF ${chfOf(15_000)}`);
      const fee = await reviewFeeSats(review);
      await expect(review.getByTestId('passkey-review-fee-fiat')).toContainText(`CHF ${chfOf(fee)}`);
      const done = await confirmAndSend(page, review);
      await expect(done.getByText('15000 sats', { exact: true })).toBeVisible();
      await expect(done.getByTestId('passkey-send-done-fiat')).toContainText(`CHF ${chfOf(15_000)}`);
      const [sent] = await broadcastPayments(accountId);
      expect(sent).toMatchObject({ amount: '15000', destination, fee: String(fee) });
    });
  }

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('the display currency EUR, then USD: every value of the send flow is in that currency', async ({ page }) => {
      test.setTimeout(600_000);
      const { accountId } = await createWallet(page, 'E2E EUR USD wallet');
      // Two coins, so the second payment needs no confirmation of the first one's change.
      await fund(page, accountId, [200_000, 200_000], /^Total balance 290 \.06 CHF/);

      for (const [currency, symbol, key] of [
        ['EUR', '€', 'eur'],
        ['USD', '$', 'usd'],
      ] as const) {
        // Settings › Display › Currency.
        await page.getByRole('button', { name: 'Settings' }).click();
        const choice = page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: currency });
        await choice.click();
        await expect(choice).toHaveAttribute('aria-pressed', 'true');
        await page.keyboard.press('Escape');
        await expect(page.getByRole('button', { name: 'Reload data' })).toHaveCount(0);
        // The desk's balance follows: 400 000 sats.
        const [whole, cents] = fiatOf(400_000, key).split('.');
        await expect(
          page.getByRole('button', {
            name: new RegExp(`^Total balance ${whole} \\.${cents} (${currency}|\\${symbol})`),
          }),
        ).toBeVisible({ timeout: 30_000 });

        const destination = await receiverAddress();
        const step = await openSendAmount(page, destination);
        await step.getByLabel('Amount (BTC)').fill('0.00015');
        const amountFiat = step.getByTestId('passkey-amount-fiat');
        await expect(amountFiat).toContainText(`${symbol} ${fiatOf(15_000, key)}`, { timeout: 30_000 });
        await expect(amountFiat).not.toContainText('CHF');
        await step.getByRole('button', { name: 'Continue', exact: true }).click();
        const review = await preparedReview(page, accountId);
        await expect(review.getByTestId('passkey-review-fiat')).toContainText(`${symbol} ${fiatOf(15_000, key)}`);
        const fee = await reviewFeeSats(review);
        await expect(review.getByTestId('passkey-review-fee-fiat')).toContainText(`${symbol} ${fiatOf(fee, key)}`);
        const done = await confirmAndSend(page, review);
        await expect(done.getByTestId('passkey-send-done-fiat')).toContainText(`${symbol} ${fiatOf(15_000, key)}`);
        const rows = await waitFor(
          `the ${currency} payment to be broadcast`,
          () => outbox(accountId),
          (found) => found.some((row) => row.destination === destination && row.status === 'broadcast'),
        );
        expect(rows.find((row) => row.destination === destination)).toMatchObject({
          amount: '15000',
          fee: String(fee),
        });
        await doneToDesk(page, done);
      }
    });
  });

  test('without a stored price wallet-api values nothing, and the payment is sent all the same', async ({ page }) => {
    test.setTimeout(600_000);
    const { accountId } = await fundedWallet(page, 'E2E no price wallet');
    const destination = await receiverAddress();
    const step = await openSendAmount(page, destination);
    const field = step.getByLabel('Amount (BTC)');
    await field.fill('0.00015');
    const amountFiat = step.getByTestId('passkey-amount-fiat');
    await expect(amountFiat).toContainText(`CHF ${chfOf(15_000)}`, { timeout: 30_000 });

    const stored = await walletDb<{ asset: string; currency: string }>(
      `SELECT asset, currency FROM price_quote`,
      [],
      ENV,
    );
    expect(stored.length, 'wallet-api in DEV holds prices').toBeGreaterThan(0);
    // While the source fails, the sync service cannot store a price again; whilePriceSource switches it back after.
    await whilePriceSource('error', async () => {
      await walletDb(`DELETE FROM price_quote`, [], ENV);
      // The value route answers 503 PricesNotSynced: the amount step shows no value for a new amount.
      await expect.poll(async () => (await valueRoute(16_000)).status, { timeout: 30_000 }).toBe(503);
      await field.fill('0.00016');
      await expect(amountFiat).toHaveCount(0);
      // Past the debounce and the answer: still none.
      await page.waitForTimeout(3_000);
      await expect(amountFiat).toHaveCount(0);
      // prepare answers without `fiat`: no value on the review, and the payment goes out.
      await step.getByRole('button', { name: 'Continue', exact: true }).click();
      const review = await preparedReview(page, accountId);
      await expect(review.getByText('0.00016 BTC', { exact: true })).toBeVisible();
      await expect(review.getByTestId('passkey-review-fiat')).toHaveCount(0);
      await expect(review.getByTestId('passkey-review-fee-fiat')).toHaveCount(0);
      const fee = await reviewFeeSats(review);
      const done = await confirmAndSend(page, review);
      await expect(done.getByText('0.00016 BTC', { exact: true })).toBeVisible();
      await expect(done.getByTestId('passkey-send-done-fiat')).toHaveCount(0);
      const [sent] = await broadcastPayments(accountId);
      expect(sent).toMatchObject({ amount: '16000', destination, fee: String(fee) });
      expect(await mempoolTxids()).toContain(sent.txid);
    });
    // The sync service stores the prices anew once the source answers.
    await expect
      .poll(async () => (await valueRoute(15_000)).status, { timeout: 180_000, intervals: [2_000] })
      .toBe(200);
  });
});
