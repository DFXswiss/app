/**
 * What the Custom fee field of the passkey wallet takes, against the real wallet-api (switch `walletCustomFee` of the
 * app, followed in the switch set of the run; wallet-api's feature `customFeeRate`): a rate is a number of sat/vB in
 * steps of 0.1 from the relay minimum 0.1 (#2015), so a decimal rate such as 1.5 is the rate 1.5, not a whole number
 * only. A comma in English (2,5), an exponent (1e1), a sign, letters, digits of another script, inner spaces and 0 stay
 * in the field as typed and are refused on the device with the bounds it checks;
 * none of them is turned into the number its digits make, and none reaches wallet-api. Spaces around a number are no
 * part of it. Before the fix of this case the field dropped every character but digits, so 1.5 became the rate 15 and
 * was prepared. The bounds are wallet-api's while its feature customFeeRate is on, else the app's own (0.1 to 1000);
 * the case holds the proof for both positions, and a run proves the position its pair holds. While the app's
 * walletCustomFee is off it proves that the field cannot be reached.
 *
 * The case runs on the isolated loc build and wallet-api pair featureLocPair() picks from the switch set of the run (fixtures/hosted-
 * wallet.ts; compose.yml, "The isolated loc build on DEV's wallet-api profile"), not on the loc app, and reads the position of wallet-api's
 * feature `customFeeRate` in the pair at runtime (walletApiFeatures()), with a PRF passkey of the Chromium virtual
 * authenticator. The field needs no key and no login state, so a password account gets the same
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
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import {
  allowHostedNames,
  ensureLocalBuildPage,
  featureLocPair,
  HOSTED_RESOLVER_ARGS,
  openWalletAt,
} from './fixtures/hosted-wallet';
import {
  backToDesk,
  fillSendAmount,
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
  walletApiFeatures,
  walletDb,
} from './fixtures/wallet-api';

// A step that cannot happen fails within a minute instead of at the end of the case.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] }, actionTimeout: 60_000 });

/**
 * The build and wallet-api pair of this case: featureLocPair() (fixtures/hosted-wallet.ts) picks it from the switch set of
 * the run, and the case reads the position of wallet-api's feature `customFeeRate` in that pair at runtime
 * (walletApiFeatures()), never from a copy.
 */
const ENV = featureLocPair();

