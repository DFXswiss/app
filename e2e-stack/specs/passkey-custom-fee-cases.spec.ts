/**
 * The custom fee rate of the passkey wallet against the real wallet-api, the cases beyond passkey-custom-fee.spec.ts
 * and passkey-custom-fee-entry.spec.ts (switch `walletCustomFee` of the app, followed in the switch set of the run;
 * wallet-api's feature `customFeeRate`): the bounds named before anything is typed, the lowest and the highest rate of those bounds (the
 * highest sent and paid at it, behind the confirmation of a high fee of the switch `walletUltraFee`), the way back from
 * Custom to Fast and Normal with the rate each shows as the rate of the prepared payment (wallet-api#138), a connection
 * that drops on the review (the offline view replaces it; the next prepare releases the earlier one), and wallet-api's
 * limit of prepares per minute (429 PrepareRateLimited). With a PRF account and with a password account (a passkey
 * without PRF). What the field takes (empty, 0, rates in steps of 0.1, finer fractions, signs, letters) is
 * passkey-custom-fee-entry.spec.ts.
 *
 * The cases run on the isolated loc build of the app (compose.yml frontend-locdev: a local API, BitcoinRegtest) on
 * http://localhost:3005 against wallet-api of DEV's profile (wallet-api-locdev) behind front-api-locdev (compose.yml,
 * "The isolated loc build on DEV's wallet-api profile"). The positions of the switches come from src/config/features/ (the set of
 * the run) and that of wallet-api's feature `customFeeRate` from its GET /v1/wallet/config; each case reads them at run
 * time (followAppSwitch, customFeeOn) and asserts no position of its own. The cases read the
 * rates and the bounds from the review (fixtures/passkey-send-flow.ts): wallet-api's fallback rates while the regtest
 * node has no estimates, the node's estimates once enough payments were mined.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: a payment from the funding wallet of the regtest chain to the wallet's receive address, and the
 * block that confirms it. Outcomes are checked on the screen first, then where they land: wallet-api's prepared payments
 * (`bitcoin_prepared_payment`), its outbox (`btc_outgoing_transaction`) and the mempool.
 *
 * Not covered here (docs/test-architecture.md; the harness cannot reach them yet, DFXswiss/app#2107): the bounds from
 * real fee estimates (the regtest node gives wallet-api its fallback rates or estimates of a few blocks, never those of
 * a busy chain), and the sell, which pays Normal and has no Custom option (walletTradePages; its payment needs a DFX
 * sell route with KYC for the wallet's account, which the sell cases of passkey-wallet.spec.ts do not reach with a
 * funded passkey wallet at a chosen fee).
 */

import type { Locator } from '@playwright/test';
import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import {
  broadcastPayments,
  confirmAndSend,
  createWallet,
  customBounds,
  customFeeOn,
  ENV,
  fiatOf,
  followAppSwitch,
  fund,
  fundedWallet,
  listValue,
  passwordWalletOn,
  preparedPayments,
  preselectedFee,
  reviewFeeSats,
  walletApiFeatureOn,
  reviewPayment,
  reviewRates,
} from './fixtures/passkey-send-flow';
import { expectDesk, walletPage } from './fixtures/passkey-wallet';
import { bitcoinRpc, receiverAddress } from './fixtures/regtest';
import { setWalletApiReachable, waitFor } from './fixtures/wallet-api';

// A step that cannot happen fails within a minute instead of at the end of the case.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] }, actionTimeout: 60_000 });

const HIGH_FEE_SHARE_TEXT = 'The network fee is more than a tenth of the amount.';
const HIGH_FEE_RATE_TEXT = 'This fee rate is far above what the network asks for right now.';

