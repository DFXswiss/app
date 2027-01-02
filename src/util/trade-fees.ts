import { Asset, Blockchain, Fees, Fiat, TransactionType, Utils } from '@dfx.swiss/react';
import BigNumber from 'bignumber.js';

export function formatQuoteValue(value: number | string): string {
  return new BigNumber(value).toFixed();
}

// One line of the fee breakdown of the wallet design: the English label (translated in screens/payment), the value
// with its currency and whether it is the total.
export interface WalletFeeRow {
  label: 'DFX fee' | 'Platform fee' | 'Bank fee' | 'Network fee' | 'Total fee';
  value: string;
  total?: boolean;
}

// The fee lines of the wallet design, as the exchange rate's details show them (and the wallet's own trade pages):
// the DFX fee with its rate (and minimum), the platform fee, the bank fee (fixed and variable together; never for a
// swap), the network fee with its start fee, and the total.
export function walletFeeRows(fees: Fees, feeCurrency: Fiat | Asset, type: TransactionType): WalletFeeRow[] {
  const standaloneFee = (value: number | string) => `${formatQuoteValue(value)} ${feeCurrency.name}`;
  const standaloneMinFee = fees.min ? `, min. ${standaloneFee(fees.min)}` : '';
  const standaloneBankFee =
    type === TransactionType.SWAP || (fees.bank == null && fees.bankFixed == null && fees.bankVariable == null)
      ? undefined
      : (fees.bank ?? new BigNumber(fees.bankFixed ?? 0).plus(fees.bankVariable ?? 0).toFixed());
  const standaloneNetworkFee = new BigNumber(fees.network).plus(fees.networkStart ?? 0).toFixed();

  return [
    { label: 'DFX fee', value: `${standaloneFee(fees.dfx)} (${(fees.rate * 100).toFixed(2)}%${standaloneMinFee})` },
    ...(fees.platform != null ? [{ label: 'Platform fee' as const, value: standaloneFee(fees.platform) }] : []),
    ...(standaloneBankFee != null ? [{ label: 'Bank fee' as const, value: standaloneFee(standaloneBankFee) }] : []),
    { label: 'Network fee', value: standaloneFee(standaloneNetworkFee) },
    { label: 'Total fee', value: standaloneFee(fees.total), total: true },
  ];
}

// The Layer 2 the exchange rate's details suggest for an asset of Bitcoin or Ethereum, if any.
export function layerTwoReplacement(to: Fiat | Asset): string | undefined {
  if (!('blockchain' in to)) return undefined;
  if (to.blockchain === Blockchain.BITCOIN) return 'Lightning';
  if (to.blockchain === Blockchain.ETHEREUM) return 'Arbitrum / Optimism';
  return undefined;
}

// The sentence of the details that the exchange rate is not guaranteed (screens/payment).
export const RATE_NOT_GUARANTEED =
  'This exchange rate is not guaranteed. The effective rate will be determined once the transactions have been received by DFX and the crypto assets can be delivered.';

// The rate of an offer with its two currencies, as the exchange rate's line shows it.
export function tradeRateText(rate: number, from: Fiat | Asset, to: Fiat | Asset): string {
  const value =
    rate === Number.MAX_VALUE ? '∞' : 'blockchain' in from ? Utils.formatAmountCrypto(rate) : Utils.formatAmount(rate);
  return `${value} ${from.name}/${to.name}`;
}
