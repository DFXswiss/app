import type {
  WalletBitcoinBlockchain,
  WalletBitcoinPrepare,
  WalletBitcoinPrepareFiat,
  WalletBtcValue,
  WalletFiatCurrency,
} from '@dfx.swiss/core';
import { useEffect, useRef, useState } from 'react';
import { fiatKey, formatMoney, type WalletCurrency } from './passkey-price';

// Fiat values of the send flow (switch walletFiatValues). Display only: every value comes from wallet-api, computed
// there from the sats and its stored price (`GET /v1/wallet/prices/btc/value`, and `fiat` of the prepare answer, its
// feature fiatValues). Nothing here reads a price or converts an amount; the payment itself is in sats only. Whether a
// value is a test value (coins of a test network at the BTC mainnet price) is wallet-api's answer (`testValue`), never
// a decision of this app by the blockchain's name.

// Waits this long after the last change of the amount before it asks wallet-api, so typing sends one request.
export const FIAT_VALUE_DEBOUNCE_MS = 300;

// 21 million BTC in sats: wallet-api values no more, so a larger amount is not asked for.
const MAX_SATS = '2100000000000000';

// wallet-api's answer of the value route (`WalletBtcValue`), as far as the send flow reads it.
export type FiatValueAnswer = Pick<WalletBtcValue, 'value'> & Partial<Pick<WalletBtcValue, 'testValue'>>;

// A value the send page shows: the decimal value and whether wallet-api marked it as a test value.
export interface ShownFiatValue {
  value: string;
  testValue: boolean;
}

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

// The review with wallet-api's values of the prepared payment (`fiat` of the prepare answer), when it sent some.
export function withPrepareFiat<T extends object>(
  review: T,
  prepare: Pick<WalletBitcoinPrepare, 'fiat'>,
): T & { fiat?: PrepareFiat } {
  return prepare.fiat ? { ...review, fiat: prepare.fiat } : review;
}

// Whole sats wallet-api can value: a decimal string without leading zeros, at most 21 million BTC.
export function valuableSats(sats: string | undefined): string | undefined {
  if (sats === undefined || !/^(0|[1-9]\d{0,15})$/.test(sats)) return undefined;
  if (sats.length === MAX_SATS.length && sats > MAX_SATS) return undefined;
  return sats;
}

// "≈ CHF 12.34": the value as the wallet formats money (passkey-price), marked as an approximation.
export function formatFiatValue(value: string, currency: WalletCurrency, locale: string): string {
  return `≈ ${formatMoney(Number(value), currency, locale)}`;
}

// The amount and fee of a prepared payment in the display currency with wallet-api's test-value mark, or undefined
// when wallet-api sent none for that currency.
export function reviewFiat(
  fiat: PrepareFiat | undefined,
  currency: WalletCurrency,
): { amount: string; fee: string; testValue: boolean } | undefined {
  const values = fiat?.[fiatKey(currency)];
  return values ? { amount: values.amount, fee: values.fee, testValue: fiat?.testValue === true } : undefined;
}

// The value of `sats` in the display currency for the amount step: asked FIAT_VALUE_DEBOUNCE_MS after the amount
// last changed, only for whole sats wallet-api can value. An answer for an older amount, currency or blockchain is
// dropped, and a failure shows nothing. While `sats` is undefined (empty, invalid, Send everything) nothing is asked.
export function useFiatValue(fiat: SendFiat | undefined, sats: string | undefined): ShownFiatValue | undefined {
  const [shown, setShown] = useState<{ key: string; value: ShownFiatValue }>();
  // The page builds `load` anew on every render; only the amount, the currency and the blockchain start a request.
  const loadRef = useRef(fiat?.load);
  loadRef.current = fiat?.load;
  const asked = fiat ? valuableSats(sats) : undefined;
  const key =
    fiat === undefined || asked === undefined
      ? undefined
      : JSON.stringify([asked, fiatKey(fiat.currency), fiat.blockchain ?? null]);

  useEffect(() => {
    if (key === undefined) return undefined;
    const [amount, currency, blockchain] = JSON.parse(key) as [string, WalletFiatCurrency, WalletBitcoinBlockchain | null];
    let current = true;
    const timer = setTimeout(() => {
      (loadRef.current as LoadFiatValue)(amount, currency, blockchain ?? undefined).then(
        (answer) => {
          // An answer without a decimal value (another shape than wallet-api's) shows nothing, like a failure.
          if (current && typeof answer?.value === 'string') {
            setShown({ key, value: { value: answer.value, testValue: answer.testValue === true } });
          }
        },
        () => undefined,
      );
    }, FIAT_VALUE_DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key]);

  return shown !== undefined && shown.key === key ? shown.value : undefined;
}
