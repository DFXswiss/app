import type {
  WalletBitcoinBlockchain,
  WalletBitcoinPrepare,
  WalletBitcoinPrepareFiat,
  WalletBtcValue,
  WalletFiatCurrency,
} from '@dfx.swiss/core';
import BigNumber from 'bignumber.js';
import { useEffect, useRef, useState } from 'react';
import { newestAnswers } from './passkey-newest';
import { fiatKey, formatMoney, WALLET_CURRENCIES, type WalletCurrency } from './passkey-price';

// Fiat values of the send flow (switch walletFiatValues). Display only: every value comes from wallet-api, computed
// there from the sats and its stored price (`GET /v1/wallet/prices/btc/value`, and `fiat` of the prepare answer, its
// feature fiatValues). Nothing here reads a price or converts an amount; the payment itself is in sats only, and the
// values of a prepared payment show only while they fit its verified sats (withPrepareFiat). Whether a
// value is a test value (coins of a test network at the BTC mainnet price) is wallet-api's answer (`testValue`), never
// a decision of this app by the blockchain's name.

// Waits this long after the last change of the amount before it asks wallet-api, so typing sends one request.
export const FIAT_VALUE_DEBOUNCE_MS = 300;

// wallet-api's answer of the value route (`WalletBtcValue`), as far as the send flow reads it. `stale` is wallet-api's
// mark of a value computed from a stored price older than its freshness limit (60 seconds; GET
// /v1/wallet/prices/btc/value).
type FiatValueMarks = Partial<Pick<WalletBtcValue, 'testValue'>> & { stale?: boolean };
export type FiatValueAnswer = Pick<WalletBtcValue, 'value'> & FiatValueMarks;

// A value the send page shows: the decimal value, whether wallet-api marked it as a test value, and whether its price
// is not current (`stale`).
export interface ShownFiatValue {
  value: string;
  testValue: boolean;
  stale: boolean;
}

// The mark of a value whose price is not current (wallet-api's `stale`), as the portfolio chart writes it
// (DFXswiss/app#2106).
export const PRICES_NOT_CURRENT = 'Prices are not current.';

// The value of whole sats of `blockchain` in the display currency (`getBtcValue` of useWalletApi); rejects for any
// failure (403 while wallet-api has the feature off, 503 without a price, a lost answer).
export type LoadFiatValue = (
  sats: string,
  currency: WalletFiatCurrency,
  blockchain: WalletBitcoinBlockchain | undefined,
) => Promise<FiatValueAnswer>;

// What the send page needs for fiat values: the display currency (Settings → Display), the value route and the
// blockchain of the wallet (as the page names it to wallet-api for every other call). Absent while the switch
// walletFiatValues is off: the page then shows no fiat value and asks wallet-api for none.
export interface SendFiat {
  currency: WalletCurrency;
  load: LoadFiatValue;
  blockchain?: WalletBitcoinBlockchain;
}

// `fiat` of wallet-api's prepare answer: the values of the amount and the fee in each currency with a stored price,
// `sourceTime` and `stale` of the oldest price, and `testValue` on a test network.
export type PrepareFiat = WalletBitcoinPrepareFiat;

// The keys of `fiat` that are no currency.
const PREPARE_FIAT_META = ['sourceTime', 'stale', 'testValue'] as const;

// The keys of `fiat` that are a currency: the display currencies of the wallet (passkey-price).
const PREPARE_FIAT_CURRENCIES = WALLET_CURRENCIES.map(fiatKey);

// Whether `key` is an own property of `source`: a key of the answer's prototype, or a key the answer sets the prototype
// with, is never read as a value.
function hasOwn(source: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(source, key);
}

// A half of the last of the 2 decimals wallet-api rounds every value to (half-up).
const HALF_CENT = new BigNumber('0.005');

// Whether a currency's values of the amount and the fee are the verified sats at one price (SEC-277): wallet-api rounds
// each to 2 decimals, so the amount's value names the price per sat up to HALF_CENT ÷ amount sats, and the fee's value
// must lie within HALF_CENT of the fee sats at that price, with the fee's share of the amount's rounding on top:
// |fee value − fee sats × amount value ÷ amount sats| ≤ HALF_CENT + fee sats × HALF_CENT ÷ amount sats. A value that
// is no plain decimal (PLAIN_DECIMAL), a negative value and an amount of no sats fail. Returns the checked pair, the
// only values the review shows, or undefined.
function boundToSats(
  value: unknown,
  amountSats: BigNumber,
  feeSats: BigNumber,
): { amount: string; fee: string } | undefined {
  const { amount, fee } = (value ?? {}) as { amount?: unknown; fee?: unknown };
  if (!isPlainDecimal(amount) || !isPlainDecimal(fee)) return undefined;
  if (!amountSats.isFinite() || !amountSats.gt(0) || !feeSats.isFinite() || feeSats.isNegative()) return undefined;
  const amountValue = new BigNumber(amount);
  const feeValue = new BigNumber(fee);
  const implied = feeSats.times(amountValue).div(amountSats);
  const tolerance = HALF_CENT.plus(feeSats.times(HALF_CENT).div(amountSats));
  return feeValue.minus(implied).abs().lte(tolerance) ? { amount, fee } : undefined;
}

// A value exactly as wallet-api writes it (wallet-api src/prices/fiat-value.ts, fiatValue: `${units}.${cents}`, the
// units a bigint without leading zeros, the cents always 2 digits): no sign, no exponent, no hexadecimal, no blank,
// exactly 2 decimals, and at most 13 digits before the point. The display rounds to 2 decimals (formatFiatValue), so
// only 2 decimals show what the bound checked; and up to 13 digits the number the display reads (`Number`) lies within
// 2^-10 of the decimal, so it rounds back to the same cent. A 14th digit can lose the cent (99999999999999.01 shows
// 99,999,999,999,999.02). Anything else is dropped.
const PLAIN_DECIMAL = /^(0|[1-9]\d{0,12})\.\d{2}$/;

