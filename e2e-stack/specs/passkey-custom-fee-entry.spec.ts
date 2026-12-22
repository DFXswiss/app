/**
 * What the Custom fee field of the passkey wallet takes, against the real wallet-api (switch `walletCustomFee` of the
 * app; wallet-api's feature `customFeeRate`): a rate is a number of sat/vB in steps of 0.1 from the relay minimum 0.1
 * (#2015, #2097) up to wallet-api's highest rate (DFXswiss/app#2021), such as 0.5, 1.5 or 7, with the point as separator
 * in English. A comma in English
 * (2,5), an exponent (1e1), a sign, letters, digits of another script, a space inside the number and 0 stay in the field
 * as typed and are refused on the device in wallet-api's words; none of them is turned into the number its digits make,
 * and none reaches wallet-api. Spaces around a rate are no part of it. Before the fix of this case the field dropped
 * every character but digits, so 1.5 became the rate 15 and was prepared.
 *
 * The case follows the switches it depends on in the switch set of the run (src/config/features/) and wallet-api's
 * feature `customFeeRate` (its GET /v1/wallet/config), with the helpers of fixtures/passkey-send-flow.ts: the amount in
 * the unit of `walletBtcAmount` (fillAmount), the preselected fee of `walletUltraFee` (preselectedFee), and Custom only
 * while `walletCustomFee` and `customFeeRate` are on; while either is off it proves the review takes no custom rate
 * (customFeeOn) and ends there.
 *
 * The case runs on the isolated loc build of the app (compose.yml frontend-locdev) on http://localhost:3005 against
 * wallet-api of DEV's profile (wallet-api-locdev) behind front-api-locdev (compose.yml, "The isolated loc build on DEV's
 * wallet-api profile"), whose GET /v1/wallet/config names its features, with a PRF passkey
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
  customBounds,
  customFeeOn,
  ENV,
  fillAmount,
  preparedReview,
  preselectedFee,
  reviewRates,
} from './fixtures/passkey-send-flow';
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

test.describe('Passkey wallet: what the Custom fee field takes', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test('a rate is a number in steps of 0.1: commas in English, exponents, signs, letters and other digits are refused, never read as their digits', async ({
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

    // The amount in the unit of the switch walletBtcAmount (fillAmount); prepared as the visitor does, trying again while
    // the sync service has not read the addresses Send asked about (preparedReview).
    const amount = await openSendAmount(page, await receiverAddress(), ENV);
    const shownAmount = await fillAmount(amount, 15_000);
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
    const review = await preparedReview(page, accountId);
    const confirm = review.getByRole('button', { name: 'Confirm and send' });
    const notice = page.getByTestId('passkey-send-review-error');
    // The rate of the preselected choice (Fast with walletUltraFee, else Normal): the one payment prepared so far.
    const feeRates = await reviewRates(review);
    const preselected = preselectedFee(feeRates);
    // The switch walletCustomFee and wallet-api's feature customFeeRate: while either is off, customFeeOn proves that
    // the review takes no custom rate, and the case ends there.
    if (!(await customFeeOn(review, accountId))) return;

    await review.getByRole('button', { name: 'Custom', exact: true }).click();
    const field = review.getByLabel('Fee rate (sat/vB)');
    const apply = review.getByRole('button', { name: 'Apply' });
    const custom = review.getByRole('button', { name: /^Custom/ });
    const inline = review.getByTestId('passkey-custom-fee-error');
    // wallet-api's bounds as the open field names them ("0.1 to 15 sat/vB"): the lowest is the relay minimum of Bitcoin
    // Core since 29.1, 0.1 sat/vB (#2015, #2097); the highest is read from the screen (customBounds).
    const { min, max, text: boundsText } = await customBounds(review);
    expect(min, 'the lowest custom rate is the relay minimum 0.1 sat/vB').toBe(0.1);
    expect(boundsText).toBe(`0.1 to ${max} sat/vB`);
    // The highest is wallet-api's rule: with its feature nextBlockFee on 1000 whatever Fast is; otherwise five times Fast
    // in steps of 0.1, at least 10 and at most 1000 (customFeeRateLimits of wallet-api). Fast is wallet-api's rate in
    // steps of 0.1 (DFXswiss/wallet-api#168), read whole by reviewRates. The feature is read from wallet-api's
    // GET /v1/wallet/config, not from the Ultra option: Ultra shows only while wallet-api has a next-block rate (a
    // mempool histogram), and the wide bound holds without one.
    const nextBlockFee = await walletApiFeature('nextBlockFee', ENV);
    expect(max, 'the highest custom rate follows wallet-api').toBe(
      nextBlockFee ? 1000 : Math.round(Math.min(1000, Math.max(10, 5 * feeRates.fast)) * 10) / 10,
    );
    expect(max, 'the digits of １５ and 1 5 lie inside the bounds').toBeGreaterThanOrEqual(15);
    // The texts below are made of the digits of 15, a rate inside the bounds, so read as their digits they would name a
    // rate wallet-api prepares.
    const inside = '15';
    const [first, second] = inside;
    const fullWidth = [...inside].map((digit) => String.fromCharCode(0xff10 + Number(digit))).join('');

    // Nothing, or only spaces: nothing to apply.
    for (const text of ['', '   ']) {
      await field.fill(text);
      await expect(apply).toBeDisabled();
    }

    // No rate: each stays as typed, is refused on the device, and no prepare reaches wallet-api. 1.5 and 2.5 are rates
    // in steps of 0.1; 1.55 is finer than a step, and a comma is none in English, whose separator is the point.
    for (const [text, digits] of [
      ['1.55', '155'],
      [`${first},${second}`, inside],
      [`${first}e${second}`, inside],
      // An exponent whose value (10) lies inside the bounds too: a parser that evaluates exponents would accept it.
      ['1e1', '11'],
      ['-5', '5'],
      ['+5', '5'],
      [`${first}a${second}`, inside],
      [`rate ${inside} sat/vB`, inside],
      [fullWidth, inside],
      [`${first} ${second}`, inside],
      ['0', '0'],
    ] as const) {
      const before = prepares;
      await field.fill(text);
      await expect(field, `the field after typing ${text}`).toHaveValue(text);
      await apply.click();
      // Refused at the field; the payment at the preselected rate stays on the review and cannot be confirmed.
      await expect(inline, `the refusal of ${text}`).toHaveText(`Enter a fee rate from 0.1 to ${max} sat/vB.`, {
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
    // the preselected choice, whatever form the option writes it in.
    expect((await preparedRates()).map(Number)).toEqual([preselected.rate]);

    // A rate below 1 sat/vB and above the relay minimum: 0.5 is prepared at 0.5 and is confirmable.
    await field.fill('0.5');
    await apply.click();
    await expect(custom).toContainText('0.5 sat/vB', { timeout: 30_000 });
    await expect(notice).toHaveCount(0);
    await expect(inline).toHaveCount(0);
    await expect(confirm).toBeEnabled();
    await waitFor('the payment to be prepared at 0.5 sat/vB', preparedRates, (rates) => Number(rates.at(-1)) === 0.5);

    // A rate in steps of 0.1 is that rate: 1.5 is prepared at 1.5, not at 15, and is confirmable.
    await field.fill('1.5');
    await apply.click();
    await expect(custom).toContainText('1.5 sat/vB', { timeout: 30_000 });
    await expect(notice).toHaveCount(0);
    await expect(inline).toHaveCount(0);
    await expect(confirm).toBeEnabled();
    await waitFor('the payment to be prepared at 1.5 sat/vB', preparedRates, (rates) => Number(rates.at(-1)) === 1.5);

    // A whole number with spaces around it is that rate: prepared at 7 and confirmable.
    await field.fill(' 7 ');
    await apply.click();
    await expect(custom).toContainText('7 sat/vB', { timeout: 30_000 });
    await expect(notice).toHaveCount(0);
    await expect(inline).toHaveCount(0);
    await expect(confirm).toBeEnabled();
    await waitFor('the payment to be prepared at 7 sat/vB', preparedRates, (rates) => Number(rates.at(-1)) === 7);
  });
});
