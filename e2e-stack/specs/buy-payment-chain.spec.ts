/**
 * One complete buy, moved by the DFX API's own jobs (docs/test-architecture.md, Known gaps and the reality declaration
 * of the payment chain). Its counterpart is specs/sell-payment-chain.spec.ts; the two are separate files so that
 * Playwright's --shard puts them into different shards (fixtures/payment-chain.ts).
 *
 * It runs on the payment chain of the harness (compose.yml: api-payments on db-payments, front-api-payments), never on
 * the api service and its database `db`, which the other specs fill with SQL-inserted transaction states: the jobs of
 * api-payments see only db-payments, and no other spec writes there. The case makes its own customer, so it depends
 * neither on the sell nor on any other spec or order.
 *
 * Asset and payment method: CHF by bank transfer to BitcoinRegtest/BTC. The regtest chain is already part of the
 * harness (the payment chain's own node bitcoind-payments, compose.yml), the API runs every chain step of that coin on its own process lines while the all-chain lines
 * stay off (backend docs/staging.md), the coin is buyable in loc, and CHF by bank transfer is the plain method with no
 * card or exchange provider in between.
 *
 * The rule: SQL writes only the starting state, before the external payment is fed in (the customer and the Admin
 * account of the bank stand-in's routes: fixtures/payments.ts; the boot-cached rows, the bank's liquidity, the prices
 * and the chain liquidity: scripts/up.sh). From the feed-in on, nothing but the API's jobs changes the transaction: the
 * test only reads db-payments, reads the chain, mines regtest blocks (the chain's own progress) and looks at the
 * customer's screen. Every wait is on an observable state with a time limit (waitForState), never a fixed sleep.
 *
 * The bank is the loc stand-in of the bank's API inside api-payments (DFXswiss/backend#7162): the feed-in is the
 * customer's credit booked there, the act of the customer's bank.
 */
import { expect, gotoWithSession, required, test } from './fixtures';
import {
  BUY_AFTER_FEE_CHECK_MS,
  BUY_CASE_TIMEOUT_MS,
  captureExactQuote,
  chainStateOnTimeout,
  dumpBuyChainState,
  expectCompletedInHistory,
  expectFreshNetworkFee,
  expectNoNodeFeeEstimate,
  expectSameFiatFee,
  expectWithinQuoteRounding,
  feeNetwork,
  feeTotal,
  mineWaitingTransactions,
  PAYMENT_CHAIN_LIMITS,
} from './fixtures/payment-chain';
import {
  btcToSats,
  createPaymentsCustomer,
  feedIncomingBankCredit,
  PAYMENTS_COLLECTION_IBAN,
  paymentsAdminJwt,
  paymentsRow,
  receiptsAt,
  usePaymentsApi,
  waitForPaymentsRow,
  waitForState,
  watchAddress,
} from './fixtures/payments';

const BUY_AMOUNT_CHF = 100;

