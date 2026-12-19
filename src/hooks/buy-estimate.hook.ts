import { Asset, Fees, Fiat, FiatPaymentMethod, PriceStep, TransactionError, useApi } from '@dfx.swiss/react';
import { useCallback, useMemo } from 'react';

// The quote errors after which the buy page still shows a price: the customer can lift each of them
// (verification, data, a limit, a recommendation, an email), so the price tells them what to expect.
// A refusal that verification does not lift (nationality, IBAN currency, payment method, trading not
// allowed) shows no price.
export const ESTIMATE_QUOTE_ERRORS: readonly TransactionError[] = [
  TransactionError.KYC_REQUIRED,
  TransactionError.KYC_DATA_REQUIRED,
  TransactionError.KYC_REQUIRED_INSTANT,
  TransactionError.LIMIT_EXCEEDED,
  TransactionError.BANK_TRANSACTION_MISSING,
  TransactionError.BANK_TRANSACTION_OR_VIDEO_MISSING,
  TransactionError.VIDEO_IDENT_REQUIRED,
  TransactionError.RECOMMENDATION_REQUIRED,
  TransactionError.EMAIL_REQUIRED,
];

export function isEstimateQuoteError(error?: TransactionError): boolean {
  return error !== undefined && ESTIMATE_QUOTE_ERRORS.includes(error);
}

// The price of a buy as an estimate for display: the answer of the public quote (PUT /v1/buy/quote), which
// prices with the standard fee of the pair and amount (no account, no wallet, no special code), together
// with the currency and asset it was asked for. It carries no payment details and confirms nothing.
export interface BuyEstimate {
  amount: number;
  estimatedAmount: number;
  rate: number;
  exchangeRate: number;
  fees: Fees;
  priceSteps: PriceStep[];
  currency: Fiat;
  asset: Asset;
}

export interface BuyEstimateRequest {
  currency: Fiat;
  asset: Asset;
  amount?: number;
  targetAmount?: number;
  paymentMethod?: FiatPaymentMethod;
}

type BuyQuoteAnswer = Omit<BuyEstimate, 'currency' | 'asset'>;

export function useBuyEstimate() {
  const { call } = useApi();

  const receiveEstimate = useCallback(
    async ({ currency, asset, amount, targetAmount, paymentMethod }: BuyEstimateRequest): Promise<BuyEstimate> => {
      const quote = await call<BuyQuoteAnswer>({
        url: 'buy/quote',
        method: 'PUT',
        // No token: the estimate never depends on the signed-in account.
        token: false,
        data: {
          currency: { id: currency.id },
          asset: { id: asset.id },
          ...(amount !== undefined ? { amount } : { targetAmount }),
          paymentMethod,
        },
      });

      return {
        amount: quote.amount,
        estimatedAmount: quote.estimatedAmount,
        rate: quote.rate,
        exchangeRate: quote.exchangeRate,
        fees: quote.fees,
        priceSteps: quote.priceSteps,
        currency,
        asset,
      };
    },
    [call],
  );

  return useMemo(() => ({ receiveEstimate }), [receiveEstimate]);
}
