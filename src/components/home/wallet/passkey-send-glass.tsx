import { useEffect, useRef, useState, type JSX, type ReactNode, type RefObject } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { FitScreen } from '../wallet-trade-kit/fit-screen';
import { CheckIcon } from '../wallet-trade-kit/trade-icons';
import { AmountCard, CardArrow, CardNote, FixedUnit, Segment } from '../wallet-trade-kit/trade-parts';
import { addressGroups, shortMiddle } from './passkey-bitcoin';

// The pages of a Bitcoin send in the glass design, built like Buy and Sell: the form with the cards "You send" and "To",
// the review and the result. They only show and collect; what a text pays, what an amount is worth, the fees and the
// payment stay with PasskeySendPanel (passkey-transfer.tsx).

export const CLIPBOARD_EMPTY = 'Clipboard is empty';
export const CLIPBOARD_REFUSED = 'Press and hold the field and choose Paste';
export const AMOUNT_MISSING = 'Enter an amount';
export const ADDRESS_MISSING = 'Enter an address';
export const OVER_BALANCE = "You don't have that much available";
export const NO_BALANCE = 'You have no balance yet';

const SMALL_BUTTON =
  'passkey-send-small flex min-h-[44px] min-w-0 items-center justify-center gap-2 rounded-[12px] text-sm font-semibold';

