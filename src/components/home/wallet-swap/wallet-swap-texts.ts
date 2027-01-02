import { TransactionType, type Asset } from '@dfx.swiss/react';
import BigNumber from 'bignumber.js';
import { RATE_NOT_GUARANTEED, walletFeeRows, type WalletFeeRow } from '../../exchange-rate';
import { cryptoAmount } from '../wallet-buy/wallet-buy-texts';
import type { RateDisclosureQuote } from '../wallet-trade-kit/rate-disclosure';
import type { SwapFault, SwapVerification } from './wallet-swap-quote';
import type { SwapAsset, SwapOrder, SwapPair } from './wallet-swap-types';

type Translate = (key: string, text: string, interpolation?: Record<string, string | number>) => string;

// The sentences of `screens/swap` for what stands before a swap. They name the reason only; the button to the
// verification stands beside them where the wallet has that page.
export const SWAP_VERIFICATION_TEXTS: Readonly<Record<SwapVerification, string>> = {
  kyc: 'This swap needs a verified account.',
  userData: 'This swap needs your personal data.',
  video: 'This swap needs an identification by video.',
  recommendation: 'This swap needs a recommendation from an existing DFX customer.',
  taxResidence: 'This swap needs your tax residence.',
  email: 'This swap needs your e-mail address.',
};
export const SWAP_LIMIT_TEXT = 'This swap is above your trading limit.';
export const SWAP_RESTRICTED_TEXT = 'DFX cannot offer this swap for your account.';
export const SWAP_OTHER_ACCOUNT_TEXT =
  'The Lightning balance of this wallet belongs to another DFX account. Please contact DFX support.';

// The sentence of each fault with the catalog it stands in.
export const SWAP_FAULT_TEXTS: Readonly<Record<SwapFault, { scope: string; text: string }>> = {
  unreachable: { scope: 'screens/home', text: 'Your wallet is fine. Try again in a moment.' },
  paused: { scope: 'screens/swap', text: 'Swaps are paused at the moment. Please try again later.' },
  invalid: { scope: 'screens/sell', text: 'This offer is not available. Please try again.' },
  mismatch: { scope: 'screens/swap', text: 'The offer does not match your swap. Please try again.' },
};

function amountPattern(decimals: number): RegExp {
  return new RegExp(`^\\d*([.,]\\d{0,${decimals}})?$`);
}

// The text of the amount field after a keystroke: digits with one decimal point or comma and at most the asset's
// decimals; anything else leaves the text before. The amount shown is exactly the amount ordered and paid.
export function swapAmountInput(previous: string, typed: string, decimals: number): string {
  return amountPattern(decimals).test(typed) ? typed.replace(',', '.') : previous;
}

// The amount of the field as a number for the order, or undefined while there is none to quote: empty, zero, or more
// decimals than the asset has (after a change of the asset).
export function swapAmount(text: string, decimals: number): number | undefined {
  if (text === '' || text === '.' || text.includes(',') || !amountPattern(decimals).test(text)) return undefined;
  const value = Number(text);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

// The name of an asset beside its amount: the symbol, with the network where both assets have the same symbol.
export function swapUnit(asset: SwapAsset, pair: SwapPair): string {
  return pair.source.symbol === pair.target.symbol ? `${asset.symbol} (${asset.network})` : asset.symbol;
}

// The base rate of one unit of the source in the target; the order names it the other way round. Cut to the target's
// decimals, never rounded up.
export function swapRateText(order: Pick<SwapOrder, 'exchangeRate'>, pair: SwapPair): string {
  const rate = new BigNumber(1).div(order.exchangeRate).decimalPlaces(pair.target.decimals, BigNumber.ROUND_DOWN);
  return `1 ${swapUnit(pair.source, pair)} = ${rate.toFixed()} ${swapUnit(pair.target, pair)}`;
}

// Every fee of the order in the asset given, with their total.
export function swapFeeRows(order: Pick<SwapOrder, 'fees'>, pair: SwapPair): WalletFeeRow[] {
  return walletFeeRows(order.fees, { name: pair.source.symbol } as Asset, TransactionType.SWAP);
}

export function swapRateQuote(order: SwapOrder, pair: SwapPair, translate: Translate): RateDisclosureQuote {
  return {
    rate: swapRateText(order, pair),
    rows: swapFeeRows(order, pair).map((row) => ({ ...row, label: translate('screens/payment', row.label) })),
    disclaimer: translate('screens/payment', RATE_NOT_GUARANTEED),
    disclaimerShort: translate('screens/buy', 'Rate not guaranteed, it applies on receipt at DFX.'),
  };
}

// An amount with the unit of its asset in this pair.
export function swapAmountText(amount: number, asset: SwapAsset, pair: SwapPair): string {
  return `${cryptoAmount(amount)} ${swapUnit(asset, pair)}`;
}
