/**
 * The custom fee rate of the passkey wallet against the real wallet-api (switch `walletCustomFee` of the app in the
 * switch set of the run; wallet-api's feature `customFeeRate`, DFXswiss/wallet-api#136, whose position is read at
 * runtime): while both are on, wallet-api's bounds of a custom rate, its refusal of a rate above them in its words, and a
 * payment prepared, sent and confirmed at a rate inside them; while `walletCustomFee` is on and wallet-api's feature
 * off, the review names no bounds and takes a custom rate as before the feature; while `walletCustomFee` is off, the
 * review offers no Custom option and no field, in either position of wallet-api's feature. The device is a Chromium
 * virtual authenticator with the PRF extension; the chain is the regtest chain of the harness.
 *
 * The case runs on the isolated loc build and wallet-api pair featureLocPair() picks from the switch set of the run (fixtures/hosted-
 * wallet.ts; compose.yml, "The isolated loc build on DEV's wallet-api profile"), not on the loc app. The unit of the amount follows the switch
 * walletBtcAmount of the set (fillSendAmount).
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the test plants: a payment from the funding wallet of the regtest chain to the wallet's receive address, and the
 * blocks it mines. Outcomes are checked on the screen first, then where they land: wallet-api's outbox
 * (`btc_outgoing_transaction`) and the chain.
 *
 * Not covered here (docs/test-architecture.md): the bounds from real fee estimates (regtest has none, so wallet-api's
 * rates and bounds come from its fallback rates), wallet-api's refusal of a rate below its minimum of 0.1 sat/vB, and
 * the loc app.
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
import { fundedCoinRow } from './fixtures/passkey-send-flow';
import {
  bitcoinRpc,
  blockCount,
  mempoolTxids,
  mineBlocks,
  payTo,
  receivedSats,
  receiverAddress,
} from './fixtures/regtest';
import {
  outgoingTransactions,
  setWalletApiReachable,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  walletAccountOfCredential,
  walletApiFeatures,
} from './fixtures/wallet-api';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build of the pair calls its
// local API.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/**
 * The build and wallet-api pair of this case: featureLocPair() (fixtures/hosted-wallet.ts) picks it from the switch set of
 * the run, and the case reads the position of wallet-api's feature `customFeeRate` in that pair at runtime
 * (walletApiFeatures()), never from a copy.
 */
const ENV = featureLocPair();

