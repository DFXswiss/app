import { FormEvent, useId, useState, type JSX } from 'react';
import { Modal } from 'src/components/modal';
import { useSettingsContext } from 'src/contexts/settings.context';
import {
  ONBOARDING_FEE_MAX_AMOUNT,
  ONBOARDING_FEE_MIN_AMOUNT,
  parseOnboardingFeeAmount,
} from 'src/util/onboarding-fee.util';
import { formatChf as formatSwissNumber } from 'src/util/utils';
import { INPUT, LABEL, PRIMARY_BUTTON } from './partner-ui';

// What the dialog opens with: the address of a listed customer (and the fee it has) or nothing for an address the
// partner types. `id` changes with every opening, so a new opening starts with fresh fields.
export interface AssignTarget {
  id: number;
  address: string;
  amount?: number;
}

interface OnboardingFeeAssignDialogProps {
  target?: AssignTarget;
  isSaving: boolean;
  // The API's refusal of the last attempt; the dialog stays open with the fields as they were.
  error?: string;
  // The API attributes the customer to the caller's referral code (partnerOnboardingFeeAttributesToCaller).
  attributesToCaller: boolean;
  onClose: () => void;
  onSubmit: (address: string, amount: number) => void;
}

// Assigns the onboarding fee of one customer: the wallet address and one whole CHF amount, nothing else. Both fields
// are checked before anything is sent; the button stays disabled while they are not valid or a request runs, so
// neither a double click nor Enter sends a second request.
export function OnboardingFeeAssignDialog({
  target,
  isSaving,
  error,
  attributesToCaller,
  onClose,
  onSubmit,
}: OnboardingFeeAssignDialogProps): JSX.Element {
  const { translate } = useSettingsContext();

  return (
    <Modal
      variant="dialog"
      isOpen={!!target}
      onClose={onClose}
      closable={!isSaving}
      maxWidthClass="max-w-md"
      label={translate('screens/partner', 'Assign onboarding fee')}
      title={
        <h2 className="text-lg font-semibold text-dfxBlue-800">
          {translate('screens/partner', 'Assign onboarding fee')}
        </h2>
      }
    >
      {target && (
        <AssignForm
          key={target.id}
          target={target}
          isSaving={isSaving}
          error={error}
          attributesToCaller={attributesToCaller}
          onSubmit={onSubmit}
        />
      )}
    </Modal>
  );
}

function AssignForm({
  target,
  isSaving,
  error,
  attributesToCaller,
  onSubmit,
}: Omit<OnboardingFeeAssignDialogProps, 'target' | 'onClose'> & { target: AssignTarget }): JSX.Element {
  const { translate, translateError } = useSettingsContext();
  const fieldId = useId();

  const [address, setAddress] = useState(target.address);
  const [amount, setAmount] = useState(target.amount != null ? String(target.amount) : '');
  const [addressTouched, setAddressTouched] = useState(false);
  const [amountTouched, setAmountTouched] = useState(false);

  // A customer from the list comes with the address: the amount is what the partner types next, so it has the focus.
  const startsWithAmount = !!target.address;

  const trimmedAddress = address.trim();
  const parsedAmount = parseOnboardingFeeAmount(amount);
  const addressError = trimmedAddress ? undefined : translateError('required');
  const amountError = !amount.trim()
    ? translateError('required')
    : parsedAmount === undefined
      ? rangeSentence()
      : undefined;
  const canSubmit = !addressError && parsedAmount !== undefined && !isSaving;

  // Both bounds come from the shared constants, so the sentence cannot drift from the rule that enforces them.
  function rangeSentence(): string {
    return translate('screens/partner', 'Enter a whole CHF amount between {{min}} and {{max}}.', {
      min: formatSwissNumber(ONBOARDING_FEE_MIN_AMOUNT),
      max: formatSwissNumber(ONBOARDING_FEE_MAX_AMOUNT),
    });
  }

  function submit(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault();
    setAddressTouched(true);
    setAmountTouched(true);
    if (addressError || parsedAmount === undefined || isSaving) return;
    onSubmit(trimmedAddress, parsedAmount);
  }

  const showAddressError = addressTouched && !!addressError;
  const showAmountError = amountTouched && !!amountError;

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-5 px-5 pb-5 pt-1 text-left">
      {startsWithAmount ? (
        // The address of a listed customer is shown in full, wrapped, and not editable: the partner confirms the fee
        // for exactly this customer, also on a phone where a one-line field would hide the end of the address.
        <div className="flex flex-col gap-1.5">
          <span id={`${fieldId}-address-label`} className={LABEL}>
            {translate('screens/partner', 'Customer address')}
          </span>
          <p
            aria-labelledby={`${fieldId}-address-label`}
            className="break-all rounded-md bg-dfxGray-300 px-3 py-2 font-mono text-sm text-dfxBlue-800"
          >
            {target.address}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${fieldId}-address`} className={LABEL}>
            {translate('screens/partner', 'Customer address')}
          </label>
          {/* 16px on a phone, so the browser does not zoom into the field when it takes the focus. */}
          <input
            autoFocus
            id={`${fieldId}-address`}
            type="text"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            className={`${INPUT} font-mono md:text-sm`}
            value={address}
            disabled={isSaving}
            aria-invalid={showAddressError}
            aria-describedby={showAddressError ? `${fieldId}-address-error` : undefined}
            onChange={(e) => setAddress(e.target.value)}
            onBlur={() => setAddressTouched(true)}
          />
          {showAddressError && (
            <p id={`${fieldId}-address-error`} className="text-sm text-dfxRed-100">
              {addressError}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${fieldId}-amount`} className={LABEL}>
          {translate('screens/partner', 'Onboarding fee (CHF)')}
        </label>
        <div className="relative">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm font-semibold text-dfxGray-800"
          >
            CHF
          </span>
          {/* A text field, not type="number": the browser reports a partly typed number such as "1." as an empty
              value, which would show "required" instead of the range sentence. */}
          <input
            autoFocus={startsWithAmount}
            id={`${fieldId}-amount`}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            className={`${INPUT} pl-14 tabular-nums`}
            value={amount}
            disabled={isSaving}
            aria-invalid={showAmountError}
            aria-describedby={`${fieldId}-amount-hint`}
            onChange={(e) => setAmount(e.target.value)}
            onBlur={() => setAmountTouched(true)}
          />
        </div>
        <p
          id={`${fieldId}-amount-hint`}
          className={`text-sm ${showAmountError ? 'text-dfxRed-100' : 'text-dfxGray-800'}`}
        >
          {showAmountError ? amountError : rangeSentence()}
        </p>
      </div>

      {attributesToCaller && (
        <p className="rounded-md bg-dfxBlue-100 px-3 py-2 text-sm text-dfxBlue-800">
          {translate('screens/partner', 'The customer is attributed to your referral code.')}
        </p>
      )}

      {error && (
        <p role="alert" className="rounded-md border border-dfxRed-100 px-3 py-2 text-sm text-dfxRed-100">
          {error}
        </p>
      )}

      <button type="submit" className={`${PRIMARY_BUTTON} w-full`} disabled={!canSubmit}>
        {isSaving ? translate('screens/partner', 'Assigning…') : translate('screens/partner', 'Assign')}
      </button>
    </form>
  );
}
