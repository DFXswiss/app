/**
 * What the Custom fee field of the passkey wallet takes, against the real wallet-api (switch `walletCustomFee` of the
 * app, on in test.json; wallet-api's feature `customFeeRate`): a rate is a number of sat/vB in steps of 0.1 from the
 * relay minimum 0.1 (#2015). A comma in English (2,5), an exponent (1e1), a sign, letters, digits of another script and
 * 0 stay in the field as typed and are refused on the device in wallet-api's words; none of them is turned into the
 * number its digits make, and none reaches wallet-api. Spaces around a number are no part of it. Before the fix of this
 * case the field dropped every character but digits, so 1.5 became the rate 15 and was prepared.
 *
 * The case runs on the isolated loc build of the app (compose.yml frontend-locdev) on http://localhost:3005 against wallet-api of DEV's profile (wallet-api-locdev) behind front-api-locdev
 * (compose.yml, "The isolated loc build on DEV's wallet-api profile"), the wallet-api of the harness with `customFeeRate` on, with a PRF passkey
 * of the Chromium virtual authenticator. The field needs no key and no login state, so a password account gets the same
 * field. The bounds are read from the review: wallet-api derives them from its fallback rates while the regtest node
 * has no fee estimates, and from the node's estimates once enough payments were mined.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the test plants: a payment from the funding wallet of the regtest chain to the wallet's receive address, and the
 * block that confirms it. Outcomes are checked on the screen first, then in wallet-api's prepared payments
 * (`bitcoin_prepared_payment`) and in the prepare requests of the page.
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
import { blockCount, mineBlocks, payTo, receiverAddress } from './fixtures/regtest';
import {
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  walletAccountOfCredential,
  walletApiFeature,
  walletDb,
} from './fixtures/wallet-api';

// A step that cannot happen fails within a minute instead of at the end of the case.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] }, actionTimeout: 60_000 });

/** The wallet-api of DEV's profile behind the isolated loc build: the one environment of the harness with `customFeeRate` on. */
const ENV = 'locdev';

