import type { JSX, PropsWithChildren } from 'react';

interface SubmitReasonProps {
  /** True while the submit button inside is disabled because the form is invalid. */
  readonly disabled: boolean;
  /** Validates the form so that every invalid field shows its error, e.g. `() => trigger()` of react-hook-form. */
  readonly onDisabledClick: () => void;
}

/**
 * Wraps the submit button of a form that stays disabled while the form is invalid. A disabled button receives no
 * click, so the disabled button lets the pointer through to this wrapper, and a click on it validates the form: each
 * invalid field then names why the form cannot be sent, instead of a button that silently does nothing.
 */
export function SubmitReason({
  disabled,
  onDisabledClick,
  children,
}: PropsWithChildren<SubmitReasonProps>): JSX.Element {
  return (
    <div
      className={disabled ? 'w-full cursor-not-allowed [&_button:disabled]:pointer-events-none' : 'w-full'}
      data-testid="submit-reason"
      onClick={disabled ? onDisabledClick : undefined}
    >
      {children}
    </div>
  );
}
