/**
 * One complete sell, moved by the DFX API's own jobs (docs/test-architecture.md, Known gaps and the reality
 * declaration of the payment chain). Its counterpart is specs/buy-payment-chain.spec.ts; the two are separate files so
 * that Playwright's --shard puts them into different shards (fixtures/payment-chain.ts).
 *
 * It runs on the payment chain of the harness (compose.yml: api-payments on db-payments, front-api-payments), never on
 * the api service and its database `db`, which the other specs fill with SQL-inserted transaction states: the jobs of
 * api-payments see only db-payments, and no other spec writes there. The case makes its own customer, so it depends
 * neither on the buy nor on any other spec or order.
 *
 * Asset and payment method: BitcoinRegtest/BTC to CHF by bank payout. The regtest chain is already part of the harness
 * (the payment chain's own node bitcoind-payments, compose.yml), the API runs every chain step of that coin on its own
 * process lines while the all-chain lines stay off
 * (backend docs/staging.md), the coin is sellable in loc, and a CHF bank payout is the plain method with no card or
 * exchange provider in between.
 *
 * The rule: SQL writes only the starting state, before the external payment is fed in (the customer and the Admin
 * account of the bank stand-in's routes: fixtures/payments.ts; the boot-cached rows, the bank's liquidity, the prices
 * and the chain liquidity: scripts/up.sh). From the feed-in on, nothing but the API's jobs changes the transaction: the
 * test only reads db-payments, reads the bank stand-in, mines regtest blocks (the chain's own progress) and looks at
 * the customer's screen. Every wait is on an observable state with a time limit (waitForState), never a fixed sleep.
 *
 * The bank is the loc stand-in of the bank's API inside api-payments (DFXswiss/backend#7162): the payout is read
 * there. No call executes or changes the API's payment order: the stand-in executes an approved order itself.
 */
import { expect, gotoWithSession, required, test } from './fixtures';
import {
  captureExactQuote,
  chainStateOnTimeout,
  dumpSellChainState,
  expectCompletedInHistory,
  expectFreshNetworkFee,
  expectNoNodeFeeEstimate,
  expectWithinQuoteRounding,
  feeNetwork,
  feeTotal,
  mineWaitingTransactions,
  PAYMENT_CHAIN_LIMITS,
  SELL_AFTER_FEE_CHECK_MS,
  SELL_CASE_TIMEOUT_MS,
} from './fixtures/payment-chain';
import {
  btcToSats,
  createPaymentsBankAccount,
  createPaymentsCustomer,
  paymentsAdminJwt,
  paymentsMineBlocks,
  paymentsPayTo,
  paymentsRow,
  readBankPaymentOrder,
  usePaymentsApi,
  waitForPaymentsRow,
  waitForState,
  type BankPaymentOrder,
} from './fixtures/payments';

const SELL_AMOUNT_BTC = 0.002;

