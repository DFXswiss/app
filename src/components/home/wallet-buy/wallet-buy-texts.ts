import { Asset, Buy, Fiat, TransactionType, Utils } from '@dfx.swiss/react';
import BigNumber from 'bignumber.js';
import { layerTwoReplacement, RATE_NOT_GUARANTEED, walletFeeRows } from '../../exchange-rate';
import type { RateDisclosureQuote } from '../wallet-trade-kit/rate-disclosure';

type Translate = (key: string, text: string, interpolation?: Record<string, string | number>) => string;

// The text of the wallet's buy page when the DFX API buys no asset on the wallet's chain (the app's buy form says the
// same, WALLET_BUY_UNAVAILABLE of buy.screen.tsx).
export const BUY_UNAVAILABLE = 'Buying into this wallet is not available yet.';

// A fiat amount as the app's payment information shows it ("1 000.00").
export function fiatAmount(value: number): string {
  return Utils.formatAmount(value);
}

// A crypto amount exactly as the DFX API quotes it, without trailing zeros and never in exponent notation.
export function cryptoAmount(value: number): string {
  return new BigNumber(value).toFixed();
}

// The exchange rate area of a quote, from the quote's own figures: the base rate of one unit of the asset in the
// currency, the total fee, and the fee lines of the wallet design (walletFeeRows of the exchange rate's details). A buy
// by default; the wallet's sale passes its rate per asset and its fees in the currency with `type` SELL.
export function rateQuote(
  quote: Pick<Buy, 'exchangeRate' | 'fees'> & { currency: Fiat; asset: Asset },
  translate: Translate,
  type: TransactionType = TransactionType.BUY,
): RateDisclosureQuote {
  const rows = walletFeeRows(quote.fees, quote.currency, type).map((row) => ({
    ...row,
    label: translate('screens/payment', row.label),
  }));
  const chain = layerTwoReplacement(quote.asset);
  return {
    rate: `1 ${quote.asset.name} = ${fiatAmount(quote.exchangeRate)} ${quote.currency.name}`,
    totalFee: `${translate('screens/payment', 'Total fee')} ${fiatAmount(quote.fees.total)} ${quote.currency.name}`,
    rows,
    hint: chain
      ? translate('screens/buy', 'Use {{chain}} as a Layer 2 solution to benefit from lower transaction fees', {
          chain,
        })
      : undefined,
    disclaimer: translate('screens/payment', RATE_NOT_GUARANTEED),
    disclaimerShort: translate('screens/buy', 'Rate not guaranteed, it applies on receipt at DFX.'),
  };
}