test.describe('Passkey wallet: further cases of the custom fee rate with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test('the bounds are named before anything is typed; their lowest and highest rate are prepared, the highest is sent at it after the fee is confirmed', async ({
    page,
  }) => {
    test.setTimeout(480_000);
    // wallet-api refuses a fee above the amount (FeeExceedsAmount), and its highest custom rate may be 1000 sat/vB
    // (feature nextBlockFee): 150 000 sats from 400 000 leave room for a fee of about 142 000 sats at that rate.
    const { accountId } = await createWallet(page, 'E2E custom fee bounds');
    await fund(page, accountId, [400_000], /^Total balance 290 \.06 CHF/);
    const destination = await receiverAddress();
    const review = await reviewPayment(page, accountId, destination, 150_000);
    if (!(await customFeeOn(review, accountId))) return;
    const rates = await reviewRates(review);
    const ultra = await ultraRate(review);
    await review.getByRole('button', { name: 'Custom', exact: true }).click();
    const field = review.getByLabel('Fee rate (sat/vB)');
    const apply = review.getByRole('button', { name: 'Apply' });
    const custom = review.getByRole('button', { name: /^Custom/ });
    const confirm = review.getByRole('button', { name: 'Confirm and send' });
    const warning = review.getByTestId('passkey-send-high-fee');

    // The hint names wallet-api's bounds before anything is typed, and it describes the field.
    const bounds = await customBounds(review);
    expect(bounds.max, 'the highest custom rate lies above Fast').toBeGreaterThan(rates.fast);
    await expect(field).toHaveValue('');
    await expect(field).toHaveAccessibleDescription(bounds.text);

    // The lowest rate of the bounds: prepared at it, a low fee that needs no confirmation.
    await field.fill(String(bounds.min));
    await apply.click();
    await expect(custom).toContainText(`${bounds.min} sat/vB`, { timeout: 30_000 });
    await expect(review.getByTestId('passkey-custom-fee-error')).toHaveCount(0);
    await expect(warning).toHaveCount(0);
    await expect(confirm).toBeEnabled();
    await waitFor(
      `the payment to be prepared at ${bounds.min} sat/vB`,
      () => preparedPayments(accountId),
      (rows) => rows.at(-1)?.fee_rate === String(bounds.min) && rows.at(-1)?.live === true,
    );

    // The highest rate of the bounds: prepared at it, with the value of its fee.
    await field.fill(String(bounds.max));
    await apply.click();
    await expect(custom).toContainText(`${bounds.max} sat/vB`, { timeout: 30_000 });
    // Apply sets the rate at once but keeps the earlier review until wallet-api answers the new prepare: the case waits
    // for wallet-api's prepared payment at the highest rate, then for the review to show its fee.
    const latest = await waitFor(
      `the payment to be prepared at ${bounds.max} sat/vB`,
      () => preparedPayments(accountId),
      (rows) => Number(rows.at(-1)?.fee_rate) === bounds.max && rows.at(-1)?.live === true,
    );
    const fee = Number(latest.at(-1)!.fee);
    await expect(listValue(review, 'Network fee')).toContainText(`${fee} sats`, { timeout: 30_000 });
    expect(await reviewFeeSats(review)).toBe(fee);
    // Switch walletFiatValues: the value of the fee in the display currency, or none while it is off.
    const feeFiat = review.getByTestId('passkey-review-fee-fiat');
    const fiatValues = followAppSwitch('walletFiatValues') && (await walletApiFeatureOn('fiatValues'));
    if (fiatValues) await expect(feeFiat).toContainText(`CHF ${fiatOf(fee)}`);
    else await expect(feeFiat).toHaveCount(0);

    // walletUltraFee: a fee above a tenth of the amount, or a rate above twice the highest offered rate (Ultra, else
    // Fast; at least 10 sat/vB), asks for an explicit confirmation; Confirm and send waits for it. Without the switch
    // there is no such confirmation.
    const reasons = followAppSwitch('walletUltraFee')
      ? [
          ...(fee > 150_000 / 10 ? [HIGH_FEE_SHARE_TEXT] : []),
          ...(bounds.max > Math.max(10, 2 * Math.max(ultra ?? 0, rates.fast)) ? [HIGH_FEE_RATE_TEXT] : []),
        ]
      : [];
    if (reasons.length > 0) {
      await expect(warning).toContainText('Please check the network fee');
      await expect(warning).toContainText(reasons.join(' '));
      await expect(confirm).toBeDisabled();
      await warning.getByRole('checkbox', { name: 'I have checked the network fee and want to pay it.' }).check();
    } else {
      await expect(warning).toHaveCount(0);
    }
    await expect(confirm).toBeEnabled();

    // Sent at the highest rate: the outbox holds the prepared fee, and the mempool entry pays that rate.
    await confirmAndSend(page, review);
    const [sent] = await broadcastPayments(accountId);
    expect(sent).toMatchObject({ amount: '150000', fee: String(fee), destination });
    const entry = await bitcoinRpc<{ vsize: number; fees: { base: number } }>('getmempoolentry', [sent.txid]);
    expect(Math.round(entry.fees.base * 100_000_000)).toBe(fee);
    // wallet-api's fee is ceil(rate × its estimated vsize), which counts every signature at its longest (72 bytes): the
    // real vsize of this payment of one input is the estimate or up to 1 vB less (a shorter signature). So the fee pays
    // at least the rate for the real size, and at most the rate for one vB more than it.
    expect(fee / entry.vsize).toBeGreaterThanOrEqual(bounds.max);
    expect(fee).toBeLessThanOrEqual(Math.ceil(bounds.max * (entry.vsize + 1)));
  });

  test('password account: back from Custom to a preset prepares the preset, each preset at the rate it shows, also after the connection dropped', async ({
    page,
    context,
  }) => {
    test.setTimeout(480_000);
    if (!(await passwordWalletOn(page, 'E2E custom fee presets'))) return;
    const { accountId } = await fundedWallet(page, 'E2E custom fee presets', 'password');
    const destination = await receiverAddress();
    const review = await reviewPayment(page, accountId, destination, 20_000);
    if (!(await customFeeOn(review, accountId))) return;
    const group = review.getByRole('group', { name: 'Network fee' });
    const confirm = review.getByRole('button', { name: 'Confirm and send' });
    const custom = review.getByRole('button', { name: /^Custom/ });
    const field = review.getByLabel('Fee rate (sat/vB)');
    const apply = review.getByRole('button', { name: 'Apply' });
    const notice = page.getByTestId('passkey-send-review-error');

    let seen = 0;
    /**
     * A new prepared payment at `rate`: the only live one, with the fee the review shows. A new choice keeps the earlier
     * review on the screen until wallet-api answers, so the case waits for wallet-api's row first, then for the review
     * to show that row's fee.
     */
    const expectPrepared = async (rate: number) => {
      const rows = await waitFor(
        `a new prepared payment at ${rate} sat/vB`,
        () => preparedPayments(accountId),
        (found) => found.length > seen && Number(found.at(-1)?.fee_rate) === rate && found.at(-1)?.live === true,
      );
      seen = rows.length;
      const fee = rows.at(-1)!.fee;
      await expect(listValue(review, 'Network fee')).toContainText(`${fee} sats`, { timeout: 30_000 });
      await expect(confirm).toBeEnabled({ timeout: 30_000 });
      const now = await preparedPayments(accountId);
      expect(
        now.filter((row) => row.live),
        'only the newest prepare holds the coins',
      ).toHaveLength(1);
      expect(now.at(-1)!.fee).toBe(String(await reviewFeeSats(review)));
    };

    // The preselected choice (Fast with walletUltraFee, else Normal), with the rate on its button; a custom rate up to
    // 10 sat/vB that no preset has, so its fee on 20 000 sats asks for no confirmation.
    const rates = await reviewRates(review);
    const preselected = preselectedFee(rates);
    const customRate = [7, 8, 9, 6, 5, 4].find((rate) => !Object.values(rates).includes(rate)) as number;
    const preselectedOption = group.getByRole('button', { name: new RegExp(`^${preselected.label}`) });
    await expect(preselectedOption).toHaveAttribute('aria-pressed', 'true');
    await expectPrepared(preselected.rate);

    // Switch walletOfflineView: the connection drops before Apply; the wallet shows its offline view, read-only, and
    // the review is gone; nothing is prepared at the typed rate. Without the switch no offline view appears: the review
    // stays as it is while the connection is down, and the case goes on with the presets.
    const offline = page.getByText('You are offline. Sending, receiving and changes need a connection.');
    if (!followAppSwitch('walletOfflineView')) {
      await custom.click();
      await field.fill(String(customRate));
      await context.setOffline(true);
      try {
        // A negative check: the desk follows the browser's online state at once (useOnline); five seconds without the
        // offline view is well beyond that.
        await page.waitForTimeout(5_000);
        await expect(offline).toHaveCount(0);
        await expect(review).toBeVisible();
        await expect(field).toHaveValue(String(customRate));
      } finally {
        await context.setOffline(false);
      }
      expect((await preparedPayments(accountId)).map((row) => Number(row.fee_rate))).not.toContain(customRate);
    } else {
      await custom.click();
      await field.fill(String(customRate));
      await context.setOffline(true);
      try {
        await expect(offline).toBeVisible({ timeout: 30_000 });
        await expect(review).toHaveCount(0);
      } finally {
        await context.setOffline(false);
      }
      expect((await preparedPayments(accountId)).map((row) => row.fee_rate)).not.toContain(String(customRate));
      // Online again, the wallet is back by itself on the first step of Send: the payment starts anew, and its prepare
      // releases the earlier one.
      await expect(offline).toHaveCount(0, { timeout: 30_000 });
      const send = walletPage(page, 'Send');
      await expect(send.getByRole('button', { name: 'Enter', exact: true })).toBeVisible({ timeout: 30_000 });
      await send.getByRole('button', { name: 'Back' }).click();
      await expectDesk(page);
      await reviewPayment(page, accountId, destination, 20_000);
      await expectPrepared(preselected.rate);
    }
    await custom.click();
    await field.fill(String(customRate));
    await apply.click();
    await expect(custom).toContainText(`${customRate} sat/vB`, { timeout: 30_000 });
    await expect(notice).toHaveCount(0);
    await expect(review.getByTestId('passkey-send-high-fee')).toHaveCount(0);
    await expectPrepared(customRate);

    // Back to a preset: the field closes, Custom names no rate, and the payment is prepared at the preset.
    for (const [label, rate] of [
      ['Fast', rates.fast],
      ['Normal', rates.normal],
    ] as const) {
      const preset = group.getByRole('button', { name: new RegExp(`^${label}`) });
      await preset.click();
      await expect(preset).toHaveAttribute('aria-pressed', 'true');
      await expect(preset).toContainText(`${rate} sat/vB`);
      await expect(field).toHaveCount(0);
      await expect(custom).not.toContainText('sat/vB');
      await expectPrepared(rate);
    }

    // Sent at Normal: the mempool holds it at that rate.
    const fee = await reviewFeeSats(review);
    await confirmAndSend(page, review);
    const [sent] = await broadcastPayments(accountId);
    expect(sent).toMatchObject({ amount: '20000', fee: String(fee), destination });
    const entry = await bitcoinRpc<{ vsize: number; fees: { base: number } }>('getmempoolentry', [sent.txid]);
    // As above: at least Normal for the real size, at most Normal for one vB more (the estimate's longest signature).
    expect(fee / entry.vsize).toBeGreaterThanOrEqual(rates.normal);
    expect(fee).toBeLessThanOrEqual(Math.ceil(rates.normal * (entry.vsize + 1)));
  });

  test('more prepares than wallet-api allows in a minute are refused in its words; after the minute Try again prepares', async ({
    page,
  }) => {
    test.setTimeout(480_000);
    const { accountId } = await fundedWallet(page, 'E2E custom fee rate limit');
    const destination = await receiverAddress();
    const review = await reviewPayment(page, accountId, destination, 15_000);
    if (!(await customFeeOn(review, accountId))) return;
    await review.getByRole('button', { name: 'Custom', exact: true }).click();
    const field = review.getByLabel('Fee rate (sat/vB)');
    const apply = review.getByRole('button', { name: 'Apply' });
    const custom = review.getByRole('button', { name: /^Custom/ });
    const notice = page.getByTestId('passkey-send-review-error');
    // wallet-api allows 10 prepares per account and minute (PrepareLimiter, counting every prepare that passes it, also
    // one that ends in an error); the review used at least one. The bounds hold at least 10 whole rates (from 1 to at
    // least 10 sat/vB). Apply shows the typed rate on Custom at once and keeps the earlier review until wallet-api
    // answers, so the case decides on the answer to each Apply's own prepare request, not on the label.
    const prepareAnswer = () =>
      page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          /\/v1\/wallet\/bitcoin\/[^/]+\/prepare$/.test(new URL(response.url()).pathname),
        { timeout: 30_000 },
      );
    const { max } = await customBounds(review);
    let refusedAt: number | undefined;
    for (let rate = 1; rate <= max && refusedAt === undefined; rate += 1) {
      await field.fill(String(rate));
      const answer = prepareAnswer();
      await apply.click();
      const status = (await answer).status();
      // POST prepare answers 201 (wallet-api's @HttpCode(201)), or 429 PrepareRateLimited.
      expect([201, 429], `wallet-api's answer to the prepare at ${rate} sat/vB`).toContain(status);
      if (status === 429) {
        refusedAt = rate;
        await expect(notice).toBeVisible({ timeout: 30_000 });
      } else {
        // Prepared at that rate: the review shows it, without a notice.
        await expect(custom).toContainText(`${rate} sat/vB`);
        await waitFor(
          `the payment to be prepared at ${rate} sat/vB`,
          () => preparedPayments(accountId),
          (rows) => Number(rows.at(-1)?.fee_rate) === rate && rows.at(-1)?.live === true,
        );
        await expect(notice).toHaveCount(0);
      }
    }
    expect(refusedAt, 'wallet-api refused a prepare within the minute').toBeDefined();
    await expect(notice).toContainText('The payment could not be prepared');
    await expect(notice).toContainText('Too many payments were started. Please try again in a minute.');
    await expect(notice).not.toContainText('PrepareRateLimited');
    // The refused rate stays in the field; nothing at it was prepared.
    await expect(field).toHaveValue(String(refusedAt));
    expect((await preparedPayments(accountId)).map((row) => row.fee_rate)).not.toContain(String(refusedAt));

    // After the window: Try again prepares the same rate. wallet-api's window slides and records no prepare it refused
    // with 429 (SlidingWindowLimiter), so the visitor taps Try again until wallet-api answers the prepare with no 429.
    await expect
      .poll(
        async () => {
          const answer = page.waitForResponse(
            (response) =>
              response.request().method() === 'POST' &&
              /\/v1\/wallet\/bitcoin\/[^/]+\/prepare$/.test(new URL(response.url()).pathname),
            { timeout: 30_000 },
          );
          await page.getByRole('button', { name: 'Try again' }).click();
          return (await answer).status();
        },
        { message: 'wallet-api prepares again once the minute has passed', timeout: 120_000, intervals: [5_000] },
      )
      .not.toBe(429);
    await expect(custom).toContainText(`${refusedAt} sat/vB`, { timeout: 30_000 });
    await waitFor(
      `the payment to be prepared at ${refusedAt} sat/vB`,
      () => preparedPayments(accountId),
      (rows) => rows.at(-1)?.fee_rate === String(refusedAt) && rows.at(-1)?.live === true,
    );
  });
});

/** The rate on the Ultra option, or undefined while wallet-api sends no next-block rate (no Ultra option). */
async function ultraRate(review: Locator): Promise<number | undefined> {
  const button = review.getByRole('group', { name: 'Network fee' }).getByRole('button', { name: /^Ultra/ });
  if ((await button.count()) === 0) return undefined;
  const text = (await button.textContent()) ?? '';
  const rate = Number(/(\d+(?:\.\d+)?) sat\/vB/.exec(text)?.[1]);
  expect(Number.isFinite(rate) && rate > 0, `Ultra: ${text}`).toBe(true);
  return rate;
}
