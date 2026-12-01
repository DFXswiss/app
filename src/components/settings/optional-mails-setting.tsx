import { useSessionContext } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner, StyledVerticalStack } from '@dfx.swiss/react-components';
import { useEffect, useId, useState } from 'react';
import { ErrorHint } from 'src/components/error-hint';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useMailPreference } from 'src/hooks/mail-preference.hook';

export const OPTIONAL_MAILS_TITLE = 'Emails';
export const OPTIONAL_MAILS_LABEL = 'Optional emails (newsletters, marketing, announcements, community invitations)';
export const MANDATORY_MAILS_NOTE =
  'Emails about your transactions and payouts, KYC and compliance, login and security, and legally required notices are always sent.';
export const LOAD_ERROR = 'Your email setting could not be loaded.';
export const SAVE_ERROR = 'Your email setting could not be saved.';

const SECTION = 'screens/settings';
const FALLBACK_ERROR: Record<ErrorKind, string> = { load: LOAD_ERROR, save: SAVE_ERROR };

type ErrorKind = 'load' | 'save';

// the kind of failure and the API's own message, if it sent a usable one; the text is chosen at render, so a
// fallback follows a language change made on the same screen
interface MailPreferenceError {
  kind: ErrorKind;
  message?: string;
}

function toError(kind: ErrorKind, e: unknown): MailPreferenceError {
  const message = (e as { message?: unknown } | undefined)?.message;
  return { kind, message: typeof message === 'string' && message.trim() ? message : undefined };
}

// Settings switch for optional e-mails. A newsletter's "Unsubscribe from all emails" button turns it off; the
// customer turns it back on here.
export function OptionalMailsSetting(): JSX.Element {
  const { translate } = useSettingsContext();
  const { isLoggedIn } = useSessionContext();
  const { getMailPreference, setMailPreference } = useMailPreference();
  const noteId = useId();

  const [optionalMails, setOptionalMails] = useState<boolean>();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<MailPreferenceError>();

  useEffect(() => {
    if (!isLoggedIn) return;

    getMailPreference()
      .then((preference) => setOptionalMails(preference.optionalMails))
      .catch((e: unknown) => setError(toError('load', e)));
  }, [isLoggedIn]);

  function onChange(value: boolean): void {
    // the checkbox stays focusable while saving (aria-disabled), so a change during a save is ignored here
    if (isSaving) return;

    setIsSaving(true);
    setError(undefined);
    setMailPreference(value)
      .then((preference) => setOptionalMails(preference.optionalMails))
      .catch((e: unknown) => setError(toError('save', e)))
      .finally(() => setIsSaving(false));
  }

  return (
    <StyledVerticalStack full gap={2}>
      <h2 className="text-dfxGray-800 font-semibold text-base text-center">{translate(SECTION, OPTIONAL_MAILS_TITLE)}</h2>
      {optionalMails === undefined ? (
        !error && <StyledLoadingSpinner size={SpinnerSize.SM} />
      ) : (
        <div className="flex items-center gap-3">
          <label
            className={`flex items-center gap-3 text-dfxBlue-800 text-sm ${
              isSaving ? 'opacity-60 cursor-wait' : 'cursor-pointer'
            }`}
          >
            <input
              type="checkbox"
              className="h-4 w-4 shrink-0"
              checked={optionalMails}
              aria-describedby={noteId}
              aria-disabled={isSaving}
              aria-busy={isSaving}
              onChange={(e) => onChange(e.target.checked)}
            />
            {translate(SECTION, OPTIONAL_MAILS_LABEL)}
          </label>
          {isSaving && (
            <span data-testid="optional-mails-saving" aria-hidden="true">
              <StyledLoadingSpinner size={SpinnerSize.SM} />
            </span>
          )}
        </div>
      )}
      <p id={noteId} className="text-dfxGray-700 text-sm text-center">
        {translate(SECTION, MANDATORY_MAILS_NOTE)}
      </p>
      {/* live region: exists before an error appears, so screen readers announce it */}
      <div role="alert" className="w-full">
        {error && <ErrorHint message={error.message ?? translate(SECTION, FALLBACK_ERROR[error.kind])} />}
      </div>
    </StyledVerticalStack>
  );
}
