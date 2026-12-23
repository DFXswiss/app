/**
 * The values in the display currency of the passkey wallet's send flow against the real wallet-api, the cases beyond
 * passkey-fiat-values.spec.ts (switch `walletFiatValues` of the app, followed in the switch set of the run;
 * wallet-api's feature `fiatValues`): an amount typed in sats (switch `walletBtcAmount`) with its values and the rounding of the smallest
 * and the largest amounts, for a PRF and for a password account (a passkey without PRF); the display currency EUR and
 * then USD (Settings › Display) on a phone-wide screen; and a wallet-api without a stored price (503 PricesNotSynced),
 * which shows no value and still sends.
 *
 * The cases run on the isolated loc build of the app (compose.yml frontend-locdev: a local API, BitcoinRegtest) on
 * http://localhost:3005 against wallet-api of DEV's profile (wallet-api-locdev) behind front-api-locdev (compose.yml,
 * "The isolated loc build on DEV's wallet-api profile"). The positions of the switches come from src/config/features/ (the set of
 * the run) and that of wallet-api's feature `fiatValues` from its GET /v1/wallet/config; each case reads them at run
 * time (followAppSwitch, walletApiFeatureOn) and asserts no position of its own. The prices are the
 * price mock's (images/price-mock/server.mjs: 72 514.31 CHF, 77 810.20 EUR, 90 233.50 USD per BTC), stored by the sync
 * service's job price-quotes.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: a payment from the funding wallet of the regtest chain to the wallet's receive address, and the
 * block that confirms it. For the case without a stored price the test deletes the stored prices of wallet-api of DEV's
 * profile (`price_quote`) while the price source fails, and the sync service stores them again once the source answers: no
 * screen of a visitor can empty them (README, "Writing passkey wallet tests"). Outcomes are checked on the screen first,
 * then where they land: wallet-api's value route, its outbox (`btc_outgoing_transaction`) and the mempool.
 *
 * A stale price: while the price source fails, wallet-api's stored price ages past its 60 seconds and the value route
 * answers `stale: true`; the case asserts the mark «Prices are not current.» the app shows for such an answer on the
 * amount step's value, on the values of the amount and the fee on «Check the payment» (prepare's `fiat.stale`) and on
 * the value on «Payment sent», and sends the payment; with walletFiatAmount a new send with an amount typed in CHF then
 * shows the same mark below the BTC it names, for the balance in CHF as well (DFXswiss/app#2106).
 *
 * Not covered here (docs/test-architecture.md; the harness cannot reach them yet, DFXswiss/app#2107): the values on
 * mainnet (the harness runs regtest, whose values wallet-api always marks `testValue`), and the loc app (the harness
 * runs no loc app against these features).
 */

import type { Page, Response } from '@playwright/test';
import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import {
  amountInSats,
  broadcastPayments,
  confirmAndSend,
  createWallet,
  doneToDesk,
  englishMoney,
  ENV,
  fiatOf,
  fillAmount,
  followAppSwitch,
  fund,
  fundedWallet,
  outbox,
  passwordWalletOn,
  preparedReview,
  expectWalletFeatureDisabled,
  recordRequests,
  reviewFeeSats,
  switchAmountUnit,
  walletApiFeatureOn,
} from './fixtures/passkey-send-flow';
import { openSendAmount, reloadUntilShown } from './fixtures/passkey-wallet';
import { blockCount, mempoolTxids, mineBlocks, receiverAddress } from './fixtures/regtest';
import {
  REGTEST,
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  walletApiGet,
  walletDb,
  whilePriceSource,
} from './fixtures/wallet-api';

// A step that cannot happen fails within a minute instead of at the end of the case.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] }, actionTimeout: 60_000 });

const chfOf = (sats: number) => fiatOf(sats, 'chf');

/** wallet-api's public value route of DEV's profile for regtest coins. */
function valueRoute(sats: number) {
  return walletApiGet(`/v1/wallet/prices/btc/value?sats=${sats}&currency=chf&blockchain=BitcoinRegtest`, ENV);
}

/** The answer to the page's own request of the value route for `sats` (start it before the amount is typed). */
function valueAnswer(page: Page, sats: string): Promise<Response> {
  return page.waitForResponse(
    (response) =>
      response.url().includes('/v1/wallet/prices/btc/value') &&
      new URL(response.url()).searchParams.get('sats') === sats,
    { timeout: 30_000 },
  );
}

