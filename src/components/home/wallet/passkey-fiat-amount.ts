import BigNumber from 'bignumber.js';
import { useEffect, useRef, useState } from 'react';
import { amountSats, amountText, type AmountUnit } from './passkey-bitcoin';
import type { SendFiat } from './passkey-fiat-value';
import { liveVersionFromPoll, reportPollFinding } from './passkey-live';
import { fiatKey, WALLET_CURRENCIES, type WalletCurrency } from './passkey-price';

// The send amount in the display currency (switch walletFiatAmount, with walletBtcAmount and walletFiatValues). The
// price is wallet-api's stored price, read through the same value route the send page already shows fiat values with
// (`GET /v1/wallet/prices/btc/value`): the value of one whole bitcoin. The user types fiat; the device turns it into
// whole sats once, and only those sats go to wallet-api. Which amounts can be paid is still wallet-api's answer.

// The unit of the amount field: BTC or sats, or one of the display currencies.
export type EntryUnit = AmountUnit | WalletCurrency;

// The sats of one bitcoin: the value route answers the price for exactly this amount.
export const SATS_PER_BTC = '100000000';

export function isFiatUnit(unit: EntryUnit): unit is WalletCurrency {
  return unit !== 'btc' && unit !== 'sats';
}

// The units the chip offers, in order: BTC, sats, then the display currency (the wallet setting) and the other two.
// A currency without a price is left out, so the chip never offers an amount the device cannot convert.
export function entryUnits(display: WalletCurrency, priced: (currency: WalletCurrency) => boolean): EntryUnit[] {
  const fiats = [display, ...WALLET_CURRENCIES.filter((currency) => currency !== display)].filter(priced);
  return ['btc', 'sats', ...fiats];
}

// The unit after `current` in `units`; after the last one the first. A unit that is no longer offered goes to BTC.
export function nextEntryUnit(current: EntryUnit, units: readonly EntryUnit[]): EntryUnit {
  const index = units.indexOf(current);
  return index < 0 ? 'btc' : units[(index + 1) % units.length];
}

// A usable price of one bitcoin: a finite decimal above zero, else undefined (missing, zero, negative, no number).
export function usablePrice(price: string | undefined): BigNumber | undefined {
  if (price === undefined) return undefined;
  const value = new BigNumber(price);
  return value.isFinite() && value.isGreaterThan(0) ? value : undefined;
}

// The user's fiat text as a decimal string with at most 2 decimals, or undefined: digits with at most one decimal
// separator ('.' always, ',' where the language writes it), no sign, exponent or thousands separator.
export function parseFiat(input: string, separator = '.'): string | undefined {
  const trimmed = input.trim();
  const pattern = separator === ',' ? /^(\d*)(?:[.,](\d{0,2}))?$/ : /^(\d*)(?:\.(\d{0,2}))?$/;
  const match = pattern.exec(trimmed);
  if (!match || !/\d/.test(trimmed)) return undefined;
  return new BigNumber(`${match[1] || '0'}.${match[2] || '0'}`).toFixed();
}

// Fiat to whole sats at `price` (one bitcoin in that currency), rounded half up to whole sats. Undefined for a text
// that is no fiat amount or without a usable price.
export function fiatToSats(input: string, price: string | undefined, separator = '.'): string | undefined {
  const fiat = parseFiat(input, separator);
  const rate = usablePrice(price);
  if (fiat === undefined || rate === undefined) return undefined;
  return new BigNumber(fiat).shiftedBy(8).dividedBy(rate).integerValue(BigNumber.ROUND_HALF_UP).toFixed(0);
}

// Whole sats in fiat at `price` with 2 decimals, as the field writes it ('12.35', '12,35'): rounded half up, or with
// `rounding` 'down' rounded down (the balance: any amount up to the shown value converts back to at most the balance).
// Undefined for anything that is no whole number of sats or without a usable price.
export function satsToFiat(
  sats: string,
  price: string | undefined,
  separator = '.',
  rounding: 'half-up' | 'down' = 'half-up',
): string | undefined {
  const rate = usablePrice(price);
  if (!/^\d+$/.test(sats) || rate === undefined) return undefined;
  const mode = rounding === 'down' ? BigNumber.ROUND_DOWN : BigNumber.ROUND_HALF_UP;
  const text = new BigNumber(sats).times(rate).shiftedBy(-8).toFixed(2, mode);
  return separator === '.' ? text : text.replace('.', separator);
}

// The whole sats the text names in `unit`; a fiat unit converts at its price.
export function entrySats(input: string, unit: EntryUnit, price: string | undefined, typed = '.'): string | undefined {
  return isFiatUnit(unit) ? fiatToSats(input, price, typed) : amountSats(input, unit, typed);
}

// What the field holds after a switch of the unit: the text, and the sats it stood for when the switch converted it.
export interface UnitSwitch {
  text: string;
  sats?: string;
}

// Switching the unit converts the text. `kept` are the sats of the last switch while the text is still the one that
// switch wrote: they are carried on instead of the text, so BTC -> CHF -> BTC gives back the BTC typed, not a rounded
// value. An empty text stays empty; a text that is no amount, or a fiat unit without a price, clears the field.
export function switchEntryUnit(
  input: string,
  from: EntryUnit,
  to: EntryUnit,
  prices: (currency: WalletCurrency) => string | undefined,
  separator = '.',
  typed = separator,
  kept?: string,
): UnitSwitch {
  if (from === to) return { text: input, sats: kept };
  if (input.trim() === '') return { text: '' };
  const sats = kept ?? entrySats(input, from, isFiatUnit(from) ? prices(from) : undefined, typed);
  if (sats === undefined) return { text: '' };
  const text = isFiatUnit(to) ? satsToFiat(sats, prices(to), separator) : amountText(sats, to, separator);
  return text === undefined ? { text: '' } : { text, sats };
}

