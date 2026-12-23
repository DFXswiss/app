/**
 * One complete buy and one complete sell, moved by the DFX API's own jobs (docs/test-architecture.md, Known gaps and
 * the reality declaration of the payment chain).
 *
 * Both run on the payment chain of the harness (compose.yml: api-payments on db-payments, front-api-payments), never
 * on the api service and its database `db`, which the other specs fill with SQL-inserted transaction states: the jobs
 * of api-payments see only db-payments, and no other spec writes there. Each case makes its own customer, so the two
 * cases depend neither on each other nor on any other spec or order.
 *
 * Asset and payment method: BitcoinRegtest/BTC against CHF by bank transfer, in both directions. It is the simplest
 * pair this stack can carry through every step: the regtest chain is already part of the harness (bitcoind), the API
 * runs every chain step of that coin on its own process lines while the all-chain lines stay off (backend
 * docs/staging.md), the coin is buyable and sellable in loc, and CHF by bank transfer is the plain method of both
 * directions with no card or exchange provider in between.
 *
 * The rule of both cases: SQL writes only the starting state, before the external payment is fed in (customer, KYC
 * level, limit, personal data: fixtures/payments.ts, createPaymentsCustomer; the boot-cached rows and the chain
 * liquidity, bank and prices: scripts/up.sh). From the feed-in on, nothing but the API's jobs changes the transaction:
 * the test only reads db-payments, reads the chain or the bank stand-in, mines regtest blocks (the chain's own
 * progress) and looks at the customer's screen. Every wait is on an observable state with a time limit (waitForState),
 * never a fixed sleep.
 *
 * The bank is the loc stand-in of the bank's API inside api-payments (DFXswiss/backend#7162): the buy's feed-in is
 * the customer's credit booked there (the act of the customer's bank), and the sell's payout is read there. No call
 * executes or changes the API's payment order: the stand-in executes an approved order itself.
 */
import type { Page, Response } from '@playwright/test';
import { expect, gotoWithSession, required, test } from './fixtures';
import {
  btcToSats,
  createPaymentsBankAccount,
  createPaymentsCustomer,
  feedIncomingBankCredit,
  PAYMENTS_COLLECTION_IBAN,
  paymentsRow,
  readBankPaymentOrder,
  receiptsAt,
  usePaymentsApi,
  waitForPaymentsRow,
  waitForState,
  watchAddress,
  type BankPaymentOrder,
} from './fixtures/payments';
import type { QuoteForFeeDisclosure } from './fixtures/quote-fees';
import { mempoolTxids, mineBlocks, payTo } from './fixtures/regtest';

/** The time one step of the processing chain may take: several job runs (most run every minute) plus a block. */
const CHAIN_STEP_TIMEOUT_MS = 6 * 60_000;
/** The whole case: the steps of the chain one after the other, plus the browser parts. */
const CASE_TIMEOUT_MS = 30 * 60_000;

const BUY_AMOUNT_CHF = 100;
const SELL_AMOUNT_BTC = 0.002;

