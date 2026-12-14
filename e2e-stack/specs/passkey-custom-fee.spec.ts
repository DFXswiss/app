/**
 * The custom fee rate of the passkey wallet against the real wallet-api (switch `walletCustomFee` of the app, on in
 * test.json; wallet-api's feature `customFeeRate`, on only in its `dev` environment): wallet-api's bounds of
 * a custom rate, its refusal of a rate above them in its words, and a payment prepared, sent and confirmed at a rate
 * inside them. The device is a Chromium virtual authenticator with the PRF extension; the chain is the regtest chain of
 * the harness.
 *
 * The case runs on the DEV build of the app (the API and public URL of scripts/build.sh dev; with the switch set prd the STG pair, featurePair) on
 * http://localhost:3003 against wallet-api in DEV behind front-api-dev (compose.yml, "The hosted relying parties"), the one wallet-api of the harness with
 * `customFeeRate` on (DFXswiss/wallet-api#136); its loc environment, which the loc app of this stack uses, keeps it off
 * and has no switch to turn it on. test.json has walletBtcAmount on too, so the amount is typed in BTC.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the test plants: a payment from the funding wallet of the regtest chain to the wallet's receive address, and the
 * blocks it mines. Outcomes are checked on the screen first, then where they land: wallet-api's outbox
 * (`btc_outgoing_transaction`) and the chain.
 *
 * Not covered here (docs/test-architecture.md): the bounds from real fee estimates (regtest has none, so wallet-api's
 * rates and bounds come from its fallback rates), the refusal of a rate below 1 sat/vB, and the loc app.
 */

import { expect, test } from './fixtures';
import { followSwitch, followWalletApiFeature } from './fixtures/feature-switches';
import {
  allowHostedNames,
  ensureLocalBuildPage,
  featurePair,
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

// The DEV build calls dev.api.dfx.swiss, which only this browser resolves, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/**
 * The build and wallet-api pair of this case (fixtures/hosted-wallet.ts, featurePair): with the switch set `test` the
 * DEV pair, whose wallet-api has `customFeeRate` on; with the switch set `prd` the STG pair, whose wallet-api runs the
 * switches of Production.
 */
const ENV = featurePair();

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

    const destination = await receiverAddress();
    const amount = await openSendAmount(page, destination);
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
    const options = review.getByRole('group', { name: 'Network fee' }).getByRole('button');
    // Switch walletCustomFee off: the fee choice is Fast, Normal and Slow, with no Custom option and no field; the
    // switch has no route of its own (wallet-api's customFeeRate only adds the bounds to its fee answer).
    if (!followSwitch('walletCustomFee')) {
      await expect(options).toHaveCount(3);
      await expect(review.getByRole('button', { name: 'Custom', exact: true })).toHaveCount(0);
      await expect(review.getByLabel('Fee rate (sat/vB)')).toHaveCount(0);
      followWalletApiFeature(await walletApiFeatures(ENV), 'customFeeRate');
      return;
    }
    // Fast, Normal and Slow with wallet-api's rates, then Custom.
    const rates = (await options.allTextContents()).slice(0, 3).map((text) => Number(/(\d+) sat\/vB/.exec(text)?.[1]));
    expect(
      rates.every((rate) => Number.isInteger(rate) && rate > 0),
      `rates ${rates.join(', ')}`,
    ).toBe(true);

    await review.getByRole('button', { name: 'Custom', exact: true }).click();
    const field = review.getByLabel('Fee rate (sat/vB)');
    await expect(field).toBeVisible();
    // The payment on the review is still the one at Normal: no confirm before Apply.
    await expect(confirm).toBeDisabled();
    await expect(confirm).toHaveAccessibleDescription('Apply the fee rate to update the payment.');

    // wallet-api names the bounds of a custom rate (`custom` of GET fees) only with its feature customFeeRate, which
    // its dev environment has on: a missing line is a failure, not a reason to skip.
    const bounds = review.getByText(/^\d+ to \d+ sat\/vB$/);
    await expect(
      bounds,
      'wallet-api in DEV names the bounds of a custom fee rate (its feature customFeeRate is on there)',
    ).toBeVisible({ timeout: 10_000 });
    const [min, max] = ((await bounds.textContent()) ?? '').match(/\d+/g)!.map(Number);
    // wallet-api's rule: the relay minimum, and five times the fast rate, at least 10 and at most 1000 sat/vB.
    expect(min).toBe(1);
    expect(max).toBe(Math.min(1000, Math.max(10, 5 * rates[0])));

    // Above the bounds: wallet-api refuses the rate (422 FeeRateOutOfRange), in its words, and the fee choice stays.
    await field.fill(String(max + 1));
    await review.getByRole('button', { name: 'Apply' }).click();
    const notice = review.getByTestId('passkey-send-review-error');
    await expect(notice).toContainText('The payment could not be prepared', { timeout: 30_000 });
    await expect(notice).toContainText(
      'This fee rate is not possible right now. Please enter a fee rate within the limits shown.',
    );
    await expect(notice).not.toContainText('FeeRateOutOfRange');
    await expect(review.getByRole('button', { name: 'Confirm and send' })).toHaveCount(0);
    await expect(field).toHaveValue(String(max + 1));

    // Inside the bounds, a rate none of the three choices has: Apply prepares the payment at that rate.
    const rate = Array.from({ length: max - min + 1 }, (_, index) => min + index).find(
      (candidate) => candidate > 1 && !rates.includes(candidate),
    )!;
    expect(rate, `a rate from ${min} to ${max} other than ${rates.join(', ')}`).toBeDefined();
    await field.fill(String(rate));
    await review.getByRole('button', { name: 'Apply' }).click();
    await expect(review.getByRole('button', { name: /Custom/ })).toContainText(`${rate} sat/vB`, { timeout: 30_000 });
    await expect(notice).toHaveCount(0);
    await expect(confirm).toBeEnabled();
    // The network fee wallet-api prepared for that rate.
    const feeRow = review.locator('dl > div').filter({ has: page.locator('dt', { hasText: 'Network fee' }) });
    const shownFee = Number(/^(\d+) sats$/.exec(((await feeRow.locator('dd').textContent()) ?? '').trim())?.[1]);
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
