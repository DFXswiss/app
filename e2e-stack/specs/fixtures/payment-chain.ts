/**
 * What the two payment-chain cases share (specs/buy-payment-chain.spec.ts, specs/sell-payment-chain.spec.ts): the time
 * limits, the quote the page receives, and the steps both take on the page and the chain. The cases are two spec files
 * on purpose: Playwright's --shard deals whole spec files, and the two names lie far apart in the file order, so each
 * case lands in a shard of its own and the shard's time limit carries one case only (.github/workflows/full-stack-e2e.yml,
 * timeout of the shard job).
 */
import type { Page, Response } from '@playwright/test';
import { expect, gotoWithSession, required } from './index';
import type { QuoteForFeeDisclosure } from './quote-fees';
import {
  PAYMENTS_ADMIN_CLEARANCE_MS,
  paymentsMempoolTxids,
  paymentsMineBlocks,
  paymentsNodeFeeEstimate,
  waitForPaymentsRow,
} from './payments';

/**
 * The time limits of the chain's waits. The jobs that move a transaction run every 30 seconds (BankTx, the payout and
 * DEX jobs) or every minute (BuyCrypto, BuyFiat, the fiat-output jobs, pay-in forwarding); each wait below covers the
 * job runs of its step with room for a slow runner. The case limit of each spec is at least the sum of its waits.
 */
export const PAYMENT_CHAIN_LIMITS = {
  /** The page shows the payment details and the quote arrives (browser part before the feed-in). */
  pageMs: 2 * 60_000,
  /** Buy: from the bank credit to the payout transaction (import, assignment, AML, fee, liquidity, payout). */
  buyPayoutMs: 8 * 60_000,
  /** Buy: from the payout transaction to the completed buy (one block, the payout check, the completion). */
  buyCompleteMs: 3 * 60_000,
  /** Sell: from the pay-in to the fiat output (registration, AML, fee, forwarding, output). */
  sellOutputMs: 7 * 60_000,
  /** Sell: from the fiat output to the order the stand-in bank booked (bank account, ready, remittance, transmission). */
  sellBookedMs: 5 * 60_000,
  /** Sell: from the booked order to the completed sale (BankTx import of the debit, FiatOutputBankTxSearch). */
  sellCompleteMs: 3 * 60_000,
  /** The chain receipt, the customer's history and the starting state. */
  restMs: 2 * 60_000,
} as const;

/**
 * The buy's waits from the network-fee check on (the page, the chain, the rest): the longest the case runs after that
 * check, so the stored network fee must stay valid that long (expectFreshNetworkFee).
 */
export const BUY_AFTER_FEE_CHECK_MS =
  PAYMENT_CHAIN_LIMITS.pageMs +
  PAYMENT_CHAIN_LIMITS.buyPayoutMs +
  PAYMENT_CHAIN_LIMITS.buyCompleteMs +
  PAYMENT_CHAIN_LIMITS.restMs;

/** The sell's waits from the network-fee check on, as for the buy. */
export const SELL_AFTER_FEE_CHECK_MS =
  PAYMENT_CHAIN_LIMITS.pageMs +
  PAYMENT_CHAIN_LIMITS.sellOutputMs +
  PAYMENT_CHAIN_LIMITS.sellBookedMs +
  PAYMENT_CHAIN_LIMITS.sellCompleteMs +
  PAYMENT_CHAIN_LIMITS.restMs;

/**
 * How long expectFreshNetworkFee waits for BlockchainFeeUpdate to refresh the stored network fee. The job runs on the
 * 10-minute wall-clock grid (backend fee.service.ts). scripts/up.sh writes the row with updated = now() and then
 * restarts api-payments; a grid tick that falls into that boot is missed, so the row can be up to 10 minutes plus the
 * boot old before the next tick refreshes it. Past the first tick after the boot the row is never older than 10 minutes
 * plus the job's own run, inside the bound of both cases (at least 11 minutes, NETWORK_FEE_VALIDITY_MS minus the
 * longer SELL_AFTER_FEE_CHECK_MS). So the wait lasts at most about the restart's boot (the schema and the seed are
 * already in place then) plus the job's run: 3 minutes. A row still too old after that fails the wait with its age,
 * which names a boot that took longer or a job that did not run.
 */