interface PaymentQuote {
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

/** The last successful answer of the page's PUT /v1/<path>/paymentInfos (the URL the page sees stays localhost:3000). */
function capturePaymentInfos(page: Page, path: 'buy' | 'sell'): { get: () => PaymentQuote | undefined } {
  let last: PaymentQuote | undefined;
  page.on('response', async (response: Response) => {
    try {
      if (response.request().method() !== 'PUT') return;
      if (new URL(response.url()).pathname !== `/v1/${path}/paymentInfos`) return;
      if (!response.ok()) return;
      const body = (await response.json()) as PaymentQuote;
      if (body.isValid !== false) last = body;
    } catch {
      /* a body that cannot be read is no quote */
    }
  });
  return { get: () => last };
}

function feeTotal(quote: PaymentQuote): number {
  return Number(required(quote.fees?.total, 'fees.total of the quote'));
}

/** Mines one block whenever a transaction waits in the mempool: the regtest chain's own progress, no state change. */
async function mineWaitingTransactions(): Promise<void> {
  if ((await mempoolTxids()).length > 0) await mineBlocks(1);
}

/** The customer's history (/tx) shows a completed transaction of `type` with `amount` (as the row shows it). */
async function expectCompletedInHistory(page: Page, jwt: string, type: 'Buy' | 'Sell', amount: string): Promise<void> {
  await gotoWithSession(page, '/tx?lang=en', jwt);
  await expect(page.getByRole('heading', { name: 'Your Transactions', exact: true })).toBeVisible({ timeout: 30_000 });
  // The row title of transaction.screen.tsx (StyledCollapsible titleContent), see transactions.spec.ts.
  const row = page.locator('div.flex.flex-row.gap-2.items-center').filter({ hasText: type }).filter({ hasText: amount });
  await expect(row.first()).toBeVisible();
  await expect(row.first().getByText('Completed', { exact: true }).first()).toBeVisible();
}

test.describe('Payment chain: one complete buy and one complete sell through the API jobs', () => {
  test('buy: CHF bank transfer -> BitcoinRegtest BTC payout, completed in the history', async ({ page }) => {
    test.setTimeout(CASE_TIMEOUT_MS);

    // Starting state (fixtures/payments.ts): a level-50 customer with a limit and its own approved IBAN, on
    // api-payments only.
    const customer = await createPaymentsCustomer('buy');
    await watchAddress(customer.address);
    await usePaymentsApi(page);
    const quotes = capturePaymentInfos(page, 'buy');

    // The customer creates the buy in the browser and gets the payment instructions.
    await gotoWithSession(
      page,
      `/buy?asset-in=CHF&asset-out=BTC&blockchain=BitcoinRegtest&amount-in=${BUY_AMOUNT_CHF}&lang=en`,
      customer.jwt,
    );
    await expect(page.getByRole('heading', { name: 'Payment Information' })).toBeVisible({ timeout: 60_000 });
    const quote = await waitForState(async () => quotes.get(), (q) => q !== undefined, {
      what: 'a valid PUT /v1/buy/paymentInfos answer',
      timeoutMs: 30_000,
      intervalMs: 250,
    }).then((q) => required(q, 'buy quote'));
    expect(quote.amount).toBeCloseTo(BUY_AMOUNT_CHF, 2);
    expect(quote.currency?.name).toBe('CHF');
    expect(quote.asset?.name).toBe('BTC');
    expect(quote.asset?.blockchain).toBe('BitcoinRegtest');
    expect(quote.estimatedAmount).toBeGreaterThan(0);
    const remittanceInfo = required(quote.remittanceInfo, 'remittance info of the instructions');
    const collectionIban = required(quote.iban, 'IBAN of the instructions');
    expect(collectionIban).toBe(PAYMENTS_COLLECTION_IBAN);
    await expect(page.getByText(remittanceInfo).first()).toBeVisible();
    await page.getByRole('button', { name: /Click here once you have issued the transfer/i }).click();
    await expect(page.getByText(/Nice! You are all set!/i)).toBeVisible({ timeout: 15_000 });

    const buyRoute = required(
      await paymentsRow<{ id: number; bankUsage: string }>(
        `SELECT id, "bankUsage" AS "bankUsage" FROM buy WHERE "userId" = $1 ORDER BY id DESC LIMIT 1`,
        [customer.userId],
      ),
      'buy route of the customer on db-payments',
    );
    expect(buyRoute.bankUsage).toBe(remittanceInfo);

    // The external payment: the customer's credit, booked at the stand-in bank on the collection account. From here on
    // only the API's jobs move the transaction (the BankTx job imports the booking).
    const bookingNr = await feedIncomingBankCredit({
      remittanceInfo,
      amount: quote.amount,
      currency: 'CHF',
      accountIban: collectionIban,
      senderIban: customer.iban,
      senderName: customer.name,
    });
    expect(bookingNr).not.toBe('');

    // Assignment to the buy, checks, price and fee, liquidity and the payout order: the payout transaction appears.
    const paidOut = await waitForPaymentsRow<{ id: number; txId: string | null }>(
      `SELECT bc.id, bc."txId" AS "txId" FROM buy_crypto bc WHERE bc."buyId" = $1 ORDER BY bc.id DESC LIMIT 1`,
      [buyRoute.id],
      (row) => row.txId != null,
      { what: 'the payout transaction of the buy-crypto', timeoutMs: CHAIN_STEP_TIMEOUT_MS * 3, intervalMs: 3000 },
    );

    // The regtest chain confirms the payout (blocks are the chain's own progress); the API completes the buy.
    const final = await waitForState(
      async () => {
        await mineWaitingTransactions();
        return paymentsRow<{
          isComplete: boolean;
          status: string;
          amlCheck: string;
          inputAmount: number;
          inputAsset: string;
          outputAmount: number;
          totalFeeAmount: number;
          outputAssetName: string;
          outputAssetBlockchain: string;
          txId: string;
        }>(
          `SELECT bc."isComplete" AS "isComplete", bc.status, bc."amlCheck" AS "amlCheck",
                  bc."inputAmount" AS "inputAmount", bc."inputAsset" AS "inputAsset",
                  bc."outputAmount" AS "outputAmount", bc."totalFeeAmount" AS "totalFeeAmount",
                  a.name AS "outputAssetName", a.blockchain AS "outputAssetBlockchain", bc."txId" AS "txId"
           FROM buy_crypto bc LEFT JOIN asset a ON a.id = bc."outputAssetId" WHERE bc.id = $1`,
          [paidOut.id],
        );
      },
      (row) => row?.isComplete === true,
      { what: 'the completed buy-crypto', timeoutMs: CHAIN_STEP_TIMEOUT_MS, intervalMs: 3000 },
    ).then((row) => required(row, 'buy-crypto row'));

    // The final stored state, checked against the quote and its fees.
    expect(final.status).toBe('Complete');
    expect(final.amlCheck).toBe('Pass');
    expect(final.inputAsset).toBe('CHF');
    expect(Number(final.inputAmount)).toBeCloseTo(quote.amount, 2);
    expect(Number(final.totalFeeAmount)).toBeCloseTo(feeTotal(quote), 2);
    expect(final.outputAssetName).toBe('BTC');
    expect(final.outputAssetBlockchain).toBe('BitcoinRegtest');
    expect(btcToSats(Number(final.outputAmount))).toBe(btcToSats(quote.estimatedAmount));

    // The payout on the chain: the customer's address received exactly the output amount in the payout transaction.
    const receipts = await waitForState(
      () => receiptsAt(customer.address),
      (r) => r.some((x) => x.txid === final.txId && x.confirmations > 0),
      { what: 'the confirmed payout at the customer address', timeoutMs: 60_000 },
    );
    expect(receipts).toHaveLength(1);
    expect(receipts[0].sats).toBe(btcToSats(Number(final.outputAmount)));

    // The customer sees the completed purchase.
    await expectCompletedInHistory(page, customer.jwt, 'Buy', String(BUY_AMOUNT_CHF));
  });

  test('sell: BitcoinRegtest BTC deposit -> CHF bank payout, completed in the history', async ({ page }) => {
    test.setTimeout(CASE_TIMEOUT_MS);

    // Starting state: a level-50 customer with its own payout IBAN (its own call), on api-payments only.
    const customer = await createPaymentsCustomer('sell');
    await createPaymentsBankAccount(customer.jwt, customer.iban);
    await usePaymentsApi(page);
    const quotes = capturePaymentInfos(page, 'sell');

    // The customer creates the sell in the browser and gets the deposit details.
    await gotoWithSession(
      page,
      `/sell?asset-in=BTC&blockchain=BitcoinRegtest&asset-out=CHF&amount-in=${SELL_AMOUNT_BTC}&lang=en`,
      customer.jwt,
    );
    const completeButton = page.getByRole('button', { name: /Click here once you have issued the transaction/i });
    await expect(
      page.getByRole('heading', { name: 'Payment Information', exact: true }).or(completeButton).first(),
    ).toBeVisible({ timeout: 60_000 });
    const quote = await waitForState(async () => quotes.get(), (q) => q !== undefined, {
      what: 'a valid PUT /v1/sell/paymentInfos answer',
      timeoutMs: 30_000,
      intervalMs: 250,
    }).then((q) => required(q, 'sell quote'));
    expect(quote.amount).toBeCloseTo(SELL_AMOUNT_BTC, 8);
    expect(quote.asset?.name).toBe('BTC');
    expect(quote.asset?.blockchain).toBe('BitcoinRegtest');
    expect(quote.currency?.name).toBe('CHF');
    expect(quote.estimatedAmount).toBeGreaterThan(0);
    const depositAddress = required(quote.depositAddress, 'deposit address of the sell');
    expect(depositAddress).toMatch(/^bcrt1/);
    await expect(page.getByText(depositAddress).first()).toBeVisible();
    if (await completeButton.isVisible()) {
      await completeButton.click();
      await expect(page.getByText(/Nice! You are all set!/i)).toBeVisible({ timeout: 15_000 });
    }

    const sellRoute = required(
      await paymentsRow<{ id: number }>(
        `SELECT r.id FROM deposit_route r JOIN deposit d ON d.id = r."depositId"
         WHERE r."userId" = $1 AND r.type = 'Sell' AND d.address = $2 ORDER BY r.id DESC LIMIT 1`,
        [customer.userId, depositAddress],
      ),
      'sell route of the deposit address on db-payments',
    );

    // The external payment: the customer's BTC to the deposit address on the regtest chain, confirmed by one block.
    // From here on only the API's jobs move the transaction.
    const payInTxId = await payTo(depositAddress, btcToSats(quote.amount));
    await mineBlocks(1);

    // Pay-in registration, AML check, price and fee, forwarding and the fiat output of the sale.
    const sale = await waitForState(
      async () => {
        await mineWaitingTransactions();
        return paymentsRow<{ id: number; fiatOutputId: number | null; inTxId: string }>(
          `SELECT bf.id, bf."fiatOutputId" AS "fiatOutputId", ci."inTxId" AS "inTxId"
           FROM buy_fiat bf JOIN crypto_input ci ON ci.id = bf."cryptoInputId"
           WHERE bf."sellId" = $1 ORDER BY bf.id DESC LIMIT 1`,
          [sellRoute.id],
        );
      },
      (row) => row?.fiatOutputId != null,
      { what: 'the fiat output of the sale', timeoutMs: CHAIN_STEP_TIMEOUT_MS * 3, intervalMs: 3000 },
    ).then((row) => required(row, 'buy-fiat row'));
    expect(sale.inTxId).toBe(payInTxId);
    const fiatOutputId = required(sale.fiatOutputId, 'fiat output id');

    // The outgoing payment order as the stand-in bank holds it: the API's fiat-output jobs transmit and approve it,
    // the stand-in executes an approved order itself (state BOOKED, the debit booked). The test only reads it.
    const order: BankPaymentOrder = await waitForState(
      () => readBankPaymentOrder(fiatOutputId),
      (o) => o?.state === 'BOOKED',
      { what: 'the booked bank payment order of the payout', timeoutMs: CHAIN_STEP_TIMEOUT_MS * 2, intervalMs: 3000 },
    ).then((o) => required(o, 'bank payment order'));

    // The sale completes once the API's BankTx job imported the debit and FiatOutputBankTxSearch matched it.
    const final = await waitForPaymentsRow<{
      isComplete: boolean;
      amlCheck: string;
      inputAmount: number;
      inputAsset: string;
      outputAmount: number;
      totalFeeAmount: number;
      outputAssetName: string;
      payoutComplete: boolean;
      payoutAmount: number;
      payoutCurrency: string;
    }>(
      `SELECT bf."isComplete" AS "isComplete", bf."amlCheck" AS "amlCheck", bf."inputAmount" AS "inputAmount",
              bf."inputAsset" AS "inputAsset", bf."outputAmount" AS "outputAmount",
              bf."totalFeeAmount" AS "totalFeeAmount", f.name AS "outputAssetName",
              fo."isComplete" AS "payoutComplete", fo.amount AS "payoutAmount", fo.currency AS "payoutCurrency"
       FROM buy_fiat bf LEFT JOIN fiat f ON f.id = bf."outputAssetId" JOIN fiat_output fo ON fo.id = bf."fiatOutputId"
       WHERE bf.id = $1`,
      [sale.id],
      (row) => row.isComplete === true,
      { what: 'the completed sale', timeoutMs: CHAIN_STEP_TIMEOUT_MS * 2, intervalMs: 3000 },
    );

    // The bank payment order against the customer's account and the quote.
    expect(order.iban).toBe(customer.iban);
    expect(order.bic ?? '').not.toBe('');
    expect(order.currency).toBe('CHF');
    expect(order.amount).toBeCloseTo(Number(final.payoutAmount), 2);
    expect(order.amount).toBeCloseTo(Number(final.outputAmount), 2);

    // The final stored state, checked against the quote and its fees.
    expect(final.amlCheck).toBe('Pass');
    expect(final.inputAsset).toBe('BTC');
    expect(Number(final.inputAmount)).toBeCloseTo(quote.amount, 8);
    expect(Number(final.totalFeeAmount)).toBeCloseTo(feeTotal(quote), 8);
    expect(final.outputAssetName).toBe('CHF');
    expect(Number(final.outputAmount)).toBeCloseTo(quote.estimatedAmount, 2);
    expect(final.payoutComplete).toBe(true);
    expect(final.payoutCurrency).toBe('CHF');
    expect(Number(final.payoutAmount)).toBeCloseTo(Number(final.outputAmount), 2);

    // The customer sees the completed sale.
    await expectCompletedInHistory(page, customer.jwt, 'Sell', String(SELL_AMOUNT_BTC));
  });
});
