import { useEffect, useRef, useState, type JSX, type ReactNode, type Ref } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { FitScreen } from '../wallet-trade-kit/fit-screen';
import { CheckIcon, ClockIcon } from '../wallet-trade-kit/trade-icons';
import { AmountCard, CardArrow, CardNote, FixedUnit, Segment } from '../wallet-trade-kit/trade-parts';
import { addressGroups, shortMiddle } from './passkey-bitcoin';
import { GlassIcon } from './passkey-glass/page-parts';

// The pages of a Bitcoin send in the glass design, built like Buy and Sell: the form with the cards "You send" and "To",
// the review and the result. They only show and collect; what a text pays, what an amount is worth, the fees and the
// payment stay with PasskeySendPanel (passkey-transfer.tsx).

export const CLIPBOARD_EMPTY = 'Clipboard is empty';
export const CLIPBOARD_REFUSED = 'Press and hold the field and choose Paste';
export const AMOUNT_MISSING = 'Enter an amount';
export const NO_BALANCE = 'You have no balance yet';

const SMALL_BUTTON =
  'passkey-send-small flex min-h-[44px] min-w-0 items-center justify-center gap-2 rounded-[12px] text-sm font-semibold';

export interface SendAmountField {
  inputRef: Ref<HTMLInputElement>;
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
  // Name of the field, already translated.
  label: string;
  // The address the payment goes to; empty until one was recognised.
  recognised: string;
  // The name of the contact the address belongs to, shown above it.
  contact?: ReactNode;
  // Takes a pasted or typed text over; the answer is `recognised`, or `error` (already translated).
  onEnter: (value: string) => void;
  // Whether a text is a whole address already: it is taken over while it is typed.
  isAddress: (value: string) => boolean;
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
  hint?: string;
  busy: boolean;
  onContinue: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const addressRef = useRef<HTMLInputElement>(null);
  const [entry, setEntry] = useState('');
  // The text the last answer (`address.error`) belongs to: leaving the field does not ask it again, and its error goes
  // with a new text.
  const [asked, setAsked] = useState<string>();
  const [clipboard, setClipboard] = useState<string>();
  // "Change" took the address away: its field comes back and gets the focus.
  const changing = useRef(false);
  const alive = useRef(true);
  // Raised by everything that changes the field: a clipboard answer still awaited then no longer counts.
  const turn = useRef(0);
  const held = useRef(false);
  held.current = address.checking || busy;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function enter(value: string): void {
    turn.current += 1;
    const text = value.trim();
    setEntry(text);
    setClipboard(undefined);
    if (text === '') return;
    setAsked(text);
    address.onEnter(text);
  }

  async function paste(): Promise<void> {
    const mine = ++turn.current;
    const text = await Promise.resolve()
      .then(() => navigator.clipboard.readText())
      .catch(() => undefined);
    if (!alive.current || mine !== turn.current || held.current) return;
    if (text !== undefined && text.trim() !== '') {
      enter(text);
      return;
    }
    setClipboard(text === undefined ? CLIPBOARD_REFUSED : CLIPBOARD_EMPTY);
    addressRef.current?.focus();
  }