export const NETWORK_FEE_REFRESH_MS = 3 * 60_000;

/**
 * The case limit of the buy: the sum of its waits, the wait for the Admin session's clearance in the starting state
 * (PAYMENTS_ADMIN_CLEARANCE_MS) and the wait for a fresh network fee (NETWORK_FEE_REFRESH_MS), both before the
 * network-fee check, included: 20.5 minutes.
 */
export const BUY_CASE_TIMEOUT_MS = PAYMENTS_ADMIN_CLEARANCE_MS + NETWORK_FEE_REFRESH_MS + BUY_AFTER_FEE_CHECK_MS;

/** The case limit of the sell, likewise: 24.5 minutes. */
export const SELL_CASE_TIMEOUT_MS = PAYMENTS_ADMIN_CLEARANCE_MS + NETWORK_FEE_REFRESH_MS + SELL_AFTER_FEE_CHECK_MS;

export interface PaymentQuote {
  id?: number;
  routeId?: number;
  amount: number;
  estimatedAmount: number;
  exchangeRate?: number;
  rate?: number;
  fees?: QuoteForFeeDisclosure['fees'];
  isValid?: boolean;
  error?: string;
  currency?: { name?: string };
  asset?: { id?: number; name?: string; blockchain?: string };
  // buy: the bank details of the instructions
  iban?: string;
  remittanceInfo?: string;
  // sell: the deposit details
  depositAddress?: string;
}

/**
 * The final quote of the page: the answer of its exact-price PUT /v1/<path>/paymentInfos for the case's amount (the URL
 * the page sees stays localhost:3000). The buy and sell screens first ask for a preliminary quote and then, with the
 * same inputs, for the exact price (`exactPrice: true`; src/screens/buy.screen.tsx and sell.screen.tsx); only that
 * second answer is the quote the customer confirms, so every amount and fee assertion uses it. The request is matched
 * by its own payload (exactPrice true and the expected amount), not by counting or ordering responses, as
 * specs/buy.spec.ts does; of several such answers the last valid one counts.
 */
export function captureExactQuote(
  page: Page,
  path: 'buy' | 'sell',
  amount: number,
): { get: () => PaymentQuote | undefined } {
  let last: PaymentQuote | undefined;
  page.on('response', async (response: Response) => {
    try {
      const request = response.request();
      if (request.method() !== 'PUT') return;
      if (new URL(response.url()).pathname !== `/v1/${path}/paymentInfos`) return;
      if (!response.ok()) return;
      const sent = request.postDataJSON() as { exactPrice?: boolean; amount?: number | string } | null;
      if (sent?.exactPrice !== true || Number(sent.amount) !== amount) return;
      const body = (await response.json()) as PaymentQuote;
      if (body.isValid !== false) last = body;
    } catch {
      /* a body that cannot be read is no quote */
    }
  });
  return { get: () => last };
}

export function feeTotal(quote: PaymentQuote): number {
  return Number(required(quote.fees?.total, 'fees.total of the quote'));
}

export function feeNetwork(quote: PaymentQuote): number {
  return Number(required(quote.fees?.network, 'fees.network of the quote'));
}

// ---------------------------------------------------------------------------
// The network fee: the same in the quote and in the jobs
// ---------------------------------------------------------------------------

/** How long the API counts a stored network fee as valid (backend fee.service.ts, FeeValidityMinutes). */
const NETWORK_FEE_VALIDITY_MS = 30 * 60_000;
/** BitcoinRegtest/BTC in the loc seed (backend migration/seed/asset.csv). */
const REGTEST_BTC_ASSET_ID = 424;

