/**
 * The custom fee rate of the passkey wallet against the real wallet-api (switch `walletCustomFee` of the app, on in
 * test.json; wallet-api's feature `customFeeRate`, on only in its `dev` environment): wallet-api's bounds of
 * a custom rate, its refusal of a rate above them in its words, and a payment prepared, sent and confirmed at a rate
 * inside them. The device is a Chromium virtual authenticator with the PRF extension; the chain is the regtest chain of
 * the harness.
 *
 * The case runs on the DEV build of the app (the API and public URL of scripts/build.sh dev, test.json) on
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

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  broadcastPayments,
  confirmAndSend,
  fiatOf,
  fundedWallet,
  preparedPayments,
  REGTEST_RATES,
  reviewFeeSats,
  reviewPayment,
} from './fixtures/passkey-send-flow';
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
} from './fixtures/wallet-api';

// The DEV build calls dev.api.dfx.swiss, which only this browser resolves, to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

/** The wallet-api of the DEV build: the one environment of the harness with `customFeeRate` on. */
const ENV = 'dev';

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
    // test.json has walletBtcAmount on: the amount step opens in BTC, and the review shows the BTC typed.
    await amount.getByLabel('Amount (BTC)').fill('0.00015');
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
    await expect(review.getByText('0.00015 BTC', { exact: true })).toBeVisible();
    const options = review.getByRole('group', { name: 'Network fee' }).getByRole('button');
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

  test('the field takes whole sat/vB only; the lowest and the highest rate of the bounds are prepared, the highest above Fast is sent at it', async ({
    page,
  }) => {
    test.setTimeout(480_000);
    const { accountId } = await fundedWallet(page, 'E2E custom fee bounds');
    const prepares = countPrepares(page);
    const destination = await receiverAddress();
    const review = await reviewPayment(page, accountId, destination, '0.00015');
    await review.getByRole('button', { name: 'Custom', exact: true }).click();
    const field = review.getByLabel('Fee rate (sat/vB)');
    const apply = review.getByRole('button', { name: 'Apply' });

    // The hint names wallet-api's bounds before anything is typed: on regtest from its fallback rates (fast 3).
    const max = Math.min(1000, Math.max(10, 5 * REGTEST_RATES.fast));
    await expect(review.getByText(`1 to ${max} sat/vB`, { exact: true })).toBeVisible();
    await expect(field).toHaveAccessibleDescription(`1 to ${max} sat/vB`);

    // Empty, or no digit at all: nothing to apply.
    await expect(field).toHaveValue('');
    await expect(apply).toBeDisabled();
    await field.fill('abc');
    await expect(field).toHaveValue('');
    await expect(apply).toBeDisabled();

    // 0 is below every bound: refused on the device in wallet-api's words, wallet-api is not asked.
    const before = prepares();
    await field.fill('0');
    await apply.click();
    const notice = page.getByTestId('passkey-send-review-error');
    await expect(notice).toContainText(
      'This fee rate is not possible right now. Please enter a fee rate within the limits shown.',
      { timeout: 30_000 },
    );
    expect(prepares(), 'no prepare for the rate 0').toBe(before);

    // A fraction is no rate: the field never turns it into another number, and nothing is prepared at such a rate.
    for (const text of ['2.5', '2,5']) {
      await field.fill(text);
      await expect(field, `the field after typing ${text}`).not.toHaveValue('25');
      if (await apply.isEnabled()) await apply.click();
      await expect(review.getByRole('button', { name: /Custom/ })).not.toContainText('25 sat/vB');
    }
    expect((await preparedPayments(accountId)).map((row) => row.fee_rate)).not.toContain('25');

    // The lowest rate of the bounds.
    await field.fill('1');
    await apply.click();
    await expect(review.getByRole('button', { name: /Custom/ })).toContainText('1 sat/vB', { timeout: 30_000 });
    await expect(notice).toHaveCount(0);
    expect((await preparedPayments(accountId)).at(-1)).toMatchObject({ fee_rate: '1', live: true });

    // The highest rate of the bounds, above Fast: prepared and sent at it, with the value of its fee.
    await field.fill(String(max));
    await apply.click();
    await expect(review.getByRole('button', { name: /Custom/ })).toContainText(`${max} sat/vB`, { timeout: 30_000 });
    const confirm = review.getByRole('button', { name: 'Confirm and send' });
    await expect(confirm).toBeEnabled();
    const fee = await reviewFeeSats(review);
    const latest = (await preparedPayments(accountId)).at(-1)!;
    expect(latest).toMatchObject({ fee_rate: String(max), fee: String(fee), live: true });
    await expect(review.getByTestId('passkey-review-fee-fiat')).toContainText(`CHF ${fiatOf(fee)}`);
    await confirmAndSend(page, review);
    const [sent] = await broadcastPayments(accountId);
    expect(sent).toMatchObject({ amount: '15000', fee: String(fee), destination });
    const entry = await bitcoinRpc<{ vsize: number; fees: { base: number } }>('getmempoolentry', [sent.txid]);
    expect(Math.round(entry.fees.base * 100_000_000)).toBe(fee);
    expect(fee / entry.vsize).toBeGreaterThanOrEqual(max);
    expect(fee / entry.vsize).toBeLessThan(max + 1);
  });

  test('password account: back from Custom to a preset prepares the preset, each preset at the rate it shows, also after an Apply offline', async ({
    page,
    context,
  }) => {
    test.setTimeout(480_000);
    const { accountId } = await fundedWallet(page, 'E2E custom fee presets', 'password');
    const destination = await receiverAddress();
    const review = await reviewPayment(page, accountId, destination, '0.0002');
    const group = review.getByRole('group', { name: 'Network fee' });
    const confirm = review.getByRole('button', { name: 'Confirm and send' });
    const custom = review.getByRole('button', { name: /^Custom/ });
    const field = review.getByLabel('Fee rate (sat/vB)');
    const apply = review.getByRole('button', { name: 'Apply' });
    const notice = page.getByTestId('passkey-send-review-error');

    /** The newest prepared payment once its rate is `rate`: the only live one, with the fee the review shows. */
    const expectPrepared = async (rate: number) => {
      const rows = await waitFor(
        `a prepared payment at ${rate} sat/vB`,
        () => preparedPayments(accountId),
        (found) => found.at(-1)?.fee_rate === String(rate),
      );
      await expect(confirm).toBeEnabled({ timeout: 30_000 });
      expect(
        rows.filter((row) => row.live),
        'only the newest prepare holds the coins',
      ).toHaveLength(1);
      expect(rows.at(-1)!.fee).toBe(String(await reviewFeeSats(review)));
    };

    // Normal at first, with the rate on its button.
    await expect(group.getByRole('button', { name: /^Normal/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(group.getByRole('button', { name: /^Normal/ })).toContainText(`${REGTEST_RATES.normal} sat/vB`);
    await expectPrepared(REGTEST_RATES.normal);

    // Apply while the browser is offline: nothing is prepared, the choice and the field stay; online, Apply prepares.
    await custom.click();
    await field.fill('7');
    await context.setOffline(true);
    try {
      await apply.click();
      await expect(notice).toContainText('The payment could not be prepared', { timeout: 30_000 });
      await expect(field).toHaveValue('7');
    } finally {
      await context.setOffline(false);
    }
    await apply.click();
    await expect(custom).toContainText('7 sat/vB', { timeout: 30_000 });
    await expect(notice).toHaveCount(0);
    await expectPrepared(7);

    // Back to a preset: the field closes, Custom names no rate, and the payment is prepared at the preset.
    for (const [label, rate] of [
      ['Normal', REGTEST_RATES.normal],
      ['Fast', REGTEST_RATES.fast],
      ['Slow', REGTEST_RATES.slow],
    ] as const) {
      const preset = group.getByRole('button', { name: new RegExp(`^${label}`) });
      await preset.click();
      await expect(preset).toHaveAttribute('aria-pressed', 'true');
      await expect(preset).toContainText(`${rate} sat/vB`);
      await expect(field).toHaveCount(0);
      await expect(custom).not.toContainText('sat/vB');
      await expectPrepared(rate);
    }

    // Sent at Slow: the mempool holds it at that rate.
    const fee = await reviewFeeSats(review);
    await confirmAndSend(page, review);
    const [sent] = await broadcastPayments(accountId);
    expect(sent).toMatchObject({ amount: '20000', fee: String(fee), destination });
    const entry = await bitcoinRpc<{ vsize: number; fees: { base: number } }>('getmempoolentry', [sent.txid]);
    expect(fee / entry.vsize).toBeGreaterThanOrEqual(REGTEST_RATES.slow);
    expect(fee / entry.vsize).toBeLessThan(REGTEST_RATES.slow + 1);
  });

  test('more prepares than wallet-api allows in a minute are refused in its words; after the minute Try again prepares', async ({
    page,
  }) => {
    test.setTimeout(480_000);
    const { accountId } = await fundedWallet(page, 'E2E custom fee rate limit');
    const destination = await receiverAddress();
    const review = await reviewPayment(page, accountId, destination, '0.00015');
    await review.getByRole('button', { name: 'Custom', exact: true }).click();
    const field = review.getByLabel('Fee rate (sat/vB)');
    const apply = review.getByRole('button', { name: 'Apply' });
    const notice = page.getByTestId('passkey-send-review-error');
    // wallet-api allows 10 prepares per account and minute (PREPARE_REQUESTS_PER_WINDOW); the review used one.
    let refusedAt: number | undefined;
    for (let rate = 2; rate <= 14 && refusedAt === undefined; rate += 1) {
      await field.fill(String(rate));
      await apply.click();
      const custom = review.getByRole('button', { name: /^Custom/ });
      await expect(custom.filter({ hasText: `${rate} sat/vB` }).or(notice)).toBeVisible({ timeout: 30_000 });
      if (await notice.isVisible()) refusedAt = rate;
    }
    expect(refusedAt, 'wallet-api refused a prepare within the minute').toBeDefined();
    await expect(notice).toContainText('Too many payments were started. Please try again in a minute.');
    await expect(notice).not.toContainText('PrepareRateLimited');
    // The refused rate stays in the field; nothing at it was prepared.
    await expect(field).toHaveValue(String(refusedAt));
    expect((await preparedPayments(accountId)).map((row) => row.fee_rate)).not.toContain(String(refusedAt));

    // After the window: Try again prepares the same rate.
    await page.waitForTimeout(61_000);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(review.getByRole('button', { name: /^Custom/ })).toContainText(`${refusedAt} sat/vB`, {
      timeout: 30_000,
    });
    expect((await preparedPayments(accountId)).at(-1)).toMatchObject({ fee_rate: String(refusedAt), live: true });
  });
});

/** Counts the prepare requests of the page to wallet-api (`POST …/bitcoin/<blockchain>/prepare`). */
function countPrepares(page: Page): () => number {
  let count = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/v1\/wallet\/bitcoin\/[^/]+\/prepare$/.test(new URL(request.url()).pathname)) {
      count += 1;
    }
  });
  return () => count;
}
