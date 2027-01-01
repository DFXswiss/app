import { useId, useRef, useState, type JSX, type KeyboardEvent } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { browserLanguages, btcText, decimalSeparator, formatBtc, typedSeparator } from './passkey-bitcoin';
import {
  entrySats,
  isFiatUnit,
  satsToFiat,
  switchEntryUnit,
  useBtcPrices,
  type EntryUnit,
} from './passkey-fiat-amount';
import { formatFiatValue, PRICES_NOT_CURRENT, type SendFiat } from './passkey-fiat-value';
import { GlassIcon } from './passkey-glass/page-parts';
import { GlassReveal } from './passkey-glass/reveal';
import type { AskedAmount } from './passkey-receive-request';
import { TEST_VALUE_HINT } from './passkey-wallet-card';
import { GLASS_EDIT_ICON } from './passkey-wallet-icons';

export const SET_AMOUNT = 'Set an amount';
export const PAYER_NOTE = 'Note for the payer';
export const PAYER_NOTE_EXAMPLE = 'For example dinner';
const NOTE_LENGTH = 80;
// Far more than any amount needs; without an end a pasted number could be longer than a QR code holds.
const AMOUNT_LENGTH = 24;

// The row under the deposit card of the glass design: it unfolds the amount, in BTC or the display currency, and an
// optional note. The amount is turned into whole sats with wallet-api's price, as on the send page (passkey-fiat-amount);
// without a price only BTC can be entered.
export default function PasskeyReceiveAmount({
  asked,
  fiat,
  onApply,
  onRemove,
}: {
  asked: AskedAmount | undefined;
  fiat: SendFiat | undefined;
  onApply: (asked: AskedAmount) => void;
  onRemove: () => void;
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const id = useId();
  const row = useRef<HTMLButtonElement>(null);
  const separator = decimalSeparator(locale);
  const [open, setOpen] = useState(false);
  const [unit, setUnit] = useState<EntryUnit>('btc');
  // The form is built again when an announced payment is withdrawn: it then starts with the amount still asked for.
  const [input, setInput] = useState(() => btcText(asked?.sats ?? '', separator) ?? '');
  // The sats of the last switch of the unit, while the field still holds what that switch wrote.
  const [kept, setKept] = useState(asked?.sats);
  const [note, setNote] = useState(asked?.note ?? '');
  const prices = useBtcPrices(fiat, open);
  const price = fiat && prices[fiat.currency];
  const typed = typedSeparator([locale, ...browserLanguages()]);
  const sats = kept ?? entrySats(input, unit, price?.price, typed);
  const usable = sats !== undefined && !/^0*$/.test(sats);
  const valueOf = (amount: string) => {
    const value = satsToFiat(amount, price?.price);
    return fiat && value !== undefined ? formatFiatValue(value, fiat.currency, locale) : undefined;
  };
  const counter = isFiatUnit(unit) ? `≈ ${formatBtc(sats ?? '0')}` : valueOf(sats ?? '0');

  function switchUnit(next: EntryUnit): void {
    const switched = switchEntryUnit(input, unit, next, () => price?.price, separator, typed, kept);
    setUnit(next);
    setInput(switched.text);
    setKept(switched.sats);
  }

  // The pressed control is hidden with the form, so the focus goes to the row that opens it again.
  function close(): void {
    setOpen(false);
    row.current?.focus();
  }

  function apply(): void {
    if (!usable) return;
    const text = valueOf(sats);
    const trimmed = note.trim();
    close();
    onApply({
      sats,
      ...(trimmed !== '' && { note: trimmed }),
      ...(price && text !== undefined && { value: { text, testValue: price.testValue, stale: price.stale } }),
    });
  }

  function applyOnEnter(event: KeyboardEvent): void {
    if (event.key === 'Enter') apply();
  }

  function remove(): void {
    close();
    setInput('');
    setKept(undefined);
    setNote('');
    onRemove();
  }

  return (
    <div className="passkey-receive-amount" data-testid="passkey-receive-amount">
      <button
        ref={row}
        type="button"
        className="passkey-row"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span className="passkey-row-tile">
          <GlassIcon path={GLASS_EDIT_ICON} />
        </span>
        <span className="min-w-0 flex-1 text-base font-medium">{t(asked ? 'Change amount' : SET_AMOUNT)}</span>
        <GlassIcon path="M6 9l6 6 6-6" className="passkey-turn h-5 w-5 shrink-0" />
      </button>
      <GlassReveal id={id} open={open} className="passkey-receive-form">
        <div className="passkey-receive-form-head">
          <label htmlFor={`${id}-amount`}>{t('Amount')}</label>
          {fiat && price ? (
            <div role="group" aria-label={t('Amount')} data-glass="segment">
              {(['btc', fiat.currency] as EntryUnit[]).map((item) => (
                <button key={item} type="button" aria-pressed={unit === item} onClick={() => switchUnit(item)}>
                  {item === 'btc' ? 'BTC' : item}
                </button>
              ))}
            </div>
          ) : (
            <span id={`${id}-unit`}>BTC</span>
          )}
        </div>
        <div className="passkey-receive-form-amount">
          <input
            id={`${id}-amount`}
            aria-describedby={price ? undefined : `${id}-unit`}
            className="wtk-amount"
            type="text"
            inputMode="decimal"
            maxLength={AMOUNT_LENGTH}
            autoComplete="off"
            placeholder="0"
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              setKept(undefined);
            }}
            onKeyDown={applyOnEnter}
          />
          {counter ? <span data-testid="passkey-receive-counter">{counter}</span> : null}
        </div>
        {price?.stale ? <p className="text-sm text-dfxGray-800">{t(PRICES_NOT_CURRENT)}</p> : null}
        {price?.testValue ? <p className="text-sm text-dfxGray-800">{t(TEST_VALUE_HINT)}</p> : null}
        <label htmlFor={`${id}-note`}>
          {t(PAYER_NOTE)} <span className="font-normal">({t('Optional').toLocaleLowerCase(locale)})</span>
        </label>
        <input
          id={`${id}-note`}
          type="text"
          maxLength={NOTE_LENGTH}
          autoComplete="off"
          placeholder={t(PAYER_NOTE_EXAMPLE)}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          onKeyDown={applyOnEnter}
        />
        <div className="passkey-receive-form-buttons">
          {asked ? (
            <button type="button" className="passkey-glass-button" onClick={remove}>
              {t('Remove')}
            </button>
          ) : null}
          <button type="button" data-glass="primary" className="text-white" disabled={!usable} onClick={apply}>
            {t('Apply')}
          </button>
        </div>
      </GlassReveal>
    </div>
  );
}