test.describe('Passkey wallet: custom fee rate with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test("a custom rate is refused above wallet-api's bounds, and inside them prepared, sent and paid at that rate", async ({
    page,
  }) => {
    test.setTimeout(480_000);
    await allowHostedNames(page);
    const device = await installPrfAuthenticator(page);
    await openWalletAt(page, await ensureLocalBuildPage(ENV));
    await registerWallet(page, 'E2E custom fee wallet');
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

    const destination = await receiverAddress();
    const amount = await openSendAmount(page, destination, ENV);
    // In the unit of the switch walletBtcAmount; the review shows the amount as typed.
    const shownAmount = await fillSendAmount(amount, 15_000);
    await amount.getByRole('button', { name: 'Continue', exact: true }).click();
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
    const options = review.getByRole('group', { name: 'Network fee' });
    // Switch walletUltraFee in the set of the run: while it is on the choice has no Slow (and Ultra only while
    // wallet-api sends its next-block rate); while it is off it is Fast, Normal and Slow as before. Neither position
    // has a route of its own.
    const ultraFee = followSwitch('walletUltraFee');
    await expect(options.getByRole('button', { name: /^Fast/ })).toBeVisible();
    await expect(options.getByRole('button', { name: /^Slow/ })).toHaveCount(ultraFee ? 0 : 1);
    if (!ultraFee) await expect(options.getByRole('button', { name: /^Ultra/ })).toHaveCount(0);
    // Switch walletCustomFee off: the fee choice has no Custom option and no field; the switch has no route of its own
    // (wallet-api's customFeeRate only adds the bounds to its fee answer).
    if (!followSwitch('walletCustomFee')) {
      await expect(review.getByRole('button', { name: 'Custom', exact: true })).toHaveCount(0);
      await expect(review.getByLabel('Fee rate (sat/vB)')).toHaveCount(0);
      followWalletApiFeature(await walletApiFeatures(ENV), 'customFeeRate');
      return;
    }
    // Fast and Normal with wallet-api's rates, then Custom.
    // wallet-api's rates are sat/vB in steps of 0.1, at least the relay minimum of 0.1 (DFXswiss/wallet-api#168): the
    // pattern reads at most one decimal, a rate it cannot read is NaN and fails.
    const rates: number[] = [];
    for (const name of [/^Fast/, /^Normal/]) {
      const text = (await options.getByRole('button', { name }).textContent()) ?? '';
      rates.push(Number(/^\D*(\d+(?:\.\d)?) sat\/vB$/.exec(text)?.[1]));
    }
    expect(
      rates.every((rate) => rate >= 0.1),
      `rates ${rates.join(', ')}`,
    ).toBe(true);

    await review.getByRole('button', { name: 'Custom', exact: true }).click();
    const field = review.getByLabel('Fee rate (sat/vB)');
    await expect(field).toBeVisible();
    // The payment on the review is still the one at the preselected rate (Fast with walletUltraFee, else Normal): no
    // confirm before Apply.
    await expect(confirm).toBeDisabled();
    await expect(confirm).toHaveAccessibleDescription('Apply the fee rate to update the payment.');

    // wallet-api names the bounds of a custom rate (`custom` of GET fees) only with its feature customFeeRate, whose
    // position in the pair is read here: while it is on a missing line is a failure, not a reason to skip.
    const bounds = review.getByText(/^\d+(?:\.\d)? to \d+(?:\.\d)? sat\/vB$/);
    if (!followWalletApiFeature(await walletApiFeatures(ENV), 'customFeeRate')) {
      // Off: no bounds line, and a custom rate is taken as before the feature, without bounds of wallet-api.
      await expect(bounds).toHaveCount(0);
      const unbounded = [2, 3, 4, 5, 6, 7].find((candidate) => !rates.includes(candidate))!;
      await field.fill(String(unbounded));
      await review.getByRole('button', { name: 'Apply' }).click();
      await expect(review.getByRole('button', { name: /Custom/ })).toContainText(`${unbounded} sat/vB`, {
        timeout: 30_000,
      });
      await expect(review.getByTestId('passkey-custom-fee-error')).toHaveCount(0);
      await expect(confirm).toBeEnabled();
      return;
    }
    await expect(
      bounds,
      'wallet-api names the bounds of a custom fee rate while its feature customFeeRate is on',
    ).toBeVisible({ timeout: 10_000 });
    const [min, max] = ((await bounds.textContent()) ?? '').match(/\d+(?:\.\d)?/g)!.map(Number);
    // wallet-api's rule: the relay minimum of 0.1, and five times the fast rate in steps of 0.1, at least 10 and at
    // most 1000 sat/vB; with its feature nextBlockFee on 1000 whatever Fast is. The upper bound depends only on
    // wallet-api's feature, read here, not on what the app shows (the Ultra option also follows walletUltraFee).
    expect(min).toBe(0.1);
    const nextBlockFee = followWalletApiFeature(await walletApiFeatures(ENV), 'nextBlockFee');
    expect(max).toBe(nextBlockFee ? 1000 : Math.round(Math.min(1000, Math.max(10, 5 * rates[0])) * 10) / 10);

    // Above the shown bounds: refused at the field with those bounds, before wallet-api is asked; the payment at
    // Fast stays on the review and cannot be confirmed until a rate is applied. The rate typed is whole: the next
    // whole number above the maximum.
    const above = Math.floor(max) + 1;
    await field.fill(String(above));
    await review.getByRole('button', { name: 'Apply' }).click();
    const notice = review.getByTestId('passkey-custom-fee-error');
    await expect(notice).toHaveText(`Enter a fee rate from ${min} to ${max} sat/vB.`);
    await expect(review.getByTestId('passkey-send-review-error')).toHaveCount(0);
    await expect(review.getByText(shownAmount, { exact: true })).toBeVisible();
    await expect(confirm).toBeDisabled();
    await expect(field).toHaveValue(String(above));

    // Inside the bounds, a whole rate none of the choices has: Apply prepares the payment at that rate.
    const rate = Array.from({ length: Math.floor(max) }, (_, index) => index + 1).find(
      (candidate) => candidate > 1 && candidate >= min && !rates.includes(candidate),
    )!;
    expect(rate, `a rate from ${min} to ${max} other than ${rates.join(', ')}`).toBeDefined();
    await field.fill(String(rate));
    await review.getByRole('button', { name: 'Apply' }).click();
    await expect(review.getByRole('button', { name: /Custom/ })).toContainText(`${rate} sat/vB`, { timeout: 30_000 });
    await expect(notice).toHaveCount(0);
    await expect(confirm).toBeEnabled();
    // The network fee wallet-api prepared for that rate.
    const feeRow = review.locator('dl > div').filter({ has: page.locator('dt', { hasText: 'Network fee' }) });
    // With walletFiatValues and wallet-api's fiatValues on the row adds wallet-api's value of the fee after the sats,
    // "≈ CHF 0.41"; the pattern accepts the row with or without it.
    const feeText = ((await feeRow.locator('dd').textContent()) ?? '').trim();
    const shownFee = Number(/^(\d+) sats(?:≈ (?:CHF|€|\$) \d+\.\d{2})?$/.exec(feeText)?.[1]);
    expect(Number.isInteger(shownFee) && shownFee > 0, `network fee ${shownFee}`).toBe(true);
    await confirm.click();

    const done = page.getByTestId('passkey-send-done');
    await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });

    // wallet-api's outbox holds the payment with the prepared fee, the sync service broadcast it, and the node's
    // mempool has it paying that fee, which is the custom rate on its virtual size.
    const [sent] = await waitFor(
      'the payment to be broadcast',
      () => outgoingTransactions(accountId, ENV),
      (rows) => rows[0]?.status === 'broadcast',
    );
    expect(sent).toMatchObject({ amount: '15000', destination, fee: String(shownFee) });
    expect(await mempoolTxids()).toContain(sent.txid);
    const entry = await bitcoinRpc<{ vsize: number; fees: { base: number } }>('getmempoolentry', [sent.txid]);
    expect(Math.round(entry.fees.base * 100_000_000)).toBe(shownFee);
    expect(shownFee / entry.vsize).toBeGreaterThanOrEqual(rate);
    expect(shownFee / entry.vsize).toBeLessThan(rate + 1);

    await mineBlocks(1);
    await waitFor(
      'the payment to be confirmed',
      () => outgoingTransactions(accountId, ENV),
      (rows) => rows[0]?.status === 'confirmed',
    );
    expect(await receivedSats(destination, 1)).toBe(15_000);
  });
});