/**
 * The network fee of BitcoinRegtest/BTC in CHF while bitcoind-payments has no fee estimate: the API's base rate is then
 * its regtest fallback of 1 sat/vB (backend bitcoin-regtest-fee.service.ts, fallbackFeeRate), its send rate
 * max(round(1 x 1.5, 3), 1) = 1.5 sat/vB (bitcoin-based-fee.service.ts, getSendFeeRate; regtest multiplier 1.5), the
 * payout estimate 140 vB x 1.5 sat/vB = 210 sats (bitcoin-regtest.strategy.ts) and its price 0.0000021 BTC x 80000 CHF
 * per BTC (the constant price rules of scripts/up.sh) = 0.168 CHF. scripts/up.sh stores exactly this row.
 */
const NETWORK_FEE_WITHOUT_ESTIMATE_CHF = 0.168;

/**
 * The fee rate the API would send with for a node estimate of `feerate` BTC/kvB, computed as the API does
 * (node-client.ts estimateSmartFee: sat/vB rounded to 3 decimals; getSendFeeRate: x 1.5, rounded to 3 decimals, at
 * least 1 sat/vB).
 */
function apiSendRateSatPerVb(feerate: number | undefined): number {
  const base = feerate === undefined ? 1 : Math.round(feerate * 100_000 * 1000) / 1000;
  return Math.max(Math.round(base * 1.5 * 1000) / 1000, 1);
}

/**
 * The fee rate the API's jobs price the network fee with comes from bitcoind-payments (`estimatesmartfee 1`, through
 * the API's input node) and falls back to 1 sat/vB only while the node has no estimate. The node is the payment chain's
 * alone and fresh at every scripts/up.sh; it sees only the few payments of these cases, far fewer than Bitcoin Core
 * needs for any estimate, so the fallback holds and the network fee is NETWORK_FEE_WITHOUT_ESTIMATE_CHF. This checks
 * it at the point `when` names: before the quote, after the sell's deposit block (the buy-fiat fee step runs only
 * after that block, and the estimator changes only when a block is connected) and at the end of a case. A node that
 * gives an estimate fails here with the rate the API would then send with, instead of as a fee mismatch later.
 */
export async function expectNoNodeFeeEstimate(when: string): Promise<void> {
  const feerate = await paymentsNodeFeeEstimate();
  const message =
    feerate === undefined
      ? ''
      : `bitcoind-payments gives a fee estimate ${when}: ${feerate} BTC/kvB (estimatesmartfee 1), so the API would ` +
        `send with ${apiSendRateSatPerVb(feerate)} sat/vB instead of ${apiSendRateSatPerVb(undefined)} sat/vB and its ` +
        `jobs would no longer price the network fee at the ${NETWORK_FEE_WITHOUT_ESTIMATE_CHF} CHF of the quote; ` +
        `the node must be fresh (scripts/up.sh) and carry the payment specs' payments only`;
  expect(feerate, message).toBeUndefined();
}

/**
 * The starting state of the network fee, checked before the quote and the feed-in: the quote (PUT
 * /v1/{buy,sell}/paymentInfos) reads the stored network fee of BitcoinRegtest/BTC (blockchain_fee of asset 424) and
 * takes 0 when it is missing or older than 30 minutes, while the buy-crypto and buy-fiat jobs compute the same fee
 * live from the node's rate. scripts/up.sh writes the row and the API's job BlockchainFeeUpdate (env/api-payments.env)
 * recomputes it every 10 minutes with the jobs' calculation. The node has no estimate (expectNoNodeFeeEstimate), the
 * row holds the fee of the fallback rate (NETWORK_FEE_WITHOUT_ESTIMATE_CHF), and it stays valid for the rest of the
 * case (`remainingCaseMs`, the sum of the case's waits after this check: BUY_AFTER_FEE_CHECK_MS,
 * SELL_AFTER_FEE_CHECK_MS), so a quote at any later point of the case prices it. A row that is too old for that is
 * waited for, within NETWORK_FEE_REFRESH_MS, until the job's next run refreshes it.
 */