  const open = address.recognised === '';
  useEffect(() => {
    if (open && changing.current) addressRef.current?.focus();
    changing.current = false;
  }, [open]);
  const amountNote =
    (amount.onReceive && t(NO_BALANCE)) ??
    amount.error ??
    (amount.missing && amount.value.trim() !== '' ? t(AMOUNT_MISSING) : undefined);
  const addressNote =
    (clipboard && t(clipboard)) ?? (entry !== '' && entry === asked && !address.checking ? address.error : undefined);
  // The button leads on only with an amount that can be sent and a recipient.
  const ready = !amount.missing && amount.error === undefined && !amount.onReceive && !open;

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
              ref={amount.inputRef}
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
            {open ? null : address.contact}
            {open ? (
              <>
                <input
                  ref={addressRef}
                  className="passkey-send-field"
                  type="text"
                  aria-label={address.label}
                  aria-describedby="passkey-send-address-note"
                  aria-invalid={addressNote !== undefined || undefined}
                  placeholder={address.label}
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
                    turn.current += 1;
                    setClipboard(undefined);
                    setAsked(undefined);
                    setEntry(event.target.value);
                    if (address.isAddress(event.target.value.trim())) enter(event.target.value);
                  }}
                  onPaste={(event) => {
                    event.preventDefault();
                    enter(event.clipboardData.getData('text'));
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') enter(entry);
                  }}
                  onBlur={() => {
                    // Leaving the empty field keeps what the clipboard button said.
                    if (entry !== '' && entry !== asked) enter(entry);
                  }}
                />
                {/* A press on these buttons leaves the focus in the field: leaving it starts the check of its text, which
                    disables them before the click arrives. */}
                <div className="grid grid-cols-2 gap-3" onMouseDown={(event) => event.preventDefault()}>
                  <button
                    type="button"
                    className={SMALL_BUTTON}
                    disabled={address.checking || busy}
                    onClick={() => void paste()}
                  >
                    <GlassIcon path="M9 4h6v3H9zM7 5H5v15h14V5h-2" className="h-5 w-5 shrink-0" />
                    {t('Paste')}
                  </button>
                  <button
                    type="button"
                    className={SMALL_BUTTON}
                    disabled={address.checking || busy}
                    onClick={address.onScan}
                  >
                    <GlassIcon
                      path="M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M7 12h10"
                      className="h-5 w-5 shrink-0"
                    />
                    {t('Scan')}
                  </button>
                </div>
              </>
            ) : (
              <div className="passkey-send-recognised" role="status">
                <span role="img" aria-label={t('Address recognised')}>
                  <CheckIcon />
                </span>
                <span
                  role="group"
                  aria-label={address.recognised}
                  className="wtk-mono"
                  data-whole={address.contact ? true : undefined}
                  data-testid="passkey-send-recipient"
                >
                  {/* Beside a contact's name the address stands in full. */}
                  {address.contact
                    ? addressGroups(address.recognised).join(' ')
                    : shortMiddle(address.recognised, 8, 8)}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    changing.current = true;
                    setEntry('');
                    setAsked(undefined);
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
          {hint ? <p className="wtk-micro">{hint}</p> : null}
          <button
            type="button"
            className="wtk-primary"
            disabled={busy || address.checking || !ready}
            aria-busy={busy || undefined}
            onClick={onContinue}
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
  contact,
}: {
  amount?: string;
  counter?: ReactNode;
  address: string;
  // The name of the contact the address belongs to, shown above it.
  contact?: ReactNode;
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
        {contact}
        <p role="group" aria-label={address} className="passkey-send-address wtk-mono" data-testid="passkey-review-to">
          {addressGroups(address).join(' ')}
        </p>
      </AmountCard>
    </>
  );
}

// Step 2: the cards, then what belongs to the payment (notices, the fee choice, the fee) and Confirm and send.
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

// One line of the facts. A value to copy stands in full below its label, an address in groups of four.
export interface SendFact {
  label: string;
  value: string;
  // The value in the other currency, already formatted.
  sub?: ReactNode;
  copy?: { label: string; copied: boolean; shown?: string; onCopy: () => void };
  testId?: string;
}

export function SendFacts({ facts }: { facts: SendFact[] }): JSX.Element {
  return (
    <dl className="passkey-send-facts">
      {facts.map(({ label, value, sub, copy, testId }) => (
        <div key={label} data-stacked={copy ? true : undefined}>
          <dt>{label}</dt>
          {copy ? (
            <dd>
              <span role="group" aria-label={value} className="wtk-mono" data-testid={testId}>
                {copy.shown ?? value}
              </span>
              <button type="button" className="wtk-copy" aria-label={copy.label} onClick={copy.onCopy}>
                <GlassIcon
                  path={copy.copied ? 'M5 12l5 5 9-10' : 'M9 9h10v10H9zM5 15V5h10'}
                  className="h-5 w-5 shrink-0"
                />
              </button>
            </dd>
          ) : (
            <dd>
              <span data-testid={testId}>{value}</span>
              {sub}
            </dd>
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
  openTitle,
  title,
  onItsWay = false,
  amount,
  counter,
  notice,
  facts,
  status,
  onDone,
}: {
  headingRef: Ref<HTMLHeadingElement>;
  headingId?: string;
  // The title of a payment whose outcome is open (sentNotFinal of passkey-submit.ts), or that is being or was
  // cancelled: it shows without the check mark.
  openTitle?: string;
  // The translated heading of an incoming payment; absent: Payment sent.
  title?: string;
  // An incoming payment the network has not confirmed yet: a clock in the place of the check.
  onItsWay?: boolean;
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
          {openTitle === undefined ? (
            <span className="wtk-done-check">
              {onItsWay ? <ClockIcon /> : <CheckIcon size={24} strokeWidth={2.4} />}
            </span>
          ) : null}
          <h2 ref={headingRef} id={headingId} tabIndex={-1} className="text-base font-semibold focus:outline-none">
            <span role="status">{openTitle ?? title ?? translate('screens/home', 'Payment sent')}</span>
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
