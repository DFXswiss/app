import { useApi } from '@dfx.swiss/react';
import { useMemo } from 'react';

// The DFX API order routes of the customer fiat balances (EUR and CHF). The balances themselves are shown only in the
// passkey wallet, from wallet-api; these routes place the orders behind them. @dfx.swiss/react has no hook family for
// /v1/fiatBalance yet, so the calls go through useApi().call here until the SDK adds one (see the pull request).

export type FiatBalanceCurrency = 'EUR' | 'CHF';

export const FIAT_BALANCE_CURRENCIES: FiatBalanceCurrency[] = ['EUR', 'CHF'];

export interface FiatBalanceDeposit {
  currency: FiatBalanceCurrency;
  iban: string;
  bic: string;
  name: string;
  street?: string;
  number?: string;
  zip?: string;
  city?: string;
  country?: string;
  reference?: string;
  personalIban?: boolean;
  minAmount?: number;
}

export type FiatBalanceOrderType = 'Buy' | 'Sell' | 'Payout';

export type FiatBalanceOrderStatus = 'Reserved' | 'Processing' | 'Completed' | 'Failed' | 'Returned';

export interface FiatBalanceOrder {
  id: number;
  type: FiatBalanceOrderType;
  status: FiatBalanceOrderStatus;
  currency: FiatBalanceCurrency;
  amount: number;
  assetId?: number;
  outputAmount?: number;
  bankAccountId?: number;
  transactionUid?: string;
  created: string;
  updated: string;
}

export interface FiatBalanceSellAsset {
  id: number;
  name: string;
  blockchain: string;
}

/** The target currency of a sale as the API answers it (`FiatDto`), an object and not the currency code. */
export interface FiatBalanceSellCurrency {
  id: number;
  name: string;
}

/** `PUT fiatBalance/sell` answers the sell payment info of the DFX API (`SellPaymentInfoDto`), the fields read here. */
export interface FiatBalanceSell {
  id: number;
  depositAddress?: string;
  blockchain: string;
  asset: FiatBalanceSellAsset;
  amount: number;
  currency: FiatBalanceSellCurrency;
  /** Named only where the API pays out to a bank account; such a sale is never paid from a balance (`compareSale`). */
  beneficiary?: { iban?: string };
  estimatedAmount: number;
  exchangeRate?: number;
  minVolume?: number;
  maxVolume?: number;
  isValid: boolean;
  /** The quote error of a refused sale (`QuoteError` of the DFX API, for example `AmountTooLow`). */
  error?: string;
}

export interface FiatBalanceBuyRequest {
  currency: FiatBalanceCurrency;
  amount: number;
  assetId: number;
}

export interface FiatBalanceSellRequest {
  assetId: number;
  currency: FiatBalanceCurrency;
  amount: number;
}

export interface FiatBalancePayoutRequest {
  currency: FiatBalanceCurrency;
  amount: number;
  bankAccountId: number;
}

// `POST fiatBalance/buy` and `POST fiatBalance/payout` require this header: 16 to 64 characters of letters, digits, `-`
// and `_`. The API places one order per key and account: the same key with the same body answers the order the first
// request placed (201), the same key with another body is refused (422 `IDEMPOTENCY_KEY_REUSED`), a missing or
// malformed key too (400 `IDEMPOTENCY_KEY_INVALID`), and a refused request stores nothing. `PUT fiatBalance/sell`
// places no order and takes no key.
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';

// A new key for a new order: 32 hexadecimal characters from the browser's random source.
export function newIdempotencyKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export interface FiatBalanceApi {
  getDeposit: (currency: FiatBalanceCurrency) => Promise<FiatBalanceDeposit>;
  /** `idempotencyKey`: new for every new order, the same for every retry of it with the same request. */
  buy: (request: FiatBalanceBuyRequest, idempotencyKey: string) => Promise<FiatBalanceOrder>;
  sell: (request: FiatBalanceSellRequest) => Promise<FiatBalanceSell>;
  /** `idempotencyKey`: new for every new order, the same for every retry of it with the same request. */
  payout: (request: FiatBalancePayoutRequest, idempotencyKey: string) => Promise<FiatBalanceOrder>;
}

export function useFiatBalance(): FiatBalanceApi {
  const { call } = useApi();

  return useMemo(
    () => ({
      getDeposit: (currency) =>
        call<FiatBalanceDeposit>({ url: `fiatBalance/deposit?currency=${currency}`, method: 'GET' }),
      buy: (data, idempotencyKey) =>
        call<FiatBalanceOrder>({
          url: 'fiatBalance/buy',
          method: 'POST',
          data,
          headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
        }),
      sell: (data) => call<FiatBalanceSell>({ url: 'fiatBalance/sell', method: 'PUT', data }),
      payout: (data, idempotencyKey) =>
        call<FiatBalanceOrder>({
          url: 'fiatBalance/payout',
          method: 'POST',
          data,
          headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
        }),
    }),
    [call],
  );
}
