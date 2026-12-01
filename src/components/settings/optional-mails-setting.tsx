import { useSessionContext } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner, StyledVerticalStack } from '@dfx.swiss/react-components';
import { useEffect, useId, useState } from 'react';
import { ErrorHint } from 'src/components/error-hint';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useMailPreference } from 'src/hooks/mail-preference.hook';

export const OPTIONAL_MAILS_LABEL = 'Optional e-mails (newsletters, marketing, announcements, community invitations)';
export const MANDATORY_MAILS_NOTE =
  'E-mails about your transactions and payouts, KYC and compliance, login and security, and legally required notices are always sent.';
export const LOAD_ERROR = 'Your e-mail setting could not be loaded.';
export const SAVE_ERROR = 'Your e-mail setting could not be saved.';

// Settings switch for optional e-mails. A newsletter's "Unsubscribe from all emails" button turns it off; the
// customer turns it back on here.
export function OptionalMailsSetting(): JSX.Element {
  const { translate } = useSettingsContext();
  const { isLoggedIn } = useSessionContext();
  const { getMailPreference, setMailPreference } = useMailPreference();
  const noteId = useId();

  const [optionalMails, setOptionalMails] = useState<boolean>();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string>();

  // an error without a message must still be shown, otherwise the spinner stays or the failure goes unnoticed
  function errorMessage(e: unknown, fallback: string): string {
    const message = (e as { message?: unknown } | undefined)?.message;
    return typeof message === 'string' && message.trim() ? message : translate('screens/settings', fallback);
  }

  useEffect(() => {
    if (!isLoggedIn) return;

    getMailPreference()
      .then((preference) => setOptionalMails(preference.optionalMails))
      .catch((e: unknown) => setError(errorMessage(e, LOAD_ERROR)));
  }, [isLoggedIn]);

  function onChange(value: boolean): void {
    // the checkbox stays focusable while saving (aria-disabled), so a change during a save is ignored here
    if (isSaving) return;

    setIsSaving(true);
    setError(undefined);
    setMailPreference(value)
      .then((preference) => setOptionalMails(preference.optionalMails))
      .catch((e: unknown) => setError(errorMessage(e, SAVE_ERROR)))
      .finally(() => setIsSaving(false));
  }

  return (
    <StyledVerticalStack full gap={2}>
      <h2 className="text-dfxGray-800 font-semibold text-base text-center">
        {translate('screens/settings', 'E-mails')}
      </h2>
      {optionalMails === undefined ? (
        !error && <StyledLoadingSpinner size={SpinnerSize.SM} />
      ) : (
        <label className="flex items-center gap-3 text-dfxBlue-800 text-sm cursor-pointer">
          <input
            type="checkbox"
            className="h-4 w-4 shrink-0"
            checked={optionalMails}
            aria-describedby={noteId}
            aria-disabled={isSaving}
            aria-busy={isSaving}
            onChange={(e) => onChange(e.target.checked)}
          />
          {translate('screens/settings', OPTIONAL_MAILS_LABEL)}
        </label>
      )}
      <p id={noteId} className="text-dfxGray-700 text-sm text-center">
        {translate('screens/settings', MANDATORY_MAILS_NOTE)}
      </p>
      {/* live region: exists before an error appears, so screen readers announce it */}
      <div role="alert" className="w-full">
        {error && <ErrorHint message={error} />}
      </div>
    </StyledVerticalStack>
  );
}