function Icon({ path }: { path: string }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

export interface SendAmountField {
  value: string;
  onChange: (value: string) => void;
  // Name of the field, already translated ("Amount (BTC)").
  label: string;
  // The symbol of the unit the amount is typed in, and the units to choose from (none: no choice).
  unit: string;
  units: { value: string; label: string; ready: boolean }[];
  onUnit: (unit: string) => void;
  // Why the amount cannot be sent, already translated; `missing`: there is no amount yet.
  error?: string;
  missing: boolean;
  // The value in the other currency with its marks, and the balance, already translated.
  counter?: ReactNode;
  available?: string;
  max: boolean;
  onMax: () => void;
  // Only while the wallet holds nothing: leads to Receive, in the place of "Send everything".
  onReceive?: () => void;
}

export interface SendAddressField {
  // The address the payment goes to; empty until one was recognised.
  recognised: string;
  // Takes a pasted or typed text over; the answer is `recognised`, or `error` (already translated).
  onEnter: (value: string) => void;
  error?: string;
  checking: boolean;
  onChange: () => void;
  onScan: () => void;
}

// Step 1: the amount and the recipient. `busy`: the review is on its way.
export function PasskeySendForm({
  amount,
  address,
  notices,
  hint,
  busy,
  onContinue,
}: {
  amount: SendAmountField;
  address: SendAddressField;
  notices?: ReactNode;
  // One quiet line above the button.
  hint: string;
  busy: boolean;
  onContinue: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const amountRef = useRef<HTMLInputElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const [entry, setEntry] = useState('');
  // The text the last answer (`address.error`) belongs to: leaving the field does not ask it again, and its error goes
  // with a new text.
  const [asked, setAsked] = useState<string>();
  const [clipboard, setClipboard] = useState<string>();
  // Continue was pressed: from then on a missing value is named.
  const [checked, setChecked] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function enter(value: string): void {
    const text = value.trim();
    setEntry(text);
    setClipboard(undefined);
    if (text === '') return;
    setAsked(text);
    address.onEnter(text);
  }

  async function paste(): Promise<void> {
    const text = await Promise.resolve()
      .then(() => navigator.clipboard.readText())
      .catch(() => undefined);
    if (!alive.current) return;
    if (text !== undefined && text.trim() !== '') {
      enter(text);
      return;
    }
    setClipboard(text === undefined ? CLIPBOARD_REFUSED : CLIPBOARD_EMPTY);
    addressRef.current?.focus();
  }

  const open = address.recognised === '';
  const amountNote =
    (amount.onReceive && t(NO_BALANCE)) ??
    amount.error ??
    (amount.missing && (checked || amount.value.trim() !== '') ? t(AMOUNT_MISSING) : undefined);
  const addressNote =
    (clipboard && t(clipboard)) ??
    (entry !== '' && entry === asked && !address.checking ? address.error : undefined) ??
    (open && checked && entry === '' ? t(ADDRESS_MISSING) : undefined);

  function next(): void {
    setChecked(true);
    if (amount.missing || amount.error !== undefined || amount.onReceive) amountRef.current?.focus();
    else if (open) {
      // A typed text that was not taken over yet; the answer decides whether the button leads on.
      enter(entry);
      addressRef.current?.focus();
    } else onContinue();
  }

  return (
    <FitScreen
      testId="passkey-send-form"
      main={
        <AmountCard
          label={t('You send')}
          labelId="passkey-send-amount-label"
          note={<CardNote id="passkey-send-amount-note" text={amountNote} />}
          testId="passkey-send-amount"
        >
          <div className="wtk-amount-row">
            <input
              ref={amountRef}
              className="wtk-amount"
              data-fit-text
              type="text"
              inputMode={amount.unit === 'sats' ? 'numeric' : 'decimal'}
              autoComplete="off"
              aria-label={amount.label}
              aria-describedby="passkey-send-amount-note"
              aria-invalid={amountNote !== undefined || undefined}
              placeholder="0"
              disabled={busy}
              value={amount.value}
              onChange={(event) => amount.onChange(event.target.value)}
            />
            <FixedUnit symbol={amount.unit} name={amount.unit} />
          </div>
          {amount.units.length > 0 ? (
            <Segment
              label={t('Enter the amount in')}
              options={amount.units.map(({ value, label }) => ({ value, label, symbol: value }))}
              value={amount.unit}
              disabled={busy || amount.units.some(({ ready }) => !ready)}
              onChange={amount.onUnit}
              testId="passkey-send-unit"
            />
          ) : null}
          <div className="passkey-send-balance">
            <div>
              {amount.counter}
              {amount.available !== undefined && !amount.onReceive ? (
                <p data-testid="passkey-send-available">{amount.available}</p>
              ) : null}
            </div>
            {amount.onReceive ? (
              <button
                type="button"
                className="min-h-[44px] flex-none text-sm font-semibold text-dfxBlue-800 underline"
                onClick={amount.onReceive}
              >
                {t('Receive or buy')}
              </button>
            ) : (
              <button
                type="button"
                className={`${SMALL_BUTTON} px-3`}
                aria-pressed={amount.max}
                disabled={busy}
                onClick={amount.onMax}
              >
                {t('Send everything')}
              </button>
            )}
          </div>
        </AmountCard>
      }
      side={
        <>
          <CardArrow />
          <AmountCard
            label={t('To')}
            labelId="passkey-send-address-label"
            note={<CardNote id="passkey-send-address-note" text={addressNote} />}
            testId="passkey-send-to"
          >
            {open ? (
              <>
                <input
                  ref={addressRef}
                  className="passkey-send-field"
                  type="text"
                  aria-label={t('Bitcoin address')}
                  aria-describedby="passkey-send-address-note"
                  aria-invalid={addressNote !== undefined || undefined}
                  placeholder={t('Bitcoin address')}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  data-1p-ignore="true"
                  data-lpignore="true"
                  data-form-type="other"
                  disabled={address.checking || busy}
                  value={entry}
                  onChange={(event) => {
                    setClipboard(undefined);
                    setAsked(undefined);
                    setEntry(event.target.value);
                  }}
                  onPaste={(event) => {
                    event.preventDefault();
                    enter(event.clipboardData.getData('text'));
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') enter(entry);
                  }}
                  onBlur={() => {
                    if (entry !== asked) enter(entry);
                  }}
                />
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    className={SMALL_BUTTON}
                    disabled={address.checking || busy}
                    onClick={() => void paste()}
                  >
                    <Icon path="M9 4h6v3H9zM7 5H5v15h14V5h-2" />
                    {t('Paste')}
                  </button>
                  <button
                    type="button"
                    className={SMALL_BUTTON}
                    disabled={address.checking || busy}
                    onClick={address.onScan}
                  >
                    <Icon path="M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M7 12h10" />
                    {t('Scan')}
                  </button>
                </div>
              </>
            ) : (
              <div className="passkey-send-recognised">
                <span role="img" aria-label={t('Address recognised')}>
                  <CheckIcon />
                </span>
                <span
                  role="group"
                  aria-label={address.recognised}
                  className="wtk-mono"
                  data-testid="passkey-send-recipient"
                >
                  {shortMiddle(address.recognised, 8, 8)}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEntry('');
                    setAsked(undefined);
                    setChecked(false);
                    address.onChange();
                  }}
                >
                  {t('Change')}
                </button>
              </div>
            )}
          </AmountCard>
          {notices}
        </>
      }
      actions={
        <>
          <p className="wtk-micro wtk-optional">{hint}</p>
          <button
            type="button"
            className="wtk-primary"
            disabled={busy || address.checking}
            aria-busy={busy || undefined}
            onClick={next}
          >
            {t('Continue to review')}
          </button>
        </>
      }
    />
  );
}

