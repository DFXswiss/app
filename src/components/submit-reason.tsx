import type { JSX } from 'react';
import { FieldErrors } from 'react-hook-form';
import { useSettingsContext } from 'src/contexts/settings.context';

interface SubmitReasonProps {
  /** `formState.isSubmitted` of react-hook-form: true once the customer tried to submit (click, Enter or Space). */
  readonly isSubmitted: boolean;
  /** `formState.errors` of react-hook-form. */
  readonly errors: FieldErrors;
}

/**
 * Says why a form was not sent. The submit button of such a form stays enabled and submits through
 * `handleSubmit(onSubmit)`, so react-hook-form validates every field and each invalid field shows its error; this hint
 * is announced to screen readers (`role="alert"`) for as long as a submit attempt left errors.
 */
export function SubmitReason({ isSubmitted, errors }: SubmitReasonProps): JSX.Element | null {
  const { translate } = useSettingsContext();

  if (!isSubmitted || !Object.keys(errors).length) return null;

  return (
    <p role="alert" className="w-full text-sm text-center text-dfxRed-100">
      {translate('general/errors', 'Please complete the marked fields.')}
    </p>
  );
}