// The balance check of the amount step: whole sats above the balance wallet-api named. Send everything ('max') and an
// unknown balance are never above it; wallet-api still decides about the fee and dust.
export function exceedsBalance(sats: string | undefined, available: string | undefined): boolean {
  if (sats === undefined || sats === 'max' || available === undefined || !/^\d+$/.test(available)) return false;
  return new BigNumber(sats).isGreaterThan(available);
}

// One price per currency, from the value route of one bitcoin, with wallet-api's marks of that answer: a test value
// (`testValue`) and a price that is not current (`stale`, DFXswiss/app#2106).
export interface BtcPrice {
  price: string;
  testValue: boolean;
  stale: boolean;
}

// The prices of one bitcoin in the display currencies, asked once per currency while `active` (the amount step with
// the switch on) and kept while the panel lives: the BTC amount of a fiat entry never moves under the user's hands.
// A currency whose answer failed has no price and is not offered. An answer that arrives after the amount step was left
// is kept as well (only an unmount drops it), so leaving and re-entering the step before the answers never loses a
// currency: a request still on its way is not asked again, and its answer counts when it comes.
// `live` (the live version of wallet-api's events, passkey-live.ts), where a view passes it, asks for every price again
// each time it changes while `active`, and once on the next entry when it changed meanwhile: an open form then follows
// the price wallet-api has, and keeps the one it shows until the answer is in, also when that answer fails. The sats of
// a payment are fixed when Continue asks for its review, so a later price never moves a prepared payment.
/** What the log names when the safety poll brings another price to an open form ({@link reportPollFinding}). */
export const SEND_PRICE_POLL_FINDING = 'the price of one bitcoin in an open form';

export function useBtcPrices(
  fiat: SendFiat | undefined,
  active: boolean,
  live?: number,
): Partial<Record<WalletCurrency, BtcPrice>> {
  // Keyed by currency and blockchain, so an answer for another blockchain is never a price of this one.
  const [prices, setPrices] = useState<Record<string, BtcPrice>>({});
  // The prices as they were last answered, to tell another price from the same one once more.
  const shownRef = useRef<Record<string, BtcPrice>>({});
  const askedRef = useRef(new Set<string>());
  // The requests on their way, and the live version the prices were last asked at.
  const flyingRef = useRef(new Set<string>());
  const owedRef = useRef(new Set<string>());
  const liveRef = useRef(live);
  const mountedRef = useRef(true);
  const loadRef = useRef(fiat?.load);
  loadRef.current = fiat?.load;
  const blockchain = fiat?.blockchain;
  const on = active && fiat !== undefined;
  const keyOf = (currency: WalletCurrency): string => `${currency}:${blockchain ?? ''}`;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!on) return;
    const again = liveRef.current !== live;
    liveRef.current = live;
    // A price that only the safety poll brought, in place of another one shown, is logged once per version as a defect of
    // the event path (CONTRIBUTING.md, hard rule on events, point 6).
    let fromPoll = again && liveVersionFromPoll();
    const ask = (currency: WalletCurrency, key: string): void => {
      const load = loadRef.current;
      if (!load) return;
      askedRef.current.add(key);
      flyingRef.current.add(key);
      // A request that was on its way when the live version changed may carry the price from before the event: it is
      // asked once more when it has answered.
      const landed = (): boolean => {
        flyingRef.current.delete(key);
        if (!mountedRef.current) return false;
        if (!owedRef.current.delete(key)) return true;
        ask(currency, key);
        return false;
      };
      load(SATS_PER_BTC, fiatKey(currency), blockchain).then(
        (answer) => {
          if (!landed()) return;
          if (usablePrice(answer?.value) === undefined) {
            // No price now: a later entry into the amount step may ask again.
            askedRef.current.delete(key);
            return;
          }
          const next = { price: answer.value, testValue: answer.testValue === true, stale: answer.stale === true };
          const before = shownRef.current[key];
          if (
            fromPoll &&
            before !== undefined &&
            (before.price !== next.price || before.testValue !== next.testValue || before.stale !== next.stale)
          ) {
            fromPoll = false;
            reportPollFinding(SEND_PRICE_POLL_FINDING);
          }
          shownRef.current = { ...shownRef.current, [key]: next };
          setPrices((current) => ({ ...current, [key]: next }));
        },
        () => {
          if (landed()) askedRef.current.delete(key);
        },
      );
    };
    for (const currency of WALLET_CURRENCIES) {
      const key = `${currency}:${blockchain ?? ''}`;
      if (flyingRef.current.has(key)) {
        if (again) owedRef.current.add(key);
        continue;
      }
      if (askedRef.current.has(key) && !again) continue;
      ask(currency, key);
    }
  }, [on, blockchain, live]);

  const shown: Partial<Record<WalletCurrency, BtcPrice>> = {};
  for (const currency of WALLET_CURRENCIES) {
    const price = prices[keyOf(currency)];
    if (price !== undefined) shown[currency] = price;
  }
  return shown;
}
