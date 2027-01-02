import { useSessionContext } from '@dfx.swiss/react';
import { useEffect, useState } from 'react';
import { useMailPreference } from './mail-preference.hook';
import { useReportDisplayedError } from './report-displayed-error.hook';

export const OPTIONAL_MAILS_TITLE = 'Emails';
export const OPTIONAL_MAILS_LABEL = 'Optional emails (newsletters, marketing, announcements, community invitations)';
export const MANDATORY_MAILS_NOTE =
  'Emails about your transactions and payouts, KYC and compliance, login and security, and legally required notices are always sent.';
export const LOAD_ERROR = 'Your email setting could not be loaded.';
export const SAVE_ERROR = 'Your email setting could not be saved.';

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

interface OptionalMails {
  /** undefined until the first read has ended, and after it where that failed */
  optionalMails?: boolean;
  isSaving: boolean;
  /** the API's own message of the last failure */
  message?: string;
  /** the untranslated text of a failure the API sent no message for */
  fallbackError?: string;
  /** `onSaved` runs once the account has the new value */
  change: (value: boolean, onSaved?: () => void) => void;
}

/**
 * The setting for optional e-mails. A newsletter's "Unsubscribe from all emails" button turns it off; the customer
 * turns it back on in the settings. `onLoaded` runs once the first read of the preference has ended (stored value or
 * error), so the section has its final height; the settings screen scrolls to its anchor only after that.
 */
export function useOptionalMails(onLoaded?: () => void): OptionalMails {
  const { isLoggedIn } = useSessionContext();
  const { getMailPreference, setMailPreference } = useMailPreference();

  const [optionalMails, setOptionalMails] = useState<boolean>();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<MailPreferenceError>();

  // The screen reports the API's own message where it shows it; a failure without one is reported here with the
  // untranslated fallback, so a report never carries UI-language text and a language change does not file a second one
  const fallbackError = error && !error.message ? FALLBACK_ERROR[error.kind] : undefined;
  useReportDisplayedError(fallbackError);

  useEffect(() => {
    if (!isLoggedIn) return;

    getMailPreference()
      .then((preference) => setOptionalMails(preference.optionalMails))
      .catch((e: unknown) => setError(toError('load', e)))
      .finally(() => onLoaded?.());
  }, [isLoggedIn]);

  function change(value: boolean, onSaved?: () => void): void {
    // the control stays focusable while saving (aria-disabled), so a change during a save is ignored here
    if (isSaving) return;

    setIsSaving(true);
    setError(undefined);
    setMailPreference(value)
      .then((preference) => {
        setOptionalMails(preference.optionalMails);
        onSaved?.();
      })
      .catch((e: unknown) => setError(toError('save', e)))
      .finally(() => setIsSaving(false));
  }

  return { optionalMails, isSaving, message: error?.message, fallbackError, change };
}