// The two cards on top of the review: what is sent and to whom, the address in full.
export function SendReviewCards({
  amount,
  counter,
  address,
}: {
  amount?: string;
  counter?: ReactNode;
  address: string;
}): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <>
      {amount !== undefined ? (
        <AmountCard label={translate('screens/home', 'You send')} labelId="passkey-review-amount-label">
          <p className="wtk-amount" data-fit-text data-testid="passkey-review-amount">
            {amount}
          </p>
          {counter}
        </AmountCard>
      ) : null}
      <AmountCard label={translate('screens/home', 'To')} labelId="passkey-review-to-label">
        <p className="passkey-send-address wtk-mono" aria-label={address} data-testid="passkey-review-to">
          {addressGroups(address).join(' ')}
        </p>
      </AmountCard>
    </>
  );
}

// Step 2: the cards, then what belongs to the payment (notices, the fee choice, the total) and Confirm and send.
export function SendReviewScreen({
  heading,
  cards,
  children,
  actions,
}: {
  heading: ReactNode;
  cards: ReactNode;
  children: ReactNode;
  actions: ReactNode;
}): JSX.Element {
  return (
    <FitScreen
      testId="passkey-send-review"
      main={
        <>
          {heading}
          {cards}
        </>
      }
      side={children}
      actions={actions}
    />
  );
}

// One line of the facts; a value to copy shows short, its button copies it whole.
export interface SendFact {
  label: string;
  value: string;
  copy?: { label: string; copied: boolean; onCopy: () => void };
  testId?: string;
}

export function SendFacts({ facts, total = false }: { facts: SendFact[]; total?: boolean }): JSX.Element {
  return (
    <dl className="passkey-send-facts" data-total={total || undefined}>
      {facts.map(({ label, value, copy, testId }) => (
        <div key={label}>
          <dt>{label}</dt>
          {copy ? (
            <dd>
              <span role="group" aria-label={value} className="wtk-mono" data-testid={testId}>
                {shortMiddle(value, 8, 8)}
              </span>
              <button type="button" className="wtk-copy" aria-label={copy.label} onClick={copy.onCopy}>
                <Icon path={copy.copied ? 'M5 12l5 5 9-10' : 'M9 9h10v10H9zM5 15V5h10'} />
              </button>
            </dd>
          ) : (
            <dd data-testid={testId}>{value}</dd>
          )}
        </div>
      ))}
    </dl>
  );
}

// The result: the check mark, the heading (it takes the focus), the amount and the facts of the payment.
export function SendDoneScreen({
  headingRef,
  headingId,
  amount,
  counter,
  notice,
  facts,
  status,
  onDone,
}: {
  headingRef: RefObject<HTMLHeadingElement | null>;
  headingId?: string;
  amount: string;
  counter?: ReactNode;
  notice?: ReactNode;
  facts: SendFact[];
  // The line that says what was copied.
  status: ReactNode;
  onDone: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <FitScreen
      testId="passkey-send-done"
      main={
        <div className="wtk-done">
          <span className="wtk-done-check">
            <CheckIcon size={24} strokeWidth={2.4} />
          </span>
          <h2 ref={headingRef} id={headingId} tabIndex={-1} className="text-base font-semibold focus:outline-none">
            <span role="status">{translate('screens/home', 'Payment sent')}</span>
          </h2>
          <div>
            <p className="wtk-done-amount" data-fit-text data-testid="passkey-send-done-amount">
              {amount}
            </p>
            {counter}
          </div>
          {notice}
        </div>
      }
      side={
        <>
          <SendFacts facts={facts} />
          {status}
        </>
      }
      actions={
        <button type="button" className="wtk-primary" onClick={onDone}>
          {translate('screens/home', 'Done')}
        </button>
      }
    />
  );
}
