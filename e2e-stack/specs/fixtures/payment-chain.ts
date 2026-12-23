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
import { mempoolTxids, mineBlocks } from './regtest';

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

/** The case limit of the buy: the sum of its waits. */
export const BUY_CASE_TIMEOUT_MS =
  PAYMENT_CHAIN_LIMITS.pageMs +
  PAYMENT_CHAIN_LIMITS.buyPayoutMs +
  PAYMENT_CHAIN_LIMITS.buyCompleteMs +
  PAYMENT_CHAIN_LIMITS.restMs;

/** The case limit of the sell: the sum of its waits. */
export const SELL_CASE_TIMEOUT_MS =
  PAYMENT_CHAIN_LIMITS.pageMs +
  PAYMENT_CHAIN_LIMITS.sellOutputMs +
  PAYMENT_CHAIN_LIMITS.sellBookedMs +
  PAYMENT_CHAIN_LIMITS.sellCompleteMs +
  PAYMENT_CHAIN_LIMITS.restMs;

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

/** Mines one block whenever a transaction waits in the mempool: the regtest chain's own progress, no state change. */
export async function mineWaitingTransactions(): Promise<void> {
  if ((await mempoolTxids()).length > 0) await mineBlocks(1);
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
  const row = page.locator('div.flex.flex-row.gap-2.items-center').filter({ hasText: type }).filter({ hasText: amount });
  await expect(row.first()).toBeVisible();
  await expect(row.first().getByText('Completed', { exact: true }).first()).toBeVisible();
}
