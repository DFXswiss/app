import { useSessionContext } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner, StyledVerticalStack } from '@dfx.swiss/react-components';
import { useEffect, useState } from 'react';
import { ErrorHint } from 'src/components/error-hint';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useMailPreference } from 'src/hooks/mail-preference.hook';

// Settings switch for optional e-mails. A newsletter's "Unsubscribe from all emails" button turns it off; the
// customer turns it back on here.
export function OptionalMailsSetting(): JSX.Element {
  const { translate } = useSettingsContext();
  const { isLoggedIn } = useSessionContext();
  const { getMailPreference, setMailPreference } = useMailPreference();

  const [optionalMails, setOptionalMails] = useState<boolean>();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!isLoggedIn) return;

    getMailPreference()
      .then((preference) => setOptionalMails(preference.optionalMails))
      .catch((e: Error) => setError(e.message));
  }, [isLoggedIn]);

  function onChange(value: boolean): void {
    setIsSaving(true);
    setError(undefined);
    setMailPreference(value)
      .then((preference) => setOptionalMails(preference.optionalMails))
      .catch((e: Error) => setError(e.message))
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
            disabled={isSaving}
            onChange={(e) => onChange(e.target.checked)}
          />
          {translate('screens/settings', 'Optional e-mails (newsletters, announcements, invitations)')}
        </label>
      )}
      <p className="text-dfxGray-700 text-sm text-center">
        {translate(
          'screens/settings',
          'E-mails about your transactions, KYC and security, and legally required notices are always sent.',
        )}
      </p>
      {error && <ErrorHint message={error} />}
    </StyledVerticalStack>
  );
}