test.describe('Passkey wallet: what the Custom fee field takes', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test('only a whole number is a rate: fractions, exponents, signs, letters and other digits are refused, never read as their digits', async ({
    page,
  }) => {
    test.setTimeout(480_000);
    await allowHostedNames(page);
    const device = await installPrfAuthenticator(page);
    await openWalletAt(page, await ensureLocalBuildPage(ENV));
    await registerWallet(page, 'E2E custom fee entry');
    const account = await waitFor(
      'wallet-api in DEV to store the passkey',
      async () => walletAccountOfCredential(await device.onlyCredentialId(), ENV),
      (row) => row !== undefined,
    );
    const accountId = account!.wallet_account_id;
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payTo(address, 200_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount(), 60_000, ENV);
    await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 145 \.03 CHF/ }), 180_000);
    await waitForAccountSynced(accountId, 90_000, ENV);

    // The prepare requests of the page to wallet-api.
    let prepares = 0;
    page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        /\/v1\/wallet\/bitcoin\/[^/]+\/prepare$/.test(new URL(request.url()).pathname)
      ) {
        prepares += 1;
      }
    });
    const preparedRates = async () =>
      (
        await walletDb<{ fee_rate: string }>(
          `SELECT fee_rate::text FROM bitcoin_prepared_payment WHERE wallet_account_id = $1 ORDER BY created_at`,
          [accountId],
          ENV,
        )
      ).map((row) => row.fee_rate);

    const amount = await openSendAmount(page, await receiverAddress(), ENV);
    await amount.getByLabel('Amount (BTC)').fill('0.00015');
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    const review = page.getByTestId('passkey-send-review');
    await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
    const confirm = review.getByRole('button', { name: 'Confirm and send' });
    const notice = page.getByTestId('passkey-send-review-error');
    // Until the sync service has read the addresses Send asked about, prepare answers AccountSyncPending; the visitor
    // tries again, the test a bounded number of times.
    for (let attempt = 0; ; attempt += 1) {
      await expect(confirm.or(notice)).toBeVisible({ timeout: 30_000 });
      if (await confirm.isVisible()) break;
      await expect(notice).toContainText('still being synchronised');
      expect(attempt, 'prepare still refused after the account was synced').toBeLessThan(5);
      await waitForAccountSynced(accountId, 90_000, ENV);
      await page.getByRole('button', { name: 'Try again' }).click();
    }

    await review.getByRole('button', { name: 'Custom', exact: true }).click();
    const field = review.getByLabel('Fee rate (sat/vB)');
    const apply = review.getByRole('button', { name: 'Apply' });
    const custom = review.getByRole('button', { name: /^Custom/ });
    const inline = review.getByTestId('passkey-custom-fee-error');
    // wallet-api's bounds: 0.1 sat/vB (the relay minimum) to five times Fast, at least 10 (its fallback rates give 15,
    // the node's estimates of a long run 100). The digits of most of the texts below lie inside them, so wallet-api would
    // prepare them.
    // Fast is wallet-api's rate in steps of 0.1 (DFXswiss/wallet-api#168), for example "Fast20.1 sat/vB": the pattern
    // reads the whole rate with at most one decimal, never only the digits after the point; a rate it cannot read is
    // NaN and fails.
    const fastText = (await review.getByRole('button', { name: /^Fast/ }).textContent()) ?? '';
    const fast = Number(/^\D*(\d+(?:\.\d)?) sat\/vB$/.exec(fastText.trim())?.[1]);
    expect(Number.isFinite(fast) && fast >= 0.1, `Fast: ${fastText}`).toBe(true);
    // With wallet-api's feature nextBlockFee on the bound is 1000 whatever Fast is; otherwise five times Fast in steps of
    // 0.1, at least 10 and at most 1000 (customFeeRateLimits of wallet-api). The feature is read from wallet-api's
    // GET /v1/wallet/config, not from the Ultra option: Ultra shows only while wallet-api has a next-block rate (a
    // mempool histogram), and the wide bound holds without one.
    const nextBlockFee = await walletApiFeature('nextBlockFee', ENV);
    const max = nextBlockFee ? 1000 : Math.round(Math.min(1000, Math.max(10, 5 * fast)) * 10) / 10;
    // The lower bound is the relay minimum of Bitcoin Core since 29.1, 0.1 sat/vB (rates in steps of 0.1, #2015).
    const min = '0.1';
    await expect(review.getByText(`${min} to ${max} sat/vB`, { exact: true })).toBeVisible();
    expect(max, 'the digits of １５ and 1 5 lie inside the bounds').toBeGreaterThanOrEqual(15);

    // Nothing, or only spaces: nothing to apply.
    for (const text of ['', '   ']) {
      await field.fill(text);
      await expect(apply).toBeDisabled();
    }

    // No rate: each stays as typed, is refused on the device, and no prepare reaches wallet-api. 1.5 and 2.5 are rates
    // in steps of 0.1 now; 2,5 is none in English, whose separator is the point.
    for (const [text, digits] of [
      ['2,5', '25'],
      ['1e1', '11'],
      ['-5', '5'],
      ['+5', '5'],
      ['1a2', '12'],
      ['rate 12 sat/vB', '12'],
      ['１５', '15'],
      ['1 5', '15'],
      ['0', '0'],
    ] as const) {
      const before = prepares;
      await field.fill(text);
      await expect(field, `the field after typing ${text}`).toHaveValue(text);
      await apply.click();
      // Refused at the field; the payment at Fast stays on the review and cannot be confirmed.
      await expect(inline, `the refusal of ${text}`).toHaveText(`Enter a fee rate from ${min} to ${max} sat/vB.`, {
        timeout: 30_000,
      });
      await expect(notice).toHaveCount(0);
      await expect(custom).not.toContainText(`${digits} sat/vB`);
      await expect(review.getByText('0.00015 BTC', { exact: true })).toBeVisible();
      await expect(confirm).toBeDisabled();
      expect(prepares, `no prepare for ${text}`).toBe(before);
    }
    // Only the payment at Fast that opened the review was prepared (preselected with walletUltraFee, on in test.json),
    // nothing at a rate made of the digits. wallet-api stores the rate as double precision (20.1 as "20.1"); compared as
    // numbers, the exact rate of Fast, whatever form the option writes it in.
    expect((await preparedRates()).map(Number)).toEqual([fast]);

    // A whole number with spaces around it is that rate: prepared at 7 and confirmable.
    await field.fill(' 7 ');
    await apply.click();
    await expect(custom).toContainText('7 sat/vB', { timeout: 30_000 });
    await expect(notice).toHaveCount(0);
    await expect(inline).toHaveCount(0);
    await expect(confirm).toBeEnabled();
    await waitFor('the payment to be prepared at 7 sat/vB', preparedRates, (rates) => rates.at(-1) === '7');
  });
});