function isPlainDecimal(value: unknown): value is string {
  return typeof value === 'string' && PLAIN_DECIMAL.test(value);
}

// The review with wallet-api's values of the prepared payment (`fiat` of the prepare answer), when it sent some. The
// review's amount and fee are the sats BitcoinSend verified against the PSBT; wallet-api's values are kept only for the
// currencies whose two values are those sats at one price (boundToSats), so the review never shows a value of the
// amount or of the fee that does not fit the sats it signs. A currency that does not fit shows neither of its lines.
// Only the known keys are read, each as an own property of the answer, and the result is built from that fixed list:
// any other key of the answer is ignored.
export function withPrepareFiat<T extends { amount: number | string; fee: number | string }>(
  review: T,
  prepare: Pick<WalletBitcoinPrepare, 'fiat'>,
): T & { fiat?: PrepareFiat } {
  const fiat = prepare.fiat as Record<string, unknown> | undefined;
  if (!fiat) return review;
  const amountSats = new BigNumber(review.amount);
  const feeSats = new BigNumber(review.fee);
  const meta = PREPARE_FIAT_META.filter((key) => hasOwn(fiat, key)).map((key) => [key, fiat[key]] as const);
  // Each kept currency is the pair boundToSats checked, nothing else of the answer's value.
  const currencies = PREPARE_FIAT_CURRENCIES.map(
    (key) => [key, hasOwn(fiat, key) ? boundToSats(fiat[key], amountSats, feeSats) : undefined] as const,
  ).filter(([, pair]) => pair !== undefined);
  const bound = Object.fromEntries([...meta, ...currencies]);
  return { ...review, fiat: bound as PrepareFiat };
}

// "≈ CHF 12.34": the value as the wallet formats money (passkey-price), marked as an approximation.
export function formatFiatValue(value: string, currency: WalletCurrency, locale: string): string {
  return `≈ ${formatMoney(Number(value), currency, locale)}`;
}

// The amount and fee of a prepared payment in the display currency with wallet-api's test-value mark and its mark of
// a price that is not current (`stale` of the oldest price, DFXswiss/app#2106), or undefined when wallet-api sent none
// for that currency. All are read only as own properties of `fiat`.
export function reviewFiat(
  fiat: PrepareFiat | undefined,
  currency: WalletCurrency,
): { amount: string; fee: string; testValue: boolean; stale: boolean } | undefined {
  const key = fiatKey(currency);
  const values = fiat && hasOwn(fiat, key) ? fiat[key] : undefined;
  if (!fiat || !values) return undefined;
  return {
    amount: values.amount,
    fee: values.fee,
    testValue: hasOwn(fiat, 'testValue') && fiat.testValue === true,
    stale: hasOwn(fiat, 'stale') && fiat.stale === true,
  };
}

// The value of `sats` (the whole sats of the typed amount) in the display currency for the amount step: asked
// FIAT_VALUE_DEBOUNCE_MS after the amount last changed. Which amounts can be valued (format, at most 21 million BTC)
// is wallet-api's decision: its refusal, like any failure, shows nothing. An answer for an older amount, currency or
// blockchain is dropped. While `sats` is undefined (empty, invalid, Send everything) nothing is asked.
// `live` (the live version of wallet-api's events, passkey-live.ts) asks for the value of the same amount again each
// time it changes, so an open form never keeps the value of an old price: at once, because only a change of the amount
// waits. The value before shows until an answer is in, also when it fails, and of answers that overtake each other the
// one asked last counts; a read that still runs drops none, so events that never rest do not hold the value back.
export function useFiatValue(
  fiat: SendFiat | undefined,
  sats: string | undefined,
  live?: number,
): ShownFiatValue | undefined {
  const [shown, setShown] = useState<{ key: string; value: ShownFiatValue }>();
  // The page builds `load` anew on every render; only the amount, the currency and the blockchain start a request.
  const loadRef = useRef(fiat?.load);
  loadRef.current = fiat?.load;
  const key =
    fiat === undefined || sats === undefined
      ? undefined
      : JSON.stringify([sats, fiatKey(fiat.currency), fiat.blockchain ?? null]);

  // Asks for the value of the amount in the field; none while no amount rests there.
  const askRef = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (key === undefined) return undefined;
    const [amount, currency, blockchain] = JSON.parse(key) as [
      string,
      WalletFiatCurrency,
      WalletBitcoinBlockchain | null,
    ];
    let current = true;
    const takeTurn = newestAnswers();
    const ask = (): void => {
      const newest = takeTurn();
      (loadRef.current as LoadFiatValue)(amount, currency, blockchain ?? undefined).then(
        (answer) => {
          // An answer without a decimal value (another shape than wallet-api's) shows nothing, like a failure.
          if (current && typeof answer?.value === 'string' && newest()) {
            setShown({
              key,
              value: { value: answer.value, testValue: answer.testValue === true, stale: answer.stale === true },
            });
          }
        },
        () => undefined,
      );
    };
    const timer = setTimeout(() => {
      askRef.current = ask;
      ask();
    }, FIAT_VALUE_DEBOUNCE_MS);
    return () => {
      current = false;
      askRef.current = undefined;
      clearTimeout(timer);
    };
  }, [key]);
  useEffect(() => askRef.current?.(), [live]);

  return shown !== undefined && shown.key === key ? shown.value : undefined;
}