/**
 * The switch walletFiatValues and wallet-api's feature fiatValues for a case of these values. Both on: the case goes on
 * (true). The switch off: the amount step shows no value of a typed amount, and the page asks wallet-api's value route
 * for none. Only wallet-api's feature off: its value route refuses (403 WalletFeatureDisabled), and the amount step
 * shows no value either. The case ends there (false).
 */
async function fiatValuesOn(page: Page): Promise<boolean> {
  const appOn = followAppSwitch('walletFiatValues');
  const apiOn = await walletApiFeatureOn('fiatValues');
  if (appOn && apiOn) return true;
  if (!apiOn) {
    await expectWalletFeatureDisabled(
      'GET',
      `/v1/wallet/prices/btc/value?sats=15000&currency=chf&blockchain=${REGTEST}`,
    );
  }
  const step = await openSendAmount(page, await receiverAddress(), ENV);
  const amountFiat = step.getByTestId('passkey-amount-fiat');
  if (appOn) {
    // Only wallet-api's feature off: the page asks the value route for the typed 15 000 sats (FIAT_VALUE_DEBOUNCE_MS
    // after the last change) and gets wallet-api's refusal; only after that answer is the missing value a result. The
    // wait is for that request's sats: the desk's own price requests (sats=100000000) use the same route.
    const answer = valueAnswer(page, '15000');
    await fillAmount(step, 15_000);
    expect((await answer).status(), 'the value route of wallet-api with fiatValues off').toBe(403);
    await expect(amountFiat).toHaveCount(0);
    return false;
  }
  // The switch off: a negative check. The page would ask the value route 300 ms after the last change
  // (FIAT_VALUE_DEBOUNCE_MS of src/components/home/wallet/passkey-fiat-value.ts); the case looks only after ten times
  // that, so a value or a request the switch fails to stop would have come by then.
  const requests = recordRequests(page, ['/v1/wallet/prices/btc/value']);
  await fillAmount(step, 15_000);
  await expect(step.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
  await page.waitForTimeout(3_000);
  await expect(amountFiat).toHaveCount(0);
  expect(requests, 'requests to the value route').toEqual([]);
  return false;
}

test.describe('Passkey wallet: further cases of the fiat values with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  for (const kind of ['prf', 'password'] as const) {
    test(`${kind} account: an amount typed in sats shows its value, rounded as wallet-api rounds it, and sends`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      if (kind === 'password' && !(await passwordWalletOn(page, `E2E sats value ${kind}`))) return;
      const { accountId } = await fundedWallet(page, `E2E sats value ${kind}`, kind);
      if (!(await fiatValuesOn(page))) return;
      const destination = await receiverAddress();
      const step = await openSendAmount(page, destination, ENV);
      const field = await amountInSats(step);
      const amountFiat = step.getByTestId('passkey-amount-fiat');

      // The smallest amounts: 1 sat is CHF 0.0007, shown as 0.00; 7 sats are CHF 0.0051, rounded half-up to 0.01.
      await field.fill('1');
      await expect(amountFiat).toContainText('CHF 0.00', { timeout: 30_000 });
      await field.fill('7');
      await expect(amountFiat).toContainText(`CHF ${chfOf(7)}`, { timeout: 30_000 });
      expect(chfOf(7)).toBe('0.01');
      // More than 21 million BTC has no value: wallet-api refuses it, and the line stays gone. The line goes the moment
      // the amount changes, so the case waits for wallet-api's refusal of that amount before it looks.
      const refused = valueAnswer(page, '2100000000000001');
      await field.fill('2100000000000001');
      expect((await refused).ok(), 'wallet-api refuses a value above 21 million BTC').toBe(false);
      await expect(amountFiat).toHaveCount(0);
      // A large amount with thousands: 123 456 789 sats are CHF 89 523.84.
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
      // Two coins, so the second payment would need no confirmation of the first one's change.
      await fund(page, accountId, [200_000, 200_000], /^Total balance 290 \.06 CHF/);
      if (!(await fiatValuesOn(page))) return;
      // The wallet's balance in sats: wallet-api values the total at the price mock's price (CENTS_PER_BTC), and each
      // payment takes its amount and its fee from it.
      let balance = 400_000;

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
        await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
        // The desk's balance follows: the sats left (400 000 at first, less the EUR payment and its fee for USD), valued
        // in the chosen currency.
        const [whole, cents] = fiatOf(balance, key).split('.');
        await reloadUntilShown(
          page,
          page.getByRole('button', {
            name: new RegExp(`^Total balance ${whole} \\.${cents} (${currency}|\\${symbol})`),
          }),
        );

        const destination = await receiverAddress();
        const step = await openSendAmount(page, destination, ENV);
        await fillAmount(step, 15_000);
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
        // The payment is confirmed, so the balance is the sats left whether or not wallet-api counts unconfirmed change.
        balance -= 15_000 + fee;
        await mineBlocks(1);
        await waitForChainTip(await blockCount(), 60_000, ENV);
        await waitForAccountSynced(accountId, 90_000, ENV);
      }
    });
  });

  test('without a stored price wallet-api values nothing, and the payment is sent all the same', async ({ page }) => {
    test.setTimeout(600_000);
    const { accountId } = await fundedWallet(page, 'E2E no price wallet');
    if (!(await fiatValuesOn(page))) return;
    const destination = await receiverAddress();
    const step = await openSendAmount(page, destination, ENV);
    await fillAmount(step, 15_000);
    const amountFiat = step.getByTestId('passkey-amount-fiat');
    await expect(amountFiat).toContainText(`CHF ${chfOf(15_000)}`, { timeout: 30_000 });

    const stored = await walletDb<{ asset: string; currency: string }>(
      `SELECT asset, currency FROM price_quote`,
      [],
      ENV,
    );
    expect(stored.length, "wallet-api of DEV's profile holds prices").toBeGreaterThan(0);
    // While the source fails, the sync service cannot store a price again; whilePriceSource switches it back after, and
    // the finally below waits until the sync service stored the prices anew, also when an assertion failed, so the next
    // case does not start without prices.
    try {
      await whilePriceSource('error', async () => {
        await walletDb(`DELETE FROM price_quote`, [], ENV);
        // The value route answers 503 PricesNotSynced: the amount step shows no value for a new amount.
        await expect.poll(async () => (await valueRoute(16_000)).status, { timeout: 30_000 }).toBe(503);
        const unvalued = valueAnswer(page, '16000');
        const shown = await fillAmount(step, 16_000);
        // After the app's own request was answered with 503: still none.
        expect((await unvalued).status()).toBe(503);
        await expect(amountFiat).toHaveCount(0);
        // prepare answers without `fiat`: no value on the review, and the payment goes out.
        await step.getByRole('button', { name: 'Continue', exact: true }).click();
        const review = await preparedReview(page, accountId);
        await expect(review.getByText(shown, { exact: true })).toBeVisible();
        await expect(review.getByTestId('passkey-review-fiat')).toHaveCount(0);
        await expect(review.getByTestId('passkey-review-fee-fiat')).toHaveCount(0);
        const fee = await reviewFeeSats(review);
        const done = await confirmAndSend(page, review);
        await expect(done.getByText(shown, { exact: true })).toBeVisible();
        await expect(done.getByTestId('passkey-send-done-fiat')).toHaveCount(0);
        const [sent] = await broadcastPayments(accountId);
        expect(sent).toMatchObject({ amount: '16000', destination, fee: String(fee) });
        expect(await mempoolTxids()).toContain(sent.txid);
      });
    } finally {
      // The sync service stores the prices anew once the source answers.
      await expect
        .poll(async () => (await valueRoute(15_000)).status, {
          message: 'wallet-api stores the prices again once the source answers',
          timeout: 180_000,
          intervals: [2_000],
        })
        .toBe(200);
    }
  });

  test('without a fresh price the value is marked as not current', async ({ page }) => {
    test.setTimeout(600_000);
    const { accountId } = await fundedWallet(page, 'E2E stale price wallet');
    if (!(await fiatValuesOn(page))) return;
    const destination = await receiverAddress();
    const step = await openSendAmount(page, destination, ENV);
    const amountFiat = step.getByTestId('passkey-amount-fiat');
    await fillAmount(step, 15_000);
    await expect(amountFiat).toContainText(`CHF ${chfOf(15_000)}`, { timeout: 30_000 });

    // While the source fails, the sync service stores no new price, and the stored one ages past wallet-api's 60
    // seconds: the value route still values the amount, marked `stale`. whilePriceSource restores the source in any
    // case; the finally below waits until wallet-api's price is fresh again even when an assertion failed, so the next
    // case does not start with a stale price.
    try {
      await whilePriceSource('error', async () => {
        await expect
          .poll(async () => ((await valueRoute(16_000)).body as { stale?: unknown } | undefined)?.stale, {
            message: 'wallet-api marks its value stale once the stored price is older than 60 seconds',
            timeout: 180_000,
            intervals: [5_000],
          })
          .toBe(true);
        const answered = valueAnswer(page, '16000');
        await fillAmount(step, 16_000);
        expect((await answered).status()).toBe(200);
        await expect(amountFiat).toContainText(`CHF ${chfOf(16_000)}`, { timeout: 30_000 });
        // The mark of a stale value, as the portfolio chart writes it (DFXswiss/app#2106).
        await expect(amountFiat.getByTestId('passkey-amount-fiat-stale')).toHaveText('Prices are not current.');

        // «Check the payment»: prepare's `fiat` carries `stale` of the oldest price, so the values of the amount and of
        // the fee carry the same mark.
        await step.getByRole('button', { name: 'Continue', exact: true }).click();
        const review = await preparedReview(page, accountId);
        const fee = await reviewFeeSats(review);
        const reviewFiat = review.getByTestId('passkey-review-fiat');
        await expect(reviewFiat).toContainText(`CHF ${chfOf(16_000)}`);
        await expect(reviewFiat.getByTestId('passkey-review-fiat-stale')).toHaveText('Prices are not current.');
        await expect(review.getByTestId('passkey-review-fee-fiat')).toContainText(`CHF ${chfOf(fee)}`);
        await expect(review.getByTestId('passkey-review-fee-fiat-stale')).toHaveText('Prices are not current.');

        // «Payment sent»: the value of the amount of the review, with the mark; the payment goes out at its sats.
        const done = await confirmAndSend(page, review);
        const doneFiat = done.getByTestId('passkey-send-done-fiat');
        await expect(doneFiat).toContainText(`CHF ${chfOf(16_000)}`);
        await expect(doneFiat.getByTestId('passkey-send-done-fiat-stale')).toHaveText('Prices are not current.');
        const [sent] = await broadcastPayments(accountId);
        expect(sent).toMatchObject({ amount: '16000', destination, fee: String(fee) });

        // An amount typed in CHF (switch walletFiatAmount, followed): a new send asks the price of one bitcoin anew,
        // now stale, and the BTC it names and the balance in CHF carry the same mark (DFXswiss/app#2106). Switch off: the
        // unit chip of a new send goes BTC, sats and back to BTC (with walletBtcAmount; without it there is no chip),
        // never to CHF, and no mark of the price of one bitcoin shows.
        await doneToDesk(page, done);
        const again = await openSendAmount(page, destination, ENV);
        if (!followAppSwitch('walletFiatAmount')) {
          const chip = again.locator('button.passkey-amount-unit');
          if (followAppSwitch('walletBtcAmount')) {
            await expect(again.getByLabel('Amount (BTC)', { exact: true })).toBeVisible();
            await chip.click();
            await expect(again.getByLabel('Amount (sats)', { exact: true })).toBeVisible();
            await chip.click();
            await expect(again.getByLabel('Amount (BTC)', { exact: true })).toBeVisible();
          } else {
            await expect(chip).toHaveCount(0);
            await expect(again.getByLabel('Amount (sats)', { exact: true })).toBeVisible();
          }
          await expect(again.getByLabel('Amount (CHF)', { exact: true })).toHaveCount(0);
          await expect(again.getByTestId('passkey-amount-price-stale')).toHaveCount(0);
          return;
        }
        const chf = await switchAmountUnit(again, 'Amount (CHF)');
        await chf.fill('10');
        await expect(again.getByTestId('passkey-amount-btc')).toContainText(' BTC');
        await expect(again.getByTestId('passkey-amount-fiat')).toHaveCount(0);
        await expect(again.getByTestId('passkey-amount-price-stale')).toHaveText('Prices are not current.');
        await expect(again.getByText(/^Available ≈ CHF /)).toBeVisible();
      });
    } finally {
      await expect
        .poll(async () => ((await valueRoute(15_000)).body as { stale?: unknown } | undefined)?.stale, {
          message: 'wallet-api stores a fresh price again once the source answers',
          timeout: 180_000,
          intervals: [2_000],
        })
        .not.toBe(true);
    }
  });
});