test.describe('Payment chain: one complete sell through the API jobs', () => {
  test('sell: BitcoinRegtest BTC deposit -> CHF bank payout, completed in the history', async ({ page }) => {
    test.setTimeout(SELL_CASE_TIMEOUT_MS);

    // Starting state, all of it before the feed-in: a level-50 customer with its own payout IBAN (its own call), and
    // the Admin session that reads the stand-in bank's payment orders, on api-payments only (returned once the stand-in
    // admits it: staff KYC clearance).
    const customer = await createPaymentsCustomer('sell');
    await createPaymentsBankAccount(customer.jwt, customer.iban);
    await paymentsAdminJwt();
    // The network fee of the BTC input: the quote reads the cached blockchain_fee row, the jobs compute it live; the
    // row must be fresh for the rest of the case, or the quote would fall back to another fee than the jobs charge.
    await expectFreshNetworkFee(SELL_AFTER_FEE_CHECK_MS);
    await usePaymentsApi(page);
    // The final quote: the answer of the page's exact-price request for this amount, never the preliminary one.
    const quotes = captureExactQuote(page, 'sell', SELL_AMOUNT_BTC);

    // The customer creates the sell in the browser and gets the deposit details.
    await gotoWithSession(
      page,
      `/sell?asset-in=BTC&blockchain=BitcoinRegtest&asset-out=CHF&amount-in=${SELL_AMOUNT_BTC}&lang=en`,
      customer.jwt,
    );
    await expect(page.getByRole('heading', { name: 'Payment Information', exact: true })).toBeVisible({
      timeout: 60_000,
    });
    const quote = await waitForState(
      async () => quotes.get(),
      (q) => q !== undefined,
      {
        what: `the exact-price PUT /v1/sell/paymentInfos answer for ${SELL_AMOUNT_BTC} BTC`,
        timeoutMs: 45_000,
        intervalMs: 250,
      },
    ).then((q) => required(q, 'sell quote'));
    expect(quote.amount).toBeCloseTo(SELL_AMOUNT_BTC, 8);
    expect(quote.asset?.name).toBe('BTC');
    expect(quote.asset?.blockchain).toBe('BitcoinRegtest');
    expect(quote.currency?.name).toBe('CHF');
    expect(quote.estimatedAmount).toBeGreaterThan(0);
    expect(feeNetwork(quote), 'the quote charges the network fee of the BTC input').toBeGreaterThan(0);
    const depositAddress = required(quote.depositAddress, 'deposit address of the sell');
    expect(depositAddress).toMatch(/^bcrt1/);
    await expect(page.getByText(depositAddress).first()).toBeVisible();
    // The page is opened with a session link only: no wallet type and no redirect, so the screen has no wallet that
    // pays (useTxHelper canSendTransaction: no active wallet and no way to close) and always offers the manual
    // transfer's button next to the payment information (src/screens/sell.screen.tsx); a click marks the order as
    // issued and shows the completion (sell-completion.tsx). The click waits until the button is enabled, which it is
    // once the quote is final.
    await page.getByRole('button', { name: /Click here once you have issued the transaction/i }).click();
    await expect(page.getByText(/Nice! You are all set!/i)).toBeVisible({ timeout: 15_000 });

    const sellRoute = required(
      await paymentsRow<{ id: number }>(
        `SELECT r.id FROM deposit_route r JOIN deposit d ON d.id = r."depositId"
         WHERE r."userId" = $1 AND r.type = 'Sell' AND d.address = $2 ORDER BY r.id DESC LIMIT 1`,
        [customer.userId, depositAddress],
      ),
      'sell route of the deposit address on db-payments',
    );

    // The external payment: the customer's BTC to the deposit address on the payment chain's regtest node, confirmed
    // by one block. From here on only the API's jobs move the transaction.
    const payInTxId = await paymentsPayTo(depositAddress, btcToSats(quote.amount));
    await paymentsMineBlocks(1);
    // Every wait from here on prints the sale's rows and the chain when it times out (fixtures/payment-chain.ts), so a
    // failed run names the step the sale stopped at.
    const sellChainState = chainStateOnTimeout('sell chain state', () => dumpSellChainState(sellRoute.id, payInTxId));
    // The fee step of the sale (BuyFiat refreshFee) runs only after the AML check, which needs this confirmed
    // deposit, and the node's fee estimator changes only when a block is connected: the node still has no estimate
    // now, so the jobs price the network fee at the fallback rate of the quote.
    await expectNoNodeFeeEstimate('after the deposit block, before the fee step of the sale');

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
      {
        what: 'the fiat output of the sale',
        timeoutMs: PAYMENT_CHAIN_LIMITS.sellOutputMs,
        intervalMs: 3000,
        onTimeout: sellChainState,
      },
    ).then((row) => required(row, 'buy-fiat row'));
    expect(sale.inTxId).toBe(payInTxId);
    const fiatOutputId = required(sale.fiatOutputId, 'fiat output id');

    // The outgoing payment order as the stand-in bank holds it: the API's fiat-output jobs transmit and approve it,
    // the stand-in executes an approved order itself (state BOOKED, the debit booked). The test only reads it.
    const order: BankPaymentOrder = await waitForState(
      () => readBankPaymentOrder(fiatOutputId),
      (o) => o?.state === 'BOOKED',
      {
        what: 'the booked bank payment order of the payout',
        timeoutMs: PAYMENT_CHAIN_LIMITS.sellBookedMs,
        intervalMs: 3000,
        onTimeout: sellChainState,
      },
    ).then((o) => required(o, 'bank payment order'));

    // The sale completes once the API's BankTx job imported the debit and FiatOutputBankTxSearch matched it.
    const final = await waitForPaymentsRow<{
      isComplete: boolean;
      amlCheck: string;
      inputAmount: number;
      inputAsset: string;
      outputAmount: number;
      totalFeeAmount: number;
      blockchainFee: number;
      outputAssetName: string;
      payoutComplete: boolean;
      payoutAmount: number;
      payoutCurrency: string;
    }>(
      `SELECT bf."isComplete" AS "isComplete", bf."amlCheck" AS "amlCheck", bf."inputAmount" AS "inputAmount",
              bf."inputAsset" AS "inputAsset", bf."outputAmount" AS "outputAmount",
              bf."totalFeeAmount" AS "totalFeeAmount", bf."blockchainFee" AS "blockchainFee",
              f.name AS "outputAssetName",
              fo."isComplete" AS "payoutComplete", fo.amount AS "payoutAmount", fo.currency AS "payoutCurrency"
       FROM buy_fiat bf LEFT JOIN fiat f ON f.id = bf."outputAssetId" JOIN fiat_output fo ON fo.id = bf."fiatOutputId"
       WHERE bf.id = $1`,
      [sale.id],
      (row) => row.isComplete === true,
      {
        what: 'the completed sale',
        timeoutMs: PAYMENT_CHAIN_LIMITS.sellCompleteMs,
        intervalMs: 3000,
        onTimeout: sellChainState,
      },
    );
    // Still no estimate at the end: a fee that differs from the quote below is then no change of the node's rate.
    await expectNoNodeFeeEstimate('at the end of the sale');

    // The bank payment order against the customer's account and the quote.
    expect(order.iban).toBe(customer.iban);
    expect(order.bic ?? '').not.toBe('');
    expect(order.currency).toBe('CHF');
    expect(order.amount).toBeCloseTo(Number(final.payoutAmount), 2);
    expect(order.amount).toBeCloseTo(Number(final.outputAmount), 2);

    // The final stored state, checked against the final quote and its fees. The fees of a sale are BTC fees (ASSET_FEE:
    // the quote shows 5 significant digits), the network fee included; the payout is CHF (FIAT: the quote shows
    // cents). Each stored value equals the quote within the quote's own rounding.
    expect(final.amlCheck).toBe('Pass');
    expect(final.inputAsset).toBe('BTC');
    expect(Number(final.inputAmount)).toBeCloseTo(quote.amount, 8);
    expectWithinQuoteRounding(Number(final.blockchainFee), feeNetwork(quote), 'asset', 'network fee of the sale (BTC)');
    expectWithinQuoteRounding(Number(final.totalFeeAmount), feeTotal(quote), 'asset', 'total fee of the sale (BTC)');
    expect(final.outputAssetName).toBe('CHF');
    expectWithinQuoteRounding(Number(final.outputAmount), quote.estimatedAmount, 'fiat', 'CHF output of the sale');
    expect(final.payoutComplete).toBe(true);
    expect(final.payoutCurrency).toBe('CHF');
    expect(Number(final.payoutAmount)).toBeCloseTo(Number(final.outputAmount), 2);

    // The customer sees the completed sale.
    await expectCompletedInHistory(page, customer.jwt, 'Sell', String(SELL_AMOUNT_BTC));
  });
});
