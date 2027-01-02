import { SpinnerSize, StyledLoadingSpinner, StyledVerticalStack } from '@dfx.swiss/react-components';
import { useId } from 'react';
import { ErrorHint } from 'src/components/error-hint';
import { useSettingsContext } from 'src/contexts/settings.context';
import {
  MANDATORY_MAILS_NOTE,
  OPTIONAL_MAILS_LABEL,
  OPTIONAL_MAILS_TITLE,
  useOptionalMails,
} from 'src/hooks/optional-mails.hook';

const SECTION = 'screens/settings';

interface OptionalMailsSettingProps {
  // called once the first read of the preference has ended (stored value or error), so the section has its final
  // height; the settings screen scrolls to its anchor only after that
  onLoaded?: () => void;
}

// Settings switch for optional e-mails in the look of the embedded page; the standalone one has OptionalMailsSection.
export function OptionalMailsSetting({ onLoaded }: OptionalMailsSettingProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { optionalMails, isSaving, message, fallbackError, change } = useOptionalMails(onLoaded);
  const noteId = useId();

  return (
    <StyledVerticalStack full gap={2}>
      <h2 className="text-dfxGray-800 font-semibold text-base text-center">
        {translate(SECTION, OPTIONAL_MAILS_TITLE)}
      </h2>
      {optionalMails === undefined ? (
        !message && !fallbackError && <StyledLoadingSpinner size={SpinnerSize.SM} />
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
              onChange={(e) => change(e.target.checked)}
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
      {/* dfxGray-800 (#65728A, about 4.9:1 on white) meets WCAG AA for small text */}
      <p id={noteId} className="text-dfxGray-800 text-sm text-center">
        {translate(SECTION, MANDATORY_MAILS_NOTE)}
      </p>
      {/* live region: exists before an error appears, so screen readers announce it */}
      <div role="alert" className="w-full">
        {message && <ErrorHint message={message} />}
        {/* dfxRedBlue-300 (#C54863, about 4.7:1 on white) meets WCAG AA for small text */}
        {fallbackError && <p className="text-dfxRedBlue-300 text-sm">{translate(SECTION, fallbackError)}</p>}
      </div>
    </StyledVerticalStack>
  );
}
