import { Sell, TransactionType } from '@dfx.swiss/react';
import BigNumber from 'bignumber.js';
import { RATE_NOT_GUARANTEED, walletFeeRows } from '../../exchange-rate';
import { fiatAmount } from '../wallet-buy/wallet-buy-texts';
import type { RateDisclosureQuote } from '../wallet-trade-kit/rate-disclosure';

type Translate = (key: string, text: string, interpolation?: Record<string, string | number>) => string;

// The decimals of a bitcoin amount: an amount with more cannot be sent and is not taken.
export const BTC_DECIMALS = 8;

// What the amount field takes: digits with one decimal point or comma and at most BTC_DECIMALS decimals. Nothing else
// is taken (no sign, no thousands separator, no letters): the field keeps what it had.
const AMOUNT_INPUT = new RegExp(`^\\d*([.,]\\d{0,${BTC_DECIMALS}})?$`);

// Whether the number a quote carries is exactly the amount of the text. A JavaScript number holds about 15 digits:
// 999999999.99999999 would be quoted, checked and paid as 1000000000.
function isExact(text: string): boolean {
  return new BigNumber(text).eq(String(Number(text)));
}

// The text of the amount field after a keystroke: the typed text with its comma shown as the decimal point, or the
// text before when the typed one is no amount or none a quote carries exactly. So the amount shown is exactly the amount
// quoted, sent and signed.
// `decimals`: those of the asset, where it has fewer (USDC has 6): a longer amount could not be sent.
export function amountInput(previous: string, typed: string, decimals = BTC_DECIMALS): string {
  if (!AMOUNT_INPUT.test(typed) || (typed.split(/[.,]/)[1] ?? '').length > decimals) return previous;
  const next = typed.replace(',', '.');
  // An empty field and a point alone are the beginning of an amount.
  return next === '' || next === '.' || isExact(next) ? next : previous;
}

// The amount of the field as a number for the quote, or undefined while it is empty, zero, no amount or one the number
// would change. The review and the check before the payment compare the order with this number.
export function quotableAmount(text: string): number | undefined {
  if (!AMOUNT_INPUT.test(text) || text.includes(',') || text === '' || text === '.') return undefined;
  const value = Number(text);
  return value > 0 && isExact(text) ? value : undefined;
}

// The base rate of one unit of the sold asset in the payout currency, as the app's sell form shows it: the quote
// names the asset per unit of the currency (`exchangeRate`).
export function sellRate(sell: Pick<Sell, 'exchangeRate'>): number {
  return new BigNumber(1).div(sell.exchangeRate).toNumber();
}

// The exchange rate area of a sale, from the quote's own figures: the base rate of one unit of the asset and the fee
// lines of the wallet design in the payout currency with their total (walletFeeRows of the exchange rate's details, as
// the purchase's rateQuote). A sale names no Layer 2 hint: it pays out to a bank account.
export function sellRateQuote(sell: Sell, translate: Translate): RateDisclosureQuote {
  return {
    rate: `1 ${sell.asset.name} = ${fiatAmount(sellRate(sell))} ${sell.currency.name}`,
    rows: walletFeeRows(sell.feesTarget, sell.currency, TransactionType.SELL).map((row) => ({
      ...row,
      label: translate('screens/payment', row.label),
    })),
    disclaimer: translate('screens/payment', RATE_NOT_GUARANTEED),
    disclaimerShort: translate('screens/buy', 'Rate not guaranteed, it applies on receipt at DFX.'),
  };
}

// An IBAN for a very small screen: its country and check digits, then its last four characters ("CH93 … 2957").
export function shortIban(iban: string): string {
  const compact = iban.replace(/\s+/g, '');
  return `${compact.slice(0, 4)} … ${compact.slice(-4)}`;
}
