import type { JSX } from 'react';
import { Card, LoadingLine, Notice, Rows, Saved, Section, Spinner, SwitchRow } from 'src/components/design';
import { ErrorNotice } from 'src/components/error-notice';
import { useSettingsContext } from 'src/contexts/settings.context';
import {
  MANDATORY_MAILS_NOTE,
  OPTIONAL_MAILS_LABEL,
  OPTIONAL_MAILS_TITLE,
  useOptionalMails,
} from 'src/hooks/optional-mails.hook';
import { useSavedFlash } from 'src/hooks/saved-flash.hook';

/** "Emails": the switch for the optional ones, and which are always sent. */
export function OptionalMailsSection({ onLoaded }: { onLoaded: () => void }): JSX.Element {
  const { translate } = useSettingsContext();
  const { optionalMails, isSaving, message, fallbackError, change } = useOptionalMails(onLoaded);
  const [saved, flash] = useSavedFlash();

  const isLoading = optionalMails === undefined && !message && !fallbackError;
  const note = translate('screens/settings', MANDATORY_MAILS_NOTE);

  return (
    <Section
      title={translate('screens/settings', OPTIONAL_MAILS_TITLE)}
      end={
        <>
          {isSaving && (
            <span data-testid="optional-mails-saving" className="text-ds-secondary" aria-hidden="true">
              <Spinner />
            </span>
          )}
          <Saved shown={saved && !isSaving} />
        </>
      }
    >
      {message && <ErrorNotice message={message} />}
      {fallbackError && <Notice kind="error" title={translate('screens/settings', fallbackError)} />}
      {isLoading && (
        <Card>
          <LoadingLine />
        </Card>
      )}
      {optionalMails === undefined ? (
        <p className="text-ds-detail font-ds-detail text-ds-secondary">{note}</p>
      ) : (
        <Rows>
          <SwitchRow
            title={translate('screens/settings', OPTIONAL_MAILS_LABEL)}
            detail={note}
            // the thumb stands at the new value while that is on its way
            checked={isSaving ? !optionalMails : optionalMails}
            loading={isSaving}
            onChange={(value) => change(value, flash)}
          />
        </Rows>
      )}
    </Section>
  );
}
