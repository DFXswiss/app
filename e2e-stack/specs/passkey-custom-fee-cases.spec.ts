/**
 * The custom fee rate of the passkey wallet against the real wallet-api, the cases beyond passkey-custom-fee.spec.ts
 * (switch `walletCustomFee` of the app, on in test.json; wallet-api's feature `customFeeRate`): an empty field and 0
 * (every other form the field takes: passkey-custom-fee-entry.spec.ts), the lowest and the highest rate of wallet-api's
 * bounds, a rate above Fast sent at it (the check against the fast rate is the sell's, not the desk's), the way back to
 * Fast, Normal and Slow with the rate each shows as the rate of the prepared payment (wallet-api#138), a connection that
 * drops on the review (the offline view replaces it; the next prepare releases the earlier one), and wallet-api's limit of prepares per minute (429 PrepareRateLimited). With a PRF account
 * and with a password account (a passkey without PRF).
 *
 * The cases run on the DEV build of the app on http://localhost:3003 against wallet-api in DEV behind front-api-dev
 * (compose.yml, "The hosted relying parties"), the wallet-api of the harness with `customFeeRate` on. The cases read the
 * rates from the review (fixtures/passkey-send-flow.ts, reviewRates): wallet-api's fallback rates while the regtest node
 * has no estimates, the node's estimates once enough payments were mined.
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
  customMax,
  reviewRates,
  reviewFeeSats,
  reviewPayment,
} from './fixtures/passkey-send-flow';
import { expectDesk, walletPage } from './fixtures/passkey-wallet';
import { bitcoinRpc, receiverAddress } from './fixtures/regtest';
import { setWalletApiReachable, waitFor } from './fixtures/wallet-api';

test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

test.describe('Passkey wallet: further cases of the custom fee rate with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true, ENV);
  });

  test('the bounds are named before anything is typed; their lowest and highest rate are prepared, the highest above Fast is sent at it', async ({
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

    // The hint names wallet-api's bounds before anything is typed: 1 sat/vB, and five times Fast (at least 10).
    const rates = await reviewRates(review);
    const max = customMax(rates);
    expect(max, 'the highest custom rate lies above Fast').toBeGreaterThan(rates.fast);
    await expect(review.getByText(`1 to ${max} sat/vB`, { exact: true })).toBeVisible();
    await expect(field).toHaveAccessibleDescription(`1 to ${max} sat/vB`);

    // Empty: nothing to apply. (What else the field takes is passkey-custom-fee-entry.spec.ts.)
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

  test('password account: back from Custom to a preset prepares the preset, each preset at the rate it shows, also after the connection dropped', async ({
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

    let seen = 0;
    /** A new prepared payment at `rate`: the only live one, with the fee the review shows. */
    const expectPrepared = async (rate: number) => {
      const rows = await waitFor(
        `a new prepared payment at ${rate} sat/vB`,
        () => preparedPayments(accountId),
        (found) => found.length > seen && found.at(-1)?.fee_rate === String(rate),
      );
      seen = rows.length;
      await expect(confirm).toBeEnabled({ timeout: 30_000 });
      const now = await preparedPayments(accountId);
      expect(
        now.filter((row) => row.live),
        'only the newest prepare holds the coins',
      ).toHaveLength(1);
      expect(now.at(-1)!.fee).toBe(String(await reviewFeeSats(review)));
    };

    // Normal at first, with the rate on its button; a custom rate inside the bounds that no preset has.
    const rates = await reviewRates(review);
    const customRate = [7, 8, 9, 6, 5, 4].find((rate) => !Object.values(rates).includes(rate)) as number;
    await expect(group.getByRole('button', { name: /^Normal/ })).toHaveAttribute('aria-pressed', 'true');
    await expectPrepared(rates.normal);

    // The connection drops before Apply: the wallet shows its offline view (walletOfflineView), read-only, and the
    // review is gone; nothing is prepared at the typed rate.
    await custom.click();
    await field.fill(String(customRate));
    const offline = page.getByText('You are offline. Sending, receiving and changes need a connection.');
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
    await reviewPayment(page, accountId, destination, '0.0002');
    await expectPrepared(rates.normal);
    await custom.click();
    await field.fill(String(customRate));
    await apply.click();
    await expect(custom).toContainText(`${customRate} sat/vB`, { timeout: 30_000 });
    await expect(notice).toHaveCount(0);
    await expectPrepared(customRate);

    // Back to a preset: the field closes, Custom names no rate, and the payment is prepared at the preset.
    for (const [label, rate] of [
      ['Normal', rates.normal],
      ['Fast', rates.fast],
      ['Slow', rates.slow],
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
    expect(fee / entry.vsize).toBeGreaterThanOrEqual(rates.slow);
    expect(fee / entry.vsize).toBeLessThan(rates.slow + 1);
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
    // wallet-api allows 10 prepares per account and minute (PREPARE_REQUESTS_PER_WINDOW); the review used one. The
    // bounds hold at least 10 rates (1 to at least 10 sat/vB).
    const max = customMax(await reviewRates(review));
    let refusedAt: number | undefined;
    for (let rate = 1; rate <= max && refusedAt === undefined; rate += 1) {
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