export async function expectFreshNetworkFee(remainingCaseMs: number): Promise<number> {
  await expectNoNodeFeeEstimate('before the quote');
  const maxAgeMs = NETWORK_FEE_VALIDITY_MS - remainingCaseMs;
  const row = await waitForPaymentsRow<{ amount: number; ageMs: number }>(
    `SELECT amount, EXTRACT(EPOCH FROM (now() - updated)) * 1000 AS "ageMs"
     FROM blockchain_fee WHERE "assetId" = $1`,
    [REGTEST_BTC_ASSET_ID],
    (r) => Number(r.ageMs) <= maxAgeMs,
    {
      what:
        `the stored network fee of BitcoinRegtest/BTC (blockchain_fee of asset 424 on db-payments) is at most ` +
        `${maxAgeMs} ms old, so it stays valid (30 minutes) for the whole case: refreshed by BlockchainFeeUpdate`,
      timeoutMs: NETWORK_FEE_REFRESH_MS,
      intervalMs: 5000,
    },
  );
  expect(
    Number(row.amount),
    `the stored network fee of BitcoinRegtest/BTC (CHF) is the one of the node's fallback rate ` +
      `(${apiSendRateSatPerVb(undefined)} sat/vB)`,
  ).toBeCloseTo(NETWORK_FEE_WITHOUT_ESTIMATE_CHF, 9);
  return Number(row.amount);
}

// ---------------------------------------------------------------------------
// The quote's own rounding (backend Util.roundReadable)
// ---------------------------------------------------------------------------

/** Room for the float representation of two decimals that are equal on paper. */
const FLOAT_EPSILON = 1e-12;

/**
 * Half a unit of the last digit the quote shows of `quoted`: an asset amount or asset fee (AmountType ASSET,
 * ASSET_FEE) is rounded to 5 significant digits (Util.roundByPrecision), a fiat amount to 2 decimals (FIAT).
 */
export function halfUnitOfQuote(quoted: number, type: 'asset' | 'fiat'): number {
  if (type === 'fiat') return 0.005;
  if (quoted === 0) return 0;
  const exponent = Math.floor(Math.log10(Math.abs(quoted)));
  return 0.5 * Math.pow(10, exponent - 4);
}

/** `actual` (a stored amount) equals the quote's `quoted` within the quote's own rounding, and no more. */
export function expectWithinQuoteRounding(actual: number, quoted: number, type: 'asset' | 'fiat', what: string): void {
  const room = halfUnitOfQuote(quoted, type) + FLOAT_EPSILON;
  const message = `${what}: ${actual} against the quote's ${quoted} (rounding ±${room})`;
  expect(Math.abs(actual - quoted), message).toBeLessThanOrEqual(room);
}

/**
 * A fiat fee of the quote and of the jobs (AmountType FIAT_FEE: up to the next cent from 0.01 on, Util.roundReadable):
 * both sides round the same amounts the same way, so they are equal to the cent.
 */
export function expectSameFiatFee(actual: number, quoted: number, what: string): void {
  expect(Math.round(actual * 100), `${what}: ${actual} against the quote's ${quoted}`).toBe(Math.round(quoted * 100));
}

/**
 * Mines one block on bitcoind-payments whenever a transaction waits in its mempool: the regtest chain's own progress,
 * no state change.
 */
export async function mineWaitingTransactions(): Promise<void> {
  if ((await paymentsMempoolTxids()).length > 0) await paymentsMineBlocks(1);
}

/** The customer's history (/tx) shows a completed transaction of `type` with `amount` (as the row shows it). */
export async function expectCompletedInHistory(
  page: Page,
  jwt: string,
  type: 'Buy' | 'Sell',
  amount: string,
): Promise<void> {
  await gotoWithSession(page, '/tx?lang=en', jwt);
  await expect(page.getByRole('heading', { name: 'Your Transactions', exact: true })).toBeVisible({ timeout: 30_000 });
  // The row title of transaction.screen.tsx (StyledCollapsible titleContent), see transactions.spec.ts.
  const row = page
    .locator('div.flex.flex-row.gap-2.items-center')
    .filter({ hasText: type })
    .filter({ hasText: amount });
  await expect(row.first()).toBeVisible();
  await expect(row.first().getByText('Completed', { exact: true }).first()).toBeVisible();
}