test.describe('Passkey wallet: what the Custom fee field takes', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test('a rate is a number in steps of 0.1 from 0.1, such as 1.5: exponents, signs, letters and other digits are refused, never read as their digits', async ({
    page,
  }) => {
    test.setTimeout(480_000);
    await allowHostedNames(page);
    const device = await installPrfAuthenticator(page);
    await openWalletAt(page, await ensureLocalBuildPage(ENV));
    await registerWallet(page, 'E2E custom fee entry');
    const account = await waitFor(
      `wallet-api ${ENV} to store the passkey`,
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
    // In the unit of the switch walletBtcAmount; the review shows the amount as typed.
    const shownAmount = await fillSendAmount(amount, 15_000);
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

    // Switch walletCustomFee off (in the set of the run): the review has no Custom option and no field, so nothing can
    // be typed; the switch has no route of its own (wallet-api's customFeeRate only adds the bounds to its fee answer).
    if (!followSwitch('walletCustomFee')) {
      await expect(review.getByRole('button', { name: 'Custom', exact: true })).toHaveCount(0);
      await expect(review.getByLabel('Fee rate (sat/vB)')).toHaveCount(0);
      followWalletApiFeature(await walletApiFeatures(ENV), 'customFeeRate');
      return;
    }
    // The payment that opened the review is prepared at the preselected rate: Fast with walletUltraFee, else Normal.
    const preselectedText =
      (await review
        .getByRole('button', { name: followSwitch('walletUltraFee') ? /^Fast/ : /^Normal/ })
        .textContent()) ?? '';

    await review.getByRole('button', { name: 'Custom', exact: true }).click();
    const field = review.getByLabel('Fee rate (sat/vB)');
    await expect(field).toBeVisible();
    const apply = review.getByRole('button', { name: 'Apply' });
    const custom = review.getByRole('button', { name: /^Custom/ });
    const inline = review.getByTestId('passkey-custom-fee-error');
    const boundsLine = review.getByText(/^\d+(?:\.\d)? to \d+(?:\.\d)? sat\/vB$/);
    // The bounds the field checks: wallet-api's, which it names on the review only with its feature customFeeRate (read
    // here in the pair); without them the app's own, the bounds of the package (0.1 to 1000 sat/vB, passkey-transfer.tsx
    // CUSTOM_FEE_RATE_MIN and CUSTOM_FEE_RATE_MAX), and the review names none. The field takes the same texts either
    // way: the regression below runs in both positions.
    let min = 0.1;
    let max = 1000;
    if (followWalletApiFeature(await walletApiFeatures(ENV), 'customFeeRate')) {
      // wallet-api's bounds: the relay minimum of 0.1 sat/vB to five times Fast, at least 10 (its fallback rates give 15,
      // the node's estimates of a long run 100); with its feature nextBlockFee on 1000 whatever Fast is (read here from
      // wallet-api's GET /v1/wallet/config, not from the Ultra option: Ultra shows only while wallet-api has a next-block
      // rate, a mempool histogram, the wide bound holds without one, and the option also follows walletUltraFee).
      await expect(boundsLine).toBeVisible({ timeout: 10_000 });
      [min, max] = ((await boundsLine.textContent()) ?? '').match(/\d+(?:\.\d)?/g)!.map(Number);
      // Fast is wallet-api's rate in steps of 0.1 (DFXswiss/wallet-api#168), for example "Fast20.1 sat/vB": the pattern
      // reads the whole rate with at most one decimal, never only the digits after the point; a rate it cannot read is
      // NaN and fails.
      const fastText = (await review.getByRole('button', { name: /^Fast/ }).textContent()) ?? '';
      const fast = Number(/^\D*(\d+(?:\.\d)?) sat\/vB$/.exec(fastText.trim())?.[1]);
      expect(Number.isFinite(fast) && fast >= 0.1, `Fast: ${fastText}`).toBe(true);
      const nextBlockFee = followWalletApiFeature(await walletApiFeatures(ENV), 'nextBlockFee');
      expect(min).toBe(0.1);
      expect(max).toBe(nextBlockFee ? 1000 : Math.round(Math.min(1000, Math.max(10, 5 * fast)) * 10) / 10);
      // The lower bound is the relay minimum of Bitcoin Core since 29.1, 0.1 sat/vB (rates in steps of 0.1, #2015).
      await expect(review.getByText(`0.1 to ${max} sat/vB`, { exact: true })).toBeVisible();
    } else {
      await expect(boundsLine).toHaveCount(0);
    }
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
      // Refused at the field; the payment at the preselected rate stays on the review and cannot be confirmed.
      await expect(inline, `the refusal of ${text}`).toHaveText(`Enter a fee rate from ${min} to ${max} sat/vB.`, {
        timeout: 30_000,
      });
      await expect(notice).toHaveCount(0);
      await expect(custom).not.toContainText(`${digits} sat/vB`);
      await expect(review.getByText(shownAmount, { exact: true })).toBeVisible();
      await expect(confirm).toBeDisabled();
      expect(prepares, `no prepare for ${text}`).toBe(before);
    }
    // Only the payment at the preselected rate that opened the review was prepared, nothing at a rate made of the
    // digits. wallet-api stores the rate as double precision (20.1 as "20.1"); compared as numbers, the exact rate of
    // the preselected option, whatever form the option writes it in. Rates are steps of 0.1 (wallet-api#168): the
    // pattern reads the whole rate with at most one decimal, and a rate it cannot read is NaN and fails.
    const preselected = Number(/^\D*(\d+(?:\.\d)?) sat\/vB$/.exec(preselectedText.trim())?.[1]);
    expect(Number.isFinite(preselected) && preselected >= 0.1, `preselected: ${preselectedText}`).toBe(true);
    expect((await preparedRates()).map(Number)).toEqual([preselected]);

    // The regression of this case: 1.5 is the rate 1.5 in steps of 0.1, never 15 (its digits). It is prepared as typed.
    await field.fill('1.5');
    await apply.click();
    await expect(custom).toContainText('1.5 sat/vB', { timeout: 30_000 });
    await expect(custom).not.toContainText('15 sat/vB');
    await expect(inline).toHaveCount(0);
    await expect(confirm).toBeEnabled();
    const afterFraction = await waitFor(
      'the payment to be prepared at 1.5 sat/vB',
      preparedRates,
      (rates) => Number(rates.at(-1)) === 1.5,
    );
    expect(afterFraction.map(Number), 'no payment prepared at the rate 15').not.toContain(15);

    // A number with spaces around it is that rate: prepared at 7 and confirmable.
    await field.fill(' 7 ');
    await apply.click();
    await expect(custom).toContainText('7 sat/vB', { timeout: 30_000 });
    await expect(notice).toHaveCount(0);
    await expect(inline).toHaveCount(0);
    await expect(confirm).toBeEnabled();
    await waitFor('the payment to be prepared at 7 sat/vB', preparedRates, (rates) => Number(rates.at(-1)) === 7);
  });
});
