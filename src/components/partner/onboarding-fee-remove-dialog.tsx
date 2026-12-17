import { FormEvent, useId, useState, type JSX } from 'react';
import { Modal } from 'src/components/modal';
import { useSettingsContext } from 'src/contexts/settings.context';
import { INPUT, LABEL, PRIMARY_BUTTON, SECONDARY_BUTTON } from './partner-ui';

// What the dialog opens with: the address of a listed customer, or an empty address the partner types first (a
// customer the list does not show, or a caller without the list). `id` changes with every opening.
export interface RemoveTarget {
  id: number;
  address: string;
}

interface OnboardingFeeRemoveDialogProps {
  target?: RemoveTarget;
  isSaving: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: (address: string) => void;
}

// Removes the onboarding fee of one customer, never in one step: the removal is asked once more with the address
// spelled out, Cancel is focused first, and only the Remove button of that question sends the request. Enter in the
// address field only leads to the question.
export function OnboardingFeeRemoveDialog({
  target,
  isSaving,
  error,
  onClose,
  onConfirm,
}: OnboardingFeeRemoveDialogProps): JSX.Element {
  const { translate } = useSettingsContext();

  return (
    <Modal
      variant="dialog"
      isOpen={!!target}
      onClose={onClose}
      closable={!isSaving}
      maxWidthClass="max-w-md"
      label={translate('screens/partner', 'Remove onboarding fee')}
      title={
        <h2 className="text-lg font-semibold text-dfxBlue-800">
          {translate('screens/partner', 'Remove onboarding fee')}
        </h2>
      }
    >
      {target && (
        <RemoveContent
          key={target.id}
          initialAddress={target.address}
          isSaving={isSaving}
          error={error}
          onCancel={onClose}
          onConfirm={onConfirm}
        />
      )}
    </Modal>
  );
}

function RemoveContent({
  initialAddress,
  isSaving,
  error,
  onCancel,
  onConfirm,
}: {
  initialAddress: string;
  isSaving: boolean;
  error?: string;
  onCancel: () => void;
  onConfirm: (address: string) => void;
}): JSX.Element {
  const { translate, translateError } = useSettingsContext();
  const fieldId = useId();

  const [address, setAddress] = useState(initialAddress);
  const [touched, setTouched] = useState(false);
  // The safe choice has the focus (autoFocus): the address field while it is typed, then Cancel in the question.
  const [confirmAddress, setConfirmAddress] = useState(initialAddress.trim() || undefined);

  const trimmed = address.trim();
  const showError = touched && !trimmed;

  function next(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault();
    setTouched(true);
    if (trimmed) setConfirmAddress(trimmed);
  }

  if (!confirmAddress)
    return (
      <form noValidate onSubmit={next} className="flex flex-col gap-5 px-5 pb-5 pt-1 text-left">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${fieldId}-address`} className={LABEL}>
            {translate('screens/partner', 'Customer address')}
          </label>
          <input
            autoFocus
            id={`${fieldId}-address`}
            type="text"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            className={`${INPUT} font-mono md:text-sm`}
            value={address}
            aria-invalid={showError}
            aria-describedby={showError ? `${fieldId}-address-error` : undefined}
            onChange={(e) => setAddress(e.target.value)}
            onBlur={() => setTouched(true)}
          />
          {showError && (
            <p id={`${fieldId}-address-error`} className="text-sm text-dfxRed-100">
              {translateError('required')}
            </p>
          )}
        </div>
        <button type="submit" className={`${PRIMARY_BUTTON} w-full`} disabled={!trimmed}>
          {translate('general/actions', 'Continue')}
        </button>
      </form>
    );

  return (
    <div className="flex flex-col gap-4 px-5 pb-5 pt-1 text-left">
      <p className="break-all text-base text-dfxBlue-800">
        {translate('screens/partner', 'Remove the onboarding fee of {{address}}?', { address: confirmAddress })}
      </p>
      <p className="text-sm text-dfxGray-800">
        {translate('screens/partner', 'Only the fee is removed. The attribution to a referral code stays.')}
      </p>

      {error && (
        <p role="alert" className="rounded-md border border-dfxRed-100 px-3 py-2 text-sm text-dfxRed-100">
          {error}
        </p>
      )}

      {/* Buttons, not a form: no key press in the question sends the removal by itself. */}
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button autoFocus type="button" className={SECONDARY_BUTTON} disabled={isSaving} onClick={onCancel}>
          {translate('general/actions', 'Cancel')}
        </button>
        <button type="button" className={PRIMARY_BUTTON} disabled={isSaving} onClick={() => onConfirm(confirmAddress)}>
          {isSaving ? translate('screens/partner', 'Removing…') : translate('screens/partner', 'Remove')}
        </button>
      </div>
    </div>
  );
}