test.describe('Payment chain: one complete buy through the API jobs', () => {
  test('buy: CHF bank transfer -> BitcoinRegtest BTC payout, completed in the history', async ({ page }) => {
    test.setTimeout(BUY_CASE_TIMEOUT_MS);

    // Starting state (fixtures/payments.ts), all of it before the feed-in: a level-50 customer with a limit and its
    // own approved IBAN, and the Admin session of the bank stand-in's routes, on api-payments only; paymentsAdminJwt
    // returns once the stand-in admits it (staff KYC clearance), so the single booking below finds it cleared.
    const customer = await createPaymentsCustomer('buy');
    await paymentsAdminJwt();
    // The stored network fee the quote reads (scripts/up.sh, kept fresh by BlockchainFeeUpdate) is above 0 and valid
    // for the rest of the case, so the quote charges the network fee the jobs compute live.
    await expectFreshNetworkFee(BUY_AFTER_FEE_CHECK_MS);
    await watchAddress(customer.address);
    await usePaymentsApi(page);
    // The final quote: the answer of the page's exact-price request for this amount, never the preliminary one.
    const quotes = captureExactQuote(page, 'buy', BUY_AMOUNT_CHF);

    // The customer creates the buy in the browser and gets the payment instructions.
    await gotoWithSession(
      page,
      `/buy?asset-in=CHF&asset-out=BTC&blockchain=BitcoinRegtest&amount-in=${BUY_AMOUNT_CHF}&lang=en`,
      customer.jwt,
    );
    await expect(page.getByRole('heading', { name: 'Payment Information' })).toBeVisible({ timeout: 60_000 });
    const quote = await waitForState(
      async () => quotes.get(),
      (q) => q !== undefined,
      {
        what: `the exact-price PUT /v1/buy/paymentInfos answer for ${BUY_AMOUNT_CHF} CHF`,
        timeoutMs: 45_000,
        intervalMs: 250,
      },
    ).then((q) => required(q, 'buy quote'));
    expect(quote.amount).toBeCloseTo(BUY_AMOUNT_CHF, 2);
    expect(quote.currency?.name).toBe('CHF');
    expect(quote.asset?.name).toBe('BTC');
    expect(quote.asset?.blockchain).toBe('BitcoinRegtest');
    expect(quote.estimatedAmount).toBeGreaterThan(0);
    expect(feeNetwork(quote), 'the quote charges the network fee of the payout').toBeGreaterThan(0);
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
    // Every wait from here on prints the buy's rows and the chain when it times out (fixtures/payment-chain.ts), so a
    // failed run names the step the buy stopped at.
    const buyChainState = chainStateOnTimeout('buy chain state', () => dumpBuyChainState(buyRoute.id));

    // Import, assignment to the buy, checks, price and fee, liquidity and the payout order: the payout transaction.
    const paidOut = await waitForPaymentsRow<{ id: number; txId: string | null }>(
      `SELECT bc.id, bc."txId" AS "txId" FROM buy_crypto bc WHERE bc."buyId" = $1 ORDER BY bc.id DESC LIMIT 1`,
      [buyRoute.id],
      (row) => row.txId != null,
      {
        what: 'the payout transaction of the buy-crypto',
        timeoutMs: PAYMENT_CHAIN_LIMITS.buyPayoutMs,
        intervalMs: 3000,
        onTimeout: buyChainState,
      },
    );
    // The buy's fee steps (price and fee, payout) ran before this point, and no block was mined since the check before
    // the quote; the node's fee estimator changes only when a block is connected, and it still has no estimate.
    await expectNoNodeFeeEstimate('after the payout of the buy');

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
          blockchainFee: number;
          outputAssetName: string;
          outputAssetBlockchain: string;
          txId: string;
        }>(
          `SELECT bc."isComplete" AS "isComplete", bc.status, bc."amlCheck" AS "amlCheck",
                  bc."inputAmount" AS "inputAmount", bc."inputAsset" AS "inputAsset",
                  bc."outputAmount" AS "outputAmount", bc."totalFeeAmount" AS "totalFeeAmount",
                  bc."blockchainFee" AS "blockchainFee",
                  a.name AS "outputAssetName", a.blockchain AS "outputAssetBlockchain", bc."txId" AS "txId"
           FROM buy_crypto bc LEFT JOIN asset a ON a.id = bc."outputAssetId" WHERE bc.id = $1`,
          [paidOut.id],
        );
      },
      (row) => row?.isComplete === true,
      {
        what: 'the completed buy-crypto',
        timeoutMs: PAYMENT_CHAIN_LIMITS.buyCompleteMs,
        intervalMs: 3000,
        onTimeout: buyChainState,
      },
    ).then((row) => required(row, 'buy-crypto row'));
    // Still no estimate at the end: a fee that differs from the quote below is then no change of the node's rate.
    await expectNoNodeFeeEstimate('at the end of the buy');

    // The final stored state, checked against the final quote and its fees. The fees are CHF fees (FIAT_FEE: up to the
    // cent) on both sides, the network fee included, so they are equal to the cent. The output is stored to 8 decimals,
    // the quote's estimate shows 5 significant digits (ASSET): equal within that rounding.
    expect(final.status).toBe('Complete');
    expect(final.amlCheck).toBe('Pass');
    expect(final.inputAsset).toBe('CHF');
    expect(Number(final.inputAmount)).toBeCloseTo(quote.amount, 2);
    expectSameFiatFee(Number(final.blockchainFee), feeNetwork(quote), 'network fee of the buy (CHF)');
    expectSameFiatFee(Number(final.totalFeeAmount), feeTotal(quote), 'total fee of the buy (CHF)');
    expect(final.outputAssetName).toBe('BTC');
    expect(final.outputAssetBlockchain).toBe('BitcoinRegtest');
    expectWithinQuoteRounding(Number(final.outputAmount), quote.estimatedAmount, 'asset', 'BTC output of the buy');

    // The payout on the chain: the customer's address received exactly the output amount in the payout transaction.
    const receipts = await waitForState(
      () => receiptsAt(customer.address),
      (r) => r.some((x) => x.txid === final.txId && x.confirmations > 0),
      { what: 'the confirmed payout at the customer address', timeoutMs: 30_000, onTimeout: buyChainState },
    );
    expect(receipts).toHaveLength(1);
    expect(receipts[0].sats).toBe(btcToSats(Number(final.outputAmount)));

    // The customer sees the completed purchase.
    await expectCompletedInHistory(page, customer.jwt, 'Buy', String(BUY_AMOUNT_CHF));
  });
});
