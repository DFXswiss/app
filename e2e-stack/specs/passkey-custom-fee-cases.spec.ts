/**
 * The custom fee rate of the passkey wallet against the real wallet-api, the cases beyond passkey-custom-fee.spec.ts
 * (switch `walletCustomFee` of the app, on in test.json; wallet-api's feature `customFeeRate`): what the field takes
 * (whole sat/vB only; empty, letters, 0 and fractions are no rate), the lowest and the highest rate of wallet-api's
 * bounds, a rate above Fast sent at it (the check against the fast rate is the sell's, not the desk's), the way back to
 * Fast, Normal and Slow with the rate each shows as the rate of the prepared payment (wallet-api#138), an Apply while
 * the browser is offline, and wallet-api's limit of prepares per minute (429 PrepareRateLimited). With a PRF account
 * and with a password account (a passkey without PRF).
 *
 * The cases run on the DEV build of the app on http://localhost:3003 against wallet-api in DEV behind front-api-dev
 * (compose.yml, "The hosted relying parties"), the wallet-api of the harness with `customFeeRate` on. Regtest has no fee
 * estimates, so wallet-api's rates and bounds come from its fallback rates (fast 3, normal 2, slow 1 sat/vB).
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * What the tests plant: a payment from the funding wallet of the regtest chain to the wallet's receive address, and the
 * block that confirms it. Outcomes are checked on the screen first, then where they land: wallet-api's prepared payments
 * (`bitcoin_prepared_payment`), its outbox (`btc_outgoing_transaction`) and the mempool.
 *
 * Not covered here (docs/test-architecture.md): the bounds from real fee estimates, and the sell, which always pays
 * Normal (walletTradePages; its payment needs a DFX sell route with KYC, see passkey-wallet.spec.ts).
 */

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import {
  broadcastPayments,
  confirmAndSend,
  ENV,
  fiatOf,
  fundedWallet,
  preparedPayments,
  REGTEST_RATES,
  reviewFeeSats,
  reviewPayment,
} from './fixtures/passkey-send-flow';
import { bitcoinRpc, receiverAddress } from './fixtures/regtest';
import { setWalletApiReachable, waitFor } from './fixtures/wallet-api';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

test.describe('Passkey wallet: further cases of the custom fee rate with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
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

    // A fraction is no rate: the field keeps it as typed, Apply is refused in wallet-api's words, and nothing is
    // prepared at the number its digits make (1.5 must never become 15, the highest rate of the bounds here).
    for (const [text, digits] of [
      ['1.5', '15'],
      ['2.5', '25'],
      ['2,5', '25'],
    ] as const) {
      const asked = prepares();
      await field.fill(text);
      await expect(field, `the field after typing ${text}`).toHaveValue(text);
      await apply.click();
      await expect(notice).toContainText(
        'This fee rate is not possible right now. Please enter a fee rate within the limits shown.',
        { timeout: 30_000 },
      );
      await expect(review.getByRole('button', { name: /Custom/ })).not.toContainText(`${digits} sat/vB`);
      expect(prepares(), `no prepare for ${text}`).toBe(asked);
    }
    expect((await preparedPayments(accountId)).map((row) => row.fee_rate)).not.toContain('15');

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

    // Apply while the browser is offline: nothing is prepared, the choice and the field stay.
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
    // Online again: Try again prepares the rate in the field.
    await page.getByRole('button', { name: 'Try again' }).click();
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
